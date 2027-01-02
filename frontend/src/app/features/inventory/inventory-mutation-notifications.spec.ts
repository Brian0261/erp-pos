import { provideHttpClient, withXhr } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { of } from "rxjs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
import { AdjustmentsPageComponent } from "./adjustments-page.component";
import { WarehouseService } from "./data/warehouse.service";
import { InitialStockPageComponent } from "./initial-stock-page.component";
import { TransfersPageComponent } from "./transfers-page.component";

const stockProduct = { id: 17, sku: "QA-17", name: "Producto QA", barcode: null, active: true };
const actor = { id: "qa", username: "qa", email: "qa@example.test", roles: ["ALMACENERO"] };

describe("Notificaciones de movimientos de inventario en Zoneless", () => {
  let http: HttpTestingController;
  beforeEach(() => {
    localStorage.setItem('erp_pos_session:localhost', "synthetic-stock");
    TestBed.configureTestingModule({ providers: [
      provideRouter([]), provideHttpClient(withXhr()), provideHttpClientTesting(),
      { provide: WarehouseService, useValue: { list: () => of([
        { id: 1, name: "Origen QA", active: true, type: "STORE" },
        { id: 2, name: "Destino QA", active: true, type: "STORE" },
      ]) } },
    ] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    localStorage.removeItem('erp_pos_session:localhost');
    http.verify();
  });

  it.each([
    { name: "stock inicial", component: InitialStockPageComponent, path: "initial-stock", confirm: false },
    { name: "ajuste", component: AdjustmentsPageComponent, path: "adjustments", confirm: true },
  ])("$name muestra un rechazo diferido y vuelve a habilitar el formulario", async data => {
    const fixture = TestBed.createComponent<InitialStockPageComponent | AdjustmentsPageComponent>(data.component);
    const component = fixture.componentInstance;
    const root: HTMLElement = fixture.nativeElement;
    await fixture.whenStable();
    component.selectProduct(stockProduct);
    if (component instanceof AdjustmentsPageComponent) {
      component.form.patchValue({ warehouseId: 1, quantity: "1", reason: "QA", type: "IN" });
    } else {
      component.form.patchValue({ warehouseId: 1, quantity: 1, reason: "QA" });
    }
    const form = root.querySelector("form")!;
    form.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    if (data.confirm) {
      TestBed.inject(ConfirmDialogService).confirmAction();
      await Promise.resolve();
    }
    const request = http.expectOne({ method: "POST", url: "/api/v1/inventory/" + data.path });
    await fixture.whenStable();
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(true);
    request.flush({ message: "Movimiento sintético rechazado" }, { status: 409, statusText: "Conflict" });
    await fixture.whenStable();
    expect(root.querySelector(".ui-alert--error")?.textContent ?? "").toContain("Movimiento sintético rechazado");
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
  });

  it("la transferencia rechazada conserva su borrador y restaura el formulario", async () => {
    const fixture = TestBed.createComponent(TransfersPageComponent);
    const view = fixture.componentInstance;
    await fixture.whenStable();
    view.form.patchValue({ sourceWarehouseId: 1, targetWarehouseId: 2, reason: "QA" });
    view.onProductSelected(stockProduct);
    view.addSelectedProduct();
    view.items.at(0).get("quantity")!.setValue("1");
    const root: HTMLElement = fixture.nativeElement;
    root.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    TestBed.inject(ConfirmDialogService).confirmAction();
    await Promise.resolve();
    http.expectOne({ method: "GET", url: "/api/v1/auth/me" }).flush(actor);
    const request = http.expectOne({ method: "POST", url: "/api/v1/inventory/transfers" });
    await fixture.whenStable();
    request.flush({ message: "Transferencia sintética rechazada" }, { status: 409, statusText: "Conflict" });
    await fixture.whenStable();
    expect(root.querySelector(".ui-alert--error")?.textContent ?? "").toContain("Transferencia sintética rechazada");
    expect(root.querySelector<HTMLButtonElement>('button[type="submit"]')?.disabled).toBe(false);
    expect(view.items.length).toBe(1);
  });
});
