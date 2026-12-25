import { AuthService } from "../../core/auth/auth.service";
import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, convertToParamMap, provideRouter } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { BillingDocumentDetailPageComponent } from "./billing-document-detail-page.component";
import { BillingXmlResponse, ElectronicDocumentHistoryResponse, ElectronicDocumentResponse } from "./data/billing.models";
import { fiscalIssuanceProvider } from "./testing/fiscal-issuance-double";

const endpoint = "/api/v1/billing/documents/71";
const timestamp = "2026-01-01T12:00:00Z";
const draft: ElectronicDocumentResponse = {
  id: 71, saleId: 72, billingSeriesId: 73, documentType: "RECEIPT", status: "DRAFT",
  environment: "LOCAL", series: "B001", number: 71, fullNumber: "B001-71",
  customerName: "Cliente sintetico", customerDocument: null,
  subtotalAmount: 100, taxAmount: 18, totalAmount: 118,
  xmlGeneratedAt: null, signedAt: null, sentAt: null,
  providerTicket: null, providerMessage: null, createdAt: timestamp, updatedAt: timestamp, items: [],
};
const generated: ElectronicDocumentResponse = { ...draft, status: "GENERATED", xmlGeneratedAt: timestamp };
const signed: ElectronicDocumentResponse = { ...generated, status: "SIGNED", signedAt: timestamp };
const history: ElectronicDocumentHistoryResponse[] = [
  { id: 1, previousStatus: null, newStatus: "DRAFT", message: "Apertura sintetica",
    changedAt: timestamp, changedBy: "Operador inicial" },
  { id: 2, previousStatus: "DRAFT", newStatus: "GENERATED", message: "Evento sintetico",
    changedAt: "2026-01-02T12:00:00Z", changedBy: "Operador reciente" },
];
const xml: BillingXmlResponse = {
  id: 1, fileType: "GENERATED", fileName: "sintetico.xml", mimeType: "text/xml",
  content: "<Fixture/>", createdAt: timestamp,
};
const unavailable = "Aun no se ha generado el XML. Genera el XML para continuar con la firma y envio.";

