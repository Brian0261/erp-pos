import { HttpClient, provideHttpClient, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { coordinatedRequest } from './coordinated-request';

/** One macrotask through the same native channel the helper uses; no timers, so nothing here depends on the clock. */
const nativeTurn = () => new Promise<void>(resolve => {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    resolve();
  };
  channel.port2.postMessage(null);
});

/**
 * COMM-RECOVERY-2: the helper used to give up after a fixed number of native turns (about 20 ms of wall time), so a real Web Lock
 * that was merely busy (cold first grant, a holder from the previous test still releasing) made the request look "not dispatched"
 * and the failure cascaded through the following tests. Waiting must follow the lock queue, not a count of turns.
 */
describe('coordinatedRequest', () => {
  let http: HttpTestingController;
  let client: HttpClient;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(withXhr()), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });

  it('returns the single request that is already dispatched without touching the lock manager', async () => {
    client.get('/api/synthetic-immediate').subscribe();
    const found = await coordinatedRequest(http, '/api/synthetic-immediate');
    expect(found.request.method).toBe('GET');
    found.flush({});
  });

  it('keeps waiting while a real Web Lock held by someone else delays the dispatch far beyond the former turn budget', async () => {
    const name = 'synthetic-coordination-' + crypto.randomUUID();
    let releaseHolder!: () => void;
    let holderGranted!: () => void;
    const granted = new Promise<void>(resolve => { holderGranted = resolve; });
    const holder = navigator.locks.request(name, () => new Promise<void>(done => { releaseHolder = done; holderGranted(); }));
    await granted;

    // The application side: it asks for the same lock and dispatches only when it is granted.
    const dispatched = navigator.locks.request(name, () => { client.get('/api/synthetic-delayed').subscribe(); });
    const outcome = coordinatedRequest(http, '/api/synthetic-delayed').then(request => ({ request }), (error: unknown) => ({ error }));
    try {
      // Twice the former budget in native turns while the lock is still busy: the application has not been granted the lock.
      for (let turn = 0; turn < 4000; turn++) await nativeTurn();
      const state = await navigator.locks.query();
      expect(state.held?.some(lock => lock.name === name)).toBe(true);
      expect(state.pending?.some(lock => lock.name === name)).toBe(true);
      http.expectNone('/api/synthetic-delayed');
    } finally {
      releaseHolder();
    }
    const result = await outcome;
    expect('error' in result ? String((result.error as Error).message) : null).toBeNull();
    if ('request' in result) {
      expect(result.request.request.method).toBe('GET');
      result.request.flush({});
    }
    await dispatched;
    await holder;
  });

  it('still fails with the original message when nothing is dispatched and no lock is active', async () => {
    await expect(coordinatedRequest(http, '/api/synthetic-never')).rejects.toThrow('The coordinated request was not dispatched');
  });

  it('keeps the exact one-request assertion', async () => {
    client.get('/api/synthetic-twice').subscribe();
    client.get('/api/synthetic-twice').subscribe();
    await expect(coordinatedRequest(http, '/api/synthetic-twice')).rejects.toThrow('Expected exactly one coordinated request');
  });
});
