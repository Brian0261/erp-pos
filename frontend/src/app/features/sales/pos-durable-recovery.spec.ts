import { afterEach, beforeEach, describe, expect, it, vi, type Mocked, type MockInstance } from "vitest";
import { HttpContext, HttpErrorResponse, provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { NgZone, provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { EMPTY, of, Subject, throwError } from "rxjs";
import { AuthService } from "../../core/auth/auth.service";
import { createMockedAuthDouble, type MockedAuthDouble } from "../../core/auth/testing/auth-double";
import { BOUND_AUTH_CREDENTIALS, BoundAuthSessionError } from "../../core/auth/bound-auth-context";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { BillingSeriesService } from "../billing/data/billing-series.service";
import { ElectronicDocumentService } from "../billing/data/electronic-document.service";
import { WarehouseService } from "../inventory/data/warehouse.service";
import { CashRegisterService } from "./data/cash-register.service";
import { PosService } from "./data/pos.service";
import { PosStateService } from "./data/pos-state.service";
import { SaleOperation, SaleOperationsService } from "./data/sale-operations.service";
import { SalesService } from "./data/sales.service";
import { CashRegisterResponse, SaleResponse } from "./data/sales.models";
import { PosPageComponent } from "./pos-page.component";
import { createOperationDouble, preparedOperation } from "./testing/sale-operation-double";
import { fiscalIssuanceProvider } from "../billing/testing/fiscal-issuance-double";

describe("A durable POS recovery", () => {
  let fixture: ReturnType<typeof TestBed.createComponent<PosPageComponent>>, page: PosPageComponent;
  let operations: ReturnType<typeof createOperationDouble>;
  let sales: Mocked<Pick<SalesService, "create" | "getById">>;
  let auth: MockedAuthDouble;
  let documents: Mocked<Pick<ElectronicDocumentService, "createFromSale" | "listBySaleId" | "generateXml" | "sign" | "send">>;
  let confirm: Mocked<Pick<ConfirmDialogService, "confirm">>;
  let http: HttpTestingController;
  let cashApi: { current: () => unknown; getById: MockInstance<CashRegisterService["getById"]> };
  let token: string | null;
  let interval: MockInstance<typeof window.setInterval>;
  let clearedInterval: MockInstance<typeof window.clearInterval>;
  const owner = { id: "synthetic-owner", username: "qa", email: "qa@example.test", roles: ["CAJERO"] };
  const result = (): SaleResponse => ({ id: 77, saleNumber: "S-QA", cashRegisterSessionId: 7, warehouseId: 1,
    status: "COMPLETED", subtotalAmount: 10, discountAmount: 0, totalAmount: 10, paidAmount: 10, changeAmount: 0,
    soldAt: "2026-10-21T00:00:00Z", voidedAt: null, voidedByUserId: null, voidReason: null, createdBy: "qa", items: [], payments: [] });
  const rejected = (status: number, error?: unknown) => throwError(() => new HttpErrorResponse({ status, error }));
  const settle = async () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await fixture.whenStable(); fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
  const existing = (state: SaleOperation["state"] = "PREPARED"): SaleOperation => ({ ...preparedOperation({ protocolVersion: 1, origin: "POS",
    operationId: "00000000-0000-4000-8000-000000000001", quoteId: null, quoteCommand: null,
    command: { operationId: "00000000-0000-4000-8000-000000000001", warehouseId: 1, confirmedTotal: 10,
      items: [{ productId: 101, quantity: 1, discountAmount: 0, confirmedUnitPrice: 10 }], payments: [{ paymentMethod: "CASH", amount: 10 }] },
    receiptIntent: { receiptType: "TICKET", payload: null } }), state, saleId: state === "COMPLETED" ? 77 : null });
  beforeEach(async () => {
    sessionStorage.clear(); token = "synthetic-owner-token";
    auth = createMockedAuthDouble({
      getSessionId: () => token,
      me: () => of(owner),
    });
    operations = createOperationDouble();
    sales = {
      create: vi.fn<SalesService["create"]>().mockReturnValue(of(result())),
      getById: vi.fn<SalesService["getById"]>().mockReturnValue(of(result())),
    };
    documents = {
      createFromSale: vi.fn<ElectronicDocumentService["createFromSale"]>(),
      listBySaleId: vi.fn<ElectronicDocumentService["listBySaleId"]>(),
      generateXml: vi.fn<ElectronicDocumentService["generateXml"]>(),
      sign: vi.fn<ElectronicDocumentService["sign"]>(),
      send: vi.fn<ElectronicDocumentService["send"]>(),
    };
    confirm = { confirm: vi.fn<ConfirmDialogService["confirm"]>().mockReturnValue(Promise.resolve(true)) };
    cashApi = { current: () => of({ id: 7, status: "OPEN" }),
      getById: vi.fn<CashRegisterService["getById"]>().mockReturnValue(of({ id: 7, status: "OPEN" } as unknown as CashRegisterResponse)) };
    await TestBed.configureTestingModule({ imports: [PosPageComponent], providers: [provideZonelessChangeDetection(), provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(), fiscalIssuanceProvider(),
      { provide: AuthService, useValue: auth },
      { provide: SaleOperationsService, useValue: operations }, { provide: SalesService, useValue: sales },
      { provide: WarehouseService, useValue: { list: () => of([{ id: 1, active: true, name: "Synthetic", code: "QA" }]) } },
      { provide: CashRegisterService, useValue: cashApi },
      { provide: PosService, useValue: { search: () => of([]), snapshot: () => of([{ productId: 101, salePrice: 12, stockAvailable: 10, quantityPolicy: "WHOLE" }]) } },
      { provide: ConfirmDialogService, useValue: confirm }, { provide: BillingSeriesService, useValue: { list: () => of([]) } },
      { provide: ElectronicDocumentService, useValue: documents },
    ] }).compileComponents();
    interval = vi.spyOn(window, "setInterval");
    clearedInterval = vi.spyOn(window, "clearInterval");
    fixture = TestBed.createComponent(PosPageComponent); page = fixture.componentInstance; http = TestBed.inject(HttpTestingController);
    await settle(); page.saleForm.controls.warehouseId.setValue(1); page.cart = [{ productId: 101, sku: "QA", barcode: null, name: "Synthetic", salePrice: 10,
      quantity: 1, discountAmount: 0, stockAvailable: 10, quantityPolicy: "WHOLE" }];
    page.payments = [{ paymentMethod: "CASH", amount: 10, reference: "" }];
  });
  afterEach(() => {
    try {
      try {
        http.verify();
      } finally {
        fixture.destroy();
      }
      for (const [index, args] of interval.mock.calls.entries()) {
        if (args[1] === 200) {
          expect(clearedInterval).toHaveBeenCalledWith(interval.mock.results[index].value);
        }
      }
    } finally {
      vi.restoreAllMocks();
      sessionStorage.clear();
    }
  });

  const anotherPurchase = () => {
    page.cart = [
      { productId: 201, sku: "B-1", name: "Synthetic B notebook", barcode: null, salePrice: 6, quantity: 2, discountAmount: 1, stockAvailable: 50, quantityPolicy: "WHOLE" },
      { productId: 202, sku: "B-2", name: "Synthetic B by measure", barcode: null, salePrice: 2.5, quantity: 1.25, discountAmount: .25, stockAvailable: 50, quantityPolicy: "DECIMAL_2" },
    ];
    page.payments = [{ paymentMethod: "CASH", amount: 10, reference: "B cash" }, { paymentMethod: "CARD", amount: 3.88, reference: "B card" }];
    return structuredClone({ cart: page.cart, payments: page.payments, warehouse: page.saleForm.value.warehouseId });
  };
  const expectPurchase = (before: ReturnType<typeof anotherPurchase>) => {
    expect(page.cart).toStrictEqual(before.cart); expect(page.payments).toStrictEqual(before.payments);
    expect(page.saleForm.value.warehouseId).toBe(before.warehouse);
  };

  it("P1 keeps completed historical consultation and its leave action separate from purchase B", async () => {
    const before = anotherPurchase(); page.lastSaleId = 88;
    const historical = { ...existing("COMPLETED"), command: null };
    operations.get.mockReturnValue(of(historical)); page.selectServerOperation(historical, false); await settle();
    expect(page.receiptRecovery).toBeNull(); expect(page.pendingSaleRequest).toBeNull(); expect(page.lastSaleId).toBe(88);
    page.leaveOperationInServer(); await settle(); expectPurchase(before);
    expect(sales.create).not.toHaveBeenCalled(); expect(operations.prepare).not.toHaveBeenCalled(); expect(documents.createFromSale).not.toHaveBeenCalled();
  });

  it("P1 does not replace B when adoption of PREPARED A is declined", async () => {
    const before = anotherPurchase(); const operation = existing(); operations.get.mockReturnValue(of(operation));
    confirm.confirm.mockReturnValue(Promise.resolve(false)); page.selectServerOperation(operation, true); await settle();
    expect(fixture.nativeElement.textContent).toContain("Tienes otra compra en curso");
    const back = Array.from(fixture.nativeElement.querySelectorAll('button')).find((button: any) => button.textContent.trim() === "Volver a mi compra") as HTMLButtonElement;
    back.click(); await settle();
    expectPurchase(before); expect(page.pendingSaleRequest).toBeNull(); expect(page.receiptRecovery).toBeNull();
    expect(sales.create).not.toHaveBeenCalled(); expect(operations.prepare).not.toHaveBeenCalled();
  });

  it("P1 treats payments without products as purchase B when considering another preparation", async () => {
    page.cart = []; const payments = structuredClone(page.payments); const operation = existing();
    operations.get.mockReturnValue(of(operation)); confirm.confirm.mockReturnValue(Promise.resolve(false));
    page.selectServerOperation(operation, true); await settle();
    expect(page.cart).toStrictEqual([]); expect(page.payments).toStrictEqual(payments); expect(page.receiptRecovery).toBeNull();
    expect(fixture.nativeElement.textContent).toContain("Tienes otra compra en curso"); expect(sales.create).not.toHaveBeenCalled();
  });

  it("P1 cannot finalize or abandon A after its bound purchase is replaced by B", async () => {
    sales.create.mockReturnValue(rejected(0)); page.finalizeSale(); await settle();
    const operationId = page.pendingSaleRequest!.operationId;
    operations.get.mockReturnValue(of({ ...existing("COMPLETED"), operationId, command: null }));
    page.finalizeSale(); await settle(); expect(page.receiptRecovery?.operationId).toBe(operationId);
    const before = anotherPurchase(); page.finalizeSale(); await settle(); page.leaveOperationInServer(); await settle();
    expectPurchase(before); expect(page.receiptRecovery?.operationId).toBe(operationId);
    expect(sales.create).toHaveBeenCalledTimes(1); expect(operations.prepare).toHaveBeenCalledTimes(1); expect(documents.createFromSale).not.toHaveBeenCalled();
  });

  it("P1 discards only the unchanged B after explicit consent and a second verified preparation read", async () => {
    anotherPurchase(); const operation = existing(); operations.get.mockReturnValue(of(operation));
    confirm.confirm.mockReturnValue(Promise.resolve(false)); page.selectServerOperation(operation, true); await settle();
    expect(operations.get).toHaveBeenCalledTimes(1); expect(page.pendingSaleRequest).toBeNull();
    page.confirmRecoveryAdoption(); await settle();
    expect(operations.get).toHaveBeenCalledTimes(2); expect(page.pendingSaleRequest).toStrictEqual(operation.command);
    expect(page.receiptRecovery?.operationId).toBe(operation.operationId); expect(page.preparedOnServer).toBe(true);
    expect(page.cart.map(line=>line.productId)).toStrictEqual([101]); expect(page.payments[0].amount).toBe(10);
    expect(confirm.confirm.mock.lastCall![0].title).toBe("Reanudar preparación");
    expect(sales.create).not.toHaveBeenCalled(); expect(operations.prepare).not.toHaveBeenCalled();
  });

  for (const change of ["quantity", "token", "cash", "warehouse"] as const) {
    it("P1 refuses a stale discard decision after a change to " + change, async () => {
      anotherPurchase(); const operation = existing(); operations.get.mockReturnValue(of(operation));
      page.selectServerOperation(operation, true); await settle();
      if(change==="quantity")page.cart[0].quantity=3;
      if(change==="token")token="other-session";
      if(change==="cash")page.currentCashSession={...page.currentCashSession!,id:8};
      if(change==="warehouse")page.saleForm.controls.warehouseId.setValue(2);
      const before=structuredClone({cart:page.cart,payments:page.payments,warehouse:page.saleForm.value.warehouseId});
      page.confirmRecoveryAdoption(); await settle();expectPurchase(before);
      expect(page.receiptRecovery).toBeNull();expect(operations.get).toHaveBeenCalledTimes(1);expect(sales.create).not.toHaveBeenCalled();
    });
  }

  it("P1 preserves B when the required second preparation read fails or changes identity", async () => {
    const before=anotherPurchase(),operation=existing();operations.get.mockReturnValue(of(operation));
    page.selectServerOperation(operation,true);await settle();operations.get.mockReturnValue(rejected(503));
    page.confirmRecoveryAdoption();await settle();expectPurchase(before);expect(page.receiptRecovery).toBeNull();
    operations.get.mockReturnValue(of({...operation,operationId:"00000000-0000-4000-8000-000000000099"}));
    page.confirmRecoveryAdoption();await settle();expectPurchase(before);expect(page.receiptRecovery).toBeNull();expect(sales.create).not.toHaveBeenCalled();
  });

  it("P1 invalidates selection reads when its panel selection is closed or replaced", async () => {
    const before=anotherPurchase(),response=new Subject<SaleOperation>();operations.get.mockReturnValue(response);
    page.selectServerOperation(existing(),true);page.cancelRecoverySelection();response.next(existing());response.complete();await settle();
    expectPurchase(before);expect(page.recoveryAdoption).toBeNull();expect(page.receiptRecovery).toBeNull();expect(sales.create).not.toHaveBeenCalled();
  });

  it("P1 keeps a different active recovery, its UUID and its frozen purchase", async () => {
    sales.create.mockReturnValue(rejected(0));page.finalizeSale();await settle();
    const id=page.receiptRecovery!.operationId,before=structuredClone({cart:page.cart,payments:page.payments,warehouse:page.saleForm.value.warehouseId});
    page.selectServerOperation(existing(),true);await settle();expectPurchase(before);
    expect(page.receiptRecovery!.operationId).toBe(id);expect(operations.get).not.toHaveBeenCalled();expect(sales.create).toHaveBeenCalledTimes(1);
  });

  for(const action of ["finalize","leave"] as const){
    it("P1 rejects late "+action+" verification after B replaces the bound context",async()=>{
      sales.create.mockReturnValue(rejected(0));page.finalizeSale();await settle();const id=page.pendingSaleRequest!.operationId;
      const completed={...existing("COMPLETED"),operationId:id,command:null};operations.get.mockReturnValue(of(completed));page.finalizeSale();await settle();
      const response=new Subject<SaleOperation>();operations.get.mockReturnValue(response);
      if(action==="finalize")page.finalizeSale();else page.leaveOperationInServer();
      const before=anotherPurchase();response.next(completed);response.complete();await settle();expectPurchase(before);
      expect(page.receiptRecovery?.operationId).toBe(id);expect(sales.create).toHaveBeenCalledTimes(1);expect(documents.createFromSale).not.toHaveBeenCalled();
    });
  }

  it("becomes stable with the confirmed note mounted and its credential monitor active", async () => {
    page.finalizeSale(); await settle();
    // The session stays mounted; only a confirmed event displays its delivery and starts the authorized read.
    await settle();
    expect(fixture.nativeElement.querySelector('app-pos-sale-note [role="dialog"]')?.textContent).toMatch(/Venta #77 · Registrada/);
    expect(fixture.nativeElement.textContent).toMatch(/Total confirmado: S\/\s*10\.00/);
    expect(interval.mock.calls.some(args => args[1] === 200)).toBe(true);
    expect(fixture.isStable()).toBe(true); expect(TestBed.inject(NgZone).hasPendingMacrotasks).toBe(false);
    expect(sales.getById).toHaveBeenCalledExactlyOnceWith(77, expect.any(HttpContext));
    expect(sales.getById.mock.calls[0]![1]!.get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe("synthetic-owner-token");
    expect(operations.prepare).toHaveBeenCalledTimes(1); expect(sales.create).toHaveBeenCalledTimes(1);
    expect(documents.createFromSale).not.toHaveBeenCalled();
  });

  it("opens delivery only for a normal confirmed checkout and never restores it from the saved sale reference",async()=>{
    page.finalizeSale();await settle();expect(page.confirmedDelivery?.saleId).toBe(77);expect(page.confirmedDelivery?.totalAmount).toBe(10);
    expect(page.confirmedDelivery?.operationId).toBe(sales.create.mock.calls[0]![0].operationId);
    const beforeReads=sales.getById.mock.calls.length;fixture.destroy();fixture=TestBed.createComponent(PosPageComponent);page=fixture.componentInstance;await settle();
    expect(page.lastSaleId).toBe(77);expect(page.confirmedDelivery).toBeNull();expect(fixture.nativeElement.querySelector('app-pos-sale-note [role="dialog"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]')).toBeNull();
    expect(sales.getById.mock.calls.length).toBe(beforeReads);expect(sales.create).toHaveBeenCalledTimes(1);
  });
  it("does not present a recovered completed result as a new normal checkout event",async()=>{
    sales.create.mockReturnValue(rejected(0));page.finalizeSale();await settle();expect(page.pendingPreparedVerified).toBe(false);
    expect(page.checkoutButtonLabel).toBe('COMPROBAR RESULTADO');const id=page.pendingSaleRequest!.operationId;
    operations.get.mockReturnValue(of({...existing('COMPLETED'),operationId:id,command:null}));page.finalizeSale();await settle();
    expect(page.confirmedDelivery).toBeNull();page.finalizeSale();await settle();expect(page.cart).toStrictEqual([]);
    expect(page.confirmedDelivery).toBeNull();expect(sales.create).toHaveBeenCalledTimes(1);
  });
  it("P2-B shows the verified lost-checkout result and its sale link without repeating checkout", async () => {
    sales.create.mockReturnValue(rejected(0)); page.finalizeSale(); await settle();
    const operationId = page.pendingSaleRequest!.operationId;
    operations.get.mockReturnValue(of({ ...existing("COMPLETED"), operationId, command: null }));
    page.finalizeSale(); await settle();
    fixture.nativeElement.querySelector('.checkout-button').click(); await settle();
    const notice: HTMLElement | null = fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]');
    expect(notice).not.toBeNull();
    expect(notice?.textContent).toContain("Venta #77 recuperada y confirmada");
    expect(notice?.querySelector("a")?.getAttribute("href")).toBe("/ventas/77");
    expect(document.activeElement).toBe(notice);
    expect(page.confirmedDelivery).toBeNull(); expect(page.cart).toStrictEqual([]);
    expect(sales.create).toHaveBeenCalledTimes(1); expect(operations.prepare).toHaveBeenCalledTimes(1);
    const before = anotherPurchase();
    notice?.querySelector("button")?.click(); await settle();
    expectPurchase(before); expect(fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]')).toBeNull();
  });
  it("P2-B shows a resumed prepared sale only after its verified checkout succeeds", async () => {
    page.cart = []; page.payments = [{ paymentMethod: "CASH", amount: 0, reference: "" }];
    const operation = existing(); operations.get.mockReturnValue(of(operation));
    page.selectServerOperation(operation, false); await settle();
    expect(fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]')).toBeNull();
    page.confirmPreparedResume(); await settle();
    const notice: HTMLElement | null = fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]');
    expect(notice?.textContent).toContain("Venta #77 recuperada y confirmada");
    expect(notice?.querySelector("a")?.getAttribute("href")).toBe("/ventas/77");
    expect(sales.create).toHaveBeenCalledExactlyOnceWith(operation.command!, expect.any(HttpContext));
    expect(operations.prepare).not.toHaveBeenCalled(); expect(page.confirmedDelivery).toBeNull();
    token = "synthetic-renewed-credential"; await settle();
    expect(fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]')).toBeNull();
  });
  for (const status of ["DRAFT", "REJECTED"] as const) {
    it("P2-B separates the recovered sale from its located " + status + " document", async () => {
      sales.create.mockReturnValue(rejected(0)); page.finalizeSale(); await settle();
      const operationId = page.pendingSaleRequest!.operationId;
      operations.get.mockReturnValue(of({ ...existing("COMPLETED"), operationId, command: null,
        receiptIntent: { receiptType: "INVOICE", payload: null }, receiptState: "LOCATED", documentId: 901, documentStatus: status }));
      page.finalizeSale(); await settle(); page.finalizeSale(); await settle();
      const notice: HTMLElement | null = fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]');
      expect(notice?.textContent).toContain("Venta #77 recuperada y confirmada");
      expect(notice?.textContent).toContain(status);
      expect(notice?.textContent).toContain(status === "DRAFT" ? "pendiente de procesamiento fiscal" : "no confirma aceptación fiscal");
      expect(page.receiptRecovery).toBeNull(); expect(sales.create).toHaveBeenCalledTimes(1);
      expect(documents.createFromSale).not.toHaveBeenCalled();
    });
  }
  it("P2-B cannot show a late result from another credential or passive history", async () => {
    page.selectServerOperation({ ...existing("COMPLETED"), command: null }, false); await settle();
    expect(page.visibleRecoveryResult).toBeNull(); expect(operations.get).not.toHaveBeenCalled();
    sales.create.mockReturnValue(rejected(0)); page.finalizeSale(); await settle();
    expect(page.visibleRecoveryResult).toBeNull();
    const operationId = page.pendingSaleRequest!.operationId, response = new Subject<SaleOperation>();
    operations.get.mockReturnValue(response); page.finalizeSale();
    token = "synthetic-other-credential";
    response.next({ ...existing("COMPLETED"), operationId, command: null }); response.complete(); await settle();
    expect(page.visibleRecoveryResult).toBeNull(); expect(page.pendingSaleRequest?.operationId).toBe(operationId);
    expect(sales.create).toHaveBeenCalledTimes(1);
  });

  const rejectDefinitively = () => operations.prepare.mockImplementation(body => rejected(422, {
    protocolVersion: 1, operationId: body.operationId, actorUserId: owner.id, origin: "POS",
    code: "OPERATION_PREPARATION_REJECTED", outcome: "NOT_STORED", reasonCode: "COMMAND_INVALID",
  }));

  it("requires explicit discard of a certified rejection and preserves the editable cart and receipt", async () => {
    page.billingSeriesRows = [{ id: 21, version: 0, documentType: "INVOICE", series: "F001", currentNumber: 1, environment: "LOCAL", active: true, createdAt: "", updatedAt: "" }];
    page.setReceiptType("INVOICE"); page.setReceiptSeriesId("21"); page.setReceiptCustomerDocument("20123456789");
    page.setReceiptCustomerName("Synthetic customer"); page.setReceiptCustomerAddress("Synthetic address");
    rejectDefinitively(); page.openCheckoutModal(); page.finalizeSale(); await settle();
    const identity = page.pendingSaleRequest!.operationId;
    expect(page.preparationRejected).toBe(true); expect(page.errorMessage).toContain("No se registró una venta");
    expect(page.isCheckoutModalOpen).toBe(false);
    expect(fixture.nativeElement.textContent).toContain("Descartar preparación rechazada y editar");
    expect(sales.create).not.toHaveBeenCalled(); expect(documents.createFromSale).not.toHaveBeenCalled();
    page.setQuantity(0, "2"); expect(page.cart[0].quantity).toBe(1);
    confirm.confirm.mockReturnValue(Promise.resolve(false)); page.discardRejectedPreparation(); await settle();
    expect(page.pendingSaleRequest!.operationId).toBe(identity);
    confirm.confirm.mockReturnValue(Promise.resolve(true)); page.discardRejectedPreparation(); await settle();
    expect(page.pendingSaleRequest).toBeNull(); expect(page.receiptRecovery).toBeNull();
    expect(page.cart[0].quantity).toBe(1); expect(page.cart[0].salePrice).toBe(10); expect(page.payments[0].amount).toBe(10);
    expect(page.receiptType).toBe("INVOICE"); expect(page.receiptSeriesId).toBe("21");
    expect(page.receiptCustomerDocument).toBe("20123456789"); expect(page.receiptCustomerName).toBe("Synthetic customer");
    expect(page.receiptCustomerAddress).toBe("Synthetic address");
    expect(page.needsRevalidation).toBe(true);
    expect(operations.prepare).toHaveBeenCalledTimes(1); expect(sales.create).not.toHaveBeenCalled();
    page.revalidateCart(); await settle();
    expect(operations.prepare).toHaveBeenCalledTimes(1); expect(sales.create).not.toHaveBeenCalled();
    page.payments[0].amount = 12;
    page.finalizeSale(); await settle();
    expect(operations.prepare).toHaveBeenCalledTimes(2);
    expect(operations.prepare.mock.lastCall![0].operationId).not.toBe(identity);
    expect(sales.create).not.toHaveBeenCalled();
  });

  for (const status of [0, 401, 403, 404, 409, 422, 500, 504]) {
    it("never releases an uncertified preparation after HTTP " + status, async () => {
      operations.prepare.mockReturnValue(rejected(status)); page.finalizeSale(); await settle();
      const identity = page.pendingSaleRequest!.operationId;
      expect(page.preparationRejected).toBe(false); page.discardRejectedPreparation(); await settle();
      page.setQuantity(0, "2"); expect(page.cart[0].quantity).toBe(1);
      expect(page.pendingSaleRequest!.operationId).toBe(identity); expect(sales.create).not.toHaveBeenCalled();
      operations.get.mockReturnValue(rejected(404)); page.finalizeSale(); await settle();
      expect(page.preparationMissing).toBe(true); expect(page.preparationRejected).toBe(false);
      page.discardRejectedPreparation(); await settle(); expect(page.pendingSaleRequest!.operationId).toBe(identity);
      expect(operations.prepare).toHaveBeenCalledTimes(1); expect(sales.create).not.toHaveBeenCalled();
    });
  }

  for (const mismatch of ["actorUserId", "operationId", "origin", "outcome", "reasonCode", "protocolVersion"]) {
    it("does not trust a rejection certificate with mismatched " + mismatch, async () => {
      operations.prepare.mockImplementation(body => rejected(422, { protocolVersion: 1, operationId: body.operationId,
        actorUserId: owner.id, origin: "POS", code: "OPERATION_PREPARATION_REJECTED", outcome: "NOT_STORED",
        reasonCode: "COMMAND_INVALID", [mismatch]: "invalid" }));
      page.finalizeSale(); await settle();
      expect(page.preparationRejected).toBe(false); page.discardRejectedPreparation(); await settle();
      expect(page.pendingSaleRequest).not.toBeNull(); expect(sales.create).not.toHaveBeenCalled();
    });
  }

  it("does not reuse a certificate after reload or a credential change", async () => {
    rejectDefinitively(); page.finalizeSale(); await settle(); const identity = page.pendingSaleRequest!.operationId;
    token = "different-credential"; page.discardRejectedPreparation(); await settle();
    expect(page.pendingSaleRequest!.operationId).toBe(identity);
    fixture.destroy(); fixture = TestBed.createComponent(PosPageComponent); page = fixture.componentInstance; await settle();
    expect(page.preparationRejected).toBe(false); expect(page.pendingSaleRequest!.operationId).toBe(identity);
    page.discardRejectedPreparation(); await settle(); expect(page.pendingSaleRequest!.operationId).toBe(identity);
    expect(sales.create).not.toHaveBeenCalled();
  });

  it("never treats a checkout rejection as proof that its durable preparation is absent", async () => {
    sales.create.mockImplementation(body => rejected(422, { protocolVersion: 1, operationId: body.operationId,
      actorUserId: owner.id, origin: "POS", code: "OPERATION_PREPARATION_REJECTED", outcome: "NOT_STORED", reasonCode: "COMMAND_INVALID" }));
    page.finalizeSale(); await settle();
    expect(page.preparedOnServer).toBe(true); expect(page.preparationRejected).toBe(false);
    page.discardRejectedPreparation(); await settle(); expect(page.pendingSaleRequest).not.toBeNull();
    expect(sales.create).toHaveBeenCalledTimes(1);
  });

  it("confirms preparation before checkout and pins both requests to the same verified credential", async () => {
    const prepared = new Subject<SaleOperation>(); operations.prepare.mockReturnValue(prepared);
    page.finalizeSale(); await settle(); expect(sales.create).not.toHaveBeenCalled();
    const call = operations.prepare.mock.lastCall!;
    expect(call[0].command!.confirmedTotal).toBe(10); expect(call[0].receiptIntent).toStrictEqual({ receiptType: "TICKET", payload: null });
    expect(call[1].get(BOUND_AUTH_CREDENTIALS)?.sessionId).toBe("synthetic-owner-token");
    prepared.next(preparedOperation(call[0])); prepared.complete(); await settle();
    expect(sales.create).toHaveBeenCalledExactlyOnceWith(call[0].command!, call[1]); expect(page.lastSaleId).toBe(77);
    expect(documents.createFromSale).not.toHaveBeenCalled();
  });
  it("does not checkout or replace the UUID when the preparation response is lost", async () => {
    operations.prepare.mockReturnValue(rejected(504)); page.finalizeSale(); await settle();
    const identity = page.pendingSaleRequest!.operationId; expect(sales.create).not.toHaveBeenCalled();
    expect(page.errorMessage).toContain("No se envió el checkout");
    page.finalizeSale(); await settle(); expect(operations.get).toHaveBeenCalledExactlyOnceWith(identity, expect.any(HttpContext));
    expect(page.pendingSaleRequest!.operationId).toBe(identity); expect(sales.create).not.toHaveBeenCalled();
  });
  it("consults a lost checkout result and never repeats a completed commercial POST", async () => {
    sales.create.mockReturnValue(rejected(0)); page.finalizeSale(); await settle();
    const request = sales.create.mock.calls[0]![0];
    operations.get.mockReturnValue(of({ ...existing("COMPLETED"), operationId: request.operationId }));
    page.finalizeSale(); await settle(); expect(page.lastSaleId).toBe(77); expect(page.pendingSaleRequest).toBeNull();
    expect(sales.create).toHaveBeenCalledTimes(1); expect(documents.createFromSale).not.toHaveBeenCalled();
  });
  it("recovers without any browser storage and resumes only after explicit selection and confirmation", async () => {
    sessionStorage.clear(); const operation = existing(); operations.get.mockReturnValue(of(operation));
    page.cart = []; page.payments = [{ paymentMethod: "CASH", amount: 0, reference: "" }];
    page.selectServerOperation(operation, false); await settle();
    expect(page.pendingSaleRequest).toStrictEqual(operation.command); expect(sales.create).not.toHaveBeenCalled();
    expect(page.preparedOnServer).toBe(true);
    page.confirmPreparedResume(); await settle(); expect(sales.create).toHaveBeenCalledExactlyOnceWith(operation.command!, expect.any(HttpContext));
    expect(operations.prepare).not.toHaveBeenCalled();
  });
  it("opens and reloads without executing commercial or document requests", async () => {
    fixture.destroy(); sessionStorage.clear(); fixture = TestBed.createComponent(PosPageComponent); page = fixture.componentInstance; await settle();
    expect(operations.prepare).not.toHaveBeenCalled(); expect(sales.create).not.toHaveBeenCalled(); expect(documents.createFromSale).not.toHaveBeenCalled();
  });
  it("supports another purchase after explicitly preserving a pending operation in the server", async () => {
    sales.create.mockReturnValue(rejected(0)); page.finalizeSale(); await settle(); const first = page.pendingSaleRequest!.operationId;
    page.leaveOperationInServer(); await settle(); expect(page.pendingSaleRequest).toBeNull(); expect(page.cart).toStrictEqual([]);
    page.cart = [{ productId: 101, sku: "QA", barcode: null, name: "Synthetic", salePrice: 10, quantity: 1, discountAmount: 0, stockAvailable: 10, quantityPolicy: "WHOLE" }];
    page.payments = [{ paymentMethod: "CASH", amount: 10, reference: "" }];
    page.finalizeSale(); await settle(); expect(operations.prepare).toHaveBeenCalledTimes(2);
    expect(operations.prepare.mock.lastCall![0].operationId).not.toBe(first);
  });
  it("preserves the frozen receipt and requires explicit cancellation before price reconfirmation", async () => {
    page.billingSeriesRows = [{ id: 21, version: 0, documentType: "INVOICE", series: "F001", currentNumber: 1, environment: "LOCAL", active: true, createdAt: "", updatedAt: "" }];
    page.setReceiptType("INVOICE"); page.setReceiptCustomerDocument("20123456789"); page.setReceiptCustomerName("Synthetic customer");
    sales.create.mockReturnValue(rejected(409, { code: "PRICE_CONFIRMATION_REQUIRED", confirmedTotal: 10, proposedTotal: 12, changes: [] }));
    page.finalizeSale(); await settle(); const frozen = page.pendingSaleRequest;
    expect(page.receiptRecovery!.receiptType).toBe("INVOICE"); expect(page.preparedOnServer).toBe(true);
    page.setPaymentAmount(0, "12"); expect(page.payments[0].amount).toBe(10); expect(page.pendingSaleRequest).toBe(frozen);
    page.cancelPendingPreparation(); await settle(); expect(operations.cancel).toHaveBeenCalledExactlyOnceWith(frozen!.operationId, expect.any(HttpContext));
    expect(page.pendingSaleRequest).toBeNull(); expect(page.cart[0].salePrice).toBe(10); expect(sales.create).toHaveBeenCalledTimes(1);
  });
  it("does not expose a result delivered after an actor credential change", async () => {
    const response = new Subject<SaleResponse>(); sales.create.mockReturnValue(response); page.finalizeSale(); await settle();
    token = "synthetic-other-token"; response.next(result()); response.complete(); await settle();
    expect(page.lastSaleId).toBeNull(); expect(page.pendingSaleRequest).not.toBeNull(); expect(documents.createFromSale).not.toHaveBeenCalled();
  });
  it("rejects another verified owner before recovering a selected operation", async () => {
    auth.me.mockReturnValue(of({ ...owner, id: "other-owner" })); page.selectServerOperation(existing(), true); await settle();
    expect(operations.get).not.toHaveBeenCalled(); expect(sales.create).not.toHaveBeenCalled(); expect(page.lastSaleId).toBeNull();
  });
  it("keeps cancellation terminal and preserves unavailable result identities", async () => {
    for (const state of ["CANCELLED", "RESULT_UNAVAILABLE"] as const) {
      operations.get.mockReturnValue(of(existing(state))); page.selectServerOperation(existing(state), true); await settle();
    }
    expect(sales.create).not.toHaveBeenCalled(); expect(operations.prepare).not.toHaveBeenCalled(); expect(page.errorMessage).toContain("no repitas");
  });
  it("uses owner operation detail instead of the general billing listing during receipt recovery", async () => {
    sales.create.mockReturnValue(rejected(0)); page.finalizeSale(); await settle();
    const operationId = page.pendingSaleRequest!.operationId;
    const operation: SaleOperation = { ...existing("COMPLETED"), receiptIntent: { receiptType: "INVOICE", payload: null },
      operationId, command: null, receiptState: "LOCATED", documentId: 901, documentStatus: "DRAFT" };
    operations.get.mockReturnValue(of(operation)); page.finalizeSale(); await settle();
    expect(documents.listBySaleId).not.toHaveBeenCalled(); expect(documents.createFromSale).not.toHaveBeenCalled();
    expect(page.lastSaleId).toBe(77); expect(page.successMessage).toContain("DRAFT");
  });
  it("continues via durable preparation if browser persistence is unavailable", async () => {
    vi.spyOn(TestBed.inject(PosStateService), "save").mockReturnValue(false); page.finalizeSale(); await settle();
    expect(operations.prepare).toHaveBeenCalledTimes(1); expect(sales.create).toHaveBeenCalledTimes(1); expect(page.lastSaleId).toBe(77);
  });
  for (const state of ["REVIEW_REQUIRED", "PENDING"] as const) {
    it("does not authorize electronic creation after a server intent requiring review: " + state, async () => {
      const intent = { receiptType: "INVOICE" as const, payload: { documentType: "INVOICE" as const,
        billingSeriesId: 21, customerName: "Synthetic customer", customerDocument: "20123456789" } };
      const operation: SaleOperation = { ...existing("COMPLETED"), receiptIntent: intent, receiptState: "PENDING" };
      page.cart = []; page.payments = [{ paymentMethod: "CASH", amount: 0, reference: "" }];
      operations.get.mockReturnValue(of(operation)); page.selectServerOperation(operation, false); await settle();
      expect(documents.createFromSale).not.toHaveBeenCalled();
      operations.get.mockReturnValue(of({ ...operation, receiptState: state, receiptIntent: {
        ...intent, payload: { ...intent.payload, billingSeriesId: 99 } } }));
      page.finalizeSale(); await settle();
      expect(page.receiptRecovery!.creationState).toBe("REVIEW_REQUIRED");
      page.finalizeSale(); await settle();
      expect(documents.createFromSale).not.toHaveBeenCalled(); expect(sales.create).not.toHaveBeenCalled();
      expect(page.warningMessage).toContain("No se repetirá su creación");
    });
  }

  it("C2 retira del DOM la preparación rechazada tras confirmar el descarte", async () => {
    rejectDefinitively();
    page.finalizeSale();
    await Promise.resolve();
    await fixture.whenStable();
    const view: HTMLElement = fixture.nativeElement;
    expect(view.textContent).toContain("Descartar preparación rechazada y editar");

    let choose!: (accepted: boolean) => void;
    confirm.confirm.mockReturnValue(new Promise(resolve => { choose = resolve; }));
    page.discardRejectedPreparation();
    await fixture.whenStable();
    choose(true);
    await Promise.resolve();
    await Promise.resolve();
    await fixture.whenStable();

    expect(view.textContent).toContain("Preparación rechazada descartada.");
    expect(view.textContent).not.toContain("Descartar preparación rechazada y editar");
    expect(page.cart).toHaveLength(1);
    expect(page.pendingSaleRequest).toBeNull();
    expect(operations.prepare).toHaveBeenCalledTimes(1);
    expect(sales.create).not.toHaveBeenCalled();
  });

  it.each(["error", "mismatch"] as const)("C2 muestra el rechazo en la lectura diferida de un ticket %s", async outcome => {
    sales.create.mockReturnValue(rejected(0));
    page.finalizeSale();
    await Promise.resolve();
    await fixture.whenStable();
    const operationId = page.pendingSaleRequest!.operationId;
    operations.get.mockReturnValue(of({ ...existing("COMPLETED"), operationId, command: null }));
    page.finalizeSale();
    await fixture.whenStable();
    expect(page.receiptRecovery?.saleId).toBe(77);

    const response = new Subject<SaleOperation>();
    operations.get.mockReturnValue(response);
    page.finalizeSale();
    await fixture.whenStable();
    if (outcome === "error") {
      response.error(new HttpErrorResponse({ status: 409, error: { message: "Ticket sintético pendiente" } }));
    } else {
      response.next({ ...existing("COMPLETED"), operationId, receiptState: "PENDING" });
      response.complete();
    }
    await fixture.whenStable();
    const view: HTMLElement = fixture.nativeElement;
    expect(view.textContent).toContain(outcome === "error"
      ? "Ticket sintético pendiente" : "No se pudo verificar la finalización de esta operación.");
    expect(page.receiptRecovery?.operationId).toBe(operationId);
    expect(sales.create).toHaveBeenCalledTimes(1);
    expect(documents.createFromSale).not.toHaveBeenCalled();
  });


  it("C2 vacía el carrito visible después de confirmar el descarte", async () => {
    const view: HTMLElement = fixture.nativeElement;
    await settle();
    const report = view.querySelector("app-pos-cart-item");
    expect(report).not.toBeNull();
    let choose!: (accepted: boolean) => void;
    confirm.confirm.mockReturnValue(new Promise(resolve => { choose = resolve; }));
    const pending = page.confirmDiscardCart();
    await fixture.whenStable();
    choose(true);
    await pending;
    await fixture.whenStable();
    expect(view.querySelector("app-pos-cart-item")).toBeNull();
    expect(page.cart).toHaveLength(0);
    expect(sales.create).not.toHaveBeenCalled();
  });
  describe("COMM-RECOVERY-1", () => {
    const UNCERTAIN = "No se pudo confirmar si la venta se registró. No repitas el cobro. Comprueba el resultado de esta operación.";
    const text = () => fixture.nativeElement.textContent as string;
    const notice = () => fixture.nativeElement.querySelector('[aria-label="Resultado de recuperación"]') as HTMLElement | null;
    const lose = async (error: unknown = new HttpErrorResponse({ status: 0 })) => {
      sales.create.mockReturnValue(throwError(() => error)); page.finalizeSale(); await settle();
      confirm.confirm.mockClear();
      return page.pendingSaleRequest!.operationId;
    };
    const registered = (operationId: string, extra: Partial<SaleOperation> = {}): SaleOperation =>
      ({ ...existing("COMPLETED"), operationId, command: null, ...extra });
    const untouched = () => {
      expect(sales.create).toHaveBeenCalledTimes(1); expect(operations.prepare).toHaveBeenCalledTimes(1);
      expect(documents.createFromSale).not.toHaveBeenCalled();
    };
    const button = (label: string) => (Array.from(fixture.nativeElement.querySelectorAll("button")) as HTMLButtonElement[])
      .find(candidate => candidate.textContent?.trim() === label);

    it("an isolated 404 on the operation lookup never claims that nothing was charged", async () => {
      operations.prepare.mockReturnValue(rejected(0)); page.finalizeSale(); await settle();
      const identity = page.pendingSaleRequest!.operationId, cart = page.cart.length, payments = JSON.stringify(page.payments);
      operations.get.mockReturnValue(rejected(404)); page.finalizeSale(); await settle();
      const expected = "No se encontró esta operación en la consulta. Su resultado anterior no está confirmado. No repitas el cobro con una nueva operación.";
      expect(page.errorMessage).toBe(expected); expect(text()).toContain(expected);
      expect(text()).not.toMatch(/no se ejecut|ning[uú]n cobro|no se cobr|no se registr/i);
      expect(button("Preparar la misma operación")).toBeDefined();
      expect(page.preparationMissing).toBe(true); expect(page.preparationRejected).toBe(false);
      expect(page.pendingSaleRequest!.operationId).toBe(identity); expect(page.receiptRecovery?.operationId).toBe(identity);
      expect(page.cart.length).toBe(cart); expect(JSON.stringify(page.payments)).toBe(payments);
      expect(operations.prepare).toHaveBeenCalledTimes(1); expect(sales.create).not.toHaveBeenCalled();
      page.discardRejectedPreparation(); await settle(); expect(page.pendingSaleRequest!.operationId).toBe(identity);
      // the explicit same-identity preparation stays available and keeps the same operation id
      sales.create.mockReturnValue(rejected(0)); page.retryMissingPreparation(); await settle();
      expect(confirm.confirm).toHaveBeenCalled(); expect(operations.prepare).toHaveBeenCalledTimes(2);
      expect(JSON.stringify(operations.prepare.mock.calls[1])).toContain(identity);
      for (const call of sales.create.mock.calls) expect(call[0].operationId).toBe(identity);
    });
    describe("D2 classification of checkout outcomes", () => {
      for (const [label, status] of [["network", 0], ["timeout", 408], ["throttled", 429], ["server", 500], ["bad gateway", 502],
        ["unavailable", 503], ["gateway timeout", 504]] as const) {
        it("treats " + label + " (" + status + ") as uncertain and never as a failed sale", async () => {
          await lose(new HttpErrorResponse({ status, error: { message: "Synthetic upstream detail" } }));
          expect(text()).toContain(UNCERTAIN); expect(text()).not.toContain("No se pudo registrar la venta");
          expect(text()).not.toContain("Synthetic upstream detail"); expect(text()).not.toContain("No hay conexion");
          expect(page.pendingSaleRequest).not.toBeNull(); expect(page.preparedOnServer).toBe(true); untouched();
        });
      }
      for (const [label, status, body] of [["an application 404", 404, { message: "Server detail marker" }], ["an application 400", 400, { message: "Server detail marker" }],
        ["an application 422", 422, { message: "Server detail marker" }], ["an uncoded 409", 409, { message: "Server detail marker" }],
        ["an unknown coded 409", 409, { code: "SYNTHETIC_UNKNOWN", message: "Server detail marker" }], ["an HTML body", 502, "<html>gateway</html>"],
        ["an empty 200-class parse failure", 500, null]] as const) {
        it("keeps " + label + " uncertain and keeps the frozen identity", async () => {
          const id = await lose(new HttpErrorResponse({ status, error: body }));
          expect(text()).toContain(UNCERTAIN); expect(text()).not.toContain("Server detail marker");
          expect(page.pendingSaleRequest?.operationId).toBe(id); untouched();
        });
      }
      it("does not read OPERATION_BUSY as proof that no execution is running", async () => {
        const id = await lose(new HttpErrorResponse({ status: 409, error: { code: "OPERATION_BUSY", message: "Server detail marker" } }));
        expect(text()).toContain("La operación está ocupada y podría estar ejecutándose. No repitas el cobro. Comprueba el resultado de esta operación.");
        expect(page.pendingSaleRequest?.operationId).toBe(id); untouched();
      });
      it("never presents a registered or purged result as a rejected sale", async () => {
        await lose(new HttpErrorResponse({ status: 409, error: { code: "OPERATION_RESULT_UNAVAILABLE", message: "Server detail marker" } }));
        expect(text()).toContain("Esta compra ya se registró, pero su detalle ya no está disponible; no repitas el cobro.");
        expect(text()).not.toMatch(/rechaz|no se registró/i); expect(page.pendingSaleRequest).not.toBeNull(); untouched();
      });
      it("states that a cancelled preparation cannot execute without claiming anything else", async () => {
        await lose(new HttpErrorResponse({ status: 409, error: { code: "OPERATION_CANCELLED", message: "Server detail marker" } }));
        expect(text()).toContain("Esta preparación fue cancelada y no puede ejecutarse."); expect(page.pendingSaleRequest).not.toBeNull(); untouched();
      });
      it("limits mismatch and missing-preparation answers to the request that produced them", async () => {
        await lose(new HttpErrorResponse({ status: 409, error: { code: "OPERATION_CONTENT_MISMATCH", message: "Server detail marker" } }));
        expect(text()).toContain("esa solicitud no se aplicó"); expect(text()).toContain("No repitas el cobro"); expect(text()).not.toContain("No se pudo registrar la venta");
        expect(page.pendingSaleRequest).not.toBeNull(); untouched();
      });
      it("keeps a malformed price conflict uncertain instead of throwing", async () => {
        const id = await lose(new HttpErrorResponse({ status: 409, error: { code: "PRICE_CONFIRMATION_REQUIRED", confirmedTotal: 10 } }));
        expect(text()).toContain(UNCERTAIN); expect(page.priceReviewRequired).toBe(false); expect(page.pendingSaleRequest?.operationId).toBe(id); untouched();
      });
      it("keeps a non-HTTP failure after a confirmed preparation uncertain", async () => {
        await lose(new Error("Synthetic internal failure"));
        expect(text()).toContain(UNCERTAIN); expect(text()).not.toContain("Synthetic internal failure"); untouched();
      });
      it("keeps the existing session wording for a bound-session failure around the checkout", async () => {
        sales.create.mockReturnValue(throwError(() => new BoundAuthSessionError())); page.finalizeSale(); await settle();
        expect(text()).toContain(new BoundAuthSessionError().message); expect(text()).not.toContain("No se pudo registrar la venta");
        expect(page.pendingSaleRequest).not.toBeNull(); untouched();
      });
      it("keeps the prepare-stage message when only the preparation response was lost", async () => {
        operations.prepare.mockReturnValue(rejected(503)); page.finalizeSale(); await settle();
        expect(text()).toContain("No se confirmó la respuesta de preparación. No se envió el checkout."); expect(sales.create).not.toHaveBeenCalled();
        expect(page.pendingSaleRequest).not.toBeNull();
      });
      it("never retries a commercial mutation automatically after an uncertain answer", async () => {
        await lose(new HttpErrorResponse({ status: 503 })); await settle(); await fixture.whenStable();
        expect(sales.create).toHaveBeenCalledTimes(1); expect(operations.prepare).toHaveBeenCalledTimes(1);
      });
    });

    describe("D1 leaving a pending operation", () => {
      it("keeps the context and forbids a second charge when the server reports COMPLETED", async () => {
        const id = await lose(); const lines = page.cart.length, payments = structuredClone(page.payments);
        operations.get.mockReturnValue(of(registered(id)));
        page.leaveOperationInServer(); await settle();
        expect(notice()?.textContent).toContain("Esta venta ya se registró (Venta #77). No vuelvas a cobrarla.");
        expect(text()).not.toContain("Operación conservada en Operaciones pendientes");
        expect(page.pendingSaleRequest).toBeNull(); expect(page.receiptRecovery).toMatchObject({ operationId: id, saleId: 77 });
        expect(page.cart).toHaveLength(lines); expect(page.payments).toStrictEqual(payments);
        expect(notice()?.querySelector("a")?.getAttribute("href")).toBe("/ventas/77");
        expect(document.activeElement).toBe(notice()); expect(page.checkoutButtonLabel).toBe("FINALIZAR RECUPERACIÓN");
        untouched();
        page.finalizeSale(); await settle();
        expect(page.cart).toStrictEqual([]); expect(page.receiptRecovery).toBeNull(); untouched();
      });
      it("releases a registered sale only after a second explicit confirmation that repeats the warning", async () => {
        const id = await lose(); operations.get.mockReturnValue(of(registered(id)));
        page.leaveOperationInServer(); await settle(); expect(confirm.confirm).not.toHaveBeenCalled();
        confirm.confirm.mockReturnValueOnce(Promise.resolve(false)); page.leaveOperationInServer(); await settle();
        expect(confirm.confirm).toHaveBeenCalledTimes(1);
        expect(confirm.confirm.mock.calls[0][0].description).toContain("No vuelvas a cobrarla");
        expect(page.receiptRecovery?.saleId).toBe(77); expect(page.cart).toHaveLength(1);
        page.leaveOperationInServer(); await settle();
        expect(page.receiptRecovery).toBeNull(); expect(page.cart).toStrictEqual([]); expect(notice()?.textContent).toContain("No vuelvas a cobrarla"); untouched();
      });
      it("blocks any checkout, selection or second release while the release dialog is open", async () => {
        const id = await lose(); operations.get.mockReturnValue(of(registered(id))); page.leaveOperationInServer(); await settle();
        let answer!: (value: boolean) => void; confirm.confirm.mockReturnValueOnce(new Promise<boolean>(resolve => { answer = resolve; }));
        page.leaveOperationInServer(); await settle();
        const calls = operations.get.mock.calls.length; page.finalizeSale(); page.leaveOperationInServer(); page.selectServerOperation(existing(), false); await settle();
        expect(confirm.confirm).toHaveBeenCalledTimes(1); expect(operations.get.mock.calls.length).toBe(calls); untouched();
        answer(false); await settle(); expect(page.receiptRecovery?.saleId).toBe(77);
        page.leaveOperationInServer(); await settle(); expect(confirm.confirm).toHaveBeenCalledTimes(2);
      });
      it("separates the registered sale from a pending electronic document and never creates it", async () => {
        const id = await lose();
        operations.get.mockReturnValue(of(registered(id, { receiptState: "PENDING", receiptIntent: { receiptType: "RECEIPT",
          payload: { documentType: "RECEIPT", billingSeriesId: 21, customerName: null, customerDocument: null } } })));
        page.leaveOperationInServer(); await settle();
        expect(notice()?.textContent).toContain("No vuelvas a cobrarla"); expect(notice()?.textContent).toContain("Comprobante pendiente de creación");
        expect(page.receiptRecovery?.creationState).toBe("NOT_STARTED"); expect(page.receiptRecovery?.saleId).toBe(77);
        page.leaveOperationInServer(); await settle();
        expect(confirm.confirm.mock.calls.at(-1)![0].description).toContain("comprobante");
        untouched();
      });
      it("shows a located DRAFT as a local draft and never as fiscal acceptance", async () => {
        const id = await lose();
        operations.get.mockReturnValue(of(registered(id, { receiptState: "LOCATED", documentId: 901, documentStatus: "DRAFT",
          receiptIntent: { receiptType: "INVOICE", payload: null } })));
        page.leaveOperationInServer(); await settle();
        expect(notice()?.textContent).toContain("Borrador local; pendiente de procesamiento fiscal");
        expect(notice()?.textContent).toContain("No vuelvas a cobrarla"); expect(notice()?.textContent).not.toMatch(/aceptad[oa] por|aceptación confirmada/i);
        untouched();
      });
      it("keeps an unavailable result visible, asks before releasing and keeps a verifiable reference", async () => {
        const id = await lose(); operations.get.mockReturnValue(of({ ...existing("RESULT_UNAVAILABLE"), operationId: id, command: null }));
        confirm.confirm.mockReturnValueOnce(Promise.resolve(false)); page.leaveOperationInServer(); await settle();
        expect(page.errorMessage).toContain("ya se registró"); expect(page.errorMessage).toContain("detalle ya no está disponible");
        expect(page.errorMessage).toContain("no repitas el cobro"); expect(text()).not.toContain("Todavía no sabemos");
        expect(confirm.confirm.mock.calls[0][0].description).toContain("No repitas el cobro");
        expect(confirm.confirm.mock.calls[0][0].description).toContain(id.slice(0, 8));
        expect(page.pendingSaleRequest?.operationId).toBe(id); expect(page.cart).toHaveLength(1);
        page.leaveOperationInServer(); await settle();
        expect(page.pendingSaleRequest).toBeNull(); expect(page.receiptRecovery).toBeNull(); expect(page.cart).toStrictEqual([]);
        expect(page.warningMessage).toContain("No repitas el cobro"); expect(page.warningMessage).toContain(id.slice(0, 8)); untouched();
      });
      it("states that a cancelled preparation cannot execute and reuses the explicit revalidation", async () => {
        const id = await lose(); operations.get.mockReturnValue(of({ ...existing("CANCELLED"), operationId: id, command: null }));
        page.leaveOperationInServer(); await settle();
        expect(text()).toContain("Preparación cancelada: no puede ejecutarse"); expect(text()).not.toContain("Operación conservada en Operaciones pendientes");
        expect(page.pendingSaleRequest).toBeNull(); expect(page.receiptRecovery).toBeNull();
        expect(page.cart).toHaveLength(1); expect(page.cart.every(item => item.requiresRevalidation)).toBe(true); untouched();
      });
      it("keeps a PREPARED operation durable, releases the screen and warns that it proves nothing about a running checkout", async () => {
        const id = await lose();
        page.leaveOperationInServer(); await settle();
        expect(page.warningMessage).toContain("Preparación conservada en Operaciones pendientes");
        expect(page.warningMessage).toContain("no repitas esta misma compra con otra operación");
        expect(page.warningMessage).not.toMatch(/no se registr|no se cobr/i);
        expect(page.pendingSaleRequest).toBeNull(); expect(page.cart).toStrictEqual([]); untouched();
        expect(id).toMatch(/^[0-9a-f-]{36}$/);
      });
      const invalid: Array<[string, (id: string) => unknown]> = [
        ["another operation", () => registered("00000000-0000-4000-8000-0000000000ff")],
        ["a quote origin", id => ({ ...registered(id), origin: "QUOTE", quoteId: 5 })],
        ["a legacy protocol", id => ({ ...registered(id), protocolVersion: 0, origin: "LEGACY" })],
        ["an unknown state", id => ({ ...registered(id), state: "RETIRED" })],
        ["a completed state without a sale", id => ({ ...registered(id), saleId: null })],
        ["a prepared state with a sale", id => ({ ...existing("PREPARED"), operationId: id, saleId: 77 })],
        ["another cash register", id => registered(id, { cashRegisterSessionId: 99 })],
        ["an empty body", () => null],
      ];
      for (const [label, build] of invalid) {
        it("keeps every local field untouched for " + label, async () => {
          const id = await lose(); const request = page.pendingSaleRequest, recovery = page.receiptRecovery;
          const cart = structuredClone(page.cart), payments = structuredClone(page.payments);
          operations.get.mockReturnValue(of(build(id) as SaleOperation));
          page.leaveOperationInServer(); await settle();
          expect(page.pendingSaleRequest).toBe(request); expect(page.receiptRecovery).toBe(recovery);
          expect(page.cart).toStrictEqual(cart); expect(page.payments).toStrictEqual(payments);
          expect(page.errorMessage).not.toBe(""); expect(confirm.confirm).not.toHaveBeenCalled(); untouched();
        });
      }
      it("does not apply a late answer after the credential changed", async () => {
        const id = await lose(); const response = new Subject<SaleOperation>(); operations.get.mockReturnValue(response);
        page.leaveOperationInServer(); token = "synthetic-other-credential";
        response.next(registered(id)); response.complete(); await settle();
        expect(page.visibleRecoveryResult).toBeNull(); expect(page.receiptRecovery?.saleId ?? null).toBeNull();
        expect(page.pendingSaleRequest?.operationId).toBe(id); untouched();
      });
    });

    describe("D4 original cash register", () => {
      const closedCash = { id: 7, status: "CLOSED" } as unknown as CashRegisterResponse;
      beforeEach(() => { page.cart = []; page.payments = [{ paymentMethod: "CASH", amount: 0, reference: "" }]; });
      const adoptAndFail = async (answer: unknown, failure: unknown = new HttpErrorResponse({ status: 409, error: { message: "Cash register session is not OPEN" } })) => {
        const operation = existing(); operations.get.mockReturnValue(of(operation));
        page.selectServerOperation(operation, false); await settle();
        expect(cashApi.getById).not.toHaveBeenCalled();
        cashApi.getById.mockReturnValue(answer as never); sales.create.mockReturnValue(throwError(() => failure));
        page.confirmPreparedResume(); await settle();
      };
      // After an uncertain failure the main action is COMPROBAR RESULTADO; the resume/cancel actions return once the same operation is read.
      const verifyAgain = async () => { operations.get.mockReturnValue(of(existing())); page.finalizeSale(); await settle(); };
      it("makes no cash request while a recovered preparation is only adopted", async () => {
        const operation = existing(); operations.get.mockReturnValue(of(operation)); page.selectServerOperation(operation, false); await settle();
        expect(cashApi.getById).not.toHaveBeenCalled(); expect(button("Reanudar preparación conservada")).toBeDefined();
      });
      it("explains a verified closed original cash register and withholds the resume action", async () => {
        await adoptAndFail(of(closedCash));
        expect(cashApi.getById).toHaveBeenCalledWith(7, expect.any(HttpContext));
        expect(text()).toContain("La caja original #7 ya está cerrada"); expect(text()).not.toContain("Cash register session is not OPEN");
        await verifyAgain();
        expect(text()).toContain("La caja original #7 ya está cerrada");
        expect(button("Reanudar preparación conservada")).toBeUndefined(); expect(button("Cancelar preparación para revisar el carrito")).toBeDefined();
        page.confirmPreparedResume(); await settle(); expect(sales.create).toHaveBeenCalledTimes(1); expect(operations.prepare).not.toHaveBeenCalled();
        expect(documents.createFromSale).not.toHaveBeenCalled();
      });
      for (const [label, answer] of [["an open register", of({ id: 7, status: "OPEN" })], ["another register", of({ id: 8, status: "CLOSED" })],
        ["a failed read", throwError(() => new HttpErrorResponse({ status: 503 }))],
        ["an unavailable register", throwError(() => new HttpErrorResponse({ status: 404 }))],
        ["a denied read", throwError(() => new HttpErrorResponse({ status: 403 }))],
        ["a network failure", throwError(() => new HttpErrorResponse({ status: 0 }))]] as const) {
        it("makes no closure claim for " + label, async () => {
          await adoptAndFail(answer);
          expect(text()).not.toContain("ya está cerrada"); expect(text()).toContain(UNCERTAIN);
          await verifyAgain(); expect(text()).not.toContain("ya está cerrada"); expect(button("Reanudar preparación conservada")).toBeDefined();
        });
      }
      it("does not attribute an unrelated conflict to the cash register", async () => {
        await adoptAndFail(of({ id: 7, status: "OPEN" }), new HttpErrorResponse({ status: 409, error: { message: "Insufficient stock for product QA" } }));
        expect(text()).not.toContain("caja original"); expect(text()).toContain(UNCERTAIN);
      });
    });

    describe("D5 recent sales action", () => {
      it("offers an explicit recent-sales query next to an uncertain result and loads nothing by itself", async () => {
        await lose(); expect(operations.list).not.toHaveBeenCalled();
        const recent = button("Consultar ventas recientes"); expect(recent).toBeDefined();
        recent!.click(); await settle();
        expect(operations.list).toHaveBeenCalledExactlyOnceWith(0, expect.any(HttpContext), undefined, false);
        untouched();
      });
    });
  });
});
