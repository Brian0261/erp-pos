import { HttpInterceptorFn, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { Type, provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { routes } from '../../app.routes';
import { BOUND_AUTH_CREDENTIALS, createBoundAuthContext } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { ProductService } from '../catalog/data/product.service';
import { InventoryService } from '../inventory/data/inventory.service';
import { QuoteService } from '../quotes/data/quote.service';
import { CashRegisterService } from '../sales/data/cash-register.service';
import { afterEach, beforeEach, describe, expect, it, vi, type Mocked, type MockInstance } from 'vitest';
import type { Observable } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import type { SaleResponse, TodaySalesResponse } from '../sales/data/sales.models';
import type { SalesService } from '../sales/data/sales.service';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { DashboardComponent } from './dashboard.component';

describe('Dashboard server-authoritative day', () => {
  let page: DashboardComponent;
  let token: string;
  let visible: DocumentVisibilityState;
  let sales: Mocked<Pick<SalesService, 'list' | 'today'>>;
  let elapsed: MockInstance<Performance['now']>;

  const sale = { id: 81, saleNumber: 'S-SYN', soldAt: '2032-12-31T23:00:00Z', status: 'COMPLETED', totalAmount: 10 } as const;
  const body = (
    day = '2032-12-31',
    reference = '2032-12-31T12:00:00Z',
    next = '2033-01-01T05:00:00Z',
  ): TodaySalesResponse => ({
    businessDate: day,
    referenceInstant: reference,
    nextDayStartsAt: next,
    timeZone: 'America/Lima',
    sales: [
      { ...sale, soldAt: day + 'T12:00:00Z' },
      { ...sale, soldAt: day + 'T12:00:00Z', id: 82, status: 'VOIDED', totalAmount: 90 },
    ] as SaleResponse[],
  });
  const kpi = () => page.kpis.find(k => k.id === 'salesToday')!;

  function queueToday(first: Observable<TodaySalesResponse>, second: Observable<TodaySalesResponse>) {
    // Jasmine's returnValues replaces the default and returns undefined after the queue.
    sales.today.mockReturnValue(undefined!).mockReturnValueOnce(first).mockReturnValueOnce(second);
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(new Date('1999-01-01T00:00:00Z'));
    visible = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible);
    elapsed = vi.spyOn(performance, 'now').mockReturnValue(0);
    token = 'synthetic-dashboard';
    sales = {
      list: vi.fn<SalesService['list']>().mockReturnValue(of([
        { ...sale, id: 80, soldAt: '2000-01-01T00:00:00Z', saleNumber: 'S-HISTORY' } as SaleResponse,
      ])),
      today: vi.fn<SalesService['today']>().mockReturnValue(of(body())),
    };
    type Args = ConstructorParameters<typeof DashboardComponent>;
    page = new DashboardComponent(
      { credentialChanges$: EMPTY, getSessionId: () => token, requestCredential: () => ({ owner: token, binding: token, csrf: 'synthetic-csrf-token-0001' }) } as unknown as AuthService,
      sales as unknown as SalesService,
      {} as Args[2], {} as Args[3], {} as Args[4], {} as Args[5], {} as Args[6], {} as Args[7],
      {
        markForCheck: vi.fn(),
        detach: vi.fn(),
        detectChanges: vi.fn(),
        checkNoChanges: vi.fn(),
        reattach: vi.fn(),
      },
    );
    page['viewCredential'] = token;
    kpi().visible = true;
  });

  afterEach(() => {
    try {
      page?.ngOnDestroy();
    } finally {
      try {
        vi.restoreAllMocks();
      } finally {
        vi.useRealTimers();
      }
    }
  });

  it('ignores client clock changes and preserves unbounded recent activity', () => {
    page['loadSalesKpi']();
    expect(sales.list.mock.calls).toStrictEqual([[undefined, expect.anything()]]);
    expect(sales.today).toHaveBeenCalledTimes(1);
    expect(kpi().subtitle).toContain('31/12/2032');
    expect(kpi().value).toContain('10.00');
    vi.setSystemTime(new Date('2045-01-01T00:00:00Z'));
    page.refreshTodaySales();
    expect(kpi().subtitle).toContain('31/12/2032');
    expect(page.recentActivity[0].title).toContain('S-HISTORY');
    expect(sales.list).toHaveBeenCalledTimes(1);
  });

  it('refreshes at the server boundary and withdraws the previous value while loading', () => {
    const next = new Subject<TodaySalesResponse>();
    queueToday(of(body('2032-12-31', '2033-01-01T04:59:58Z')), next);
    page.refreshTodaySales();
    vi.advanceTimersByTime(2000);
    expect(sales.today).toHaveBeenCalledTimes(2);
    expect(kpi().loading).toBe(true);
    expect(kpi().value).toBe('--');
    next.next(body('2033-01-01', '2033-01-01T12:00:00Z', '2033-01-02T05:00:00Z'));
    expect(kpi().subtitle).toContain('01/01/2033');
    expect(page.todayStatus).toBe('ready');
  });

  it('revalidates a suspended tab, deduplicates focus events and rejects old responses', () => {
    const old = new Subject<TodaySalesResponse>();
    const latest = new Subject<TodaySalesResponse>();
    queueToday(old, latest);
    page['loadSalesKpi']();
    visible = 'hidden';
    page.revalidateTodayOnResume();
    expect(kpi().value).toBe('--');
    visible = 'visible';
    page.revalidateTodayOnResume();
    page.revalidateTodayOnResume();
    expect(sales.today).toHaveBeenCalledTimes(2);
    latest.next(body('2033-01-01', '2033-01-01T12:00:00Z', '2033-01-02T05:00:00Z'));
    old.next(body());
    expect(kpi().subtitle).toContain('01/01/2033');
    expect(page.recentActivity[0].title).toContain('S-HISTORY');
  });

  it('distinguishes network failure from a verified empty day and supports retry', () => {
    sales.today.mockReturnValue(throwError(() => ({ status: 503 })));
    page['loadSalesKpi']();
    expect(page.todayStatus).toBe('error');
    expect(kpi().empty).toBe(false);
    expect(kpi().value).toBe('--');
    sales.today.mockReturnValue(of({ ...body(), sales: [] }));
    page.refreshTodaySales();
    expect(page.todayStatus).toBe('ready');
    expect(kpi().empty).toBe(true);
    expect(kpi().value).toContain('0.00');
    expect(page.recentActivity[0].title).toContain('S-HISTORY');
    expect(sales.list).toHaveBeenCalledTimes(1);
  });

  for (const status of [401, 403]) it('withdraws protected data on HTTP ' + status + ' without automatic retry', () => {
    sales.today.mockReturnValue(throwError(() => ({ status })));
    page.refreshTodaySales();
    expect(page.todayStatus).toBe('blocked');
    expect(kpi().value).toBe('--');
    page.retryTodayWhenOnline();
    page.revalidateTodayOnResume();
    visible = 'hidden';
    page.revalidateTodayOnResume();
    visible = 'visible';
    page.revalidateTodayOnResume();
    expect(sales.today).toHaveBeenCalledTimes(1);
  });

  it('clears data and discards a response after credential change', () => {
    const pending = new Subject<TodaySalesResponse>();
    sales.today.mockReturnValue(pending);
    page['loadSalesKpi']();
    token = 'other';
    page.checkViewSession();
    pending.next(body());
    vi.advanceTimersByTime(86400000);
    expect(page.recentActivity).toStrictEqual([]);
    expect(kpi().value).toBe('No disponible');
    expect(sales.today).toHaveBeenCalledTimes(1);
  });

  it('cleans timers and reads on destruction', () => {
    page.refreshTodaySales();
    page.ngOnDestroy();
    vi.advanceTimersByTime(86400000);
    expect(sales.today).toHaveBeenCalledTimes(1);
  });

  it('retries once when latency crosses midnight, without accepting the expired day', async () => {
    const pending = new Subject<TodaySalesResponse>();
    queueToday(pending, of(body('2033-01-01', '2033-01-01T12:00:00Z', '2033-01-02T05:00:00Z')));
    page.refreshTodaySales();
    elapsed.mockReturnValue(3000);
    pending.next(body('2032-12-31', '2033-01-01T04:59:58Z'));
    expect(kpi().value).toBe('--');
    await Promise.resolve();
    expect(sales.today).toHaveBeenCalledTimes(2);
    expect(kpi().subtitle).toContain('01/01/2033');
  });

  it('does not spin when consecutive references expire in transit', async () => {
    const pending = new Subject<TodaySalesResponse>();
    const second = new Subject<TodaySalesResponse>();
    queueToday(pending, second);
    page.refreshTodaySales();
    elapsed.mockReturnValue(3000);
    pending.next(body('2032-12-31', '2033-01-01T04:59:58Z'));
    await Promise.resolve();
    elapsed.mockReturnValue(6000);
    second.next(body('2032-12-31', '2033-01-01T04:59:58Z'));
    await Promise.resolve();
    expect(sales.today).toHaveBeenCalledTimes(2);
    expect(page.todayStatus).toBe('error');
    expect(kpi().value).toBe('--');
  });

  it('rejects inconsistent metadata rather than presenting a false zero', () => {
    sales.today.mockReturnValue(of({ ...body(), timeZone: 'UTC', sales: [] }));
    page.refreshTodaySales();
    expect(page.todayStatus).toBe('error');
    expect(kpi().empty).toBe(false);
    expect(kpi().value).toBe('--');
  });

  it('exposes a retry after a stalled request without inventing a zero', () => {
    sales.today.mockReturnValue(new Subject<TodaySalesResponse>());
    page.refreshTodaySales();
    vi.advanceTimersByTime(15000);
    expect(page.todayStatus).toBe('error');
    expect(kpi().loading).toBe(false);
    expect(kpi().empty).toBe(false);
    expect(kpi().value).toBe('--');
  });
});

