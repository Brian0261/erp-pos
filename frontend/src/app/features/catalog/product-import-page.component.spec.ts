import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { afterEach, describe, expect, it, vi } from "vitest";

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
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(HttpTestingController).verify();
  });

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

  const priced = (rowNumber: number, salePrice: string, active: string): ProductImportPreviewRow =>
    ({ ...row(rowNumber, active), salePrice });

  function captureCsv() {
    const blobs: Blob[] = [];
    vi.spyOn(window.URL, "createObjectURL").mockImplementation((blob) => {
      blobs.push(blob as Blob);
      return "blob:sintetico";
    });
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => undefined);
    return () => blobs.at(-1)!.text();
  }

  async function confirm(page: Awaited<ReturnType<typeof openPreview>>) {
    page.button(/confirmar importación/i).click();
    await page.fixture.whenStable();
    return page.http.expectOne({ method: "POST", url: `${endpoint}/confirm-file` });
  }

  it("explica en español la columna y el motivo de cada celda o longitud rechazada", async () => {
    const page = await openPreview([
      row(2, "true", ["salePrice contains a formula"]),
      row(3, "true", ["barcode contains an Excel error", "active is part of merged cells"]),
      row(4, "true", ["Name exceeds 180 characters"]),
      row(5, "true", ["Category is required", "Unit is required"]),
    ]);

    const results = [...page.root.querySelectorAll("tbody tr td:nth-child(9)")].map((cell) => cell.textContent || "");
    expect(results[0]).toContain("Columna G (Precio de venta): contiene una fórmula.");
    expect(results[1]).toContain("Columna B (Código de barras): contiene un error de Excel.");
    expect(results[1]).toContain("Columna H (Estado): está en celdas combinadas.");
    expect(results[2]).toContain("El nombre supera los 180 caracteres permitidos.");
    expect(results[3]).toContain("La categoría es obligatoria.");
    expect(results[3]).toContain("La unidad es obligatoria.");
  });

  it("cuenta los productos válidos inactivos y con precio cero sin bloquear la confirmación", async () => {
    const page = await openPreview([
      priced(2, "0", "true"), priced(3, "0.00", "false"), priced(4, "5.00", "false"),
      { ...priced(5, "0", "false"), valid: false, errors: ["SKU already exists"] },
    ]);

    const card = (label: RegExp) =>
      [...page.root.querySelectorAll(".summary-card")].find((item) => label.test(item.textContent || ""))?.querySelector("strong")?.textContent?.trim();
    expect(card(/inactivos/i)).toBe("2");
    expect(card(/precio cero/i)).toBe("2");
    expect(page.root.querySelector(".ui-alert--warning")?.textContent).toBeTruthy();
    expect(page.button(/confirmar importación/i).disabled).toBe(false);
  });

  it("envía una sola confirmación y exige volver a validar antes de repetirla", async () => {
    const page = await openPreview([row(2, "true")]);

    page.button(/confirmar importación/i).click();
    page.button(/confirmar importación|importando/i).click();
    page.fixture.componentInstance.confirmImport();
    await page.fixture.whenStable();
    const request = page.http.expectOne({ method: "POST", url: `${endpoint}/confirm-file` });
    expect(page.button(/importando/i).disabled).toBe(true);

    request.flush({ totalRows: 1, createdRows: 1, rejectedRows: 0, rows: [{ rowNumber: 2, sku: "QA-2", created: true, productId: 7, errors: [] }] });
    await page.fixture.whenStable();
    expect(page.button(/confirmar importación/i).disabled).toBe(true);

    page.button(/validar archivo/i).click();
    await page.fixture.whenStable();
    page.http.expectOne({ method: "POST", url: `${endpoint}/preview` })
      .flush({ totalRows: 1, validRows: 1, invalidRows: 0, rows: [row(2, "true")] });
    await page.fixture.whenStable();
    expect(page.button(/confirmar importación/i).disabled).toBe(false);
    expect(page.root.querySelector(".result-card")).toBeNull();
  });

  it("lista los rechazos con su motivo y descarga el resultado completo sin fórmulas ejecutables", async () => {
    const csv = captureCsv();
    const page = await openPreview([
      { ...row(2, "true"), sku: '=HYPERLINK("http://x")', name: "Cuaderno Ñandú" },
      { ...row(3, "true"), sku: "-QA-3", name: "@suma" },
    ]);
    (await confirm(page)).flush({
      totalRows: 2, createdRows: 1, rejectedRows: 1,
      rows: [
        { rowNumber: 2, sku: '=HYPERLINK("http://x")', created: true, productId: 1, errors: [] },
        { rowNumber: 3, sku: "-QA-3", created: false, productId: null, errors: ["Barcode already exists"] },
      ],
    });
    await page.fixture.whenStable();

    const rejected = page.root.querySelector(".result-card tbody")?.textContent || "";
    expect(rejected).toContain("-QA-3");
    expect(rejected).toContain("El código de barras ya existe.");
    expect(rejected).not.toContain("HYPERLINK");

    page.button(/descargar resultado/i).click();
    const lines = (await csv()).split("\r\n");
    expect(lines[0]).toContain("Fila,SKU,Nombre,Resultado,Motivo");
    expect(lines[1]).toBe(`2,"'=HYPERLINK(""http://x"")","Cuaderno Ñandú","Creado",""`);
    expect(lines[2]).toBe(`3,"'-QA-3","'@suma","Rechazado","El código de barras ya existe."`);
  });

  it("neutraliza las fórmulas también en el CSV de filas con error", async () => {
    const csv = captureCsv();
    const page = await openPreview([{ ...row(2, "true"), name: "+1+1", errors: ["SKU already exists"], valid: false }]);

    page.button(/descargar filas con error/i).click();

    const text = await csv();
    expect(text).toContain(`"'+1+1"`);
    expect(text).toContain("Precio de venta");
    expect(text).not.toContain("salePrice");
  });

  for (const status of [0, 500, 502, 504, 409]) {
    it(`ante una respuesta ${status} declara el resultado incierto y no permite repetir sin validar`, async () => {
      const page = await openPreview([row(2, "true")]);
      (await confirm(page)).flush(null, { status, statusText: "Interrumpido" });
      await page.fixture.whenStable();

      const alert = page.root.querySelector('[role="alert"]')?.textContent || "";
      expect(alert).toContain("No se sabe cuántos productos se crearon");
      expect(alert).toContain("Validar archivo");
      expect(page.root.querySelector(".ui-alert--success")?.textContent || "").not.toContain("creado");
      expect(page.root.querySelector(".result-card")).toBeNull();
      expect(page.button(/confirmar importación/i).disabled).toBe(true);

      // Mientras no haya una validacion correcta, la advertencia permanece.
      page.button(/validar archivo/i).click();
      await page.fixture.whenStable();
      page.http.expectOne({ method: "POST", url: `${endpoint}/preview` }).flush(null, { status: 0, statusText: "Sin red" });
      await page.fixture.whenStable();
      expect(page.root.querySelector('[role="alert"]')?.textContent).toContain("No se sabe cuántos productos se crearon");
    });
  }

  it("no declara incertidumbre cuando el servidor rechaza el archivo antes de procesarlo", async () => {
    const page = await openPreview([row(2, "true")]);
    (await confirm(page)).flush(null, { status: 413, statusText: "Payload Too Large" });
    await page.fixture.whenStable();

    expect(page.root.querySelector(".ui-alert--error")?.textContent).toContain("demasiado grande");
    expect(page.root.textContent).not.toContain("No se sabe cuántos productos se crearon");
  });
});
