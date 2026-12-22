import { AuthService } from "../../core/auth/auth.service";
import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Observable, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userEvent } from 'vitest/browser';

import { routes } from '../../app.routes';
import { BOUND_AUTH_CREDENTIALS } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { ProductAutocompleteComponent } from '../../shared/components/product-autocomplete/product-autocomplete.component';
import { ProductService } from '../catalog/data/product.service';
import { InventoryService } from './data/inventory.service';
import { WarehouseService } from './data/warehouse.service';
import { KardexPageComponent } from './kardex-page.component';
import { StockPageComponent } from './stock-page.component';

const a = 's11i-synthetic-a', b = 's11i-synthetic-b', key = 'erp_pos_session:localhost';
const me = '/auth/me';
const actor = (name: string, roles = ['ADMIN']) => ({ id: name, username: name, email: 'fixture@example.invalid', roles });
const product = (id: number, name: string) => ({
  id, name, sku: 'QA-' + id, barcode: null, salePrice: 9, categoryId: 5, unitId: 6, active: true,
  description: null, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z',
});
const ts = '2026-01-01T00:00:00Z';
const result = (items: unknown[] = [], page = 0, total = items.length) =>
  ({ items, content: items, number: page, size: 20, totalPages: total > items.length ? 3 : 1, totalItems: total, totalElements: total, page });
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
    } finally {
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
  return { get, none, mount, enter, matchProfiles: () => http.match(r => r.url.endsWith(me)),
    flipAt: (suffix: string) => { beforeJwt = suffix; } };
}

const stocks = '/inventory/stocks';
const kardex = '/inventory/kardex';
const warehouses = '/warehouses';
const lookup = '/products/lookup';
const warehouse = { id: 1, name: 'Almacén sintético 1', code: 'QA1', active: true };
const nextWarehouse = { ...warehouse, id: 2, name: 'Almacén sintético 2', code: 'QA2' };
const stock = (warehouseId = 1) => ({ productId: 88, warehouseId, warehouseName: 'Stock sintético ' + warehouseId,
  quantity: 19, updatedAt: ts });
const movement = (name = 'Movimiento sintético') => ({ id: 5, productId: 88, warehouseId: 1, productName: name,
  productSku: 'QA-88', movementType: 'ADJUSTMENT_IN', createdAt: ts, quantity: 1, previousStock: 5, newStock: 6 });
