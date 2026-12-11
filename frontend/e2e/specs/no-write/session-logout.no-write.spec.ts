import { expect, test } from "../../fixtures/test-fixtures";
import { getQaCredentials } from "../../fixtures/qa-users";
import { requireIsolatedQa } from "../../guards/environment.guard";

// SEC-SESSION-1C. A real login, a real logout through the user menu and a replay of the closed credential against the
// attested QA backend. The replay uses the Node client against the same attested origin (the browser guard records
// every browser request, and a deliberate 401 must not be mistaken for a rejected response of the application).
async function me(token: string): Promise<number> {
  requireIsolatedQa();
  const response = await fetch("http://127.0.0.1:4201/api/v1/auth/me", { headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(5000) });
  return response.status;
}

test("@no-write logout revokes the real session and the closed credential is rejected", async ({ page }) => {
  requireIsolatedQa();
  const credentials = getQaCredentials();
  if (!credentials) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");
  await page.goto("/login");
  await page.getByLabel("Usuario o Email").fill(credentials.usernameOrEmail);
  await page.getByLabel("Password").fill(credentials.password);
  const login = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/login");
  await page.getByRole("button", { name: "Ingresar" }).click();
  expect((await login).status()).toBe(200);
  await expect(page).toHaveURL(/\/dashboard$/);
  const closed = await page.evaluate(() => {
    const raw = localStorage.getItem("erp_pos_token");
    if (!raw) return null;
    return raw.startsWith("{") ? (JSON.parse(raw).accessToken as string) : raw;
  });
  expect(closed).not.toBeNull();
  expect(await me(closed!)).toBe(200);

  const revocation = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/logout" && r.request().method() === "POST");
  await page.getByRole("button", { name: /Abrir menú de usuario/ }).click();
  await page.getByRole("menuitem", { name: "Cerrar sesion", exact: true }).click();
  const response = await revocation;
  expect(response.status()).toBe(204);
  expect(response.headers()["cache-control"]).toBe("no-store");
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("Sesión cerrada.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("erp_pos_token"))).toBeNull();
  expect(await me(closed!)).toBe(401);
});

// SEC-SESSION-1C (ASVS 7.2.4). Signing in again over the credential stored in the browser installs a new one and revokes the
// replaced session with its own bearer; every other session of the account stays valid (no single-session policy). Bearers are
// compared as booleans so that a failing assertion never prints a credential.
async function backend(path: string, init: RequestInit): Promise<Response> {
  requireIsolatedQa();
  return fetch("http://127.0.0.1:4201" + path, { ...init, signal: AbortSignal.timeout(5000) });
}

async function storedCredential(page: import("@playwright/test").Page): Promise<string> {
  const token = await page.evaluate(() => {
    const raw = localStorage.getItem("erp_pos_token");
    if (!raw) return null;
    return raw.startsWith("{") ? (JSON.parse(raw).accessToken as string) : raw;
  });
  expect(token).not.toBeNull();
  return token!;
}

test("@no-write replacing the stored session revokes only the replaced real session", async ({ page }) => {
  requireIsolatedQa();
  const credentials = getQaCredentials();
  if (!credentials) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");

  async function signInBrowser(): Promise<void> {
    await page.goto("/login");
    await page.getByLabel("Usuario o Email").fill(credentials!.usernameOrEmail);
    await page.getByLabel("Password").fill(credentials!.password);
    const login = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/login");
    await page.getByRole("button", { name: "Ingresar" }).click();
    expect((await login).status()).toBe(200);
    await expect(page).toHaveURL(/\/dashboard$/);
  }

  await signInBrowser();
  const previous = await storedCredential(page);
  expect(await me(previous)).toBe(200);

  // An independent legitimate session of the same account, from another device.
  const other = await backend("/api/v1/auth/login", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: credentials.usernameOrEmail, password: credentials.password }),
  });
  expect(other.status).toBe(200);
  const independent = (await other.json()).accessToken as string;
  expect(independent === previous).toBe(false);
  expect(await me(independent)).toBe(200);

  const logouts: Array<{ authorizedWithPrevious: boolean; status: number }> = [];
  page.on("response", response => {
    const request = response.request();
    if (new URL(response.url()).pathname === "/api/v1/auth/logout" && request.method() === "POST")
      logouts.push({ authorizedWithPrevious: request.headers()["authorization"] === "Bearer " + previous, status: response.status() });
  });
  const revocation = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/logout" && r.request().method() === "POST");
  await signInBrowser();
  await revocation;
  await expect(page.locator("app-dashboard")).toBeVisible();

  const replacement = await storedCredential(page);
  expect(replacement === previous).toBe(false);
  expect(replacement === independent).toBe(false);
  expect(logouts).toEqual([{ authorizedWithPrevious: true, status: 204 }]);
  expect(await me(previous)).toBe(401);
  expect(await me(replacement)).toBe(200);
  expect(await me(independent)).toBe(200);
  await expect(page.locator("[data-session-replacement]")).toHaveCount(0);

  // Cleanup and historical contract: the explicit close still revokes the credential of the current session.
  expect((await backend("/api/v1/auth/logout", { method: "POST", headers: { Authorization: "Bearer " + independent } })).status).toBe(204);
  expect(await me(independent)).toBe(401);
  const closing = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/logout" && r.request().method() === "POST");
  await page.getByRole("button", { name: /Abrir menú de usuario/ }).click();
  await page.getByRole("menuitem", { name: "Cerrar sesion", exact: true }).click();
  expect((await closing).status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);
  expect(await me(replacement)).toBe(401);
});
