import type { Page } from "@playwright/test";
import { getQaCredentials } from "../../fixtures/qa-users";
import { BARRIER_USE, expect, relaxed, test } from "../../fixtures/barrier-fixtures";
import { requireIsolatedQa } from "../../guards/environment.guard";
import { BarrierProxy, type Seen } from "../../helpers/barrier-proxy";
import { browserSession, qaRequest, status } from "../../helpers/session-http";
import { closeFromMenu, fillLogin, marker, sessionCookies, signInUi, submitLogin, type Credentials } from "../../helpers/session-ui";

// SEC-SESSION-1D, gate H-2: the real browser, real cookies and the real server, with a real HTTP proxy (BarrierProxy) that
// withholds what the browser receives after the server has committed. Deterministic: every wait is a promise, never a timer.
// The authority is always the server: nothing here asserts on anything the browser merely believes.
const ITERATIONS = 100;
const LOGIN = "/api/v1/auth/login";
const LOGOUT = "/api/v1/auth/logout";
const LOCK_KEY = "erp_pos_session:erp-qa.localhost";   // the name AuthService gives its lock: the marker key of the host
// Chromium goes through the barrier for every request of this file (loopback included: Playwright forces `<-loopback>`).
test.use(BARRIER_USE);

const credentials = (): Credentials => {
  const value = getQaCredentials();
  if (!value) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");
  return value;
};
interface Raw { __abort(): void; __login: Promise<unknown>; __response?: Response; }

