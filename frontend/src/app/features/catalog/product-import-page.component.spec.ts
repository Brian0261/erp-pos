import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { afterEach, describe, expect, it } from "vitest";

import { ProductImportPreviewRow } from "./data/catalog.models";
import { ProductImportPageComponent } from "./product-import-page.component";

const endpoint = "/api/v1/products/import";
const invalidState = 'El estado no es válido. Usa "activo" o "inactivo".';

const row = (rowNumber: number, active: string | null, errors: string[] = []): ProductImportPreviewRow => ({
  rowNumber, sku: "QA-" + rowNumber, barcode: null, name: "Producto sintético", description: null,
  category: "Útiles", unit: "UND", salePrice: "1.00", active, valid: errors.length === 0, errors,
});

/** H-42: el estado que se ve es el que el servidor va a guardar; la pantalla no lo vuelve a interpretar. */
describe("Importación de productos: estado activo o inactivo", () => {
  afterEach(() => TestBed.inject(HttpTestingController).verify());

  async function openWithFile() {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])] });
    const fixture = TestBed.createComponent(ProductImportPageComponent);
    const http = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const button = (name: RegExp) => [...root.querySelectorAll("button")].find((item) => name.test(item.textContent || ""))!;
    const file = new File(["sintetico"], "productos.xlsx");
    const transfer = new DataTransfer();
    transfer.items.add(file);
    const input = root.querySelector<HTMLInputElement>('input[type="file"]')!;
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await fixture.whenStable();
    button(/validar archivo/i).click();
    await fixture.whenStable();
    const states = () => [...root.querySelectorAll("tbody tr td:nth-child(8)")].map((cell) => cell.textContent?.trim());
    return { fixture, http, root, button, file, states };
  }

  async function openPreview(rows: ProductImportPreviewRow[]) {
    const page = await openWithFile();
    const validRows = rows.filter((item) => item.valid).length;
    page.http.expectOne({ method: "POST", url: `${endpoint}/preview` })
      .flush({ totalRows: rows.length, validRows, invalidRows: rows.length - validRows, rows });
    await page.fixture.whenStable();
    return page;
  }

  it("traduce el estado interpretado y muestra tal cual el texto que el servidor no admite", async () => {
    const page = await openPreview([
      row(2, "true"), row(3, "false"),
      row(4, "inactvo", ["active is invalid"]), row(5, "#N/A", ["active is invalid"]),
    ]);

    expect(page.states()).toEqual(["Activo", "Inactivo", "inactvo", "#N/A"]);
    const results = [...page.root.querySelectorAll("tbody tr td:nth-child(9)")].map((cell) => cell.textContent || "");
    expect(results[0]).toContain("Válida");
    expect(results[1]).toContain("Válida");
    expect(results[2]).toContain(invalidState);
    expect(results[3]).toContain(invalidState);
    expect(page.root.querySelector(".error-summary")?.textContent).toContain(invalidState);
  });

  it("nunca presenta como Activo un valor que el servidor no haya declarado activo", async () => {
    const page = await openPreview([row(2, "no"), row(3, "0"), row(4, "inactivo"), row(5, null)]);

    expect(page.states()).toEqual(["no", "0", "inactivo", "-"]);
  });

  it("confirma el mismo archivo revisado y conserva los estados mostrados junto al resultado", async () => {
    const page = await openPreview([row(2, "true"), row(3, "false"), row(4, "quizas", ["active is invalid"])]);

    page.button(/confirmar importación/i).click();
    await page.fixture.whenStable();
    const request = page.http.expectOne({ method: "POST", url: `${endpoint}/confirm-file` });
    expect((request.request.body as FormData).get("file")).toEqual(page.file);
    request.flush({ totalRows: 3, createdRows: 2, rejectedRows: 1, rows: [] });
    await page.fixture.whenStable();

    expect(page.root.querySelector(".ui-alert--success")?.textContent).toContain("2 producto(s) creado(s)");
    expect(page.root.querySelector(".result-card")?.textContent).toMatch(/Creados:\s*2[\s\S]*Rechazados:\s*1/);
    expect(page.states()).toEqual(["Activo", "Inactivo", "quizas"]);
  });

  it("no permite confirmar si ninguna fila es válida", async () => {
    const page = await openPreview([row(2, "2", ["active is invalid"])]);

    expect(page.button(/confirmar importación/i).disabled).toBe(true);
    expect(page.states()).toEqual(["2"]);
  });

  it("muestra el rechazo del archivo sin vista previa ni confirmación", async () => {
    const page = await openWithFile();
    page.http.expectOne({ method: "POST", url: `${endpoint}/preview` })
      .flush({ message: "Invalid template header" }, { status: 400, statusText: "Bad Request" });
    await page.fixture.whenStable();

    expect(page.root.querySelector(".ui-alert--error")).not.toBeNull();
    expect(page.root.querySelector("table")).toBeNull();
    expect(page.button(/confirmar importación/i).disabled).toBe(true);
  });
});
