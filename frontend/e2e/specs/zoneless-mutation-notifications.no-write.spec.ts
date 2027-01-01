import { expect, Page, Route, test } from "@playwright/test";
import { ME_HEADERS } from "../helpers/session-contract";

test.describe.configure({ mode: "parallel" });
test.use({ trace: "off", video: "off", screenshot: "off" });

const purchase = "/purchase-orders/71";
const binary = "/ecommerce-admin/products/online-profiles/primary-images/binary-import";
const now = "2026-01-01T12:00:00Z";
const order = {
  id: 71, supplierId: 72, warehouseId: 73, status: "DRAFT", orderDate: now.slice(0, 10),
  expectedDate: null, notes: null, totalAmount: 100, createdAt: now, updatedAt: now, items: [],
};
const profile = { id: "qa", username: "qa", email: "qa@example.test", roles: ["ADMIN"] };
const preview = { totalRows: 1, createRows: 1, updateRows: 0, unchangedRows: 0, rejectedRows: 0, warningRows: 0, rows: [] };
const imported = { totalRows: 1, createdRows: 1, updatedRows: 0, unchangedRows: 0, rejectedRows: 0, warningRows: 0, rows: [] };
const pageOf = { content: [], totalElements: 0, totalPages: 0, number: 0, size: 500 };
const paused = (path: string, method = "POST") => {
  const requests: Route[] = [];
  let release!: (response: { status?: number; headers?: Record<string, string>; json: unknown }) => void;
  const response = new Promise<{ status?: number; headers?: Record<string, string>; json: unknown }>(resolve => { release = resolve; });
  return {
    requests, release,
    async intercept(route: Route) {
      expect(route.request().method()).toBe(method);
      requests.push(route);
      await route.fulfill(await response);
    },
    async arrived() {
      await expect.poll(() => requests.length, { message: method + " " + path }).toBe(1);
    },
  };
};

// B4: a transport/5xx failure of a read leaves the screen unverified; the shell announces it and removes the owned view.
async function expectUnverifiedRead(page: Page, view: ReturnType<Page["locator"]>) {
  await expect(page.getByText("No se pudo verificar la conexión. Verifica la sesión para continuar.", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Verificar sesión", exact: true })).toBeVisible();
  await expect(view).toHaveCount(0);
}

async function intercept(page: Page, handlers: Record<string, unknown>, origin: string) {
  await page.addInitScript(() => { localStorage.setItem("erp_pos_session:"+location.hostname, "synthetic-zoneless"); });
  await page.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const path = url.pathname.replace(/^\/api\/v1/, "");
    const handler = handlers[path];
    if (typeof handler === "function") return handler(route);
    if (path === "/auth/me" && route.request().method() === "GET") return route.fulfill({headers:ME_HEADERS, json: profile });
    if (handler !== undefined && route.request().method() === "GET") return route.fulfill({ json: handler });
    return route.abort();
  });
}

for (const action of [
  { path: "approve", button: "Aprobar orden", next: "APPROVED", previous: "DRAFT", badge: "APROBADA", notice: "Orden aprobada correctamente." },
  { path: "cancel", button: "Cancelar orden", next: "CANCELLED", previous: "APPROVED", badge: "CANCELADA", notice: "Orden cancelada correctamente." },
]) {
  for (const outcome of ["success", "error"] as const) {
    test(`compra ${action.path}: procesamiento y ${outcome} tras HTTP diferido`, async ({ page, baseURL }) => {
      const path = purchase + "/" + action.path;
      const response = paused(path);
      await intercept(page, {
        [purchase]: { ...order, status: action.previous },
        [path]: response.intercept,
        "/suppliers": [], "/warehouses": [], "/products": pageOf,
      }, new URL(baseURL!).origin);
      await page.goto("/compras/ordenes/71");
      const view = page.locator("app-purchase-order-detail-page");
      const button = view.getByRole("button", { name: action.button, exact: true });
      const receive = view.getByRole("link", { name: "Registrar recepcion" });
      await expect(receive).toHaveCount(action.previous === "APPROVED" ? 1 : 0);
      await button.click();
      await page.locator(".confirm-dialog").getByRole("button", { name: action.button, exact: true }).click();
      await response.arrived();
      await expect.soft(button).toBeDisabled({ timeout: 1200 });
      response.release(outcome === "success"
        ? { json: { ...order, status: action.next } }
        : { status: 409, json: { message: "Conflicto sintetico" } });
      if (outcome === "success") {
        await expect(view.locator(".status-badge").first()).toHaveText(action.badge);
        await expect(view.getByText(action.notice, { exact: true })).toBeVisible();
        await expect(receive).toHaveCount(action.next === "APPROVED" ? 1 : 0);
      } else {
        await expect(view.locator(".ui-alert--error")).toContainText("Conflicto sintetico");
        await expect(button).toBeEnabled();
      }
      expect(response.requests).toHaveLength(1);
      expect(await page.evaluate(() => "Zone" in window)).toBe(false);
    });
  }
}

test("compras retira la confirmación pendiente cuando cambia la instancia de sesión", async ({ page, baseURL }) => {
  let writes = 0;
  await intercept(page, {
    [purchase]: order, "/suppliers": [], "/warehouses": [], "/products": pageOf,
    [purchase + "/approve"]: async (route: Route) => { writes++; await route.abort(); },
  }, new URL(baseURL!).origin);
  await page.goto("/compras/ordenes/71");
  const view = page.locator("app-purchase-order-detail-page");
  const approve = view.getByRole("button", { name: "Aprobar orden", exact: true });
  await approve.click();
  const dialog = page.locator(".confirm-dialog");
  await expect(dialog).toBeVisible();
  await page.evaluate(() => {
    // Deliver a storage hint while maintaining an identical synthetic session marker.
    window.dispatchEvent(new StorageEvent("storage", { key: "erp_pos_session:"+location.hostname }));
  });
  await expect(dialog).toHaveCount(0);
  await expect(view).toHaveCount(0);
  await expect(page).toHaveURL(/\/dashboard$/);
  expect(writes).toBe(0);
});

