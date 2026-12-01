import { HttpInterceptorFn, HttpRequest, provideHttpClient, withInterceptors } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { BOUND_AUTH_CREDENTIALS } from "../../core/auth/bound-auth-context";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { CashRegisterPageComponent } from "./cash-register-page.component";
import { CashRegisterService } from "./data/cash-register.service";
import { CashRegisterResponse } from "./data/sales.models";

const storageKey = "erp_pos_token";
const ownerToken = "synthetic-cash-A";
const replacedToken = "synthetic-cash-B";
const renewedToken = "synthetic-cash-A-renewed";
const stale = /El contexto de esta operación ha cambiado/;
const isClose = (request: HttpRequest<unknown>) =>
  request.method === "POST" && /\/cash-registers\/[^/]+\/close$/.test(request.url);
const openCash: CashRegisterResponse = {
  id: 101, status: "OPEN", openedAt: "2026-01-01T08:00:00Z", openedByUserId: "synthetic",
  closedAt: null, openingAmount: 10, countedAmount: null, expectedCashAmount: 17.4,
  differenceAmount: null, notes: null,
};
const closedCash: CashRegisterResponse = { ...openCash, status: "CLOSED",
  closedAt: "2026-01-01T10:00:00Z", countedAmount: 17.42, differenceAmount: 0.02 };
const expectedPayload = { countedAmount: 17.42, notes: "Cierre sintético" };

