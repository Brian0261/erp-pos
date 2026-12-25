import '../../core/auth/testing/csrf-contract';
import { HttpInterceptorFn, HttpRequest, provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { Observable, Observer } from "rxjs";
import { userEvent } from "vitest/browser";
import { TestBed } from "@angular/core/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { BOUND_AUTH_CREDENTIALS } from "../../core/auth/bound-auth-context";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { CashRegisterPageComponent } from "./cash-register-page.component";
import { CashRegisterService } from "./data/cash-register.service";
import { CashRegisterResponse } from "./data/sales.models";

const storageKey = 'erp_pos_session:localhost';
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
      providers: [provideHttpClient(withXhr(), withInterceptors([trace, jwtInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ConfirmDialogService);
    TestBed.inject(AuthService).verifySession().subscribe();
    http.expectOne('/api/v1/auth/me').flush({id: 'synthetic', username: 'qa', roles: ['CAJERO']});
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

  function mount(session: CashRegisterResponse | null = openCash) {
    const auth = TestBed.inject(AuthService);
    if (auth.getSessionId() && auth.session().phase === 'verifying') {
      auth.verifySession().subscribe();
      http.expectOne('/api/v1/auth/me').flush({id: 'synthetic', username: 'qa', roles: ['CAJERO']});
    }
    const fixture = TestBed.createComponent(CashRegisterPageComponent);
    fixture.detectChanges();
    if (!auth.getSessionId()) return fixture;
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
    expect(request.request.context.get(BOUND_AUTH_CREDENTIALS)).toEqual({ sessionId: TestBed.inject(AuthService).getSessionId() });
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(token);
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
    expect(initiated[0].context.get(BOUND_AUTH_CREDENTIALS)).toEqual({ sessionId: expect.any(String) });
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

describe("CashRegisterPageComponent lookup ownership", () => {
  let http: HttpTestingController;
  let dialog: ConfirmDialogService;
  let originalToken: string | null;

  beforeEach(() => {
    originalToken = localStorage.getItem(storageKey);
    localStorage.setItem(storageKey, ownerToken);
    TestBed.configureTestingModule({
      imports: [CashRegisterPageComponent],
      providers: [provideZonelessChangeDetection(), provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ConfirmDialogService);
    TestBed.inject(AuthService).verifySession().subscribe();
    http.expectOne('/api/v1/auth/me').flush({id: 'synthetic', username: 'qa', roles: ['CAJERO']});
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

  function mount(holdCurrent = false) {
    const fixture = TestBed.createComponent(CashRegisterPageComponent);
    fixture.detectChanges();
    const current = http.expectOne(r => r.method === "GET" && r.url.endsWith("/cash-registers/current"));
    if (!holdCurrent) current.flush(openCash);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    const panel = root.querySelector<HTMLDetailsElement>(".lookup-panel")!;
    panel.open = true;
    const field = panel.querySelector<HTMLInputElement>("input")!;
    const button = panel.querySelector<HTMLButtonElement>("button[type=submit]")!;
    const page = fixture.componentInstance;
    const render = () => fixture.detectChanges();
    const edit = (id: string) => {
      field.value = id;
      field.dispatchEvent(new Event("input", { bubbles: true }));
      render();
    };
    const send = (id: string) => {
      edit(id);
      button.click();
      render();
    };
    return { fixture, root, panel, field, button, page, render, edit, send, current };
  }

  function expectGet(id: number, token = ownerToken) {
    const request = http.expectOne(r => r.url.endsWith("/cash-registers/" + id));
    expect(request.request.method).toBe("GET");
    expect(request.request.params.keys()).toEqual([]);
    expect(request.request.body).toBeNull();
    expect(request.request.context.get(BOUND_AUTH_CREDENTIALS)).toEqual({ sessionId: TestBed.inject(AuthService).getSessionId() });
    expect(request.request.headers.get('X-Inktoy-Session')).toBe(token);
    return request;
  }

  function noLookup() {
    http.expectNone(r => /\/cash-registers\/\d+$/.test(r.url));
  }

  function expectResult(view: ReturnType<typeof mount>, id: number) {
    view.render();
    expect(view.panel.querySelector(".lookup-grid")?.textContent).toContain("Caja #" + id);
    expect(view.page.lookupSession?.id).toBe(id);
  }

  const reject = (request: ReturnType<typeof expectGet>) => request.flush(null, {
    status: 404, statusText: "Not Found",
  });

  it.each([
    [404, "Caja no disponible"],
    [403, "No tienes permiso para consultar cajas"],
  ])("clears prior cash details on HTTP %s and allows another explicit query", (status, message) => {
    const view = mount();
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
    view.send("202");
    expect(view.page.lookupSession).toBeNull();
    expectGet(202).flush({ message: "Synthetic server detail" }, { status, statusText: "Synthetic" });
    if (status === 403) {
      http.expectOne('/api/v1/auth/me').flush({ id: 'synthetic', username: 'qa', roles: ['CAJERO'] });
    }
    view.render();
    expect(view.panel.querySelector('[role="alert"]')?.textContent?.trim()).toBe(message);
    expect(view.page.lookupSession).toBeNull();
    expect(view.page.currentSession).toEqual(openCash);
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
  });

  it("discards a supervisory lookup when its current session acquires the cashier role", () => {
    const auth = TestBed.inject(AuthService);
    auth.me().subscribe();
    http.expectOne('/api/v1/auth/me').flush({ id: 'synthetic', username: 'qa', roles: ['SUPERVISOR'] });
    const view = mount();
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
    view.send("202");
    const pending = expectGet(202);
    const originalSession = auth.getSessionId();
    auth.me().subscribe();
    http.expectOne('/api/v1/auth/me').flush({ id: 'synthetic', username: 'qa', roles: ['SUPERVISOR', 'CAJERO'] });
    view.render();
    expect(auth.getSessionId()).toBe(originalSession);
    expect(pending.cancelled).toBe(true);
    expect(view.page.lookupSession).toBeNull();
    expect(view.page.currentSession).toEqual(openCash);
  });

  it("replaces a pending lookup through trusted Enter, keeps focus and renders only the latest ID", async () => {
    const view = mount();
    const { field, panel, page, render, edit } = view;
    expect(field.getAttribute("aria-label")).toBe("ID de caja");
    const submits: boolean[] = [];
    field.form!.addEventListener("submit", event => submits.push(event.isTrusted));
    await userEvent.click(field);
    edit("201");
    await userEvent.keyboard("{Enter}");
    const a = expectGet(201);
    render();
    expect(panel.querySelector('[role="status"]')?.textContent).toContain("#201");
    await userEvent.click(field);
    edit("202");
    expect(page.activeLookupId).toBe(201);
    noLookup();
    await userEvent.keyboard("{Enter}");
    const b = expectGet(202);
    render();
    expect(submits).toEqual([true, true]);
    expect(a.cancelled).toBe(true);
    expect(b.cancelled).toBe(false);
    expect(page.activeLookupId).toBe(202);
    expect(panel.querySelector(".lookup-grid")).toBeNull();
    expect(panel.querySelector('[role="status"]')?.textContent).toContain("#202");
    b.flush({ ...closedCash, id: 202 });
    expectResult(view, 202);
    expect(page.activeLookupId).toBeNull();
    expect(panel.querySelector(".technical-details")?.textContent).toContain("#202");
    edit("203");
    expectResult(view, 202);
    expect(document.activeElement).toBe(field);
    noLookup();
  });

  it.each(["next", "error", "complete"] as const)(
    "ignores a late %s callback even if it bypasses the closed RxJS subscriber",
    (event) => {
      // Deliberately deliver through the captured observer, outside the HTTP harness.
      // HttpTestingController itself cannot deliver to a cancelled request.
      const late = new Observable<CashRegisterResponse>();
      const subscribe = vi.spyOn(late, "subscribe");
      vi.spyOn(TestBed.inject(CashRegisterService), "getById").mockReturnValueOnce(late);
      const view = mount();
      view.send("201");
      const callbacks = subscribe.mock.calls[0][0] as Partial<Observer<CashRegisterResponse>>;
      const deliver = () => {
        if (event === "next") callbacks.next!({ ...closedCash, id: 201 });
        else if (event === "error") callbacks.error!(new Error("synthetic late lookup"));
        else callbacks.complete!();
      };
      view.send("202");
      const b = expectGet(202);
      view.field.focus();
      deliver();
      expect.soft(view.page.activeLookupId).toBe(202);
      expect.soft(view.page.lookupSession).toBeNull();
      expect.soft(view.page.lookupError).toBe("");
      b.flush({ ...closedCash, id: 202 });
      deliver();
      expectResult(view, 202);
      expect(view.page.lookupError).toBe("");
      expect(document.activeElement).toBe(view.field);
    },
  );

  it("keeps the last valid query and its result when a later submission is invalid", () => {
    const view = mount();
    view.send("201");
    const a = expectGet(201);
    view.send("0");
    expect(view.page.activeLookupId).toBe(201);
    expect(a.cancelled).toBe(false);
    expect(view.field.getAttribute("aria-invalid")).toBe("true");
    expect(view.panel.querySelector("#cash-lookup-validation")?.textContent).toContain("Ingresa un ID");
    noLookup();
    a.flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
    view.send("");
    expectResult(view, 201);
    noLookup();
    view.edit("202");
    expect(view.field.hasAttribute("aria-invalid")).toBe(false);
    expectResult(view, 201);
  });

  it("clears the previous result for a same-ID retry and shows only the current HTTP error", () => {
    const view = mount();
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
    view.send("201");
    const a = expectGet(201);
    expect(view.panel.querySelector(".lookup-grid")).toBeNull();
    view.send("201");
    const b = expectGet(201);
    expect(a.cancelled).toBe(true);
    reject(b);
    view.render();
    expect(view.page.activeLookupId).toBeNull();
    expect(view.panel.querySelector(".lookup-grid")).toBeNull();
    expect(view.panel.querySelector('[role="alert"]')?.textContent).toContain("Caja no disponible");
    expect(view.page.errorMessage).toBe("");
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
    expect(view.page.lookupError).toBe("");
  });

  it("keeps the current cash lookup independent while it and a secondary read are pending", () => {
    const view = mount(true);
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
    expect(view.page.loadingCurrent).toBe(true);
    expect(view.page.currentSession).toBeNull();
    view.current.flush(openCash);
    expect(view.page.loadingCurrent).toBe(false);
    expect(view.page.currentSession).toEqual(openCash);
    expectResult(view, 201);
  });

  it("isolates a secondary HTTP error from confirmation, close payload and close messages", async () => {
    const view = mount();
    const { page } = view;
    page.closeForm.setValue(expectedPayload);
    const confirmation = page.closeCashRegister();
    expect(page.confirmingClose).toBe(true);
    view.send("201");
    reject(expectGet(201));
    expect(page.errorMessage).toBe("");
    expect(page.closeForm.getRawValue()).toEqual(expectedPayload);
    expect(page.confirmingClose).toBe(true);
    expect(dialog.currentState?.open).toBe(true);
    http.expectNone(isClose);
    dialog.confirmAction();
    await confirmation;
    const close = http.expectOne(isClose);
    expect(close.request.body).toStrictEqual(expectedPayload);
    expect(close.request.headers.get('X-Inktoy-Session')).toBe(ownerToken);
    expect(page.closing).toBe(true);
    view.send("202");
    const query = expectGet(202);
    expect(close.cancelled).toBe(false);
    expect(page.closing).toBe(true);
    expect(page.currentSession).toEqual(openCash);
    close.flush(closedCash);
    query.flush({ ...closedCash, id: 202 });
    expectResult(view, 202);
    expect(page.successMessage).toBe("Caja #101 cerrada correctamente.");
    expect(page.currentSession).toEqual(closedCash);
    expect(page.lastClosedSession).toEqual(closedCash);
    expect(page.closing).toBe(false);
    view.send("203");
    const afterClose = expectGet(203);
    expect(page.successMessage).toBe("Caja #101 cerrada correctamente.");
    afterClose.flush({ ...closedCash, id: 203 });
    expectResult(view, 203);
    expect(page.successMessage).toBe("Caja #101 cerrada correctamente.");
    http.expectNone(isClose);
  });

  it.each(["success", "error"] as const)("preserves the opening %s message through lookup", (outcome) => {
    const view = mount(true);
    view.current.flush(null, { status: 404, statusText: "Not Found" });
    view.page.openForm.setValue({ openingAmount: 10, notes: "" });
    view.page.openCashRegister();
    const opened = http.expectOne(r => r.method === "POST" && r.url.endsWith("/cash-registers/open"));
    view.send("201");
    const query = expectGet(201);
    expect(view.page.opening).toBe(true);
    if (outcome === "success") opened.flush(openCash);
    else opened.flush(null, { status: 409, statusText: "Conflict" });
    const { errorMessage, successMessage } = view.page;
    expect(errorMessage || successMessage).toBeTruthy();
    if (outcome === "success") query.flush({ ...closedCash, id: 201 });
    else reject(query);
    expect(view.page.opening).toBe(false);
    expect(view.page.errorMessage).toBe(errorMessage);
    expect(view.page.successMessage).toBe(successMessage);
  });

  it("cancels the read on destroy while an already dispatched close can finish", async () => {
    const view = mount();
    view.page.closeForm.setValue(expectedPayload);
    const confirming = view.page.closeCashRegister();
    dialog.confirmAction();
    await confirming;
    const close = http.expectOne(isClose);
    view.send("201");
    const read = expectGet(201);
    view.fixture.destroy();
    expect(read.cancelled).toBe(true);
    expect(close.cancelled).toBe(false);
    close.flush(closedCash);
    expect(view.page.currentSession).toEqual(openCash);
    expect(view.page.lastClosedSession).toBeNull();
    expect(view.page.successMessage).toBe("");
    expect(view.page.lookupSession).toBeNull();
    view.page.lookupById();
    noLookup();
    http.expectNone(isClose);
  });

  it("refuses a pre-dispatch credential change and does not revive the old instance", () => {
    const view = mount();
    localStorage.setItem(storageKey, replacedToken);
    view.page.lookupForm.controls.id.setValue(201);
    view.page.lookupById();
    expect(view.page.lookupInvalidated).toBe(true);
    noLookup();
    localStorage.setItem(storageKey, ownerToken);
    view.send("202");
    noLookup();
    expect(view.field.readOnly).toBe(true);
    expect(view.button.getAttribute("aria-disabled")).toBe("true");
    expect(view.panel.textContent).toContain("Vuelve a abrir esta vista.");
    expect(view.page.currentSession).toEqual(openCash);
  });

  it("lets the interceptor reject a change between the view check and HTTP dispatch", () => {
    const view = mount();
    const service = TestBed.inject(CashRegisterService);
    const getById = service.getById.bind(service);
    let owner: unknown;
    vi.spyOn(service, "getById").mockImplementationOnce((id, context) => {
      owner = context?.get(BOUND_AUTH_CREDENTIALS);
      localStorage.setItem(storageKey, replacedToken);
      return getById(id, context);
    });
    view.send("201");
    const sent = http.match(r => r.url.endsWith("/cash-registers/201"));
    expect(sent.map(read => read.request.headers.get('X-Inktoy-Session'))).toEqual([]);
    expect(owner).toEqual({ sessionId: expect.any(String) });
    expect(view.page.lookupInvalidated).toBe(true);
    expect(view.page.activeLookupId).toBeNull();
    expect(view.page.errorMessage).toBe("");
  });

  it.each(["success", "error"] as const)("discards %s received after a silent session change before render", (result) => {
    const view = mount();
    view.send("201");
    const read = expectGet(201);
    localStorage.setItem(storageKey, replacedToken);
    expect(read.cancelled).toBe(false);
    if (result === "success") read.flush({ ...closedCash, id: 201 });
    else reject(read);
    expect(view.page.lookupInvalidated).toBe(true);
    expect(view.page.activeLookupId).toBeNull();
    expect(view.page.lookupSession).toBeNull();
    expect(view.page.lookupError).toContain("La sesión cambió");
    expect(view.page.errorMessage).toBe("");
  });

  it.each(["render", "focus"] as const)("clears already visible data on the next %s boundary", (boundary) => {
    const view = mount();
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    expectResult(view, 201);
    localStorage.setItem(storageKey, replacedToken);
    expect(view.panel.querySelector(".lookup-grid")).not.toBeNull();
    if (boundary === "focus") {
      window.dispatchEvent(new Event("focus"));
      expect(view.page.lookupSession).toBeNull();
    } else {
      view.field.dispatchEvent(new Event("input", { bubbles: true }));
    }
    view.render();
    expect(view.panel.querySelector(".lookup-grid")).toBeNull();
    expect(view.panel.querySelector(".technical-details")).toBeNull();
    expect(view.page.lookupInvalidated).toBe(true);
    expect(view.page.currentSession).toEqual(openCash);
  });

  it("clears visible lookup data after logout inside Angular without a manual render", async () => {
    const view = mount();
    view.send("201");
    expectGet(201).flush({ ...closedCash, id: 201 });
    view.fixture.autoDetectChanges();
    await view.fixture.whenStable();
    expect(view.panel.querySelector(".lookup-grid")?.textContent).toContain("Caja #201");
    view.fixture.ngZone!.run(() => TestBed.inject(AuthService).logout());
    await view.fixture.whenStable();
    expect(view.panel.querySelector(".lookup-grid")).toBeNull();
    expect(view.panel.textContent).toContain("Vuelve a abrir esta vista.");
  });

  it.each([false, true])("processes native cross-document storage with pending=%s", async (pending) => {
    const view = mount();
    view.send("201");
    const read = expectGet(201);
    if (!pending) {
      read.flush({ ...closedCash, id: 201 });
      expectResult(view, 201);
    }
    const frame = document.createElement("iframe");
    const loaded = new Promise<void>(resolve => frame.addEventListener("load", () => resolve(), { once: true }));
    document.body.append(frame);
    let listener: ((event: StorageEvent) => void) | undefined;
    try {
      await loaded;
      expect(frame.contentDocument).not.toBe(document);
      const eventSeen = new Promise<StorageEvent>(resolve => {
        listener = event => {
          if (event.key === storageKey && event.newValue === replacedToken) resolve(event);
        };
        window.addEventListener("storage", listener);
      });
      frame.contentWindow!.localStorage.setItem(storageKey, replacedToken);
      const event = await eventSeen;
      expect(event.isTrusted).toBe(true);
      expect(event.storageArea).toBe(localStorage);
      expect(event.oldValue).toBe(ownerToken);
      expect(view.page.lookupSession).toBeNull();
      expect(view.page.lookupInvalidated).toBe(true);
      if (pending) expect(read.cancelled).toBe(true);
      view.render();
      expect(view.panel.querySelector(".lookup-grid")).toBeNull();
      expect(view.panel.textContent).toContain("Vuelve a abrir esta vista.");
    } finally {
      if (listener) window.removeEventListener("storage", listener);
      frame.remove();
    }
  });

  it("releases the lookup focus and storage observers on destruction", () => {
    const view = mount();
    const readToken = vi.spyOn(TestBed.inject(AuthService), "getSessionId");
    window.dispatchEvent(new Event("focus"));
    expect(readToken).toHaveBeenCalled();
    view.fixture.destroy();
    readToken.mockClear();
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new StorageEvent("storage"));
    expect(readToken).not.toHaveBeenCalled();
  });
});
