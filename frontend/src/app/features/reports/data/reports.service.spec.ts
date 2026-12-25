import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { provideHttpClientTesting, HttpTestingController } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../../core/auth/auth.service';
import { createAuthDouble } from '../../../core/auth/testing/auth-double';
import { BOUND_AUTH_CREDENTIALS, createBoundAuthContext } from '../../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../../core/interceptors/jwt.interceptor';
import { ReportsService } from './reports.service';

describe('Commercial report bound reads', () => {
  beforeEach(() => TestBed.configureTestingModule({
    providers: [
      provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])),
      provideHttpClientTesting(),
      { provide: AuthService, useValue: createAuthDouble({ getSessionId: () => 'synthetic-report-context', requestCredential: () => ({ owner: 'synthetic-report-context', binding: 'synthetic-report-context', csrf: 'synthetic-csrf-token-0001' }) }) },
    ],
  }));

  afterEach(() => {
    try {
      TestBed.inject(HttpTestingController).verify();
    } finally {
      try {
        TestBed.resetTestingModule();
      } finally {
        vi.restoreAllMocks();
      }
    }
  });

  for (const kind of ['sales', 'top-products']) it('preserves ' + kind + ' endpoint, date parameters and credential', () => {
    const context = createBoundAuthContext('synthetic-report-context'), service = TestBed.inject(ReportsService);
    if (kind === 'sales') service.sales({ from: '2032-12-31', to: '2032-12-31' }, context).subscribe();
    else service.topProducts({ limit: 5 }, context).subscribe();

    const req = TestBed.inject(HttpTestingController).expectOne(r => r.url.endsWith('/reports/' + kind));
    expect(req.request.method).toBe('GET');
    expect(req.request.context).toBe(context);
    expect(req.request.headers.get('X-Inktoy-Session')).toBe('synthetic-report-context');
    expect(req.request.params.get('from')).toBe(kind === 'sales' ? '2032-12-31' : null);
    req.flush(kind === 'sales' ? {} : []);
  });
});

describe('Stock bajo transport compatibility', () => {
  it.each([true, false])('keeps the GET, threshold and DTO with bound context = %s', (bound) => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: createAuthDouble({ getSessionId: () => 'synthetic-service-owner', requestCredential: () => ({ owner: 'synthetic-service-owner', binding: 'synthetic-service-owner', csrf: 'synthetic-csrf-token-0001' }) }) },
      ],
    });
    const service = TestBed.inject(ReportsService);
    const http = TestBed.inject(HttpTestingController);
    const context = bound ? createBoundAuthContext('synthetic-service-owner') : undefined;
    const row = { productId: 5, warehouseId: 2, productName: 'Synthetic', sku: null, barcode: null,
      warehouseName: 'Synthetic', currentStock: '1.00', threshold: '2.75' };
    try {
      let received: unknown;
      service.lowStock(2.75, context).subscribe(value => received = value);
      const req = http.expectOne('/api/v1/reports/low-stock?threshold=2.75');
      expect(req.request.method).toBe('GET');
      expect(req.request.body).toBeNull();
      expect(req.request.params.keys()).toEqual(['threshold']);
      expect(req.request.headers.get('X-Inktoy-Session')).toBe('synthetic-service-owner');
      if (context) expect(req.request.context).toBe(context);
      req.flush([row]);
      expect(received).toEqual([row]);
      http.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });
});

describe('Cash report transport compatibility', () => {
  it.each([false, true])('preserves the GET, DTO and optional bound context = %s', bound => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: createAuthDouble({ getSessionId: () => 'synthetic-cash-report-owner', requestCredential: () => ({ owner: 'synthetic-cash-report-owner', binding: 'synthetic-cash-report-owner', csrf: 'synthetic-csrf-token-0001' }) }) },
      ],
    });
    const service = TestBed.inject(ReportsService);
    const http = TestBed.inject(HttpTestingController);
    const context = bound ? createBoundAuthContext('synthetic-cash-report-owner') : undefined;
    const dto = { status: 'CLOSED', openingAmount: 7.40, countedAmount: 8.45, expectedCashAmount: 8.00,
      totalSales: 0.60, differenceAmount: 0.45, salesByPaymentMethod: [{ paymentMethod: 'CASH', amount: 0.60 }],
      openedAt: '2032-12-31T23:00:00Z', closedAt: '2033-01-01T03:00:00Z' };
    try {
      let result: unknown;
      service.cashRegister(71, context).subscribe(response => result = response);
      const req = http.expectOne({ method: 'GET', url: '/api/v1/reports/cash-registers/71' });
      expect(req.request.body).toBeNull();
      expect(req.request.params.keys()).toEqual([]);
      expect(req.request.headers.get('X-Inktoy-Session') === 'synthetic-cash-report-owner').toBe(true);
      expect(req.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId ?? null)
        .toBe(bound ? 'synthetic-cash-report-owner' : null);
      req.flush(dto);
      expect(result).toEqual(dto);
      http.verify();
    } finally {
      TestBed.resetTestingModule();
    }
  });
});
