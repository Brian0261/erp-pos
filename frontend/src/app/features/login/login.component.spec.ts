import { coordinatedRequest } from '../../core/auth/testing/coordinated-request';
import '../../core/auth/testing/csrf-contract';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, provideZonelessChangeDetection, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { userEvent } from 'vitest/browser';
import { filter, firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { AuthService } from '../../core/auth/auth.service';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { LoginComponent } from './login.component';

const key = 'erp_pos_session:localhost';
const pendingKey = 'erp_pos_logout_pending:localhost';
const a = 'synthetic-owner-a';
const b = 'synthetic-owner-b';
const keep = 'synthetic-existing-session';
const profile = (actor: string, role = 'ADMIN') => ({
  id: actor, username: actor, email: actor + '@example.invalid', roles: [role],
});
const credential = (token: string) => ({ bindingId: token, csrfToken: 'synthetic-csrf-token-0001', user: profile(token) });

@Component({ changeDetection: ChangeDetectionStrategy.Eager,
 template: '<p>Destino estable</p>' })
class DashboardDestination {}

const shell = routes.find(r => r.path === '' && r.children)!;
const login = routes.find(r => r.path === 'login')!;
const probeRoutes = [
  login,
  { ...shell, children: [{ path: 'dashboard', component: DashboardDestination }] },
];

describe('LoginComponent session ownership', () => {
  let saved: string | null, auth: AuthService, http: HttpTestingController;
  let router: Router, harness: RouterTestingHarness;
  const me = (r: {url: string}) => r.url.endsWith('/auth/me');

  beforeEach(async () => {
    saved = localStorage.getItem(key);
    localStorage.removeItem(key);
    localStorage.removeItem(pendingKey);
    TestBed.configureTestingModule({providers: [
      provideRouter(probeRoutes), provideZonelessChangeDetection(),
      provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting(),
    ]});
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    harness = await RouterTestingHarness.create();
  });

  afterEach(() => {
    try { http.verify(); } finally {
      TestBed.resetTestingModule();
      localStorage.removeItem(pendingKey);
      if (saved === null) localStorage.removeItem(key); else localStorage.setItem(key, saved);
    }
  });

  function ended(url: string) {
    return firstValueFrom(router.events.pipe(
      filter(event => event instanceof NavigationEnd && event.urlAfterRedirects === url),
    ));
  }

  /** Arranque en frio de la vista de acceso: el servidor responde que este navegador aun no tiene sesion. */
  function noServerSession() {
    for (const probe of http.match(r => r.method === 'GET' && r.url.endsWith('/auth/session'))) {
      probe.flush({ code: 'AUTHENTICATION_REQUIRED' }, { status: 401, statusText: 'Unauthorized' });
    }
  }

  async function loginPage() {
    const page = await harness.navigateByUrl('/login', LoginComponent);
    noServerSession();
    await harness.fixture.whenStable();
    return page;
  }

  async function prepare(username = 'synthetic-user') {
    const root = harness.routeNativeElement!;
    for (const [control, value] of [['usernameOrEmail', username], ['password', 'synthetic-input']]) {
      const input = root.querySelector<HTMLInputElement>('input[formcontrolname="' + control + '"]')!;
      input.value = value;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await harness.fixture.whenStable();
  }

  function postLogin() {
    return coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login'));
  }

  async function submit(username?: string) {
    await prepare(username);
    (harness.routeNativeElement!.querySelector('button[type=submit]') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    return postLogin();
  }

  async function appDestination() {
    await harness.navigateByUrl('/dashboard');
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(keep));
    await harness.fixture.whenStable();
  }

  async function replaceFromDocument(value: string | null) {
    const frame = document.createElement('iframe');
    document.body.append(frame);
    let notify: ((event: StorageEvent) => void) | undefined;
    try {
      const delivered = new Promise<StorageEvent>(resolve => {
        notify = event => {
          if (event.key === key) resolve(event);
        };
        window.addEventListener('storage', notify);
      });
      const storage = frame.contentWindow!.localStorage;
      if (value === null) storage.removeItem(key);
      else storage.setItem(key, value);
      expect((await delivered).isTrusted).toBe(true);
      await harness.fixture.whenStable();
    } finally {
      if (notify) window.removeEventListener('storage', notify);
      frame.remove();
    }
  }

  it('legitimate login persists, settles and routes through the real shell', async () => {
    const page = await loginPage();
    const request = await submit();
    expect(page.loading).toBe(true);
    const done = ended('/dashboard');
    request.flush(credential(a));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(a));
    expect(auth.getBinding()).toBe(a);
    expect(page.loading).toBe(false);
    expect(request.cancelled).toBe(true);
  });

  it('genuine 401 remains visible and a later valid attempt succeeds', async () => {
    const page = await loginPage();
    const failed = await submit();
    failed.flush(null, {status:401,statusText:'Synthetic denial'});
    await harness.fixture.whenStable();
    expect(page.errorMessage).toMatch(/Credenciales/);
    expect(harness.routeNativeElement?.querySelector('.error')?.textContent).toMatch(/Credenciales/);
    expect(harness.routeNativeElement?.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(false);
    expect(page.loading).toBe(false);
    expect(auth.getBinding()).toBeNull();
    const valid = await submit();
    const done = ended('/dashboard');
    valid.flush(credential(b));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(b));
    expect(auth.getBinding()).toBe(b);
  });

  it('leaving Login destroys the owner before the response', async () => {
    localStorage.setItem(key, keep);
    const page = await loginPage();
    const request = await submit();
    await appDestination();
    expect(harness.routeNativeElement!.querySelector('app-login')).toBeNull();
    expect(request.cancelled).toBe(true);
    expect(auth.getBinding()).toBe(keep);
    expect(router.url).toBe('/dashboard');
  });

  it('cancels on local logout and permits a new login in the same view', async () => {
    const page = await loginPage();
    const request = await submit();
    auth.logout();
    expect(request.cancelled).toBe(true);
    expect(auth.getBinding()).toBeNull();
    expect(router.url).toBe('/login');
    expect(page.loading).toBe(false);

    const fresh = await submit();
    const done = ended('/dashboard');
    fresh.flush(credential(b));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(b));
    expect(auth.getBinding()).toBe(b);
  });

  it('native cross-document logout invalidates a pending login', async () => {
    localStorage.setItem(key, keep);
    const page = await loginPage();
    const request = await submit();
    await replaceFromDocument(null);
    expect(request.cancelled).toBe(true);
    expect(auth.getBinding()).toBeNull();
    expect(router.url).toBe('/login');
  });

  it('cancels a pending Login when another document establishes session B', async () => {
    const page = await loginPage();
    const request = await submit();
    await replaceFromDocument(b);
    expect(request.cancelled).toBe(true);
    expect(auth.getBinding()).toBe(b);
    expect(router.url).toBe('/login');
    expect(page.errorMessage).toBe('');
    expect(page.loading).toBe(false);
  });

  it('retains B after a new mount cancels its predecessor', async () => {
    localStorage.setItem(key, keep);
    await loginPage();
    const original = await submit('synthetic-a');
    await appDestination();
    await loginPage();
    const replacement = await submit('synthetic-b');
    const done = ended('/dashboard');
    replacement.flush(credential(b));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(b));
    expect(original.cancelled).toBe(true);
    expect(auth.getBinding()).toBe(b);
    // SEC-SESSION-1D: the replacement is atomic on the server; the replaced session is never revoked afterwards.
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
  });

  it('the actual disabled form suppresses a second trusted Enter', async () => {
    const page = await loginPage();
    await prepare();
    const input = harness.routeNativeElement!.querySelector('input[formcontrolname=password]') as HTMLInputElement;
    const trusted: boolean[] = [];
    input.addEventListener('keydown', e => { if (e.key === 'Enter') trusted.push(e.isTrusted); });
    input.focus();
    await userEvent.keyboard('{Enter}');
    const req = await postLogin();
    await harness.fixture.whenStable();
    expect((harness.routeNativeElement!.querySelector('button[type=submit]') as HTMLButtonElement).disabled).toBe(true);
    await userEvent.keyboard('{Enter}');
    http.expectNone(r => r.url.endsWith('/auth/login'));
    expect(trusted).toEqual([true,true]);
    req.flush(null,{status:401,statusText:'Synthetic error'});
  });

  // SEC-SESSION-1C: truthful sign-out notice and the login quota message.
  const closingNotice = () => harness.routeNativeElement!.querySelector('[data-session-closing]');
  const logoutPost = () => coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/logout'));

  async function signOutThenOpenLogin() {
    localStorage.setItem(key, keep);
    auth.getSessionId();
    const { instanceId, generation } = auth.session();
    auth.signOut({ instanceId, generation });
    // The tab never verified this session, so the CSRF token is learned first with one exact session read.
    (await coordinatedRequest(http, r => r.method === 'GET' && r.url.endsWith('/auth/session')))
      .flush({ bindingId: keep, csrfToken: 'synthetic-csrf-token-0001' });
    expect(localStorage.getItem(key)).toBeNull(); // The exact CSRF read follows the queued marker removal.
    await loginPage();
    await harness.fixture.whenStable();
  }

  it('shows a status notice while the server closure is pending and moves focus to the user field', async () => {
    await signOutThenOpenLogin();
    const notice = closingNotice()!;
    expect(notice.getAttribute('role')).toBe('status');
    expect(notice.textContent?.trim()).toBe('Cerrando la sesión en el servidor…');
    expect(document.activeElement).toBe(harness.routeNativeElement!.querySelector('input[formcontrolname="usernameOrEmail"]'));
    (await logoutPost()).flush(null, { status: 204, statusText: 'No Content' });
    await harness.fixture.whenStable();
    expect(closingNotice()).toBe(notice); // same live region: the update is announced
    expect(notice.textContent?.trim()).toBe('Sesión cerrada.');
    expect(harness.routeNativeElement!.querySelectorAll('[role="status"]')).toHaveLength(1);
  });

  const UNCONFIRMED = 'No se pudo confirmar el cierre de la sesión en el servidor. La sesión puede seguir vigente hasta que expire y cerrar el navegador no la elimina. Reintenta el cierre o avisa al administrador.';

  for (const outcome of [
    { label: '401', respond: (r: Awaited<ReturnType<typeof logoutPost>>) => r.flush(null, { status: 401, statusText: 'Synthetic' }),
      text: 'Sesión cerrada. El servidor ya no aceptaba esta sesión.' },
    { label: '503', respond: (r: Awaited<ReturnType<typeof logoutPost>>) => r.flush(null, { status: 503, statusText: 'Synthetic' }),
      text: UNCONFIRMED },
    { label: 'a lost response', respond: (r: Awaited<ReturnType<typeof logoutPost>>) => r.error(new ProgressEvent('error')),
      text: UNCONFIRMED },
  ]) {
    it('reports the outcome truthfully after ' + outcome.label, async () => {
      await signOutThenOpenLogin();
      outcome.respond(await logoutPost());
      await harness.fixture.whenStable();
      expect(closingNotice()!.textContent?.trim()).toBe(outcome.text);
      expect(auth.getBinding()).toBeNull();
    });
  }

  it('a successful new login removes the notice', async () => {
    await signOutThenOpenLogin();
    (await logoutPost()).flush(null, { status: 204, statusText: 'No Content' });
    await harness.fixture.whenStable();
    expect(closingNotice()).not.toBeNull();
    const fresh = await submit(b);
    const done = ended('/dashboard');
    fresh.flush(credential(b));
    await done;
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile(b));
    expect(auth.logoutMessage()).toBeNull();
    expect(auth.getBinding()).toBe(b);
  });

  it('shows the quota message on 429 and keeps the form usable', async () => {
    const page = await loginPage();
    const request = await submit();
    request.flush(null, { status: 429, statusText: 'Synthetic', headers: { 'Retry-After': '120' } });
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement!.querySelector('.error')?.textContent?.trim()).toBe(
      'Se alcanzó el límite de inicios de sesión. Espera unos minutos o avisa al administrador.');
    expect(page.loading).toBe(false);
  });

  it('keeps the generic credential message on 401 and the connection message on 503', async () => {
    const page = await loginPage();
    (await submit()).flush(null, { status: 401, statusText: 'Synthetic' });
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement!.querySelector('.error')?.textContent?.trim()).toBe('Credenciales invalidas');
    // Un 503 con la cabecera `not-applied` acredita rollback: el servidor no hizo nada y el login puede repetirse.
    (await submit()).flush(null, { status: 503, statusText: 'Synthetic', headers: { 'X-Inktoy-Auth-Outcome': 'not-applied' } });
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement!.querySelector('.error')?.textContent).toContain('El servicio de inicio de sesión no está disponible');
    expect(page.loading).toBe(false);
    expect(auth.session().phase).toBe('signed-out');
    http.expectNone(r => r.url.endsWith('/auth/session'));
  });

  it('explains a 409 (another session present or changed) without adopting it and keeps the form usable', async () => {
    const page = await loginPage();
    (await submit()).flush({ code: 'LOGIN_SESSION_PRESENT' }, { status: 409, statusText: 'Synthetic' });
    await harness.fixture.whenStable();
    // El servidor dice a quien pertenece la cookie del navegador; nada se adopta sin una accion explicita.
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/auth/session'))
      .flush({ bindingId: keep, csrfToken: 'synthetic-csrf-token-0001', user: profile('synthetic-present') });
    await harness.fixture.whenStable();
    const confirmation = harness.routeNativeElement!.querySelector('[data-identity-confirmation]')!;
    expect(confirmation.textContent).toContain('synthetic-present');
    expect(confirmation.textContent).toContain('Continuar como synthetic-present');
    expect(harness.routeNativeElement!.querySelector('form')).toBeNull();
    expect(auth.getBinding()).toBeNull();
    expect(localStorage.getItem(key)).toBeNull();
    expect(page.loading).toBe(false);
  });

  // SEC-SESSION-1D: explicit identity decisions, pending closure and superseded cookie (accessible, never silent).
  const sessionRead = (r: { method: string; url: string }) => r.method === 'GET' && r.url.endsWith('/auth/session');
  const present = { bindingId: keep, expiresAt: '2030-01-01T00:00:00Z', csrfToken: 'synthetic-csrf-token-0001', user: profile('synthetic-present') };

  it('a cold start whose cookie belongs to a session shows who it is, focuses the explanation and adopts nothing', async () => {
    const root = () => harness.routeNativeElement!;
    await harness.navigateByUrl('/login', LoginComponent);
    http.expectOne(sessionRead).flush(present);
    await harness.fixture.whenStable();
    const panel = root().querySelector('[data-identity-confirmation]')!;
    expect(panel.querySelector('h2')?.textContent).toContain('Este navegador ya tiene una sesión');
    expect(panel.querySelector('[data-identity-user]')?.textContent).toContain('synthetic-present');
    expect([...panel.querySelectorAll('button')].map(b => b.textContent?.trim())).toEqual(['Continuar como synthetic-present', 'Cambiar de usuario']);
    expect(root().querySelector('form')).toBeNull();
    expect(document.activeElement).toBe(panel.querySelector('h2'));
    expect(localStorage.getItem(key)).toBeNull();
    expect(auth.getSessionId()).toBeNull();
  });

  it('"Continuar como X" confirms the same binding and installs it; "Cambiar de usuario" opens the form that replaces it', async () => {
    await harness.navigateByUrl('/login', LoginComponent);
    http.expectOne(sessionRead).flush(present);
    await harness.fixture.whenStable();
    const buttons = () => [...harness.routeNativeElement!.querySelectorAll<HTMLButtonElement>('[data-identity-confirmation] button')];
    buttons()[1].click();
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement!.querySelector('[data-switching]')).not.toBeNull();
    expect(harness.routeNativeElement!.querySelector('form')).not.toBeNull();
    (harness.routeNativeElement!.querySelector('[data-switching] + button') as HTMLButtonElement).click();
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement!.querySelector('[data-identity-confirmation]')).not.toBeNull();
    const done = ended('/dashboard');
    buttons()[0].click();
    http.expectOne(sessionRead).flush(present);
    await done;
    expect(JSON.parse(localStorage.getItem(key)!).binding).toBe(keep);
    await harness.fixture.whenStable();
    http.expectOne(me).flush(profile('synthetic-present'));
  });

  it('an unconfirmed closure offers an explicit retry as the focused control and the retry settles it', async () => {
    localStorage.setItem(key, keep);
    auth.getSessionId();
    const { instanceId, generation } = auth.session();
    auth.signOut({ instanceId, generation });
    (await coordinatedRequest(http, sessionRead)).flush({ ...present, user: profile('synthetic-present') });
    (await logoutPost()).error(new ProgressEvent('error'));
    await loginPage();
    await harness.fixture.whenStable();
    const retry = harness.routeNativeElement!.querySelector<HTMLButtonElement>('[data-logout-pending]')!;
    expect(retry.textContent?.trim()).toBe('Reintentar cierre');
    expect(document.activeElement).toBe(retry);
    expect(closingNotice()!.textContent).toContain('No se pudo confirmar el cierre de la sesión');
    retry.click();
    (await coordinatedRequest(http, sessionRead)).flush({ ...present, user: profile('synthetic-present') });
    (await logoutPost()).flush(null, { status: 204, statusText: 'No Content' });
    await harness.fixture.whenStable();
    expect(closingNotice()!.textContent?.trim()).toBe('Sesión cerrada.');
    expect(harness.routeNativeElement!.querySelector('[data-logout-pending]')).toBeNull();
  });

  it('a superseded cookie is explained and removed only by the explicit discard action', async () => {
    await harness.navigateByUrl('/login', LoginComponent);
    http.expectOne(sessionRead).flush({ code: 'CREDENTIAL_SUPERSEDED' }, { status: 401, statusText: 'Synthetic' });
    await harness.fixture.whenStable();
    const block = harness.routeNativeElement!.querySelector('[data-credential-superseded]')!;
    expect(block.textContent).toContain('fue sustituida por otro inicio de sesión');
    http.expectNone(r => r.url.endsWith('/auth/credential/discard'));
    block.querySelector('button')!.click();
    const discard = await vi.waitFor(() => http.expectOne(r => r.method === 'POST' && r.url.endsWith('/auth/credential/discard')));
    discard.flush(null, { status: 204, statusText: 'No Content' });
    await vi.waitFor(() => expect(auth.credentialIssue()).toBeNull());
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement!.querySelector('[data-credential-superseded]')).toBeNull();
    expect(harness.routeNativeElement!.querySelector('[data-identity-notice]')?.textContent).toContain('Se descartó la sesión anterior');
  });
});
