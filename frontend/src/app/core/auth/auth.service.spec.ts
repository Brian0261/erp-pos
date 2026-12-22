import { coordinatedRequest } from './testing/coordinated-request';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth.service';
import { BoundAuthSessionError, createBoundAuthContext } from './bound-auth-context';
import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { SalesService } from '../../features/sales/data/sales.service';
import { firstValueFrom } from 'rxjs';
import { CreateSaleRequest } from '../../features/sales/data/sales.models';

describe('AuthService credential-bound verification', () => {
  let auth: AuthService; let http: HttpTestingController;
  let token: string;
  let saved: string | null;
  const key = 'erp_pos_session:localhost';
  const original = 'synthetic-original-credential', renewed = 'synthetic-renewed-credential';
  const user = { id: 'synthetic-owner', username: 'qa', email: 'qa@example.test', roles: ['CAJERO'] };
  const payload: CreateSaleRequest = { operationId: '00000000-0000-4000-8000-000000000001', warehouseId: 1,
    confirmedTotal: 10, items: [{ productId: 1, quantity: 1, confirmedUnitPrice: 10, discountAmount: 0 }],
    payments: [{ paymentMethod: 'CASH', amount: 10 }] };
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService); http = TestBed.inject(HttpTestingController);
    token = original;
    saved = localStorage.getItem(key);
    localStorage.setItem(key, token);
  });
  afterEach(() => {
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });
  it('uses the captured credential and same HTTP context for verification and a sale POST', () => {
    const context = createBoundAuthContext(auth.getSessionId());
    auth.me(context).subscribe(profile => {
      expect(profile.id).toBe(user.id); TestBed.inject(SalesService).create(payload, context).subscribe();
    });
    const verification = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(verification.request.headers.get('X-Inktoy-Session')).toBe(original);
    expect(verification.request.context).toBe(context); verification.flush(user, { headers: { 'X-Inktoy-Csrf': 'synthetic-csrf-token-0001' } });
    const sale = http.expectOne(r => r.url.endsWith('/sales'));
    expect(sale.request.context).toBe(context);
    expect(sale.request.headers.get('X-Inktoy-Session')).toBe(verification.request.headers.get('X-Inktoy-Session'));
    expect(sale.request.body).toStrictEqual(payload); expect(JSON.stringify(sale.request.body)).not.toContain(original);
    sale.flush({ id: 1 });
  });
  it('blocks the POST if credentials change after verification was dispatched', () => {
    const context = createBoundAuthContext(auth.getSessionId()); let failure: unknown;
    const read = vi.fn();
    auth.me(context).subscribe(read);
    const verification = http.expectOne(r => r.url.endsWith('/auth/me'));
    localStorage.setItem(key, renewed); verification.flush(user);
    expect(read).not.toHaveBeenCalled();
    TestBed.inject(SalesService).create(payload, context).subscribe({ error: error => failure = error });
    http.expectNone(r => r.url.endsWith('/sales')); expect(failure instanceof BoundAuthSessionError).toBe(true);
  });
  it('allows a renewed credential only after a new bound verification', () => {
    localStorage.setItem(key, renewed); const context = createBoundAuthContext(auth.getSessionId());
    auth.me(context).subscribe(profile => {
      expect(profile.id).toBe(user.id); TestBed.inject(SalesService).create(payload, context).subscribe();
    });
    const verification = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(verification.request.headers.get('X-Inktoy-Session')).toBe(renewed); verification.flush(user, { headers: { 'X-Inktoy-Csrf': 'synthetic-csrf-token-0001' } });
    const sale = http.expectOne(r => r.url.endsWith('/sales'));
    expect(sale.request.headers.get('X-Inktoy-Session')).toBe(renewed);
    expect(sale.request.headers.get('X-XSRF-TOKEN')).toBe('synthetic-csrf-token-0001'); sale.flush({ id: 1 });
  });
  it('learns the CSRF token with one exact session read before the first mutation of a freshly loaded tab', () => {
    const context = createBoundAuthContext(auth.getSessionId());
    auth.me(context).subscribe(() => TestBed.inject(SalesService).create(payload, context).subscribe());
    http.expectOne(r => r.url.endsWith('/auth/me')).flush(user); // no CSRF header: the token is still unknown to this tab
    const learn = http.expectOne(r => r.url.endsWith('/auth/session'));
    expect(learn.request.method).toBe('GET');
    expect(learn.request.headers.get('X-Inktoy-Session')).toBe(original);
    expect(learn.request.headers.has('X-XSRF-TOKEN')).toBe(false);
    http.expectNone(r => r.url.endsWith('/sales')); // nothing is sent before the token is known
    learn.flush({ bindingId: original, csrfToken: 'synthetic-csrf-token-0001', expiresAt: '2030-01-01T00:00:00Z' });
    const sale = http.expectOne(r => r.url.endsWith('/sales'));
    expect(sale.request.headers.get('X-XSRF-TOKEN')).toBe('synthetic-csrf-token-0001');
    expect(sale.request.headers.get('X-Inktoy-Session')).toBe(original);
    sale.flush({ id: 1 });
  });
  it('never sends the mutation when the session read of the cold start names a different binding', () => {
    const context = createBoundAuthContext(auth.getSessionId()); let failure: unknown;
    auth.me(context).subscribe(() => TestBed.inject(SalesService).create(payload, context).subscribe({ error: error => failure = error }));
    http.expectOne(r => r.url.endsWith('/auth/me')).flush(user);
    http.expectOne(r => r.url.endsWith('/auth/session'))
      .flush({ bindingId: renewed, csrfToken: 'synthetic-csrf-token-0001' });
    http.expectNone(r => r.url.endsWith('/sales'));
    expect(failure).toBeDefined();
    expect(auth.getBinding()).toBeNull(); // nothing is adopted silently: the tab retires its views
    // The server is then asked who this browser is: the answer waits for an explicit decision.
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/auth/session'))
      .flush({ bindingId: renewed, csrfToken: 'synthetic-csrf-token-0001', user });
    expect(auth.session().phase).toBe('confirming');
    expect(auth.identityCandidate()?.binding).toBe(renewed);
    expect(auth.getBinding()).toBeNull();
  });
  it('retains the existing me() contract for ordinary consumers', () => {
    auth.me().subscribe(profile => expect(profile).toStrictEqual(user));
    const request = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(request.request.method).toBe('GET'); request.flush(user);
  });
});


