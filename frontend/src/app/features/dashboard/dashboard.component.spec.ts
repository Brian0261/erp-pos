import { afterEach, beforeEach, describe, expect, it, vi, type Mocked, type MockInstance } from 'vitest';
import type { Observable } from 'rxjs';
import type { AuthService } from '../../core/auth/auth.service';
import type { SaleResponse, TodaySalesResponse } from '../sales/data/sales.models';
import type { SalesService } from '../sales/data/sales.service';
import { of, Subject, throwError } from 'rxjs';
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
      { getToken: () => token } as AuthService,
      sales as unknown as SalesService,
      {} as Args[2], {} as Args[3], {} as Args[4], {} as Args[5], {} as Args[6], {} as Args[7],
    );
    page['salesCredential'] = token;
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
    page.checkSalesSession();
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
