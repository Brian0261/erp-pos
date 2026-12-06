import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from './auth.service';
import { BoundAuthSessionError, createBoundAuthContext } from './bound-auth-context';
import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { SalesService } from '../../features/sales/data/sales.service';
import { CreateSaleRequest } from '../../features/sales/data/sales.models';

describe('AuthService credential-bound verification', () => {
  let auth: AuthService; let http: HttpTestingController;
  let token: string;
  let readToken: MockInstance<AuthService['getToken']>;
  const original = 'synthetic-original-credential', renewed = 'synthetic-renewed-credential';
  const user = { id: 'synthetic-owner', username: 'qa', email: 'qa@example.test', roles: ['CAJERO'] };
  const payload: CreateSaleRequest = { operationId: '00000000-0000-4000-8000-000000000001', warehouseId: 1,
    confirmedTotal: 10, items: [{ productId: 1, quantity: 1, confirmedUnitPrice: 10, discountAmount: 0 }],
    payments: [{ paymentMethod: 'CASH', amount: 10 }] };
  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withInterceptors([jwtInterceptor])), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService); http = TestBed.inject(HttpTestingController);
    token = original;
    readToken = vi.spyOn(auth, 'getToken').mockImplementation(() => token);
  });
  afterEach(() => {
    try {
      http.verify();
    } finally {
      readToken?.mockRestore();
    }
  });
  it('uses the captured credential and same HTTP context for verification and a sale POST', () => {
    const context = createBoundAuthContext(auth.getToken());
    auth.me(context).subscribe(profile => {
      expect(profile.id).toBe(user.id); TestBed.inject(SalesService).create(payload, context).subscribe();
    });
    const verification = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(verification.request.headers.get('Authorization')).toBe(`Bearer ${original}`);
    expect(verification.request.context).toBe(context); verification.flush(user);
    const sale = http.expectOne(r => r.url.endsWith('/sales'));
    expect(sale.request.context).toBe(context);
    expect(sale.request.headers.get('Authorization')).toBe(verification.request.headers.get('Authorization'));
    expect(sale.request.body).toStrictEqual(payload); expect(JSON.stringify(sale.request.body)).not.toContain(original);
    sale.flush({ id: 1 });
  });
  it('blocks the POST if credentials change after verification was dispatched', () => {
    const context = createBoundAuthContext(auth.getToken()); let failure: unknown;
    auth.me(context).subscribe(() => TestBed.inject(SalesService).create(payload, context).subscribe({ error: error => failure = error }));
    const verification = http.expectOne(r => r.url.endsWith('/auth/me'));
    token = renewed; verification.flush(user);
    http.expectNone(r => r.url.endsWith('/sales')); expect(failure instanceof BoundAuthSessionError).toBe(true);
  });
  it('allows a renewed credential only after a new bound verification', () => {
    token = renewed; const context = createBoundAuthContext(auth.getToken());
    auth.me(context).subscribe(profile => {
      expect(profile.id).toBe(user.id); TestBed.inject(SalesService).create(payload, context).subscribe();
    });
    const verification = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(verification.request.headers.get('Authorization')).toBe(`Bearer ${renewed}`); verification.flush(user);
    const sale = http.expectOne(r => r.url.endsWith('/sales'));
    expect(sale.request.headers.get('Authorization')).toBe(`Bearer ${renewed}`); sale.flush({ id: 1 });
  });
  it('retains the existing me() contract for ordinary consumers', () => {
    auth.me().subscribe(profile => expect(profile).toStrictEqual(user));
    const request = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(request.request.method).toBe('GET'); request.flush(user);
  });
});


