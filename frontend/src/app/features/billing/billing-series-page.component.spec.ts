import '../../core/auth/testing/csrf-contract';
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpErrorResponse, provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { EMPTY, Observable, of, throwError } from "rxjs";

import { AuthService } from "../../core/auth/auth.service";
import { createAuthDouble } from "../../core/auth/testing/auth-double";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { BillingSeriesPageComponent } from "./billing-series-page.component";
import {
  BillingSeriesRequest,
  BillingSeriesResponse,
} from "./data/billing.models";
import { BillingSeriesService } from "./data/billing-series.service";

class FakeConfirmDialogService {
  confirmCount = 0;

  confirm(): Promise<boolean> {
    this.confirmCount += 1;
    return Promise.resolve(true);
  }
}

class FakeBillingSeriesService {
  listCount = 0;
  updateCalls: Array<{
    id: number;
    payload: BillingSeriesRequest;
    ifMatch: string;
  }> = [];
  deactivateCalls: Array<{ id: number; ifMatch: string }> = [];
  updateErrorStatus: number | null = null;
  deactivateErrorStatus: number | null = null;

  constructor(private readonly rows: BillingSeriesResponse[]) {}

  list(): Observable<BillingSeriesResponse[]> {
    this.listCount += 1;
    return of(this.rows);
  }

  create() {
    return of(this.rows[0]);
  }

  update(id: number, payload: BillingSeriesRequest, ifMatch: string) {
    this.updateCalls.push({ id, payload, ifMatch });
    if (this.updateErrorStatus !== null) {
      return this.errorResponse(this.updateErrorStatus);
    }
    return of({ body: this.rows[0], etag: '"billing-series-7-v4"' });
  }

  deactivate(id: number, ifMatch: string) {
    this.deactivateCalls.push({ id, ifMatch });
    if (this.deactivateErrorStatus !== null) {
      return this.errorResponse(this.deactivateErrorStatus);
    }
    return of({ body: null, etag: '"billing-series-7-v4"' });
  }

  concurrencyToken(series: BillingSeriesResponse): string {
    return `"billing-series-${series.id}-v${series.version}"`;
  }

  private errorResponse(status: number) {
    const message = status === 409
      ? "Ya existe una serie activa"
      : status === 400
        ? "If-Match inválido"
        : status === 428
          ? "El header If-Match es obligatorio"
          : "stale series";
    return throwError(() => new HttpErrorResponse({
      status,
      error: { message },
    }));
  }
}

