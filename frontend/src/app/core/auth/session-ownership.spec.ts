import { coordinatedRequest } from './testing/coordinated-request';
import { HttpClient, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { filter, firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { AuthService } from './auth.service';
import { BoundAuthSessionError, createBoundAuthContext } from './bound-auth-context';

const key = 'erp_pos_session:localhost';
const endpoint = '/api/v1/session-probe';
const form = { usernameOrEmail: 'synthetic-user', password: 'synthetic' };
const profile = { id: 'synthetic-user', username: 'synthetic-user', roles: ['CAJERO'], email: 'qa@example.invalid' };

describe('Frontend session instance', () => {
  let auth: AuthService;
  let http: HttpTestingController;
  let client: HttpClient;
  let saved: string | null;

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.removeItem(key);
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
    ] });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    client = TestBed.inject(HttpClient);
  });

  afterEach(() => {
    http.verify();
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    if (saved === null) localStorage.removeItem(key);
    else localStorage.setItem(key, saved);
  });

  async function login(token: string) {
    const replaced = auth.getBinding();
    const done = firstValueFrom(auth.login(form));
    const request = await coordinatedRequest(http, '/api/v1/auth/login');
    // SEC-SESSION-1D: the client declares the session it believes is replaced; the server replaces it atomically (no later revocation).
    expect((request.request.body as { expectedBinding: string | null }).expectedBinding).toBe(replaced);
    request.flush({ bindingId: token, csrfToken: 'synthetic-csrf-token-0001' });
    await done;
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
    const verified = firstValueFrom(auth.verifySession());
    http.expectOne('/api/v1/auth/me').flush(profile);
    await verified;
    return auth.getSessionId();
  }

  it('retires A through B and a new A with the same bearer', async () => {
    const a = await login('synthetic-a');
    const context = createBoundAuthContext(a);
    const generation = auth.session().generation;
    const stale = vi.fn();
    client.get(endpoint, { context }).subscribe(stale);
    const old = http.expectOne(endpoint);
    await login('synthetic-b');
    const restored = await login('synthetic-a');
    expect(restored).not.toBe(a);
    expect(auth.session().generation).toBeGreaterThan(generation);
    expect(Object.isFrozen(auth.session())).toBe(true);
    old.flush({ obsolete: true });
    expect(stale).not.toHaveBeenCalled();
    const denied = firstValueFrom(client.post(endpoint, {}, { context }));
    await expect(denied).rejects.toBeInstanceOf(BoundAuthSessionError);
    http.expectNone(endpoint);
  });

  it('treats a delayed external event as a hint and ignores its old value', async () => {
    const original = await login('synthetic-a');
    const old = localStorage.getItem(key);
    await login('synthetic-b');
    const actual = localStorage.getItem(key);
    window.dispatchEvent(new StorageEvent('storage', { key, newValue: old }));
    expect(localStorage.getItem(key)).toBe(actual);
    expect(auth.getBinding()).toBe('synthetic-b');
    expect(auth.getSessionId()).not.toBe(original);
    expect(auth.session().phase).toBe('verifying');
  });

  it('drops an old denial and sends no bearer outside the ERP API', async () => {
    await login('synthetic-a');
    const staleError = vi.fn();
    client.get(endpoint).subscribe({ error: staleError });
    const old = http.expectOne(endpoint);
    const active = await login('synthetic-b');
    old.flush(null, { status: 401, statusText: 'Synthetic denial' });
    expect(auth.getSessionId()).toBe(active);
    expect(staleError).not.toHaveBeenCalled();
    client.get('https://outside.example.invalid/resource').subscribe();
    const external = http.expectOne('https://outside.example.invalid/resource');
    expect(external.request.headers.has('Authorization')).toBe(false);
    external.flush({});
  });

  it('does not authorize protected I/O after a storage read fails', async () => {
    await login('synthetic-a');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementationOnce(() => { throw new Error('Storage denied'); });
    const denied = firstValueFrom(client.get(endpoint));
    await expect(denied).rejects.toBeInstanceOf(BoundAuthSessionError);
    expect(auth.session().phase).toBe('blocked');
    expect(auth.getSessionId()).toBeNull();
    http.expectNone(endpoint);
  });

  it('keeps the session blocked when a login cannot persist the new record', async () => {
    await login('synthetic-a');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementationOnce(() => { throw new Error('Storage denied'); });
    const rejected = expect(firstValueFrom(auth.login(form))).rejects.toBeInstanceOf(BoundAuthSessionError);
    (await coordinatedRequest(http, '/api/v1/auth/login')).flush({ bindingId: 'synthetic-b', csrfToken: 'synthetic-csrf-token-0001' });
    await rejected;
    expect(auth.session().phase).toBe('blocked');
    await expect(firstValueFrom(client.get(endpoint))).rejects.toBeInstanceOf(BoundAuthSessionError);
    http.expectNone(endpoint);
  });

  it('keeps the retired record unusable if deleting it fails', async () => {
    await login('synthetic-a');
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementationOnce(() => { throw new Error('Storage denied'); });
    const blocked = firstValueFrom(auth.credentialChanges$.pipe(filter(() => auth.session().phase === 'blocked')));
    auth.logout();
    await blocked;
    expect(localStorage.getItem(key)).not.toBeNull();
    expect(auth.getSessionId()).toBeNull();
    await expect(firstValueFrom(client.get(endpoint))).rejects.toBeInstanceOf(BoundAuthSessionError);
    http.expectNone(endpoint);
  });

  it('refreshes permissions after a current denial and never repeats the denied write', async () => {
    const owner = await login('synthetic-a');
    const denied = firstValueFrom(client.post(endpoint, {}));
    const result = expect(denied).rejects.toMatchObject({ status: 403 });
    http.expectOne(endpoint).flush(null, { status: 403, statusText: 'Synthetic denial' });
    http.expectOne('/api/v1/auth/me').flush(profile);
    await result;
    expect(auth.getSessionId()).toBe(owner);
    http.expectNone(endpoint);
  });

  it('keeps the latest verified profile when a request from the same instance finishes out of order', async () => {
    const owner = await login('synthetic-a');
    const pending = firstValueFrom(auth.verifySession());
    const older = http.expectOne('/api/v1/auth/me');
    const current = firstValueFrom(auth.me(createBoundAuthContext(owner)));
    const updated = { ...profile, roles: ['SUPERVISOR'] };
    http.expectOne('/api/v1/auth/me').flush(updated);
    expect(await current).toEqual(updated);

    older.flush({ ...profile, roles: ['ADMIN'] });
    expect(await pending).toEqual(updated);
    expect(auth.verifiedProfile()).toEqual(updated);
    expect(auth.getSessionId()).toBe(owner);
  });

  async function failWrite(status: number, owner: string | null) {
    const result = firstValueFrom(client.post(endpoint, {}, { context: createBoundAuthContext(owner) }));
    const rejection = expect(result).rejects.toMatchObject({ status });
    const request = http.expectOne(endpoint);
    if (status === 0) request.error(new ProgressEvent('error'));
    else request.flush(null, { status, statusText: 'Synthetic failure' });
    await rejection;
  }

  it.each([0, 503])('blocks new writes during reconnection after transport failure %i', async status => {
    const owner = await login('synthetic-a');
    const capture = createBoundAuthContext(owner);
    const generation = auth.session().generation;
    await failWrite(status, owner);
    // The same instance keeps its generation and profile for the view that owns the uncertain write,
    // but nothing is admitted until the profile is verified again.
    expect(auth.session()).toMatchObject({ phase: 'reconnecting', reason: 'uncertain', generation });
    expect(auth.getSessionId()).toBe(owner);
    await expect(firstValueFrom(client.post(endpoint, {}))).rejects.toBeInstanceOf(BoundAuthSessionError);
    await expect(firstValueFrom(client.get(endpoint, { context: capture }))).rejects.toBeInstanceOf(BoundAuthSessionError);
    http.expectNone(endpoint);

    http.expectNone('/api/v1/auth/me');
    auth.resumeAfterUncertainWrite();
    http.expectOne('/api/v1/auth/me').flush(profile);
    await vi.waitFor(() => expect(auth.session().phase).toBe('active'));
    expect(auth.session()).toMatchObject({ reason: undefined, generation });
    expect(auth.getSessionId()).toBe(owner);
    expect(auth.getVerifiedActorId()).toBe(profile.id);
  });

  it.each([0, 503])('retires an uncertain write whose verification is unreachable after %i', async status => {
    const owner = await login('synthetic-a');
    await failWrite(status, owner);
    http.expectNone('/api/v1/auth/me');
    auth.resumeAfterUncertainWrite();
    http.expectOne('/api/v1/auth/me').error(new ProgressEvent('error'));
    await vi.waitFor(() => expect(auth.getSessionId()).not.toBe(owner));
    expect(auth.session()).toMatchObject({ phase: 'reconnecting', reason: 'uncertain' });
    expect(auth.verifiedProfile()).toBeNull();
    await expect(firstValueFrom(client.post(endpoint, {}, { context: createBoundAuthContext(owner) })))
      .rejects.toBeInstanceOf(BoundAuthSessionError);
    http.expectNone(endpoint);
  });

  it('requires a new verification when permissions changed after an uncertain write', async () => {
    const owner = await login('synthetic-a');
    await failWrite(503, owner);
    http.expectNone('/api/v1/auth/me');
    auth.resumeAfterUncertainWrite();
    http.expectOne('/api/v1/auth/me').flush({ ...profile, roles: ['ADMIN'] });
    await vi.waitFor(() => expect(auth.session()).toMatchObject({ phase: 'verifying', reason: 'permission' }));
    expect(auth.getSessionId()).not.toBe(owner);
    expect(auth.verifiedProfile()).toBeNull();
  });

  it('rejects every write while verification is pending and never replays one afterwards', async () => {
    const owner = await login('synthetic-a');
    const capture = createBoundAuthContext(owner);
    await failWrite(0, owner);
    const attempt = () => expect(firstValueFrom(client.post(endpoint, {}, { context: capture }))).rejects.toBeInstanceOf(BoundAuthSessionError);
    await attempt();
    await expect(firstValueFrom(client.post(endpoint, {}))).rejects.toBeInstanceOf(BoundAuthSessionError);
    auth.resumeAfterUncertainWrite();
    const verification = http.expectOne('/api/v1/auth/me');
    await attempt();
    verification.flush(profile);
    await vi.waitFor(() => expect(auth.session().phase).toBe('active'));
    // Reopening admission queues, resends and replays nothing.
    http.expectNone(endpoint);
    http.expectNone(request => request.method !== 'GET');
  });

  it('ignores a late failure and a pending verification from the original instance after B takes over', async () => {
    const owner = await login('synthetic-a');
    const slow = firstValueFrom(client.post(endpoint, {}, { context: createBoundAuthContext(owner) })).then(() => 'ok', () => 'ended');
    const late = http.expectOne(endpoint);
    await failWrite(503, owner);
    auth.resumeAfterUncertainWrite();
    const verification = http.expectOne('/api/v1/auth/me');
    localStorage.setItem(key, 'synthetic-b');
    window.dispatchEvent(new StorageEvent('storage', { key }));
    expect(verification.cancelled).toBe(true);
    const current = auth.session();
    expect(current.phase).toBe('verifying');
    expect(auth.getSessionId()).not.toBe(owner);

    late.flush(null, { status: 503, statusText: 'Synthetic late failure' });
    expect(await slow).toBe('ended');
    expect(auth.session()).toBe(current);
    expect(auth.verifiedProfile()).toBeNull();
    http.expectNone('/api/v1/auth/me');
  });

  it('ends the session when the verification after an uncertain write is rejected as unauthenticated', async () => {
    const owner = await login('synthetic-a');
    await failWrite(0, owner);
    auth.resumeAfterUncertainWrite();
    http.expectOne('/api/v1/auth/me').flush(null, { status: 401, statusText: 'Synthetic expired' });
    await vi.waitFor(() => expect(auth.session()).toMatchObject({ phase: 'signed-out', reason: 'ended' }));
    expect(auth.getBinding()).toBeNull();
    expect(auth.verifiedProfile()).toBeNull();
    http.expectNone(endpoint);
  });
});