/** A login made by the page itself (fetch), outside the application, so that only the browser's own behaviour is observed. */
async function startRawLogin(page: Page, who: Credentials): Promise<void> {
  await page.evaluate(({ user, password }) => {
    const controller = new AbortController();
    const window_ = window as unknown as Raw;
    window_.__abort = () => controller.abort();
    window_.__login = fetch("/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: user, password }), signal: controller.signal })
      .then(response => { window_.__response = response; return { status: response.status }; }, (error: Error) => ({ error: error.name }));
  }, { user: who.usernameOrEmail, password: who.password });
}
const rawResult = (page: Page) => page.evaluate(() => (window as unknown as Raw).__login);

/** The server ended the session the proxy saw: used to clean up every session created on purpose. */
async function revoke(seen: Seen): Promise<void> {
  if (!seen.cookie || !seen.binding || !seen.csrf) throw new Error("QA_SESSION_INCOMPLETE");
  expect((await qaRequest(LOGOUT, { method: "POST", session: { cookie: seen.cookie, binding: seen.binding, csrf: seen.csrf } })).status).toBe(204);
}
const loginRequests = (barrier: BarrierProxy) => barrier.forwarded.filter(entry => entry === `POST ${LOGIN}`).length;

test("@no-write H-2(a) an abort before the headers never applies the cookie (100 of 100)", async ({ page, context, barrier }) => {
  test.setTimeout(300_000);
  await page.goto("/login");
  for (let i = 0; i < ITERATIONS; i++) {
    const hold = barrier.arm("POST", LOGIN, "headers");
    await startRawLogin(page, credentials());
    const seen = await hold.arrived;                       // the server committed; its answer is held at the proxy
    expect(seen.status).toBe(200);
    await page.evaluate(() => (window as unknown as Raw).__abort());
    await hold.clientClosed;                               // the proxy saw the browser drop the connection
    expect(await rawResult(page), `iteration ${i}`).toEqual({ error: "AbortError" });
    expect((await sessionCookies(context)).length, `iteration ${i}`).toBe(0);
    await revoke(seen);
  }
});

test("@no-write H-2(b) with the headers released and the body held the cookie is applied and the bootstrap sees it (100 of 100)", async ({ page, context, barrier }) => {
  test.setTimeout(300_000);
  await page.goto("/login");
  for (let i = 0; i < ITERATIONS; i++) {
    const hold = barrier.arm("POST", LOGIN, "body");
    await startRawLogin(page, credentials());
    const seen = await hold.arrived;                       // headers are already in the browser; the body is held
    expect(await rawResult(page), `iteration ${i}`).toEqual({ status: 200 });
    const jar = await sessionCookies(context);
    expect(jar.length, `iteration ${i}`).toBe(1);
    expect(jar[0].value === seen.cookie, `iteration ${i}`).toBe(true);
    const state = await page.evaluate(async () => { const answer = await fetch("/api/v1/auth/session"); const body = await answer.json() as { bindingId?: string };
      return { status: answer.status, binding: body.bindingId ?? null }; });
    expect(state.status, `iteration ${i}`).toBe(200);
    expect(state.binding === seen.binding, `iteration ${i}`).toBe(true);
    hold.cut();                                            // the body never arrives
    const outcome = await page.evaluate(async () => { try { await (window as unknown as Raw).__response!.text(); return "read"; } catch (error) { return (error as Error).name; } });
    expect(outcome, `iteration ${i}`).toBe("TypeError");
    expect((await sessionCookies(context)).length, `iteration ${i}`).toBe(1);
    await revoke(seen);
    await context.clearCookies();
  }
});

test("@no-write H-2(c) two responses released in reverse order: the last processed wins (100 of 100)", async ({ page, context, barrier }) => {
  test.setTimeout(300_000);
  const other = await context.newPage();
  await Promise.all([page.goto("/login"), other.goto("/login")]);
  for (let i = 0; i < ITERATIONS; i++) {
    const first = barrier.arm("POST", LOGIN, "headers");
    await startRawLogin(page, credentials());
    const seenFirst = await first.arrived;
    const second = barrier.arm("POST", LOGIN, "headers");
    await startRawLogin(other, credentials());
    const seenSecond = await second.arrived;
    const order = i % 2 === 0 ? [{ hold: first, page, seen: seenFirst }, { hold: second, page: other, seen: seenSecond }]
                              : [{ hold: second, page: other, seen: seenSecond }, { hold: first, page, seen: seenFirst }];
    for (const step of order) { step.hold.release(); expect(await rawResult(step.page), `iteration ${i}`).toEqual({ status: 200 }); }
    const jar = await sessionCookies(context);
    expect(jar.length, `iteration ${i}`).toBe(1);
    expect(jar[0].value === order[1].seen.cookie, `iteration ${i}: the last processed response wins`).toBe(true);
    await revoke(seenFirst); await revoke(seenSecond);
    await context.clearCookies();
  }
});

test("@no-write H-2(d) an exclusive lock blocks the other tab until its owner closes or navigates away (100 of 100)", async ({ page, context }) => {
  test.setTimeout(300_000);
  await page.goto("/login");
  const name = "inktoy-qa-h2-lock";
  for (let i = 0; i < ITERATIONS; i++) {
    const owner = await context.newPage();
    await owner.goto("/login");
    await owner.evaluate(lock => new Promise<void>(held => { void navigator.locks.request(lock, { mode: "exclusive" }, () => { held(); return new Promise<never>(() => undefined); }); }), name);
    expect(await page.evaluate(lock => navigator.locks.request(lock, { ifAvailable: true }, held => held !== null), name), `iteration ${i}`).toBe(false);
    const waiting = page.evaluate(lock => navigator.locks.request(lock, { mode: "exclusive" }, () => "acquired"), name);
    if (i % 2 === 0) await owner.close(); else { await owner.goto("about:blank"); await owner.close(); }
    expect(await waiting, `iteration ${i}`).toBe("acquired");
  }
});

test("@no-write H-2(d) a login still pending in one tab is cancelled when another tab installs its session, and its late answer is never applied", async ({ page, context, barrier }) => {
  await page.clock.install();
  const loginsBefore = loginRequests(barrier);               // the barrier ledger belongs to the worker: count only this scenario's logins
  await page.goto("/login");
  const dropped: string[] = [];
  page.on("requestfailed", request => { if (request.url().endsWith(LOGIN)) dropped.push(request.failure()?.errorText ?? "failed"); });
  await fillLogin(page, credentials());
  const holdFirst = barrier.arm("POST", LOGIN, "headers");
  await submitLogin(page);
  const seenFirst = await holdFirst.arrived;               // the server committed the first session; its answer is held at the proxy
  const second = await context.newPage();
  await second.goto("/login");
  await fillLogin(second, credentials());
  const holdSecond = barrier.arm("POST", LOGIN, "headers");
  await submitLogin(second);
  await expect.poll(() => second.evaluate(async key => (await navigator.locks.query()).pending?.some(request => request.name === key), LOCK_KEY)).toBe(true);
  expect(loginRequests(barrier) - loginsBefore, "the second tab waits while the first response is pending").toBe(1);
  // Advance the first tab's actual request deadline without waiting for wall time.
  await page.clock.fastForward(20_001);
  await holdFirst.clientClosed;
  const seenSecond = await holdSecond.arrived;
  holdSecond.release();
  await expect(second).toHaveURL(/\/dashboard$/);
  await expect.poll(() => dropped.length, { message: "the first tab cancelled its pending login" }).toBeGreaterThan(0);
  // The proxy saw the browser drop the old connection: that answer can never be applied.
  holdFirst.release();
  await page.evaluate(key => navigator.locks.request(key, () => true), LOCK_KEY);   // FIFO: no commit of the first tab is still queued
  const written = JSON.parse((await marker(page)) ?? "null") as { binding?: string } | null;
  expect(written?.binding, "the marker belongs to the tab that committed").toBe(seenSecond.binding);
  await expect(page.locator("app-dashboard")).toHaveCount(0);   // nothing was installed in the first tab
  await expect(page).toHaveURL(/\/login$/);
  const jar = await sessionCookies(context);
  expect(jar.length).toBe(1);
  expect(jar[0].value === seenSecond.cookie, "the cookie is the committed session's, never the late answer's").toBe(true);
  const current = await browserSession(second);
  expect(current).not.toBeNull();
  expect(await status("/api/v1/auth/me", current!)).toBe(200);
  await revoke(seenFirst);                                 // the first answer was never applied: its session is reachable only through the proxy
  expect((await qaRequest(LOGOUT, { method: "POST", session: current! })).status).toBe(204);
});

test("@no-write H-2(e) destroying the login component does not abort the pending login, which still completes", async ({ page, context, barrier }) => {
  await page.goto("/login");
  await fillLogin(page, credentials());
  const hold = barrier.arm("POST", LOGIN, "headers");
  await submitLogin(page);
  await hold.arrived;
  await page.evaluate(() => { history.pushState({}, "", "/dashboard"); dispatchEvent(new PopStateEvent("popstate")); });   // the view is left
  expect(hold.closedByClient(), "leaving the view did not abort the request").toBe(false);
  hold.release();
  await expect.poll(() => marker(page)).not.toBeNull();   // AuthService finished on its own: marker installed
  expect((await sessionCookies(context)).length).toBe(1);
  const current = await browserSession(page);
  expect(current).not.toBeNull();
  expect(await status("/api/v1/auth/me", current!)).toBe(200);
  expect((await qaRequest(LOGOUT, { method: "POST", session: current! })).status).toBe(204);
});

test("@no-write H-2 a lost login response leaves no cookie and no marker, the bootstrap reconciles, and a new login succeeds", async ({ page, context, barrier }) => {
  await page.goto("/login");
  await fillLogin(page, credentials());
  const hold = barrier.arm("POST", LOGIN, "headers");
  const reconciled = page.waitForResponse(response => new URL(response.url()).pathname === "/api/v1/auth/session" && response.request().method() === "GET");
  await submitLogin(page);
  const seen = await hold.arrived;                         // the server committed a session the browser will never learn of
  hold.cut();
  expect((await reconciled).status()).toBe(401);           // reconciliation: this browser has no session
  expect(page.url()).toMatch(/\/login$/);
  expect((await sessionCookies(context)).length).toBe(0);
  expect(await marker(page)).toBeNull();
  await revoke(seen);                                      // the orphan is ended through the credential only the proxy saw
  await fillLogin(page, credentials());
  await submitLogin(page);
  await expect(page).toHaveURL(/\/dashboard$/);
  expect((await sessionCookies(context)).length).toBe(1);
  await closeFromMenu(page);
  await expect(page).toHaveURL(/\/login$/);
});

test("@no-write H-2 a lost logout response leaves the closure pending although the server revoked: only an explicit retry reconciles it", async ({ page, barrier }) => {
  await signInUi(page, credentials());
  await expect(page).toHaveURL(/\/dashboard$/);
  const closed = await browserSession(page);
  expect(closed).not.toBeNull();
  const lost = barrier.lose("POST", LOGOUT, "response");   // the server revokes; the browser never hears
  await closeFromMenu(page);
  await expect(page.locator("[data-logout-pending]")).toBeVisible();
  expect(lost.count()).toBeGreaterThan(0);
  expect(await marker(page, "erp_pos_logout_pending:"), "the closure is durable").not.toBeNull();
  expect(await status("/api/v1/auth/me", closed!), "the server did revoke").toBe(401);
  lost.stop();
  await page.locator("[data-logout-pending]").click();     // explicit: the bootstrap shows the credential ended
  await expect(page.locator("[data-logout-pending]")).toHaveCount(0);
  await expect.poll(() => marker(page, "erp_pos_logout_pending:")).toBeNull();
  expect(await marker(page)).toBeNull();
  await expect(page).toHaveURL(/\/login$/);
});

test("@no-write H-2 a logout request lost before the server leaves a durable pending closure that survives a reload until an explicit retry", async ({ page, barrier }) => {
  await signInUi(page, credentials());
  await expect(page).toHaveURL(/\/dashboard$/);
  const live = await browserSession(page);
  expect(live).not.toBeNull();
  const lost = barrier.lose("POST", LOGOUT, "request");    // the request never reaches the server: the session is still live
  await closeFromMenu(page);
  await expect(page.locator("[data-logout-pending]")).toBeVisible();
  expect(lost.count()).toBeGreaterThan(0);
  expect(await marker(page, "erp_pos_logout_pending:"), "the closure is durable").not.toBeNull();
  expect(await status("/api/v1/auth/me", live!), "nothing was revoked").toBe(200);
  await page.reload();
  await expect(page.locator("[data-logout-pending]")).toBeVisible();
  expect(await marker(page, "erp_pos_logout_pending:")).not.toBeNull();
  lost.stop();
  await page.locator("[data-logout-pending]").click();
  await expect(page.locator("[data-logout-pending]")).toHaveCount(0);
  await expect.poll(() => marker(page, "erp_pos_logout_pending:")).toBeNull();
  expect(await status("/api/v1/auth/me", live!), "the explicit retry revoked it").toBe(401);
});

test("@no-write H-2 a session replaced behind a tab's back is withdrawn from it and no identity is adopted silently", async ({ page, context }) => {
  const runId = requireIsolatedQa();
  relaxed.forbidden = true; relaxed.reads = true;
  const other: Credentials = { usernameOrEmail: `denied_${runId}`, password: process.env["E2E_QA_PASSWORD"]! };
  await signInUi(page, credentials());
  await expect(page.locator("app-dashboard")).toBeVisible();
  const first = await browserSession(page);
  expect(first).not.toBeNull();
  // The browser's cookie is replaced exactly as another tab's "change user" would: the request declares the session it replaces
  // and the server swaps them atomically. The raw request leaves the tab's own marker untouched, so the tab still believes.
  const replacement = await page.evaluate(async ({ user, password, expected }) => {
    const answer = await fetch("/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ usernameOrEmail: user, password, expectedBinding: expected }) });
    const body = await answer.json() as { bindingId?: string; csrfToken?: string };
    return { status: answer.status, binding: body.bindingId ?? null, csrf: body.csrfToken ?? null };
  }, { user: other.usernameOrEmail, password: other.password, expected: first!.binding });
  expect(replacement.status).toBe(200);
  expect(await status("/api/v1/auth/me", first!), "the server replaced it atomically").toBe(401);
  await page.reload();                                     // the tab still believes in the replaced session
  await expect(page.locator("[data-identity-confirmation]")).toBeVisible();   // it asks whose browser this is, it never adopts
  await expect(page.locator("app-dashboard")).toHaveCount(0);
  await expect(page).toHaveURL(/\/login$/);
  expect(await marker(page)).toBeNull();
  const [cookie] = await sessionCookies(context);
  expect(cookie).toBeDefined();
  expect((await qaRequest(LOGOUT, { method: "POST", session: { cookie: cookie.value, binding: replacement.binding!, csrf: replacement.csrf! } })).status).toBe(204);
  relaxed.forbidden = false; relaxed.reads = false;
});

test("@no-write H-2 storage that refuses to persist the marker never installs a session: the cookie exists, the tab adopts nothing and shows nothing protected", async ({ page, context, barrier }) => {
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (this: Storage, key: string, value: string): void {
      if (key.startsWith("erp_pos_session:")) throw new DOMException("the storage is full", "QuotaExceededError");
      original.call(this, key, value);
    };
  });
  await page.goto("/login");
  await fillLogin(page, credentials());
  const hold = barrier.arm("POST", LOGIN, "headers");
  await submitLogin(page);
  const seen = await hold.arrived;                         // the server committed a session
  hold.release();                                          // the browser applies its cookie, the tab cannot persist its marker
  await expect.poll(async () => (await sessionCookies(context)).length).toBe(1);
  await page.evaluate(key => navigator.locks.request(key, () => true), LOCK_KEY);   // FIFO: the commit the tab attempted has been decided
  expect(await marker(page), "nothing was persisted").toBeNull();
  await expect(page.locator("app-dashboard")).toHaveCount(0);
  await expect(page).not.toHaveURL(/\/dashboard$/);
  expect(await status("/api/v1/auth/me", { cookie: seen.cookie!, binding: seen.binding!, csrf: seen.csrf! }), "the server session is real: it is only unusable for this tab").toBe(200);
  await revoke(seen);
});