describe('AuthService login ownership', () => {
  const storageKey = 'erp_pos_token';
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
      providers: [provideHttpClient(withInterceptors([jwtInterceptor])), provideHttpClientTesting()],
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
    return http.expectOne(request => request.method === 'POST' && request.url.endsWith('/auth/login'));
  }

  it('cancels the previous subscribed login and persists only its replacement', () => {
    const next = vi.fn();
    const complete = vi.fn();
    auth.login(loginForm).subscribe({ next, complete });
    const first = loginRequest();

    auth.login(loginForm).subscribe();
    const second = loginRequest();
    expect(first.cancelled).toBe(true);
    expect(next).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(second.request.body).toEqual(loginForm);
    second.flush({ accessToken: secondToken });

    expect(auth.getToken()).toBe(secondToken);
    expect(onCredentialChange.mock.calls).toEqual([[undefined]]);
  });

  it('does not dispatch a replacement invalidated synchronously during previous cancellation', () => {
    auth.login(loginForm).subscribe({ complete: () => auth.logout() });
    const first = loginRequest();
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
    expect(auth.getToken()).toBeNull();
    expect(onCredentialChange).not.toHaveBeenCalled();
  });

  for (const result of ['success', 'denial'] as const) {
    it('suppresses stale ' + result + ' before any storage notification arrives', () => {
      const next = vi.fn();
      const error = vi.fn();
      const complete = vi.fn();
      auth.login(loginForm).subscribe({ next, error, complete });
      const request = loginRequest();

      localStorage.setItem(storageKey, secondToken);
      if (result === 'success') request.flush({ accessToken: firstToken });
      else request.flush(null, { status: 401, statusText: 'Synthetic denial' });

      expect(next).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
      expect(complete).toHaveBeenCalledTimes(1);
      expect(auth.getToken()).toBe(secondToken);
      expect(onCredentialChange).not.toHaveBeenCalled();
    });
  }

  it('removes the storage listener on unsubscribe and allows a fresh login against the already observed session', () => {
    const registration = vi.spyOn(window, 'addEventListener');
    const removal = vi.spyOn(window, 'removeEventListener');
    const attempt = auth.login(loginForm).subscribe();
    const request = loginRequest();
    const listener = registration.mock.calls.filter(([type]) => type === 'storage').at(-1)?.[1];
    attempt.unsubscribe();
    expect(listener).toBeTruthy();
    expect(request.cancelled).toBe(true);
    expect(removal.mock.calls.some(([type, callback]) => type === 'storage' && callback === listener)).toBe(true);

    localStorage.setItem(storageKey, firstToken);
    auth.login(loginForm).subscribe();
    const fresh = loginRequest();
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, newValue: firstToken, storageArea: localStorage }));
    expect(fresh.cancelled).toBe(false);
    fresh.flush({ accessToken: secondToken });

    expect(auth.getToken()).toBe(secondToken);
  });

  it('publishes after an effective write or removal without exposing the credential', () => {
    const hasCredential: boolean[] = [];
    auth.credentialChanges$.subscribe(() => hasCredential.push(auth.isAuthenticated()));

    auth.login(loginForm).subscribe();
    loginRequest().flush({ accessToken: firstToken });
    auth.login(loginForm).subscribe();
    loginRequest().flush({ accessToken: firstToken });
    auth.login(loginForm).subscribe();
    loginRequest().flush({ accessToken: secondToken });
    auth.logout();
    auth.logout();

    expect(hasCredential).toEqual([true, true, false]);
    expect(onCredentialChange.mock.calls).toEqual([[undefined], [undefined], [undefined]]);
  });

  it('keeps native cross-document notifications separate from failed or cancelled logins', () => {
    const error = vi.fn();
    auth.login(loginForm).subscribe({ error });
    loginRequest().flush(null, { status: 401, statusText: 'Synthetic denial' });
    expect(error).toHaveBeenCalledTimes(1);

    auth.login(loginForm).subscribe();
    const pending = loginRequest();
    localStorage.setItem(storageKey, secondToken);
    window.dispatchEvent(new StorageEvent('storage', { key: storageKey, newValue: secondToken, storageArea: localStorage }));

    expect(pending.cancelled).toBe(true);
    expect(onCredentialChange).not.toHaveBeenCalled();
    expect(auth.getToken()).toBe(secondToken);
  });

  it('suppresses login delivery when a notification subscriber logs out synchronously', () => {
    auth.credentialChanges$.subscribe(() => {
      if (auth.isAuthenticated()) auth.logout();
    });
    const next = vi.fn();
    const complete = vi.fn();

    auth.login(loginForm).subscribe({ next, complete });
    loginRequest().flush({ accessToken: firstToken });

    expect(auth.getToken()).toBeNull();
    expect(next).not.toHaveBeenCalled();
    expect(complete).toHaveBeenCalledTimes(1);
    expect(onCredentialChange).toHaveBeenCalledTimes(2);
  });

  it('cancels only the previous login when a logout notification subscriber starts a replacement', () => {
    localStorage.setItem(storageKey, firstToken);
    auth.credentialChanges$.subscribe(() => {
      if (!auth.isAuthenticated()) auth.login(loginForm).subscribe();
    });
    auth.login(loginForm).subscribe();
    const previous = loginRequest();

    auth.logout();
    const replacement = loginRequest();
    expect(previous.cancelled).toBe(true);
    replacement.flush({ accessToken: secondToken });

    expect(auth.getToken()).toBe(secondToken);
    expect(onCredentialChange).toHaveBeenCalledTimes(2);
  });
});
