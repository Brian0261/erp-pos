import { coordinatedRequest } from '../../core/auth/testing/coordinated-request';
import '../../core/auth/testing/csrf-contract';
import { BOUND_AUTH_CREDENTIALS } from '../../core/auth/bound-auth-context';
import { jwtInterceptor } from '../../core/interceptors/jwt.interceptor';
import { userEvent } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpInterceptorFn, provideHttpClient, withInterceptors, withXhr } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { provideZonelessChangeDetection } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { EMPTY, Subject, finalize, firstValueFrom, share } from 'rxjs';
import { UserProfile } from '../../core/auth/auth.models';
import { AuthService } from '../../core/auth/auth.service';
import { createAuthDouble } from '../../core/auth/testing/auth-double';
import { LowStockItemResponse } from './data/reports.models';
import { LowStockReportPageComponent } from './low-stock-report-page.component';

describe('LowStockReportPageComponent', () => {
  const endpoint = '/api/v1/reports/low-stock';
  const emptyMessage = 'No hay registros para el threshold seleccionado.';
  const mainStock: LowStockItemResponse = {
    productId: 41, sku: 'SYN-41', barcode: null, productName: 'Cuaderno',
    warehouseId: 7, warehouseName: 'Principal', currentStock: 0, threshold: 5,
  };
  const secondaryStock: LowStockItemResponse = {
    ...mainStock, warehouseId: 9, warehouseName: 'Secundario', currentStock: 2,
  };
  const removedStock: LowStockItemResponse = {
    ...mainStock, productId: 42, sku: 'SYN-42', productName: 'Lapiz', currentStock: 4,
  };

  let profile: Subject<UserProfile>;
  let fixture: ComponentFixture<LowStockReportPageComponent>;
  let http: HttpTestingController;
  let page: HTMLElement;
  let threshold: HTMLInputElement;
  let apply: HTMLButtonElement;
  let form: HTMLFormElement;

  beforeEach(() => {
    profile = new Subject<UserProfile>();
    TestBed.configureTestingModule({
      imports: [LowStockReportPageComponent],
      providers: [
        provideZonelessChangeDetection(),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        { provide: AuthService, useValue: createAuthDouble({ credentialChanges$: EMPTY, getSessionId: () => 'synthetic-existing-reports-owner', me: () => profile.asObservable() }) },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(LowStockReportPageComponent);
    page = fixture.nativeElement;
    fixture.detectChanges();
    threshold = page.querySelector<HTMLInputElement>('input[formControlName="threshold"]')!;
    apply = page.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    form = page.querySelector<HTMLFormElement>('form')!;
  });

  afterEach(() => {
    try { http.verify(); } finally {
      try { profile.complete(); } finally {
        try { TestBed.resetTestingModule(); } finally { vi.restoreAllMocks(); }
      }
    }
  });

  function resolveProfile(role: string): void {
    profile.next({ id: 'synthetic-stock', username: 'synthetic', email: 'synthetic@example.invalid', roles: [role] });
    profile.complete();
    fixture.detectChanges();
  }

  function expectLoad(expectedThreshold: string): TestRequest {
    return http.expectOne({ method: 'GET', url: `${endpoint}?threshold=${expectedThreshold}` });
  }

  function submitThreshold(value: string): void {
    threshold.value = value;
    threshold.dispatchEvent(new Event('input'));
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    fixture.detectChanges();
  }

  function tableRows(): HTMLTableRowElement[] {
    return Array.from(page.querySelectorAll<HTMLTableRowElement>('.low-stock-table > tbody > tr'));
  }

  function cellText(row: HTMLTableRowElement): string[] {
    return Array.from(row.cells, cell => cell.textContent?.trim() ?? '');
  }

  function alertText(): string | undefined {
    return page.querySelector('.ui-alert--error')?.textContent?.trim();
  }

  function expectEmptyRow(): void {
    const [row] = tableRows();
    expect(tableRows().length).toBe(1);
    expect(row?.querySelector('.ui-table__empty')?.getAttribute('colspan')).toBe('6');
    expect(row?.textContent?.trim()).toBe(emptyMessage);
  }

  for (const role of ['ADMIN', 'SUPERVISOR', 'ALMACENERO']) {
    it(`allows ${role} to load the report with the default threshold`, () => {
      resolveProfile(role);
      const request = expectLoad('5');
      expect(apply.disabled).toBe(true);
      expect(page.querySelector('.ui-kpi-grid')).not.toBeNull();
      expect(tableRows()).toStrictEqual([]);

      request.flush([mainStock]);
      fixture.detectChanges();

      expect(apply.disabled).toBe(false);
      expect(alertText()).toBeUndefined();
      expect(cellText(tableRows()[0])).toStrictEqual(['Cuaderno', 'SYN-41', '-', 'Principal (#7)', '0.00', '5.00']);
    });
  }

  it('keeps the initial empty row and disables Apply until the profile is known', () => {
    http.expectNone(request => request.url === endpoint);
    expect(threshold.value).toBe('5');
    expect(apply.disabled).toBe(true);
    expect(page.querySelector('.ui-kpi-grid')).toBeNull();
    expect(alertText()).toBeUndefined();
    expectEmptyRow();
  });

  it('retains the permission alert and empty row for a role without access', () => {
    resolveProfile('CAJERO');

    http.expectNone(request => request.url === endpoint);
    expect(apply.disabled).toBe(true);
    expect(page.querySelector('.ui-kpi-grid')).toBeNull();
    expect(alertText()).toBe('No tienes permisos para ver este reporte.');
    expectEmptyRow();
  });

  it('retains the identity error and empty row when the profile lookup fails', () => {
    profile.error(new Error('Synthetic profile failure'));
    fixture.detectChanges();

    http.expectNone(request => request.url === endpoint);
    expect(apply.disabled).toBe(true);
    expect(page.querySelector('.ui-kpi-grid')).toBeNull();
    expect(alertText()).toBe('No se pudo validar permisos del usuario.');
    expectEmptyRow();
  });

  it('rejects a negative threshold without another GET and retains the current rows', () => {
    resolveProfile('ALMACENERO');
    expectLoad('5').flush([mainStock]);
    fixture.detectChanges();
    const [previousRow] = tableRows();

    submitThreshold('-1');

    http.expectNone(request => request.url === endpoint);
    expect(alertText()).toBe('El threshold debe ser mayor o igual a 0.');
    expect(apply.disabled).toBe(false);
    expect(tableRows()[0]).toBe(previousRow);
  });

  it('hides the empty row during a request and restores it after an empty or failed response', () => {
    resolveProfile('ALMACENERO');
    expectLoad('5').flush([]);
    fixture.detectChanges();
    expectEmptyRow();
    expect(apply.disabled).toBe(false);

    submitThreshold('2');
    expect(apply.disabled).toBe(true);
    expect(tableRows()).toStrictEqual([]);
    expectLoad('2').flush({}, { status: 500, statusText: 'Synthetic error' });
    fixture.detectChanges();

    expect(alertText()).toBe('Error interno del servidor. Intenta nuevamente.');
    expectEmptyRow();
    expect(apply.disabled).toBe(false);
  });

  it('keeps previous rows when a reload fails', () => {
    resolveProfile('ALMACENERO');
    expectLoad('5').flush([mainStock]);
    fixture.detectChanges();
    const [previousRow] = tableRows();

    submitThreshold('4');
    expect(apply.disabled).toBe(true);
    expect(tableRows()[0]).toBe(previousRow);
    expectLoad('4').flush({}, { status: 500, statusText: 'Synthetic error' });
    fixture.detectChanges();

    expect(alertText()).toBe('Error interno del servidor. Intenta nuevamente.');
    expect(tableRows().length).toBe(1);
    expect(tableRows()[0]).toBe(previousRow);
    expect(page.querySelector('.ui-empty-state')).toBeNull();
    expect(apply.disabled).toBe(false);
  });

  it('moves retained rows by product and warehouse, updates their content and preserves filter focus', () => {
    resolveProfile('ALMACENERO');
    expectLoad('5').flush([mainStock, secondaryStock, removedStock]);
    fixture.detectChanges();
    const [mainRow, secondaryRow, removedRow] = tableRows();
    const mainChip = mainRow.querySelector('.ui-chip')!;
    expect(mainChip.classList.contains('ui-chip--danger')).toBe(true);
    expect(Array.from(page.querySelectorAll('.low-stock-table > thead > tr > th'), cell => cell.textContent?.trim()))
      .toStrictEqual(['Producto', 'SKU', 'Barcode', 'Almacen', 'Stock actual', 'Threshold']);
    threshold.focus();
    expect(document.activeElement).toBe(threshold);

    submitThreshold('6');
    expect(tableRows()[0]).toBe(mainRow);
    expect(document.activeElement).toBe(threshold);
    expectLoad('6').flush([
      { ...secondaryStock, currentStock: 1, threshold: 6 },
      { ...mainStock, currentStock: 4, threshold: 6 },
    ]);
    fixture.detectChanges();

    const reordered = tableRows();
    expect(reordered.length).toBe(2);
    expect(reordered[0]).toBe(secondaryRow);
    expect(reordered[1]).toBe(mainRow);
    expect(cellText(reordered[0])).toStrictEqual(['Cuaderno', 'SYN-41', '-', 'Secundario (#9)', '1.00', '6.00']);
    expect(cellText(reordered[1])).toStrictEqual(['Cuaderno', 'SYN-41', '-', 'Principal (#7)', '4.00', '6.00']);
    expect(mainRow.querySelector('.ui-chip')).toBe(mainChip);
    expect(mainChip.classList.contains('ui-chip--info')).toBe(true);
    expect(mainChip.classList.contains('ui-chip--danger')).toBe(false);
    expect(page.contains(removedRow)).toBe(false);
    expect(page.querySelector('input[formControlName="threshold"]')).toBe(threshold);
    expect(document.activeElement).toBe(threshold);
    expect(apply.disabled).toBe(false);
  });
});
describe('S2 Stock bajo ownership in Chromium', () => {
  const key = 'erp_pos_session:localhost';
  const owner = 'synthetic-stock-owner';
  const replacement = 'synthetic-stock-replacement';
  const profile = { id: 'synthetic', username: 'synthetic', email: 'synthetic@example.invalid', roles: ['ALMACENERO'] };
  const row = { productId: 21, warehouseId: 1, productName: 'Fila sintetica A', sku: 'SYN-A', barcode: null,
    warehouseName: 'Warehouse synthetic', currentStock: '1', threshold: '5' };
  const profileUrl = '/api/v1/auth/me';
  const stockUrl = '/api/v1/reports/low-stock';
  let http: HttpTestingController;
  let auth: AuthService;
  let previous: string | null;
  let beforeJwt: (() => void) | undefined;
  let keepResponseFor: string | undefined;
  let responseReleased: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    previous = localStorage.getItem(key);
    localStorage.setItem(key, owner);
    beforeJwt = undefined;
    keepResponseFor = undefined;
    responseReleased = vi.fn();
    const observe: HttpInterceptorFn = (request, next) => {
      if (request.url === profileUrl || request.url === stockUrl) beforeJwt?.();
      const response = next(request);
      // For the late-response tests, keep the transport alive after the view unsubscribes.
      return request.url === keepResponseFor
        ? response.pipe(share({ resetOnRefCountZero: false }), finalize(() => responseReleased()))
        : response;
    };
    TestBed.configureTestingModule({
      imports: [LowStockReportPageComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(withXhr(), withInterceptors([observe, jwtInterceptor])),
        provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    auth = TestBed.inject(AuthService);
  });

  afterEach(async () => {
    await navigator.locks.request(key, () => {});
    try { http.verify(); }
    finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    }
  });

  function start() {
    const fixture = TestBed.createComponent(LowStockReportPageComponent);
    fixture.detectChanges();
    return fixture;
  }

  async function replaceCredential(staySameActor = false) {
    const committed = firstValueFrom(auth.login({ usernameOrEmail: 'synthetic', password: 'synthetic-only' }));
    const request = await coordinatedRequest(http, { method: 'POST', url: '/api/v1/auth/login' });
    request.flush({ bindingId: replacement, csrfToken: 'synthetic-csrf-token-0001',
      expiresAt: '2032-12-31T00:00:00Z', user: { ...profile, username: staySameActor ? profile.username : 'replacement' } });
    await committed;
    // SEC-SESSION-1D: the replacement is atomic on the server; the replaced session is never revoked afterwards.
    http.expectNone(r => r.method === 'POST' && r.url.endsWith('/auth/logout'));
  }

  function expectInactive(fixture: ComponentFixture<LowStockReportPageComponent>) {
    const page: HTMLElement = fixture.nativeElement;
    const vm = fixture.componentInstance;
    expect(vm.canView).toBe(false);
    expect(vm.loading).toBe(false);
    expect(vm.items).toStrictEqual([]);
    expect(vm.errorMessage).toBe('');
    expect(page.textContent).toContain('Vuelve a abrir esta vista.');
    expect(page.textContent).not.toContain(row.productName);
    expect(page.querySelector('.ui-kpi-grid')).toBeNull();
    expect(page.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
  }

  function invalidatedAfterDestroy(request: TestRequest, ifActive: () => void) {
    // Let the uncorrected base demonstrate its callback without flushing a cancelled transport.
    const cancelled = request.cancelled;
    if (!cancelled) ifActive();
    expect.soft(cancelled, 'transport unsubscribed').toBe(true);
  }

  it('S2 A1 cancels the pending profile on destroy and performs no later GET', () => {
    const fixture = start();
    const req = http.expectOne(profileUrl);
    fixture.destroy();
    invalidatedAfterDestroy(req, () => req.flush(profile));
    const extra = http.match(stockUrl);
    for (const load of extra) load.flush([]);
    expect.soft(extra).toHaveLength(0);
    expect(fixture.componentInstance.canView).toBe(false);
  });

  it('S2 B cancels the stock GET on destroy and discards detached rows', () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    const req = http.expectOne(stockUrl + '?threshold=5');
    fixture.destroy();
    invalidatedAfterDestroy(req, () => req.flush([row]));
    expect(fixture.componentInstance.items).toEqual([]);
  });

  it.each([false, true])('S2 C1 drops profile A after real login B, error=%s', async failed => {
    keepResponseFor = profileUrl;
    const fixture = start();
    const req = http.expectOne(profileUrl);
    expect(req.request.headers.get('X-Inktoy-Session')).toBe(owner);
    await replaceCredential();
    expect(auth.getBinding()).toBe(replacement);
    expect(responseReleased).toHaveBeenCalledTimes(1);
    expect(req.cancelled, 'synthetic transport stays pending after the view unsubscribes').toBe(false);
    if (failed) req.flush({}, { status: 401, statusText: 'Synthetic' });
    else req.flush(profile);
    const extra = http.match(stockUrl);
    if (extra.length) expect(extra[0].request.headers.get('X-Inktoy-Session')).toBe(replacement);
    for (const load of extra) load.flush([]);
    expect.soft(extra, 'profile A must not dispatch a GET with B').toHaveLength(0);
    fixture.detectChanges();
    expectInactive(fixture);
    expect(auth.getBinding()).toBe(replacement);
  });

  it.each([false, true])('S2 C2 drops the dispatched GET A after real login B, error=%s', async failed => {
    keepResponseFor = stockUrl;
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    const req = http.expectOne(stockUrl + '?threshold=5');
    expect(req.request.headers.get('X-Inktoy-Session')).toBe(owner);
    await replaceCredential();
    expect(responseReleased).toHaveBeenCalledTimes(1);
    expect(req.cancelled).toBe(false);
    if (failed) req.flush({}, { status: 500, statusText: 'Synthetic' });
    else req.flush([row]);
    fixture.detectChanges();
    expectInactive(fixture);
  });

  it('S2 binds profile and stock GET to immutable in-memory metadata and owner header', () => {
    start();
    const me = http.expectOne(profileUrl);
    const profileContext = me.request.context.get(BOUND_AUTH_CREDENTIALS);
    me.flush(profile);
    const report = http.expectOne(stockUrl + '?threshold=5');
    const stockContext = report.request.context.get(BOUND_AUTH_CREDENTIALS);
    report.flush([]);
    expect.soft(profileContext?.sessionId).toBe(auth.getSessionId());
    expect.soft(stockContext?.sessionId).toBe(auth.getSessionId());
    expect(Object.isFrozen(profileContext)).toBe(true);
    expect(Object.isFrozen(stockContext)).toBe(true);
    expect(report.request.headers.get('X-Inktoy-Session')).toBe(owner);
    expect(report.request.body).toBeNull();
    expect(report.request.params.keys()).toEqual(['threshold']);
  });

  it.each([profileUrl, stockUrl])('S2 rejects a bound read if credentials change immediately before JWT: %s', endpoint => {
    const before = () => { localStorage.setItem(key, replacement); };
    if (endpoint === profileUrl) beforeJwt = before;
    const fixture = start();
    if (endpoint === stockUrl) {
      beforeJwt = before;
      http.expectOne(profileUrl).flush(profile);
    }
    const leaked = http.match(endpoint);
    for (const request of leaked) request.flush(endpoint === profileUrl ? { ...profile, roles: [] } : []);
    expect.soft(leaked).toHaveLength(0);
    fixture.detectChanges();
    expectInactive(fixture);
    expect(auth.getBinding()).toBe(replacement);
  });

  it.each(['login', 'logout', 'renew', 'unreadable'])('S2 clears stock already shown after %s at a local boundary', async change => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    http.expectOne(stockUrl + '?threshold=5').flush([row]);
    fixture.autoDetectChanges();
    await fixture.whenStable();
    const page: HTMLElement = fixture.nativeElement;
    expect(page.textContent).toContain(row.productName);
    const nativeEvent = vi.fn();
    window.addEventListener('storage', nativeEvent);
    try {
      if (change === 'logout') auth.logout();
      else if (change === 'unreadable') vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new DOMException('Synthetic storage denied', 'SecurityError');
      });
      else await replaceCredential(change === 'renew');
      if (change === 'unreadable') {
        // Storage access changes outside AuthService are checked on a regular view event.
        page.querySelector('input[formControlName="threshold"]')!.dispatchEvent(new Event('input'));
      }
      await fixture.whenStable();
      expectInactive(fixture);
      expect(nativeEvent).not.toHaveBeenCalled();
      http.expectNone(profileUrl);
      http.expectNone(stockUrl + '?threshold=5');
    } finally {
      window.removeEventListener('storage', nativeEvent);
    }
  });

  it.each([null, ' ', 'synthetic\ninvalid'])('S2 rejects absent or malformed credentials at entry (%s)', token => {
    if (token === null) auth.logout();
    else localStorage.setItem(key, token);
    const fixture = start();
    const unauthenticated = http.match(profileUrl);
    for (const req of unauthenticated) req.flush({ ...profile, roles: [] });
    expect.soft(unauthenticated, 'no identity request without a valid owner').toHaveLength(0);
    expectInactive(fixture);
  });

  it.each([false, true])('S2 C8 native storage clears visible stock and cancels a pending reload=%s', pending => {
    return checkNativeStock(pending);
  });

  async function checkNativeStock(pending: boolean) {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    http.expectOne(stockUrl + '?threshold=5').flush([row]);
    fixture.detectChanges();
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    expect(fixture.nativeElement.textContent).toContain(row.productName);
    let req: TestRequest | undefined;
    if (pending) {
      form.requestSubmit();
      req = http.expectOne(stockUrl + '?threshold=5');
    }
    const frame = document.createElement('iframe');
    const loaded = new Promise<void>(resolve => frame.addEventListener('load', () => resolve(), { once: true }));
    document.body.append(frame);
    await loaded;
    let receive: ((e: StorageEvent) => void) | undefined;
    try {
      const native = new Promise<{ event: StorageEvent; cleared: boolean; cancelled: boolean }>(resolve => {
        receive = event => {
          if (event.key === key && event.newValue === replacement) {
            resolve({ event, cleared: fixture.componentInstance.items.length === 0, cancelled: req?.cancelled ?? true });
          }
        };
        window.addEventListener('storage', receive);
      });
      expect(frame.contentDocument).not.toBe(document);
      expect(frame.contentWindow!.localStorage.getItem(key)).toBe(owner);
      frame.contentWindow!.localStorage.setItem(key, replacement);
      const { event, cleared, cancelled } = await native;
      expect(event.isTrusted).toBe(true);
      expect(event.storageArea).toBe(localStorage);
      expect(event.oldValue).toBe(owner);
      expect(auth.getBinding()).toBe(replacement);
      if (req && !req.cancelled) req.flush([row]);
      expect.soft(cleared, 'state cleared inside native event before manual fixture check').toBe(true);
      expect.soft(cancelled, 'pending transport closed by native event').toBe(true);
      fixture.detectChanges();
      expectInactive(fixture);
      form.requestSubmit();
      http.expectNone(stockUrl);
    } finally {
      if (receive) window.removeEventListener('storage', receive);
      frame.remove();
    }
  }

  it('S2 removes the stock component storage and focus callbacks on destroy', () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    http.expectOne(stockUrl + '?threshold=5').flush([row]);
    const read = vi.spyOn(auth, 'getSessionId');
    const instance = fixture.componentInstance as LowStockReportPageComponent & { checkSession(): void };
    expect(typeof instance.checkSession).toBe('function');
    const check = vi.spyOn(instance, 'checkSession');
    window.dispatchEvent(new Event('focus'));
    expect(check).toHaveBeenCalledTimes(1);
    fixture.destroy();
    check.mockClear();
    read.mockClear();
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new StorageEvent('storage'));
    expect(check).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
  });

  it('S2 invalidates on focus or action without adopting B and a new instance starts clean', async () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    http.expectOne(stockUrl + '?threshold=5').flush([row]);
    fixture.detectChanges();
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    await replaceCredential();
    form.requestSubmit();
    http.expectNone(stockUrl);
    fixture.detectChanges();
    expectInactive(fixture);
    localStorage.setItem(key, owner);
    window.dispatchEvent(new Event('focus'));
    fixture.detectChanges();
    expectInactive(fixture);
    localStorage.setItem(key, replacement);
    fixture.destroy();
    const current = start();
    const me = http.expectOne(profileUrl);
    expect(me.request.headers.get('X-Inktoy-Session')).toBe(replacement);
    me.flush(profile);
    const get = http.expectOne(stockUrl + '?threshold=5');
    expect(get.request.headers.get('X-Inktoy-Session')).toBe(replacement);
    get.flush([]);
    current.detectChanges();
    expect(current.componentInstance.canView).toBe(true);
  });

  it('H01 uses Chromium keyboard submit with button disabled and rapid filter edits', async () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    const initial = http.expectOne(stockUrl + '?threshold=5');
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const field = page.querySelector<HTMLInputElement>('input[formControlName="threshold"]')!;
    const button = page.querySelector<HTMLButtonElement>('button[type="submit"]')!;
    const form = page.querySelector('form')!;
    const submits: boolean[] = [];
    form.addEventListener('submit', event => submits.push(event.isTrusted));
    function edit(value: string) {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
    }
    edit('7');
    field.focus();
    expect(button.disabled).toBe(true);
    await userEvent.keyboard('{Enter}');
    button.click();
    expect(submits).toEqual([]);
    http.expectNone(stockUrl);
    initial.flush([row]);
    fixture.detectChanges();
    expect(button.disabled).toBe(false);
    expect(document.activeElement).toBe(field);
    await userEvent.keyboard('{Enter}');
    expect(submits).toEqual([true]);
    const get = http.expectOne(stockUrl + '?threshold=7');
    fixture.detectChanges();
    edit('9');
    expect(button.disabled).toBe(true);
    await userEvent.keyboard('{Enter}');
    expect(submits).toEqual([true]);
    http.expectNone(stockUrl);
    get.flush([{ ...row, threshold: '7' }]);
    fixture.detectChanges();
    expect(button.disabled).toBe(false);
    expect(field.value).toBe('9');
    expect(page.textContent).toContain('7.00');
  });

  it('S2 keeps the KPI tied to the displayed result through edits and failed reloads', () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    http.expectOne(stockUrl + '?threshold=5').flush([row]);
    fixture.detectChanges();
    const page: HTMLElement = fixture.nativeElement;
    const field = page.querySelector<HTMLInputElement>('input[formControlName="threshold"]')!;
    const form = page.querySelector('form')!;
    const applied = () => page.querySelectorAll('.ui-kpi-value')[1].textContent?.trim();
    const edit = (value: string) => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      fixture.detectChanges();
    };
    edit('8');
    expect(applied()).toBe('5.00');
    form.requestSubmit();
    const pending = http.expectOne(stockUrl + '?threshold=8');
    edit('9');
    expect(applied()).toBe('5.00');
    pending.flush({}, { status: 422, statusText: 'Synthetic rejection' });
    fixture.detectChanges();
    expect(applied()).toBe('5.00');
    expect(page.textContent).toContain(row.productName);
    form.requestSubmit();
    http.expectOne(stockUrl + '?threshold=9').flush([]);
    fixture.detectChanges();
    expect(applied()).toBe('9.00');
    expect(page.textContent).not.toContain(row.productName);
  });

  it('S2 keeps one GET active if submit is invoked before the disabled state renders', () => {
    const fixture = start();
    http.expectOne(profileUrl).flush(profile);
    http.expectOne(stockUrl + '?threshold=5').flush([row]);
    fixture.detectChanges();
    const form = fixture.nativeElement.querySelector('form') as HTMLFormElement;
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const first = http.expectOne(stockUrl + '?threshold=5');
    form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    const overlaps = http.match(stockUrl);
    for (const overlapping of overlaps) overlapping.flush([]);
    first.flush([row]);
    expect(overlaps).toHaveLength(0);
  });
});
