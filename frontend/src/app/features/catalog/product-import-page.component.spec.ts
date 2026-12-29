import { provideHttpClient } from "@angular/common/http";
import { HttpTestingController, provideHttpClientTesting } from "@angular/common/http/testing";
import { TestBed } from "@angular/core/testing";
import { provideRouter } from "@angular/router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ConfirmDialogService } from "../../shared/dialogs/confirm-dialog.service";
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
  beforeEach(() => localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    TestBed.inject(HttpTestingController).verify();
    localStorage.clear();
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

  it("explica en español un archivo que el servidor no puede leer", async () => {
    const page = await openWithFile();
    page.http.expectOne({ method: "POST", url: `${endpoint}/preview` })
      .flush({ message: "Invalid .xlsx file" }, { status: 400, statusText: "Bad Request" });
    await page.fixture.whenStable();

    expect(page.root.querySelector(".ui-alert--error")?.textContent).toContain("sin contraseña");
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

  it("explica los formatos de Excel y el «=» inicial, y avisa que solo se lee la primera hoja", async () => {
    const page = await openPreview([
      row(2, "true", ["salePrice has a percentage format"]),
      row(3, "true", ["name has a date or time format"]),
      row(4, "true", ["SKU must not start with =", "Barcode must not start with ="]),
    ]);

    const results = [...page.root.querySelectorAll("tbody tr td:nth-child(9)")].map((cell) => cell.textContent || "");
    expect(results[0]).toContain("Columna G (Precio de venta): tiene formato de porcentaje.");
    expect(results[1]).toContain("Columna C (Nombre): tiene formato de fecha u hora.");
    expect(results[2]).toContain("El SKU no puede empezar con «=».");
    expect(results[2]).toContain("El código de barras no puede empezar con «=».");
    expect(page.root.querySelector(".import-panel")?.textContent).toContain("Solo se importa la primera hoja");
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

  const uncertain = "No se sabe cuántos productos se crearon";
  const warning = (root: HTMLElement) => root.querySelector(".unresolved-import")?.textContent || "";

  async function selectAndValidate(page: Awaited<ReturnType<typeof openPreview>>, name: string) {
    const transfer = new DataTransfer();
    transfer.items.add(new File(["otro"], name));
    const input = page.root.querySelector<HTMLInputElement>('input[type="file"]')!;
    input.files = transfer.files;
    input.dispatchEvent(new Event("change", { bubbles: true }));
    await page.fixture.whenStable();
    page.button(/validar archivo/i).click();
    await page.fixture.whenStable();
    page.http.expectOne({ method: "POST", url: `${endpoint}/preview` })
      .flush({ totalRows: 1, validRows: 1, invalidRows: 0, rows: [row(2, "true")] });
    await page.fixture.whenStable();
  }

  /** Una recarga real: se pierde todo lo que vivía en memoria y solo queda lo guardado en el navegador. */
  async function reload() {
    TestBed.resetTestingModule();
    return openPreview([row(2, "true")]);
  }

  function expectBlocked(page: Awaited<ReturnType<typeof openPreview>>) {
    expect(warning(page.root)).toContain(uncertain);
    // Revisar o comparar no acredita el fin: la pantalla lo dice.
    expect(warning(page.root)).toContain("no prueba que haya terminado");
    expect(warning(page.root)).toContain("solo lo asegura un reinicio");
    expect(page.button(/confirmar importación/i).disabled).toBe(true);
    page.fixture.componentInstance.confirmImport();
    page.http.expectNone(`${endpoint}/confirm-file`);
  }

  for (const status of [0, 500, 502, 504, 409]) {
    it(`ante una respuesta ${status} mantiene el aviso aunque se elija y valide otro archivo`, async () => {
      const page = await openPreview([row(2, "true")]);
      (await confirm(page)).flush(null, { status, statusText: "Interrumpido" });
      await page.fixture.whenStable();

      expect(page.root.querySelector(".ui-alert--success")?.textContent || "").not.toContain("creado");
      expect(page.root.querySelector(".result-card")).toBeNull();
      expectBlocked(page);

      await selectAndValidate(page, "otro-lote.xlsx");
      expect(warning(page.root)).toContain("productos.xlsx");
      expectBlocked(page);
    });
  }

  it("conserva el aviso al recargar la página con la importación en curso", async () => {
    const page = await openPreview([row(2, "true")]);
    await confirm(page);
    expect(warning(page.root)).toBe("");

    const reloaded = await reload();
    expectBlocked(reloaded);
  });

  it("no da por conocido el resultado si llega después de salir de la pantalla", async () => {
    const page = await openPreview([row(2, "true")]);
    const request = await confirm(page);
    page.fixture.destroy();
    request.flush({ totalRows: 1, createdRows: 1, rejectedRows: 0, rows: [] });

    expectBlocked(await reload());
  });

  it("no guarda aviso cuando el resultado se recibió o el servidor rechazó el archivo sin procesarlo", async () => {
    for (const status of [200, 400, 401, 403, 413]) {
      localStorage.clear();
      TestBed.resetTestingModule();
      const page = await openPreview([row(2, "true")]);
      const request = await confirm(page);
      if (status === 200) request.flush({ totalRows: 1, createdRows: 1, rejectedRows: 0, rows: [] });
      else request.flush(null, { status, statusText: "Rechazado" });
      await page.fixture.whenStable();

      const reloaded = await reload();
      expect(warning(reloaded.root), `estado ${status}`).toBe("");
      expect(reloaded.button(/confirmar importación/i).disabled, `estado ${status}`).toBe(false);
    }
  });

  it("solo retira el aviso cuando una persona declara que revisó el catálogo, y obliga a validar de nuevo", async () => {
    const page = await openPreview([row(2, "true")]);
    (await confirm(page)).flush(null, { status: 504, statusText: "Gateway Timeout" });
    await page.fixture.whenStable();
    const dialog = TestBed.inject(ConfirmDialogService);

    page.button(/permitir una nueva importación/i).click();
    expect(dialog.currentState?.description).toContain("no puede comprobar");
    dialog.cancel();
    await page.fixture.whenStable();
    expectBlocked(page);

    page.button(/permitir una nueva importación/i).click();
    dialog.confirmAction();
    await page.fixture.whenStable();
    expect(warning(page.root)).toBe("");
    expect(page.button(/confirmar importación/i).disabled).toBe(true);
    expect(page.root.querySelector("table.import-table")).toBeNull();

    await selectAndValidate(page, "productos.xlsx");
    expect(page.button(/confirmar importación/i).disabled).toBe(false);
  });

  it("respeta una importación sin resultado enviada desde otra pestaña", async () => {
    const page = await openPreview([row(2, "true")]);
    localStorage.setItem("inktoy.catalog.import-pending",
      JSON.stringify({ id: "otra", startedAt: "2026-12-29T15:00:00.000Z", fileName: "lote-2.xlsx" }));

    page.fixture.componentInstance.confirmImport();
    page.http.expectNone(`${endpoint}/confirm-file`);
    await page.fixture.whenStable();
    expect(warning(page.root)).toContain("lote-2.xlsx");
  });

  it("si otra pestaña la da por resuelta, exige validar de nuevo", async () => {
    const page = await openPreview([row(2, "true")]);
    localStorage.setItem("inktoy.catalog.import-pending",
      JSON.stringify({ id: "otra", startedAt: "2026-12-29T15:00:00.000Z", fileName: "lote-2.xlsx" }));
    window.dispatchEvent(new StorageEvent("storage"));
    await page.fixture.whenStable();
    expect(warning(page.root)).toContain("lote-2.xlsx");

    localStorage.removeItem("inktoy.catalog.import-pending");
    window.dispatchEvent(new StorageEvent("storage"));
    await page.fixture.whenStable();

    expect(warning(page.root)).toBe("");
    expect(page.button(/confirmar importación/i).disabled).toBe(true);
    page.fixture.componentInstance.confirmImport();
    page.http.expectNone(`${endpoint}/confirm-file`);
  });

  it("una marca resuelta en otra pestaña no borra un resultado ya mostrado", async () => {
    const page = await openPreview([row(2, "true")]);
    const request = await confirm(page);
    request.flush({ totalRows: 1, createdRows: 1, rejectedRows: 0, rows: [] });
    await page.fixture.whenStable();

    localStorage.setItem("inktoy.catalog.import-pending",
      JSON.stringify({ id: "otra", startedAt: "2026-12-29T15:00:00.000Z", fileName: "lote-2.xlsx" }));
    window.dispatchEvent(new StorageEvent("storage"));
    localStorage.removeItem("inktoy.catalog.import-pending");
    window.dispatchEvent(new StorageEvent("storage"));
    await page.fixture.whenStable();

    // Los nombres del CSV de resultado salen de la vista previa.
    expect(page.states()).toEqual(["Activo"]);
    expect(page.button(/confirmar importación/i).disabled).toBe(true);
  });

  it("una respuesta atrasada no retira el aviso de una importación posterior", async () => {
    const first = await openPreview([row(2, "true")]);
    const oldRequest = await confirm(first);
    first.fixture.destroy();

    const second = await reload();
    second.button(/permitir una nueva importación/i).click();
    TestBed.inject(ConfirmDialogService).confirmAction();
    await second.fixture.whenStable();
    await selectAndValidate(second, "productos.xlsx");
    await confirm(second);
    oldRequest.flush(null, { status: 413, statusText: "Payload Too Large" });

    expect(localStorage.getItem("inktoy.catalog.import-pending")).not.toBeNull();
  });

  it("advierte antes de cerrar o recargar solo mientras la importación está en curso", async () => {
    const page = await openPreview([row(2, "true")]);
    const leaving = () => {
      const event = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(leaving()).toBe(false);
    const request = await confirm(page);
    expect(leaving()).toBe(true);
    request.flush({ totalRows: 1, createdRows: 1, rejectedRows: 0, rows: [] });
    await page.fixture.whenStable();
    expect(leaving()).toBe(false);
  });

  it("no declara incertidumbre cuando el servidor rechaza el archivo antes de procesarlo", async () => {
    const page = await openPreview([row(2, "true")]);
    (await confirm(page)).flush(null, { status: 413, statusText: "Payload Too Large" });
    await page.fixture.whenStable();

    expect(page.root.querySelector(".ui-alert--error")?.textContent).toContain("demasiado grande");
    expect(page.root.textContent).not.toContain(uncertain);
  });
});
