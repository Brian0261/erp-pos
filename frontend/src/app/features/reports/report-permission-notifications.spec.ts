import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { afterEach, describe, expect, it } from "vitest";

import { ElectronicDocumentsReportPageComponent } from "./electronic-documents-report-page.component";
import { InventoryMovementsReportPageComponent } from "./inventory-movements-report-page.component";
import { PurchasesReportPageComponent } from "./purchases-report-page.component";
import { QuotesReportPageComponent } from "./quotes-report-page.component";
import { SalesReportPageComponent } from "./sales-report-page.component";
import { TopProductsReportPageComponent } from "./top-products-report-page.component";

const storageKey = 'erp_pos_session:localhost';
const denied = "No tienes permisos para ver este reporte.";
const unavailable = "No se pudo validar permisos del usuario.";

describe.each([
  { name: "comprobantes", component: ElectronicDocumentsReportPageComponent },
  { name: "movimientos", component: InventoryMovementsReportPageComponent },
  { name: "compras", component: PurchasesReportPageComponent },
  { name: "cotizaciones", component: QuotesReportPageComponent },
  { name: "ventas", component: SalesReportPageComponent },
  { name: "productos más vendidos", component: TopProductsReportPageComponent },
])("Notificaciones de permiso de reportes: $name", ({ component }) => {
  afterEach(() => {
    localStorage.removeItem(storageKey);
    TestBed.inject(HttpTestingController).verify();
  });

  it.each(["denied", "unavailable"] as const)("muestra el aviso tras una respuesta diferida %s", async outcome => {
    localStorage.setItem(storageKey, "synthetic-report-token");
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(withXhr()), provideHttpClientTesting(), provideRouter([]),
    ] });
    const fixture = TestBed.createComponent<{ canView: boolean }>(component);
    const http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.textContent).not.toContain(denied);
    expect(root.textContent).not.toContain(unavailable);
    const profile = http.expectOne({ method: "GET", url: "/api/v1/auth/me" });
    if (outcome === "denied") {
      profile.flush({ id: "qa", username: "qa", email: "qa@example.test", roles: ["CAJERO"] });
    } else {
      profile.flush(null, { status: 503, statusText: "Unavailable" });
    }
    await fixture.whenStable();
    expect(root.textContent).toContain(outcome === "denied" ? denied : unavailable);
    expect(fixture.componentInstance.canView).toBe(false);
    http.expectNone(request => request.url.includes("/reports/"));
  });
});
