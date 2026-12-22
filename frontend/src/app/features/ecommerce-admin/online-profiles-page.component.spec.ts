import { AuthService } from "../../core/auth/auth.service";
import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { Observable, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { BOUND_AUTH_CREDENTIALS } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { RouterTestingHarness } from '@angular/router/testing';
import { EcommerceAdminService } from './data/ecommerce-admin.service';
import { OnlineProfilesPageComponent } from './online-profiles-page.component';

const a = 's11-synthetic-a', b = 's11-synthetic-b', key = 'erp_pos_session:localhost';
const me = '/auth/me', brands = '/ecommerce-admin/brands', onlineCategories = '/ecommerce-admin/online-categories';
const profiles = '/ecommerce-admin/products/online-profiles', statuses = '/ecommerce-admin/products/online-profile-status';
const actor = (name: string, roles = ['ADMIN']) => ({ id: name, username: name, email: 'fixture@example.invalid', roles });
const ts = '2026-01-01T00:00:00Z';
const result = (items: unknown[] = [], page = 0, total = items.length) =>
  ({ items, content: items, number: page, size: 20, totalPages: total > items.length ? 3 : 1, totalItems: total, totalElements: total, page });
const online = (id: number, name: string, state = 'DRAFT') => ({
  profileId: id, productId: id, productSku: 'QA-' + id, productName: name, productActive: true,
  publicationStatus: state, readinessStatus: 'READY', readinessCompleted: 1, readinessTotal: 1, missingRequirements: [], updatedAt: ts,
});
function bound(r: TestRequest, token = a) {
  expect(r.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe(TestBed.inject(AuthService).getSessionId());
  expect(r.request.headers.get('X-Inktoy-Session')).toBe(token);
  return r;
}
function replace(token: string, event = true) {
  const oldValue = localStorage.getItem(key);
  localStorage.setItem(key, token);
  if (event) window.dispatchEvent(new StorageEvent('storage', { key, oldValue, newValue: token, storageArea: localStorage }));
}
function typeIn(root: HTMLElement, field: string, value: string) {
  const target = root.querySelector<HTMLInputElement>('input[formControlName="' + field + '"]')!;
  expect(target).toBeTruthy();
  target.value = value;
  target.dispatchEvent(new Event('input', { bubbles: true }));
}
function setup() {
  let http: HttpTestingController;
  let saved: string | null;
  let observedMe: (() => void) | undefined;
  let beforeJwt: string | null;
  const writeAttempts: string[] = [];

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, a);
    writeAttempts.length = 0;
    observedMe = undefined;
    beforeJwt = null;
    const boundary: HttpInterceptorFn = (r, next) => {
      if (beforeJwt && r.url.endsWith(beforeJwt)) {
        beforeJwt = null;
        replace(b, false);
      }
      return next(r);
    };
    const noWrite: HttpInterceptorFn = (r, next) => {
      if (r.method !== 'GET') {
        writeAttempts.push(r.method);
        return throwError(() => new Error('Synthetic transport refuses all writes'));
      }
      return new Observable(subscriber => {
        const subscription = next(r).subscribe(subscriber);
        if (r.url.endsWith(me)) {
          const notify = observedMe;
          observedMe = undefined;
          notify?.();
        }
        return subscription;
      });
    };
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter(routes),
        provideHttpClient(withXhr(), withInterceptors([boundary, jwtInterceptor, noWrite])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => {
    try {
      http.verify();
      expect(writeAttempts).toEqual([]);
    }
    finally {
      TestBed.resetTestingModule();
      vi.useRealTimers();
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });
  function get(suffix: string) {
    return http.expectOne(r => r.method === 'GET' && r.url.endsWith(suffix));
  }
  function none(suffix: string) { http.expectNone(r => r.url.endsWith(suffix)); }
  function mount<T>(type: Type<T>) {
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    return { fixture, view: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
  }
  async function enter(url: string) {
    const ready = new Promise<void>(resolve => observedMe = resolve);
    const navigation = TestBed.inject(Router).navigateByUrl(url);
    expect(await Promise.race([ready.then(() => true), navigation.then(() => false)])).toBe(true);
    return { guard: get(me), navigation };
  }
  return { get, none, mount, enter, matchProfiles: () => http.match(r => r.url.endsWith(me)), writeAttempts,
    flipAt: (suffix: string) => { beforeJwt = suffix; } };
}

describe('OnlineProfilesPageComponent read ownership', () => {
  const h = setup();

  function startOnline(roles = ['ADMIN'], owner = a, options = true) {
    const page = h.mount(OnlineProfilesPageComponent);
    bound(h.get(me), owner).flush(actor(owner, roles));
    if (options) {
      bound(h.get(brands), owner).flush([]);
      bound(h.get(onlineCategories), owner).flush([]);
    }
    page.fixture.detectChanges();
    return page;
  }

  it('retained route withdraws the pending ADMIN list when Layout moves to CAJERO', async () => {
    const harness = await RouterTestingHarness.create();
    const entry = await h.enter('/ecommerce-admin/perfiles');
    bound(entry.guard).flush(actor(a));
    expect(await entry.navigation).toBe(true);
    harness.detectChanges();
    const reads = h.matchProfiles();
    expect(reads).toHaveLength(1);
    bound(reads[0]).flush(actor(a));
    harness.detectChanges();
    h.none(me);
    bound(h.get(brands)).flush([]);
    bound(h.get(onlineCategories)).flush([]);
    const old = bound(h.get(profiles));
    replace(b);
    harness.detectChanges();
    bound(h.get(me), b).flush(actor(b, ['CAJERO']));
    harness.detectChanges();
    expect(old.cancelled).toBe(true);
    expect(harness.routeNativeElement?.querySelector('.topbar-user-name')?.textContent?.trim()).toBe(b);
    expect(harness.routeNativeElement?.querySelector('.filters-panel')).toBeNull();
    expect(harness.routeNativeElement?.querySelector('a[href*="/importar"]')).toBeNull();
    expect(harness.routeNativeElement?.querySelector('app-online-profiles-page')).toBeNull();
    expect(h.writeAttempts).toEqual([]);
  });

  it('changes between authorized actors, cancels options and permits a fresh supervisor view', () => {
    const previous = startOnline(['ADMIN'], a, false);
    const oldOptions = [bound(h.get(brands)), bound(h.get(onlineCategories))];
    const old = bound(h.get(profiles));
    replace(b);
    previous.fixture.detectChanges();
    expect([old, ...oldOptions].every(r => r.cancelled)).toBe(true);
    expect(previous.view.canView).toBe(false);
    expect(previous.view.canManage).toBe(false);
    previous.view.reloadProfiles();
    h.none(profiles);
    previous.fixture.destroy();
    const current = startOnline(['SUPERVISOR'], b);
    bound(h.get(profiles), b).flush(result([online(2, 'Perfil vigente B')]));
    current.fixture.detectChanges();
    expect(current.view.canView).toBe(true);
    expect(current.view.canManage).toBe(false);
    expect(current.root.textContent).toContain('Perfil vigente B');
  });

  it('observable session round trip permanently retires the original instance', () => {
    const { view, fixture } = startOnline();
    const old = bound(h.get(profiles));
    // Deliver an already scheduled storage event after the token has returned to A.
    replace(b, false);
    replace(a, false);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue: a, newValue: b, storageArea: localStorage }));
    fixture.detectChanges();
    expect(old.cancelled).toBe(true);
    expect(view.canView).toBe(false);
    view.reloadProfiles();
    h.none(profiles);
  });

  it('rejects an owner change between request preparation and the real JWT interceptor', () => {
    const { view, fixture, root } = startOnline();
    const old = bound(h.get(profiles));
    h.flipAt(profiles);
    view.reloadProfiles();
    fixture.detectChanges();
    expect(old.cancelled).toBe(true);
    h.none(profiles);
    expect(view.canView).toBe(false);
    expect(root.querySelector('[role="status"][data-status="view"]')?.textContent).toContain('La sesión cambió');
  });

  it('retirement while profile is pending cancels GET before any data', () => {
    const page = h.mount(OnlineProfilesPageComponent);
    const profile = bound(h.get(me));
    replace(b);
    page.fixture.detectChanges();
    expect(profile.cancelled).toBe(true);
    h.none(profiles);
    h.none(brands);
    expect(page.root.textContent).toContain('La sesión cambió');
  });

  it('debounce invalidates at edit and does not send an extra request after a discrete filter', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const page = startOnline();
    const old = bound(h.get(profiles));
    typeIn(page.root, 'query', 'nuevo');
    expect(old.cancelled).toBe(true);
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('Preparando búsqueda');
    vi.advanceTimersByTime(449);
    h.none(profiles);
    page.view.filtersForm.controls.status.setValue('DRAFT');
    const recent = bound(h.get(profiles));
    expect(recent.request.params.get('q')).toBe('nuevo');
    expect(recent.request.params.get('status')).toBe('DRAFT');
    recent.flush(result([online(7, 'Borrador vigente')]));
    vi.advanceTimersByTime(1);
    h.none(profiles);
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('Borrador vigente');
  });

  it('online supersedes initial list, then preserves rapid filter and pagination snapshot', () => {
    const { view } = startOnline();
    const initial = bound(h.get(profiles));
    view.filtersForm.controls.status.setValue('DRAFT');
    const draft = bound(h.get(profiles));
    expect(initial.cancelled).toBe(true);
    view.filtersForm.controls.brandId.setValue('__NONE__');
    const unbranded = bound(h.get(profiles));
    expect(draft.cancelled).toBe(true);
    expect(unbranded.request.params.get('withoutBrand')).toBe('true');
    unbranded.flush(result([online(1, 'Página uno')], 0, 31));
    view.nextPage();
    const next = bound(h.get(profiles));
    expect(next.request.params.get('page')).toBe('1');
    expect(next.request.params.get('sort')).toBe('updatedAt,desc');
    next.flush(result([online(2, 'Página dos')], 1, 31));
    expect(view.profiles[0].productName).toBe('Página dos');
    expect(view.totalItems).toBe(31);
  });

  it('drops a late 401 after a silent change, handles current error, then permits explicit recovery', () => {
    const past = startOnline();
    const old = bound(h.get(profiles));
    replace(b, false);
    old.flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(past.view.canView).toBe(false);
    expect(past.view.errorMessage).toBe('');
    expect(localStorage.getItem(key)).toBe(b);
    past.fixture.destroy();
    const fresh = startOnline(['ADMIN'], b);
    bound(h.get(profiles), b).flush({ message: 'No se pudo cargar' }, { status: 422, statusText: 'Synthetic rejection' });
    expect(fresh.view.errorMessage).toContain('No se pudo cargar');
    expect(fresh.view.canManage).toBe(true);
    fresh.view.reloadProfiles();
    bound(h.get(profiles), b).flush(result());
    expect(fresh.view.errorMessage).toBe('');
    expect(fresh.view.successMessage).toContain('actualizado');
  });

  it('teardown cancels pending requests and debounced lookup, reopen uses current allowed role', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const page = startOnline(['ADMIN'], a, false);
    const refs = [bound(h.get(brands)), bound(h.get(onlineCategories))];
    const old = bound(h.get(profiles));
    page.view.filtersForm.controls.query.setValue('cancelar');
    page.fixture.destroy();
    expect([old, ...refs].every(r => r.cancelled)).toBe(true);
    vi.advanceTimersByTime(500);
    h.none(profiles);
    replace(b);
    const reopened = startOnline(['SUPERVISOR'], b);
    bound(h.get(profiles), b).flush(result([online(7, 'Perfil vigente')]));
    reopened.fixture.detectChanges();
    expect(reopened.root.textContent).toContain('Perfil vigente');
    expect(reopened.view.canManage).toBe(false);
  });

  it('a freshly validated CAJERO loads neither options nor online profiles', () => {
    const page = h.mount(OnlineProfilesPageComponent);
    bound(h.get(me)).flush(actor(a, ['CAJERO']));
    page.fixture.detectChanges();
    expect(page.view.canView).toBe(false);
    expect(page.view.canManage).toBe(false);
    expect(page.root.querySelector('.filters-panel')).toBeNull();
    expect(page.root.textContent).toContain('No tienes permisos');
    h.none(profiles);
    h.none(brands);
    h.none(onlineCategories);
  });

  it('announces partial filter failure and still displays the successful result', () => {
    const page = startOnline(['ADMIN'], a, false);
    const categories = bound(h.get(onlineCategories));
    bound(h.get(brands)).flush({}, { status: 422, statusText: 'Synthetic rejection' });
    expect(categories.cancelled).toBe(true);
    bound(h.get(profiles)).flush(result([online(2, 'Perfil visible')]));
    page.fixture.detectChanges();
    expect(page.root.querySelector('[role="status"][data-status="options"]')?.textContent).toContain('No se pudieron cargar las opciones de filtro');
    expect(page.root.textContent).toContain('Perfil visible');
    expect(page.root.querySelector('.filters-panel')).not.toBeNull();
  });

  it('keeps focus when typing and restores focus to the heading when the session retires', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const page = startOnline();
    bound(h.get(profiles)).flush(result([online(3, 'Borrador A')]));
    page.fixture.detectChanges();
    const liveRegion = page.root.querySelector<HTMLElement>('[role="status"][data-status="view"]')!;
    expect(liveRegion.textContent?.trim()).toBe('');
    expect(getComputedStyle(liveRegion).position).toBe('absolute');
    const input = page.root.querySelector<HTMLInputElement>('input[formControlName="query"]')!;
    input.focus();
    typeIn(page.root, 'query', 'nuevo');
    page.fixture.detectChanges();
    expect(document.activeElement).toBe(input);
    expect(page.root.querySelector('table')).toBeNull();
    replace(b);
    page.fixture.detectChanges();
    expect(document.activeElement).toBe(page.root.querySelector('h1'));
    expect(page.root.querySelector('.filters-panel')).toBeNull();
    expect(page.root.querySelector('[role="status"][data-status="view"]')).toBe(liveRegion);
    expect(liveRegion.textContent).toContain('La sesión cambió');
    vi.advanceTimersByTime(450);
    h.none(profiles);
  });

  it('clears the debounce and allows selecting the same filters again after clear', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const page = startOnline();
    const initial = bound(h.get(profiles));
    typeIn(page.root, 'query', 'nuevo');
    expect(initial.cancelled).toBe(true);
    page.view.filtersForm.controls.onlineCategoryId.setValue('__NONE__');
    const filtered = bound(h.get(profiles));
    expect(filtered.request.params.get('withoutOnlineCategory')).toBe('true');
    page.view.clearFilters();
    expect(filtered.cancelled).toBe(true);
    const unfiltered = bound(h.get(profiles));
    expect(unfiltered.request.params.get('q')).toBeNull();
    expect(unfiltered.request.params.get('withoutOnlineCategory')).toBeNull();
    unfiltered.flush(result());
    vi.advanceTimersByTime(450);
    h.none(profiles);
    typeIn(page.root, 'query', 'nuevo');
    vi.advanceTimersByTime(450);
    const repeated = bound(h.get(profiles));
    expect(repeated.request.params.get('q')).toBe('nuevo');
    repeated.flush(result());
    page.view.filtersForm.controls.onlineCategoryId.setValue('__NONE__');
    const repeatedCategory = bound(h.get(profiles));
    expect(repeatedCategory.request.params.get('withoutOnlineCategory')).toBe('true');
    repeatedCategory.flush(result());
  });

  it('retains the preexisting unbound ecommerce read signatures and sort', () => {
    TestBed.inject(AuthService).verifySession().subscribe();
    bound(h.get(me)).flush(actor(a));
    const service = TestBed.inject(EcommerceAdminService);
    service.listOnlineProfiles(1, 10, { q: '  perfil  ' }, 'productName,asc').subscribe();
    service.listOnlineProfileStatuses([4, 9]).subscribe();
    service.listBrands().subscribe();
    service.listOnlineCategories().subscribe();
    const list = h.get(profiles);
    expect(list.request.params.get('q')).toBe('perfil');
    expect(list.request.params.get('page')).toBe('1');
    expect(list.request.params.get('size')).toBe('10');
    expect(list.request.params.get('sort')).toBe('productName,asc');
    const badges = h.get(statuses);
    expect(badges.request.params.get('productIds')).toBe('4,9');
    list.flush(result());
    for (const read of [badges, h.get(brands), h.get(onlineCategories)]) read.flush([]);
    expect(list.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
    expect(badges.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
  });
});
