import { afterEach, beforeEach, describe, expect, it, vi, type Mocked } from "vitest";
import { HttpErrorResponse, provideHttpClient, withXhr } from "@angular/common/http";
import { provideHttpClientTesting, HttpTestingController } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { EMPTY, of, Subject, throwError } from "rxjs";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { ProductService } from "../catalog/data/product.service";
import { WarehouseService } from "../inventory/data/warehouse.service";
import { CashRegisterService } from "../sales/data/cash-register.service";
import { PosService } from "../sales/data/pos.service";
import { PosProductResponse } from "../sales/data/sales.models";
import { QuoteService } from "./data/quote.service";
import { QuoteResponse } from "./data/quotes.models";
import { QuoteConvertPageComponent } from "./quote-convert-page.component";
import { AuthService } from "../../core/auth/auth.service";
import { createAuthDouble } from "../../core/auth/testing/auth-double";
import { SaleOperationsService } from "../sales/data/sale-operations.service";
import { createOperationDouble, preparedOperation } from "../sales/testing/sale-operation-double";

describe("P1-B quote confirmation and recovery", () => {
  let fixture: ReturnType<typeof TestBed.createComponent<QuoteConvertPageComponent>> | undefined;
  let page: QuoteConvertPageComponent;
  let quotes: Mocked<Pick<QuoteService, "getById" | "convertToSale">>;
  let pos: Mocked<Pick<PosService, "snapshot">>;
  let confirm: Mocked<Pick<ConfirmDialogService, "confirm">>;
  let http: HttpTestingController | undefined;
  let operations: ReturnType<typeof createOperationDouble>;
  const quote = (): QuoteResponse => ({ id: 9, quoteNumber: "Q-QA", customerName: "Synthetic", customerDocument: null,
    customerEmail: null, customerPhone: null, status: "DRAFT", issueDate: "2026-10-17", expiresAt: "2099-01-01",
    sentAt: null, convertedSaleId: null, subtotalAmount: 8, discountAmount: 0, totalAmount: 8,
    notes: null, createdBy: "qa", items: [{ id: 91, productId: 101, quantity: 1, unitPrice: 8, discountAmount: 0, lineTotal: 8 }] });
  const settle = async () => {
    const mounted = fixture!;
    mounted.detectChanges();
    await mounted.whenStable();
    mounted.detectChanges();
  };
  beforeEach(async () => {
    fixture = undefined;
    http = undefined;
    sessionStorage.removeItem("erp_quote_conversion_pending_9");
    quotes = {
      getById: vi.fn<QuoteService["getById"]>(),
      convertToSale: vi.fn<QuoteService["convertToSale"]>(),
    };
    quotes.getById.mockReturnValue(of(quote()));
    quotes.convertToSale.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 422, error: { message: "Synthetic" } })));
    pos = { snapshot: vi.fn<PosService["snapshot"]>() };
    pos.snapshot.mockReturnValue(of([{ productId: 101, sku: "QA", name: "Synthetic", barcode: null, salePrice: 10,
      quantityPolicy: "WHOLE", stockAvailable: 10 }]));
    confirm = { confirm: vi.fn<ConfirmDialogService["confirm"]>() };
    confirm.confirm.mockReturnValue(Promise.resolve(true));
    operations = createOperationDouble();
    await TestBed.configureTestingModule({ imports: [QuoteConvertPageComponent], providers: [
      provideZonelessChangeDetection(), provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => "9" } } } },
      { provide: QuoteService, useValue: quotes }, { provide: PosService, useValue: pos },
      { provide: ProductService, useValue: { list: () => of({ content: [] }) } },
      { provide: WarehouseService, useValue: { list: () => of([{ id: 1, active: true, code: "QA", name: "Synthetic" }]) } },
      { provide: CashRegisterService, useValue: { current: () => of({ id: 7, status: "OPEN" }) } },
      { provide: ConfirmDialogService, useValue: confirm },
      { provide: SaleOperationsService, useValue: operations },
      { provide: AuthService, useValue: createAuthDouble({ credentialChanges$: EMPTY, getSessionId: () => "synthetic-quote-token", me: () => of({ id: "quote-owner", username: "synthetic", email: "quote-owner@example.invalid", roles: ["CAJERO"] }) }) },
    ] }).compileComponents();
    http = TestBed.inject(HttpTestingController); fixture = TestBed.createComponent(QuoteConvertPageComponent); page = fixture.componentInstance;
    await settle(); page.form.controls.warehouseId.setValue(1); page.setPaymentAmount(0, "10");
  });
  afterEach(() => {
    try {
      http?.verify();
    } finally {
      try {
        fixture?.destroy();
      } finally {
        try {
          sessionStorage.removeItem("erp_quote_conversion_pending_9");
        } finally {
          vi.restoreAllMocks();
        }
      }
    }
  });

  it("requires live proposal and preserves historical quote amounts", async () => {
    page.convert(); await settle(); expect(quotes.convertToSale).not.toHaveBeenCalled();
    page.refreshProposal(); await settle();
    expect(page.quote!.totalAmount).toBe(8); expect(page.quote!.items[0].unitPrice).toBe(8); expect(page.proposalTotal).toBe(10);
    page.convert(); await settle();
    const body = quotes.convertToSale.mock.lastCall![1];
    expect(body.confirmedTotal).toBe(10); expect(body.items).toStrictEqual([{ quoteItemId: 91, quantity: 1, discountAmount: 0, confirmedUnitPrice: 10 }]);
    expect(Object.isFrozen(body)).toBe(true); expect(page.quote!.totalAmount).toBe(8);
  });
  it("does not truncate invalid payment precision", async () => {
    page.refreshProposal(); page.setPaymentAmount(0, "10.001"); page.normalizePaymentAmountOnBlur(0); page.convert(); await settle();
    expect(page.payments[0].amount).toBe("10.001"); expect(quotes.convertToSale).not.toHaveBeenCalled();
  });
  it("enforces electronic payment ceiling against proposed not historical total", async () => {
    page.refreshProposal(); page.setPaymentMethod(0, "CARD"); page.setPaymentAmount(0, "10.01"); page.convert(); await settle();
    expect(quotes.convertToSale).not.toHaveBeenCalled(); expect(page.errorMessage).toContain("electrónicos");
  });
  it("invalidates confirmation after edits while the dialog is open", async () => {
    page.refreshProposal(); let resolve!: (ok: boolean) => void;
    confirm.confirm.mockReturnValue(new Promise<boolean>(r => resolve = r));
    page.convert(); page.setPaymentAmount(0, "11"); resolve(true); await settle();
    expect(quotes.convertToSale).not.toHaveBeenCalled(); expect(page.errorMessage).toContain("confirma nuevamente");
  });
  it("keeps the same operation after a response is lost", async () => {
    page.refreshProposal(); quotes.convertToSale.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    page.convert(); await settle(); const first = quotes.convertToSale.mock.calls[0][1];
    page.setPaymentAmount(0, "20"); expect(page.payments[0].amount).toBe("10");
    page.convert(); await settle();
    expect(quotes.convertToSale.mock.calls.length).toBe(1); expect(operations.get).toHaveBeenCalledTimes(1);
    page.resumePreparedConversion(); await settle();
    expect(quotes.convertToSale.mock.calls.length).toBe(2); expect(quotes.convertToSale.mock.lastCall![1]).toStrictEqual(first);
    expect(page.pendingRequest!.operationId).toBe(first.operationId);
  });

  it("renders a delayed proposal and a lost conversion response without another interaction", async () => {
    const mounted = fixture!;
    const root: HTMLElement = mounted.nativeElement;
    const proposal = new Subject<PosProductResponse[]>();
    const conversion = new Subject<QuoteResponse>();
    pos.snapshot.mockReturnValue(proposal);
    quotes.convertToSale.mockReturnValue(conversion);
    mounted.autoDetectChanges();
    await mounted.whenStable();

    const button = (label: string) => [...root.querySelectorAll('button')]
      .find(candidate => candidate.textContent?.trim() === label)!;
    button("Revalidar precios y disponibilidad").click();
    await mounted.whenStable();
    expect(root.textContent).toContain("Revalidación pendiente");
    proposal.next([{ productId: 101, sku: "QA", name: "Synthetic", barcode: null, salePrice: 10,
      quantityPolicy: "WHOLE", stockAvailable: 10 }]);
    proposal.complete();
    await mounted.whenStable();
    expect(root.textContent).not.toContain("Revalidación pendiente");

    button("Convertir a venta").click();
    await mounted.whenStable();
    expect(quotes.convertToSale).toHaveBeenCalledTimes(1);
    const expected = operations.prepare.mock.lastCall![0];
    conversion.error(new HttpErrorResponse({ status: 504, error: { message: "Respuesta sintética perdida" } }));
    await mounted.whenStable();
    // COMM-RECOVERY-1: an uncertain answer renders the approved wording, never the upstream detail.
    expect(root.textContent).toContain("No se pudo confirmar si la cotización se convirtió en venta. No repitas la conversión ni el cobro.");
    expect(root.textContent).not.toContain("Respuesta sintética perdida");
    expect(page.pendingRequest?.operationId).toBe(expected.operationId);
    expect(page.form.disabled).toBe(true);
    expect(quotes.convertToSale).toHaveBeenCalledTimes(1);
  });
  it("requires new live review after a price conflict without changing quote history", async () => {
    page.refreshProposal();
    quotes.convertToSale.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: {
      code: "PRICE_CONFIRMATION_REQUIRED", confirmedTotal: 10, proposedTotal: 12,
      changes: [{ productId: 101, confirmedUnitPrice: 10, currentUnitPrice: 12 }] } })));
    page.convert(); await settle();
    expect(page.proposalTotal).toBeNull(); expect(page.pendingRequest).not.toBeNull();
    expect(page.quote!.totalAmount).toBe(8); expect(page.errorMessage).toContain("10 → 12");
    page.convert(); await settle(); expect(quotes.convertToSale).toHaveBeenCalledTimes(1);
  });
  it("restores an uncertain conversion with the original body and amounts after remount", async () => {
    page.refreshProposal(); quotes.convertToSale.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 504 })));
    page.convert(); await settle(); const first = quotes.convertToSale.mock.calls[0][1];
    fixture!.destroy(); fixture = TestBed.createComponent(QuoteConvertPageComponent); page = fixture.componentInstance; await settle();
    expect(page.pendingRequest).toBeNull(); expect(quotes.convertToSale).toHaveBeenCalledTimes(1);
    const operation = preparedOperation(operations.prepare.mock.calls[0][0]);
    page.recoverOperation(operation, false); await settle();
    expect(page.pendingRequest).toStrictEqual(first); expect(page.payments[0].amount).toBe("10.00");
    expect(page.form.disabled).toBe(true); page.resumePreparedConversion(); await settle();
    expect(quotes.convertToSale.mock.lastCall![1]).toStrictEqual(first); expect(quotes.convertToSale).toHaveBeenCalledTimes(2);
  });
  it("invalidates proposal when the warehouse changes", async () => {
    page.refreshProposal(); expect(page.proposalTotal).toBe(10);
    page.form.controls.warehouseId.setValue(2); page.convert(); await settle();
    expect(page.proposalTotal).toBeNull(); expect(quotes.convertToSale).not.toHaveBeenCalled();
  });
  it("does not release an operation whose persisted result requires review", async () => {
    page.refreshProposal(); quotes.convertToSale.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409,
      error: { code: "OPERATION_RESULT_UNAVAILABLE", message: "Requires review" } })));
    page.convert(); await settle(); const body = quotes.convertToSale.mock.calls[0][1];
    expect(page.pendingRequest).toStrictEqual(body); page.setPaymentAmount(0, "20");
    expect(page.payments[0].amount).toBe("10"); expect(quotes.convertToSale).toHaveBeenCalledTimes(1);
  });

  it("prepares the original quote command before conversion without inventing receipt intent", async () => {
    const prepared = new Subject<ReturnType<typeof preparedOperation>>(); operations.prepare.mockReturnValue(prepared);
    page.refreshProposal(); page.convert(); await settle(); expect(quotes.convertToSale).not.toHaveBeenCalled();
    const request = operations.prepare.mock.lastCall![0];
    expect(request.origin).toBe("QUOTE"); expect(request.quoteId).toBe(9); expect(request.command).toBeNull(); expect(request.receiptIntent).toBeNull();
    expect(request.quoteCommand!.operationId).toBe(request.operationId);
    prepared.next(preparedOperation(request)); prepared.complete(); await settle();
    expect(quotes.convertToSale).toHaveBeenCalledTimes(1);
    expect(quotes.convertToSale).toHaveBeenCalledWith(9, request.quoteCommand!, expect.anything());
    expect(quotes.convertToSale.mock.calls[0][1]).toStrictEqual(request.quoteCommand);
  });
  it("never converts after a lost preparation response and retains the same identity for a server query", async () => {
    operations.prepare.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 504 })));
    page.refreshProposal(); page.convert(); await settle(); const request = page.pendingRequest;
    expect(quotes.convertToSale).not.toHaveBeenCalled(); expect(page.errorMessage).toContain("No se envió la conversión");
    page.convert(); await settle(); expect(operations.get.mock.lastCall![0]).toBe(request!.operationId);
    expect(page.pendingRequest).toBe(request); expect(quotes.convertToSale).not.toHaveBeenCalled();
  });
  it("queries a completed conversion without dispatching another commercial request", async () => {
    page.refreshProposal(); page.convert(); await settle(); const request = operations.prepare.mock.calls[0][0];
    const operation = { ...preparedOperation(request), state: "COMPLETED" as const, saleId: 77, quoteCommand: null };
    operations.get.mockReturnValue(of(operation)); page.recoverOperation(operation, true); await settle();
    expect(page.quote!.convertedSaleId).toBe(77); expect(page.pendingRequest).toBeNull(); expect(quotes.convertToSale).toHaveBeenCalledTimes(1);
  });
  it("keeps the frozen price-conflict operation until cancellation is explicitly confirmed", async () => {
    page.refreshProposal(); quotes.convertToSale.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: {
      code: "PRICE_CONFIRMATION_REQUIRED", confirmedTotal: 10, proposedTotal: 12, changes: [] } })));
    page.convert(); await settle(); const request = page.pendingRequest;
    page.setPaymentAmount(0, "12"); expect(page.payments[0].amount).toBe("10"); expect(page.pendingRequest).toBe(request);
    page.cancelPreparation(); await settle(); expect(operations.cancel.mock.lastCall![0]).toBe(request!.operationId);
    expect(page.pendingRequest).toBeNull(); expect(page.proposalTotal).toBeNull(); expect(page.quote!.totalAmount).toBe(8);
  });
  describe("COMM-RECOVERY-1 conversion outcomes", () => {
    const UNCERTAIN = "No se pudo confirmar si la cotización se convirtió en venta. No repitas la conversión ni el cobro. Comprueba el resultado de esta operación.";
    const lose = async (error: unknown) => {
      page.refreshProposal(); quotes.convertToSale.mockReturnValue(throwError(() => error)); page.convert(); await settle();
    };
    const once = () => { expect(quotes.convertToSale).toHaveBeenCalledTimes(1); expect(operations.prepare).toHaveBeenCalledTimes(1); };
    for (const [label, error] of [["a lost response", new HttpErrorResponse({ status: 0 })], ["a gateway timeout", new HttpErrorResponse({ status: 504 })],
      ["throttling", new HttpErrorResponse({ status: 429 })], ["a server error", new HttpErrorResponse({ status: 500 })],
      ["an application 404", new HttpErrorResponse({ status: 404, error: { message: "Server detail marker" } })],
      ["an application 422", new HttpErrorResponse({ status: 422, error: { message: "Server detail marker" } })],
      ["an uncoded 409", new HttpErrorResponse({ status: 409, error: { message: "Server detail marker" } })],
      ["a malformed price conflict", new HttpErrorResponse({ status: 409, error: { code: "PRICE_CONFIRMATION_REQUIRED", confirmedTotal: 10 } })]] as const) {
      it("keeps " + label + " uncertain and never asserts that the conversion failed", async () => {
        await lose(error);
        expect(page.errorMessage).toBe(UNCERTAIN); expect(page.pendingRequest).not.toBeNull(); once();
      });
    }
    it("reports OPERATION_BUSY as possibly running", async () => {
      await lose(new HttpErrorResponse({ status: 409, error: { code: "OPERATION_BUSY" } }));
      expect(page.errorMessage).toContain("podría estar ejecutándose"); expect(page.errorMessage).toContain("No repitas la conversión ni el cobro"); once();
    });
    it("reports a registered or purged result as registered, never as a rejection", async () => {
      await lose(new HttpErrorResponse({ status: 409, error: { code: "OPERATION_RESULT_UNAVAILABLE" } }));
      expect(page.errorMessage).toContain("ya se registró"); expect(page.errorMessage).not.toMatch(/rechaz|No se pudo convertir/i); once();
    });
    it("explains a purged completed conversion with a verifiable reference and keeps the identity", async () => {
      page.refreshProposal(); page.convert(); await settle(); const request = operations.prepare.mock.calls[0][0];
      const purged = { ...preparedOperation(request), state: "RESULT_UNAVAILABLE" as const, saleId: null, quoteCommand: null };
      operations.get.mockReturnValue(of(purged)); page.recoverOperation(purged, false); await settle();
      expect(page.errorMessage).toContain("ya se registró"); expect(page.errorMessage).toContain("no repitas la conversión ni el cobro");
      expect(page.errorMessage).toContain(request.operationId.slice(0, 8)); expect(page.pendingRequest).not.toBeNull();
      expect(operations.prepare).toHaveBeenCalledTimes(1);
    });
    it("keeps an uncertain cancellation conservative and a cancelled-already-completed answer registered", async () => {
      await lose(new HttpErrorResponse({ status: 0 }));
      operations.cancel.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
      page.cancelPreparation(); await settle();
      expect(page.errorMessage).toContain("No se pudo confirmar si la preparación se canceló"); expect(page.pendingRequest).not.toBeNull();
      operations.cancel.mockReturnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { code: "OPERATION_ALREADY_COMPLETED" } })));
      page.cancelPreparation(); await settle();
      expect(page.errorMessage).toContain("ya se registró"); expect(page.pendingRequest).not.toBeNull(); once();
    });
  });
});