describe("BillingSeriesPageComponent concurrency failures", () => {
  let fixture: ComponentFixture<BillingSeriesPageComponent>;
  let component: BillingSeriesPageComponent;
  let seriesService: FakeBillingSeriesService;

  const activeSeries: BillingSeriesResponse = {
    id: 7,
    version: 3,
    documentType: "RECEIPT",
    series: "B001",
    currentNumber: 12,
    environment: "LOCAL",
    active: true,
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  };
  const inactiveSeries: BillingSeriesResponse = {
    ...activeSeries,
    id: 8,
    series: "B002",
    active: false,
  };

  beforeEach(async () => {
    seriesService = new FakeBillingSeriesService([activeSeries, inactiveSeries]);

    await TestBed.configureTestingModule({
      imports: [BillingSeriesPageComponent],
      providers: [
        {
          provide: AuthService,
          useValue: createAuthDouble({
            credentialChanges$: EMPTY,
            getSessionId: () => "synthetic-series-admin",
            me: () => of({ id: "1", username: "admin", email: "admin@example.test", roles: ["ADMIN"] }),
          }),
        },
        { provide: BillingSeriesService, useValue: seriesService },
        {
          provide: ConfirmDialogService,
          useValue: new FakeConfirmDialogService(),
        },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(BillingSeriesPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
  });

  for (const status of [412, 428]) {
    it(`handles ${status} on update with one mutation and one reload`, async () => {
      seriesService.updateErrorStatus = status;
      component.edit(activeSeries);
      component.form.patchValue({ currentNumber: 15 });

      await component.submit();

      expect(seriesService.updateCalls.length).toBe(1);
      expect(seriesService.listCount).toBe(2);
      expect(component.loading).toBe(false);
      expect(component.successMessage).toBe("");
      expect(component.showForm).toBe(false);
      expect(component.editingId).toBeNull();
      expect(component.editingContext).toBeNull();
      expectConcurrencyMessage(status);
    });

    it(`handles ${status} on reactivate without retry or optimistic success`, async () => {
      seriesService.updateErrorStatus = status;

      await component.activate(inactiveSeries);

      expect(seriesService.updateCalls.length).toBe(1);
      expect(seriesService.listCount).toBe(2);
      expect(component.loading).toBe(false);
      expect(component.successMessage).toBe("");
      expect(component.errorMessage).not.toBe("");
      expectConcurrencyMessage(status);
    });

    it(`handles ${status} on deactivate without retry or optimistic success`, async () => {
      seriesService.deactivateErrorStatus = status;

      await component.deactivate(activeSeries);

      expect(seriesService.deactivateCalls.length).toBe(1);
      expect(seriesService.listCount).toBe(2);
      expect(component.loading).toBe(false);
      expect(component.successMessage).toBe("");
      expect(component.errorMessage).not.toBe("");
      expectConcurrencyMessage(status);
    });
  }

  for (const scenario of [
    { status: 400, expected: "Solicitud invalida" },
    { status: 409, expected: "Conflicto operativo" },
  ]) {
    it(`keeps ${scenario.status} separate from stale precondition handling`, async () => {
      seriesService.updateErrorStatus = scenario.status;
      component.edit(activeSeries);
      component.form.patchValue({ currentNumber: 15 });

      await component.submit();

      expect(seriesService.updateCalls.length).toBe(1);
      expect(seriesService.listCount).toBe(1);
      expect(component.loading).toBe(false);
      expect(component.successMessage).toBe("");
      expect(component.showForm).toBe(true);
      expect(component.errorMessage).toContain(scenario.expected);
      expect(component.errorMessage).not.toContain(
        "No se pudo verificar la versión vigente",
      );
      expect(component.errorMessage).not.toContain(
        "modificada por otro usuario",
      );
    });
  }

  function expectConcurrencyMessage(status: number): void {
    if (status === 428) {
      expect(component.errorMessage).toContain(
        "No se pudo verificar la versión vigente",
      );
      return;
    }
    expect(component.errorMessage).toContain("modificada por otro usuario");
  }
});

describe("BillingSeriesPageComponent fiscal intent with real HTTP boundaries", () => {
  const active: BillingSeriesResponse = {
    id: 7, version: 3, documentType: "RECEIPT", series: "B001", currentNumber: 12,
    environment: "LOCAL", active: true, createdAt: "", updatedAt: "",
  };
  const historical: BillingSeriesResponse = { ...active, id: 8, series: "B002", active: false };
  const rows = [active, historical];
  const storageKey = 'erp_pos_session:localhost';
  const owner = "synthetic-fiscal-owner";
  const replacement = "synthetic-fiscal-replacement";
  const admin = { id: "1", username: "qa-admin", email: "admin@example.test", roles: ["ADMIN"] };
  let fixture: ComponentFixture<BillingSeriesPageComponent>;
  let page: BillingSeriesPageComponent;
  let http: HttpTestingController;
  let dialog: ConfirmDialogService;

  beforeEach(() => {
    localStorage.setItem(storageKey, owner);
    TestBed.configureTestingModule({
      imports: [BillingSeriesPageComponent],
      providers: [provideHttpClient(withXhr(), withInterceptors([jwtInterceptor])), provideHttpClientTesting()],
    });
    fixture = TestBed.createComponent(BillingSeriesPageComponent);
    page = fixture.componentInstance;
    http = TestBed.inject(HttpTestingController);
    dialog = TestBed.inject(ConfirmDialogService);
  });

  afterEach(() => {
    fixture.destroy();
    localStorage.removeItem(storageKey);
    http.verify();
  });

  function request(method: string, path: string) {
    const pending = http.expectOne(req => req.method === method && req.url.endsWith(path));
    expect(pending.request.headers.get('X-Inktoy-Session') === owner).toBe(true);
    return pending;
  }

  function profile() {
    return request("GET", "/auth/me");
  }

  function list() {
    return request("GET", "/billing/series");
  }

  function withoutWritesOrReads() {
    http.expectNone(req => req.url.includes("/billing/series") || req.url.endsWith("/auth/me"));
  }

  function start() {
    fixture.detectChanges();
    profile().flush(admin);
    list().flush(rows);
  }

  function reopenAfterVerification(updated = rows) {
    const auth = TestBed.inject(AuthService);
    expect(auth.session().phase).toBe("reconnecting");
    fixture.destroy();
    auth.requireVerification();
    fixture = TestBed.createComponent(BillingSeriesPageComponent);
    page = fixture.componentInstance;
    fixture.detectChanges();
    profile().flush(admin);
    list().flush(updated);
  }

  function prepareCreate(isActive: boolean, series = "B003") {
    page.openCreateForm();
    page.form.patchValue({ series, active: isActive });
  }

  async function accept() {
    expect(dialog.currentState?.open).toBe(true);
    dialog.confirmAction();
    await Promise.resolve();
  }

  function deliverStorageChange(newValue: string | null) {
    window.dispatchEvent(new StorageEvent("storage", { key: storageKey, newValue, storageArea: localStorage }));
  }

  for (const kind of ["create active", "create inactive", "update active", "update inactive", "activate", "deactivate"] as const) {
    it("commits once with the exact fiscal content and owner: " + kind, async () => {
      start();
      const creating = kind.startsWith("create");
      const activating = kind === "activate";
      const deactivating = kind === "deactivate";
      const target = activating ? historical : active;
      const isActive = kind !== "create inactive" && kind !== "update inactive";
      if (creating) prepareCreate(isActive);
      else if (!activating && !deactivating) {
        page.edit(target);
        page.form.patchValue({ active: isActive, currentNumber: 15 });
      }
      const run = () => activating ? page.activate(target) : deactivating ? page.deactivate(target) : page.submit();
      const pending = run();
      void run();
      void page.deactivate(active);
      if (isActive) {
        expect(dialog.currentState?.description).toContain(creating ? "B003" : target.series);
        await accept();
      } else expect(dialog.currentState).toBeNull();
      profile().flush(admin);
      const response = request(creating ? "POST" : deactivating ? "DELETE" : "PUT",
        creating ? "/billing/series" : "/billing/series/" + target.id);
      expect(response.request.headers.get("If-Match")).toBe(creating ? null :
        '"billing-series-' + target.id + '-v3"');
      const payload: BillingSeriesRequest = {
        documentType: "RECEIPT", series: creating ? "B003" : target.series,
        environment: "LOCAL", currentNumber: creating ? 1 : activating ? 12 : 15, active: isActive,
      };
      expect(response.request.body).toStrictEqual(deactivating ? null : payload);
      expect(page.successMessage).toBe("");
      void run();
      if (deactivating) {
        response.flush(null, { status: 204, statusText: "No Content", headers: { ETag: '"billing-series-7-v4"' } });
      } else {
        response.flush({ ...target, ...payload, id: creating ? 9 : target.id, version: 4 },
          { headers: { ETag: '"billing-series-' + (creating ? 9 : target.id) + '-v4"' } });
      }
      await pending;
      list().flush(rows);
      expect(page.successMessage).toContain(payload.series);
      expect(page.showForm).toBe(false);
      withoutWritesOrReads();
    });
  }

  for (const change of [
    "create to edit", "edit to other row", "close and reopen", "type", "environment",
    "correlativo", "active", "edit and revert", "silent edit", "row version", "row removed",
  ]) {
    it("invalidates before dispatch when the confirmed draft changes: " + change, async () => {
      start();
      const creating = change === "create to edit" || change === "close and reopen";
      if (creating) prepareCreate(true);
      else page.edit(active);
      const pending = page.submit();
      switch (change) {
        case "create to edit": case "edit to other row": page.edit(historical); break;
        case "close and reopen": page.closeForm(); prepareCreate(true); break;
        case "type": page.form.patchValue({ documentType: "INVOICE", series: "F002" }); break;
        case "environment": page.form.patchValue({ environment: "BETA" }); break;
        case "correlativo": page.form.patchValue({ currentNumber: 80 }); break;
        case "active": page.form.patchValue({ active: false }); break;
        case "edit and revert":
          page.form.patchValue({ currentNumber: 80 });
          page.form.patchValue({ currentNumber: active.currentNumber });
          break;
        case "silent edit": page.form.patchValue({ currentNumber: 80 }, { emitEvent: false }); break;
        case "row version": page.seriesRows = [{ ...active, version: 4 }, historical]; break;
        case "row removed": page.seriesRows = [historical]; break;
      }
      await accept();
      withoutWritesOrReads();
      await pending;
      expect(page.errorMessage).toContain("ya no es válida");
      withoutWritesOrReads();
    });
  }

  it("checks for a revised row again after the permission response", async () => {
    start();
    const pending = page.activate(historical);
    await accept();
    const get = profile();
    page.seriesRows = [active, { ...historical, version: 4, currentNumber: 50 }];
    get.flush(admin);
    await pending;
    expect(page.errorMessage).toContain("ya no es válida");
    withoutWritesOrReads();
  });

  it("cancels without dispatch and allows a separate valid intent", async () => {
    start();
    prepareCreate(true);
    const pending = page.submit();
    dialog.cancel();
    await pending;
    expect(page.form.controls.series.value).toBe("B003");
    withoutWritesOrReads();
    const next = page.deactivate(active);
    await accept();
    profile().flush(admin);
    request("DELETE", "/billing/series/7").flush(null, { status: 204, statusText: "No Content" });
    await next;
    list().flush(rows);
  });

  for (const kind of ["activation", "deactivation", "active submit", "inactive submit"] as const) {
    it("cancels the stale owner before writing: " + kind, async () => {
      start();
      let pending: Promise<void>;
      if (kind === "activation") pending = page.activate(historical);
      else if (kind === "deactivation") pending = page.deactivate(active);
      else {
        prepareCreate(kind === "active submit");
        pending = page.submit();
      }
      if (kind === "inactive submit") {
        const preflight = profile();
        localStorage.setItem(storageKey, replacement);
        preflight.flush(admin);
      } else {
        localStorage.setItem(storageKey, replacement);
        await accept();
      }
      await pending;
      expect(page.seriesRows).toEqual([]);
      expect(page.canManage).toBe(false);
      withoutWritesOrReads();
    });
  }

  for (const event of ["logout", "unreadable", "cross-document A-B-A", "credential replacement at transport"]) {
    it("retires the session on " + event, async () => {
      start();
      const pending = page.activate(historical);
      if (event === "logout") {
        TestBed.inject(AuthService).logout();
      } else if (event === "unreadable") {
        vi.spyOn(TestBed.inject(AuthService), "getSessionId").mockImplementation(() => { throw new Error("unreadable"); });
      } else if (event === "cross-document A-B-A") {
        deliverStorageChange(replacement);
        deliverStorageChange(owner);
      } else {
        const service = TestBed.inject(BillingSeriesService);
        const update = service.update.bind(service);
        vi.spyOn(service, "update").mockImplementation((...args) => {
          localStorage.setItem(storageKey, replacement);
          return update(...args);
        });
      }
      await accept();
      if (event === "credential replacement at transport") profile().flush(admin);
      withoutWritesOrReads();
      await pending;
      expect(page.permissionMessage).toContain("sesión");
      expect(page.seriesRows).toEqual([]);
      expect(page.canManage).toBe(false);
      withoutWritesOrReads();
    });
  }

  it("fails closed for an absent or malformed initial credential", () => {
    for (const credential of [null, " leading-whitespace"]) {
      if (credential === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, credential);
      const isolated = TestBed.createComponent(BillingSeriesPageComponent);
      isolated.detectChanges();
      expect(isolated.componentInstance.canManage).toBe(false);
      expect(isolated.componentInstance.permissionMessage).toContain("sesión");
      isolated.destroy();
    }
    withoutWritesOrReads();
  });

  it("does not read the list for a role denied by the initial profile", () => {
    fixture.detectChanges();
    profile().flush({ ...admin, roles: ["CAJERO"] });
    expect(page.canManage).toBe(false);
    expect(page.permissionMessage).toContain("Solo ADMIN");
    withoutWritesOrReads();
  });

  it("revokes the current view when the immediate permission check denies ADMIN", async () => {
    start();
    prepareCreate(false);
    const pending = page.submit();
    profile().flush({ ...admin, roles: ["SUPERVISOR"] });
    withoutWritesOrReads();
    await pending;
    expect(page.canManage).toBe(false);
    expect(page.showForm).toBe(false);
    expect(page.seriesRows).toEqual([]);
    expect(page.permissionMessage).toContain("permiso");
    withoutWritesOrReads();
  });

  it("does not write or discard the draft when the permission lookup fails before dispatch", async () => {
    start();
    prepareCreate(false);
    const pending = page.submit();
    profile().flush({}, { status: 503, statusText: "Unavailable" });
    await pending;
    withoutWritesOrReads();
    reopenAfterVerification();
    expect(page.showForm).toBe(true);
    expect(page.form.controls.series.value).toBe("B003");
    withoutWritesOrReads();
  });

  it("retires the view after the permission lookup rejects the credential", async () => {
    start();
    prepareCreate(false);
    const pending = page.submit();
    profile().flush({}, { status: 403, statusText: "Forbidden" });
    await pending;
    expect(page.canManage).toBe(false);
    expect(page.seriesRows).toEqual([]);
    expect(page.permissionMessage).toContain("sesión");
    expect(TestBed.inject(AuthService).getBinding()).toBe(owner);
    withoutWritesOrReads();
  });

  it("keeps fiscal validation and dispatches no request for a malformed series", async () => {
    start();
    prepareCreate(false, "F900");
    await page.submit();
    expect(page.form.controls.series.touched).toBe(true);
    expect(page.seriesPatternInvalid()).toBe(true);
    withoutWritesOrReads();
  });

  for (const phase of ["initial profile", "list", "dialog", "permission", "dispatched write"] as const) {
    it("disposes only its own work on destruction during " + phase, async () => {
      fixture.detectChanges();
      const identity = profile();
      if (phase === "initial profile") {
        fixture.destroy();
        expect(identity.cancelled).toBe(true);
        withoutWritesOrReads();
        return;
      }
      identity.flush(admin);
      const initialList = list();
      if (phase === "list") {
        fixture.destroy();
        expect(initialList.cancelled).toBe(true);
        withoutWritesOrReads();
        return;
      }
      initialList.flush(rows);
      const pending = page.deactivate(active);
      if (phase === "dialog") {
        fixture.destroy();
        await accept();
      } else {
        await accept();
        const permission = profile();
        if (phase === "permission") {
          fixture.destroy();
          expect(permission.cancelled).toBe(true);
        } else {
          permission.flush(admin);
          const write = request("DELETE", "/billing/series/7");
          fixture.destroy();
          expect(write.cancelled).toBe(true);
        }
      }
      await pending;
      withoutWritesOrReads();
      const other = dialog.confirm({
        title: "Otra vista", description: "", confirmText: "Sí", cancelText: "No", variant: "info",
      });
      dialog.confirmAction();
      expect(await other).toBe(true);
    });
  }

  it("drops old profile and list results and the next instance owns its own session", () => {
    fixture.detectChanges();
    profile().flush(admin);
    const listA = list();
    localStorage.setItem(storageKey, replacement);
    deliverStorageChange(replacement);
    expect(listA.cancelled).toBe(true);
    expect(page.seriesRows).toEqual([]);
    fixture.destroy();
    fixture = TestBed.createComponent(BillingSeriesPageComponent);
    fixture.detectChanges();
    const profileB = http.expectOne(req => req.url.endsWith("/auth/me"));
    expect(profileB.request.headers.get('X-Inktoy-Session') === replacement).toBe(true);
    profileB.flush({ ...admin, id: "2" });
    http.expectOne(req => req.url.endsWith("/billing/series")).flush([historical]);
    expect(fixture.componentInstance.seriesRows).toEqual([historical]);
  });

  for (const outcome of [200, 412, 428, 409, 503]) {
    it("preserves the later editor through the earlier result " + outcome, async () => {
      start();
      page.edit(active);
      page.form.patchValue({ currentNumber: 15 });
      const pending = page.submit();
      await accept();
      profile().flush(admin);
      const write = request("PUT", "/billing/series/7");
      page.edit(historical);
      page.form.patchValue({ currentNumber: 33 });
      if (outcome === 200) write.flush({ ...active, currentNumber: 15, version: 4 });
      else write.flush({ message: "El proximo correlativo es invalido" }, { status: outcome, statusText: "Synthetic" });
      await pending;
      if (outcome === 503) reopenAfterVerification([active, { ...historical, version: 4 }]);
      else if (outcome !== 409) list().flush([active, { ...historical, version: 4 }]);
      expect(page.showForm).toBe(true);
      expect(page.editingId).toBe(8);
      expect(page.form.controls.currentNumber.value).toBe(33);
      if (outcome === 200) expect(page.successMessage).toContain("quedó sin enviar");
      if (outcome === 409) expect(page.errorMessage).toContain("proximo correlativo no es valido");
      if (outcome !== 409) {
        await page.submit();
        expect(page.errorMessage).toContain("ya no es válida");
      }
      withoutWritesOrReads();
    });
  }

  it("preserves changes observed and then reverted after dispatch", async () => {
    start();
    prepareCreate(false);
    const pending = page.submit();
    profile().flush(admin);
    const post = request("POST", "/billing/series");
    page.form.patchValue({ currentNumber: 30 });
    page.form.patchValue({ currentNumber: 1 });
    post.flush({ ...active, id: 9, active: false, series: "B003", currentNumber: 1 });
    await pending;
    list().flush(rows);
    expect(page.showForm).toBe(true);
    expect(page.successMessage).toContain("quedó sin enviar");
  });

  for (const operation of ["update", "reactivate", "deactivate"]) {
    for (const status of [412, 428]) {
      it("preserves exact If-Match and reloads once with no retry for " + operation + " " + status, async () => {
        start();
        if (operation === "update") page.edit(active);
        const pending = operation === "update" ? page.submit()
          : operation === "reactivate" ? page.activate(historical) : page.deactivate(active);
        await accept();
        profile().flush(admin);
        const method = operation === "deactivate" ? "DELETE" : "PUT";
        const id = operation === "reactivate" ? 8 : 7;
        const write = request(method, "/billing/series/" + id);
        expect(write.request.headers.get("If-Match")).toBe('"billing-series-' + id + '-v3"');
        write.flush({}, { status, statusText: "Precondition" });
        await pending;
        list().flush(rows.map(row => ({ ...row, version: 4 })));
        expect(page.successMessage).toBe("");
        expect(page.errorMessage).toContain(status === 412 ? "modificada por otro usuario" : "verificar la versión vigente");
        withoutWritesOrReads();
      });
    }
  }

  for (const failure of ["network", "timeout", "server", "invalid body"] as const) {
    it("reviews uncertain creation without resending and warns on the same fiscal key: " + failure, async () => {
      start();
      prepareCreate(false);
      const pending = page.submit();
      profile().flush(admin);
      const write = request("POST", "/billing/series");
      if (failure === "network" || failure === "timeout") write.error(new ProgressEvent(failure === "network" ? "error" : "timeout"));
      else if (failure === "server") write.flush({}, { status: 503, statusText: "Unavailable" });
      else write.flush({ version: 7 }, { status: 201, statusText: "Created" });
      await pending;
      if (failure === "invalid body") {
        list().flush(rows);
        expect(page.errorMessage).toContain("No se pudo comprobar");
      } else {
        withoutWritesOrReads();
        reopenAfterVerification();
      }
      expect(page.successMessage).toBe("");
      withoutWritesOrReads();

      page.form.patchValue({ currentNumber: 32 });
      const overlap = page.submit();
      expect(dialog.currentState?.confirmText).toBe("Confirmar nuevo intento");
      dialog.cancel();
      await overlap;
      withoutWritesOrReads();

      prepareCreate(false, "B005");
      const other = page.submit();
      expect(dialog.currentState).toBeNull();
      profile().flush(admin);
      request("POST", "/billing/series").flush({ ...active, id: 11, active: false, series: "B005", currentNumber: 1 });
      await other;
      list().flush(rows);
      prepareCreate(false);
      const again = page.submit();
      expect(dialog.currentState?.confirmText).toBe("Confirmar nuevo intento");
      dialog.cancel();
      await again;
      withoutWritesOrReads();
    });
  }

  it("warns by resource despite a refreshed version and writes only after explicit acceptance", async () => {
    start();
    const pending = page.activate(historical);
    await accept();
    profile().flush(admin);
    request("PUT", "/billing/series/8").flush({}, { status: 504, statusText: "Gateway Timeout" });
    await pending;
    const current = { ...historical, version: 4, currentNumber: 41 };
    reopenAfterVerification([active, current]);
    withoutWritesOrReads();
    const again = page.activate(current);
    expect(dialog.currentState?.confirmText).toBe("Confirmar nuevo intento");
    withoutWritesOrReads();
    await accept();
    profile().flush(admin);
    const write = request("PUT", "/billing/series/8");
    expect(write.request.headers.get("If-Match")).toBe('"billing-series-8-v4"');
    write.flush({ ...current, active: true, version: 5 });
    await again;
    list().flush([active, { ...current, active: true, version: 5 }]);
    withoutWritesOrReads();
  });

  it.each([204, 412, 503])("discards the old write result and reload after an actor change (%s)", async (status) => {
    start();
    const pending = page.deactivate(active);
    await accept();
    profile().flush(admin);
    const write = request("DELETE", "/billing/series/7");
    localStorage.setItem(storageKey, replacement);
    write.flush(null, { status, statusText: "Synthetic outcome" });
    await pending;
    expect(page.successMessage).toBe("");
    expect(page.errorMessage).toBe("");
    expect(page.seriesRows).toEqual([]);
    withoutWritesOrReads();
  });
});
