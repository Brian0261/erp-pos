import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { EMPTY, of } from "rxjs";
import { AuthService } from "../../core/auth/auth.service";
import { createAuthDouble } from "../../core/auth/testing/auth-double";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { WarehouseService } from "../inventory/data/warehouse.service";
import { BillingSeriesService } from "../billing/data/billing-series.service";
import { ElectronicDocumentService } from "../billing/data/electronic-document.service";
import { FISCAL_ISSUANCE_DISABLED_NOTICE, FiscalIssuanceService } from "../billing/data/fiscal-issuance.service";
import { createFiscalIssuanceDouble } from "../billing/testing/fiscal-issuance-double";
import { CashRegisterService } from "./data/cash-register.service";
import { PosService } from "./data/pos.service";
import { SalesService } from "./data/sales.service";
import { SaleOperationsService } from "./data/sale-operations.service";
import { PosPageComponent } from "./pos-page.component";
import { createOperationDouble } from "./testing/sale-operation-double";

const series = { id: 5, documentType: "RECEIPT", series: "B001", active: true } as never;

describe("COMM-RECOVERY-2 POS never offers integrated fiscal issuance without the explicit capability", () => {
  let fixture: ReturnType<typeof TestBed.createComponent<PosPageComponent>>, page: PosPageComponent;
  let operations: ReturnType<typeof createOperationDouble>;
  let capability: ReturnType<typeof createFiscalIssuanceDouble>;
  let http: HttpTestingController;
  const product = { productId: 1, name: "Synthetic notebook", sku: "SYN-1", barcode: null, salePrice: 5, stockAvailable: 20, quantityPolicy: "WHOLE" as const };
  const settle = async () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await fixture.whenStable(); fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
  const text = () => ((fixture.nativeElement as HTMLElement).textContent ?? "").replace(/\s+/g, " ");
  const segments = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>(".receipt-segment")).map(b => b.textContent!.replace(/\s+/g, " ").trim());

  const mount = async (initial: "SIMULATION" | "DISABLED" | "UNKNOWN") => {
    sessionStorage.removeItem("erp_pos_sales_draft_v1");
    operations = createOperationDouble();
    capability = createFiscalIssuanceDouble(initial);
    await TestBed.configureTestingModule({ imports: [PosPageComponent], providers: [provideZonelessChangeDetection(), provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(),
      { provide: FiscalIssuanceService, useValue: capability },
      { provide: AuthService, useValue: createAuthDouble({ credentialChanges$: EMPTY, getSessionId: () => "synthetic-pos-fiscal",
        me: () => of({ id: "synthetic-owner", username: "qa", email: "synthetic-owner@example.invalid", roles: ["CAJERO"] }) }) },
      { provide: WarehouseService, useValue: { list: () => of([{ id: 1, code: "SYN", name: "Synthetic store", active: true }]) } },
      { provide: CashRegisterService, useValue: { current: () => of({ id: 7, status: "OPEN", openedByUserId: "synthetic-owner", openedAt: "2026-10-31T13:00:00Z",
        closedAt: null, openingAmount: 0, countedAmount: null, expectedCashAmount: null, differenceAmount: null, notes: null }) } },
      { provide: PosService, useValue: { search: () => of([]), lookup: () => of(product) } },
      { provide: ConfirmDialogService, useValue: { confirm: vi.fn().mockResolvedValue(false) } },
      { provide: SalesService, useValue: { create: vi.fn() } },
      { provide: SaleOperationsService, useValue: operations },
      { provide: BillingSeriesService, useValue: { list: () => of([series]) } }, { provide: ElectronicDocumentService, useValue: {} }] }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PosPageComponent); page = fixture.componentInstance; await settle();
    page.addToCart(product); page.openCheckoutModal(); await settle();
  };
  afterEach(() => { try { http?.verify(); } finally { fixture?.destroy(); sessionStorage.removeItem("erp_pos_sales_draft_v1"); TestBed.resetTestingModule(); } });

  it.each(["DISABLED", "UNKNOWN"] as const)("offers only the internal sale note when the capability is %s", async state => {
    await mount(state);
    expect(segments()).toEqual(["Nota de venta No fiscal"]);
    expect(text()).toContain("La emisión electrónica integrada está deshabilitada");
    expect(text()).toContain("SUNAT Operaciones en Línea");
  });

  it.each(["DISABLED", "UNKNOWN"] as const)("refuses to start a boleta or factura intent when %s and prepares nothing", async state => {
    await mount(state);
    for (const type of ["RECEIPT", "INVOICE"] as const) {
      page.setReceiptType(type);
      await settle();
      expect(page.receiptType).toBe("TICKET");
      expect(page.errorMessage).toBe(FISCAL_ISSUANCE_DISABLED_NOTICE);
    }
    expect(operations.prepare).not.toHaveBeenCalled();
    page.setReceiptType("TICKET");
    expect(page.receiptType).toBe("TICKET");
    expect(page.receiptValidationError).toBe("");
  });

  it("keeps boleta and factura available when the backend reports the simulation capability", async () => {
    await mount("SIMULATION");
    expect(segments()).toEqual(["Nota de venta No fiscal", "Boleta electrónica", "Factura electrónica"]);
    page.setReceiptType("RECEIPT"); await settle();
    expect(page.receiptType).toBe("RECEIPT");
    expect(text()).not.toContain("La emisión electrónica integrada está deshabilitada");
  });

  it("blocks a fiscal intent that already exists locally if the capability stops being available", async () => {
    await mount("SIMULATION");
    page.setReceiptType("RECEIPT"); await settle();
    capability.set("DISABLED"); await settle();
    expect(page.receiptValidationError).toBe(FISCAL_ISSUANCE_DISABLED_NOTICE);
    expect(segments()).toContain("Boleta electrónica");
    expect(operations.prepare).not.toHaveBeenCalled();
  });
});