describe("CashRegisterPageComponent commercial confirmation", () => {
  let http: HttpTestingController;
  let dialog: ConfirmDialogService;
  let initiated: HttpRequest<unknown>[];
  let originalToken: string | null;

  beforeEach(() => {
    originalToken = localStorage.getItem(storageKey);
    localStorage.setItem(storageKey, ownerToken);
    initiated = [];
    const trace: HttpInterceptorFn = (request, next) => {
      if (isClose(request)) initiated.push(request);
      return next(request);
    };
    TestBed.configureTestingModule({
      imports: [CashRegisterPageComponent],
      providers: [provideHttpClient(withInterceptors([trace, jwtInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ConfirmDialogService);
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      TestBed.resetTestingModule();
      vi.restoreAllMocks();
      if (originalToken === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, originalToken);
    }
  });

  function mount(session: CashRegisterResponse | null = openCash) {
    const fixture = TestBed.createComponent(CashRegisterPageComponent);
    fixture.detectChanges();
    const current = http.expectOne(r => r.method === "GET" && r.url.endsWith("/cash-registers/current"));
    if (session) current.flush(session);
    else current.flush(null, { status: 404, statusText: "Not Found" });
    fixture.componentInstance.closeForm.setValue({ countedAmount: 17.42, notes: "  Cierre sintético  " });
    fixture.detectChanges();
    return fixture;
  }

  async function confirm(pending: Promise<void>) {
    expect(dialog.currentState?.open).toBe(true);
    dialog.confirmAction();
    await pending;
  }

  function zeroClose() {
    expect(initiated).toHaveLength(0);
    http.expectNone(isClose);
  }

  function expectClose(token = ownerToken) {
    const request = http.expectOne(isClose);
    expect(request.request.url).toMatch(/\/cash-registers\/101\/close$/);
    expect(request.request.body).toStrictEqual(expectedPayload);
    expect(request.request.context.get(BOUND_AUTH_CREDENTIALS)).toEqual({ token });
    expect(request.request.headers.get("Authorization")).toBe("Bearer " + token);
    expect(initiated).toHaveLength(1);
    http.expectNone(isClose);
    return request;
  }

  it("dispatches exactly one bound POST with the approved payload and applies a successful response", async () => {
    const f = mount();
    const page = f.componentInstance;
    const pending = page.closeCashRegister();
    expect(dialog.currentState?.title).toBe("Cerrar caja actual");
    expect(page.confirmingClose).toBe(true);
    expect(page.closing).toBe(false);
    zeroClose();
    await confirm(pending);
    expect(page.confirmingClose).toBe(false);
    expect(page.closing).toBe(true);
    expectClose().flush(closedCash);
    expect(page.closing).toBe(false);
    expect(page.currentSession).toEqual(closedCash);
    expect(page.lastClosedSession).toEqual(closedCash);
    expect(page.successMessage).toBe("Caja #101 cerrada correctamente.");
    expect(page.closeForm.getRawValue()).toEqual({ countedAmount: 0, notes: "" });
  });

  it("cancels the dialog without opening a write or performing another read and restores interaction", async () => {
    const f = mount();
    const page = f.componentInstance;
    const button = f.nativeElement.querySelector("form:has([formControlName=countedAmount]) button[type=submit]") as HTMLButtonElement;
    button.focus();
    expect(document.activeElement).toBe(button);
    const pending = page.closeCashRegister();
    f.detectChanges();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(button.disabled).toBe(false);
    const otherControl = f.nativeElement.querySelector("[formControlName=countedAmount]") as HTMLElement;
    otherControl.focus();
    dialog.cancel();
    await pending;
    expect(document.activeElement).toBe(button);
    f.detectChanges();
    expect(button.hasAttribute("aria-disabled")).toBe(false);
    expect(button.disabled).toBe(false);
    expect(page.closing).toBe(false);
    expect(page.successMessage).toBe("");
    http.expectNone(r => r.url.includes("/cash-registers/"));
    zeroClose();
  });

  it.each([
    ["absent", null],
    ["malformed", " synthetic-cash-A "],
  ])("rejects an %s view credential before opening the dialog", async (_label, token) => {
    if (token === null) TestBed.inject(AuthService).logout();
    else localStorage.setItem(storageKey, token);
    const f = mount();
    const service = vi.spyOn(TestBed.inject(CashRegisterService), "close");
    await f.componentInstance.closeCashRegister();
    expect(dialog.currentState).toBeNull();
    expect(f.componentInstance.errorMessage).toMatch(stale);
    expect(service).not.toHaveBeenCalled();
    zeroClose();
  });

  it("does not adopt the current credential after the view was created under a different one", async () => {
    const f = mount();
    localStorage.setItem(storageKey, replacedToken);
    const ask = vi.spyOn(dialog, "confirm");
    await f.componentInstance.closeCashRegister();
    expect(ask).not.toHaveBeenCalled();
    expect(f.componentInstance.errorMessage).toMatch(stale);
    zeroClose();
  });

  it.each([
    ["the actor credential changes", replacedToken],
    ["the same actor's credential is renewed", renewedToken],
    ["the current credential disappears", null],
  ])("discard a confirmation when %s while the dialog waits", async (_label, token) => {
    const f = mount();
    const service = vi.spyOn(TestBed.inject(CashRegisterService), "close");
    const pending = f.componentInstance.closeCashRegister();
    if (token === null) TestBed.inject(AuthService).logout();
    else localStorage.setItem(storageKey, token);
    await confirm(pending);
    expect(f.componentInstance.errorMessage).toMatch(stale);
    expect(service).not.toHaveBeenCalled();
    expect(f.componentInstance.closing).toBe(false);
    zeroClose();
  });

  it("does not construct a write when the view is destroyed before confirming", async () => {
    const f = mount();
    const page = f.componentInstance;
    const service = vi.spyOn(TestBed.inject(CashRegisterService), "close");
    const pending = page.closeCashRegister();
    f.destroy();
    await confirm(pending);
    expect(service).not.toHaveBeenCalled();
    expect(page.closing).toBe(false);
    expect(page.errorMessage).toBe("");
    expect(page.successMessage).toBe("");
    zeroClose();
  });

  it("keeps a late confirmation on its original owner when the view is recreated", async () => {
    const oldView = mount();
    const oldButton = oldView.nativeElement.querySelector("form:has([formControlName=countedAmount]) button[type=submit]") as HTMLButtonElement;
    oldButton.focus();
    expect(document.activeElement).toBe(oldButton);
    const pending = oldView.componentInstance.closeCashRegister();
    oldView.destroy();
    localStorage.setItem(storageKey, replacedToken);
    const newView = mount();
    const currentInput = newView.nativeElement.querySelector("[formControlName=countedAmount]") as HTMLInputElement;
    currentInput.focus();
    await confirm(pending);
    expect(document.activeElement).toBe(currentInput);
    expect(newView.componentInstance.errorMessage).toBe("");
    zeroClose();
    await confirm(newView.componentInstance.closeCashRegister());
    expectClose(replacedToken).flush(closedCash);
  });

  const changes = [
    ["cash ID", (page: CashRegisterPageComponent) => { page.currentSession = { ...openCash, id: 202 }; }],
    ["cash status", (page: CashRegisterPageComponent) => { page.currentSession = closedCash; }],
    ["relevant cash state", (page: CashRegisterPageComponent) => {
      page.currentSession = { ...openCash, expectedCashAmount: 21.85 };
    }],
    ["counted amount", (page: CashRegisterPageComponent) => page.closeForm.controls.countedAmount.setValue(99.03)],
    ["notes", (page: CashRegisterPageComponent) => page.closeForm.controls.notes.setValue("Other synthetic notes")],
  ] as const;
  it.each(changes)("discards a confirmation for changed %s", async (_label, change) => {
    const page = mount().componentInstance;
    const service = vi.spyOn(TestBed.inject(CashRegisterService), "close");
    const pending = page.closeCashRegister();
    change(page);
    await confirm(pending);
    expect(page.errorMessage).toMatch(stale);
    expect(page.confirmingClose).toBe(false);
    expect(service).not.toHaveBeenCalled();
    zeroClose();
  });

  it("prevents a competing confirmation and a second write while the first close awaits its response", async () => {
    const page = mount().componentInstance;
    const ask = vi.spyOn(dialog, "confirm");
    const first = page.closeCashRegister();
    await page.closeCashRegister();
    expect(ask).toHaveBeenCalledTimes(1);
    await confirm(first);
    await page.closeCashRegister();
    expect(dialog.currentState).toBeNull();
    expect(ask).toHaveBeenCalledTimes(1);
    expectClose().flush(closedCash);
  });

  it("permits opening then closing cash in the same mounted view and credential", async () => {
    const page = mount(null).componentInstance;
    page.openForm.setValue({ openingAmount: 10.01, notes: "" });
    page.openCashRegister();
    const open = http.expectOne(r => r.method === "POST" && r.url.endsWith("/cash-registers/open"));
    expect(open.request.body).toStrictEqual({ openingAmount: 10.01, notes: null });
    open.flush(openCash);
    expect(page.hasOpenSession).toBe(true);
    await confirm(page.closeCashRegister());
    expectClose().flush(closedCash);
  });

  it("preserves the required amount validation and never opens a confirmation for an invalid form", async () => {
    const page = mount().componentInstance;
    page.closeForm.controls.countedAmount.setValue(-0.01);
    await page.closeCashRegister();
    expect(page.closeForm.touched).toBe(true);
    expect(dialog.currentState).toBeNull();
    zeroClose();
  });

  it("lets the interceptor reject a token replacement strictly between the component check and transport", async () => {
    const page = mount().componentInstance;
    const service = TestBed.inject(CashRegisterService);
    const close = service.close.bind(service);
    vi.spyOn(service, "close").mockImplementationOnce((...args) => {
      const result = close(...args);
      localStorage.setItem(storageKey, replacedToken);
      return result;
    });
    await confirm(page.closeCashRegister());
    expect(initiated).toHaveLength(1);
    expect(initiated[0].context.get(BOUND_AUTH_CREDENTIALS)).toEqual({ token: ownerToken });
    http.expectNone(isClose);
    expect(page.closing).toBe(false);
    expect(page.errorMessage).toMatch(stale);
  });

  it("handles a lost response with the existing error state and without resending", async () => {
    const page = mount().componentInstance;
    await confirm(page.closeCashRegister());
    expectClose().error(new ProgressEvent("error"));
    expect(page.closing).toBe(false);
    expect(page.hasOpenSession).toBe(true);
    expect(page.errorMessage).toBeTruthy();
    expect(page.successMessage).toBe("");
    expect(initiated).toHaveLength(1);
    http.expectNone(isClose);
  });

  it("preserves an already dispatched request on destroy and ignores the detached success", async () => {
    const f = mount();
    const page = f.componentInstance;
    await confirm(page.closeCashRegister());
    const sent = expectClose();
    f.destroy();
    expect(sent.cancelled).toBe(false);
    sent.flush(closedCash);
    expect(page.currentSession).toEqual(openCash);
    expect(page.successMessage).toBe("");
    expect(initiated).toHaveLength(1);
    http.expectNone(isClose);
  });

  it("does not publish the previous credential's response into the active view after replacement", async () => {
    const page = mount().componentInstance;
    await confirm(page.closeCashRegister());
    const sent = expectClose();
    localStorage.setItem(storageKey, replacedToken);
    sent.flush(closedCash);
    expect(page.closing).toBe(false);
    expect(page.currentSession).toEqual(openCash);
    expect(page.successMessage).toBe("");
    expect(page.errorMessage).toMatch(stale);
    expect(initiated).toHaveLength(1);
    http.expectNone(isClose);
  });
});
