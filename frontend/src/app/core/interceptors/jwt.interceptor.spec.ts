import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { HttpClient, HttpContext, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../auth/auth.service';
import { createAuthDouble } from '../auth/testing/auth-double';
import { BOUND_AUTH_CREDENTIALS, BoundAuthSessionError, createBoundAuthContext } from '../auth/bound-auth-context';
import { jwtInterceptor } from './jwt.interceptor';

describe('JWT request-bound credentials', () => {
  let http: HttpTestingController;
  let client: HttpClient;
  let readToken: Mock<AuthService['getToken']>;
  const original = 'synthetic-original-credential';
  const replacement = 'synthetic-replacement-credential';

  beforeEach(() => {
    readToken = vi.fn<AuthService['getToken']>().mockReturnValue(original);
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
      { provide: AuthService, useValue: createAuthDouble({ getSessionId: readToken, requestCredential: () => {
        const token = readToken();
        return token ? { owner: token, token } : null;
      } }) },
    ] });
    client = TestBed.inject(HttpClient); http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('preserves normal authentication when no context is supplied', () => {
    client.get('/api/v1/ordinary').subscribe();
    const request = http.expectOne('/api/v1/ordinary');
    expect(request.request.headers.get('Authorization')).toBe(`Bearer ${original}`);
    request.flush({});
  });
  it('preserves the ordinary unauthenticated path without an opt-in context', () => {
    readToken.mockReturnValue(null); client.get('/api/v1/health').subscribe();
    const request = http.expectOne('/api/v1/health');
    expect(request.request.headers.has('Authorization')).toBe(false); request.flush({});
  });
  it('uses only the pinned credential and never an independently supplied header', () => {
    const context = createBoundAuthContext(original);
    client.post('/api/v1/sensitive', {}, { context, headers: { Authorization: `Bearer ${replacement}` } }).subscribe();
    const request = http.expectOne('/api/v1/sensitive');
    expect(request.request.context).toBe(context);
    expect(request.request.headers.get('Authorization')).toBe(`Bearer ${original}`);
    expect(Object.isFrozen(context.get(BOUND_AUTH_CREDENTIALS))).toBe(true); request.flush({});
  });
  for (const current of [replacement, null]) {
    it('blocks a substituted or removed session without a fallback or network dispatch: ' + (current === null ? 'removed' : 'substituted'), () => {
      const context = createBoundAuthContext(original); readToken.mockReturnValue(current);
      let failure: unknown;
      client.post('/api/v1/sensitive', {}, { context }).subscribe({ error: error => failure = error });
      http.expectNone('/api/v1/sensitive'); expect(failure instanceof BoundAuthSessionError).toBe(true);
      expect(String(failure)).not.toContain(original); expect(String(failure)).not.toContain(replacement);
      expect(JSON.stringify(failure)).not.toContain(original);
    });
  }
  for (const credentials of [null, { sessionId: '' }, { sessionId: 'invalid\r\ncredential' }]) {
    it('rejects an invalid opt-in context instead of using the current session', () => {
      const context = new HttpContext().set(BOUND_AUTH_CREDENTIALS, credentials);
      let failure: unknown;
      client.get('/api/v1/sensitive', { context }).subscribe({ error: error => failure = error });
      http.expectNone('/api/v1/sensitive'); expect(failure instanceof BoundAuthSessionError).toBe(true);
    });
  }
  it('fails closed when current credentials cannot be read', () => {
    readToken.mockImplementation(() => { throw new Error('Synthetic inaccessible storage'); });
    let failure: unknown;
    client.get('/api/v1/sensitive', { context: createBoundAuthContext(original) }).subscribe({ error: error => failure = error });
    http.expectNone('/api/v1/sensitive'); expect(failure instanceof BoundAuthSessionError).toBe(true);
    expect(String(failure)).not.toContain('Synthetic inaccessible storage');
  });
  it('cannot switch the outgoing actor if storage changes at the final credential read', () => {
    readToken.mockImplementation(() => { readToken.mockReturnValue(replacement); return original; });
    client.post('/api/v1/sensitive', {}, { context: createBoundAuthContext(original) }).subscribe();
    const request = http.expectOne('/api/v1/sensitive');
    expect(readToken()).toBe(replacement);
    expect(request.request.headers.get('Authorization')).toBe(`Bearer ${original}`);
    request.flush({});
  });
  it('does not mutate an already dispatched request after a session change', () => {
    client.post('/api/v1/sensitive', {}, { context: createBoundAuthContext(original) }).subscribe();
    const request = http.expectOne('/api/v1/sensitive'); readToken.mockReturnValue(replacement);
    expect(request.request.headers.get('Authorization')).toBe(`Bearer ${original}`); request.flush({});
  });
});
