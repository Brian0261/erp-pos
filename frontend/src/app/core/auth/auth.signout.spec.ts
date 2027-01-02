import { coordinatedRequest } from './testing/coordinated-request';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpErrorResponse, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { firstValueFrom } from 'rxjs';

import { jwtInterceptor } from '../interceptors/jwt.interceptor';
import { AuthService, SessionView } from './auth.service';
import { REVOCATION_CREDENTIAL } from './bound-auth-context';

/**
 * SEC-SESSION-1C — user-initiated sign-out with server-side revocation. Synthetic credentials only.
 * The revocation request carries the credential of the session the user chose to close, never the current one,
 * and its outcome is reported truthfully without ever affecting a later session.
 */
const UNCONFIRMED = 'No se pudo confirmar el cierre de la sesión en el servidor. La sesión puede seguir vigente hasta que expire y cerrar el navegador no la elimina. Reintenta el cierre o avisa al administrador.';

describe('AuthService signOut (server revocation)', () => {
  const key = 'erp_pos_session:localhost';
  const csrf = 'synthetic-csrf-token-0001';
  const closed = 'synthetic-closed-credential';
  const other = 'synthetic-other-credential';
  const next = 'synthetic-next-credential';
  const loginForm = { usernameOrEmail: 'synthetic', password: 'synthetic-password' };
  let auth: AuthService;
  let http: HttpTestingController;
  let saved: string | null;

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, closed);
    TestBed.configureTestingModule({ providers: [provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()] });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      localStorage.removeItem('erp_pos_logout_pending:localhost');
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });

  const logoutRequests = () => http.match(r => r.url.endsWith('/auth/logout'));
  const settleLocks = () => navigator.locks.request(key, () => {});

  /** `learn`: the tab already knows the CSRF token of the session (verified); otherwise it must read it first. */
  function view(learn = true): SessionView {
    auth.getSessionId(); // reconcile as the shell does on every render
    if (learn) {
      auth.loadCsrf(auth.getSessionId() ?? '').subscribe();
      http.expectOne(r => r.url.endsWith('/auth/session')).flush({ bindingId: closed, csrfToken: csrf });
    }
    const { instanceId, generation } = auth.session();
    return { instanceId, generation };
  }

  async function expectRevocation(credential: string) {
    const found = await coordinatedRequest(http, r => r.url.endsWith('/auth/logout'));
    expect(found.request.method).toBe('POST');
    expect(found.request.url).toBe('/api/v1/auth/logout');
    expect(found.request.body).toBeNull();
    expect(found.request.headers.has('Authorization')).toBe(false);
    expect(found.request.headers.get('X-Inktoy-Session')).toBe(credential);
    expect(found.request.headers.get('X-XSRF-TOKEN')).toBe(csrf);
    expect(found.request.context.get(REVOCATION_CREDENTIAL)?.binding).toBe(credential);
    return found;
  }

  it('closes locally at once, revokes the closed credential and reports the confirmed outcome', async () => {
    const shown = view();
    expect(auth.logoutMessage()).toBeNull();
    auth.signOut(shown);
    expect(auth.getBinding()).toBeNull();
    expect(auth.isAuthenticated()).toBe(false);
    expect(auth.logoutMessage()).toBe('Cerrando la sesión en el servidor…');
    const request = await expectRevocation(closed);
    expect(localStorage.getItem(key)).toBeNull();
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(auth.logoutMessage()).toBe('Sesión cerrada.');
  });

  it('reports a credential the server no longer accepted, without a further logout or request', async () => {
    auth.signOut(view());
    (await expectRevocation(closed)).flush(null, { status: 401, statusText: 'Synthetic' });
    await settleLocks();
    expect(auth.logoutMessage()).toBe('Sesión cerrada. El servidor ya no aceptaba esta sesión.');
    expect(logoutRequests()).toHaveLength(0);
    expect(auth.getBinding()).toBeNull();
  });

  for (const failure of [
    { label: '503', status: 503 },
    { label: '500', status: 500 },
    { label: 'network error', status: 0 },
  ]) {
    it('says the server closure is unconfirmed after ' + failure.label + ' and keeps the browser closed', async () => {
      auth.signOut(view());
      (await expectRevocation(closed)).error(new ProgressEvent('error'), { status: failure.status, statusText: 'Synthetic' });
      await settleLocks();
      expect(auth.logoutMessage()).toBe(UNCONFIRMED);
      expect(auth.getBinding()).toBeNull();
      expect(localStorage.getItem(key)).toBeNull();
      // El cierre no confirmado persiste como marcador no secreto y retira las vistas: solo un reintento explicito lo resuelve.
      expect(auth.session().phase).toBe('logout-pending');
      expect(JSON.parse(localStorage.getItem('erp_pos_logout_pending:localhost')!)).toEqual(
        { v: 1, bindingId: closed, userId: 'unverified', autoRetries: 0 });
    });
  }

  it('gives up after ten seconds, cancels the request and never claims the server confirmed it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'clearTimeout', 'clearInterval'] });
    auth.signOut(view());
    const request = await expectRevocation(closed);
    vi.advanceTimersByTime(9_999);
    expect(auth.logoutMessage()).toBe('Cerrando la sesión en el servidor…');
    expect(request.cancelled).toBe(false);
    vi.advanceTimersByTime(1);
    expect(request.cancelled).toBe(true);
    expect(auth.logoutMessage()).toContain('No se pudo confirmar el cierre de la sesión en el servidor');
    expect(auth.session().phase).toBe('logout-pending');
    vi.useRealTimers();
    await settleLocks();
  });

  it('never revokes or closes a different identity: the view the user saw is no longer the current instance', async () => {
    const shown = view();
    localStorage.setItem(key, other); // another tab signed in as someone else
    expect(auth.signOut(shown)).toBe('superseded');
    expect(logoutRequests()).toHaveLength(0);
    expect(auth.logoutMessage()).toBeNull();
    await settleLocks();
    expect(localStorage.getItem(key)).toBe(other); // the new identity is still stored
    expect(auth.getBinding()).toBe(other); // and still the current session of this tab
  });

  it('a stale view of A leaves the v1 identity B that another tab installed stored, verifiable and in use', async () => {
    const shown = view();
    const installed = JSON.stringify({ version: 2, instanceId: crypto.randomUUID(), binding: other });
    localStorage.setItem(key, installed); // another tab installed B; this tab has not processed the event
    expect(auth.signOut(shown)).toBe('superseded');
    await settleLocks();
    expect(logoutRequests()).toHaveLength(0);
    expect(localStorage.getItem(key)).toBe(installed);
    expect(auth.getBinding()).toBe(other);
    const verified = firstValueFrom(auth.verifySession());
    const read = http.expectOne(r => r.url.endsWith('/auth/me'));
    expect(read.request.headers.get('X-Inktoy-Session')).toBe(other);
    read.flush({ id: 'synthetic-b', username: 'b', email: 'b@example.invalid', roles: ['CAJERO'] });
    expect((await verified)?.id).toBe('synthetic-b');
    expect(auth.session().phase).toBe('active');
    expect(auth.logoutMessage()).toBeNull();
  });

  it('a stale click never cancels a sign-in that is in progress in this tab', async () => {
    const shown = view();
    localStorage.removeItem(key); // another tab signed out: nothing is left to close here
    const committed = firstValueFrom(auth.login(loginForm));
    expect(auth.signOut(shown)).toBe('closed');
    (await coordinatedRequest(http, r => r.url.endsWith('/auth/login'))).flush({ bindingId: next, csrfToken: 'synthetic-csrf-token-0001' });
    await committed;
    expect(auth.getBinding()).toBe(next);
    expect(logoutRequests()).toHaveLength(0);
  });

  it('the local removal stays conditional: an identity installed between the click and the removal is kept', async () => {
    const shown = view();
    let release!: () => void;
    let granted!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { granted = resolve; });
    const held = navigator.locks.request(key, () => { granted(); return hold; });
    await ready;
    expect(auth.signOut(shown)).toBe('closed');
    expect(logoutRequests()).toHaveLength(0); // Dispatch waits for the same native lock as marker removal.
    const installed = JSON.stringify({ version: 2, instanceId: crypto.randomUUID(), binding: other });
    localStorage.setItem(key, installed); // another tab signs in before the queued removal gets the lock
    release();
    await held;
    await settleLocks();
    http.expectOne(r => r.url.endsWith('/auth/session')).flush(null, { status: 401, statusText: 'Synthetic' });
    expect(localStorage.getItem(key)).toBe(installed);
    expect(auth.getBinding()).toBe(other);
    expect(logoutRequests()).toHaveLength(0);
  });

  it('a second click on the same view sends nothing', async () => {
    const shown = view();
    auth.signOut(shown);
    auth.signOut(shown);
    (await expectRevocation(closed)).flush(null, { status: 204, statusText: 'No Content' });
    expect(logoutRequests()).toHaveLength(0);
    await settleLocks();
  });

  it('ignores a stale view (wrong generation or instance) and a signed-out service', async () => {
    const shown = view();
    expect(auth.signOut({ ...shown, generation: shown.generation + 1 })).toBe('superseded');
    expect(auth.signOut({ ...shown, instanceId: 'synthetic-unknown-instance' })).toBe('superseded');
    expect(logoutRequests()).toHaveLength(0);
    await settleLocks();
    expect(auth.getBinding()).toBe(closed); // a stale click closes nothing
    localStorage.removeItem(key);
    auth.signOut({ instanceId: null, generation: 0 });
    expect(logoutRequests()).toHaveLength(0);
    expect(auth.logoutMessage()).toBeNull();
  });

  it('a later login drops the notice; the late result of the old revocation never touches the new session', async () => {
    auth.signOut(view());
    const revocation = await expectRevocation(closed);
    const committed = firstValueFrom(auth.login(loginForm));
    http.expectNone(r => r.url.endsWith('/auth/login'));
    revocation.flush(null, { status: 204, statusText: 'No Content' });
    (await coordinatedRequest(http, r => r.url.endsWith('/auth/login'))).flush({ bindingId: next, csrfToken: 'synthetic-csrf-token-0001' });
    await committed;
    expect(auth.logoutMessage()).toBeNull();
    expect(auth.getBinding()).toBe(next);
    expect(localStorage.getItem(key)).toContain(next);
    expect(logoutRequests()).toHaveLength(0);
  });

  it('a late failure of the old revocation does not log out the new session either', async () => {
    auth.signOut(view());
    const revocation = await expectRevocation(closed);
    const committed = firstValueFrom(auth.login(loginForm));
    http.expectNone(r => r.url.endsWith('/auth/login'));
    revocation.flush(null, { status: 401, statusText: 'Synthetic' });
    (await coordinatedRequest(http, r => r.url.endsWith('/auth/login'))).flush({ bindingId: next, csrfToken: 'synthetic-csrf-token-0001' });
    await committed;
    expect(auth.getBinding()).toBe(next);
    expect(auth.logoutMessage()).toBeNull();
  });

  it('a server 401 on an ordinary request ends the session locally and never calls the server to revoke', async () => {
    auth.getSessionId();
    let failure: unknown;
    auth.me().subscribe({ error: error => failure = error });
    http.expectOne(r => r.url.endsWith('/auth/me')).flush(null, { status: 401, statusText: 'Synthetic' });
    await settleLocks();
    expect(failure instanceof HttpErrorResponse).toBe(true);
    expect(auth.getBinding()).toBeNull();
    expect(auth.session().reason).toBe('ended');
    expect(logoutRequests()).toHaveLength(0);
    expect(auth.logoutMessage()).toBeNull();
  });

  it('learns the CSRF token with one exact session read and then revokes, even while the session is still unverified', async () => {
    const shown = view(false);
    expect(auth.session().phase).toBe('verifying');
    auth.signOut(shown);
    const read = await coordinatedRequest(http, r => r.url.endsWith('/auth/session'));
    expect(read.request.method).toBe('GET');
    expect(read.request.headers.get('X-Inktoy-Session')).toBe(closed);
    expect(read.request.headers.has('X-XSRF-TOKEN')).toBe(false);
    expect(read.request.headers.has('Authorization')).toBe(false);
    read.flush({ bindingId: closed, csrfToken: csrf });
    (await expectRevocation(closed)).flush(null, { status: 204, statusText: 'No Content' });
    await settleLocks();
    expect(auth.logoutMessage()).toBe('Sesión cerrada.');
  });

  it('reports a session the server no longer accepts when learning the token fails with 401, with no logout request', async () => {
    auth.signOut(view(false));
    (await coordinatedRequest(http, r => r.url.endsWith('/auth/session'))).flush(null, { status: 401, statusText: 'Synthetic' });
    await settleLocks();
    expect(logoutRequests()).toHaveLength(0);
    expect(auth.logoutMessage()).toBe('Sesión cerrada. El servidor ya no aceptaba esta sesión.');
    expect(auth.getBinding()).toBeNull();
  });

  it('says the closure is unconfirmed when the token cannot be learned, and never sends a logout without it', async () => {
    auth.signOut(view(false));
    (await coordinatedRequest(http, r => r.url.endsWith('/auth/session'))).flush(null, { status: 503, statusText: 'Synthetic' });
    await settleLocks();
    expect(logoutRequests()).toHaveLength(0);
    expect(auth.logoutMessage()).toBe(UNCONFIRMED);
    expect(auth.session().phase).toBe('logout-pending');
    expect(auth.getBinding()).toBeNull();
  });

  it('says so truthfully when the browser copy could not be removed, never claiming the browser is disconnected', async () => {
    const shown = view();
    vi.spyOn(navigator.locks, 'request').mockRejectedValue(new Error('Synthetic lock failure'));
    auth.signOut(shown);
    await Promise.resolve();
    await Promise.resolve();
    await vi.waitFor(() => expect(auth.session().phase).toBe('blocked'));
    expect(logoutRequests()).toHaveLength(0);
    expect(auth.logoutMessage()).toContain('No se pudo borrar la sesión de este navegador');
    expect(auth.logoutMessage()).not.toContain('Sesión cerrada.');
  });

  it('never exposes the credential in the notice or in storage after the request settles', async () => {
    auth.signOut(view());
    (await expectRevocation(closed)).flush(null, { status: 204, statusText: 'No Content' });
    await settleLocks();
    expect(String(auth.logoutMessage())).not.toContain(closed);
    expect(localStorage.getItem(key)).toBeNull();
    expect(JSON.stringify(auth.session())).not.toContain(closed);
  });
});
