import { coordinatedRequest } from '../../core/auth/testing/coordinated-request';
import '../../core/auth/testing/csrf-contract';
import { page as browserPage } from 'vitest/browser';
import { HttpClient, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, NgZone, afterNextRender, provideZonelessChangeDetection, signal, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { filter, firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { routes } from '../../app.routes';
import { AuthService } from '../../core/auth/auth.service';
import { BOUND_AUTH_CREDENTIALS, createBoundAuthContext } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { FiscalIssuanceService } from '../../features/billing/data/fiscal-issuance.service';
import { PosStateService } from '../../features/sales/data/pos-state.service';
import { ConfirmDialogService } from '../dialogs/confirm-dialog.service';
import { LayoutComponent } from './layout.component';

@Component({ changeDetection: ChangeDetectionStrategy.Eager,
 template: '<p>Hijo sintético</p>' })
class Child {}

@Component({ changeDetection: ChangeDetectionStrategy.Eager,
 template: '@if (shown()) { <button type="button" id="screen-action">Acción sintética</button> }' })
class FocusChild { readonly shown = signal(true); }

@Component({ changeDetection: ChangeDetectionStrategy.Eager,
 template: '<button type="button" id="screen-own-focus">Foco propio</button>' })
class SelfFocusChild {
  constructor() { afterNextRender(() => document.getElementById('screen-own-focus')?.focus()); }
}

const shell = routes.find(route => route.component === LayoutComponent)!;
const login = routes.find(route => route.path === 'login')!;
const lowStock = shell.children!.find(route => route.path === 'reportes/stock-bajo')!;
const pos = shell.children!.find(route => route.path === 'pos')!;
const createOrder = shell.children!.find(route => route.path === 'compras/ordenes/nueva')!;
const storageKey = 'erp_pos_session:localhost';
const preferenceKeys = ['erp_pos_sidebar_mode', 'erp_pos_sidebar_groups', 'erp_pos_theme'];
const a = 'synthetic-layout-a';
const b = 'synthetic-layout-b';
const profile = (username: string, role: string) => ({
  id: username, username, email: username + '@example.invalid', roles: [role],
});
const me = (request: { url: string }) => request.url.endsWith('/auth/me');
const isLogout = (request: { url: string }) => request.url.endsWith('/auth/logout');
/** The menu closed a session this tab never verified: the CSRF token is learned first with one exact session read. */
const learnCsrf = async (http: HttpTestingController, binding: string) => {
  const read = await coordinatedRequest(http, r => r.method === 'GET' && r.url.endsWith('/auth/session'));
  expect(read.request.headers.get('X-Inktoy-Session')).toBe(binding);
  read.flush({ bindingId: binding, csrfToken: 'synthetic-csrf-token-0001' });
};

describe('Layout profile session ownership', () => {
  let savedStorage: Map<string, string | null>;
  let savedTheme: string | null;
  let router: Router;
  let harness: RouterTestingHarness;
  let http: HttpTestingController;
  let auth: AuthService;
  let zone: NgZone;
  const cleanup = vi.fn<() => void>();
  let onProfileRequest: (() => void) | undefined;

  beforeEach(() => {
    savedStorage = new Map([storageKey, ...preferenceKeys].map(key => [key, localStorage.getItem(key)]));
    savedTheme = document.body.getAttribute('data-theme');
    localStorage.setItem(storageKey, a);
    localStorage.setItem('erp_pos_sidebar_mode', 'expanded');
    localStorage.removeItem('erp_pos_sidebar_groups');
    localStorage.setItem('erp_pos_theme', 'dark');
    onProfileRequest = undefined;

    TestBed.configureTestingModule({ providers: [
      provideZonelessChangeDetection(),
      provideRouter([login, { ...shell, children: [
        { path: 'dashboard', component: Child }, { path: 'child', component: Child }, lowStock,
        { path: 'focus', component: FocusChild }, { path: 'focus-own', component: SelfFocusChild },
        { ...pos, component: Child }, { ...createOrder, component: Child },
      ] }]),
      provideHttpClient(withXhr(), withInterceptors([
        jwtInterceptor,
        (request, next) => {
          if (me(request)) onProfileRequest?.();
          return next(request);
        },
      ])),
      provideHttpClientTesting(),
    ] });
    router = TestBed.inject(Router);
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
    zone = TestBed.inject(NgZone);
    cleanup.mockClear();
    vi.spyOn(TestBed.inject(PosStateService), 'clearAll').mockImplementation(cleanup);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      localStorage.removeItem('erp_pos_logout_pending:localhost');
      for (const [key, value] of savedStorage) {
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      }
      if (savedTheme === null) document.body.removeAttribute('data-theme');
      else document.body.setAttribute('data-theme', savedTheme);
    }
  });

  async function enter(path = '/dashboard') {
    harness = await RouterTestingHarness.create(path);
    await harness.fixture.whenStable();
  }

  function layout(): LayoutComponent {
    return harness.routeDebugElement!.componentInstance;
  }

  function request(owner: string) {
    const found = http.expectOne(me);
    expect(found.request.method).toBe('GET');
    expect(found.request.headers.get('X-Inktoy-Session')).toBe(owner);
    return found;
  }

  function visible() {
    return harness.routeNativeElement?.querySelector('.topbar-user-name')?.textContent?.trim();
  }

  function link(path: string) {
    return harness.routeNativeElement?.querySelector('a[href="' + path + '"]');
  }

  function dispatchStorageChange(previous: string, next: string): void {
    localStorage.setItem(storageKey, next);
    window.dispatchEvent(new StorageEvent('storage', {
      key: storageKey, oldValue: previous, newValue: next, storageArea: localStorage,
    }));
  }

  async function storageChange(previous: string, next: string) {
    dispatchStorageChange(previous, next);
    await harness.fixture.whenStable();
  }

  it('uses the POS heading on authenticated entry and updates it after navigation', async () => {
    const reached = new Promise<void>(resolve => { onProfileRequest = resolve; });
    const navigation = enter('/pos');
    await reached;
    onProfileRequest = undefined;
    request(a).flush(profile(a, 'CAJERO'));
    await navigation;
    http.expectNone(me);
    // COMM-RECOVERY-2: the real POS route now starts the integrated-issuance capability read (a GET that never blocks the navigation).
    http.expectOne(request => request.method === 'GET' && request.url.endsWith('/billing/issuance-status')).flush({ mode: 'SIMULATION' });
    const heading = () => harness.routeNativeElement?.querySelector('h1')?.textContent?.trim();
    expect(heading()).toBe('Punto de venta');
    expect(harness.routeNativeElement?.textContent).toContain('Hijo sintético');
    await harness.navigateByUrl('/dashboard');
    expect(heading()).toBe('Inicio');
  });

  it('COMM-RECOVERY-2 offers the fiscal configuration entries only while integrated issuance is confirmed available', async () => {
    const fiscal = TestBed.inject(FiscalIssuanceService);
    await enter();
    request(a).flush(profile(a, 'ADMIN'));
    await harness.fixture.whenStable();
    const billingEntries = () => (layout().sidebarNodesForView.find(node => node.id === 'facturacion') as { items: { id: string }[] } | undefined)
      ?.items.map(item => item.id);
    const answer = async (body: object) => {
      fiscal.refresh();
      http.expectOne(candidate => candidate.method === 'GET' && candidate.url.endsWith('/billing/issuance-status')).flush(body);
      await harness.fixture.whenStable();
    };
    // Never read: fail closed. The historical documents stay reachable, the configuration that only prepares issuance is not offered.
    expect(billingEntries()).toEqual(['comprobantes']);
    await answer({ mode: 'DISABLED' });
    expect(billingEntries()).toEqual(['comprobantes']);
    await answer({ mode: 'EXPERIMENTAL' });
    expect(fiscal.state()).toBe('UNKNOWN');
    expect(billingEntries()).toEqual(['comprobantes']);
    await answer({ mode: 'SIMULATION' });
    expect(billingEntries()).toEqual(['comprobantes', 'configuracion-tributaria', 'series-correlativos']);
    await answer({ mode: 'DISABLED' });
    expect(billingEntries()).toEqual(['comprobantes']);
  });

  it('renders a newly permitted route and retires it when the verified role changes back', async () => {
    await enter();
    request(a).flush(profile(a, 'SUPERVISOR'));
    await harness.fixture.whenStable();
    const owner = auth.getSessionId();
    const reached = new Promise<void>(resolve => { onProfileRequest = resolve; });
    const navigation = router.navigateByUrl('/compras/ordenes/nueva');
    await reached;
    onProfileRequest = undefined;
    request(a).flush(profile(a, 'ADMIN'));
    expect(await navigation).toBe(true);
    await harness.fixture.whenStable();
    expect(layout().primaryRole).toBe('ADMIN');
    expect(harness.routeNativeElement?.textContent).toContain('Hijo sintético');
    expect(layout().canRenderContent()).toBe(true);

    const refreshed = firstValueFrom(auth.verifySession());
    request(a).flush(profile(a, 'SUPERVISOR'));
    expect(layout().canRenderContent()).toBe(false);
    await refreshed;
    await harness.fixture.whenStable();
    expect(router.url).toBe('/dashboard');
    expect(layout().primaryRole).toBe('SUPERVISOR');
    expect(auth.getSessionId()).toBe(owner);
  });

  it('retires rendered identity and links while B loads in the same shell, preserving preferences', async () => {
    await enter();
    const initial = request(a);
    expect(initial.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe(auth.getSessionId());
    initial.flush(profile(a, 'ADMIN'));
    await harness.fixture.whenStable();
    const same = layout();
    expect(visible()).toBe(a);
    expect(same.primaryRole).toBe('ADMIN');
    expect(same.isDarkTheme).toBe(true);
    expect(link('/pos')).not.toBeNull();
    harness.routeNativeElement?.querySelector<HTMLButtonElement>(".topbar-user-menu")?.click();
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement?.querySelector('.topbar-user-panel')?.textContent).toContain(a + '@example.invalid');

    await storageChange(a, b);
    expect(visible()).toBe('Usuario');
    expect(same.primaryRole).toBe('N/A');
    expect(same.isUserMenuOpen).toBe(false);
    expect(same.sidebarNodesForView).toEqual([]);
    expect(link('/pos')).toBeNull();
    const current = request(b);
    expect(current.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe(auth.getSessionId());
    await harness.navigateByUrl('/child');
    window.dispatchEvent(new Event('focus'));
    await harness.fixture.whenStable();
    expect(layout()).toBe(same);
    http.expectNone(me);
    current.flush(profile(b, 'ALMACENERO'));
    await harness.fixture.whenStable();
    expect(visible()).toBe(b);
    expect(same.primaryRole).toBe('ALMACENERO');
    expect(same.isDarkTheme).toBe(true);
    expect(link('/pos')).toBeNull();
    expect(link('/reportes')).not.toBeNull();
    expect(cleanup).not.toHaveBeenCalled();
    expect(router.url).toBe('/child');
  });

  for (const status of [200, 401, 500]) {
    it('discards a stale ' + status + ' arriving before the document observes the replacement', async () => {
      await enter();
      const old = request(a);
      // Deliver a legal transport result before focus, storage or the next view check.
      zone.runOutsideAngular(() => {
        localStorage.setItem(storageKey, b);
        expect(old.cancelled).toBe(false);
        if (status === 200) old.flush(profile(a, 'ADMIN'));
        else old.flush(null, { status, statusText: 'Synthetic stale profile' });
        expect(layout().currentUser).toBeNull();
        expect(layout().primaryRole).toBe('N/A');
        expect(cleanup).not.toHaveBeenCalled();
        expect(auth.getBinding()).toBe(b);
        expect(router.url).toBe('/dashboard');
      });
      window.dispatchEvent(new Event('resize'));
      await harness.fixture.whenStable();
      request(b).flush(profile(b, 'ALMACENERO'));
      await harness.fixture.whenStable();
      expect(visible()).toBe(b);
      expect(cleanup).not.toHaveBeenCalled();
      expect(router.url).toBe('/dashboard');
    });
  }

  it('cancels replaced GETs, keeps only the latest owner and tears down the pending GET on destroy', async () => {
    await enter();
    const first = request(a);
    localStorage.setItem(storageKey, b);
    window.dispatchEvent(new Event('focus'));
    await harness.fixture.whenStable();
    expect(first.cancelled).toBe(true);
    const second = request(b);
    expect(second.cancelled).toBe(false);
    await storageChange(b, a);
    expect(second.cancelled).toBe(true);
    const latest = request(a);
    expect(latest.cancelled).toBe(false);
    harness.fixture.destroy();
    expect(latest.cancelled).toBe(true);
    localStorage.setItem(storageKey, b);
    window.dispatchEvent(new StorageEvent('storage', {
      key: storageKey, oldValue: a, newValue: b, storageArea: localStorage,
    }));
    window.dispatchEvent(new Event('focus'));
    http.expectNone(me);
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('keeps legitimate logout on a current 401 after the first GET was replaced', async () => {
    await enter();
    const old = request(a);
    await storageChange(a, b);
    expect(old.cancelled).toBe(true);
    const current = request(b);
    const routed = firstValueFrom(router.events.pipe(filter(
      event => event instanceof NavigationEnd && event.urlAfterRedirects === '/login',
    )));
    current.flush(null, { status: 401, statusText: 'Synthetic current denial' });
    expect(auth.getBinding()).toBeNull();
    expect(cleanup).not.toHaveBeenCalled();
    await routed;
    expect(router.url).toBe('/login');
  });

  it('logs out with a pending profile and loads a fresh Layout after a legitimate S6A login', async () => {
    await enter();
    const retired = layout();
    const pending = request(a);
    const routed = firstValueFrom(router.events.pipe(filter(
      event => event instanceof NavigationEnd && event.urlAfterRedirects === '/login',
    )));
    retired.logoutFromMenu();
    await routed;
    expect(pending.cancelled).toBe(true);
    expect(auth.getBinding()).toBeNull();
    expect(cleanup).not.toHaveBeenCalled();
    // SEC-SESSION-1C deliberate contract change: the menu now also revokes the closed session on the server.
    await learnCsrf(http, a);
    const revocation = await coordinatedRequest(http, isLogout);
    expect(revocation.request.method).toBe('POST');
    expect(revocation.request.headers.get('X-Inktoy-Session')).toBe(a);
    revocation.flush(null, { status: 204, statusText: 'No Content' });

    const signedIn = firstValueFrom(auth.login({ usernameOrEmail: b, password: 'synthetic-password' }));
    const post = await coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login'));
    post.flush({ bindingId: b, csrfToken: 'synthetic-csrf-token-0001' });
    await signedIn;
    await harness.navigateByUrl('/dashboard');
    expect(layout()).not.toBe(retired);
    request(b).flush(profile(b, 'ALMACENERO'));
    await harness.fixture.whenStable();
    expect(visible()).toBe(b);
    expect(auth.getBinding()).toBe(b);
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('closing from the menu revokes the credential the view held and shows the outcome on Login', async () => {
    await enter();
    const pending = request(a);
    const routed = firstValueFrom(router.events.pipe(filter(
      event => event instanceof NavigationEnd && event.urlAfterRedirects === '/login',
    )));
    layout().logoutFromMenu();
    await routed;
    expect(pending.cancelled).toBe(true);
    await learnCsrf(http, a);
    const revocation = await coordinatedRequest(http, isLogout);
    expect(revocation.request.headers.get('X-Inktoy-Session')).toBe(a);
    expect(revocation.request.body).toBeNull();
    expect(auth.logoutMessage()).toBe('Cerrando la sesión en el servidor…');
    expect(auth.getBinding()).toBeNull();
    revocation.flush(null, { status: 204, statusText: 'No Content' });
    expect(auth.logoutMessage()).toBe('Sesión cerrada.');
    await harness.fixture.whenStable();
    await navigator.locks.request(storageKey, () => {}); // the queued local removal must finish inside this test
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('a click on a view whose identity already changed in another tab leaves that identity signed in and stays on the page', async () => {
    await enter();
    const pending = request(a);
    localStorage.setItem(storageKey, b); // another tab signed in as B; this tab has not processed the event yet
    layout().logoutFromMenu();
    await harness.fixture.whenStable();
    // SEC-SESSION-1C: the click described A's view, so B is neither closed, nor revoked, nor sent to Login.
    expect(router.url).toBe('/dashboard');
    http.expectNone(isLogout);
    expect(auth.logoutMessage()).toBeNull();
    expect(localStorage.getItem(storageKey)).toBe(b);
    expect(auth.getBinding()).toBe(b);
    expect(pending.cancelled).toBe(true);
    request(b).flush(profile(b, 'ALMACENERO'));
    await harness.fixture.whenStable();
    expect(visible()).toBe(b);
    expect(router.url).toBe('/dashboard');
    await navigator.locks.request(storageKey, () => {});
    expect(cleanup).not.toHaveBeenCalled();
  });

  it('a sign-in over the stored session declares it as the expected binding and requests no extra revocation (the server replaces it atomically)', async () => {
    await enter();
    request(a).flush(profile(a, 'CAJERO'));
    await harness.fixture.whenStable();
    const signedIn = firstValueFrom(auth.login({ usernameOrEmail: b, password: 'synthetic-password' }));
    const login = await coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login'));
    expect((login.request.body as { expectedBinding: string | null }).expectedBinding).toBe(a);
    login.flush({ bindingId: b, csrfToken: 'synthetic-csrf-token-0001' });
    await signedIn;
    http.expectNone(isLogout);
    await harness.navigateByUrl('/dashboard');
    request(b).flush(profile(b, 'CAJERO'));
    await harness.fixture.whenStable();
    expect(visible()).toBe(b);
    expect(auth.getBinding()).toBe(b);
    http.expectNone(isLogout);
    await navigator.locks.request(storageKey, () => {});
  });

  it('a lost revocation response is reported as unconfirmed and the browser stays closed', async () => {
    await enter();
    request(a);
    const routed = firstValueFrom(router.events.pipe(filter(
      event => event instanceof NavigationEnd && event.urlAfterRedirects === '/login',
    )));
    layout().logoutFromMenu();
    await routed;
    await learnCsrf(http, a);
    (await coordinatedRequest(http, isLogout)).error(new ProgressEvent('error'));
    expect(auth.logoutMessage()).toContain('No se pudo confirmar el cierre de la sesión en el servidor');
    expect(auth.session().phase).toBe('logout-pending');
    expect(auth.getBinding()).toBeNull();
    http.expectNone(isLogout);
    await navigator.locks.request(storageKey, () => {});
  });

  // Historical case identity. Assertions exercise the revised session lifecycle contract.
  it('honors a local credential removal and detects a later login while Layout stays mounted', async () => {
    await enter();
    const pending = request(a);
    auth.logout();
    await harness.fixture.whenStable();
    expect(pending.cancelled).toBe(true);
    expect(router.url).toBe('/login');
    expect(harness.routeNativeElement?.querySelector('router-outlet')).toBeNull();
    http.expectNone(me);
    const signedIn = firstValueFrom(auth.login({ usernameOrEmail: b, password: 'synthetic-password' }));
    (await coordinatedRequest(http, r => r.method === 'POST' && r.url.endsWith('/auth/login')))
      .flush({ bindingId: b, csrfToken: 'synthetic-csrf-token-0001' });
    await signedIn;
    await harness.navigateByUrl('/dashboard');
    request(b).flush(profile(b, 'ALMACENERO'));
    await harness.fixture.whenStable();
    expect(visible()).toBe(b);
    expect(router.url).toBe('/dashboard');
    expect(cleanup).not.toHaveBeenCalled();
  });

  async function loseWrite(): Promise<{ owner: string; generation: number }> {
    await enter();
    request(a).flush(profile(a, 'CAJERO'));
    await harness.fixture.whenStable();
    const owner = auth.getSessionId()!;
    const generation = auth.session().generation;
    const lost = firstValueFrom(TestBed.inject(HttpClient).post('/api/v1/probe', {}, { context: createBoundAuthContext(owner) }))
      .then(() => undefined, (error: { status: number }) => error.status);
    http.expectOne('/api/v1/probe').flush(null, { status: 503, statusText: 'Synthetic lost response' });
    expect(await lost).toBe(503);
    return { owner, generation };
  }

  it('keeps the routed view while the same instance verifies after a lost write', async () => {
    const { owner, generation } = await loseWrite();
    expect(auth.session()).toMatchObject({ phase: 'reconnecting', reason: 'uncertain', generation });
    expect(layout().canRenderContent()).toBe(true);
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement?.querySelector('router-outlet')).not.toBeNull();
    request(a).flush(profile(a, 'CAJERO'));
    await harness.fixture.whenStable();
    expect(auth.session()).toMatchObject({ phase: 'active', reason: undefined, generation });
    expect(auth.getSessionId()).toBe(owner);
    expect(layout().canRenderContent()).toBe(true);
    http.expectNone(me);
  });

  it('removes the routed view with a neutral notice when the lost write cannot be verified', async () => {
    const { owner, generation } = await loseWrite();
    await harness.fixture.whenStable();
    http.expectOne(me).error(new ProgressEvent('error'));
    await harness.fixture.whenStable();
    expect(auth.getSessionId()).not.toBe(owner);
    expect(auth.session().generation).toBeGreaterThan(generation);
    expect(layout().canRenderContent()).toBe(false);
    expect(harness.routeNativeElement?.textContent).toContain('No se pudo confirmar el resultado');
    expect(harness.routeNativeElement?.textContent).not.toContain('Hijo sintético');
    http.expectNone(me);
  });

  const dialog = { title: 'Sintético', description: 'Confirmación previa', confirmText: 'Sí', cancelText: 'No', variant: 'warning' as const };

  it('does not confirm or dispatch a deferred confirmation when the same instance is verified again', async () => {
    await enter();
    request(a).flush(profile(a, 'CAJERO'));
    await harness.fixture.whenStable();
    const confirmation = TestBed.inject(ConfirmDialogService);
    let settled: boolean | undefined;
    void confirmation.confirm(dialog).then(result => { settled = result; });
    const owner = auth.getSessionId()!;
    const lost = firstValueFrom(TestBed.inject(HttpClient).post('/api/v1/probe', {}, { context: createBoundAuthContext(owner) }))
      .then(() => undefined, (error: { status: number }) => error.status);
    http.expectOne('/api/v1/probe').flush(null, { status: 503, statusText: 'Synthetic lost response' });
    expect(await lost).toBe(503);
    await harness.fixture.whenStable();
    request(a).flush(profile(a, 'CAJERO'));
    await harness.fixture.whenStable();
    expect(auth.session().phase).toBe('active');
    expect(settled).toBeUndefined();
    expect(confirmation.currentState?.open).toBe(true);
    http.expectNone(r => r.method !== 'GET');
    confirmation.cancel();
  });

  it('removes the view and cancels a deferred confirmation when permissions are lost after an uncertain write', async () => {
    await enter();
    request(a).flush(profile(a, 'ADMIN'));
    await harness.fixture.whenStable();
    const reached = new Promise<void>(resolve => { onProfileRequest = resolve; });
    const navigation = router.navigateByUrl('/compras/ordenes/nueva');
    await reached;
    onProfileRequest = undefined;
    request(a).flush(profile(a, 'ADMIN'));
    expect(await navigation).toBe(true);
    await harness.fixture.whenStable();
    expect(layout().canRenderContent()).toBe(true);

    const confirmation = TestBed.inject(ConfirmDialogService);
    let settled: boolean | undefined;
    void confirmation.confirm(dialog).then(result => { settled = result; });
    const owner = auth.getSessionId()!;
    const lost = firstValueFrom(TestBed.inject(HttpClient).post('/api/v1/probe', {}, { context: createBoundAuthContext(owner) }))
      .then(() => undefined, (error: { status: number }) => error.status);
    http.expectOne('/api/v1/probe').flush(null, { status: 0, statusText: 'Synthetic lost response' });
    expect(await lost).toBe(0);
    await harness.fixture.whenStable();
    request(a).flush(profile(a, 'SUPERVISOR'));
    await harness.fixture.whenStable();
    request(a).flush(profile(a, 'SUPERVISOR'));
    await harness.fixture.whenStable();
    expect(settled).toBe(false);
    expect(router.url).toBe('/dashboard');
    expect(layout().primaryRole).toBe('SUPERVISOR');
    expect(auth.getSessionId()).not.toBe(owner);
    http.expectNone(r => r.method !== 'GET');
  });

  it('updates the compact menu when the existing pointer-leave delay expires', async () => {
    vi.spyOn(window, 'innerWidth', 'get').mockReturnValue(1440);
    await enter();
    request(a).flush(profile(a, 'ADMIN'));
    await harness.fixture.whenStable();
    const root = harness.routeNativeElement!;
    const toggle = root.querySelector<HTMLButtonElement>('button[aria-label="Compactar menú lateral"]')!;
    toggle.click();
    await harness.fixture.whenStable();
    const group = root.querySelector<HTMLElement>('.sidebar-rail-item')!;
    const trigger = group.querySelector<HTMLButtonElement>('button[aria-expanded]')!;
    await browserPage.getByRole('button', { name: trigger.getAttribute('aria-label')!, exact: true }).hover();
    await harness.fixture.whenStable();
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    await browserPage.getByRole('button', { name: toggle.getAttribute('aria-label')!, exact: true }).hover();
    await expect.poll(() => trigger.getAttribute('aria-expanded'), { timeout: 2500 }).toBe('false');
  });

  it('keeps Role Guard and the report bound to their owners during navigation and replacement', async () => {
    await enter();
    request(a).flush(profile(a, 'ADMIN'));
    await harness.fixture.whenStable();
    const same = layout();
    const navigateToReport = async (owner: string) => {
      const reached = new Promise<void>(resolve => { onProfileRequest = resolve; });
      const navigation = router.navigateByUrl('/reportes/stock-bajo');
      await reached;
      onProfileRequest = undefined;
      return { navigation, profileRead: request(owner) };
    };
    const stale = await navigateToReport(a);
    dispatchStorageChange(a, b);
    expect(stale.profileRead.cancelled).toBe(true);
    expect(await stale.navigation).toBe(false);
    const ownProfile = request(b);
    expect(ownProfile.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe(auth.getSessionId());
    ownProfile.flush(profile(b, 'ALMACENERO'));
    const valid = await navigateToReport(b);
    valid.profileRead.flush(profile(b, 'ALMACENERO'));
    expect(await valid.navigation).toBe(true);
    await harness.fixture.whenStable();
    request(b).flush(profile(b, 'ALMACENERO'));
    const report = http.expectOne(r => r.url.endsWith('/reports/low-stock'));
    expect(report.request.headers.get('X-Inktoy-Session')).toBe(b);
    report.flush([]);
    await harness.fixture.whenStable();
    expect(layout()).toBe(same);
    expect(visible()).toBe(b);
    expect(harness.routeNativeElement?.querySelector('app-low-stock-report-page')).not.toBeNull();
    http.expectNone(me);
    expect(cleanup).not.toHaveBeenCalled();
  });

  describe('focus recovery when a session transition withdraws the focused view', () => {
    const statusText = () => harness.routeNativeElement?.querySelector<HTMLElement>('main.content > p[role="status"]') ?? null;
    const mainRegion = () => harness.routeNativeElement!.querySelector<HTMLElement>('main.content')!;
    const withdraw = async () => { auth.requireVerification(); await harness.fixture.whenStable(); };
    const focusScreenAction = () => {
      const action = harness.routeNativeElement!.querySelector<HTMLButtonElement>('#screen-action')!;
      action.focus();
      expect(document.activeElement).toBe(action);
      return action;
    };
    async function authorized(path = '/focus') {
      await enter(path);
      request(a).flush(profile(a, 'ADMIN'));
      await harness.fixture.whenStable();
    }
    const failVerification = async () => {
      request(a).flush(null, { status: 503, statusText: 'Synthetic offline' });
      await harness.fixture.whenStable();
    };

    it('moves focus to the session status when the focused control is withdrawn, then to main once authorized again', async () => {
      await authorized();
      focusScreenAction();
      await withdraw();
      expect(layout().canRenderContent()).toBe(false);
      expect(statusText()?.textContent).toContain('Verificando la sesión.');
      expect(document.activeElement).toBe(statusText());
      expect(statusText()?.hasAttribute('data-session-state')).toBe(true);

      request(a).flush(profile(a, 'ADMIN'));
      await harness.fixture.whenStable();
      expect(layout().canRenderContent()).toBe(true);
      expect(statusText()).toBeNull();
      expect(document.activeElement).toBe(mainRegion());
      http.expectNone(r => r.method !== 'GET');
    });

    it('keeps focus on the status through failed retries and exposes the retry action to the keyboard', async () => {
      await authorized();
      focusScreenAction();
      await withdraw();
      await failVerification();
      const status = statusText()!;
      const retry = () => Array.from(status.parentElement!.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Verificar sesión')!;
      expect(status.textContent).toContain('No se pudo verificar la conexión. Verifica la sesión para continuar.');
      expect(document.activeElement).toBe(status);
      const focus = vi.spyOn(HTMLElement.prototype, 'focus');
      for (let attempt = 0; attempt < 2; attempt++) {
        retry().focus();
        expect(document.activeElement).toBe(retry());
        retry().click();
        await harness.fixture.whenStable();
        expect(retry()).toBeUndefined();
        expect(document.activeElement).toBe(statusText());
        await failVerification();
        expect(retry()).toBeDefined();
        expect(document.activeElement).toBe(statusText());
        await harness.fixture.whenStable();
      }
      // One move per retry (the button is withdrawn while verifying); later renders do not move focus again.
      expect(focus.mock.contexts.filter(target => target === statusText()).length).toBe(2);
      http.expectNone(r => r.method !== 'GET');
    });

    it('does not steal focus from the sidebar toggle, the user menu or a control the user focused afterwards', async () => {
      await authorized();
      focusScreenAction();
      const toggle = harness.routeNativeElement!.querySelector<HTMLButtonElement>('.topbar-user-menu')!;
      toggle.focus();
      await withdraw();
      expect(document.activeElement).toBe(toggle);
      expect(statusText()?.matches(':focus')).toBe(false);
      request(a).flush(profile(a, 'ADMIN'));
      await harness.fixture.whenStable();
      expect(document.activeElement).toBe(toggle);
    });

    it('does not move focus on the initial load nor when a screen control is removed in the authorized state', async () => {
      await enter('/focus');
      expect(document.activeElement).toBe(document.body);
      request(a).flush(profile(a, 'ADMIN'));
      await harness.fixture.whenStable();
      expect(document.activeElement).toBe(document.body);

      const action = focusScreenAction();
      harness.routeNativeElement!.querySelector('#screen-action')!.remove();
      expect(action.isConnected).toBe(false);
      await harness.fixture.whenStable();
      expect(document.activeElement).toBe(document.body);
      // The stale reference must not be recovered by an unrelated later transition.
      await withdraw();
      request(a).flush(profile(a, 'ADMIN'));
      await harness.fixture.whenStable();
      expect(document.activeElement).toBe(document.body);
    });

    it('respects the focus a restored screen sets for itself', async () => {
      await authorized('/focus-own');
      const own = () => harness.routeNativeElement!.querySelector<HTMLElement>('#screen-own-focus')!;
      await vi.waitFor(() => expect(document.activeElement).toBe(own()));
      await withdraw();
      expect(document.activeElement).toBe(statusText());
      request(a).flush(profile(a, 'ADMIN'));
      await harness.fixture.whenStable();
      await vi.waitFor(() => expect(document.activeElement).toBe(own()));
    });

    it('does not move focus when a normally closed confirmation hands it to the screen', async () => {
      await authorized();
      const confirmation = TestBed.inject(ConfirmDialogService);
      const action = focusScreenAction();
      const result = confirmation.confirm(dialog);
      await harness.fixture.whenStable();
      confirmation.cancel();
      await result;
      await harness.fixture.whenStable();
      expect(layout().canRenderContent()).toBe(true);
      expect(statusText()).toBeNull();
      expect(document.activeElement).not.toBe(mainRegion());
      expect(action.isConnected).toBe(true);
    });

    it('releases the focus reference when the layout is destroyed', async () => {
      await authorized();
      focusScreenAction();
      const instance = layout() as unknown as { lastContentFocus: Element | null };
      expect(instance.lastContentFocus).not.toBeNull();
      harness.fixture.destroy();
      expect(instance.lastContentFocus).toBeNull();
      expect(() => document.body.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))).not.toThrow();
    });
  });
});
