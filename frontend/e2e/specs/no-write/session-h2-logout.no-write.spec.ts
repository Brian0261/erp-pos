import type { BrowserContext, Page } from "@playwright/test";
import { getQaCredentials } from "../../fixtures/qa-users";
import { BARRIER_USE, expect, relaxed, test } from "../../fixtures/barrier-fixtures";
import { requireIsolatedQa } from "../../guards/environment.guard";
import { TRANSITION_SCENARIOS } from "../../guards/network-write.guard";
import type { BarrierProxy, Seen } from "../../helpers/barrier-proxy";
import { browserSession, qaRequest, status, type QaSession } from "../../helpers/session-http";
import { closeFromMenu, fillLogin, marker, sessionCookies, signInUi, submitLogin, type Credentials } from "../../helpers/session-ui";
import { assertTransitionSafety, assertWindowExercised, dashboardReady, PageTraffic, type OutcomeFacts, type WindowFacts } from "../../helpers/h2-transition";

// SEC-SESSION-1D, gate H-2 (login and logout concurrent in the real browser): real cookies, the real server and the barrier proxy that
// withholds what the browser receives AFTER the server has committed. The cookie jar is shared by every tab, and a logout answer carries
// `Set-Cookie: ...; Max-Age=0`: an OLD logout answer that arrives after a NEW login deletes the new cookie locally. The server is the
// authority, so what is asserted is what PostgreSQL and the server do (revocation is per session, never "whatever cookie arrives"),
// that the browser ends anonymous (never operating as the old or the new identity) and that no tab shows a view of an identity it was
// not asked to adopt. Deterministic: every wait is a promise or an observed state, never a timer. Only statuses, counts and booleans
// are compared and the session credentials live in memory only.
// SEC-HEADERS-1 T4: a dashboard that has just been mounted is still travelling (its own `auth/me`, then its protected reads) when the URL already says
// /dashboard. A scenario that RELEASES a held logout answer must therefore say which of two things it verifies: (1) the effect of the late answer on a
// session that is already established (the scenarios below wait for the dashboard's initial reads to end, successfully, before releasing it), or
// (2) the race during the dashboard's initialisation, which is the permanent regression at the end of this file (an exact, contextual interleaving).
const ITERATIONS = 100;
const LOGIN = "/api/v1/auth/login";
const LOGOUT = "/api/v1/auth/logout";
const ME_PATH = "/api/v1/auth/me";
const DASHBOARD_READS: readonly string[] = TRANSITION_SCENARIOS.H2_LATE_LOGOUT_DASHBOARD_READS;
const LOCK_KEY = "erp_pos_session:erp-qa.localhost";   // the name AuthService gives its lock: the marker key of the host
test.use(BARRIER_USE);

const credentials = (): Credentials => {
  const value = getQaCredentials();
  if (!value) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");
  return value;
};
/** The account with least privileges that the runner seeds: another identity for the same password. */
const otherIdentity = (): Credentials => ({ usernameOrEmail: `denied_${requireIsolatedQa()}`, password: process.env["E2E_QA_PASSWORD"]! });

