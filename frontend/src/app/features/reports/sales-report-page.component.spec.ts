import { afterEach, beforeEach, describe, expect, it, vi, type Mocked } from 'vitest';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { EMPTY, of, Subject, throwError } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { createAuthDouble } from '../../core/auth/testing/auth-double';
import { ReportsService } from './data/reports.service';
import type { SalesReportResponse } from './data/reports.models';
import { SalesReportPageComponent } from './sales-report-page.component';

describe('Sales report commercial dates and session', () => {
  const report = {
    totalSalesAmount: 10, totalSalesCount: 1, averageTicket: 10, voidedSalesCount: 0,
    salesByPaymentMethod: [], salesByDay: [{ day: '2032-12-31', totalAmount: 10, salesCount: 1 }],
  };
  let token: string, reports: Mocked<Pick<ReportsService, 'sales'>>;

  beforeEach(async () => {
    token = 'synthetic-report';
    reports = { sales: vi.fn<ReportsService['sales']>() };
    reports.sales.mockReturnValue(of(report));
    await TestBed.configureTestingModule({
      providers: [
        provideZonelessChangeDetection(),
        { provide: AuthService, useValue: createAuthDouble({ credentialChanges$: EMPTY, getSessionId: () => token, me: () => of({ id: 'synthetic-admin', username: 'synthetic', email: 'admin@example.invalid', roles: ['ADMIN'] }) }) },
        { provide: ReportsService, useValue: reports },
      ],
    }).compileComponents();
  });

  afterEach(() => {
    try {
      TestBed.resetTestingModule();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it('renders a date-only day without a timezone shift and rejects impossible/inverted ranges', () => {
    const f = TestBed.createComponent(SalesReportPageComponent);
    f.detectChanges();
    const p = f.componentInstance;
    expect(f.nativeElement.textContent).toContain('31/12/2032');

    reports.sales.mockClear();
    p.filtersForm.setValue({ from: '2032-02-30', to: '' });
    p.applyFilters();
    expect(reports.sales).not.toHaveBeenCalled();
    expect(p.report).toBeNull();

    p.filtersForm.setValue({ from: '2033-01-01', to: '2032-12-31' });
    p.applyFilters();
    expect(reports.sales).not.toHaveBeenCalled();
  });

  it('cancels late reads on reload, error and session change', () => {
    const f = TestBed.createComponent(SalesReportPageComponent);
    f.detectChanges();
    const p = f.componentInstance;

    const late = new Subject<SalesReportResponse>();
    reports.sales.mockReturnValue(late);
    p.applyFilters();
    expect(p.loading).toBe(true);
    expect(p.report).toBeNull();

    reports.sales.mockReturnValue(throwError(() => ({ status: 403 })));
    p.applyFilters();
    late.next(report);
    expect(p.report).toBeNull();
    expect(p.errorMessage).toBeTruthy();

    reports.sales.mockReturnValue(late);
    p.applyFilters();
    token = 'other';
    p.checkSession();
    late.next(report);
    expect(p.report).toBeNull();
    expect(p.canView).toBe(false);
  });
});