describe('Dashboard view ownership and read contracts', () => {
  const key = 'erp_pos_session:localhost';
  const a = 'synthetic-s10-a', b = 'synthetic-s10-b';
  const me = '/auth/me';
  const profile = (username: string, role: string) => ({ id: username, username, email: 'qa@example.invalid', roles: [role] });
  const stamp = new Date().toISOString();
  const cash = { id: 971, status: 'OPEN', openingAmount: 731, expectedCashAmount: 987, closedAt: null };
  const stock = [{ productId: 81, sku: 'SKU-QA-STOCK', productName: 'QA Stock A', warehouseId: 7,
    warehouseName: 'QA Almacén', currentStock: 2, threshold: 10 }];
  const quotes = [{ id: 82, quoteNumber: 'QA-QUOTE-A', customerName: 'QA Cliente A', status: 'DRAFT', issueDate: stamp }];
  const billing = [{ id: 83, fullNumber: 'QA-DOC-A', status: 'ACCEPTED', createdAt: stamp, totalAmount: 123.75 }];
  const page = (totalElements: number) => ({ content: [], number: 0, size: 1, totalPages: 1, totalElements });
  const top = [{ productId: 84, productName: 'QA Ranking A', sku: 'SKU-QA-TOP', quantitySold: 2, totalAmount: 10 }];
  const auxiliary = {
    cash: '/cash-registers/current', stock: '/reports/low-stock', quotes: '/quotes',
    billing: '/billing/documents', inventory: '/inventory/stocks', catalog: '/products',
  };
  type Aux = keyof typeof auxiliary;

  let http: HttpTestingController;
  let saved: string | null;
  let writes: number;
  let beforeTransport: ((url: string) => void) | undefined;

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, a);
    writes = 0;
    beforeTransport = undefined;
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const guard: HttpInterceptorFn = (request, next) => {
      if (request.method !== 'GET') {
        writes++;
        return throwError(() => new Error('S10 QA only allows synthetic GET'));
      }
      beforeTransport?.(request.url);
      return next(request);
    };
    TestBed.configureTestingModule({ providers: [
      provideZonelessChangeDetection(), provideRouter(routes),
      provideHttpClient(withInterceptors([guard, jwtInterceptor])), provideHttpClientTesting(),
    ] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    try {
      expect(writes).toBe(0);
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });

  const get = (suffix: string) => http.expectOne(r => r.method === 'GET' && r.url.endsWith(suffix));
  const fail = (request: TestRequest, status: number) => request.flush(null, { status, statusText: 'Respuesta sintética' });
  const owns = (request: TestRequest, actor: string) =>
    request.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId === TestBed.inject(AuthService).getSessionId() &&
    request.request.headers.get('X-Inktoy-Session') === actor;

  function shift(next: string | null) {
    const previous = localStorage.getItem(key);
    if (next === null) localStorage.removeItem(key);
    else localStorage.setItem(key, next);
    window.dispatchEvent(new StorageEvent('storage', { key, oldValue: previous, newValue: next, storageArea: localStorage }));
  }

  function fixtureOf<T>(kind: Type<T>) {
    const fixture = TestBed.createComponent(kind);
    fixture.detectChanges();
    return { fixture, view: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
  }

  async function openDashboard() {
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl('/dashboard');
    harness.detectChanges();
    const profiles = http.match(r => r.url.endsWith(me));
    expect(profiles).toHaveLength(1);
    expect(owns(profiles[0], a)).toBe(true);
    profiles[0].flush(profile(a, 'ADMIN'));
    harness.detectChanges();
    const feature = get(me);
    expect(owns(feature, a)).toBe(true);
    feature.flush(profile(a, 'ADMIN'));
    harness.detectChanges();
    const view = harness.routeDebugElement!.query(By.directive(DashboardComponent)).componentInstance as DashboardComponent;
    return { harness, view, root: harness.routeNativeElement! };
  }

  function captureAuxiliary(keys: Aux[] = Object.keys(auxiliary) as Aux[]) {
    return Object.fromEntries(keys.map(k => [k, get(auxiliary[k])])) as Record<Aux, TestRequest>;
  }

  function settleSales() {
    get('/sales').flush([]);
    // Server-authoritative fixture uses Lima's midnight. No test relies on a wall-clock wait.
    get('/sales/today').flush({
      businessDate: '2032-12-31', referenceInstant: '2033-01-01T04:00:00Z',
      nextDayStartsAt: '2033-01-01T05:00:00Z', timeZone: 'America/Lima',
      sales: [{ id: 100, status: 'COMPLETED', totalAmount: 14.50 }, { id: 101, status: 'VOIDED', totalAmount: 90 }],
    });
  }

  it('clears the six visible contexts, profile and links and does not revive the view after observable A-B-A', async () => {
    const { harness, view, root } = await openDashboard();
    const old = captureAuxiliary();
    expect(Object.values(old).every(r => owns(r, a) && r.request.body === null)).toBe(true);
    expect(old.stock.request.params.get('threshold')).toBe('10');
    expect(old.quotes.request.params.keys()).toEqual([]);
    expect(old.billing.request.params.keys().sort()).toEqual(['from','to']);
    expect(old.inventory.request.params.get('size')).toBe('1');
    expect(old.catalog.request.params.get('sort')).toBe('updatedAt,desc');
    old.cash.flush(cash);
    old.quotes.flush(quotes);
    old.billing.flush(billing);
    const rank = get('/reports/top-products');
    rank.flush(top);
    settleSales();
    harness.detectChanges();
    expect(root.querySelector('.hero-user-name')?.textContent?.trim()).toBe(a);
    expect(root.textContent).toContain('Caja #971');
    expect(root.textContent).toContain('QA Cliente A');
    expect(root.textContent).toContain('QA-DOC-A');
    expect(root.textContent).toContain('QA Ranking A');
    expect(root.querySelector('.kpi-grid')?.textContent).toContain('14.50');
    shift(b);
    const replacement = get(me);
    expect(owns(replacement, b)).toBe(true);
    expect(old.stock.cancelled && old.inventory.cancelled && old.catalog.cancelled).toBe(true);
    replacement.flush(profile(b, 'ALMACENERO'));
    harness.detectChanges();
    expect(root.querySelector('.topbar-user-name')?.textContent?.trim()).toBe(b);
    get(me).flush(profile(b, 'ALMACENERO'));
    const fresh = captureAuxiliary(['stock', 'inventory', 'catalog']);
    fresh.stock.flush([]); fresh.inventory.flush(page(0)); fresh.catalog.flush(page(0));
    harness.detectChanges();
    for (const obsolete of ['Caja #971','QA Cliente A','QA-DOC-A','QA Ranking A']) {
      expect(root.textContent).not.toContain(obsolete);
    }
    expect(view.user).toBeNull();
    expect(view.recentActivity).toEqual([]);
    expect(view.topProducts).toEqual([]);
    expect(view.lowStockAlerts).toEqual([]);
    expect(view.visibleKpis).toEqual([]);
    expect(view.kpis.every(k => !k.loading && !k.message && !k.subtitle)).toBe(true);
    shift(a);
    get(me).flush(profile(a, 'ADMIN'));
    harness.detectChanges();
    const resumed = get(me);
    expect(owns(resumed, a)).toBe(true);
    expect(root.textContent).not.toContain('QA-DOC-A');
    http.expectNone(r => Object.values(auxiliary).some(url => r.url.endsWith(url)));
    harness.fixture.destroy();
    expect(resumed.cancelled).toBe(true);
  });

  it('retires pending cash, quote and fiscal GETs on logout and keeps old responses out of the state', async () => {
    const { harness, root } = await openDashboard();
    const old = captureAuxiliary();
    const ranking = get('/reports/top-products'), sales = get('/sales'), today = get('/sales/today');
    TestBed.inject(AuthService).logout();
    harness.detectChanges();
    expect(Object.values(old).every(r => r.cancelled)).toBe(true);
    expect(ranking.cancelled && sales.cancelled && today.cancelled).toBe(true);
    expect(() => old.cash.flush(cash)).toThrow(/cancelled/i);
    expect(() => fail(old.quotes, 503)).toThrow(/cancelled/i);
    expect(root.querySelector('.dashboard-shell')).toBeNull();
    http.expectNone(r => r.url.endsWith(me));
  });

  it('also guards a late error when the new credential exists before change detection', async () => {
    const { harness, view, root } = await openDashboard();
    const old = captureAuxiliary();
    const ranking = get('/reports/top-products'), sales = get('/sales'), today = get('/sales/today');
    localStorage.setItem(key, b);
    fail(old.cash, 404);
    harness.detectChanges();
    const current = get(me);
    current.flush(profile(b, 'ALMACENERO'));
    harness.detectChanges();
    expect(TestBed.inject(AuthService).getBinding()).toBe(b);
    expect(root.textContent).not.toContain('Sin apertura');
    expect(view.visibleKpis).toEqual([]);
    expect(old.quotes.cancelled && old.billing.cancelled && ranking.cancelled && sales.cancelled && today.cancelled).toBe(true);
    const next = get(me);
    expect(owns(next, b)).toBe(true);
    harness.fixture.destroy();
    expect(next.cancelled).toBe(true);
  });

  it('cancels auxiliary reads, profile and rank on unmount', () => {
    const { fixture } = fixtureOf(DashboardComponent);
    get(me).flush(profile(a, 'ADMIN'));
    const old = captureAuxiliary();
    const pending = [get('/reports/top-products'), get('/sales'), get('/sales/today')];
    fixture.destroy();
    expect([...Object.values(old), ...pending].every(r => r.cancelled)).toBe(true);
    const pendingProfile = fixtureOf(DashboardComponent);
    const profileRead = get(me);
    pendingProfile.fixture.destroy();
    expect(profileRead.cancelled).toBe(true);
  });

  it('blocks a change between component validation and the JWT boundary', () => {
    const { fixture, view } = fixtureOf(DashboardComponent);
    beforeTransport = url => {
      if (url.endsWith('/cash-registers/current')) localStorage.setItem(key, b);
    };
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    const cancelled = http.match(r => r.url.endsWith('/sales') || r.url.endsWith('/sales/today'));
    expect(cancelled.every(r => r.cancelled && r.request.headers.get('X-Inktoy-Session') === a)).toBe(true);
    http.expectNone(r => Object.values(auxiliary).some(url => r.url.endsWith(url)));
    expect(view.visibleKpis).toEqual([]);
  });

  it.each(['OPEN','CLOSED','404','503'] as const)('keeps legitimate Caja actual %s behavior in the authorized view', state => {
    const { view, root, fixture } = fixtureOf(DashboardComponent);
    get(me).flush(profile(a, 'CAJERO'));
    const aux = captureAuxiliary(['cash', 'quotes', 'billing', 'inventory']);
    expect(owns(aux.cash, a)).toBe(true);
    expect(Object.values(aux).every(r => owns(r, a))).toBe(true);
    settleSales();
    aux.quotes.flush([]); aux.billing.flush([]); aux.inventory.flush(page(0));
    if (state === '404' || state === '503') fail(aux.cash, Number(state));
    else aux.cash.flush({ ...cash, status: state, closedAt: state === 'CLOSED' ? stamp : null });
    fixture.detectChanges();
    const kpi = view.visibleKpis.find(item => item.id === 'cashSession')!;
    expect(kpi.loading).toBe(false);
    if (state === 'OPEN') {
      expect(kpi.subtitle).toContain('Caja #971');
      expect(kpi.subtitle).toContain('731');
      expect(kpi.message).toContain('987');
    } else if (state === 'CLOSED') {
      expect(kpi.subtitle).toContain('Caja #971 cerrada');
      expect(kpi.message).toContain('Cierre');
    } else if (state === '404') {
      expect(kpi.value).toBe('Sin apertura');
      expect(kpi.subtitle).toContain('No hay caja abierta');
    } else {
      expect(kpi.subtitle).toBe('No disponible en este momento.');
    }
    expect(root.querySelector('.kpi-grid a[href="/caja"]')).toBeTruthy();
  });

  it('reads only the allowed indicators under a newly mounted ALMACENERO', () => {
    localStorage.setItem(key, b);
    const { root, fixture, view } = fixtureOf(DashboardComponent);
    const pending = get(me);
    expect(owns(pending, b)).toBe(true);
    pending.flush(profile(b, 'ALMACENERO'));
    const none = ['/cash-registers/current', '/quotes', '/billing/documents', '/sales', '/sales/today', '/reports/top-products'];
    http.expectNone(r => none.some(url => r.url.endsWith(url)));
    const readings = captureAuxiliary(['stock', 'catalog', 'inventory']);
    expect(Object.values(readings).every(r => owns(r, b))).toBe(true);
    readings.stock.flush(stock);
    readings.catalog.flush(page(1));
    readings.inventory.flush(page(1));
    fixture.detectChanges();
    expect(root.textContent).toContain('QA Stock A');
    expect(view.visibleKpis.map(k => k.id)).toEqual(['lowStock','inventoryCoverage','catalogProducts']);
    expect(root.querySelector('.quick-actions a[href="/caja"]')).toBeNull();
  });

  it.each([false, true])('preserves the four shared GET contracts with explicit context = %s', bound => {
    const auth = TestBed.inject(AuthService);
    auth.verifySession().subscribe();
    const owner = auth.getSessionId();
    get(me).flush(profile(a, 'ADMIN'));
    const context = bound ? createBoundAuthContext(owner) : undefined;
    const cases = [
      {
        run: () => TestBed.inject(CashRegisterService).current(context),
        url: '/cash-registers/current',
        expected: {},
        response: cash,
      },
      {
        run: () => TestBed.inject(QuoteService).list({ status: 'DRAFT', customerQuery: 'QA' }, context),
        url: '/quotes',
        expected: { status: 'DRAFT', customerQuery: 'QA' },
        response: quotes,
      },
      {
        run: () => TestBed.inject(InventoryService).listStocks({ page: 2, size: 3, warehouseId: 7, productId: 81 }, context),
        url: '/inventory/stocks',
        expected: { page: '2', size: '3', warehouseId: '7', productId: '81' },
        response: page(4),
      },
      {
        run: () => TestBed.inject(ProductService).list(2, 3, { q: 'QA', categoryId: 12, active: false }, context),
        url: '/products',
        expected: { page: '2', size: '3', sort: 'updatedAt,desc', q: 'QA', categoryId: '12', active: 'false' },
        response: page(4),
      },
    ];
    for (const sample of cases) {
      let value: unknown;
      (sample.run() as Observable<unknown>).subscribe(response => value = response);
      const req = get(sample.url);
      const params = req.request.params;
      expect(Object.fromEntries(params.keys().map(k => [k, params.get(k)]))).toEqual(sample.expected);
      expect(req.request.headers.get('X-Inktoy-Session') === a).toBe(true);
      expect(req.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId ?? null).toBe(bound ? owner : null);
      expect(req.request.body).toBeNull();
      req.flush(sample.response);
      expect(value).toEqual(sample.response);
    }
  });
});
