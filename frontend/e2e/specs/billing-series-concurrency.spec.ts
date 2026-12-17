import { expect, Page, test } from "@playwright/test";
import { ME_HEADERS } from "../helpers/session-contract";

const initialSeries = {
  id: 7,
  documentType: "RECEIPT",
  series: "B001",
  currentNumber: 12,
  environment: "LOCAL",
  active: true,
  version: 3,
  createdAt: "2026-01-01T00:00:00Z",
  updatedAt: "2026-01-01T00:00:00Z",
};

async function openSeriesPage(
  page: Page,
  method: "PUT" | "DELETE",
  active = true,
  responseStatus = 412,
  responseMessage = "stale series",
) {
  let listRequests = 0;
  const mutations: { method: string; ifMatch: string | undefined }[] = [];
  const browserErrors: string[] = [];

  page.on("console", (message) => {
    const text = message.text();
    const expectedHttpFailure =
      text.includes("Failed to load resource") &&
      text.includes(`status of ${responseStatus}`);
    if (message.type() === "error" && !expectedHttpFailure) {
      browserErrors.push(`console.error: ${text}`);
    }
  });
  page.on("pageerror", (error) => {
    browserErrors.push(`pageerror: ${error.message}`);
  });

  await page.addInitScript(() => localStorage.setItem("erp_pos_session:"+location.hostname, "e2e-token"));
  await page.route("**/api/v1/auth/me", (route) =>
    route.fulfill({
      status: 200,
      headers: ME_HEADERS,
      contentType: "application/json",
      body: JSON.stringify({
        id: "1",
        username: "admin",
        email: "admin@example.test",
        roles: ["ADMIN"],
      }),
    }),
  );
  // COMM-RECOVERY-2: the series screen reads the fiscal capability (the route resolver); this suite exercises the simulated environment.
  await page.route("**/api/v1/billing/issuance-status", (route) =>
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ mode: "SIMULATION" }) }),
  );
  await page.route("**/api/v1/billing/series**", async (route) => {
    const request = route.request();
    if (request.method() === "GET") {
      listRequests += 1;
      const refreshed = { ...initialSeries, active, version: 4, currentNumber: 13 };
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify([
          listRequests === 1 ? { ...initialSeries, active } : refreshed,
        ]),
      });
      return;
    }

    mutations.push({ method: request.method(), ifMatch: request.headers()["if-match"] });
    expect(request.method()).toBe(method);
    expect(request.headers()["if-match"]).toBe('"billing-series-7-v3"');
    await route.fulfill({
      status: responseStatus,
      contentType: "application/json",
      body: JSON.stringify({ message: responseMessage }),
    });
  });

  await page.goto("/facturacion/series");
  await expect(page.getByRole("heading", { name: "Series registradas" })).toBeVisible();

  return { browserErrors, mutations, getListRequests: () => listRequests };
}

test("stale update sends one If-Match request, reloads once and never retries", async ({ page }) => {
  const state = await openSeriesPage(page, "PUT");

  await page.getByRole("button", { name: "Editar", exact: true }).first().click();
  await page.getByRole("spinbutton", { name: /Proximo correlativo/i }).fill("15");
  await page.getByRole("button", { name: "Actualizar serie", exact: true }).click();
  await page.getByRole("button", { name: "Activar", exact: true }).click();

  await expect(page.getByText(/La serie fue modificada por otro usuario/)).toBeVisible();
  expect(state.mutations).toHaveLength(1);
  expect(state.getListRequests()).toBe(2);
  expect(state.browserErrors).toEqual([]);
});

test("stale deactivate sends one If-Match request and reloads without optimistic success", async ({ page }) => {
  const state = await openSeriesPage(page, "DELETE");

  await page.getByRole("button", { name: "Desactivar", exact: true }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Desactivar", exact: true }).click();

  await expect(page.getByText(/La serie fue modificada por otro usuario/)).toBeVisible();
  expect(state.mutations).toHaveLength(1);
  expect(state.getListRequests()).toBe(2);
  await expect(page.getByText("Serie B001 desactivada.")).not.toBeVisible();
  expect(state.browserErrors).toEqual([]);
});

test("stale reactivate sends one If-Match request and reloads without optimistic success", async ({ page }) => {
  const state = await openSeriesPage(page, "PUT", false);

  await page.getByRole("button", { name: "Mostrar", exact: true }).click();
  await page.getByRole("button", { name: "Activar", exact: true }).first().click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Activar", exact: true }).click();

  await expect(page.getByText(/La serie fue modificada por otro usuario/)).toBeVisible();
  expect(state.mutations).toHaveLength(1);
  expect(state.getListRequests()).toBe(2);
  await expect(page.getByText("Serie B001 activada.")).not.toBeVisible();
  expect(state.browserErrors).toEqual([]);
});

test("missing precondition reloads once, invalidates the edit and never retries", async ({ page }) => {
  const state = await openSeriesPage(
    page,
    "PUT",
    true,
    428,
    "El header If-Match es obligatorio para modificar una serie.",
  );

  await page.getByRole("button", { name: "Editar", exact: true }).first().click();
  await page.getByRole("spinbutton", { name: /Proximo correlativo/i }).fill("15");
  await page.getByRole("button", { name: "Actualizar serie", exact: true }).click();
  await page.getByRole("button", { name: "Activar", exact: true }).click();

  await expect(page.getByText(
    "No se pudo verificar la versión vigente de la serie. Tus cambios no fueron guardados. Revisa la información actual antes de intentarlo nuevamente.",
  )).toBeVisible();
  expect(state.mutations).toHaveLength(1);
  expect(state.getListRequests()).toBe(2);
  await expect(page.getByText("Serie actualizada correctamente.")).not.toBeVisible();
  await expect(page.getByRole("button", { name: "Actualizar serie", exact: true })).not.toBeVisible();
  expect(state.browserErrors).toEqual([]);
});

for (const scenario of [
  { status: 400, message: "If-Match inválido", expected: /Solicitud invalida/ },
  { status: 409, message: "Ya existe una serie activa", expected: /Conflicto operativo/ },
]) {
  test(`status ${scenario.status} remains a non-428 operational error`, async ({ page }) => {
    const state = await openSeriesPage(
      page,
      "PUT",
      true,
      scenario.status,
      scenario.message,
    );

    await page.getByRole("button", { name: "Editar", exact: true }).first().click();
    await page.getByRole("spinbutton", { name: /Proximo correlativo/i }).fill("15");
    await page.getByRole("button", { name: "Actualizar serie", exact: true }).click();
    await page.getByRole("button", { name: "Activar", exact: true }).click();

    await expect(page.getByText(scenario.expected)).toBeVisible();
    await expect(page.getByText(/No se pudo verificar la versión vigente/)).not.toBeVisible();
    expect(state.mutations).toHaveLength(1);
    expect(state.getListRequests()).toBe(1);
    expect(state.browserErrors).toEqual([]);
  });
}