describe('AuthService login ownership', () => {
  const storageKey = 'erp_pos_session:localhost';
  const loginForm = { usernameOrEmail: 'synthetic-user', password: 'synthetic-input' };
  const firstToken = 'synthetic-first-token';
  const secondToken = 'synthetic-second-token';
  let previous: string | null;
  let auth: AuthService;
  let http: HttpTestingController;
  let onCredentialChange: ReturnType<typeof vi.fn<(event: void) => void>>;

  beforeEach(() => {
    previous = localStorage.getItem(storageKey);
    localStorage.removeItem(storageKey);
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    onCredentialChange = vi.fn();
    auth.credentialChanges$.subscribe(onCredentialChange);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      if (previous === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, previous);
    }
  });

  function loginRequest() {
    return coordinatedRequest(http, request => request.method === 'POST' && request.url.endsWith('/auth/login'));
  }

  it('cancels the previous subscribed login and persists only its replacement', async () => {
    const next = vi.fn();
    const complete = vi.fn();
    auth.login(loginForm).subscribe({ next, complete });
    const first = await loginRequest();

    const committed = firstValueFrom(auth.login(loginForm));
    const second = await loginRequest();
    expect(first.cancelled).toBe(true);
    expect(next).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(second.request.body).toEqual({ ...loginForm, expectedBinding: null });
    second.flush({ bindingId: secondToken, csrfToken: 'synthetic-csrf-token-0001' });
    await committed;

    expect(auth.getBinding()).toBe(secondToken);
    expect(onCredentialChange.mock.calls).toEqual([[undefined]]);
  });

  it('does not dispatch a replacement invalidated synchronously during previous cancellation', async () => {
    auth.login(loginForm).subscribe({ complete: () => auth.logout() });
    const first = await loginRequest();
    const complete = vi.fn();

    const second = auth.login(loginForm).subscribe({ complete });
    const requests = http.match(request => request.url.endsWith('/auth/login'));
    try {
      expect(first.cancelled).toBe(true);
      expect(complete).toHaveBeenCalledTimes(1);
      expect(requests).toHaveLength(0);
    } finally {
      second.unsubscribe();
    }
    expect(auth.getBinding()).toBeNull();
    expect(onCredentialChange).not.toHaveBeenCalled();
  });

  for (const result of ['success', 'denial'] as const) {
    it('suppresses stale ' + result + ' before any storage notification arrives', async () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();
      const settled = new Promise<void>(resolve => auth.login(loginForm).subscribe({ next, error, complete: () => { complete(); resolve(); } }));
      const request = await loginRequest();

      localStorage.setItem(storageKey, secondToken);
      if (result === 'success') request.flush({ bindingId: firstToken, csrfToken: 'synthetic-csrf-token-0001' });
      else request.flush(null, { status: 401, statusText: 'Synthetic denial' });

      await settled;
      expect(next).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
      expect(auth.getBinding()).toBe(secondToken);
      expect(onCredentialChange).toHaveBeenCalledTimes(1);
    });
  }

  // Historical case identity. Assertions exercise the revised session lifecycle contract.
  it('removes the storage listener on unsubscribe and allows a fresh login against the already observed session', async () => {
    TestBed.resetTestingModule();
    const registration = vi.spyOn(window, 'addEventListener');
    const removal = vi.spyOn(window, 'removeEventListener');
    TestBed.configureTestingModule({
      providers: [provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    const listener = registration.mock.calls.filter(([type]) => type === 'storage').at(-1)?.[1];
    auth.login(loginForm).subscribe();
    const request = await loginRequest();
    TestBed.resetTestingModule();
    expect(listener).toBeTruthy();
    expect(request.cancelled).toBe(true);
    expect(removal.mock.calls.some(([type, callback]) => type === 'storage' && callback === listener)).toBe(true);
  });

  it('publishes after an effective write or removal without exposing the credential', async () => {
    const hasCredential: boolean[] = [];
    auth.credentialChanges$.subscribe(() => hasCredential.push(auth.isAuthenticated()));

    for (const bearer of [firstToken, firstToken, secondToken]) {
      const committed = firstValueFrom(auth.login(loginForm));
      (await loginRequest()).flush({ bindingId: bearer, csrfToken: 'synthetic-csrf-token-0001' });
      await committed;
    }
    // SEC-SESSION-1D: the replacement is atomic on the server; the client never revokes the replaced session afterwards.
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
    auth.logout();
    auth.logout();
    await navigator.locks.request(storageKey, () => {});

    expect(hasCredential).toEqual([true, true, true, false]);
    expect(onCredentialChange.mock.calls).toEqual([[undefined], [undefined], [undefined], [undefined]]);
  });

  it('keeps native cross-document notifications separate from failed or cancelled logins', async () => {
    const error = vi.fn();
    auth.login(loginForm).subscribe({ error });
    (await loginRequest()).flush(null, { status: 401, statusText: 'Synthetic denial' });
    expect(error).toHaveBeenCalledTimes(1);

    auth.login(loginForm).subscribe();
    const pending = await loginRequest();
    localStorage.setItem(storageKey, secondToken);
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, newValue: secondToken, storageArea: localStorage }));

    expect(pending.cancelled).toBe(true);
    expect(onCredentialChange).toHaveBeenCalledTimes(1);
    expect(auth.getBinding()).toBe(secondToken);
  });

  it('suppresses login delivery when a notification subscriber logs out synchronously', async () => {
    auth.credentialChanges$.subscribe(() => {
      if (auth.isAuthenticated()) auth.logout();
    });
    const next = vi.fn();
    const complete = vi.fn();

    const settled = new Promise<void>(resolve => auth.login(loginForm).subscribe({ next, complete: () => { complete(); resolve(); } }));
    (await loginRequest()).flush({ bindingId: firstToken, csrfToken: 'synthetic-csrf-token-0001' });
    await settled;
    await navigator.locks.request(storageKey, () => {});

    expect(auth.getBinding()).toBeNull();
    expect(next).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(onCredentialChange).toHaveBeenCalledTimes(2);
  });

  it('cancels only the previous login when a logout notification subscriber starts a replacement', async () => {
    localStorage.setItem(storageKey, firstToken);
    auth.getSessionId();
    onCredentialChange.mockClear();
    let committed: ReturnType<typeof firstValueFrom> | undefined;
    auth.credentialChanges$.subscribe(() => {
      if (!auth.isAuthenticated()) committed = firstValueFrom(auth.login(loginForm));
    });
    auth.login(loginForm).subscribe();
    const previous = await loginRequest();

    auth.logout();
    const replacement = await loginRequest();
    expect(previous.cancelled).toBe(true);
    replacement.flush({ bindingId: secondToken, csrfToken: 'synthetic-csrf-token-0001' });
    await committed;

    expect(auth.getBinding()).toBe(secondToken);
    expect(onCredentialChange).toHaveBeenCalledTimes(2);
  });
});