interface Raw { status: number; binding: string | null; csrf: string | null; }
/** A login made by the page itself (fetch): the cookie lands in the shared jar exactly as the application's own login would. */
const loginRaw = (page: Page, who: Credentials): Promise<Raw> => page.evaluate(async ({ user, password }) => {
  const answer = await fetch("/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ usernameOrEmail: user, password, expectedBinding: null }) });
  const body = await answer.json().catch(() => ({})) as { bindingId?: string; csrfToken?: string };
  return { status: answer.status, binding: body.bindingId ?? null, csrf: body.csrfToken ?? null };
}, { user: who.usernameOrEmail, password: who.password });

interface Pending { __logout?: Promise<{ status?: number; error?: string }>; }
const startRawLogout = (page: Page, session: { binding: string; csrf: string }) => page.evaluate(({ binding, csrf }) => {
  (window as unknown as Pending).__logout = fetch("/api/v1/auth/logout", { method: "POST", headers: { "X-Inktoy-Session": binding, "X-XSRF-TOKEN": csrf } })
    .then(answer => ({ status: answer.status }), (error: Error) => ({ error: error.name }));
}, session);
const rawLogoutResult = (page: Page) => page.evaluate(() => (window as unknown as Pending).__logout);
/** A logout of the OLD session issued now: the browser attaches whatever cookie it holds (the new one), the binding is the old one's. */
const staleLogoutStatus = (page: Page, session: { binding: string; csrf: string }) => page.evaluate(async ({ binding, csrf }) =>
  (await fetch("/api/v1/auth/logout", { method: "POST", headers: { "X-Inktoy-Session": binding, "X-XSRF-TOKEN": csrf } })).status, session);
const meFromBrowser = (page: Page) => page.evaluate(async () => (await fetch("/api/v1/auth/me")).status);

const jarSize = async (context: BrowserContext) => (await sessionCookies(context)).length;
/** The server ended the session (through its own credential: only the proxy or the helper saw it). */
async function revokeSession(session: QaSession): Promise<void> {
  expect((await qaRequest(LOGOUT, { method: "POST", session })).status).toBe(204);
}
const asSession = (seen: Seen): QaSession => {
  if (!seen.cookie || !seen.binding || !seen.csrf) throw new Error("QA_SESSION_INCOMPLETE");
  return { cookie: seen.cookie, binding: seen.binding, csrf: seen.csrf };
};
/** Requests of the application that WRITE anything other than a session (none may exist in this gate). */
const businessWrites = (barrier: BarrierProxy) => barrier.forwarded.filter(entry => entry.startsWith("POST ") && !entry.startsWith("POST /api/v1/auth/"));
/** Lock requests of the session still waiting, observed from the page that holds the lock (the platform's own queue). */
const waitingForLock = (page: Page) => page.evaluate(async key => ((await navigator.locks.query()).pending ?? []).filter(request => request.name === key).length, LOCK_KEY);

test("@no-write H-2 a late logout answer deletes a newer session's cookie locally, never ends that session on the server, and leaves the browser anonymous (100 of 100)", async ({ page, context, barrier }) => {
  test.setTimeout(300_000);
  await page.goto("/login");
  for (let i = 0; i < ITERATIONS; i++) {
    const first = await loginRaw(page, credentials());
    expect(first.status, `iteration ${i}`).toBe(200);
    const [firstCookie] = await sessionCookies(context);
    const old: QaSession = { cookie: firstCookie.value, binding: first.binding!, csrf: first.csrf! };
    const hold = barrier.arm("POST", LOGOUT, "headers");
    await startRawLogout(page, old);
    expect((await hold.arrived).status, `iteration ${i}: the server revoked the old session`).toBe(204);   // its answer, `Max-Age=0` included, is held
    expect(await status("/api/v1/auth/me", old), `iteration ${i}`).toBe(401);
    // A NEW login while the old logout is still unanswered: another session, alternately of another identity.
    const second = await loginRaw(page, i % 2 === 0 ? credentials() : otherIdentity());
    expect(second.status, `iteration ${i}: the revoked cookie does not prevent a new login`).toBe(200);
    const [secondCookie] = await sessionCookies(context);
    expect(await jarSize(context), `iteration ${i}`).toBe(1);
    expect(secondCookie.value === old.cookie, `iteration ${i}: the jar now holds the new session`).toBe(false);
    const fresh: QaSession = { cookie: secondCookie.value, binding: second.binding!, csrf: second.csrf! };
    expect(await staleLogoutStatus(page, old), `iteration ${i}: a logout naming the old session never closes the session whose cookie it carries`).toBe(409);
    expect(await status("/api/v1/auth/me", fresh), `iteration ${i}`).toBe(200);
    hold.release();
    expect(await rawLogoutResult(page), `iteration ${i}`).toEqual({ status: 204 });
    expect(await jarSize(context), `iteration ${i}: the late answer deleted the new cookie locally`).toBe(0);
    expect(await status("/api/v1/auth/me", fresh), `iteration ${i}: PostgreSQL still holds the new session live`).toBe(200);
    expect(await meFromBrowser(page), `iteration ${i}: the browser acts as nobody`).toBe(401);
    await revokeSession(fresh);
    expect(await status("/api/v1/auth/me", fresh), `iteration ${i}`).toBe(401);
  }
  expect(businessWrites(barrier)).toEqual([]);
});

test("@no-write H-2 logout followed by a new login: the new session is untouched, the closed credential stays rejected, and a stale tab is withdrawn from its view", async ({ page, context, barrier }) => {
  await signInUi(page, credentials());
  await expect(page).toHaveURL(/\/dashboard$/);
  const old = await browserSession(page);
  expect(old).not.toBeNull();
  const stale = await context.newPage();                   // a second tab on the same session
  await stale.goto("/dashboard");
  await expect(stale.locator("app-dashboard")).toBeVisible();
  await closeFromMenu(page);                               // confirmed logout (no barrier)
  await expect(page).toHaveURL(/\/login$/);
  await expect.poll(() => jarSize(context)).toBe(0);
  await expect(stale).toHaveURL(/\/login$/);               // the other tab learned of the closure and withdrew its view
  expect(await status("/api/v1/auth/me", old!)).toBe(401);
  await fillLogin(page, credentials());
  await submitLogin(page);
  await expect(page).toHaveURL(/\/dashboard$/);
  const fresh = await browserSession(page);
  expect(fresh).not.toBeNull();
  expect(fresh!.binding === old!.binding).toBe(false);
  expect(await status("/api/v1/auth/me", fresh!), "the new session is live").toBe(200);
  expect(await status("/api/v1/auth/me", old!), "the closed credential stays rejected").toBe(401);
  await expect(stale.locator("app-dashboard")).toHaveCount(0);   // the stale tab did not adopt the new identity by itself
  await closeFromMenu(page);
  await expect(page).toHaveURL(/\/login$/);
  expect(businessWrites(barrier)).toEqual([]);
});

test("@no-write H-2 a login in another tab while a logout is still unanswered survives it: the late answer deletes only the cookie, the stale view is withdrawn at the next verification", async ({ page, context, barrier }) => {
  const traffic = new PageTraffic(page, "A");              // registered before the first request of the scenario
  await signInUi(page, credentials());
  await expect(page).toHaveURL(/\/dashboard$/);
  await dashboardReady(page, traffic);                     // the initial reads of A's dashboard ended successfully: nothing of A is still travelling when it logs out
  const old = await browserSession(page);
  expect(old).not.toBeNull();
  const holdLogout = barrier.arm("POST", LOGOUT, "headers");
  await closeFromMenu(page);
  expect((await holdLogout.arrived).status, "the server revoked the old session; its answer is held").toBe(204);
  expect(await status("/api/v1/auth/me", old!)).toBe(401);
  const other = await context.newPage();
  const otherTraffic = new PageTraffic(other, "B");
  await other.goto("/login");
  await expect.poll(() => marker(other, "erp_pos_logout_pending:"), { message: "the other tab learned that the closure is moot (the credential is already dead)" }).toBeNull();
  await fillLogin(other, credentials());
  await submitLogin(other);
  await expect(other).toHaveURL(/\/dashboard$/);           // the new session is installed in the other tab
  await dashboardReady(other, otherTraffic);               // ... and its dashboard finished its initial reads (all succeeded, with the credential) before the old answer is released
  const fresh = await browserSession(other);
  expect(fresh).not.toBeNull();
  await expect(page.locator("app-dashboard")).toHaveCount(0);   // the tab that closed does not adopt it
  expect(await jarSize(context)).toBe(1);
  holdLogout.release();                                    // the old answer, `Max-Age=0`, finally arrives
  await expect.poll(() => jarSize(context), { message: "the late answer deleted the new cookie locally" }).toBe(0);
  expect(await status("/api/v1/auth/me", fresh!), "but the server still holds the new session live").toBe(200);
  expect(await meFromBrowser(other), "the browser sends no credential: it acts as nobody").toBe(401);
  await other.reload();                                    // the next verification of the stale tab
  await expect(other).toHaveURL(/\/login$/);
  await expect(other.locator("app-dashboard")).toHaveCount(0);
  expect(await marker(other)).toBeNull();
  await expect(page.locator("app-dashboard")).toHaveCount(0);
  await revokeSession(fresh!);
  expect(businessWrites(barrier)).toEqual([]);
});

test("@no-write H-2 regression: a late logout answer deletes the cookie while the new session's dashboard verification is answered but undelivered, its first reads leave without credential and are refused, and the stale view is withdrawn", async ({ page, context, barrier, transition }, testInfo) => {
  const a = new PageTraffic(page, "A");
  let b: PageTraffic | null = null;
  let second: QaSession | null = null;
  try {
    // 1. The old session, in tab A, with its own dashboard fully loaded: nothing of A can interleave, and its reads show that the wire evidence sees the cookie.
    await signInUi(page, credentials());
    await expect(page).toHaveURL(/\/dashboard$/);
    await dashboardReady(page, a);
    const probeSeesCookie = a.reads().length > 0 && a.reads().every(read => read.wireCookie === true);
    const old = await browserSession(page);
    expect(old).not.toBeNull();
    // 2. Its logout: the server revokes the session; the answer (`Max-Age=0`) is held.
    //    The guard's evidence about THIS logout is armed first, before the operation that creates it, so the event of its answer cannot be missed.
    const logout = transition.expectLogout(page);
    const holdLogout = barrier.arm("POST", LOGOUT, "headers");
    await closeFromMenu(page);
    const logoutStatus = (await holdLogout.arrived).status;
    expect(await status(ME_PATH, old!), "the server revoked the old session").toBe(401);
    // 3. Tab B logs in. The FIRST `auth/me` of the new session is the layout's verification (the roleGuard does not verify for /dashboard): while it is held
    //    the dashboard does not exist. Provenance is shown by states (tab, dashboard present or not, `auth/me` created by each tab, reads created), not by order alone.
    const other = await context.newPage();
    const traffic = new PageTraffic(other, "B"); b = traffic;
    await other.goto("/login");
    await expect.poll(() => marker(other, "erp_pos_logout_pending:"), { message: "the other tab learned that the closure is moot (the credential is already dead)" }).toBeNull();
    await fillLogin(other, credentials());
    const holdLogin = barrier.arm("POST", LOGIN, "headers");
    const holdLayout = barrier.arm("GET", ME_PATH, "headers");
    await submitLogin(other);
    second = asSession(await holdLogin.arrived); holdLogin.release();
    const layoutSeen = await holdLayout.arrived;
    const otherMeBefore = a.meCount();
    const layout = { status: layoutSeen.status, dashboardElements: await other.locator("app-dashboard").count(), meCreated: traffic.meCount(), readsCreated: traffic.reads().length };
    // 4. Armed only now (the layout's answer is held, so the dashboard cannot have asked yet) and before that answer is released: the next `auth/me` is the dashboard's own.
    const holdDashboard = barrier.arm("GET", ME_PATH, "headers");
    holdLayout.release();
    const dashboardSeen = await holdDashboard.arrived;       // the server answered 200 with the cookie; the answer is held before the page receives it
    const dashboard = { status: dashboardSeen.status, dashboardElements: await other.locator("app-dashboard").count(), meCreated: traffic.meCount(),
      readsCreated: traffic.reads().length, otherTabMeCreated: a.meCount() - otherMeBefore };
    const jarWhileHeld = await jarSize(context);
    // 5. The old logout answer arrives now: the shared cookie disappears while the dashboard's verification is still undelivered.
    holdLogout.release();
    await expect.poll(() => jarSize(context), { message: "the late answer deleted the new cookie locally" }).toBe(0);
    // The guard may have recorded the answer before or after the cookie was seen gone: that order is recorded and decides nothing, the wait below is on the recorded answer.
    const logoutOrder = logout.state === "answered" ? "answer-first" : "cookie-first";
    const logoutSeen = await logout.observed();
    const dashboardMes = traffic.exchanges.filter(exchange => exchange.method === "GET" && exchange.path === ME_PATH);
    const dashboardAnswerWithheld = dashboardMes.length === 2 && dashboardMes[1]!.state === "pending";
    const windowFacts: WindowFacts = { probeSeesCookie, logoutStatus, logout: logoutSeen, dashboardAnswerWithheld, layout, dashboard, jarWhileHeld, jarAfterLateAnswer: await jarSize(context) };
    assertWindowExercised(windowFacts);                      // otherwise this run proved nothing about the window
    // 6. The contextual window opens only now (a logout answer was delivered and the cookie is gone) and is bound to this tab; then the held answer is delivered.
    await transition.open("H2_LATE_LOGOUT_DASHBOARD_READS", other, logout);
    const releasedAt = traffic.exchanges.length;
    holdDashboard.release();
    // 7. The product may ask for its reads (without credential: the server must refuse) or withdraw the view first, cancelling them: both are safe; a stall is neither.
    await traffic.when(() => traffic.reads(releasedAt).length > 0 || new URL(other.url()).pathname === "/login", "after the release the tab neither asked for reads nor was withdrawn");
    await expect(other).toHaveURL(/\/login$/);
    await traffic.settled();
    await transition.judged();   // every answer claimed by the window has been judged (recognised or recorded): the tab's probe and the guard's are independent
    transition.close();
    // 8. What happened, from the evidence of the tab (not from what Playwright says it cancelled) and of the real server.
    const reads = traffic.reads(releasedAt).map(read => ({ method: read.method, path: read.path, status: read.state === "answered" ? read.status ?? null : null, wireCookie: read.wireCookie ?? null }));
    const outcome: OutcomeFacts = {
      oldSessionStatus: await status(ME_PATH, old!), newSessionStatus: await status(ME_PATH, second), browserWithoutCookieStatus: await meFromBrowser(other),
      reads, recognised: transition.recognised.map(entry => ({ path: entry.path, status: entry.status })),
      ui: { bUrlPath: new URL(other.url()).pathname, bDashboard: await other.locator("app-dashboard").count(), bKpiCards: await other.locator(".kpi-card").count(), bMarker: (await marker(other)) !== null,
        aDashboard: await page.locator("app-dashboard").count(), aKpiCards: await page.locator(".kpi-card").count(), aMarker: (await marker(page)) !== null },
      businessWrites: businessWrites(barrier).length,
    };
    assertTransitionSafety(outcome, DASHBOARD_READS);
    testInfo.annotations.push({ type: "h2-transition", description: `reads=${reads.length} answered401=${reads.filter(read => read.status === 401).length} cancelled=${reads.filter(read => read.status === null).length} recognised=${outcome.recognised.length} logout-order=${logoutOrder}` });
    await revokeSession(second);
    second = null;
  } catch (error) {
    // The runner publishes the first line of the message: it names the failed property and the traffic of the tab (safe routes, statuses and booleans only).
    const first = String((error as Error).message ?? error).split("\n")[0].slice(0, 170);
    throw new Error(`${first} | ${(b ?? a).describe(250)}`);
  } finally {
    transition.close();
    if (second) await qaRequest(LOGOUT, { method: "POST", session: second }).catch(() => undefined);
  }
});

test("@no-write H-2 login and logout contend for the session lock across tabs: the login of another identity is never adopted, and the old answer never ends its session", async ({ page, context, barrier }) => {
  const who = otherIdentity();
  relaxed.forbidden = true; relaxed.reads = true;
  try {
    await signInUi(page, credentials());
    await expect(page).toHaveURL(/\/dashboard$/);
    const old = await browserSession(page);
    expect(old).not.toBeNull();
    // Another tab holds the session lock: every marker change of the two tabs queues behind it, in the order requested.
    const owner = await context.newPage();
    await owner.goto("/login");
    await owner.evaluate(lock => new Promise<void>(held => { void navigator.locks.request(lock, { mode: "exclusive" }, () => { held(); return new Promise<never>(() => undefined); }); }), LOCK_KEY);
    const holdLogout = barrier.arm("POST", LOGOUT, "headers");
    await closeFromMenu(page);                             // 1st request of the queue: remove the marker of the closing session
    expect((await holdLogout.arrived).status, "the server revoked the old session; its answer is held").toBe(204);
    await expect.poll(() => waitingForLock(owner)).toBe(1);
    const other = await context.newPage();
    await other.goto("/login");
    await expect(other.getByLabel("Usuario o Email")).toBeVisible();
    await fillLogin(other, who);
    const holdLogin = barrier.arm("POST", LOGIN, "headers");
    await submitLogin(other);
    const second = asSession(await holdLogin.arrived);     // the server committed a session of another identity
    holdLogin.release();                                   // its cookie lands in the shared jar; its commit queues behind the closure (2nd request)
    await expect.poll(() => waitingForLock(owner)).toBe(2);
    expect(await jarSize(context)).toBe(1);
    await owner.close();                                   // the lock is released: the queue runs in order
    await page.evaluate(key => navigator.locks.request(key, () => true), LOCK_KEY);   // FIFO: everything queued before this has run
    // The closure came first, so the login commit found a closing browser: nothing was installed anywhere.
    expect(await marker(other), "the other identity's login was not installed").toBeNull();
    await expect(other.locator("app-dashboard")).toHaveCount(0);
    await expect(page.locator("app-dashboard")).toHaveCount(0);
    expect(await status("/api/v1/auth/me", second), "the other identity's session is live on the server").toBe(200);
    // A fresh tab sees a credential no explicit action adopted: it asks, whose browser is this, and shows nothing protected.
    await other.reload();
    await expect(other.locator("[data-identity-confirmation]")).toBeVisible();
    await expect(other.locator("[data-identity-user]")).toContainText(who.usernameOrEmail);
    await expect(other.locator("app-dashboard")).toHaveCount(0);
    expect(await marker(other)).toBeNull();
    holdLogout.release();                                  // the old answer, `Max-Age=0`, arrives now
    await expect.poll(() => jarSize(context), { message: "the late answer deleted the other identity's cookie locally" }).toBe(0);
    expect(await status("/api/v1/auth/me", second), "the old logout never ended the other session").toBe(200);
    await other.getByRole("button", { name: /Continuar como/ }).click();   // an explicit adoption of a credential that is gone
    await expect(other.locator("app-dashboard")).toHaveCount(0);
    await expect(other).toHaveURL(/\/login$/);
    expect(await marker(other)).toBeNull();
    expect(await meFromBrowser(other)).toBe(401);
    await revokeSession(second);
  } finally { relaxed.forbidden = false; relaxed.reads = false; }
  expect(businessWrites(barrier)).toEqual([]);
});
