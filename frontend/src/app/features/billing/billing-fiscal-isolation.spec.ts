import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { provideZonelessChangeDetection } from "@angular/core";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AuthService } from "../../core/auth/auth.service";
import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { BillingDocumentDetailPageComponent } from "./billing-document-detail-page.component";
import { ElectronicDocumentResponse } from "./data/billing.models";
import { FISCAL_ISSUANCE_DISABLED_NOTICE } from "./data/fiscal-issuance.service";
import { fiscalIssuanceProvider } from "./testing/fiscal-issuance-double";

const endpoint = "/api/v1/billing/documents/71";
const timestamp = "2026-01-01T12:00:00Z";
const document = (status: ElectronicDocumentResponse["status"], extra: Partial<ElectronicDocumentResponse> = {}): ElectronicDocumentResponse => ({
  id: 71, saleId: 72, billingSeriesId: 73, documentType: "RECEIPT", status, environment: "LOCAL", series: "B001", number: 71, fullNumber: "B001-71",
  customerName: "Cliente sintetico", customerDocument: null, subtotalAmount: 100, taxAmount: 18, totalAmount: 118,
  xmlGeneratedAt: status === "DRAFT" ? null : timestamp, signedAt: null, sentAt: null, providerTicket: null, providerMessage: null,
  createdAt: timestamp, updatedAt: timestamp, items: [], ...extra,
});

describe("COMM-RECOVERY-2 billing detail never offers a fiscal mutation without the explicit capability", () => {
  let fixture: ComponentFixture<BillingDocumentDetailPageComponent>;
  let http: HttpTestingController;
  afterEach(() => { try { http.verify(); } finally { TestBed.resetTestingModule(); vi.restoreAllMocks(); } });

  const mount = async (state: "SIMULATION" | "DISABLED" | "UNKNOWN", doc: ElectronicDocumentResponse) => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection(), provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(), fiscalIssuanceProvider(state),
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: "71" }), queryParamMap: convertToParamMap({}) } } },
      { provide: ConfirmDialogService, useValue: { confirm: () => new Promise<boolean>(() => undefined) } }] });
    vi.spyOn(TestBed.inject(AuthService), "getSessionId").mockReturnValue("verified-billing-fixture");
    fixture = TestBed.createComponent(BillingDocumentDetailPageComponent);
    http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    http.expectOne({ method: "GET", url: "/api/v1/auth/me" }).flush({ id: "qa-billing", username: "qa", email: "qa@example.test", roles: ["ADMIN"] });
    await fixture.whenStable();
    http.expectOne({ method: "GET", url: endpoint }).flush(doc);
    http.expectOne({ method: "GET", url: endpoint + "/history" }).flush([]);
    if (doc.xmlGeneratedAt) http.expectOne({ method: "GET", url: endpoint + "/xml" }).flush(null, { status: 404, statusText: "Not Found" });
    await fixture.whenStable();
    return fixture.nativeElement as HTMLElement;
  };

  it.each(["DISABLED", "UNKNOWN"] as const)("hides generate, sign and send for every state when the capability is %s and says so", async state => {
    for (const status of ["DRAFT", "GENERATED", "SIGNED"] as const) {
      TestBed.resetTestingModule();
      const root = await mount(state, document(status));
      expect(root.querySelector(".action-generate"), `${state} ${status} generate`).toBeNull();
      expect(root.querySelector(".action-sign"), `${state} ${status} sign`).toBeNull();
      expect(root.querySelector(".action-send"), `${state} ${status} send`).toBeNull();
      expect(root.textContent).toContain(FISCAL_ISSUANCE_DISABLED_NOTICE);
      expect(root.textContent).toContain("no constituye un comprobante de pago oficial");
      expect(root.querySelector("h1")?.textContent).toContain("Detalle de comprobante");
    }
  });

  it("offers the workflow actions only with the simulation capability", async () => {
    const root = await mount("SIMULATION", document("DRAFT"));
    expect(root.querySelector(".action-generate")).not.toBeNull();
    expect(root.textContent).not.toContain(FISCAL_ISSUANCE_DISABLED_NOTICE);
  });
});
