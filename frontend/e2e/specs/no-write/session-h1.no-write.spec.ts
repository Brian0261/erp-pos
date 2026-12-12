import { BARRIER_USE, expect, test } from "../../fixtures/barrier-fixtures";
import { getQaCredentials } from "../../fixtures/qa-users";
import { requireIsolatedQa } from "../../guards/environment.guard";
import { QA_PUBLIC_ORIGIN } from "../../helpers/session-http";
import { closeFromMenu, sessionCookies, signInUi } from "../../helpers/session-ui";

// SEC-SESSION-1D, gate H-1 on the definitive topology: the real application served at http://erp-qa.localhost:4201 and the real
// backend behind its proxy. PASS only if (a)-(g) hold in Chromium. Only counts and booleans are compared (no cookie value is printed).
test.use(BARRIER_USE);
test("@no-write H-1 the real session cookie is host-only, Secure, HttpOnly and Strict, and it is sent only to the ERP host", async ({ page, context, barrier }) => {
  requireIsolatedQa();
  const credentials = getQaCredentials();
  if (!credentials) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");

  // (g) the development server accepts the host *.localhost; (e) secure context and Web Locks at that origin.
  await page.goto("/login");
  expect(await page.evaluate(() => ({ secure: isSecureContext, locks: typeof navigator.locks?.request === "function", origin: location.origin })))
    .toEqual({ secure: true, locks: true, origin: QA_PUBLIC_ORIGIN });

  await signInUi(page, credentials);
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.locator("app-dashboard")).toBeVisible();
  await expect.poll(() => barrier.observed.some(entry => entry.path === "/api/v1/auth/me" && entry.cookie)).toBe(true);

  // (a) exactly one cookie of the host, with the approved attributes.
  const jar = await sessionCookies(context);
  expect(jar.length).toBe(1);
  expect({ secure: jar[0].secure, httpOnly: jar[0].httpOnly, sameSite: jar[0].sameSite, path: jar[0].path, domain: jar[0].domain, session: jar[0].expires === -1 })
    .toEqual({ secure: true, httpOnly: true, sameSite: "Strict", path: "/", domain: "erp-qa.localhost", session: true });
  // (b) it travels on the same-origin XHR of the application and (f) those requests carry Sec-Fetch-Site: same-origin.
  // Evidence is server-side: what the first hop received from Chromium.
  const api = barrier.observed.filter(entry => entry.path.startsWith("/api/v1/"));
  expect(api.filter(entry => entry.cookie).length).toBeGreaterThan(0);
  expect(api.every(entry => entry.site === "same-origin"), "every XHR of the application is same-origin").toBe(true);
  expect(api.find(entry => entry.method === "POST" && entry.path === "/api/v1/auth/login")?.cookie, "a fresh login carries no credential").toBe(false);
  // (c) it never appears in document.cookie.
  expect((await page.evaluate(() => document.cookie)).includes("inktoy")).toBe(false);
  // (d) it is not sent to other hosts of the same server: the jar holds nothing for them and a request there is anonymous.
  for (const host of ["http://127.0.0.1:4201", "http://localhost:4201"]) {
    expect((await context.cookies(host)).length, host).toBe(0);
    const anonymous = await context.request.get(host + "/api/v1/auth/session", { maxRedirects: 0, failOnStatusCode: false });
    expect(anonymous.status(), host).toBe(401);
    expect(((await anonymous.json()) as { code?: string }).code, host).toBe("NO_CREDENTIAL");
  }

  await closeFromMenu(page);
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(async () => (await sessionCookies(context)).length, { message: "the logout response removes the cookie" }).toBe(0);
});
