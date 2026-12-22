import { AuthService } from "../../core/auth/auth.service";
import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, provideZonelessChangeDetection, ChangeDetectionStrategy } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { Subject, switchMap, take, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { BOUND_AUTH_CREDENTIALS } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { PosPageComponent } from './pos-page.component';
import { PosService } from './data/pos.service';
import { PosStateService } from './data/pos-state.service';
import { CreateSaleRequest } from './data/sales.models';

const tokenKey = 'erp_pos_session:localhost';
const draftKey = 'erp_pos_sales_draft_v1';
const a = 's12-synthetic-a';
const b = 's12-synthetic-b';
const warehouses = [{id: 11, code: 'QA11', name: 'QA 11'}, {id: 12, code: 'QA12', name: 'QA 12'}];
const product = {productId: 441, sku: 'QA-441', name: 'Producto QA', salePrice: 7,
  stockAvailable: 9, barcode: '0123441', quantityPolicy: 'WHOLE' as const};
const pending: CreateSaleRequest = {
  operationId: 's12-synthetic-recovery',
  warehouseId: 11,
  confirmedTotal: 7,
  items: [{productId: 441, quantity: 1, confirmedUnitPrice: 7}],
  payments: [{paymentMethod: 'CASH', amount: 7}],
};
@Component({changeDetection: ChangeDetectionStrategy.Eager,
template: 'Otra página'})
class Away {}

describe('POS warehouse lookup ownership', () => {
  let writes: string[];
  let http: HttpTestingController;
  let state: PosStateService;
  let fixture: ComponentFixture<PosPageComponent>;
  let view: PosPageComponent;
  let root: HTMLElement;
  let beforeJwt: Subject<void> | undefined;
  let previousToken: string | null;
  let previousDraft: string | null;

  beforeEach(() => {
    previousToken = localStorage.getItem(tokenKey);
    previousDraft = sessionStorage.getItem(draftKey);
    sessionStorage.removeItem(draftKey);
    localStorage.setItem(tokenKey, a);
    writes = [];
    beforeJwt = undefined;
    const readOnly: HttpInterceptorFn = (req, next) => {
      if (req.method !== 'GET') {
        writes.push(req.method);
        return throwError(() => new Error('Write forbidden in S12'));
      }
      if (beforeJwt && req.url.endsWith('/pos/products/lookup')) {
        const gate = beforeJwt;
        beforeJwt = undefined;
        return gate.pipe(take(1), switchMap(() => next(req)));
      }
      return next(req);
    };
    TestBed.configureTestingModule({
      providers: [provideZonelessChangeDetection(), provideRouter([
        {path: 'pos', component: PosPageComponent}, {path: 'away', component: Away},
      ]), provideHttpClient(withXhr(), withInterceptors([readOnly, jwtInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    state = TestBed.inject(PosStateService);
    TestBed.inject(AuthService).verifySession().subscribe();
    http.expectOne('/api/v1/auth/me').flush({id: 'actor-a', username: 'qa', roles: ['CAJERO']});
  });

  afterEach(() => {
    try {
      expect(writes).toEqual([]);
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      if (previousDraft === null) sessionStorage.removeItem(draftKey);
      else sessionStorage.setItem(draftKey, previousDraft);
      if (previousToken === null) localStorage.removeItem(tokenKey);
      else localStorage.setItem(tokenKey, previousToken);
    }
  });

  const get = (suffix: string) => http.expectOne(r => r.method === 'GET' && r.url.endsWith(suffix));
  const open = {id: 15, status: 'OPEN', openingAmount: 0};
  function finishBoot(cash = true) {
    get('/auth/me').flush({id: 'actor-a', username: 'qa', roles: ['CAJERO']});
    get('/warehouses').flush(warehouses);
    if (cash) get('/cash-registers/current').flush(open);
    else get('/cash-registers/current').flush({message: 'No OPEN cash register session for current user'}, {status: 404, statusText: 'Not Found'});
    get('/billing/series').flush([]);
    for (const req of http.match(r => r.url.includes('/sale-operations'))) {
      req.flush({items: [], totalItems: 0, totalPages: 1, page: 0});
    }
  }
  function mount(cash = true) {
    fixture = TestBed.createComponent(PosPageComponent);
    view = fixture.componentInstance;
    root = fixture.nativeElement;
    fixture.detectChanges();
    finishBoot(cash);
    fixture.detectChanges();
  }
  function input(value: string) {
    const el = root.querySelector<HTMLInputElement>('app-pos-search-panel input')!;
    el.focus();
    el.value = value;
    el.dispatchEvent(new Event('input', {bubbles: true}));
    return el;
  }
  function warehouse(index: number) {
    const el = root.querySelector<HTMLSelectElement>('select[formControlName="warehouseId"]')!;
    el.focus();
    el.selectedIndex = index;
    el.dispatchEvent(new Event('change', {bubbles: true}));
    return el;
  }
  function start(value: string, kind: 'lookup' | 'search' = 'lookup'): TestRequest {
    input(value);
    fixture.detectChanges();
    if (kind === 'lookup') root.querySelector<HTMLButtonElement>('button.pos-button--scan')!.click();
    else root.querySelector<HTMLFormElement>('app-pos-search-panel form')!.requestSubmit();
    return get('/pos/products/' + kind);
  }
  function reportStorage(oldValue: string, newValue: string) {
    window.dispatchEvent(new StorageEvent('storage', {key: tokenKey, oldValue, newValue, storageArea: localStorage}));
  }

  it('cancels H04 lookup on warehouse change and preserves the current keyboard focus', () => {
    mount(false);
    const request = start(product.sku);
    expect(request.request.params.get('warehouseId')).toBe('11');
    const select = warehouse(2);
    fixture.detectChanges();
    expect(request.cancelled).toBe(true);
    expect(view.saleForm.controls.warehouseId.value).toBe(12);
    expect(view.saleForm.controls.code.value).toBe(product.sku);
    expect(view.cart).toEqual([]);
    expect(view.checkoutDisabled).toBe(true);
    expect(document.activeElement).toBe(select);
    expect(view.loadingLookup).toBe(false);
  });

  it('cancels on warehouse A→B→A before a change-detection pass', () => {
    mount();
    const request = start(product.sku);
    warehouse(2);
    warehouse(1);
    expect(request.cancelled).toBe(true);
    expect(view.cart).toEqual([]);
    expect(view.saleForm.controls.warehouseId.value).toBe(11);
  });

  it('cancels text request on warehouse change and never leaves a stale status', () => {
    mount();
    const request = start('Producto', 'search');
    fixture.detectChanges();
    expect(root.querySelector('app-pos-search-results [role="status"]')?.textContent).toContain('Buscando productos');
    warehouse(2);
    fixture.detectChanges();
    expect(request.cancelled).toBe(true);
    expect(view.searchResults).toEqual([]);
    expect(view.searchFailed).toBe(false);
    expect(view.hasSearched).toBe(false);
  });

  it('cancels on edits of two valid characters and accepts only the newly submitted query', () => {
    mount();
    const old = start('Producto viejo', 'search');
    const active = start('Producto nuevo', 'search');
    expect(old.cancelled).toBe(true);
    expect(active.request.params.get('q')).toBe('Producto nuevo');
    active.flush([product]);
    fixture.detectChanges();
    expect(view.searchResults.map(p => p.productId)).toEqual([441]);
    expect(state.load()?.searchResults).toEqual([]);
  });

  it('retires a pending exact lookup immediately on valid input edits without requiring another submit', () => {
    mount();
    const old = start(product.sku);
    input('Siguiente SKU');
    expect(old.cancelled).toBe(true);
    expect(view.loadingLookup).toBe(false);
    expect(view.saleForm.controls.code.value).toBe('Siguiente SKU');
  });

  it('rejects detached result events even when warehouse and query return and a new row has the same ID', () => {
    mount();
    start('Producto', 'search').flush([product]);
    fixture.detectChanges();
    const old = view.searchResults[0];
    warehouse(2);
    view.addSearchResult(old);
    expect(view.cart).toEqual([]);
    warehouse(1);
    start('Producto', 'search').flush([{...product, salePrice: 8, stockAvailable: 3}]);
    fixture.detectChanges();
    view.addSearchResult(old);
    expect(view.cart).toEqual([]);
    root.querySelector<HTMLButtonElement>('button.result-add-button')!.click();
    expect(view.cart.map(row => [row.productId, row.salePrice, row.stockAvailable, row.quantity])).toEqual([[441, 8, 3, 1]]);
    expect(state.load()?.searchResults).toEqual([]);
  });

  it('keeps same product ID across warehouses separate when a current row in B is actionable', () => {
    mount();
    start('Producto', 'search').flush([product]);
    fixture.detectChanges();
    const retired = view.searchResults[0];
    warehouse(2);
    const current = start('Producto', 'search');
    expect(current.request.params.get('warehouseId')).toBe('12');
    current.flush([{...product, salePrice: 8, stockAvailable: 3}]);
    fixture.detectChanges();
    view.addSearchResult(retired);
    expect(view.cart).toEqual([]);
    root.querySelector<HTMLButtonElement>('button.result-add-button')!.click();
    expect(view.cart.map(row => [row.productId, row.salePrice, row.stockAvailable])).toEqual([[441, 8, 3]]);
    expect(state.load()?.warehouseId).toBe(12);
  });

  it('preserves optional context and original read parameters in PosService', () => {
    const service = TestBed.inject(PosService);
    for (const kind of ['lookup', 'search'] as const) {
      if (kind === 'lookup') service.lookup('QA-441').subscribe();
      else service.search('QA-441', 11).subscribe();
      const request = get('/pos/products/' + kind);
      expect(request.request.context.has(BOUND_AUTH_CREDENTIALS)).toBe(false);
      expect(request.request.params.get(kind === 'lookup' ? 'code' : 'q')).toBe('QA-441');
      expect(request.request.params.get('warehouseId')).toBe(kind === 'lookup' ? null : '11');
      request.flush(kind === 'lookup' ? product : [product]);
    }
  });

  it('binds the product GET to the credential at the actual JWT interceptor', () => {
    mount();
    const request = start('0123441');
    expect(request.request.params.get('code')).toBe('0123441');
    expect(request.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe(TestBed.inject(AuthService).getSessionId());
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(a);
    request.flush(product);
    expect(view.cart[0].quantity).toBe(1);
  });

  it('does not substitute credential B when a request is suspended before JWT', () => {
    mount();
    const gate = beforeJwt = new Subject<void>();
    input(product.sku);
    root.querySelector<HTMLButtonElement>('button.pos-button--scan')!.click();
    http.expectNone(r => r.url.endsWith('/pos/products/lookup'));
    localStorage.setItem(tokenKey, b);
    gate.next();
    http.expectNone(r => r.url.endsWith('/pos/products/lookup'));
    expect(view.cart).toEqual([]);
    expect(view.searchErrorMessage).toContain('La sesión cambió');
  });

  it('uses the observed storage transition even after the stored credential has returned to A', () => {
    mount();
    const old = start(product.sku);
    localStorage.setItem(tokenKey, b);
    localStorage.setItem(tokenKey, a);
    reportStorage(a, b);
    reportStorage(b, a);
    expect(old.cancelled).toBe(true);
    input(product.sku);
    view.lookupByCode();
    http.expectNone(r => r.url.endsWith('/pos/products/lookup'));
    expect(view.cart).toEqual([]);
  });

  it('ignores a stale 401 delivered after credential changes but before change detection', () => {
    mount();
    const old = start(product.sku);
    localStorage.setItem(tokenKey, b);
    old.flush({message: 'ERROR H04 RETIRADO'}, {status: 401, statusText: 'Unauthorized'});
    fixture.detectChanges();
    expect(view.searchErrorMessage).toContain('La sesión cambió');
    expect(root.textContent).not.toContain('ERROR H04 RETIRADO');
    expect(localStorage.getItem(tokenKey)).toBe(b);
    expect(view.cart).toEqual([]);
  });

  it('discards a late lookup even without a cancellation event if the cash context changed', () => {
    mount();
    const old = start(product.sku);
    view.currentCashSession = {...view.currentCashSession!, id: 16};
    old.flush(product);
    fixture.detectChanges();
    expect(view.cart).toEqual([]);
    expect(view.saleForm.controls.code.value).toBe(product.sku);
    expect(view.loadingLookup).toBe(false);
  });

  it('shows a current recoverable error and accepts a valid repeated scan', () => {
    mount();
    start('SKU no disponible').flush({message: 'Consulta QA no disponible'}, {status: 400, statusText: 'Bad Request'});
    expect(view.searchErrorMessage).toContain('Consulta QA no disponible');
    const first = start(product.sku);
    first.flush(product);
    fixture.detectChanges();
    expect(view.saleForm.controls.code.value).toBe('');
    start('0123441').flush(product);
    expect(view.cart.map(row => row.quantity)).toEqual([2]);
    expect(state.load()?.cart[0].quantity).toBe(2);
    expect(document.activeElement).toBe(root.querySelector('app-pos-search-panel input'));
  });

  it('keeps an unrelated focused element when a current exact lookup completes', () => {
    mount();
    const request = start(product.sku);
    const select = root.querySelector<HTMLSelectElement>('select[formControlName="warehouseId"]')!;
    select.focus();
    request.flush(product);
    expect(document.activeElement).toBe(select);
  });

  it('handles zero stock in both paths with no draft mutation', () => {
    mount();
    start(product.sku).flush({...product, stockAvailable: 0});
    fixture.detectChanges();
    expect(view.stockMessage).toContain('no tiene stock disponible');
    start('Producto', 'search').flush([{...product, stockAvailable: 0}]);
    fixture.detectChanges();
    expect(root.querySelector<HTMLButtonElement>('button.result-add-button')!.disabled).toBe(true);
    expect(view.cart).toEqual([]);
    expect(state.load()?.cart).toEqual([]);
  });

  it('preserves cart and revalidation, reads snapshot for the selected warehouse, and never prepares a write', () => {
    mount();
    start(product.sku).flush(product);
    warehouse(2);
    expect(view.cart[0].requiresRevalidation).toBe(true);
    expect(state.load()?.warehouseId).toBe(12);
    expect(state.load()?.cart[0].requiresRevalidation).toBe(true);
    view.openCheckoutModal();
    expect(view.isCheckoutModalOpen).toBe(false);
    get('/auth/me').flush({id: 'actor-a', roles: ['CAJERO']});
    const snapshot = get('/pos/products/snapshot');
    expect(snapshot.request.params.get('warehouseId')).toBe('12');
    snapshot.flush([{...product, stockAvailable: 0}]);
    expect(view.isCheckoutModalOpen).toBe(false);
    expect(view.cartCheckPhase).toBe('blocked');
  });

  it('does not let late searches change an active sale or receipt recovery', () => {
    mount();
    const read = start(product.sku);
    view.pendingSaleRequest = pending;
    view.errorMessage = 'Aviso de recuperación vigente';
    read.flush(product);
    fixture.detectChanges();
    expect(view.pendingSaleRequest).toBe(pending);
    expect(view.cart).toEqual([]);
    expect(view.errorMessage).toBe('Aviso de recuperación vigente');
    view.lookupByCode();
    http.expectNone(r => r.url.endsWith('/pos/products/lookup'));
  });

  it('preserves native Enter, Escape, keyboard activation and accessible search status', async () => {
    mount();
    const field = input('Producto');
    await userEvent.keyboard('{Enter}');
    const text = get('/pos/products/search');
    fixture.detectChanges();
    expect(root.querySelector('app-pos-search-results [role="status"]')?.textContent).toContain('Buscando productos');
    text.flush([product]);
    fixture.detectChanges();
    await userEvent.keyboard('{Escape}');
    fixture.detectChanges();
    expect(view.searchResults).toEqual([]);
    expect(document.activeElement).toBe(field);
    input(product.sku);
    const exact = root.querySelector<HTMLButtonElement>('button.pos-button--scan')!;
    exact.focus();
    await userEvent.keyboard('{Enter}');
    get('/pos/products/lookup').flush(product);
    fixture.detectChanges();
    expect(view.cart.map(r => r.quantity)).toEqual([1]);
    expect(document.activeElement).toBe(field);
  });

  it('requires a selected warehouse before searching or looking up a code', () => {
    mount();
    input(product.sku);
    warehouse(0);
    view.searchUnifiedText();
    http.expectNone(r => r.url.endsWith('/pos/products/search'));
    expect(view.searchErrorMessage).toBe('Selecciona un almacén antes de buscar.');
    view.lookupByCode();
    http.expectNone(r => r.url.endsWith('/pos/products/lookup'));
    expect(view.searchErrorMessage).toBe('Selecciona un almacén antes de buscar por código.');
    expect(view.cart).toEqual([]);
  });

  it('does not apply a pending lookup to a cart already under payment review', () => {
    mount();
    start(product.sku).flush(product);
    const review = start('QA-SECOND');
    view.openCheckoutModal();
    expect(view.isCheckoutModalOpen).toBe(true);
    review.flush({...product, productId: 442});
    fixture.detectChanges();
    expect(view.cart.map(row => [row.productId, row.quantity])).toEqual([[441, 1]]);
    expect(state.load()?.cart.map(row => row.productId)).toEqual([441]);
    expect(view.isCheckoutModalOpen).toBe(true);
    expect(view.saleForm.controls.code.value).toBe('QA-SECOND');
  });

  it('retains receipt recovery and its notice when a pending text read responds', () => {
    mount();
    const read = start('Producto', 'search');
    const receipt = {version: 1, operationId: 's12-synthetic-recovery', userId: 'actor-a',
      receiptType: 'TICKET', payload: null, customerAddress: '', saleId: 123,
      documentId: null, creationState: 'NOT_STARTED'} as const;
    view.receiptRecovery = receipt;
    view.warningMessage = 'Comprobante pendiente';
    read.flush([product]);
    fixture.detectChanges();
    expect(view.receiptRecovery).toBe(receipt);
    expect(view.warningMessage).toBe('Comprobante pendiente');
    expect(view.searchResults).toEqual([]);
    expect(view.cart).toEqual([]);
  });

  it('destroys the actual component via Router and reopens with a fresh result owner', async () => {
    const harness = await RouterTestingHarness.create();
    view = await harness.navigateByUrl('/pos', PosPageComponent);
    finishBoot();
    view.saleForm.controls.code.setValue(product.sku);
    view.lookupByCode();
    const old = get('/pos/products/lookup');
    await harness.navigateByUrl('/away', Away);
    expect(old.cancelled).toBe(true);
    const reopened = await harness.navigateByUrl('/pos', PosPageComponent);
    finishBoot();
    expect(reopened).not.toBe(view);
    expect(reopened.searchResults).toEqual([]);
    expect(reopened.cart).toEqual([]);
  });

  it('does not hydrate legacy search rows or discard a legitimate saved cart and query', () => {
    mount();
    start(product.sku).flush(product);
    const draft = state.load()!;
    fixture.destroy();
    state.save({...draft, code: 'Producto', query: 'Producto', searchResults: [product]});
    fixture = TestBed.createComponent(PosPageComponent);
    view = fixture.componentInstance;
    fixture.detectChanges();
    finishBoot();
    fixture.detectChanges();
    expect(view.saleForm.controls.code.value).toBe('Producto');
    expect(view.searchResults).toEqual([]);
    expect(view.cart[0].quantity).toBe(1);
    expect(view.cart[0].requiresRevalidation).toBe(true);
    expect(state.load()?.searchResults).toEqual([]);
    get('/auth/me').flush({id: 'actor-a', roles: ['CAJERO']});
    get('/pos/products/snapshot').flush([product]);
  });
});