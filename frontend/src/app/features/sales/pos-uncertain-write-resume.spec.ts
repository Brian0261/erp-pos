import { coordinatedRequest } from "../../core/auth/testing/coordinated-request";
import { HttpRequest, provideHttpClient, withInterceptors, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { firstValueFrom, of } from "rxjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { jwtInterceptor } from "../../core/interceptors/jwt.interceptor";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { BillingSeriesService } from "../billing/data/billing-series.service";
import { WarehouseService } from "../inventory/data/warehouse.service";
import { CashRegisterService } from "./data/cash-register.service";
import { PrepareSaleOperationRequest, SaleOperation } from "./data/sale-operations.service";
import { preparedOperation } from "./testing/sale-operation-double";
import { PosPageComponent } from "./pos-page.component";

// SEC-SESSION-1B G2: the real AuthService and interceptor govern a lost sale response in the POS.
const storageKey = 'erp_pos_session:localhost';
const draftKey = "erp_pos_sales_draft_v1";
const bearer = "synthetic-pos-resume-credential";
const owner = { id: "qa-resume-owner", username: "qa", email: "qa@example.test", roles: ["CAJERO"] };

describe("POS legitimate resume after a lost sale response with the real session owner", () => {
  let fixture: ReturnType<typeof TestBed.createComponent<PosPageComponent>>;
  let page: PosPageComponent;
  let http: HttpTestingController;
  let auth: AuthService;
  let preparation: PrepareSaleOperationRequest;
  let dispatched: string[];
  let savedStorage: string | null;

  const settle = async () => {
    fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await fixture.whenStable();
    fixture.changeDetectorRef.markForCheck(); fixture.detectChanges();
  };
  const isMe = (request: HttpRequest<unknown>) => request.url.endsWith("/auth/me");
  const flushProfile = async () => {
    for (const request of http.match(isMe)) if (!request.cancelled) request.flush(owner);
    await settle();
  };
  const posts = () => dispatched.filter(entry => entry.startsWith("POST") && !entry.includes("/auth/"));
  const serverResult = (): SaleOperation => ({ ...preparedOperation(preparation), state: "COMPLETED", command: null,
    saleId: 77, documentId: null, documentStatus: null, receiptState: "NOT_REQUIRED" });

  beforeEach(async () => {
    savedStorage = localStorage.getItem(storageKey);
    localStorage.removeItem(storageKey);
    sessionStorage.removeItem(draftKey);
    dispatched = [];
    await TestBed.configureTestingModule({ imports: [PosPageComponent], providers: [
      provideZonelessChangeDetection(), provideRouter([]),
      provideHttpClient(withXhr(), withInterceptors([(request, next) => { dispatched.push(`${request.method} ${request.url}`); return next(request); }, jwtInterceptor])),
      provideHttpClientTesting(),
      { provide: WarehouseService, useValue: { list: () => of([{ id: 1, code: "QA", name: "Synthetic", active: true }]) } },
      { provide: CashRegisterService, useValue: { current: () => of({ id: 7, status: "OPEN" }) } },
      { provide: BillingSeriesService, useValue: { list: () => of([]) } },
      { provide: ConfirmDialogService, useValue: { confirm: () => Promise.resolve(true) } },
    ] }).compileComponents();
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
    const login = firstValueFrom(auth.login({ usernameOrEmail: "qa", password: "synthetic" }));
    (await coordinatedRequest(http, request => request.url.endsWith("/auth/login")))
      .flush({ bindingId: bearer, csrfToken: 'synthetic-csrf-token-0001' });
    await login;
    fixture = TestBed.createComponent(PosPageComponent);
    page = fixture.componentInstance;
    fixture.changeDetectorRef.markForCheck(); fixture.detectChanges();
    await flushProfile();
    page.cart = [{ productId: 101, sku: "QA", barcode: null, name: "Synthetic", salePrice: 10, stockAvailable: 10,
      quantity: 1, discountAmount: 0, quantityPolicy: "WHOLE" }];
    page.payments = [{ paymentMethod: "CASH", amount: 10, reference: "QA" }];
  });

  afterEach(() => {
    try {
      http.verify();
    } finally {
      fixture.destroy();
      sessionStorage.removeItem(draftKey);
      TestBed.resetTestingModule();
      if (savedStorage === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, savedStorage);
    }
  });

  async function loseSaleResponse() {
    page.finalizeSale(); await settle(); await flushProfile();
    const prepare = http.expectOne(request => request.url.endsWith("/sales/operations") && request.method === "POST");
    preparation = prepare.request.body as PrepareSaleOperationRequest;
    prepare.flush(preparedOperation(preparation));
    await settle();
    http.expectOne(request => request.url.endsWith("/sales") && request.method === "POST").error(new ProgressEvent("error"));
    await settle();
  }

  it.each(["the POS explicit check", "the shell reactivation"])("keeps owner, cash, amount, durable id and idempotency through %s", async route => {
    await loseSaleResponse();
    const instance = auth.getSessionId();
    expect(auth.session()).toMatchObject({ phase: "reconnecting", reason: "uncertain" });
    expect(page.pendingSaleRequest?.operationId).toBe(preparation.operationId);
    expect(sessionStorage.getItem(draftKey)).toContain(preparation.operationId);
    expect(sessionStorage.getItem(draftKey)).not.toContain(bearer);
    expect(posts()).toHaveLength(2);

    if (route === "the shell reactivation") {
      auth.resumeAfterUncertainWrite();
      await flushProfile();
      expect(auth.session().phase).toBe("active");
    }
    page.finalizeSale(); await settle();
    // The explicit check verifies the owner first: neither a lookup nor a write is admitted before that.
    http.expectNone(request => request.url.includes("/sales/operations/") || request.method !== "GET");
    await flushProfile();
    const lookup = http.expectOne(request => request.method === "GET" && request.url.includes(`/sales/operations/${preparation.operationId}`));
    expect(lookup.request.headers.get('X-Inktoy-Session')).toBe(bearer);
    lookup.flush(serverResult()); await settle();

    expect(auth.getSessionId()).toBe(instance);
    expect(auth.getVerifiedActorId()).toBe(owner.id);
    // The confirmed result is shown, but the purchase is only released by the explicit final action.
    expect(page.visibleRecoveryResult).toMatchObject({ saleId: 77, operationId: preparation.operationId, owner: owner.id });
    expect(page.cart).toHaveLength(1);
    expect(posts()).toHaveLength(2);
    expect(dispatched.filter(entry => entry.startsWith("POST") && entry.endsWith("/sales/operations"))).toHaveLength(1);
    http.expectNone(request => request.method !== "GET");
  });

  it("never dispatches a new write or a lookup while the owner is unverified, nor replays after reactivation", async () => {
    await loseSaleResponse();
    page.finalizeSale(); await settle();
    http.expectNone(request => request.url.includes("/sales/operations/") || request.method !== "GET");
    expect(page.pendingSaleRequest?.operationId).toBe(preparation.operationId);
    expect(posts()).toHaveLength(2);

    // The verification of another actor must not reopen the operation of the original owner.
    for (const request of http.match(isMe)) if (!request.cancelled) request.flush({ ...owner, id: "qa-resume-other" });
    await settle();
    http.expectNone(request => request.url.includes("/sales/operations/") || request.method !== "GET");
    expect(page.pendingSaleRequest?.operationId).toBe(preparation.operationId);
    expect(sessionStorage.getItem(draftKey)).toContain(preparation.operationId);
    expect(posts()).toHaveLength(2);
    // A verification read still in flight is not the subject: only a write or a lookup would break the guarantee.
    http.match(isMe);
  });
});
