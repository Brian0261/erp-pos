import { expect, test } from "../../fixtures/test-fixtures";
import { getQaCredentials } from "../../fixtures/qa-users";
import { requireIsolatedQa } from "../../guards/environment.guard";
import { browserSession, qaRequest, requireSession, SESSION_COOKIE, status } from "../../helpers/session-http";

// SEC-SESSION-1C/1D. A real login, a real logout through the user menu and a replay of the closed credential against the
// attested QA backend. The replay uses the Node client against the same attested application (the browser guard records every
// browser request, and a deliberate 401 must not be mistaken for a rejected response of the application). Credentials are
// compared as booleans so that a failing assertion never prints one.
type Page = import("@playwright/test").Page;
const ME = "/api/v1/auth/me";

async function signInBrowser(page: Page): Promise<void> {
  const credentials = getQaCredentials();
  if (!credentials) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");
  await page.goto("/login");
  await page.getByLabel("Usuario o Email").fill(credentials.usernameOrEmail);
  await page.getByLabel("Password").fill(credentials.password);
  const login = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/login");
  await page.getByRole("button", { name: "Ingresar" }).click();
  expect((await login).status()).toBe(200);
  await expect(page).toHaveURL(/\/dashboard$/);
}

async function closeFromMenu(page: Page) {
  const revocation = page.waitForResponse(r => new URL(r.url()).pathname === "/api/v1/auth/logout" && r.request().method() === "POST");
  await page.getByRole("button", { name: /Abrir menú de usuario/ }).click();
  await page.getByRole("menuitem", { name: "Cerrar sesion", exact: true }).click();
  return revocation;
}

test("@no-write logout revokes the real session and the closed credential is rejected", async ({ page }) => {
  requireIsolatedQa();
  await signInBrowser(page);
  const closed = await browserSession(page);
  expect(closed).not.toBeNull();
  expect(closed!.csrf).not.toBe("");
  expect(await status(ME, closed!)).toBe(200);

  const response = await closeFromMenu(page);
  expect(response.status()).toBe(204);
  expect(response.headers()["cache-control"]).toBe("no-store");
  // Cookie-related headers are only in allHeaders(): headers() omits them.
  const expired = (await response.allHeaders())["set-cookie"] ?? "";
  expect(expired.startsWith(SESSION_COOKIE + "=;") && expired.includes("Max-Age=0") && expired.includes("Secure") && expired.includes("HttpOnly")).toBe(true);
  await expect(page).toHaveURL(/\/login$/);
  await expect(page.getByText("Sesión cerrada.", { exact: true })).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("erp_pos_session:" + location.hostname))).toBeNull();
  expect(await page.evaluate(() => localStorage.getItem("erp_pos_logout_pending:" + location.hostname))).toBeNull();
  expect((await page.context().cookies()).some(cookie => cookie.name === SESSION_COOKIE)).toBe(false);
  expect(await status(ME, closed!), "the server ended the closed credential").toBe(401);
});

// SEC-SESSION-1D (ASVS 7.2.4). Signing in again over the session stored in the browser declares it and the server replaces it
// in the same transaction: the browser sends no revocation of its own; every other session of the account stays valid (no
// single-session policy).
test("@no-write replacing the stored session revokes only the replaced real session", async ({ page }) => {
  requireIsolatedQa();
  const credentials = getQaCredentials();
  if (!credentials) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");

  await signInBrowser(page);
  const previous = await browserSession(page);
  expect(previous).not.toBeNull();
  expect(await status(ME, previous!)).toBe(200);

  // An independent legitimate session of the same account, from another device.
  const independent = await requireSession(credentials.usernameOrEmail, credentials.password);
  expect(independent.cookie === previous!.cookie).toBe(false);
  expect(await status(ME, independent)).toBe(200);

  const logouts: string[] = [];
  const declared: Array<string | null> = [];
  page.on("request", request => {
    const path = new URL(request.url()).pathname;
    if (path === "/api/v1/auth/logout" && request.method() === "POST") logouts.push(path);
    if (path === "/api/v1/auth/login") declared.push((request.postDataJSON() as { expectedBinding?: string }).expectedBinding ?? null);
  });
  await signInBrowser(page);

  const replacement = await browserSession(page);
  expect(replacement).not.toBeNull();
  expect(replacement!.cookie === previous!.cookie).toBe(false);
  expect(replacement!.cookie === independent.cookie).toBe(false);
  expect(declared.length).toBe(1);
  expect(declared[0] === previous!.binding, "the login declares the session it replaces").toBe(true);
  expect(logouts, "the server ended the replaced session in the same transaction; the browser asks for nothing more").toEqual([]);
  expect(await status(ME, previous!), "the replaced credential is ended").toBe(401);
  expect(await status(ME, replacement!)).toBe(200);
  expect(await status(ME, independent), "other sessions of the account are untouched").toBe(200);

  // Cleanup and historical contract: the explicit close still revokes the credential of the current session.
  const stop = await qaRequest("/api/v1/auth/logout", { method: "POST", session: independent });
  expect(stop.status).toBe(204);
  expect(await status(ME, independent)).toBe(401);
  expect((await closeFromMenu(page)).status()).toBe(204);
  await expect(page).toHaveURL(/\/login$/);
  expect(await status(ME, replacement!)).toBe(401);
});