for (const outcome of ["success", "error", "cancel"] as const) {
  test(`ZIP: ${outcome} con confirmación real y transporte aislado`, async ({ page, baseURL }) => {
    const path = binary + "/confirm-file";
    const response = paused(path);
    await intercept(page, {
      [binary + "/preview"]: (route: Route) => {
        expect(route.request().method()).toBe("POST");
        return route.fulfill({ json: preview });
      },
      [path]: response.intercept,
    }, new URL(baseURL!).origin);
    await page.goto("/ecommerce-admin/perfiles/imagenes/importar-zip");
    const view = page.locator("app-primary-image-binary-import-page");
    await view.locator('input[accept^=".xlsx"]').setInputFiles({ name: "qa.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("fixture") });
    await view.locator('input[accept^=".zip"]').setInputFiles({ name: "qa.zip", mimeType: "application/zip", buffer: Buffer.from("fixture") });
    await view.getByRole("button", { name: "Preview", exact: true }).click();
    const button = view.getByRole("button", { name: /Importar 1 fila válida|Importando 1 fila/ });
    await button.click();
    const dialog = page.locator(".confirm-dialog");
    if (outcome === "cancel") {
      await dialog.getByRole("button", { name: "Cancelar", exact: true }).click();
      await expect(dialog).toHaveCount(0);
      await expect(button).toBeEnabled();
      expect(response.requests).toHaveLength(0);
      return;
    }
    await dialog.getByRole("button", { name: "Confirmar importación", exact: true }).click();
    await response.arrived();
    await expect.soft(button).toBeDisabled({ timeout: 1200 });
    await expect.soft(button).toHaveText("Importando 1 fila...", { timeout: 1200 });
    await button.evaluate((element: HTMLButtonElement) => element.click());
    response.release(outcome === "success"
      ? { json: imported }
      : { status: 409, json: { message: "ZIP sintetico rechazado" } });
    if (outcome === "success") {
      await expect(view.getByRole("heading", { name: "Importación finalizada correctamente" })).toBeVisible();
    } else {
      await expect(view.locator(".ui-alert--error")).toContainText("ZIP sintetico rechazado");
      await expect(button).toBeEnabled();
    }
    expect(response.requests).toHaveLength(1);
  });
}

const otherImports = [
  { name: "productos", url: "/catalogo/productos/importar", selector: "app-product-import-page",
    endpoint: "/products/import", dialog: false },
  { name: "perfiles", url: "/ecommerce-admin/perfiles/importar", selector: "app-online-profile-import-page",
    endpoint: "/ecommerce-admin/products/online-profiles/import", dialog: true },
  { name: "URL", url: "/ecommerce-admin/perfiles/imagenes/importar", selector: "app-primary-image-url-import-page",
    endpoint: "/ecommerce-admin/products/online-profiles/primary-images/import", dialog: true },
];

for (const source of otherImports) {
  for (const outcome of ["success", "error"] as const) {
    test(`importación ${source.name}: ${outcome} tras HTTP diferido`, async ({ page, baseURL }) => {
      const path = source.endpoint + "/confirm-file";
      const response = paused(path);
      await intercept(page, {
        [source.endpoint + "/preview"]: (route: Route) => {
          expect(route.request().method()).toBe("POST");
          return route.fulfill({ json: { ...preview, validRows: 1, invalidRows: 0 } });
        },
        [path]: response.intercept,
      }, new URL(baseURL!).origin);
      await page.goto(source.url);
      const view = page.locator(source.selector);
      await view.locator('input[accept^=".xlsx"]').setInputFiles({ name: "qa.xlsx", mimeType: "application/octet-stream", buffer: Buffer.from("fixture") });
      await view.getByRole("button", { name: /^(?:preview|vista previa|validar archivo)$/i }).click();
      const button = view.getByRole("button", { name: /^(?:confirmar importaci[oó]n|importar 1 fila válida|importando)/i });
      await button.click();
      if (source.dialog) await page.locator(".confirm-dialog").getByRole("button", { name: /confirmar importaci[oó]n/i }).click();
      await response.arrived();
      await expect.soft(button).toBeDisabled({ timeout: 1200 });
      response.release(outcome === "success"
        ? { json: { ...imported, totalRows: 1, importedRows: 1, failedRows: 0 } }
        : { status: 409, json: { message: "Importación sintética rechazada" } });
      if (outcome === "success") {
        await expect(view.locator(".ui-alert--success").filter({ hasText: /importaci[oó]n finalizada/i })).toBeVisible();
      } else if (source.name === "productos") {
        // Un 409 no acredita que no se creara nada: el resultado queda incierto y el envío, bloqueado.
        const warning = view.locator(".unresolved-import");
        await expect(warning).toContainText("No se sabe cuántos productos se crearon");
        await expect(warning).toContainText("no prueba que haya terminado");
        await expect(button).toBeDisabled();
        // Reconciliar (validar otra vez el mismo archivo) no habilita un segundo envío, ni forzando el clic.
        const validate = view.getByRole("button", { name: /^validar archivo$/i });
        await Promise.all([page.waitForResponse(reply => reply.url().endsWith("/preview")), validate.click()]);
        await expect(validate).toBeEnabled();
        await expect(button).toBeDisabled();
        await button.dispatchEvent("click");
        // La recuperación sigue disponible: cancelarla mantiene el bloqueo; aceptarla obliga a validar de nuevo.
        const recover = warning.getByRole("button", { name: /permitir una nueva importaci[oó]n/i });
        await recover.click();
        await page.locator(".confirm-dialog").getByRole("button", { name: /todav[ií]a no/i }).click();
        await expect(warning).toBeVisible();
        await expect(button).toBeDisabled();
        await recover.click();
        await page.locator(".confirm-dialog").getByRole("button", { name: /permitir importar de nuevo/i }).click();
        await expect(warning).toHaveCount(0);
        await expect(button).toBeDisabled();
        await validate.click();
        await expect(button).toBeEnabled();
      } else {
        await expect(view.locator(".ui-alert--error")).toContainText("Importación sintética rechazada");
        await expect(button).toBeEnabled();
      }
      expect(response.requests).toHaveLength(1);
    });
  }
}

for (const source of [...otherImports,
  { name: "ZIP", url: "/ecommerce-admin/perfiles/imagenes/importar-zip", selector: "app-primary-image-binary-import-page", endpoint: binary },
]) {
  test(`plantilla ${source.name}: informa error y vuelve a habilitar la descarga`, async ({ page, baseURL }) => {
    const path = source.endpoint + "/template";
    const response = paused(path, "GET");
    await intercept(page, { [path]: response.intercept }, new URL(baseURL!).origin);
    await page.goto(source.url);
    const view = page.locator(source.selector);
    const button = view.getByRole("button", { name: /^(?:Descargar plantilla|Descargando)/i });
    await button.click();
    await response.arrived();
    await expect(button).toBeDisabled();
    response.release({ status: 500, json: { message: "Fallo sintetico" } });
    await expect(page.getByRole('status')).toContainText('No se pudo verificar la conexión');
    await expect(view).toHaveCount(0);
    await page.getByRole('button', { name: 'Verificar sesión' }).click();
    await expect(button).toBeEnabled();
    expect(response.requests).toHaveLength(1);
  });
}

const quote = {
  id: 71, quoteNumber: "QA-71", customerName: "Cliente QA", customerDocument: null, customerPhone: null,
  customerEmail: null, status: "DRAFT", issueDate: "2026-01-01", expiresAt: "2099-01-15",
  sentAt: null, convertedSaleId: null, subtotalAmount: 100, discountAmount: 0, totalAmount: 100,
  notes: null, createdBy: "qa", items: [],
};

for (const source of [
  { label: "listado compras", route: "/compras/ordenes", selector: "app-purchase-orders-page",
    reads: { "/purchase-orders": [order], "/suppliers": [], "/warehouses": [] },
    actions: [
      { path: purchase + "/approve", button: "Aprobar", confirm: "Aprobar orden" },
      { path: purchase + "/cancel", button: "Cancelar", confirm: "Cancelar orden" },
    ] },
  { label: "detalle cotización", route: "/cotizaciones/71", selector: "app-quote-detail-page",
    reads: { "/quotes/71": quote, "/quotes/71/history": [], "/products": pageOf },
    actions: [
      { path: "/quotes/71/send", button: "Enviar", confirm: "Enviar" },
      { path: "/quotes/71/cancel", button: "Cancelar", confirm: "Cancelar" },
    ] },
  { label: "listado cotizaciones", route: "/cotizaciones", selector: "app-quotes-page",
    reads: { "/quotes": [quote] },
    actions: [
      { path: "/quotes/71/send", button: "Enviar", confirm: "Enviar" },
      { path: "/quotes/71/cancel", button: "Cancelar", confirm: "Cancelar cotizacion" },
    ] },
]) {
  for (const action of source.actions) {
    test(`${source.label}: ${action.button} refleja procesamiento y rechazo diferido`, async ({ page, baseURL }) => {
      const response = paused(action.path);
      await intercept(page, { ...source.reads, [action.path]: response.intercept }, new URL(baseURL!).origin);
      await page.goto(source.route);
      const view = page.locator(source.selector);
      const button = view.getByRole("button", { name: action.button, exact: true });
      await button.click();
      await page.locator(".confirm-dialog").getByRole("button", { name: action.confirm, exact: true }).click();
      await response.arrived();
      await expect.soft(button).toBeDisabled({ timeout: 1200 });
      response.release({ status: 409, json: { message: "Rechazo sintetico de operación" } });
      await expect(view.locator(".ui-alert--error")).toContainText("Rechazo sintetico de operación");
      await expect(button).toBeEnabled();
      expect(response.requests).toHaveLength(1);
    });
  }
}

const sale = { id: 71, status: "COMPLETED", createdAt: now, totalAmount: 100, items: [], payments: [] };
const series = { id: 72, documentType: "RECEIPT", series: "B001", currentNumber: 7, environment: "LOCAL", active: true, version: 1 };
const documents = "/billing/documents";
// COMM-RECOVERY-2: the billing screens read the fiscal capability; local/qa profiles simulate.
const issuance = { mode: "SIMULATION" };

test("emisión: muestra un comprobante preexistente al terminar la carga", async ({ page, baseURL }) => {
  const lookup = paused(documents, "GET");
  await intercept(page, {
    "/sales/71": sale, "/billing/series": [series], [documents]: lookup.intercept, "/billing/issuance-status": issuance,
  }, new URL(baseURL!).origin);
  await page.goto("/facturacion/emitir/71");
  await lookup.arrived();
  lookup.release({ json: [{ id: 73, saleId: 71 }] });
  const view = page.locator("app-billing-issue-from-sale-page");
  await expect(view.getByText("Esta venta ya tiene comprobante asociado.", { exact: true }).first()).toBeVisible();
  await expect(view.getByRole("link", { name: "Ver comprobante" })).toHaveAttribute("href", "/facturacion/comprobantes/73");
});

test("emisión: revalidación diferida impide emitir si ya existe comprobante", async ({ page, baseURL }) => {
  const lookup = paused(documents, "GET");
  let reads = 0;
  await intercept(page, {
    "/sales/71": sale, "/billing/series": [series], "/billing/issuance-status": issuance,
    [documents]: (route: Route) => ++reads === 1 ? route.fulfill({ json: [] }) : lookup.intercept(route),
  }, new URL(baseURL!).origin);
  await page.goto("/facturacion/emitir/71");
  const view = page.locator("app-billing-issue-from-sale-page");
  await view.getByRole("button", { name: "Emitir comprobante", exact: true }).click();
  await lookup.arrived();
  lookup.release({ json: [{ id: 73, saleId: 71 }] });
  await expect(view.getByText("Esta venta ya tiene comprobante asociado.", { exact: true }).first()).toBeVisible();
  await expect(view.getByRole("link", { name: "Ver comprobante" })).toHaveAttribute("href", "/facturacion/comprobantes/73");
  expect(reads).toBe(2);
});

test("listado fiscal: un comprobante existente se anuncia tras verificar una venta", async ({ page, baseURL }) => {
  const lookup = paused(documents, "GET");
  await intercept(page, {
    "/sales/71": sale, "/billing/issuance-status": issuance,
    [documents]: (route: Route) => new URL(route.request().url()).searchParams.has("saleId")
      ? lookup.intercept(route) : route.fulfill({ json: [] }),
  }, new URL(baseURL!).origin);
  await page.goto("/facturacion/comprobantes");
  const view = page.locator("app-billing-documents-page");
  await view.locator('[formcontrolname="emitSaleId"]').fill("71");
  await view.getByRole("button", { name: "Continuar emision" }).click();
  await lookup.arrived();
  lookup.release({ json: [{ id: 73, saleId: 71 }] });
  await expect(view.getByText("Esta venta ya tiene comprobante asociado.", { exact: true })).toBeVisible();
  await expect(view.getByRole("link", { name: "Ver comprobante" })).toHaveAttribute("href", "/facturacion/comprobantes/73");
});

for (const outcome of ["success", "error"] as const) {
  test(`configuración fiscal: ${outcome} del guardado diferido`, async ({ page, baseURL }) => {
    const path = "/billing/company-profile";
    const response = paused(path);
    await intercept(page, {
      "/billing/series": [], "/billing/issuance-status": issuance,
      [path]: (route: Route) => route.request().method() === "GET" ? route.fulfill({ status: 404, json: { code: "BILLING_PROFILE_NOT_FOUND", absenceRevision: (new URL(route.request().url())).searchParams.get("environment") + "-0" } }) : response.intercept(route),
    }, new URL(baseURL!).origin);
    await page.goto("/facturacion/configuracion");
    const view = page.locator("app-billing-config-page");
    await view.locator('[formcontrolname="ruc"]').fill("12345678901");
    await view.locator('[formcontrolname="legalName"]').fill("Empresa sintetica");
    await view.locator('[formcontrolname="fiscalAddress"]').fill("Ubicacion sintetica");
    await view.getByRole("button", { name: "Crear perfil", exact: true }).click();
    await page.getByLabel("Contraseña actual").fill(crypto.randomUUID());
    await page.getByRole("button", { name: "Confirmar guardado" }).click();
    await response.arrived();
    await expect(view.getByRole("button", { name: "Guardando..." })).toBeDisabled();
    response.release(outcome === "success"
      ? { headers: { ETag: '"billing-profile-LOCAL-7-v0"' }, json: { id: 7, environment: "LOCAL", ruc: "12345678901", legalName: "Empresa sintetica", fiscalAddress: "Ubicacion sintetica", active: true, createdAt: now, updatedAt: now } }
      : { status: 409, json: { message: "Perfil sintetico rechazado" } });
    if (outcome === "success") {
      await expect(view.getByText("Perfil tributario guardado correctamente.", { exact: true })).toBeVisible();
      await expect(view.getByRole("button", { name: "Actualizar perfil" })).toBeEnabled();
    } else {
      await expect(view.locator(".ui-alert--error")).toContainText("Perfil sintetico rechazado");
      await expect(view.getByRole("button", { name: "Crear perfil" })).toBeEnabled();
    }
  });
}

// COMM-RECOVERY-2 (L0.1): configuring series or the tax profile never presents itself as issuing. With the capability disabled the screens say so
// and the menu stops offering them; the historical documents stay reachable. Only a confirmed SIMULATION (local/qa) offers them again.
test("COMM-RECOVERY-2 configuración fiscal: el aviso y el menú siguen la capacidad y configurar nunca se presenta como emitir", async ({ page, baseURL }) => {
  let mode = "DISABLED";
  await intercept(page, {
    "/billing/series": [],
    "/billing/company-profile": (route: Route) => route.fulfill({ status: 404, json: { code: "BILLING_PROFILE_NOT_FOUND", absenceRevision: (new URL(route.request().url())).searchParams.get("environment") + "-0" } }),
    "/billing/issuance-status": (route: Route) => route.fulfill({ json: { mode } }),
  }, new URL(baseURL!).origin);
  const notice = page.getByRole("note").filter({ hasText: "no habilita la emisión de comprobantes oficiales" });
  const seriesLink = page.locator('aside a[href="/facturacion/series"]'), configLink = page.locator('aside a[href="/facturacion/configuracion"]');
  for (const screen of ["/facturacion/configuracion", "/facturacion/series"]) {
    await page.goto(screen);
    await expect(notice).toBeVisible();
    await expect(notice).toContainText("SUNAT Operaciones en Línea");
    // The billing group is expanded by default: the historical entry being rendered proves that "absent" below means absent from the menu, not a collapsed group.
    await expect(page.locator('aside a[href="/facturacion/comprobantes"]')).toBeVisible();
    await expect(seriesLink).toHaveCount(0);
    await expect(configLink).toHaveCount(0);
  }
  mode = "SIMULATION";
  await page.goto("/facturacion/configuracion");
  await expect(page.locator("app-billing-config-page")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect(seriesLink).toBeVisible();
  await expect(configLink).toBeVisible();
});

for (const outcome of ["success", "error"] as const) {
  test(`administración: ${outcome} diferido de purga completamente interceptada`, async ({ page, baseURL }) => {
    const fixture = process.env["FOCAL_CLEANUP_URL"];
    if (!fixture || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(fixture) || fixture === baseURL) throw Error("QA_FIXTURE_REQUIRED");
    const path = "/admin/test-data-cleanup/products";
    const response = paused(path + "/execute");
    const related = {
      foundProducts: [], relatedSales: [], relatedSaleItems: [], relatedSalePayments: [],
      stockBalances: [], inventoryMovements: [], stockTransferItems: [], quoteItems: [],
      purchaseOrders: [], purchaseReceipts: [], purchaseOrderItems: [], purchaseReceiptItems: [],
      electronicDocumentItems: [], warnings: [], blockers: [],
    };
    await intercept(page, {
      [path + "/preview"]: (route: Route) => {
        expect(route.request().method()).toBe("POST");
        return route.fulfill({ json: { ...related, requestedProductIds: [71], requestedSkus: [], notFoundProductIds: [], notFoundSkus: [], purgeable: true, summary: {} } });
      },
      [path + "/execute"]: response.intercept,
    }, fixture);
    await page.goto(fixture + path);
    const view = page.locator("app-product-cleanup-preview-page");
    await view.locator('[formcontrolname="productQuery"]').fill("71");
    await view.getByRole("button", { name: "Analizar impacto", exact: true }).click();
    await view.getByRole("button", { name: /^Ejecutar purga$/ }).click();
    const dialog = view.locator(".execute-modal");
    await dialog.getByRole("textbox").fill("ELIMINAR PRUEBAS");
    await dialog.getByRole("button", { name: "Confirmar y ejecutar purga" }).click();
    await response.arrived();
    await expect(dialog.getByRole("button", { name: "Ejecutando..." })).toBeDisabled();
    response.release(outcome === "success"
      ? { json: { deletedProducts: 1, warnings: [] } }
      : { status: 409, json: { message: "Vista previa sintética obsoleta" } });
    await expect(dialog).toHaveCount(0);
    if (outcome === "success") {
      await expect(view.getByText(/Purga ejecutada correctamente/)).toBeVisible();
    } else {
      await expect(view.locator(".ui-alert--error")).toBeVisible();
    }
    expect(response.requests).toHaveLength(1);
  });
}

for (const form of [
  { label: "categoría", route: "/catalogo/categorias", selector: "app-categories-page", api: "/categories", button: "Crear categoria" },
  { label: "unidad", route: "/catalogo/unidades", selector: "app-units-page", api: "/units", button: "Crear unidad", code: true },
  { label: "almacén", route: "/inventario/almacenes", selector: "app-warehouses-page", api: "/warehouses", button: "Crear almacen", code: true, type: "STORE" },
  { label: "marca online", route: "/ecommerce-admin/marcas", selector: "app-ecommerce-brands-page",
    api: "/ecommerce-admin/brands", button: "Crear marca", open: "Nueva marca" },
  { label: "categoría online", route: "/ecommerce-admin/categorias", selector: "app-ecommerce-online-categories-page",
    api: "/ecommerce-admin/online-categories", button: "Crear categoría", open: "Nueva categoría" },
  { label: "proveedor", route: "/compras/proveedores", selector: "app-suppliers-page", api: "/suppliers", button: "Crear proveedor", open: "Nuevo proveedor" },
]) {
  test(`formulario ${form.label}: el rechazo HTTP desbloquea y muestra el aviso`, async ({ page, baseURL }) => {
    const response = paused(form.api);
    await intercept(page, {
      [form.api]: (route: Route) => route.request().method() === "GET" ? route.fulfill({ json: [] }) : response.intercept(route),
    }, new URL(baseURL!).origin);
    await page.goto(form.route);
    const view = page.locator(form.selector);
    if (form.open) await view.getByRole("button", { name: form.open, exact: true }).first().click();
    if (form.code) await view.locator('[formcontrolname="code"]').fill("QA");
    if (form.type) await view.locator('[formcontrolname="type"]').selectOption({ index: 1 });
    await view.locator('[formcontrolname="name"]').fill("Fixture sintética");
    if (form.api === "/units") await view.locator('[formcontrolname="quantityPolicy"]').selectOption("WHOLE");
    const submit = view.locator('form.form-grid button[type="submit"]');
    await submit.click();
    await response.arrived();
    await expect(submit).toBeDisabled();
    response.release({ status: 409, json: { message: "Guardado sintético rechazado" } });
    await expect(view.locator(".ui-alert--error").filter({ hasText: "Guardado sintético rechazado" })).toBeVisible();
    await expect(submit).toBeEnabled();
  });
}

for (const source of [
  { route: "/catalogo/categorias", selector: "app-categories-page", endpoint: "/categories", confirm: "Desactivar categoría" },
  { route: "/catalogo/unidades", selector: "app-units-page", endpoint: "/units" },
  { route: "/inventario/almacenes", selector: "app-warehouses-page", endpoint: "/warehouses" },
  { route: "/ecommerce-admin/marcas", selector: "app-ecommerce-brands-page", endpoint: "/ecommerce-admin/brands" },
  { route: "/ecommerce-admin/categorias", selector: "app-ecommerce-online-categories-page", endpoint: "/ecommerce-admin/online-categories" },
  { route: "/compras/proveedores", selector: "app-suppliers-page", endpoint: "/suppliers", confirm: "Desactivar proveedor", method: "DELETE" },
]) {
  test(`cambio de estado ${source.endpoint}: rechazo visible después de confirmar`, async ({ page, baseURL }) => {
    const path = source.endpoint + (source.method === "DELETE" ? "/71" : "/71/status");
    const response = paused(path, source.method ?? "PATCH");
    const row = { id: 71, name: "Fixture QA", active: true, code: "QA", slug: "fixture-qa", type: "STORE", quantityPolicy: "WHOLE", createdAt: now, updatedAt: now };
    await intercept(page, { [source.endpoint]: [row], [path]: response.intercept }, new URL(baseURL!).origin);
    await page.goto(source.route);
    const view = page.locator(source.selector);
    const button = view.getByRole("button", { name: /^Desactivar$|^Desactivando/ });
    await button.click();
    await page.locator(".confirm-dialog").getByRole("button", { name: source.confirm ?? "Desactivar", exact: true }).click();
    await response.arrived();
    await expect.soft(button).toBeDisabled({ timeout: 1200 });
    response.release({ status: 409, json: { message: "Cambio sintético rechazado" } });
    await expect(view.locator(".ui-alert--error")).toContainText("Cambio sintético rechazado");
    await expect(button).toBeEnabled();
    expect(response.requests).toHaveLength(1);
  });
}

for (const flow of [
  { route: "/inventario/stock-inicial", selector: "app-initial-stock-page", endpoint: "initial-stock", action: "Registrar stock inicial" },
  { route: "/inventario/ajustes", selector: "app-adjustments-page", endpoint: "adjustments", action: "Registrar ajuste", confirm: true },
  { route: "/inventario/transferencias", selector: "app-transfers-page", endpoint: "transfers", action: "Registrar transferencia", confirm: true },
]) {
  test(`inventario ${flow.endpoint}: rechazo diferido se refleja sin otra interacción`, async ({ page, baseURL }) => {
    const path = "/inventory/" + flow.endpoint;
    const response = paused(path);
    const product = { id: 17, sku: "QA-17", name: "Producto QA", barcode: null, active: true };
    const stores = [{ id: 1, name: "Origen QA", code: "QA-1", active: true, type: "STORE" },
      { id: 2, name: "Destino QA", code: "QA-2", active: true, type: "STORE" }];
    await intercept(page, {
      "/products/lookup": [product], "/warehouses": stores, [path]: response.intercept,
    }, new URL(baseURL!).origin);
    await page.goto(flow.route);
    const view = page.locator(flow.selector);
    await view.locator("app-product-autocomplete").getByRole("combobox").fill("Producto QA");
    await view.getByRole("option", { name: /Producto QA/ }).click();
    if (flow.endpoint === "transfers") {
      await view.getByRole("button", { name: "Agregar producto", exact: true }).click();
      await view.locator('[formcontrolname="sourceWarehouseId"]').selectOption({ index: 1 });
      await view.locator('[formcontrolname="targetWarehouseId"]').selectOption({ index: 2 });
    } else {
      await view.locator('[formcontrolname="warehouseId"]').selectOption({ index: 1 });
    }
    await view.locator('[formcontrolname="quantity"]').fill("1");
    await view.locator('[formcontrolname="reason"]').fill("Ejercicio sintético");
    const button = view.locator('button[type="submit"]');
    await button.click();
    if (flow.confirm) {
      await page.locator(".confirm-dialog").getByRole("button", { name: flow.action, exact: true }).click();
    }
    await response.arrived();
    await expect.soft(button).toBeDisabled({ timeout: 1200 });
    response.release({ status: 409, json: { message: "Movimiento sintético rechazado" } });
    await expect(view.locator(".ui-alert--error")).toContainText("Movimiento sintético rechazado");
    await expect(button).toBeEnabled();
    expect(response.requests).toHaveLength(1);
  });
}

const commercialProduct = { id: 17, name: "Producto QA", sku: "QA-17", barcode: null, active: true, categoryId: 1, unitId: 1, salePrice: 10 };
const commercialStore = { id: 73, name: "Almacén QA", code: "QA", type: "STORE", active: true };
const commercialSupplier = { id: 72, name: "Proveedor QA", active: true };
const purchaseItem = { id: 81, productId: 17, quantityOrdered: 2, quantityReceived: 0, unitCost: 10, lineTotal: 20 };
const quoteItem = { id: 81, productId: 17, quantity: 2, unitPrice: 10, discountAmount: 0, lineTotal: 20 };

for (const flow of [
  { family: "producto", mode: "nuevo", route: "/catalogo/productos/nuevo", selector: "app-product-form", path: "/products", method: "POST" },
  { family: "producto", mode: "editar", route: "/catalogo/productos/17/editar", selector: "app-product-form", path: "/products/17", method: "PUT" },
  { family: "orden", mode: "nueva", route: "/compras/ordenes/nueva", selector: "app-purchase-order-new-page", path: "/purchase-orders", method: "POST" },
  { family: "orden", mode: "editar", route: "/compras/ordenes/71/editar", selector: "app-purchase-order-edit-page", path: purchase, method: "PUT" },
  { family: "orden", mode: "recibir", route: "/compras/ordenes/71/recibir", selector: "app-purchase-order-receive-page", path: purchase + "/receive", method: "POST" },
  { family: "cotización", mode: "nueva", route: "/cotizaciones/nueva", selector: "app-quote-new-page", path: "/quotes", method: "POST" },
  { family: "cotización", mode: "editar", route: "/cotizaciones/71/editar", selector: "app-quote-edit-page", path: "/quotes/71", method: "PUT" },
]) {
  test(`C1 ${flow.family} ${flow.mode}: actualiza el formulario tras rechazo diferido`, async ({ page, baseURL }) => {
    const write = paused(flow.path, flow.method);
    const reads: Record<string, unknown> = {
      "/products": { ...pageOf, content: [commercialProduct] },
      "/products/lookup": [commercialProduct], "/products/17": commercialProduct,
      "/categories": [{ id: 1, name: "QA", active: true }], "/units": [{ id: 1, code: "QA", name: "QA", active: true }],
      "/warehouses": [commercialStore], "/suppliers": [commercialSupplier],
      [purchase]: { ...order, status: flow.mode === "recibir" ? "APPROVED" : "DRAFT", items: [purchaseItem] },
      "/quotes/71": { ...quote, items: [quoteItem] },
    };
    const initialRead = reads[flow.path];
    reads[flow.path] = (route: Route) => route.request().method() === "GET"
      ? route.fulfill({ json: initialRead }) : write.intercept(route);
    await intercept(page, reads, new URL(baseURL!).origin);
    await page.goto(flow.route);
    const view = page.locator(flow.selector);
    const field = (name: string) => view.locator('[formcontrolname="' + name + '"]');
    if (flow.mode === "nuevo") {
      await field("sku").fill("QA-17");
      await field("name").fill("Producto QA");
      await field("categoryId").selectOption({ index: 1 });
      await field("unitId").selectOption({ index: 1 });
      await field("salePrice").fill("10");
    }
    if (flow.mode === "nueva") {
      if (flow.family === "orden") {
        await field("supplierId").selectOption({ index: 1 });
        await field("warehouseId").selectOption({ index: 1 });
        await field("quantityOrdered").fill("2");
        await field("unitCost").fill("10");
      } else {
        await field("customerName").fill("Cliente QA");
        await field("expiresAt").fill("2099-01-15");
        await field("quantity").fill("2");
        await field("discountAmount").fill("0");
      }
      await view.locator("app-product-autocomplete").getByRole("combobox").fill("Producto QA");
      await view.getByRole("option", { name: /Producto QA/ }).click();
    }
    if (flow.mode === "recibir") await field("quantityReceived").fill("1");
    const button = view.locator('button[type="submit"]');
    await button.click();
    if (flow.mode === "recibir") await page.locator(".confirm-dialog").getByRole("button", { name: "Registrar recepcion", exact: true }).click();
    await write.arrived();
    await expect.soft(button).toBeDisabled({ timeout: 1200 });
    write.release({ status: 409, json: { message: "Rechazo diferido C1" } });
    await expect(view.locator(".ui-alert--error").filter({ hasText: "Rechazo diferido C1" })).toBeVisible();
    await expect(button).toBeEnabled();
    expect(write.requests).toHaveLength(1);
  });
}

test("C1 cotización no editable: informa el estado al terminar la carga", async ({ page, baseURL }) => {
  const path = "/quotes/71";
  const read = paused(path, "GET");
  await intercept(page, { [path]: read.intercept, "/products": pageOf }, new URL(baseURL!).origin);
  await page.goto("/cotizaciones/71/editar");
  await read.arrived();
  read.release({ json: { ...quote, status: "CANCELLED" } });
  const view = page.locator("app-quote-edit-page");
  await expect(view.getByRole("heading", { name: "Edicion no disponible" })).toBeVisible();
});

const profileApi = "/ecommerce-admin/products/17";
const validation = { publishable: true, errors: [], effectivePrice: 10, currency: "PEN", missingRequirements: [] };
const onlineProfile = {
  profileId: 1, productId: 17, productSku: "QA-17", productName: "Producto QA", productActive: true,
  publicationStatus: "DRAFT", slug: "fixture-online", onlineName: "Perfil QA", onlineDescription: "Fixture",
  onlineCategoryId: null, brandId: null, brandAbsencePolicy: null, createdAt: now, updatedAt: now,
  publishedAt: null, unpublishedAt: null, seo: null, primaryAsset: null, activePriceOverride: null, effectivePrice: null,
  publicationValidation: validation,
};
const primaryAsset = { id: 1, assetType: "PRODUCT_IMAGE", assetUrl: "/assets/fixture.png", altText: "QA", source: "OWN", rightsConfirmed: true, displayOrder: 0, active: true };

for (const action of [
  { api: "online-profile", verb: "PUT", control: "Guardar contenido", tab: "content", success: "Perfil online actualizado correctamente." },
  { api: "seo", verb: "PUT", control: "Guardar SEO", tab: "seo", success: "SEO actualizado correctamente." },
  { api: "primary-asset", verb: "PUT", control: "Guardar imagen principal", tab: "asset", success: "Imagen principal actualizada correctamente." },
  { api: "primary-asset/upload", verb: "POST", control: "Subir imagen", tab: "asset", success: "Imagen subida correctamente." },
  { api: "price-override", verb: "PUT", control: "Guardar precio", tab: "price", success: "Precio online actualizado correctamente." },
  { api: "publish", verb: "POST", control: "Publicar", modal: true, success: "Perfil publicado correctamente." },
  { api: "unpublish", verb: "POST", control: "Despublicar", modal: true, success: "Perfil despublicado correctamente." },
]) {
  const outcomes = action.api === "price-override" ? ["success", "error", "refresh-error"] : ["success", "error"];
  for (const outcome of outcomes) {
    test(`C2 perfil online ${action.api}: ${outcome} diferido`, async ({ page, baseURL }) => {
      const path = profileApi + "/" + action.api;
      const validationPath = profileApi + "/publication-validation";
      const read = paused(validationPath, "GET");
      const write = paused(path, action.verb);
      const initial = { ...onlineProfile, publicationStatus: action.api === "unpublish" ? "PUBLISHED" : "DRAFT" };
      let validationCount = 0;
      let profileReads = 0;
      const readProfile = (route: Route) => route.fulfill({ json: ++profileReads === 1 ? initial : { ...initial, onlineName: "Perfil QA recargado" } });
      const handlers: Record<string, unknown> = {
        [profileApi + "/online-profile"]: readProfile,
        [validationPath]: (route: Route) => ++validationCount === 1 ? route.fulfill({ json: validation }) : read.intercept(route),
        "/ecommerce-admin/brands": [], "/ecommerce-admin/online-categories": [],
      };
      handlers[path] = (route: Route) => route.request().method() === "GET" && action.api === "online-profile"
        ? readProfile(route) : write.intercept(route);
      await intercept(page, handlers, new URL(baseURL!).origin);
      await page.goto("/ecommerce-admin/perfiles/17");
      const view = page.locator("app-online-profile-detail-page");
      await expect(view.getByRole("heading", { name: "Perfil QA", level: 1, exact: true })).toBeVisible();
      if (action.tab) await view.locator('[aria-controls="' + action.tab + '-panel"]').click();
      if (action.api === "primary-asset") await view.locator('[formcontrolname="assetUrl"]').fill("/assets/fixture.png");
      if (action.api === "price-override") await view.locator('[formcontrolname="amount"]').fill("12");
      if (action.api === "primary-asset/upload") {
        await view.locator('input[type="file"]').setInputFiles({ name: "qa.png", mimeType: "image/png", buffer: Buffer.from("synthetic") });
      }
      const button = view.getByRole("button", { name: action.api === "primary-asset/upload" ? /^(Subir imagen|Subiendo)/ : action.control, exact: true });
      await button.click();
      if (action.modal) await page.locator(".confirm-dialog").getByRole("button", { name: action.control, exact: true }).click();
      await write.arrived();
      await expect.soft(button).toBeDisabled({ timeout: 1200 });
      if (outcome === "error") {
        write.release({ status: 409, json: { message: "Rechazo diferido C2" } });
        await expect(view.getByText(/Rechazo diferido C2/)).toBeVisible();
        await expect(button).toBeEnabled();
        expect(validationCount).toBe(1);
      } else {
        const result = action.api.startsWith("primary-asset") ? primaryAsset
          : action.api === "seo" ? { seoTitle: "SEO QA" }
          : action.api === "price-override" ? {}
          : { ...initial, publicationStatus: action.api === "publish" ? "PUBLISHED" : "DRAFT" };
        write.release({ json: result });
        await read.arrived();
        await expect.soft(view.getByText(action.success, { exact: true })).toBeVisible({ timeout: 1200 });
        if (outcome === "refresh-error") {
          read.release({ status: 503, json: null });
          await expectUnverifiedRead(page, view);
        } else if (action.api === "price-override") {
          read.release({ json: { ...validation, publishable: false, errors: ["QA"] } });
          await expect(view.getByRole("heading", { name: "Perfil QA recargado", level: 1, exact: true })).toBeVisible();
        } else if (action.api === "publish") {
          read.release({ json: validation });
          await expect(view.getByRole("button", { name: "Despublicar", exact: true })).toBeEnabled();
        } else if (action.api === "unpublish") {
          read.release({ status: 503, json: null });
          await expectUnverifiedRead(page, view);
          await expect(page.getByRole("button", { name: "Publicar", exact: true })).toHaveCount(0);
        } else {
          read.release({ json: { ...validation, publishable: false, errors: ["QA"] } });
          await expect(view.getByRole("button", { name: "Publicar", exact: true })).toBeDisabled();
        }
      }
      expect(write.requests).toHaveLength(1);
    });
  }
}

for (const scenario of ["permission", "conflict"] as const) {
  test(`C1 catálogo: ${scenario} diferido conserva la propiedad de la acción`, async ({ page, baseURL }) => {
    const me = "/auth/me";
    const path = profileApi + "/online-profile";
    const reread = paused(me, "GET");
    const write = paused(path);
    let checkPermission = false;
    await intercept(page, {
      [me]: (route: Route) => checkPermission && scenario === "permission"
        ? reread.intercept(route) : route.fulfill({ headers: ME_HEADERS, json: profile }),
      "/categories": [], "/units": [], "/products": { ...pageOf, content: [commercialProduct], totalElements: 1, totalPages: 1 },
      "/ecommerce-admin/products/online-profile-status": [{ productId: 17, hasOnlineProfile: false }],
      [path]: write.intercept,
    }, new URL(baseURL!).origin);
    await page.goto("/catalogo/productos");
    const view = page.locator("app-products-page");
    const action = view.getByRole("button", { name: "Crear perfil", exact: true });
    await expect(action).toBeEnabled();
    checkPermission = true;
    await action.click();
    if (scenario === "permission") {
      await reread.arrived();
      reread.release({ headers: ME_HEADERS, json: { ...profile, roles: ["SUPERVISOR"] } });
      await expect(view.getByText("Ya no tienes permisos para esta acción.")).toBeVisible();
      await expect(action).toHaveCount(0);
      expect(write.requests).toHaveLength(0);
    } else {
      await write.arrived();
      write.release({ status: 409, json: { message: "Perfil existente" } });
      await expect(view.getByText(/Se recibió un conflicto al crear el perfil/)).toBeVisible();
      expect(write.requests).toHaveLength(1);
    }
  });
}

for (const outcome of ["success", "error"] as const) {
  test("C2 proveedor: actualiza el panel antes de la recarga " + outcome, async ({ page, baseURL }) => {
    const update = paused("/suppliers/72", "PUT");
    const reload = paused("/suppliers", "GET");
    await intercept(page, {
      "/suppliers": (route: Route) => update.requests.length
        ? reload.intercept(route)
        : route.fulfill({ json: [commercialSupplier] }),
      "/suppliers/72": update.intercept,
    }, new URL(baseURL!).origin);
    await page.goto("/compras/proveedores");
    const view = page.locator("app-suppliers-page");
    await view.getByRole("button", { name: "Editar", exact: true }).click();
    const submit = view.locator('form.form-grid button[type="submit"]');
    await submit.click();
    await update.arrived();
    await expect(submit).toBeDisabled();
    if (outcome === "error") {
      update.release({ status: 409, json: { message: "Proveedor sintético rechazado" } });
      await expect(view.getByText("Proveedor sintético rechazado")).toBeVisible();
      await expect(submit).toBeEnabled();
      expect(reload.requests).toHaveLength(0);
    } else {
      update.release({ json: commercialSupplier });
      await reload.arrived();
      await expect(view.getByText("Proveedor actualizado correctamente.")).toBeVisible();
      await expect(submit).toHaveCount(0);
      reload.release({ json: [commercialSupplier] });
    }
    expect(update.requests).toHaveLength(1);
  });
}

test("C2 reporte de compras: muestra proveedores después de estabilizar el reporte", async ({ page, baseURL }) => {
  const suppliers = paused("/suppliers", "GET");
  await intercept(page, {
    "/suppliers": suppliers.intercept,
    "/reports/purchases": { totalPurchaseOrders: 0, totalPurchaseAmount: 0, purchasesBySupplier: [] },
  }, new URL(baseURL!).origin);
  await page.goto("/reportes/compras");
  const view = page.locator("app-purchases-report-page");
  await suppliers.arrived();
  await expect(view.getByRole("button", { name: /filtrar/i }).first()).toBeEnabled();
  expect(await page.evaluate(() => "Zone" in window)).toBe(false);
  suppliers.release({ json: [commercialSupplier] });
  await expect(view.getByRole("option", { name: commercialSupplier.name })).toHaveCount(1);
  expect(suppliers.requests).toHaveLength(1);
});

test("C1 catálogo: una verificación sin resultado vuelve a habilitar la consulta", async ({ page, baseURL }) => {
  const status = "/ecommerce-admin/products/online-profile-status";
  const path = profileApi + "/online-profile";
  const verify = paused(status, "GET");
  const write = paused(path);
  let reads = 0;
  await intercept(page, {
    "/categories": [], "/units": [],
    "/products": { ...pageOf, content: [commercialProduct], totalElements: 1, totalPages: 1 },
    [status]: (route: Route) => ++reads === 1
      ? route.fulfill({ json: [{ productId: 17, hasOnlineProfile: false }] })
      : verify.intercept(route),
    [path]: write.intercept,
  }, new URL(baseURL!).origin);
  await page.goto("/catalogo/productos");
  const view = page.locator("app-products-page");
  await view.getByRole("button", { name: "Crear perfil", exact: true }).click();
  await write.arrived();
  write.release({ status: 503, json: null });
  await expect(view.getByText(/No se pudo confirmar el resultado/)).toBeVisible();
  const button = view.getByRole("button", { name: "Verificar estado" });
  await button.click();
  await verify.arrived();
  await expect(button).toBeDisabled();
  verify.release({ json: [{ productId: 17, hasOnlineProfile: false }] });
  await expect(button).toBeEnabled();
  expect(write.requests).toHaveLength(1);
  expect(verify.requests).toHaveLength(1);
});

for (const scenario of ["nueva detalle", "nueva listado", "editar detalle"] as const) {
  test("C1 precio de cotización: actualiza la línea después de " + scenario, async ({ page, baseURL }) => {
    const productPath = "/products/17";
    const priceRead = paused(scenario === "nueva listado" ? "/products" : productPath, "GET");
    const edit = scenario === "editar detalle";
    const priced = { ...commercialProduct, salePrice: 123.45 };
    await intercept(page, {
      "/quotes/71": { ...quote, items: [] },
      "/products": scenario === "nueva listado" ? priceRead.intercept : pageOf,
      "/products/lookup": [commercialProduct],
      [productPath]: scenario === "nueva listado"
        ? (route: Route) => route.fulfill({ status: 404, json: {} }) : priceRead.intercept,
    }, new URL(baseURL!).origin);
    await page.goto(edit ? "/cotizaciones/71/editar" : "/cotizaciones/nueva");
    const view = page.locator(edit ? "app-quote-edit-page" : "app-quote-new-page");
    await view.locator("app-product-autocomplete").getByRole("combobox").fill("Producto QA");
    await view.getByRole("option", { name: /Producto QA/ }).click();
    await priceRead.arrived();
    const price = view.locator(".items-table__cell--price strong");
    await expect(price).toHaveText(/0\.00/);
    priceRead.release({ json: scenario === "nueva listado" ? { ...pageOf, content: [priced] } : priced });
    await expect(price).toHaveText(/123\.45/);
    expect(priceRead.requests).toHaveLength(1);
  });
}

test("C1 precio de cotización: recupera el artículo ya guardado por fuera del listado", async ({ page, baseURL }) => {
  const path = "/products/17";
  const detail = paused(path, "GET");
  await intercept(page, {
    "/quotes/71": { ...quote, items: [quoteItem] },
    "/products": pageOf,
    [path]: detail.intercept,
  }, new URL(baseURL!).origin);
  await page.goto("/cotizaciones/71/editar");
  const view = page.locator("app-quote-edit-page");
  const price = view.locator(".items-table__cell--price strong");
  await detail.arrived();
  await expect(price).toHaveText(/0\.00/);
  detail.release({ json: { ...commercialProduct, salePrice: 123.45 } });
  await expect(price).toHaveText(/123\.45/);
  await expect(view.getByRole("combobox")).toHaveValue(/Producto QA/);
  expect(detail.requests).toHaveLength(1);
});

for (const flow of [
  { route: "/ecommerce-admin/marcas", path: "/ecommerce-admin/brands", view: "app-ecommerce-brands-page", loading: "Cargando marcas ecommerce..." },
  { route: "/ecommerce-admin/categorias", path: "/ecommerce-admin/online-categories", view: "app-ecommerce-online-categories-page", loading: "Cargando categorías online..." },
]) {
  test("C2 permiso online: anuncia la carga pendiente de " + flow.path, async ({ page, baseURL }) => {
    const listing = paused(flow.path, "GET");
    let authorize!: () => void;
    let profileReads = 0;
    const authorization = new Promise<void>(resolve => { authorize = resolve; });
    await intercept(page, {
      "/auth/me": async (route: Route) => {
        // The shell verification is the only read before the page; hold the page own permission read.
        if (++profileReads > 1) await authorization;
        await route.fulfill({ headers: ME_HEADERS, json: profile });
      },
      [flow.path]: listing.intercept,
    }, new URL(baseURL!).origin);
    await page.goto(flow.route);
    const view = page.locator(flow.view);
    await expect(view.getByRole("heading", { level: 1 })).toBeVisible();
    const loading = view.getByText(flow.loading, { exact: true });
    await expect(loading).toHaveCount(0);
    authorize();
    await listing.arrived();
    await expect(loading).toBeVisible();
    listing.release({ json: [] });
    await expect(loading).toHaveCount(0);
    expect(listing.requests).toHaveLength(1);
  });
}

for (const flow of [
  { route: "/reportes/movimientos-inventario", path: "/reports/inventory-movements", empty: "No hay movimientos para los filtros seleccionados." },
  { route: "/reportes/productos-mas-vendidos", path: "/reports/top-products", empty: "No hay datos para los filtros seleccionados." },
]) {
  test("C2 reporte: oculta el estado vacío hasta que responde " + flow.path, async ({ page, baseURL }) => {
    const report = paused(flow.path, "GET");
    let authorize!: () => void;
    let profileReads = 0;
    const authorization = new Promise<void>(resolve => { authorize = resolve; });
    await intercept(page, {
      "/auth/me": async (route: Route) => {
        if (++profileReads > 1) await authorization;
        await route.fulfill({ headers: ME_HEADERS, json: profile });
      },
      [flow.path]: report.intercept,
    }, new URL(baseURL!).origin);
    await page.goto(flow.route);
    const empty = page.getByText(flow.empty, { exact: true });
    await expect(empty).toBeVisible();
    authorize();
    await report.arrived();
    await expect(empty).toHaveCount(0);
    report.release({ json: [] });
    await expect(empty).toBeVisible();
    expect(report.requests).toHaveLength(1);
  });
}
