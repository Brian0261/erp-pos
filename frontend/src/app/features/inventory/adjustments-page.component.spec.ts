import '../../core/auth/testing/csrf-contract';
import { HttpInterceptorFn, HttpRequest, provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { BOUND_AUTH_CREDENTIALS } from "../../core/auth/bound-auth-context";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { AdjustmentsPageComponent } from "./adjustments-page.component";
import { WarehouseResponse } from "./data/inventory.models";
import { InventoryService } from "./data/inventory.service";

const storageKey = 'erp_pos_session:localhost';
const ownerToken = "synthetic-adjustment-A";
const replacedToken = "synthetic-adjustment-B";
const renewedToken = "synthetic-adjustment-A-renewed";
const stale = /El contexto de esta operación ha cambiado/;
const isAdjustment = (request: HttpRequest<unknown>) =>
  request.method === "POST" && request.url.endsWith("/inventory/adjustments");
const product = { id: 11, sku: "SYNTHETIC", name: "Synthetic product", barcode: null, active: true };
const warehouse: WarehouseResponse = {
  id: 1, code: "TEST", name: "Synthetic warehouse", type: "STORE", active: true,
  createdAt: "2026-01-01T00:00:00Z", updatedAt: "2026-01-01T00:00:00Z",
};
const otherWarehouse: WarehouseResponse = { ...warehouse, id: 2, code: "TEST-2", name: "Other test warehouse" };
const fields = { type: "IN" as const, productId: 11, warehouseId: 1, quantity: "2.5", reason: "  Ajuste sintético  " };
const expectedPayload = { ...fields, quantity: 2.5, reason: "Ajuste sintético" };

describe("AdjustmentsPageComponent commercial confirmation", () => {
  let http: HttpTestingController;
  let dialog: ConfirmDialogService;
  let initiated: HttpRequest<unknown>[];
  let originalToken: string | null;

  beforeEach(() => {
    originalToken = localStorage.getItem(storageKey);
    localStorage.setItem(storageKey, ownerToken);
    initiated = [];
    const trace: HttpInterceptorFn = (request, next) => {
      if (isAdjustment(request)) initiated.push(request);
      return next(request);
    };
    TestBed.configureTestingModule({
      imports: [AdjustmentsPageComponent],
      providers: [provideHttpClient(withXhr(), withInterceptors([trace, jwtInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ConfirmDialogService);
  });

  afterEach(async () => {
    await navigator.locks.request(storageKey, () => {});
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      if (originalToken === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, originalToken);
    }
  });

  function mount() {
    const auth = TestBed.inject(AuthService);
    if (auth.getSessionId() && auth.session().phase === 'verifying') {
      auth.verifySession().subscribe();
      http.expectOne('/api/v1/auth/me').flush({id: 'synthetic-inventory', roles: ['ALMACENERO']});
    }
    const f = TestBed.createComponent(AdjustmentsPageComponent);
    f.detectChanges();
    if (auth.getSessionId()) http.expectOne(r => r.method === "GET" && r.url.endsWith("/warehouses")).flush([
      { ...warehouse }, { ...otherWarehouse },
    ]);
    f.componentInstance.selectProduct({ ...product });
    f.componentInstance.form.setValue(fields);
    f.detectChanges();
    return f;
  }

  async function confirm(pending: Promise<void>) {
    expect(dialog.currentState?.open).toBe(true);
    dialog.confirmAction();
    await pending;
  }

  function zeroAdjustment() {
    expect(initiated).toHaveLength(0);
    http.expectNone(isAdjustment);
  }

  function expectAdjustment(token = ownerToken) {
    const request = http.expectOne(isAdjustment);
    expect(request.request.body).toStrictEqual(expectedPayload);
    expect(request.request.context.get(BOUND_AUTH_CREDENTIALS)).toEqual({ sessionId: TestBed.inject(AuthService).getSessionId() });
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(token);
    expect(initiated).toHaveLength(1);
    http.expectNone(isAdjustment);
    return request;
  }

  it("applies exactly one bound POST with the approved adjustment and its normal result", async () => {
    const page = mount().componentInstance;
    const pending = page.submit();
    expect(dialog.currentState?.title).toBe("Confirmar ajuste de stock");
    expect(dialog.currentState?.description).toContain("Synthetic product");
    expect(page.confirmingAdjustment).toBe(true);
    expect(page.saving).toBe(false);
    zeroAdjustment();
    await confirm(pending);
    expect(page.confirmingAdjustment).toBe(false);
    expect(page.saving).toBe(true);
    expectAdjustment().flush({ id: 1 });
    expect(page.saving).toBe(false);
    expect(page.successMessage).toBe("Ajuste registrado correctamente.");
    expect(page.form.getRawValue()).toEqual({
      type: "IN", productId: null, warehouseId: 1, quantity: "", reason: "",
    });
    expect(page.selectedProduct).toBeNull();
  });

  it("cancels without a write or another read and re-enables the submit control", async () => {
    const f = mount();
    const page = f.componentInstance;
    const button = f.nativeElement.querySelector(".actions button[type=submit]") as HTMLButtonElement;
    button.focus();
    expect(document.activeElement).toBe(button);
    const pending = page.submit();
    f.detectChanges();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.disabled).toBe(false);
    const otherControl = f.nativeElement.querySelector("[formControlName=quantity]") as HTMLElement;
    otherControl.focus();
    dialog.cancel();
    await pending;
    expect(document.activeElement).toBe(button);
    f.detectChanges();
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.disabled).toBe(false);
    expect(page.saving).toBe(false);
    expect(page.successMessage).toBe("");
    http.expectNone(r => r.url.includes("/warehouses") || r.url.includes("/inventory/"));
    zeroAdjustment();
  });

  it.each([
    ["absent", null],
    ["malformed", " synthetic-adjustment-A "],
  ])("rejects an %s view credential before showing the dialog", async (_label, token) => {
    if (token === null) TestBed.inject(AuthService).logout();
    else localStorage.setItem(storageKey, token);
    const page = mount().componentInstance;
    await page.submit();
    expect(dialog.currentState).toBeNull();
    expect(page.errorMessage).toMatch(stale);
    zeroAdjustment();
  });

  it("does not adopt a different credential before opening a confirmation", async () => {
    const page = mount().componentInstance;
    localStorage.setItem(storageKey, replacedToken);
    await page.submit();
    expect(dialog.currentState).toBeNull();
    expect(page.errorMessage).toMatch(stale);
    zeroAdjustment();
  });

  it.each([
    ["changes actor", replacedToken],
    ["renews the same actor's token", renewedToken],
    ["disappears", null],
  ])("does not send if the credential %s while awaiting confirmation", async (_label, token) => {
    const page = mount().componentInstance;
    const service = vi.spyOn(TestBed.inject(InventoryService), "registerAdjustment");
    const pending = page.submit();
    if (token === null) TestBed.inject(AuthService).logout();
    else localStorage.setItem(storageKey, token);
    await confirm(pending);
    expect(page.errorMessage).toMatch(stale);
    expect(service).not.toHaveBeenCalled();
    expect(page.saving).toBe(false);
    zeroAdjustment();
  });

  it("does not subscribe after destruction even when the Subject has already completed", async () => {
    const f = mount();
    const page = f.componentInstance;
    const service = vi.spyOn(TestBed.inject(InventoryService), "registerAdjustment");
    const pending = page.submit();
    f.destroy();
    await confirm(pending);
    expect(service).not.toHaveBeenCalled();
    expect(page.saving).toBe(false);
    expect(page.successMessage).toBe("");
    expect(page.errorMessage).toBe("");
    zeroAdjustment();
  });

  it("discards the old dialog decision after destruction and credential replacement", async () => {
    const f = mount();
    const pending = f.componentInstance.submit();
    f.destroy();
    localStorage.setItem(storageKey, replacedToken);
    const page = mount().componentInstance;
    await confirm(pending);
    expect(page.errorMessage).toBe("");
    zeroAdjustment();
    await confirm(page.submit());
    expectAdjustment(replacedToken).flush({ id: 2 });
  });

  const changes = [
    ["product", (page: AdjustmentsPageComponent) => page.selectProduct({ ...product, id: 22 })],
    ["visible product", (page: AdjustmentsPageComponent) => page.selectProduct({ ...product, name: "New label" })],
    ["warehouse", (page: AdjustmentsPageComponent) => page.form.controls.warehouseId.setValue(2)],
    ["warehouse state", (page: AdjustmentsPageComponent) => { page.warehouses[0].active = false; }],
    ["type", (page: AdjustmentsPageComponent) => page.form.controls.type.setValue("OUT")],
    ["quantity", (page: AdjustmentsPageComponent) => page.form.controls.quantity.setValue("4.1")],
    ["reason", (page: AdjustmentsPageComponent) => page.form.controls.reason.setValue("Changed synthetic reason")],
  ] as const;
  it.each(changes)("discards a confirmation for changed %s", async (_label, change) => {
    const page = mount().componentInstance;
    const service = vi.spyOn(TestBed.inject(InventoryService), "registerAdjustment");
    const pending = page.submit();
    change(page);
    await confirm(pending);
    expect(page.confirmingAdjustment).toBe(false);
    expect(page.errorMessage).toMatch(stale);
    expect(service).not.toHaveBeenCalled();
    zeroAdjustment();
  });

  it("refuses a second confirmation while pending and a second write while saving", async () => {
    const page = mount().componentInstance;
    const ask = vi.spyOn(dialog, "confirm");
    const first = page.submit();
    await page.submit();
    expect(ask).toHaveBeenCalledTimes(1);
    await confirm(first);
    await page.submit();
    expect(dialog.currentState).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    expectAdjustment().flush({ id: 1 });
  });

  it("preserves the quantity validator before confirmation", async () => {
    const page = mount().componentInstance;
    page.form.controls.quantity.setValue("0.15");
    await page.submit();
    expect(page.form.controls.quantity.invalid).toBe(true);
    expect(page.form.touched).toBe(true);
    expect(dialog.currentState).toBeNull();
    zeroAdjustment();
  });

  it("lets the interceptor block replacement between checking and subscribing", async () => {
    const page = mount().componentInstance;
    const capturedOwner = TestBed.inject(AuthService).getSessionId();
    const service = TestBed.inject(InventoryService);
    const register = service.registerAdjustment.bind(service);
    vi.spyOn(service, "registerAdjustment").mockImplementationOnce((...args) => {
      const request = register(...args);
      localStorage.setItem(storageKey, replacedToken);
      return request;
    });
    await confirm(page.submit());
    expect(initiated).toHaveLength(1);
    expect(initiated[0].context.get(BOUND_AUTH_CREDENTIALS)).toEqual({ sessionId: capturedOwner });
    http.expectNone(isAdjustment);
    expect(page.saving).toBe(false);
    expect(page.errorMessage).toMatch(stale);
  });

  it("preserves F4 and cancels the already subscribed transport without another POST", async () => {
    const f = mount();
    const page = f.componentInstance;
    await confirm(page.submit());
    const sent = expectAdjustment();
    f.destroy();
    expect(sent.cancelled).toBe(true);
    expect(page.successMessage).toBe("");
    expect(initiated).toHaveLength(1);
    http.expectNone(isAdjustment);
  });

  it("handles an uncertain response as an error without resending", async () => {
    const page = mount().componentInstance;
    await confirm(page.submit());
    expectAdjustment().error(new ProgressEvent("error"));
    expect(page.saving).toBe(false);
    expect(page.successMessage).toBe("");
    expect(page.errorMessage).toBeTruthy();
    expect(page.form.getRawValue()).toEqual(fields);
    expect(initiated).toHaveLength(1);
    http.expectNone(isAdjustment);
  });

  it("does not publish the old credential's successful adjustment into a replaced view context", async () => {
    const page = mount().componentInstance;
    await confirm(page.submit());
    const sent = expectAdjustment();
    localStorage.setItem(storageKey, replacedToken);
    sent.flush({ id: 1 });
    expect(page.saving).toBe(false);
    expect(page.successMessage).toBe("");
    expect(page.errorMessage).toMatch(stale);
    expect(page.form.getRawValue()).toEqual(fields);
    expect(initiated).toHaveLength(1);
    http.expectNone(isAdjustment);
  });
});
