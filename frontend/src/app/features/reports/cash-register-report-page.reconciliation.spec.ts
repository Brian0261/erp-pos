import { provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { CashRegisterReportPageComponent } from './cash-register-report-page.component';

describe('COMM-RECOVERY-2 cash report separates received payments from net cash and informative from final figures', () => {
  const key = 'erp_pos_session:localhost';
  let http: HttpTestingController;
  let saved: string | null;
  const base = { openingAmount: 100, totalSales: 40, salesByPaymentMethod: [{ paymentMethod: 'CASH', amount: 50 }, { paymentMethod: 'YAPE', amount: 20 }],
    openedAt: '2026-01-01T00:00:00Z' };

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, 'synthetic-recon');
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(async () => {
    await navigator.locks.request(key, () => {});
    try { http.verify(); } finally {
      TestBed.resetTestingModule();
      if (saved === null) localStorage.removeItem(key); else localStorage.setItem(key, saved);
    }
  });

  const consult = (body: Record<string, unknown>) => {
    const fixture = TestBed.createComponent(CashRegisterReportPageComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url.endsWith('/auth/me')).flush({ id: 'u', username: 'qa', email: 'qa@example.invalid', roles: ['ADMIN'] });
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector<HTMLInputElement>('input[formControlName=cashRegisterId]')!;
    input.value = '71'; input.dispatchEvent(new Event('input', { bubbles: true }));
    root.querySelector<HTMLButtonElement>('button[type=submit]')!.click();
    http.expectOne(r => r.method === 'GET' && r.url.endsWith('/reports/cash-registers/71')).flush(body);
    fixture.detectChanges();
    return (root.textContent ?? '').replace(/\s+/g, ' ');
  };

  it('labels payments as amounts received and explains how net cash is obtained', () => {
    const text = consult({ ...base, status: 'CLOSED', closedAt: '2026-01-01T10:00:00Z', expectedCashAmount: 100, countedAmount: 98, differenceAmount: -2 });
    expect(text).toContain('Pagos recibidos por método de pago');
    expect(text).toContain('Importe recibido');
    expect(text).toContain('el efectivo incluye el vuelto entregado');
    expect(text).toContain('apertura + efectivo recibido − vuelto');
    expect(text).not.toContain('Ventas por metodo de pago');
  });

  it('shows the closed figures as final numbers', () => {
    const text = consult({ ...base, status: 'CLOSED', closedAt: '2026-01-01T10:00:00Z', expectedCashAmount: 100, countedAmount: 98, differenceAmount: -2 });
    expect(text).toContain('98.00');
    expect(text).toContain('-2.00');
    expect(text).not.toContain('Pendiente al cierre');
    expect(text).not.toContain('Caja abierta: los importes son informativos');
  });

  it('never presents the placeholders of an open cash as a counted, expected or difference result', () => {
    const text = consult({ ...base, status: 'OPEN', closedAt: null, expectedCashAmount: 0, countedAmount: 0, differenceAmount: 0 });
    expect(text).toContain('Caja abierta: los importes son informativos');
    expect(text.match(/Pendiente al cierre/g)).toHaveLength(3);
    expect(text).not.toMatch(/(?<![\d.])0\.00/);
  });
});
