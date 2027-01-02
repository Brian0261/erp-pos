import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { of } from "rxjs";
import { AuthService } from "../../../core/auth/auth.service";
import { createMockedAuthDouble } from "../../../core/auth/testing/auth-double";
import { FiscalIssuanceService } from "../../billing/data/fiscal-issuance.service";
import { createFiscalIssuanceDouble } from "../../billing/testing/fiscal-issuance-double";
import { SaleOperation, SaleOperationsService } from "../data/sale-operations.service";
import { createOperationDouble, preparedOperation } from "../testing/sale-operation-double";
import { SaleOperationRecoveryComponent } from "./sale-operation-recovery.component";

const ID = "00000000-0000-4000-8000-000000000009";
const fiscalRow = (type: "RECEIPT" | "INVOICE" | "TICKET"): SaleOperation => preparedOperation({ protocolVersion: 1, origin: "POS", operationId: ID,
  command: { operationId: ID, warehouseId: 1, confirmedTotal: 10, items: [{ productId: 1, quantity: 1, confirmedUnitPrice: 10 }], payments: [{ paymentMethod: "CASH", amount: 10 }] },
  quoteId: null, quoteCommand: null,
  receiptIntent: { receiptType: type, payload: type === "TICKET" ? null : { documentType: type, billingSeriesId: 5 } as never } });

describe("COMM-RECOVERY-2 prepared fiscal operations under the disabled capability", () => {
  let fixture: ReturnType<typeof TestBed.createComponent<SaleOperationRecoveryComponent>>, panel: SaleOperationRecoveryComponent;
  let capability: ReturnType<typeof createFiscalIssuanceDouble>;
  let operations: ReturnType<typeof createOperationDouble>;
  let http: HttpTestingController;
  const settle = async () => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await fixture.whenStable(); fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); };
  const text = () => ((fixture.nativeElement as HTMLElement).textContent ?? "").replace(/\s+/g, " ");
  const buttons = () => Array.from((fixture.nativeElement as HTMLElement).querySelectorAll("button")).map(b => b.textContent!.trim());
  beforeEach(async () => {
    capability = createFiscalIssuanceDouble("DISABLED");
    operations = createOperationDouble();
    await TestBed.configureTestingModule({ imports: [SaleOperationRecoveryComponent], providers: [provideZonelessChangeDetection(), provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(),
      { provide: FiscalIssuanceService, useValue: capability }, { provide: SaleOperationsService, useValue: operations },
      { provide: AuthService, useValue: createMockedAuthDouble({ getSessionId: () => "synthetic-token", me: () => of({ id: "owner", username: "qa", email: "qa@example.test", roles: ["CAJERO"] }) }) }] }).compileComponents();
    fixture = TestBed.createComponent(SaleOperationRecoveryComponent); panel = fixture.componentInstance; http = TestBed.inject(HttpTestingController); await settle();
  });
  afterEach(() => { try { fixture.destroy(); http.verify(); } finally { vi.restoreAllMocks(); TestBed.resetTestingModule(); } });

  const select = async (row: SaleOperation) => {
    operations.get.mockReturnValue(of(row));
    panel.toggle(); await settle();
    panel.select(row.operationId); await settle();
  };

  it.each(["RECEIPT", "INVOICE"] as const)("shows a prepared %s as not executable, hides resuming it and keeps cancelling available", async type => {
    await select(fiscalRow(type));
    expect(text()).toContain("No ejecutable: la emisión fiscal integrada está deshabilitada");
    expect(text()).toContain("registra una nueva venta como Nota de venta");
    expect(buttons()).not.toContain("Revisar y reanudar esta operación");
    expect(buttons()).toContain("Cancelar preparación");
  });

  it("keeps resuming a prepared internal sale note", async () => {
    await select(fiscalRow("TICKET"));
    expect(text()).not.toContain("No ejecutable");
    expect(buttons()).toContain("Revisar y reanudar esta operación");
  });

  it("does not assert non-executability while the capability is only unknown: the backend decides", async () => {
    capability.set("UNKNOWN");
    await select(fiscalRow("RECEIPT"));
    expect(text()).not.toContain("No ejecutable");
    expect(buttons()).toContain("Revisar y reanudar esta operación");
  });
});