describe("BillingDocumentDetailPageComponent en Zoneless", () => {
  let fixture: ComponentFixture<BillingDocumentDetailPageComponent>;
  let http: HttpTestingController;
  let confirm: (answer: boolean) => void;

  beforeEach(async () => {
    const confirmation = new Promise<boolean>(resolve => { confirm = resolve; });
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withXhr()),
        provideHttpClientTesting(),
        fiscalIssuanceProvider(),
        { provide: ActivatedRoute, useValue: { snapshot: {
          paramMap: convertToParamMap({ id: "71" }), queryParamMap: convertToParamMap({}),
        } } },
        { provide: ConfirmDialogService, useValue: { confirm: () => confirmation } },
      ],
    });

    vi.spyOn(TestBed.inject(AuthService), "getSessionId").mockReturnValue("verified-billing-fixture");
    fixture = TestBed.createComponent(BillingDocumentDetailPageComponent);
    http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    http.expectOne({ method: "GET", url: "/api/v1/auth/me" }).flush({
      id: "qa-billing", username: "qa", email: "qa@example.test", roles: ["ADMIN"],
    });
    await fixture.whenStable();
  });

  afterEach(() => http.verify());

  function renderText(selector: string): string {
    const root: HTMLElement = fixture.nativeElement;
    return root.querySelector(selector)?.textContent?.trim() ?? "";
  }

  function xmlNotice(): string {
    const root: HTMLElement = fixture.nativeElement;
    const section = Array.from(root.querySelectorAll(".data-section"))
      .find(element => element.querySelector("h2")?.textContent?.trim() === "XML generado/firmado");
    return section?.querySelector(".ui-alert")?.textContent?.trim() ?? "";
  }

  function actionButton(selector: string): HTMLButtonElement {
    const root: HTMLElement = fixture.nativeElement;
    const button = root.querySelector<HTMLButtonElement>(selector);
    if (!button) throw new Error(`Acción ausente: ${selector}`);
    return button;
  }

  function respondWithDetail(document: ElectronicDocumentResponse): void {
    http.expectOne({ method: "GET", url: endpoint }).flush(document);
    http.expectOne({ method: "GET", url: endpoint + "/history" }).flush(history);
  }

  it("presenta el borrador y su historial ordenado al llegar sin XML", async () => {
    expect(renderText("h1")).toBe("");
    respondWithDetail(draft);
    await fixture.whenStable();

    expect(renderText("h1")).toBe("Detalle de comprobante");
    expect(renderText("header .ui-page-description")).toContain(draft.fullNumber);
    const root: HTMLElement = fixture.nativeElement;
    const rows = Array.from(root.querySelectorAll("tbody tr"), row => row.textContent);
    expect(rows[0]).toContain("Operador reciente");
    expect(rows[1]).toContain("Operador inicial");
    expect(xmlNotice()).toBe(unavailable);
    http.expectNone(endpoint + "/xml");
  });

  it("notifica el XML cuando llega después del detalle", async () => {
    respondWithDetail(generated);
    const request = http.expectOne({ method: "GET", url: endpoint + "/xml" });
    await fixture.whenStable();
    expect(renderText("h1")).toBe("Detalle de comprobante");
    expect(renderText(".xml-summary")).toBe("");

    request.flush(xml);
    await fixture.whenStable();
    expect(renderText(".xml-summary")).toContain(xml.fileName);
    expect(xmlNotice()).toBe("");
  });

  it("mantiene el mensaje de XML no disponible ante un 404 diferido", async () => {
    respondWithDetail(generated);
    const request = http.expectOne({ method: "GET", url: endpoint + "/xml" });
    await fixture.whenStable();

    request.flush(null, { status: 404, statusText: "Not Found" });
    await fixture.whenStable();
    expect(xmlNotice()).toBe(unavailable);
    expect(renderText(".xml-summary")).toBe("");
  });

  it("presenta el error si falla la consulta del comprobante", async () => {
    http.expectOne({ method: "GET", url: endpoint + "/history" }).flush([]);
    http.expectOne({ method: "GET", url: endpoint }).flush(null, {
      status: 500, statusText: "Internal Server Error",
    });
    await fixture.whenStable();
    expect(renderText('[role="alert"]')).toBe("Error interno del servidor. Intenta nuevamente.");
    expect(renderText("h1")).toBe("");
    http.expectNone(endpoint + "/xml");
  });

  describe.each([
    { name: "generación", document: draft, selector: ".action-generate",
      operation: "generate-xml", success: "XML generado correctamente.", response: generated },
    { name: "firma", document: generated, selector: ".action-sign",
      operation: "sign", success: "XML firmado correctamente.", response: signed },
    { name: "envío local", document: signed, selector: ".action-send",
      operation: "send", success: "Enviar a entorno local completado.",
      response: { ...signed, status: "SENT" as const, sentAt: timestamp } },
  ])("$name", ({ document, selector, operation, success, response }) => {
    async function confirmAction() {
      respondWithDetail(document);
      if (document.xmlGeneratedAt) http.expectOne({ method: "GET", url: endpoint + "/xml" }).flush(xml);
      await fixture.whenStable();

      const button = actionButton(selector);
      button.click();
      await fixture.whenStable();
      http.expectNone(endpoint + "/" + operation);

      confirm(true);
      await Promise.resolve(); // Let the confirmation continuation schedule rendering.
      await fixture.whenStable();
      const request = http.expectOne({ method: "POST", url: endpoint + "/" + operation });
      expect.soft(button.disabled).toBe(true);
      http.expectNone(endpoint);
      return { button, request };
    }

    it("muestra procesamiento y publica el éxito antes de que termine la recarga", async () => {
      const { button, request } = await confirmAction();
      request.flush(response);
      await fixture.whenStable();

      expect.soft(button.disabled).toBe(false);
      expect.soft(renderText(".ui-alert--success")).toBe(success);
      respondWithDetail(response);
      http.expectOne({ method: "GET", url: endpoint + "/xml" }).flush(xml);
      await fixture.whenStable();
      expect(renderText(".xml-summary")).toContain(xml.fileName);
    });

    it("habilita la acción y muestra el error sin repetir peticiones", async () => {
      const { button, request } = await confirmAction();
      request.flush({ message: "Fallo sintetico" }, { status: 409, statusText: "Conflict" });
      await fixture.whenStable();

      expect.soft(button.disabled).toBe(false);
      expect(renderText(".ui-alert--error")).toBe("Conflicto: Fallo sintetico");
      http.expectNone(endpoint);
      http.expectNone(endpoint + "/" + operation);
    });
  });
});
