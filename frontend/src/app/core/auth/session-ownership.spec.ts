import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { filter, firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { AuthService } from './auth.service';
import { BoundAuthSessionError, createBoundAuthContext } from './bound-auth-context';

const key = 'erp_pos_token';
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
      provideHttpClient(withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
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
    const done = firstValueFrom(auth.login(form));
    http.expectOne('/api/v1/auth/login').flush({ accessToken: token });
    await done;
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
    expect(auth.getToken()).toBe('synthetic-b');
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
    http.expectOne('/api/v1/auth/login').flush({ accessToken: 'synthetic-b' });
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

  it.each([0, 503])('blocks new writes during reconnection after transport failure %i', async status => {
    const owner = await login('synthetic-a');
    const capture = createBoundAuthContext(owner);
    const result = firstValueFrom(client.post(endpoint, {}, { context: capture }));
    const rejection = expect(result).rejects.toMatchObject({ status });
    const request = http.expectOne(endpoint);
    if (status === 0) request.error(new ProgressEvent('error'));
    else request.flush(null, { status, statusText: 'Synthetic failure' });
    await rejection;
    expect(auth.session().phase).toBe('reconnecting');
    await expect(firstValueFrom(client.post(endpoint, {}))).rejects.toBeInstanceOf(BoundAuthSessionError);
    http.expectNone(endpoint);

    auth.requireVerification();
    const verified = firstValueFrom(auth.verifySession());
    http.expectOne('/api/v1/auth/me').flush(profile);
    await verified;
    await expect(firstValueFrom(client.post(endpoint, {}, { context: capture }))).rejects.toBeInstanceOf(BoundAuthSessionError);
    expect(auth.session().phase).toBe('active');
    http.expectNone(endpoint);
  });
});
