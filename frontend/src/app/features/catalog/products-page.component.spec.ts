import '../../core/auth/testing/csrf-contract';
import { AuthService } from "../../core/auth/auth.service";
import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, Type, ViewChild, provideZonelessChangeDetection, ChangeDetectionStrategy } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, provideRouter, Router } from '@angular/router';
import { filter, firstValueFrom, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routes } from '../../app.routes';
import { BOUND_AUTH_CREDENTIALS } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { userEvent } from 'vitest/browser';
import { ConfirmDialogComponent } from '../../shared/dialogs/confirm-dialog.component';
import { ConfirmDialogService } from '../../shared/dialogs/confirm-dialog.service';
import { EcommerceAdminService } from '../ecommerce-admin/data/ecommerce-admin.service';
import { ProductService } from './data/product.service';
import { CategoryService } from './data/category.service';
import { UnitService } from './data/unit.service';
import { ProductsPageComponent } from './products-page.component';

const a = 's11-synthetic-a', b = 's11-synthetic-b', key = 'erp_pos_session:localhost';
const me = '/auth/me';
const statuses = '/ecommerce-admin/products/online-profile-status';
const actor = (name: string, roles = ['ADMIN']) => ({ id: name, username: name, email: 'fixture@example.invalid', roles });
const category = { id: 5, name: 'Categoría sintética', active: true };
const unit = { id: 6, code: 'QA', name: 'Unidad sintética', active: true };
const product = (id: number, name: string) => ({
  id, name, sku: 'QA-' + id, barcode: null, salePrice: 9, categoryId: 5, unitId: 6, active: true,
  description: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
});
const result = (items: unknown[] = [], page = 0, total = items.length) =>
  ({ items, content: items, number: page, size: 20, totalPages: total > items.length ? 3 : 1, totalItems: total, totalElements: total, page });
