import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { AuthService } from '../../core/auth/auth.service';
import { BOUND_AUTH_CREDENTIALS } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { CashRegisterReportPageComponent } from './cash-register-report-page.component';

describe('Cash register report ownership', () => {
  const key = 'erp_pos_session:localhost';
  const a = 'synthetic-s10-a';
  const b = 'synthetic-s10-b';
  const me = '/auth/me';
  const profile = (username: string, ...roles: string[]) => ({ id: username, username, email: 'qa@example.invalid', roles });
  const report = (openingAmount: number) => ({ openingAmount, status: 'OPEN', countedAmount: 0,
    expectedCashAmount: openingAmount, differenceAmount: 0, totalSales: 0, salesByPaymentMethod: [],
    openedAt: '2026-01-01T00:00:00Z', closedAt: null });

  let http: HttpTestingController;
  let saved: string | null;
  let writes: number;
  let beforeTransport: ((url: string) => void) | undefined;

  beforeEach(() => {
    saved = localStorage.getItem(key);
    localStorage.setItem(key, a);
    writes = 0;
    beforeTransport = undefined;
    const readOnly: HttpInterceptorFn = (request, next) => {
      if (request.method !== 'GET') {
        writes++;
        return throwError(() => new Error('Cash report QA only allows synthetic GET'));
      }
      beforeTransport?.(request.url);
      return next(request);
    };
    TestBed.configureTestingModule({ providers: [
      provideZonelessChangeDetection(),
      provideHttpClient(withXhr(), withInterceptors([readOnly, jwtInterceptor])),
      provideHttpClientTesting(),
    ] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(async () => {
    await navigator.locks.request(key, () => {});
    try {
      expect(writes).toBe(0);
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      if (saved === null) localStorage.removeItem(key);
      else localStorage.setItem(key, saved);
    }
  });

  const get = (suffix: string) => http.expectOne(request => request.method === 'GET' && request.url.endsWith(suffix));
  const fail = (request: TestRequest, status: number) => request.flush(null, { status, statusText: 'Respuesta sintética' });
  const owns = (request: TestRequest, actor: string) =>
    request.request.context.get(BOUND_AUTH_CREDENTIALS)?.sessionId === TestBed.inject(AuthService).getSessionId() &&
    request.request.headers.get('X-Inktoy-Session') === actor;

  function shift(next: string) {
    const previous = localStorage.getItem(key);
    localStorage.setItem(key, next);
    window.dispatchEvent(new StorageEvent('storage', {
      key, oldValue: previous, newValue: next, storageArea: localStorage,
    }));
  }

  function fixtureOf(kind: typeof CashRegisterReportPageComponent) {
    const fixture = TestBed.createComponent(kind);
    fixture.detectChanges();
    return { fixture, view: fixture.componentInstance, root: fixture.nativeElement as HTMLElement };
  }
  function editId(root: HTMLElement, id: string) {
    const input = root.querySelector<HTMLInputElement>('input[formControlName=cashRegisterId]')!;
    input.value = id;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }
  function consult(root: HTMLElement) {
    const button = root.querySelector<HTMLButtonElement>('button[type=submit]')!;
    expect(button.disabled).toBe(false);
    button.click();
  }

  it.each(['ADMIN', 'SUPERVISOR'])('denies the report at admission for CAJERO with %s', role => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, role, 'CAJERO'));
    fixture.detectChanges();
    expect(view.canView).toBe(false);
    expect(view.permissionMessage).toContain('No tienes permisos');
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(true);
    http.expectNone(request => request.url.includes('/reports/cash-registers/'));
  });

  it('retires a pending query when the same verified session acquires the cashier role', () => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    editId(root, '71');
    consult(root);
    const pending = get('/reports/cash-registers/71');
    const auth = TestBed.inject(AuthService);
    const originalSession = auth.getSessionId();
    auth.me().subscribe();
    get(me).flush(profile(a, 'ADMIN', 'CAJERO'));
    fixture.detectChanges();
    expect(auth.getSessionId()).toBe(originalSession);
    expect(pending.cancelled).toBe(true);
    expect(view.canView).toBe(false);
    expect(view.report).toBeNull();
  });

  it('cancels Reporte de caja 71 on edit, links the result to request 72, and supports 404/retry and teardown', () => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    const verify = get(me);
    expect(owns(verify, a)).toBe(true);
    verify.flush(profile(a, 'SUPERVISOR'));
    fixture.detectChanges();
    editId(root, '71');
    consult(root);
    const previous = get('/reports/cash-registers/71');
    expect(owns(previous, a)).toBe(true);
    fixture.detectChanges();
    expect(root.textContent).toContain('Consultando caja #71');
    editId(root, '72');
    fixture.detectChanges();
    expect(previous.cancelled).toBe(true);
    expect(() => previous.flush(report(741))).toThrow(/cancelled/i);
    expect(view.report).toBeNull();
    expect(root.textContent).toContain('Consulta descartada');
    consult(root);
    const absent = get('/reports/cash-registers/72');
    expect(owns(absent, a)).toBe(true);
    fail(absent, 404);
    fixture.detectChanges();
    expect(root.textContent).toContain('No se encontró un reporte para la caja #72');
    consult(root);
    const latest = get('/reports/cash-registers/72');
    latest.flush(report(742)); // The real DTO does not carry cashRegisterId.
    fixture.detectChanges();
    expect(root.textContent).toContain('Resultado de caja #72');
    expect(root.textContent).toContain('742');
    expect(view.report?.openingAmount).toBe(742);
    editId(root, '73');
    fixture.detectChanges();
    expect(root.textContent).not.toContain('Resultado de caja #72');
    consult(root);
    const leaving = get('/reports/cash-registers/73');
    fixture.destroy();
    expect(leaving.cancelled).toBe(true);
    expect(view.report).toBeNull();
  });

  it('retires Reporte de caja results and permissions on replacement and does not reactivate on return', () => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    editId(root, '71');
    consult(root);
    get('/reports/cash-registers/71').flush(report(741));
    fixture.detectChanges();
    expect(root.textContent).toContain('Resultado de caja #71');
    shift(b);
    shift(a);
    fixture.detectChanges();
    expect(view.canView).toBe(false);
    expect(view.report).toBeNull();
    expect(root.textContent).not.toContain('Resultado de caja #71');
    expect(root.querySelector<HTMLButtonElement>('button[type=submit]')?.disabled).toBe(true);
    http.expectNone(r => r.url.endsWith(me) || r.url.includes('/reports/cash-registers/'));
  });

  it('cancels a pending report when the session changes and denies the new CAJERO', () => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    editId(root, '71');
    consult(root);
    const pending = get('/reports/cash-registers/71');
    shift(b);
    expect(pending.cancelled).toBe(true);
    expect(view.canView).toBe(false);
    fixture.destroy();
    const replacement = fixtureOf(CashRegisterReportPageComponent);
    const verified = get(me);
    expect(owns(verified, b)).toBe(true);
    verified.flush(profile(b, 'CAJERO'));
    replacement.fixture.detectChanges();
    expect(replacement.view.canView).toBe(false);
    expect(replacement.root.textContent).toContain('No tienes permisos');
    http.expectNone(r => r.url.includes('/reports/cash-registers/'));
  });

  it('rejects the report between validation and JWT transport and cancels profile on destruction', () => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    beforeTransport = url => {
      if (url.endsWith('/reports/cash-registers/71')) localStorage.setItem(key, b);
    };
    editId(root, '71');
    consult(root);
    http.expectNone(r => r.url.endsWith('/reports/cash-registers/71'));
    expect(view.canView).toBe(false);
    fixture.destroy();
    const next = fixtureOf(CashRegisterReportPageComponent);
    const pending = get(me);
    expect(owns(pending, b)).toBe(true);
    next.fixture.destroy();
    expect(pending.cancelled).toBe(true);
  });

  it('uses trusted Enter, keeps focus on the editable ID and discards 71→72→71 independently', async () => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    const field = root.querySelector<HTMLInputElement>('input[formControlName=cashRegisterId]')!;
    field.focus();
    editId(root, '71');
    await userEvent.keyboard('{Enter}');
    const first = get('/reports/cash-registers/71');
    fixture.detectChanges();
    expect(document.activeElement).toBe(field);
    await userEvent.keyboard('{Enter}');
    http.expectNone('/api/v1/reports/cash-registers/71');

    editId(root, '72');
    fixture.detectChanges();
    expect(first.cancelled).toBe(true);
    await userEvent.keyboard('{Enter}');
    const second = get('/reports/cash-registers/72');
    editId(root, '71');
    fixture.detectChanges();
    expect(second.cancelled).toBe(true);
    await userEvent.keyboard('{Enter}');
    const last = get('/reports/cash-registers/71');
    expect(() => fail(first, 503)).toThrow(/cancelled/i);
    expect(() => second.flush(report(742))).toThrow(/cancelled/i);
    fail(last, 422);
    fixture.detectChanges();
    expect(view.report).toBeNull();
    expect(root.querySelector('[role=alert]')?.textContent).toBeTruthy();
    expect(document.activeElement).toBe(field);

    await userEvent.keyboard('{Enter}');
    get('/reports/cash-registers/71').flush(report(741));
    fixture.detectChanges();
    expect(root.textContent).toContain('Resultado de caja #71');
    expect(view.report?.openingAmount).toBe(741);
    expect(document.activeElement).toBe(field);
  });

  it.each(['0', '1.5', '9007199254740993'])('rejects the invalid ID %s before transport', id => {
    const { root, fixture } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    editId(root, id);
    consult(root);
    fixture.detectChanges();
    expect(root.querySelector('[role=alert]')?.textContent).toContain('ID de caja válido');
    http.expectNone(request => request.url.includes('/reports/cash-registers/'));
  });

  it.each([401, 403])('retires the report after a current HTTP %s without retrying', status => {
    const { root, fixture, view } = fixtureOf(CashRegisterReportPageComponent);
    get(me).flush(profile(a, 'ADMIN'));
    fixture.detectChanges();
    editId(root, '71');
    consult(root);
    fail(get('/reports/cash-registers/71'), status);
    fixture.detectChanges();
    expect(view.canView).toBe(false);
    expect(view.report).toBeNull();
    const auth = TestBed.inject(AuthService);
    if (status === 403) {
      get(me).flush(profile(a, 'ADMIN'));
      expect(auth.getBinding()).toBe(a);
      expect(root.querySelector('[role=alert]')?.textContent).toContain('permiso ya no están vigentes');
    } else {
      expect(auth.getSessionId()).toBeNull();
      expect(root.querySelector('[role=alert]')?.textContent).toContain('La sesión cambió');
    }
    http.expectNone(request => request.url.includes('/reports/cash-registers/'));
  });
});
