import { coordinatedRequest } from './testing/coordinated-request';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpClient, HttpErrorResponse, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { AuthService, LoginUncertainError } from './auth.service';
import { BoundAuthSessionError, createBoundAuthContext, createProbeContext } from './bound-auth-context';
import { ROTATION_UNCERTAIN_KEY } from './session-marker';

/**
 * SEC-SESSION-1D — maquina de identidad del cliente: arranque en frio, confirmacion explicita, login incierto y cierre
 * pendiente. Valores sinteticos. Ninguna transicion adopta una sesion sin una accion explicita, ningun login se reenvia
 * solo y un cierre no confirmado nunca se declara cerrado.
 */
describe('AuthService identity recovery', () => {
  const key = 'erp_pos_session:localhost';
  const pendingKey = 'erp_pos_logout_pending:localhost';
  const csrf = 'synthetic-csrf-token-0001';
  const A = 'synthetic-binding-a';
  const B = 'synthetic-binding-b';
  const C = 'synthetic-binding-c';
  const form = { usernameOrEmail: 'synthetic', password: 'synthetic-password' };
  const user = (id: string) => ({ id, username: id, email: id + '@example.invalid', roles: ['CAJERO'] });
  const sessionState = (binding: string, who = 'synthetic-user') =>
    ({ bindingId: binding, expiresAt: '2030-01-01T00:00:00Z', csrfToken: csrf, user: user(who) });
  let auth: AuthService;
  let http: HttpTestingController;
  let saved: [string | null, string | null, string | null];

  function boot() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  }

  /** Recarga de la pagina: un servicio nuevo sobre el mismo almacenamiento. */
  function reload() {
    http.verify();
    TestBed.resetTestingModule();
    boot();
  }

  beforeEach(() => {
    saved = [localStorage.getItem(key), localStorage.getItem(pendingKey), localStorage.getItem(ROTATION_UNCERTAIN_KEY)];
    localStorage.removeItem(key);
    localStorage.removeItem(pendingKey);
    localStorage.removeItem(ROTATION_UNCERTAIN_KEY);
    boot();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      for (const [name, value] of [[key, saved[0]], [pendingKey, saved[1]], [ROTATION_UNCERTAIN_KEY, saved[2]]] as const) {
        if (value === null) localStorage.removeItem(name); else localStorage.setItem(name, value);
      }
    }
  });

  const probes = () => http.match(r => r.method === 'GET' && r.url.endsWith('/auth/session'));
  const probe = () => http.expectOne(r => r.method === 'GET' && r.url.endsWith('/auth/session'));
  const logoutPosts = () => http.match(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
  const locks = () => navigator.locks.request(key, () => {});
  const none = (code = 'AUTHENTICATION_REQUIRED') => ({ body: { code }, init: { status: 401, statusText: 'Synthetic' } });

  describe('formal rotation', () => {
    const endpoint = '/api/v1/auth/password/change';

    async function verifyStartingSession() {
      localStorage.setItem(key, A);
      const verifying = firstValueFrom(auth.verifySession());
      http.expectOne('/api/v1/auth/me').flush(user('synthetic-user'), { headers: { 'X-Inktoy-Csrf': csrf } });
      await verifying;
      expect(auth.session().phase).toBe('active');
    }

    function rotate() {
      const client = TestBed.inject(HttpClient);
      return auth.rotateForAction(
        context => client.post<ReturnType<typeof sessionState>>(endpoint, {}, { context }),
        response => response,
      );
    }

    it('publishes a new instance only after the cookie proves the returned successor for the same verified actor', async () => {
      await verifyStartingSession();
      const owner = auth.getSessionId();
      const result = firstValueFrom(rotate());
      const change = await coordinatedRequest(http, request => request.url === endpoint);
      expect(change.request.headers.get('X-Inktoy-Session')).toBe(A);
      expect(change.request.headers.get('X-XSRF-TOKEN')).toBe(csrf);
      change.flush(sessionState(B));
      expect(auth.getSessionId()).toBe(owner);
      const read = probe();
      expect(read.request.headers.has('X-Inktoy-Session')).toBe(false);
      read.flush(sessionState(B));
      expect(await result).toEqual(sessionState(B));
      expect(auth.getBinding()).toBe(B);
      expect(auth.getSessionId()).not.toBe(owner);
      expect(auth.getVerifiedActorId()).toBe('synthetic-user');
      expect(localStorage.getItem(key)).toContain(B);
    });

    it('withdraws a different cookie and requires explicit login even after reloading, without replaying the mutation', async () => {
      await verifyStartingSession();
      const result = firstValueFrom(rotate()).catch(error => error);
      (await coordinatedRequest(http, request => request.url === endpoint)).flush(sessionState(B));
      probe().flush(sessionState(C, 'other-user'));
      probe().flush(sessionState(C, 'other-user'));
      expect(await result).toBeInstanceOf(LoginUncertainError);
      expect(auth.getSessionId()).toBeNull();
      expect(localStorage.getItem(key)).toBeNull();
      expect(localStorage.getItem(ROTATION_UNCERTAIN_KEY)).toBe('1');
      reload();
      auth.resumeColdStart();
      probe().flush(sessionState(C, 'other-user'));
      expect(auth.identityCandidate()?.origin).toBe('uncertain-rotation');
      expect(await firstValueFrom(auth.continueAsCandidate())).toBeNull();
      expect(auth.isAuthenticated()).toBe(false);
      http.expectNone(request => request.method === 'POST');
    });

    it('keeps coordinating a dispatched mutation when its view disappears', async () => {
      await verifyStartingSession();
      const mutation = rotate();
      const view = mutation.subscribe();
      const change = await coordinatedRequest(http, request => request.url === endpoint);
      view.unsubscribe();
      expect(change.cancelled).toBe(false);
      change.flush(sessionState(B));
      probe().flush(sessionState(B));
      await locks();
      expect(auth.getBinding()).toBe(B);
      mutation.subscribe();
      http.expectNone(request => request.method === 'POST');
    });
  });

  describe('cold start', () => {
    it('asks the server who the browser is with an anonymous exact read and waits for an explicit decision', () => {
      auth.resumeColdStart();
      const read = probe();
      for (const header of ['Authorization', 'X-Inktoy-Session', 'X-XSRF-TOKEN']) expect(read.request.headers.has(header)).toBe(false);
      read.flush(sessionState(B));
      expect(auth.session().phase).toBe('confirming');
      expect(auth.identityCandidate()).toMatchObject({ binding: B, origin: 'cold-start', user: { id: 'synthetic-user' } });
      expect(auth.getSessionId()).toBeNull();
      expect(auth.isAuthenticated()).toBe(false);
      expect(localStorage.getItem(key)).toBeNull();
      http.expectNone(r => !r.url.endsWith('/auth/session'));
    });

    it('asks at most once per page load and never when a session is already known to this tab', () => {
      localStorage.setItem(key, A);
      auth.resumeColdStart();
      http.expectNone(r => r.url.endsWith('/auth/session'));
      expect(auth.session().phase).toBe('verifying');
      localStorage.removeItem(key);
    });

    it('sends nothing when the browser offers no coordination between tabs: no identity could be adopted safely', () => {
      const descriptor = Object.getOwnPropertyDescriptor(navigator, 'locks');
      Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
      try {
        auth.resumeColdStart();
        expect(probes()).toHaveLength(0);
        expect(auth.session().phase).toBe('signed-out');
      } finally {
        if (descriptor) Object.defineProperty(navigator, 'locks', descriptor); else delete (navigator as { locks?: unknown }).locks;
      }
    });

    it('stays signed out when the server knows no session, and announces a superseded cookie as an explicit issue', () => {
      auth.resumeColdStart();
      const reply = none('CREDENTIAL_SUPERSEDED');
      probe().flush(reply.body, reply.init);
      expect(auth.session().phase).toBe('signed-out');
      expect(auth.identityCandidate()).toBeNull();
      expect(auth.credentialIssue()).toBe('superseded');
      auth.resumeColdStart();
      http.expectNone(r => r.url.endsWith('/auth/session'));
    });

    it('treats an unreachable server as unknown: nothing is shown, adopted or retried', () => {
      auth.resumeColdStart();
      probe().error(new ProgressEvent('error'));
      expect(auth.session().phase).toBe('signed-out');
      expect(auth.identityCandidate()).toBeNull();
      expect(auth.identityNotice()).toContain('No se pudo verificar');
      http.expectNone(() => true);
    });

    it('rejects any probe that is not the exact anonymous read', async () => {
      const client = TestBed.inject(HttpClient);
      const attempt = (request: Promise<unknown>) => request.then(() => 'sent', (error: unknown) => error);
      expect(await attempt(firstValueFrom(client.post('/api/v1/auth/session', {}, { context: createProbeContext() }))))
        .toBeInstanceOf(BoundAuthSessionError);
      expect(await attempt(firstValueFrom(client.get('/api/v1/sales', { context: createProbeContext() }))))
        .toBeInstanceOf(BoundAuthSessionError);
      expect(await attempt(firstValueFrom(client.get('/api/v1/auth/session?x=1', { context: createProbeContext() }))))
        .toBeInstanceOf(BoundAuthSessionError);
      http.expectNone(() => true);
    });
  });

  describe('explicit adoption', () => {
    async function candidateB() {
      auth.resumeColdStart();
      probe().flush(sessionState(B));
    }

    it('"Continuar como X" verifies the SAME binding again before installing the marker', async () => {
      await candidateB();
      const adopted = firstValueFrom(auth.continueAsCandidate());
      probe().flush(sessionState(B));
      expect((await adopted)?.id).toBe('synthetic-user');
      expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({ version: 2, binding: B });
      expect(auth.session().phase).toBe('verifying');
      expect(auth.identityCandidate()).toBeNull();
      expect(auth.getBinding()).toBe(B);
    });

    it('adopts nothing when the server now names another binding: the new identity is shown instead', async () => {
      await candidateB();
      const adopted = firstValueFrom(auth.continueAsCandidate());
      probe().flush(sessionState(C, 'synthetic-other'));
      expect(await adopted).toBeNull();
      expect(localStorage.getItem(key)).toBeNull();
      expect(auth.identityCandidate()).toMatchObject({ binding: C, user: { id: 'synthetic-other' } });
      expect(auth.getBinding()).toBeNull();
    });

    it('"Cambiar de usuario" declares the browser session as the one to replace, atomically, and nothing is revoked after', async () => {
      await candidateB();
      auth.switchUser();
      expect(auth.switchingUser()).toBe(true);
      const signedIn = firstValueFrom(auth.login(form));
      const post = await coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login'));
      expect(post.request.body).toMatchObject({ expectedBinding: B });
      post.flush(sessionState(C, 'synthetic-new'));
      await signedIn;
      expect(JSON.parse(localStorage.getItem(key)!).binding).toBe(C);
      expect(auth.switchingUser()).toBe(false);
      expect(logoutPosts()).toHaveLength(0);
      http.expectNone(() => true);
    });

    it('a stale operation bound to the replaced identity is refused after the new one is adopted', async () => {
      localStorage.setItem(key, A);
      const owner = auth.getSessionId()!;
      auth.handleRequestFailure(owner, 409, false, false, 'AUTH_SESSION_MISMATCH');
      probe().flush(sessionState(B));
      expect(auth.identityCandidate()?.binding).toBe(B);
      const adopted = firstValueFrom(auth.continueAsCandidate());
      probe().flush(sessionState(B));
      await adopted;
      const outcome = await firstValueFrom(TestBed.inject(HttpClient).get('/api/v1/sales', { context: createBoundAuthContext(owner) }))
        .then(() => 'sent', (error: unknown) => error);
      expect(outcome).toBeInstanceOf(BoundAuthSessionError);
      http.expectNone(r => r.url.endsWith('/sales'));
    });

    it('a 409 binding mismatch retires the view, asks the server who the browser is and never adopts it silently', async () => {
      localStorage.setItem(key, A);
      const owner = auth.getSessionId()!;
      auth.handleRequestFailure(owner, 428, false, true, 'BINDING_REQUIRED');
      expect(auth.getSessionId()).toBeNull();
      probe().flush(sessionState(B, 'synthetic-same-user'));
      expect(auth.session().phase).toBe('confirming');
      expect(auth.identityCandidate()).toMatchObject({ binding: B, origin: 'changed' });
      await locks();
      expect(localStorage.getItem(key)).toBeNull();
    });

    it('a 409 on login (session present, changed or context mismatch) shows who owns the cookie without adopting it', async () => {
      for (const code of ['LOGIN_SESSION_PRESENT', 'LOGIN_SESSION_CHANGED', 'LOGIN_CONTEXT_MISMATCH']) {
        const attempt = firstValueFrom(auth.login(form)).catch((error: unknown) => error);
        (await coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login')))
          .flush({ code }, { status: 409, statusText: 'Synthetic' });
        expect(await attempt).toBeInstanceOf(HttpErrorResponse);
        probe().flush(sessionState(B));
        expect(auth.session().phase).toBe('confirming');
        expect(auth.identityCandidate()?.origin).toBe('conflict');
        expect(localStorage.getItem(key)).toBeNull();
        auth.logout();
        await locks();
      }
    });
  });

  describe('credential discard', () => {
    it('discards a superseded cookie only on an explicit request, under the session lock, and then allows a new sign-in', async () => {
      auth.resumeColdStart();
      const reply = none('CREDENTIAL_SUPERSEDED');
      probe().flush(reply.body, reply.init);
      const discarded = firstValueFrom(auth.discardCredential());
      await vi.waitFor(() => expect(http.match(r => r.url.endsWith('/auth/credential/discard')).length).toBeGreaterThanOrEqual(0));
      const request = await vi.waitFor(() => http.expectOne(r => r.method === 'POST' && r.url.endsWith('/auth/credential/discard')));
      expect(request.request.headers.has('X-Inktoy-Session')).toBe(false);
      request.flush(null, { status: 204, statusText: 'No Content' });
      expect(await discarded).toBe('discarded');
      expect(auth.credentialIssue()).toBeNull();
      expect(auth.identityNotice()).toContain('Se descartó');
    });

    it('a cookie the server still admits is never discarded: the identity is shown instead', async () => {
      const discarded = firstValueFrom(auth.discardCredential());
      const request = await vi.waitFor(() => http.expectOne(r => r.url.endsWith('/auth/credential/discard')));
      request.flush({ code: 'CREDENTIAL_VALID' }, { status: 409, statusText: 'Synthetic' });
      expect(await discarded).toBe('valid');
      probe().flush(sessionState(B));
      expect(auth.identityCandidate()).toMatchObject({ binding: B, origin: 'conflict' });
    });
  });

  describe('uncertain login', () => {
    const loginPost = () => coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login'));

    it('a definitive 503 (`not-applied`) is a confirmed rollback: no probe, no uncertainty', async () => {
      const result = firstValueFrom(auth.login(form)).catch((error: unknown) => error);
      (await loginPost()).flush(null, { status: 503, statusText: 'Synthetic', headers: { 'X-Inktoy-Auth-Outcome': 'not-applied' } });
      expect(await result).toBeInstanceOf(HttpErrorResponse);
      expect(auth.session().phase).toBe('signed-out');
      http.expectNone(() => true);
    });

    for (const [label, answer] of [
      ['a 5xx without the outcome header (intermediary)', (r: Awaited<ReturnType<typeof loginPost>>) => r.flush(null, { status: 502, statusText: 'Bad Gateway' })],
      ['a 503 reporting an unknown outcome', (r: Awaited<ReturnType<typeof loginPost>>) => r.flush(null, { status: 503, statusText: 'Synthetic', headers: { 'X-Inktoy-Auth-Outcome': 'unknown' } })],
      ['a lost response', (r: Awaited<ReturnType<typeof loginPost>>) => r.error(new ProgressEvent('error'))],
    ] as const) {
      it(`${label} is uncertain: the server is asked, the login is never resent and a session found is only offered`, async () => {
        const result = firstValueFrom(auth.login(form), { defaultValue: 'completed' });
        answer(await loginPost());
        expect(auth.session().phase).toBe('login-uncertain');
        expect(auth.getSessionId()).toBeNull();
        probe().flush(sessionState(B, 'synthetic-typed-user'));
        expect(await result).toBe('completed');
        expect(auth.session().phase).toBe('confirming');
        expect(auth.identityCandidate()).toMatchObject({ binding: B, origin: 'uncertain-login' });
        expect(auth.identityNotice()).toContain('Es posible que tu inicio de sesión se haya completado');
        expect(localStorage.getItem(key)).toBeNull();
        http.expectNone(r => r.method === 'POST');
      });
    }

    it('uncertain with no session at the server: reported as not completed, signed out, nothing resent', async () => {
      const result = firstValueFrom(auth.login(form)).catch((error: unknown) => error);
      (await loginPost()).error(new ProgressEvent('error'));
      const reply = none();
      probe().flush(reply.body, reply.init);
      const error = await result as LoginUncertainError;
      expect(error).toBeInstanceOf(LoginUncertainError);
      expect(error.verified).toBe(true);
      expect(auth.session().phase).toBe('signed-out');
      http.expectNone(r => r.method === 'POST');
    });

    it('uncertain and the server cannot be reached either: the user is told it may have completed', async () => {
      const result = firstValueFrom(auth.login(form)).catch((error: unknown) => error);
      (await loginPost()).error(new ProgressEvent('error'));
      probe().error(new ProgressEvent('error'));
      const error = await result as LoginUncertainError;
      expect(error.verified).toBe(false);
      expect(error.message).toContain('Puede haberse completado');
      expect(auth.session().phase).toBe('signed-out');
    });

    it('a login that exceeds its twenty second plazo is cancelled and treated as uncertain', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
      const result = firstValueFrom(auth.login(form)).catch((error: unknown) => error);
      const request = await loginPost();
      vi.advanceTimersByTime(19_999);
      expect(request.cancelled).toBe(false);
      vi.advanceTimersByTime(1);
      expect(request.cancelled).toBe(true);
      expect(auth.session().phase).toBe('login-uncertain');
      const reply = none();
      probe().flush(reply.body, reply.init);
      expect(await result).toBeInstanceOf(LoginUncertainError);
    });
  });

  describe('pending logout', () => {
    const learnRequest = () => coordinatedRequest(http, r => r.method === 'GET'
      && r.url.endsWith('/auth/session') && r.headers.has('X-Inktoy-Session'));

    async function closeWithFailure() {
      localStorage.setItem(key, A);
      auth.getSessionId();
      const { instanceId, generation } = auth.session();
      auth.signOut({ instanceId, generation });
      (await learnRequest()).flush(sessionState(A));           // the tab learns the CSRF token of the session it closes
      logoutPosts()[0].flush(null, { status: 503, statusText: 'Synthetic' });
      await locks();
    }

    it('persists a non-secret marker, withdraws every view and never says the server closed it', async () => {
      await closeWithFailure();
      expect(auth.session()).toMatchObject({ phase: 'logout-pending', instanceId: null });
      expect(auth.logoutPending()).toBe(true);
      expect(JSON.parse(localStorage.getItem(pendingKey)!)).toEqual({ v: 1, bindingId: A, userId: 'unverified', autoRetries: 0 });
      expect(auth.logoutMessage()).toContain('No se pudo confirmar el cierre');
      expect(auth.logoutMessage()).not.toMatch(/Sesión cerrada\./);
      expect(auth.getSessionId()).toBeNull();
      expect(localStorage.getItem(key)).toBeNull();
    });

    it('survives a reload: the view stays withdrawn and the closure is retried automatically only once', async () => {
      await closeWithFailure();
      reload();
      auth.resumeColdStart();
      expect(auth.session().phase).toBe('logout-pending');
      probe().flush(sessionState(A));                          // the same session is still valid at the server
      (await learnRequest()).flush(sessionState(A));           // exact read that learns the CSRF token for the retry
      expect(JSON.parse(localStorage.getItem(pendingKey)!).autoRetries).toBe(1);
      logoutPosts()[0].flush(null, { status: 503, statusText: 'Synthetic' });
      await locks();
      expect(auth.session().phase).toBe('logout-pending');
      reload();
      auth.resumeColdStart();
      probe().flush(sessionState(A));
      expect(logoutPosts()).toHaveLength(0);                   // after one automatic attempt only explicit retries remain
      http.expectNone(() => true);
      expect(auth.session().phase).toBe('logout-pending');
    });

    it('an explicit retry is bound exactly to the session that was being closed and settles the marker', async () => {
      await closeWithFailure();
      const outcome = firstValueFrom(auth.retryLogout());
      const learn = await learnRequest();
      expect(learn.request.headers.get('X-Inktoy-Session')).toBe(A);
      learn.flush(sessionState(A));
      const post = logoutPosts()[0];
      expect(post.request.headers.get('X-Inktoy-Session')).toBe(A);
      post.flush(null, { status: 204, statusText: 'No Content' });
      expect(await outcome).toBe('confirmed');
      await locks();
      expect(localStorage.getItem(pendingKey)).toBeNull();
      expect(auth.session().phase).toBe('signed-out');
      expect(auth.logoutMessage()).toBe('Sesión cerrada.');
    });

    it('after a reload a cookie that is now another session clears the marker and asks for confirmation instead', async () => {
      await closeWithFailure();
      reload();
      auth.resumeColdStart();
      probe().flush(sessionState(C, 'synthetic-other'));
      await locks();
      expect(auth.identityCandidate()).toMatchObject({ binding: C, origin: 'pending-logout' });
      expect(logoutPosts()).toHaveLength(0);
      expect(localStorage.getItem(pendingKey)).toBeNull();
    });

    it('after a reload a cookie the server no longer accepts clears the marker and says the server never confirmed it', async () => {
      await closeWithFailure();
      reload();
      auth.resumeColdStart();
      const reply = none();
      probe().flush(reply.body, reply.init);
      await locks();
      expect(auth.session().phase).toBe('signed-out');
      expect(localStorage.getItem(pendingKey)).toBeNull();
      expect(auth.logoutMessage()).toContain('el servidor no llegó a confirmar el cierre');
    });

    it('a 409 on the revocation means the cookie is another session: nothing was closed and the identity is shown', async () => {
      localStorage.setItem(key, A);
      auth.getSessionId();
      const { instanceId, generation } = auth.session();
      auth.signOut({ instanceId, generation });
      (await learnRequest()).flush(sessionState(A));
      logoutPosts()[0].flush({ code: 'AUTH_SESSION_MISMATCH' }, { status: 409, statusText: 'Synthetic' });
      await locks();
      probe().flush(sessionState(C, 'synthetic-other'));
      expect(auth.identityCandidate()?.binding).toBe(C);
      expect(localStorage.getItem(pendingKey)).toBeNull();
      expect(auth.logoutMessage()).toContain('otra sesión');
    });

    it('signing in again while the closure is pending replaces that exact session atomically and clears the marker', async () => {
      await closeWithFailure();
      const signedIn = firstValueFrom(auth.login(form));
      const post = await coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login'));
      expect(post.request.body).toMatchObject({ expectedBinding: A });
      post.flush(sessionState(C, 'synthetic-new'));
      await signedIn;
      expect(localStorage.getItem(pendingKey)).toBeNull();
      expect(auth.logoutPending()).toBe(false);
      expect(auth.getBinding()).toBe(C);
    });

    it('when the marker cannot be persisted the state stays in memory and the user is warned not to reload', async () => {
      const original = Storage.prototype.setItem;
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, name: string, value: string) {
        if (name === pendingKey) throw new DOMException('quota', 'QuotaExceededError');
        return original.call(this, name, value);
      });
      await closeWithFailure();
      expect(localStorage.getItem(pendingKey)).toBeNull();
      expect(auth.session().phase).toBe('logout-pending');
      expect(auth.logoutNotPersisted()).toBe(true);
      expect(auth.logoutMessage()).toContain('no recargues esta página');
    });

    it('another tab that starts or settles a closure moves this tab to and from the pending state', async () => {
      localStorage.setItem(pendingKey, JSON.stringify({ v: 1, bindingId: A, userId: 'synthetic-user', autoRetries: 0 }));
      window.dispatchEvent(new StorageEvent('storage', { key: pendingKey }));
      expect(auth.session().phase).toBe('logout-pending');
      localStorage.removeItem(pendingKey);
      window.dispatchEvent(new StorageEvent('storage', { key: pendingKey }));
      expect(auth.session().phase).toBe('signed-out');
    });

    it('an unreadable marker is discarded, never interpreted', () => {
      localStorage.setItem(pendingKey, '{"v":1,"bindingId":"has space","userId":"x","autoRetries":0}');
      auth.resumeColdStart();
      expect(auth.session().phase).not.toBe('logout-pending');
      expect(localStorage.getItem(pendingKey)).toBeNull();
      probes().forEach(read => read.flush(none().body, none().init));
    });
  });
});
