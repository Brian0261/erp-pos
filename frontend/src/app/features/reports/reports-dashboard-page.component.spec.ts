import { BOUND_AUTH_CREDENTIALS } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { EMPTY, Subject, finalize, firstValueFrom, share } from 'rxjs';
import { UserProfile } from '../../core/auth/auth.models';
import { AuthService } from '../../core/auth/auth.service';
import { createAuthDouble } from '../../core/auth/testing/auth-double';
import { ReportsDashboardPageComponent } from './reports-dashboard-page.component';

describe('ReportsDashboardPageComponent', () => {
  const reportRoutes = [
    '/reportes/ventas',
    '/reportes/caja',
    '/reportes/stock-bajo',
    '/reportes/movimientos-inventario',
    '/reportes/compras',
    '/reportes/productos-mas-vendidos',
    '/reportes/cotizaciones',
    '/reportes/comprobantes',
  ];
  let profile: Subject<UserProfile>;
  let fixture: ComponentFixture<ReportsDashboardPageComponent>;
  let page: HTMLElement;

  beforeEach(() => {
    profile = new Subject<UserProfile>();
    TestBed.configureTestingModule({
      imports: [ReportsDashboardPageComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideRouter([]),
        { provide: AuthService, useValue: createAuthDouble({ credentialChanges$: EMPTY, getSessionId: () => 'synthetic-existing-reports-owner', me: () => profile.asObservable() }) },
      ],
    });
    fixture = TestBed.createComponent(ReportsDashboardPageComponent);
    page = fixture.nativeElement;
    fixture.detectChanges();
  });

  afterEach(() => {
    try { profile.complete(); } finally {
      try { TestBed.resetTestingModule(); } finally { vi.restoreAllMocks(); }
    }
  });

  function resolveProfile(...roles: string[]): void {
    profile.next({ id: 'synthetic-reports', username: 'synthetic', email: 'synthetic@example.invalid', roles });
    profile.complete();
    fixture.detectChanges();
  }

  function links(): HTMLAnchorElement[] {
    return Array.from(page.querySelectorAll<HTMLAnchorElement>('.cards-grid > a.report-card'));
  }

  function hrefs(): (string | null)[] {
    return links().map(link => link.getAttribute('href'));
  }

  function expectEmptyReport(): void {
    expect(page.querySelector('.ui-empty-state')?.textContent?.trim()).toBe(
      'No hay reportes habilitados para tu rol en esta sesion.',
    );
    for (const selector of ['.cards-grid', '.quick-guide', '.hint-row']) {
      expect.soft(page.querySelector(selector), selector).toBeNull();
    }
  }

  for (const role of ['ADMIN', 'SUPERVISOR']) {
    it(`shows the eight report destinations in order for ${role}`, () => {
      resolveProfile(role);

      expect(hrefs()).toStrictEqual(reportRoutes);
      expect(page.querySelector('.ui-alert--error')).toBeNull();
      expect(page.querySelector('.ui-empty-state')).toBeNull();
      expect(page.querySelector('.quick-guide')).not.toBeNull();
      expect(page.querySelector('.hint-row')).not.toBeNull();
    });
  }

  it('shows only the two inventory reports for ALMACENERO', () => {
    resolveProfile('ALMACENERO');

    expect(hrefs()).toStrictEqual(['/reportes/stock-bajo', '/reportes/movimientos-inventario']);
    expect(page.querySelector('.ui-alert--error')).toBeNull();
    expect(page.querySelector('.ui-empty-state')).toBeNull();
  });

  it('keeps the initial empty state without an alert while the profile is pending', () => {
    expectEmptyReport();
    expect(page.querySelector('.ui-alert--error')).toBeNull();
  });

  it('keeps the permission alert and empty state visible together when no report is allowed', () => {
    resolveProfile('CAJERO');

    expect(page.querySelector('.ui-alert--error')?.textContent?.trim()).toBe(
      'No tienes permisos para consultar reportes operativos.',
    );
    expectEmptyReport();
  });

  it('keeps the profile error alert and empty state visible together when the request fails', () => {
    profile.error(new Error('Synthetic profile failure'));
    fixture.detectChanges();

    expect(page.querySelector('.ui-alert--error')?.textContent?.trim()).toBe(
      'No se pudo validar permisos del usuario.',
    );
    expectEmptyReport();
  });

  it('keeps the same links and focus when cards are replaced with new objects for the same routes', () => {
    resolveProfile('ALMACENERO');
    const [stock, movements] = links();
    stock.focus();
    expect(document.activeElement).toBe(stock);

    const component = fixture.componentInstance;
    component.cards = component.cards.map(card => ({ ...card, description: `Updated ${card.title}` }));
    fixture.detectChanges();

    expect(links()[0]).toBe(stock);
    expect(links()[1]).toBe(movements);
    expect(stock.querySelector('.report-card__description')?.textContent?.trim()).toBe('Updated Stock bajo');
    expect(hrefs()).toStrictEqual(['/reportes/stock-bajo', '/reportes/movimientos-inventario']);
    expect(document.activeElement).toBe(stock);
  });

  it('reorders and removes links using route identity', () => {
    resolveProfile('ADMIN');
    const originalLinks = links();
    const component = fixture.componentInstance;
    const [stock, movements] = component.cards.slice(2, 4);
    component.cards = [{ ...movements }, { ...stock }];
    fixture.detectChanges();

    expect(hrefs()).toStrictEqual(['/reportes/movimientos-inventario', '/reportes/stock-bajo']);
    expect(links()[0]).toBe(originalLinks[3]);
    expect(links()[1]).toBe(originalLinks[2]);
    expect(page.contains(originalLinks[0])).toBe(false);
  });
});
describe('S2 Reports dashboard ownership in Chromium', () => {
  const key = 'erp_pos_token';
  const owner = 'synthetic-dashboard-owner';
  const replacement = 'synthetic-dashboard-replacement';
  const profileUrl = '/api/v1/auth/me';
  const profile = { id: 'synthetic', username: 'synthetic', email: 'synthetic@example.invalid', roles: ['ADMIN'] };
  let http: HttpTestingController;
  let auth: AuthService;
  let previous: string | null;
  let keepProfileResponse: boolean;
  let profileReleased: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    previous = localStorage.getItem(key);
    localStorage.setItem(key, owner);
    keepProfileResponse = false;
    profileReleased = vi.fn();
    // For the late-response tests, keep the transport alive after the view unsubscribes.
    const keepLateResponse: HttpInterceptorFn = (request, next) => {
      const response = next(request);
      return keepProfileResponse && request.url === profileUrl
        ? response.pipe(share({ resetOnRefCountZero: false }), finalize(() => profileReleased()))
        : response;
    };
    TestBed.configureTestingModule({
      imports: [ReportsDashboardPageComponent],
      providers: [provideRouter([]), provideZonelessChangeDetection(), provideHttpClient(withInterceptors([keepLateResponse, jwtInterceptor])),
        provideHttpClientTesting()],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(async () => {
    await navigator.locks.request(key, () => {});
    try { http.verify(); }
    finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    }
  });

  function start() {
    const fixture = TestBed.createComponent(ReportsDashboardPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  function expectInactive(fixture: ComponentFixture<ReportsDashboardPageComponent>) {
    expect(fixture.componentInstance.cards).toEqual([]);
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('.cards-grid')).toBeNull();
    expect(page.querySelector('.quick-guide')).toBeNull();
    expect(page.querySelector('.hint-row')).toBeNull();
    expect(page.textContent).toContain('Vuelve a abrir esta vista.');
    expect(page.textContent).not.toContain('No se pudo validar permisos del usuario.');
  }

  it('S2 A2 cancels pending profile on destroy and never applies detached cards', () => {
    const fixture = start();
    const request = http.expectOne(profileUrl);
    fixture.destroy();
    const cancelled = request.cancelled;
    if (!cancelled) request.flush(profile);
    expect.soft(cancelled).toBe(true);
    expect(fixture.componentInstance.cards).toEqual([]);
  });

  it.each([false, true])('S2 C2 drops dashboard profile A after same-document login B, error=%s', async failed => {
    keepProfileResponse = true;
    const fixture = start();
    const request = http.expectOne(profileUrl);
    const context = request.request.context.get(BOUND_AUTH_CREDENTIALS);
    const initial = auth.getSessionId();
    expect(request.request.headers.get('Authorization')).toBe('Bearer ' + owner);
    const committed = firstValueFrom(auth.login({ usernameOrEmail: 'synthetic', password: 'synthetic-only' }));
    http.expectOne('/api/v1/auth/login').flush({ accessToken: replacement, tokenType: 'Bearer', expiresAt: '2032-12-31T00:00:00Z', user: profile });
    await committed;
    // SEC-SESSION-1C: the owner's credential was replaced and is revoked with its own bearer.
    const revoked = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
    expect(revoked.request.headers.get('Authorization')).toBe('Bearer ' + owner);
    revoked.flush(null, { status: 204, statusText: 'No Content' });
    expect(profileReleased).toHaveBeenCalledTimes(1);
    expect(request.cancelled).toBe(false);
    if (failed) request.flush({}, { status: 401, statusText: 'Synthetic' });
    else request.flush(profile);
    fixture.detectChanges();
    expect.soft(context?.sessionId).toBe(initial);
    expectInactive(fixture);
    expect(auth.getToken()).toBe(replacement);
  });

  it.each([false, true])('S2 native storage removes visible cards or cancels pending profile, pending=%s', async pending => {
    const fixture = start();
    const request = http.expectOne(profileUrl);
    if (!pending) {
      request.flush(profile);
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelectorAll('.report-card')).toHaveLength(8);
    }
    const frame = document.createElement('iframe');
    const ready = new Promise<void>(resolve => frame.addEventListener('load', () => resolve(), { once: true }));
    document.body.append(frame);
    await ready;
    let receive: ((event: StorageEvent) => void) | undefined;
    try {
      const native = new Promise<{ event: StorageEvent; cleared: boolean; cancelled: boolean }>(resolve => {
        receive = event => {
          if (event.key === key && event.newValue === replacement) {
            resolve({ event, cleared: fixture.componentInstance.cards.length === 0,
              cancelled: pending ? request.cancelled : true });
          }
        };
        window.addEventListener('storage', receive);
      });
      expect(frame.contentDocument).not.toBe(document);
      frame.contentWindow!.localStorage.setItem(key, replacement);
      const { event, cleared, cancelled } = await native;
      expect(event.isTrusted).toBe(true);
      expect(event.storageArea).toBe(localStorage);
      expect(event.oldValue).toBe(owner);
      if (pending && !request.cancelled) request.flush(profile);
      expect.soft(cleared).toBe(true);
      expect.soft(cancelled).toBe(true);
      fixture.detectChanges();
      expectInactive(fixture);
      http.expectNone(profileUrl);
    } finally {
      if (receive) window.removeEventListener('storage', receive);
      frame.remove();
    }
  });

  it('S2 clears eight already rendered cards on same-document logout at the next check', async () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('.report-card')).toHaveLength(8);
    auth.logout();
    expect(fixture.nativeElement.querySelectorAll('.report-card')).toHaveLength(8);
    await fixture.whenStable();
    expectInactive(fixture);
    http.expectNone(profileUrl);
  });

  it('clears idle visible cards after login inside Angular without a manual fixture check', async () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelectorAll('.report-card')).toHaveLength(8);
    const committed = fixture.ngZone!.run(() => {
      const login = firstValueFrom(auth.login({ usernameOrEmail: 'synthetic', password: 'synthetic-only' }));
      http.expectOne('/api/v1/auth/login').flush({ accessToken: replacement, tokenType: 'Bearer',
        expiresAt: '2032-12-31T00:00:00Z', user: profile });
      return login;
    });
    await committed;
    // SEC-SESSION-1C: the owner's credential was replaced and is revoked with its own bearer.
    const revoked = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
    expect(revoked.request.headers.get('Authorization')).toBe('Bearer ' + owner);
    revoked.flush(null, { status: 204, statusText: 'No Content' });
    await fixture.whenStable();
    expectInactive(fixture);
    http.expectNone(profileUrl);
  });

  it('S2 clears previous permission messages on invalidation and removes dashboard listeners on destroy', () => {
    const fixture = start();
    http.expectOne(profileUrl).flush({ ...profile, roles: ['CAJERO'] });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('No tienes permisos para consultar reportes operativos.');
    const instance = fixture.componentInstance as ReportsDashboardPageComponent & { checkSession(): void };
    expect(typeof instance.checkSession).toBe('function');
    const check = vi.spyOn(instance, 'checkSession');
    auth.logout();
    window.dispatchEvent(new Event('focus'));
    expect(check).toHaveBeenCalledTimes(1);
    fixture.detectChanges();
    expectInactive(fixture);
    expect(fixture.nativeElement.textContent).not.toContain('No tienes permisos para consultar reportes operativos.');
    fixture.destroy();
    check.mockClear();
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new StorageEvent('storage'));
    expect(check).not.toHaveBeenCalled();
  });
});