function input(root: HTMLElement) {
  const element = root.querySelector<HTMLInputElement>('app-product-autocomplete input')!;
  expect(element).toBeTruthy();
  return element;
}
function type(element: HTMLInputElement, value: string) {
  element.value = value;
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Inventory read ownership', () => {
  const h = setup();
  function startStock(role = 'ADMIN', token = a) {
    const page = h.mount(StockPageComponent);
    bound(h.get(me), token).flush(actor(token, [role]));
    bound(h.get(warehouses), token).flush([warehouse, nextWarehouse]);
    page.fixture.detectChanges();
    return page;
  }
  function startKardex(role = 'ADMIN', token = a, resolveWarehouses = true) {
    const page = h.mount(KardexPageComponent);
    bound(h.get(me), token).flush(actor(token, [role]));
    if (resolveWarehouses) bound(h.get(warehouses), token).flush([warehouse, nextWarehouse]);
    page.fixture.detectChanges();
    return page;
  }
  function finishStock(token = a) {
    bound(h.get(stocks), token).flush(result());
  }

  it('retained Kardex stays on its route while Layout changes to CAJERO and withdraws the ADMIN read', async () => {
    const router = await RouterTestingHarness.create();
    const entry = await h.enter('/inventario/kardex');
    bound(entry.guard).flush(actor(a));
    expect(await entry.navigation).toBe(true);
    router.detectChanges();
    const profiles = h.matchProfiles();
    expect(profiles).toHaveLength(1);
    bound(profiles[0]).flush(actor(a));
    router.detectChanges();
    h.none(me);
    const previous = bound(h.get(kardex));
    bound(h.get(warehouses)).flush([warehouse]);
    replace(b);
    router.detectChanges();
    bound(h.get(me), b).flush(actor(b, ['CAJERO']));
    router.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/inventario/kardex');
    expect(router.routeNativeElement?.querySelector('.topbar-user-name')?.textContent?.trim()).toBe(b);
    expect(previous.cancelled).toBe(true);
    expect(router.routeNativeElement?.querySelector('app-kardex-page form')).toBeNull();
    expect(router.routeNativeElement?.querySelector('app-kardex-page')).toBeNull();
    h.none(kardex);
  });

  it('Stock retires the original actor, cancels the dependent GET and reopens legitimately as CAJERO', () => {
    const old = startStock();
    bound(h.get(stocks)).flush(result([stock()]));
    const dependent = bound(h.get('/products/88'));
    replace(b);
    old.fixture.detectChanges();
    expect(dependent.cancelled).toBe(true);
    expect(old.view.productCache.size).toBe(0);
    old.view.applyFilters();
    h.none(stocks);
    old.fixture.destroy();
    const fresh = startStock('CAJERO', b);
    bound(h.get(stocks), b).flush(result([stock(2)]));
    bound(h.get('/products/88'), b).flush(product(88, 'Detalle vigente B'));
    fresh.fixture.detectChanges();
    expect(fresh.root.textContent).toContain('Detalle vigente B');
    expect(fresh.root.textContent).not.toContain('Stock sintético 1');
  });

  it.each([
    ['Stock', StockPageComponent, stocks],
    ['Kardex', KardexPageComponent, kardex],
  ] as const)('cancels a pending %s profile before refs and list when the actor changes', (name, type, endpoint) => {
    const page = h.mount<StockPageComponent | KardexPageComponent>(type);
    const profile = bound(h.get(me));
    replace(b);
    page.fixture.detectChanges();
    expect(profile.cancelled).toBe(true);
    expect(page.root.textContent).toContain('Vuelve a abrir ' + name);
    h.none(warehouses);
    h.none(endpoint);
    h.none(lookup);
  });

  it('retains the denied role boundary in a freshly mounted Kardex', () => {
    const page = h.mount(KardexPageComponent);
    bound(h.get(me)).flush(actor(a, ['CAJERO']));
    page.fixture.detectChanges();
    expect(page.root.querySelector('form')).toBeNull();
    expect(page.root.textContent).toContain('No tienes permisos para consultar Kardex');
    h.none(warehouses);
    h.none(kardex);
  });

  it('observable round trip retires Kardex even if the live token has returned to A', () => {
    const page = startKardex('SUPERVISOR', a, false);
    const old = bound(h.get(kardex));
    const refs = bound(h.get(warehouses));
    replace(b, false);
    replace(a, false);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue: a, newValue: b, storageArea: localStorage }));
    expect(old.cancelled).toBe(true);
    expect(refs.cancelled).toBe(true);
    page.view.search();
    h.none(kardex);
  });

  it('Stock cannot carry a replaced credential through the main transport boundary', () => {
    const page = h.mount(StockPageComponent);
    bound(h.get(me)).flush(actor(a));
    const refs = bound(h.get(warehouses));
    h.flipAt(stocks);
    refs.flush([warehouse]);
    page.fixture.detectChanges();
    expect(page.view.canView).toBe(false);
    expect(page.root.textContent).toContain('La sesión cambió');
    h.none(stocks);
  });

  it('Stock rejects a replacement at the detail HTTP boundary before the request leaves', () => {
    const page = startStock();
    const primary = bound(h.get(stocks));
    h.flipAt('/products/88');
    primary.flush(result([stock()]));
    page.fixture.detectChanges();
    expect(page.view.canView).toBe(false);
    expect(page.view.stocks).toEqual([]);
    h.none('/products/88');
  });

  it('Stock removes the previous query and admits the same product IDs on the replacement page', () => {
    const page = startStock();
    const initial = bound(h.get(stocks));
    initial.flush(result([stock()], 0, 43));
    const details = bound(h.get('/products/88'));
    page.view.filtersForm.controls.warehouseId.setValue(2);
    expect(details.cancelled).toBe(true);
    const replacement = bound(h.get(stocks));
    expect(replacement.request.params.get('warehouseId')).toBe('2');
    replacement.flush(result([stock(2)], 0, 26));
    bound(h.get('/products/88')).flush(product(88, 'Detalle del almacén vigente'));
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('Detalle del almacén vigente');
    expect(page.root.textContent).not.toContain('Stock sintético 1');
    page.view.nextPage();
    const second = bound(h.get(stocks));
    expect(second.request.params.get('page')).toBe('1');
    expect(second.request.params.get('warehouseId')).toBe('2');
    second.flush(result([stock(2)], 1));
    bound(h.get('/products/88')).flush(product(88, 'Dato de página nueva'));
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('Dato de página nueva');
  });

  it('Stock supersedes the pending main read as soon as the warehouse changes', () => {
    const page = startStock();
    const old = bound(h.get(stocks));
    page.view.filtersForm.controls.warehouseId.setValue(2);
    expect(old.cancelled).toBe(true);
    const latest = bound(h.get(stocks));
    expect(latest.request.params.get('warehouseId')).toBe('2');
    latest.flush(result());
    h.none('/products/88');
  });

  it('Stock preserves manual selection and batches Limpiar into a single read', () => {
    const page = startStock();
    finishStock();
    page.view.selectProduct(product(88, 'Producto explícito'));
    page.fixture.detectChanges();
    expect(page.root.querySelector('table')).toBeNull();
    expect(page.root.textContent).toContain('Pulsa Buscar');
    h.none(stocks);
    page.view.applyFilters();
    const filtered = bound(h.get(stocks));
    expect(filtered.request.params.get('productId')).toBe('88');
    filtered.flush(result([stock()]));
    h.none('/products/88');
    page.view.filtersForm.controls.warehouseId.setValue(2);
    finishStock();
    page.view.clearFilters();
    const reset = bound(h.get(stocks));
    expect(reset.request.params.has('warehouseId')).toBe(false);
    expect(reset.request.params.has('productId')).toBe(false);
    reset.flush(result());
  });

  it('drops a late 401 without modifying the current session and permits a fresh retry', () => {
    const page = startKardex('ADMIN', a, false);
    const oldRef = bound(h.get(warehouses));
    const old = bound(h.get(kardex));
    replace(b, false);
    old.flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(oldRef.cancelled).toBe(true);
    expect(localStorage.getItem(key)).toBe(b);
    expect(page.view.errorMessage).toBe('');
    expect(page.view.canView).toBe(false);
    page.fixture.destroy();
    const current = startKardex('SUPERVISOR', b);
    bound(h.get(kardex), b).flush({ message: 'No se pudo consultar' }, { status: 422, statusText: 'Synthetic rejection' });
    current.fixture.detectChanges();
    expect(current.root.querySelector('[role="alert"]')?.textContent).toContain('No se pudo consultar');
    current.view.search();
    bound(h.get(kardex), b).flush(result([movement('Movimiento B')]));
    current.fixture.detectChanges();
    expect(current.root.textContent).toContain('Movimiento B');
  });

  it('Stock reference failure is announced and Buscar can explicitly recover the main list', () => {
    const page = h.mount(StockPageComponent);
    bound(h.get(me)).flush(actor(a));
    bound(h.get(warehouses)).flush({ message: 'No se pudieron cargar almacenes' }, {status: 422, statusText: 'Synthetic rejection'});
    h.none(stocks);
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('No se pudieron cargar almacenes');
    expect(page.root.querySelector('table')).toBeNull();
    page.view.applyFilters();
    finishStock();
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('No hay stock');
  });

  it('Kardex edits dates and products before Buscar, retaining GET filters and valid pagination', async () => {
    const page = startKardex();
    const old = bound(h.get(kardex));
    page.view.onProductSelected(product(88, 'Producto sintético'));
    expect(old.cancelled).toBe(true);
    page.view.filtersForm.patchValue({ warehouseId: 2, from: '2026-04-10', to: '2026-04-01' });
    page.view.search();
    page.fixture.detectChanges();
    expect(page.root.textContent).toContain('La fecha Desde no puede ser mayor que Hasta');
    h.none(kardex);
    page.view.filtersForm.controls.to.setValue('2026-04-11');
    const search = page.root.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    page.fixture.detectChanges();
    search.focus();
    await userEvent.keyboard('{Enter}');
    const current = bound(h.get(kardex));
    const params = current.request.params;
    expect([params.get('from'), params.get('to'), params.get('warehouseId'), params.get('productId'), params.get('page'), params.get('size')])
      .toEqual(['2026-04-10', '2026-04-11', '2', '88', '0', '20']);
    current.flush(result([movement()], 0, 45));
    page.fixture.detectChanges();
    page.view.nextPage();
    const next = bound(h.get(kardex));
    expect(next.request.params.get('page')).toBe('1');
    expect(next.request.params.get('from')).toBe('2026-04-10');
    next.flush(result([movement()], 1, 45));
    expect(page.view.pageJumpValue).toBe('2');
  });

  it('retires Kardex autocomplete before transport when a debounce crosses the actor boundary', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const page = startKardex();
    bound(h.get(kardex)).flush(result());
    page.fixture.detectChanges();
    type(input(page.root), 'sintético');
    replace(b, false);
    vi.advanceTimersByTime(250);
    h.none(lookup);
    page.fixture.detectChanges();
    expect(page.view.canView).toBe(false);
  });

  it('binds autocomplete, cancels its superseded lookup before debounce, and preserves keyboard selection and Search', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const page = startKardex();
    bound(h.get(kardex)).flush(result());
    page.fixture.detectChanges();
    const target = input(page.root);
    target.focus();
    type(target, 'primero');
    vi.advanceTimersByTime(250);
    const old = bound(h.get(lookup));
    type(target, 'segundo');
    expect(old.cancelled).toBe(true);
    h.none(lookup);
    vi.advanceTimersByTime(250);
    const latest = bound(h.get(lookup));
    expect(latest.request.params.get('q')).toBe('segundo');
    expect(latest.request.params.get('active')).toBe('true');
    expect(latest.request.params.get('limit')).toBe('10');
    latest.flush([product(88, 'Producto del segundo filtro')]);
    page.fixture.detectChanges();
    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(page.view.filtersForm.controls.productId.value).toBe(88);
    h.none(kardex);
    type(target, 'nuevo sin seleccionar');
    expect(page.view.filtersForm.controls.productId.value).toBeNull();
    page.view.search();
    const next = bound(h.get(kardex));
    expect(next.request.params.has('productId')).toBe(false);
    next.flush(result());
    expect(document.activeElement).toBe(target);
  });

  it('keeps normal-equivalent text and restarts a cancelled lookup if the same text is restored', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const page = startKardex();
    bound(h.get(kardex)).flush(result());
    page.fixture.detectChanges();
    const field = input(page.root);
    type(field, 'original');
    vi.advanceTimersByTime(250);
    const first = bound(h.get(lookup));
    type(field, 'original  ');
    expect(first.cancelled).toBe(false);
    vi.advanceTimersByTime(250);
    h.none(lookup);
    type(field, 'otra');
    expect(first.cancelled).toBe(true);
    type(field, 'original');
    vi.advanceTimersByTime(250);
    const recovered = bound(h.get(lookup));
    expect(recovered.request.params.get('q')).toBe('original');
    recovered.flush([]);
  });

  it('rejects a replaced credential at the autocomplete JWT boundary and retires the view', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const page = startKardex();
    bound(h.get(kardex)).flush(result());
    page.fixture.detectChanges();
    type(input(page.root), 'transporte');
    h.flipAt(lookup);
    vi.advanceTimersByTime(250);
    page.fixture.detectChanges();
    h.none(lookup);
    expect(page.view.canView).toBe(false);
    expect(page.root.textContent).toContain('Vuelve a abrir Kardex');
  });

  it('withdraws the displayed Kardex movement and warehouse choices on retirement', () => {
    const page = startKardex();
    bound(h.get(kardex)).flush(result([movement('Movimiento anterior A')]));
    page.fixture.detectChanges();
    const target = input(page.root);
    target.focus();
    const node = page.root.querySelector('[data-status="inventory"]');
    expect(page.root.textContent).toContain('Movimiento anterior A');
    replace(b);
    page.fixture.detectChanges();
    expect(page.root.textContent).not.toContain('Movimiento anterior A');
    expect(page.root.querySelector('select')).toBeNull();
    expect(page.root.querySelector('a')).toBeNull();
    expect(page.root.querySelector('[data-status="inventory"]')).toBe(node);
    expect(document.activeElement).toBe(page.root.querySelector('h1'));
  });

  it('cancels lookup and retains a live status node and heading focus on retirement', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const page = startStock();
    finishStock();
    page.fixture.detectChanges();
    const node = page.root.querySelector<HTMLElement>('[data-status="inventory"]')!;
    expect(node.getAttribute('role')).toBe('status');
    expect(node.textContent?.trim()).toBe('');
    expect(getComputedStyle(node).position).toBe('absolute');
    const target = input(page.root);
    target.focus();
    type(target, 'producto');
    vi.advanceTimersByTime(250);
    const pending = bound(h.get(lookup));
    replace(b);
    page.fixture.detectChanges();
    expect(pending.cancelled).toBe(true);
    expect(page.root.querySelector('[data-status="inventory"]')).toBe(node);
    expect(node.textContent).toContain('La sesión cambió');
    expect(document.activeElement).toBe(page.root.querySelector('h1'));
    expect(page.root.querySelector('form')).toBeNull();
    expect(page.root.querySelector('table')).toBeNull();
    expect(page.root.querySelector('a')).toBeNull();
  });

  it('destroy cancels profile-independent reads and debounce, reopening can use a fresh supervisor', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    const page = startKardex('ADMIN', a, false);
    const deps = [bound(h.get(warehouses)), bound(h.get(kardex))];
    type(input(page.root), 'desmontar');
    page.fixture.destroy();
    expect(deps.every(req => req.cancelled)).toBe(true);
    vi.advanceTimersByTime(500);
    h.none(lookup);
    replace(b);
    const current = startKardex('SUPERVISOR', b);
    bound(h.get(kardex), b).flush(result([movement('Movimiento vigente')]));
    current.fixture.detectChanges();
    expect(current.root.textContent).toContain('Movimiento vigente');
  });

  it('keeps unbound service signatures and existing autocomplete consumers compatible', () => {
    TestBed.inject(AuthService).verifySession().subscribe();
    bound(h.get(me)).flush(actor(a));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    TestBed.inject(WarehouseService).list(false).subscribe();
    TestBed.inject(InventoryService).kardex({ page: 2, from: '2026-05-01' }).subscribe();
    TestBed.inject(ProductService).lookup('qa', true, 3).subscribe();
    const refs = h.get(warehouses);
    expect(refs.request.params.get('active')).toBe('false');
    const main = h.get(kardex);
    expect(main.request.params.get('page')).toBe('2');
    expect(main.request.params.get('from')).toBe('2026-05-01');
    const suggestions = h.get(lookup);
    expect(suggestions.request.params.get('limit')).toBe('3');
    for (const req of [refs, main, suggestions]) {
      expect(req.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
      req.flush(req === main ? result() : []);
    }
    const autocomplete = h.mount(ProductAutocompleteComponent);
    type(autocomplete.root.querySelector('input')!, 'carga');
    vi.advanceTimersByTime(250);
    const regular = h.get(lookup);
    expect(regular.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
    regular.flush([product(88, 'Sugerencia de consumidor anterior')]);
    expect(autocomplete.view.results[0].id).toBe(88);
  });
});