function bound(r: TestRequest, token = a) {
  expect(r.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe(TestBed.inject(AuthService).getSessionId());
  expect(r.request.headers.get('X-Inktoy-Session')).toBe(token);
  return r;
}
function replace(token: string | null, event = true) {
  const oldValue = localStorage.getItem(key);
  if (token === null) localStorage.removeItem(key);
  else localStorage.setItem(key, token);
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
  const writeAttempts: string[] = [];

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, a);
    writeAttempts.length = 0;
    const noWrite: HttpInterceptorFn = (r, next) => {
      if (r.method !== 'GET') {
        writeAttempts.push(r.method);
        return throwError(() => new Error('Synthetic transport refuses all writes'));
      }
      return next(r);
    };
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter(routes),
        provideHttpClient(withXhr(), withInterceptors([jwtInterceptor, noWrite])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(async () => {
    await navigator.locks.request(key, () => {});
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
  return { get, none, mount };
}

describe('ProductsPageComponent read ownership', () => {
  const h = setup();

  function startCatalog(roles = ['ADMIN'], owner = a) {
    const page = h.mount(ProductsPageComponent);
    bound(h.get(me), owner).flush(actor(owner, roles));
    bound(h.get('/categories'), owner).flush([category]);
    bound(h.get('/units'), owner).flush([unit]);
    page.fixture.detectChanges();
    return page;
  }

  it('retirement while profile is pending cancels GET before any data', () => {
    const page = h.mount(ProductsPageComponent);
    const profile = bound(h.get(me));
    replace(b);
    page.fixture.detectChanges();
    expect(profile.cancelled).toBe(true);
    h.none('/categories');
    h.none('/units');
    h.none('/products');
    expect(page.root.textContent).toContain('La sesión cambió');
  });

  it('catalog cancels both pending references and hides permissions during a change', () => {
    const page = h.mount(ProductsPageComponent);
    bound(h.get(me)).flush(actor(a));
    const old = [bound(h.get('/categories')), bound(h.get('/units'))];
    replace(b);
    page.fixture.detectChanges();
    expect(old.every(r => r.cancelled)).toBe(true);
    expect(page.view.isAdmin).toBe(false);
    expect(page.view.categories).toEqual([]);
    h.none('/products');
  });

  it('catalog retains the edited search and its focused input while discarding the previous GET', async () => {
    const page = startCatalog();
    const old = bound(h.get('/products'));
    const input = page.root.querySelector<HTMLInputElement>('input[formControlName="q"]')!;
    input.focus();
    typeIn(page.root, 'q', 'nuevo');
    page.fixture.detectChanges();
    expect(old.cancelled).toBe(true);
    expect(document.activeElement).toBe(input);
    expect(page.root.textContent).toContain('Pulsa Buscar');
    h.none('/products');
    await userEvent.keyboard('{Enter}');
    const recent = bound(h.get('/products'));
    expect(recent.request.params.get('q')).toBe('nuevo');
    expect(recent.request.params.get('sort')).toBe('updatedAt,desc');
    recent.flush(result([product(7, 'Producto vigente')]));
    bound(h.get(statuses)).flush([]);
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('Producto vigente');
  });

  it('catalog keeps status ownership when page and product ID sequence are reused', () => {
    const { view, fixture } = startCatalog();
    bound(h.get('/products')).flush(result([product(7, 'Primero')], 0, 30));
    const oldStatus = bound(h.get(statuses));
    view.nextPage();
    const next = bound(h.get('/products'));
    expect(oldStatus.cancelled).toBe(true);
    expect(next.request.params.get('page')).toBe('1');
    next.flush(result([product(7, 'Mismo ID, consulta reciente')], 1, 30));
    const currentStatus = bound(h.get(statuses));
    expect(currentStatus.request.params.get('productIds')).toBe('7');
    currentStatus.flush([{ productId: 8, hasOnlineProfile: true, publicationStatus: 'DRAFT' },
      { productId: 7, hasOnlineProfile: true, publicationStatus: 'PUBLISHED' }]);
    fixture.detectChanges();
    expect(view.onlineProfileBadgeLabel(7)).toBe('Publicado online');
    expect(view.hasOnlineProfile(8)).toBe(false);
    expect(view.page).toBe(1);
  });

  it('withdraws displayed rows, admin links and references on retirement and restores focus', () => {
    const page = startCatalog();
    bound(h.get('/products')).flush(result([product(7, 'Producto privado A')]));
    bound(h.get(statuses)).flush([]);
    page.fixture.detectChanges();
    const input = page.root.querySelector<HTMLInputElement>('input[formControlName="q"]')!;
    input.focus();
    expect(document.activeElement).toBe(input);
    expect(page.root.textContent).toContain('Producto privado A');
    replace(b);
    page.fixture.detectChanges();
    expect(page.root.querySelector('table')).toBeNull();
    expect(page.root.querySelector('a[href*="/importar"]')).toBeNull();
    expect(page.root.querySelector('a[href*="/nuevo"]')).toBeNull();
    expect(page.view.categories).toEqual([]);
    expect(page.root.querySelector('[role="status"]')?.textContent).toContain('Vuelve a abrir Catálogo');
    expect(document.activeElement).toBe(page.root.querySelector('h1'));
  });

  it('admits a fresh ALMACENERO, keeps the available reference, and skips ecommerce statuses', () => {
    replace(b);
    const page = h.mount(ProductsPageComponent);
    expect(page.root.textContent).toContain('Validando permisos');
    bound(h.get(me), b).flush(actor(b, ['ALMACENERO']));
    bound(h.get('/categories'), b).flush({}, { status: 422, statusText: 'Synthetic rejection' });
    bound(h.get('/units'), b).flush([unit]);
    bound(h.get('/products'), b).flush(result([product(7, 'Catálogo vigente')]));
    h.none(statuses);
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('Catálogo vigente');
    expect(page.root.textContent).toContain('No se pudieron cargar todas las opciones');
    expect(page.view.categoryLabel(5)).toContain('#5');
    expect(page.view.unitLabel(6)).toBe('QA');
    expect(page.view.isAdmin).toBe(false);
  });

  it('replaces an in-flight filtered list and recovers from a current error with an explicit search', () => {
    const page = startCatalog(['SUPERVISOR']);
    const previous = bound(h.get('/products'));
    page.view.searchForm.patchValue({ categoryId: '5', active: 'true', barcodeStatus: 'WITH_BARCODE' });
    page.view.applySelectFilters();
    expect(previous.cancelled).toBe(true);
    const filtered = bound(h.get('/products'));
    expect(filtered.request.params.get('categoryId')).toBe('5');
    expect(filtered.request.params.get('active')).toBe('true');
    expect(filtered.request.params.get('barcodeStatus')).toBe('WITH_BARCODE');
    filtered.flush({ message: 'No se pudo cargar productos' }, { status: 422, statusText: 'Synthetic rejection' });
    page.fixture.detectChanges();
    expect(page.root.querySelector('[role="alert"][data-alert="read"]')?.textContent).toContain('No se pudo cargar productos');
    expect(page.root.querySelector('table')).toBeNull();
    page.view.onSearch();
    bound(h.get('/products')).flush(result());
    page.fixture.detectChanges();
    expect(page.root.querySelector('table')).not.toBeNull();
    expect(page.root.querySelector('[role="alert"][data-alert="read"]')?.textContent?.trim()).toBe('');
    h.none(statuses);
  });

  it('keeps permissions and data closed if the current profile GET responds with 401', () => {
    const page = h.mount(ProductsPageComponent);
    bound(h.get(me)).flush({}, { status: 401, statusText: 'Unauthorized' });
    page.fixture.detectChanges();
    expect(TestBed.inject(AuthService).getSessionId()).toBeNull();
    expect(page.root.textContent).toContain('La sesión cambió');
    expect(page.root.querySelector('form')).toBeNull();
    h.none('/categories');
    h.none('/units');
    h.none('/products');
  });

  it('preserves unbound category and unit calls used by existing consumers', () => {
    TestBed.inject(AuthService).verifySession().subscribe();
    bound(h.get(me)).flush(actor(a));
    TestBed.inject(CategoryService).listActive().subscribe();
    TestBed.inject(UnitService).list().subscribe();
    const activeCategories = h.get('/categories');
    const units = h.get('/units');
    expect(activeCategories.request.params.get('active')).toBe('true');
    for (const read of [activeCategories, units]) {
      expect(read.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
      expect(read.request.headers.get('X-Inktoy-Session')).toBe(a);
      read.flush([]);
    }
  });
});

const productPath = '/products/7';
const profilePath = '/ecommerce-admin/products/7/online-profile';
const profile = (role = 'ADMIN') => actor('fixture', [role]);
const row = (active = true) => ({ ...product(7, 'Producto sintético'), active });
const actionPage = (active = true) => ({ ...result([row(active)]), size: 10 });
const status = (hasOnlineProfile: boolean) => ({ productId: 7, hasOnlineProfile,
  publicationStatus: hasOnlineProfile ? 'DRAFT' : null });
const externalDialog = { title: 'Diálogo ajeno', description: 'Fixture', confirmText: 'Aceptar',
  cancelText: 'Cancelar', variant: 'info' as const };

@Component({
  imports: [ProductsPageComponent, ConfirmDialogComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: '<app-products-page/><app-confirm-dialog/>',
})
class CatalogHarness {
  @ViewChild(ProductsPageComponent, {static: true}) view!: ProductsPageComponent;
}

@Component({changeDetection: ChangeDetectionStrategy.Eager,
template: '<h1>Perfil sintético</h1>'})
class SyntheticProfilePage {}

describe('ProductsPageComponent action ownership', () => {
  let http: HttpTestingController;
  let dialog: ConfirmDialogService;
  let original: string | null;
  let changeAtWriteBoundary = false;
  const writes: string[] = [];

  beforeEach(() => {
    original = localStorage.getItem(key);
    replace(a, false);
    writes.length = 0;
    changeAtWriteBoundary = false;
    const boundary: HttpInterceptorFn = (r, next) => {
      if (changeAtWriteBoundary && r.method !== 'GET') {
        changeAtWriteBoundary = false;
        replace(b, false);
      }
      return next(r);
    };
    const syntheticOnly: HttpInterceptorFn = (r, next) => {
      if (r.method === 'GET') return next(r);
      writes.push(r.method);
      if ((r.method === 'DELETE' && r.url.endsWith(productPath))
          || (r.method === 'POST' && r.url.endsWith(profilePath))) return next(r);
      return throwError(() => new Error('Synthetic transport rejected an unexpected method or URL'));
    };
    TestBed.configureTestingModule({providers: [
      provideZonelessChangeDetection(), provideRouter([{path: 'ecommerce-admin/perfiles/:id', component: SyntheticProfilePage}]),
      provideHttpClient(withXhr(), withInterceptors([boundary, jwtInterceptor, syntheticOnly])), provideHttpClientTesting(),
    ]});
    http = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ConfirmDialogService);
  });

  afterEach(async () => {
    await navigator.locks.request(key, () => {});
    try { http.verify(); }
    finally {
      dialog.cancel();
      await Promise.resolve();
      TestBed.resetTestingModule();
      vi.useRealTimers();
      replace(original, false);
    }
  });

  function read(path: string, token = a) {
    return bound(http.expectOne(r => r.method === 'GET' && r.url.endsWith(path)), token);
  }
  function write(method: 'POST' | 'DELETE') {
    const path = method === 'POST' ? profilePath : productPath;
    return bound(http.expectOne(r => r.method === method && r.url.endsWith(path)));
  }
  function noNewReads() {
    http.expectNone(r => r.method === 'GET');
  }
  function start(role = 'ADMIN', online = false, token = a) {
    const fixture = TestBed.createComponent(CatalogHarness);
    fixture.detectChanges();
    read('/auth/me', token).flush(profile(role));
    read('/categories', token).flush([]);
    read('/units', token).flush([]);
    read('/products', token).flush(actionPage());
    if (role !== 'ALMACENERO') read(statuses, token).flush([status(online)]);
    fixture.detectChanges();
    return { fixture, view: fixture.componentInstance.view, root: fixture.nativeElement as HTMLElement };
  }
  async function accept(pr: Promise<void>) {
    dialog.confirmAction();
    await pr;
    read('/auth/me').flush(profile());
    return write('DELETE');
  }
  function beginCreation(view: ProductsPageComponent) {
    view.createOnlineProfile(view.products[0]);
    read('/auth/me').flush(profile());
    return write('POST');
  }
  function flushReload(active = true, exists = false) {
    read('/products').flush(actionPage(active));
    read(statuses).flush([status(exists)]);
  }

  it('confirms through the real dialog by keyboard and keeps success through GET reload', async () => {
    const p = start();
    const trigger = p.root.querySelector<HTMLButtonElement>('.action-deactivate')!;
    await p.fixture.whenStable();
    await userEvent.click(p.root.querySelector('h1')!);
    trigger.focus();
    expect(document.activeElement).toBe(trigger);
    await userEvent.keyboard('{Enter}');
    p.fixture.detectChanges();
    await p.fixture.whenStable();
    const approve = [...p.root.querySelectorAll<HTMLButtonElement>('app-confirm-dialog button')]
      .find(button => button.textContent?.trim() === 'Desactivar producto')!;
    expect(approve).toBeTruthy();
    approve.focus();
    await userEvent.keyboard('{Enter}');
    read('/auth/me').flush(profile());
    write('DELETE').flush(null, {status: 204, statusText: 'No Content'});
    flushReload(false);
    p.fixture.detectChanges();
    expect(document.activeElement).toBe(p.root.querySelector('app-products-page h1'));
    expect(p.root.querySelector('[data-status="action"]')?.textContent).toContain('Producto desactivado correctamente');
    expect(writes).toEqual(['DELETE']);
  });

  it('cancels with Escape, restores focus, and sends no mutation', async () => {
    const p = start();
    const trigger = p.root.querySelector<HTMLButtonElement>('.action-deactivate')!;
    trigger.focus();
    const intent = p.view.deactivate(p.view.products[0]);
    p.fixture.detectChanges();
    await p.fixture.whenStable();
    expect(document.activeElement).toBe(p.root.querySelector('app-confirm-dialog button'));
    await userEvent.keyboard('{Escape}');
    await intent;
    p.fixture.detectChanges();
    await p.fixture.whenStable();
    expect(document.activeElement).toBe(trigger);
    expect(dialog.currentState).toBeNull();
    expect(writes).toEqual([]);
    noNewReads();
  });

  it.each(['ADMIN','CAJERO'])('retires the confirmation when the new actor is %s', async role => {
    const p = start();
    const intent = p.view.deactivate(p.view.products[0]);
    const region = p.root.querySelector('[data-status="view"]');
    expect(region?.textContent?.trim()).toBe('');
    expect(getComputedStyle(region as HTMLElement).position).toBe('absolute');
    replace(b);
    await intent;
    p.fixture.detectChanges();
    expect(p.root.querySelector('[data-status="view"]')).toBe(region);
    expect(region?.textContent).toContain('Vuelve a abrir Catálogo');
    expect(p.root.querySelector('table')).toBeNull();
    expect(dialog.currentState).toBeNull();
    expect(writes).toEqual([]);
    p.fixture.destroy();
    if (role === 'ADMIN') start('ADMIN', false, b);
    else {
      const fresh = TestBed.createComponent(ProductsPageComponent);
      fresh.detectChanges();
      read('/auth/me', b).flush(profile(role));
      fresh.detectChanges();
      expect(fresh.componentInstance.isAdmin).toBe(false);
      noNewReads();
    }
  });

  it('returns focus to the Catalog heading when withdrawing an owned modal', async () => {
    const p = start();
    const trigger = p.root.querySelector<HTMLButtonElement>('.action-deactivate')!;
    trigger.focus();
    const pending = p.view.deactivate(p.view.products[0]);
    p.fixture.detectChanges();
    await p.fixture.whenStable();
    expect(document.activeElement).toBe(p.root.querySelector('app-confirm-dialog button'));
    replace(null);
    await pending;
    p.fixture.detectChanges();
    await p.fixture.whenStable();
    expect(document.activeElement).toBe(p.root.querySelector('app-products-page h1'));
    expect(dialog.currentState).toBeNull();
    expect(writes).toEqual([]);
    noNewReads();
  });

  it('retires a dialog on an observable round trip and leaves it retired', async () => {
    const p = start();
    const intent = p.view.deactivate(p.view.products[0]);
    replace(b, false);
    replace(a, false);
    window.dispatchEvent(new StorageEvent('storage', {key: key, oldValue: a, newValue: b, storageArea: localStorage}));
    await intent;
    expect(p.view.canView).toBe(false);
    expect(dialog.currentState).toBeNull();
    expect(writes).toEqual([]);
    noNewReads();
  });

  it('withdraws the owned dialog when the instance is destroyed', async () => {
    const p = start();
    const intent = p.view.deactivate(p.view.products[0]);
    p.fixture.destroy();
    await intent;
    expect(dialog.currentState).toBeNull();
    expect(writes).toEqual([]);
    noNewReads();
  });

  it('does not close a new dialog opened elsewhere after a confirmation resolves', async () => {
    const p = start();
    const accepted = p.view.deactivate(p.view.products[0]);
    dialog.confirmAction();
    const other = dialog.confirm(externalDialog);
    const state = dialog.currentState;
    replace(null);
    expect(dialog.currentState).toBe(state);
    await accepted;
    expect(writes).toEqual([]);
    dialog.cancel();
    await expect(other).resolves.toBe(false);
    noNewReads();
  });

  it('cancels on query edit, and rejects a previous row after the same ID is returned again', async () => {
    const p = start();
    const oldRow = p.view.products[0];
    const pending = p.view.deactivate(oldRow);
    p.view.searchForm.controls.q.setValue('otro');
    await pending;
    expect(dialog.currentState).toBeNull();
    noNewReads();
    p.view.onSearch();
    flushReload();
    expect(p.view.products[0]).not.toBe(oldRow);
    const obsolete = p.view.deactivate(oldRow);
    expect(dialog.currentState).toBeNull();
    await obsolete;
    p.view.createOnlineProfile(oldRow);
    expect(writes).toEqual([]);
    noNewReads();
  });

  it('checks a fresh ADMIN after confirmation and rejects revoked permissions', async () => {
    const {view} = start();
    const pending = view.deactivate(view.products[0]);
    dialog.confirmAction();
    await pending;
    read('/auth/me').flush(profile('SUPERVISOR'));
    expect(view.isAdmin).toBe(false);
    expect(writes).toEqual([]);
    expect(view.actionError).toContain('permisos');
    noNewReads();
  });

  it('retires ecommerce data if revalidation changes the role to ALMACENERO', async () => {
    const p = start('ADMIN', true);
    expect(p.root.querySelector('a[href$="/perfiles/7"]')).toBeTruthy();
    const pending = p.view.deactivate(p.view.products[0]);
    dialog.confirmAction();
    await pending;
    read('/auth/me').flush(profile('ALMACENERO'));
    p.fixture.detectChanges();
    expect(p.view.canView).toBe(false);
    expect(p.view.hasOnlineProfile(7)).toBe(false);
    expect(p.root.querySelector('a[href$="/perfiles/7"]')).toBeNull();
    expect(p.root.querySelector('[data-status="view"]')?.textContent).toContain('Tus permisos cambiaron');
    expect(writes).toEqual([]);
    noNewReads();
    p.fixture.destroy();
    const fresh = start('ALMACENERO');
    expect(fresh.view.canView).toBe(true);
    expect(fresh.view.hasOnlineProfile(7)).toBe(false);
    noNewReads();
  });

  it('cancels the fresh profile lookup when filters supersede the confirmation', async () => {
    const {view} = start();
    const pending = view.deactivate(view.products[0]);
    dialog.confirmAction();
    await pending;
    const authorization = read('/auth/me');
    view.searchForm.controls.q.setValue('nuevo');
    expect(authorization.cancelled).toBe(true);
    expect(view.actionPending).toBe(false);
    expect(writes).toEqual([]);
    noNewReads();
  });

  it('rejects a credential replacement at the final JWT boundary after pressing confirm', async () => {
    const {view} = start();
    const pending = view.deactivate(view.products[0]);
    dialog.confirmAction();
    await pending;
    changeAtWriteBoundary = true;
    read('/auth/me').flush(profile());
    expect(writes).toEqual([]);
    expect(view.canView).toBe(false);
    noNewReads();
  });

  it('prevents double confirmations and concurrent create while deactivation is pending', async () => {
    const {view} = start();
    const current = view.products[0];
    const accepted = view.deactivate(current);
    const dialogState = dialog.currentState;
    await view.deactivate(current);
    view.createOnlineProfile(current);
    expect(dialog.currentState).toBe(dialogState);
    const sent = await accept(accepted);
    view.createOnlineProfile(current);
    await view.deactivate(current);
    expect(writes).toEqual(['DELETE']);
    sent.flush(null, {status: 204, statusText: 'No Content'});
    flushReload(false);
  });

  it('binds a single POST with its original body and navigates only after valid success', async () => {
    const {view} = start();
    const router = TestBed.inject(Router);
    const arrived = firstValueFrom(router.events.pipe(filter(event => event instanceof NavigationEnd)));
    const current = view.products[0];
    const req = beginCreation(view);
    view.createOnlineProfile(current);
    expect(req.request.body).toEqual({});
    expect(writes).toEqual(['POST']);
    req.flush({productId: 7}, {status: 201, statusText: 'Created'});
    expect((await arrived).urlAfterRedirects).toBe('/ecommerce-admin/perfiles/7');
    noNewReads();
  });

  it('rejects creation while the status is obsolete or shows an existing profile', () => {
    const {view} = start('ADMIN', true);
    view.createOnlineProfile(view.products[0]);
    const stale = view.products[0];
    view.clearSearch();
    read('/products').flush(actionPage());
    const next = read(statuses);
    view.createOnlineProfile(stale);
    view.createOnlineProfile(view.products[0]);
    expect(writes).toEqual([]);
    next.flush([status(false)]);
    noNewReads();
  });

  it('rejects actions when the credential changed before the next change detection', () => {
    const {view} = start();
    replace(b, false);
    view.createOnlineProfile(view.products[0]);
    expect(view.canView).toBe(false);
    expect(writes).toEqual([]);
    noNewReads();
  });

  it.each([200, 409, 401, 403])('discards a sent POST completion with status %i after retirement', code => {
    const {view} = start();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const sent = beginCreation(view);
    replace(b);
    expect(sent.cancelled).toBe(false);
    sent.flush({}, {status: code, statusText: 'Synthetic response'});
    expect(navigate).not.toHaveBeenCalled();
    expect(view.actionError).toBe('');
    expect(view.actionNotice).toBe('');
    expect(view.reviewOnlineProfileProductId).toBeNull();
    expect(writes).toEqual(['POST']);
    noNewReads();
  });

  it('blocks competing actions through a search and suppresses late success navigation', () => {
    const {view} = start();
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const sent = beginCreation(view);
    view.clearSearch();
    flushReload();
    expect(view.actionPending).toBe(true);
    view.createOnlineProfile(view.products[0]);
    sent.flush({productId: 7}, {status: 201, statusText: 'Created'});
    expect(navigate).not.toHaveBeenCalled();
    expect(view.actionUncertain).toBe(true);
    expect(writes).toEqual(['POST']);
    noNewReads();
  });

  it('keeps a current 409 distinct and shows a review link only once the bound GET finds a profile', () => {
    const {view, fixture, root} = start();
    const sent = beginCreation(view);
    sent.flush({}, {status: 409, statusText: 'Conflict'});
    expect(view.actionError).toContain('conflicto');
    expect(view.reviewOnlineProfileProductId).toBeNull();
    view.verifyActionOutcome();
    const recover = read(statuses);
    expect(recover.request.params.get('productIds')).toBe('7');
    recover.flush([status(true)]);
    flushReload(true, true);
    fixture.detectChanges();
    expect(view.actionPending).toBe(false);
    expect(view.actionNotice).toBe('El perfil online existe.');
    expect(root.querySelector('a[href$="/perfiles/7"]')).toBeTruthy();
    expect(writes).toEqual(['POST']);
  });

  it.each([401,403])('classifies a current %i as rejected, without automatic retry', code => {
    const {view} = start();
    beginCreation(view).flush({}, {status: code, statusText: 'Denied'});
    expect(view.actionPending).toBe(false);
    const auth = TestBed.inject(AuthService);
    if (code === 401) {
      expect(auth.getSessionId()).toBeNull();
      expect(view.canView).toBe(false);
    } else {
      read('/auth/me').flush(profile());
      expect(auth.getBinding()).toBe(a);
      expect(view.actionError).toContain('permisos');
    }
    expect(writes).toEqual(['POST']);
    noNewReads();
  });

  it('on timeout keeps uncertainty when GET shows active, and resolves only the current state when inactive', async () => {
    vi.useFakeTimers({toFake: ['setInterval','clearInterval']});
    const {view} = start();
    const sent = await accept(view.deactivate(view.products[0]));
    vi.advanceTimersByTime(15_001);
    expect(sent.cancelled).toBe(true);
    expect(view.actionUncertain).toBe(true);
    view.verifyActionOutcome();
    read(productPath).flush(row());
    expect(view.actionUncertain).toBe(true);
    await view.deactivate(view.products[0]);
    expect(writes).toEqual(['DELETE']);
    view.verifyActionOutcome();
    read(productPath).flush(row(false));
    flushReload(false);
    expect(view.actionPending).toBe(false);
    expect(view.actionNotice).toBe('El producto figura inactivo.');
    noNewReads();
  });

  it('treats a POST 404 as uncertain when the response could fail after saving', () => {
    const {view} = start();
    beginCreation(view).flush({}, {status: 404, statusText: 'Missing detail'});
    expect(view.actionUncertain).toBe(true);
    view.verifyActionOutcome();
    read(statuses).flush([status(true)]);
    flushReload(true, true);
    expect(view.actionNotice).toBe('El perfil online existe.');
    expect(writes).toEqual(['POST']);
  });

  it('on a lost POST response keeps uncertainty through empty or failed status GET and until owner retires', async () => {
    let current = start();
    const auth = TestBed.inject(AuthService);
    const reopen = async () => {
      expect(auth.session().phase).toBe('reconnecting');
      await Promise.resolve();
      current.fixture.destroy();
      auth.requireVerification();
      current = start();
      expect(current.view.actionUncertain).toBe(true);
    };
    beginCreation(current.view).error(new ProgressEvent('error'));
    noNewReads();
    await reopen();
    current.view.verifyActionOutcome();
    read(statuses).flush([status(false)]);
    expect(current.view.actionUncertain).toBe(true);
    current.view.verifyActionOutcome();
    read(statuses).flush({}, {status: 503, statusText: 'Unavailable'});
    noNewReads();
    await reopen();
    current.view.verifyActionOutcome();
    const stale = read(statuses);
    replace(b);
    expect(stale.cancelled).toBe(true);
    expect(current.view.actionError).toBe('');
    expect(writes).toEqual(['POST']);
    noNewReads();
  });

  it.each(['SUPERVISOR','ALMACENERO'])('preserves access to GET for %s and keeps both actions disabled', async role => {
    const {view} = start(role);
    expect(view.canView).toBe(true);
    await view.deactivate(view.products[0]);
    view.createOnlineProfile(view.products[0]);
    expect(writes).toEqual([]);
    noNewReads();
  });

  it('keeps previous service consumers compatible without context', () => {
    const products = TestBed.inject(ProductService);
    const ecommerce = TestBed.inject(EcommerceAdminService);
    TestBed.inject(AuthService).verifySession().subscribe();
    read('/auth/me').flush(profile());
    products.getById(7).subscribe();
    products.deactivate(7).subscribe();
    ecommerce.createOnlineProfile(7).subscribe();
    for (const [method, path] of [['GET',productPath],['DELETE',productPath],['POST',profilePath]]) {
      const req = http.expectOne(r => r.method === method && r.url.endsWith(path));
      expect(req.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
      req.flush(method === 'DELETE' ? null : {});
    }
  });
});
