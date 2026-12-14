import { expect, type Page, type Request } from "@playwright/test";
import { requestCarriesSessionCookie, safeRoute, type ProbeVerdict } from "../guards/network-write.guard";

// SEC-HEADERS-1 T4. What the H-2 scenarios need to be deterministic about the dashboard of a tab:
//  - PageTraffic: what ONE tab asked of the API and how each request ended (answered with a status, or ended without an answer), plus whether the
//    request really left the browser with the session cookie. Registered BEFORE the operation it observes; every wait is a promise woken by an event.
//  - dashboardReady: the dashboard of a tab finished its initial reads and every one of them succeeded (the wire evidence of the cookie is the regression's own control).
//  - assertWindowExercised / assertTransitionSafety: the facts of the race regression, checked as pure functions so each one can be proven to fail on its own.
// Nothing here reads, stores or prints a cookie, a header value, a body or a user: only booleans, statuses, counts and safe routes.
const AUTH_PREFIX = "/api/v1/auth/";
const CASH = "/api/v1/cash-registers/current";

export interface Exchange {
  n: number; method: string; path: string; auth: boolean;
  /** pending: no answer yet. answered: a status arrived (a body-less 401 may still be reported by Chromium as failed AFTER it: that stays answered). aborted: ended without any answer. */
  state: "pending" | "answered" | "aborted";
  status?: number;
  /** Raw header evidence of the request, read once its answer exists; undefined until then, null when it could not be told. */
  wireCookie?: ProbeVerdict;
}

export class PageTraffic {
  readonly exchanges: Exchange[] = [];
  private readonly byRequest = new Map<Request, Exchange>();
  private readonly waiters = new Set<() => void>();
  private probing = 0;

  constructor(readonly page: Page, readonly label: string, probe: (request: Request) => Promise<ProbeVerdict> = request => requestCarriesSessionCookie(request)) {
    page.on("request", request => {
      let path: string; try { path = new URL(request.url()).pathname; } catch { return; }
      if (!path.startsWith("/api/")) return;
      const exchange: Exchange = { n: this.exchanges.length, method: request.method(), path, auth: path.startsWith(AUTH_PREFIX), state: "pending" };
      this.exchanges.push(exchange); this.byRequest.set(request, exchange); this.wake();
    });
    page.on("response", response => {
      const exchange = this.byRequest.get(response.request());
      if (!exchange) return;
      exchange.state = "answered"; exchange.status = response.status();
      this.probing++;
      void probe(response.request()).then(verdict => { exchange.wireCookie = verdict; }, () => { exchange.wireCookie = null; }).finally(() => { this.probing--; this.wake(); });
      this.wake();
    });
    page.on("framenavigated", () => this.wake());
    page.on("requestfailed", request => {
      const exchange = this.byRequest.get(request);
      if (exchange && exchange.state === "pending") { exchange.state = "aborted"; this.wake(); }
    });
  }

  /** Requests to the protected API (everything but the authentication endpoints), from request number `from` on. */
  reads(from = 0): Exchange[] { return this.exchanges.filter(exchange => exchange.n >= from && !exchange.auth); }
  /** How many requests of this tab went to `GET /api/v1/auth/me`. */
  meCount(): number { return this.exchanges.filter(exchange => exchange.auth && exchange.method === "GET" && exchange.path === "/api/v1/auth/me").length; }
  private wake(): void { for (const waiter of [...this.waiters]) waiter(); }

  /** Resolves, woken by the tab's own events, as soon as `condition` holds; rejects with the traffic seen if it does not within `ms` (a bound, never a way to wait). */
  when(condition: () => boolean, what: string, ms = 15_000): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const check = (): void => { if (condition()) { done(); resolve(); } };
      const timer = setTimeout(() => { done(); reject(new Error(`H2_TRAFFIC_TIMEOUT ${what} ${this.describe()}`)); }, ms);
      const done = (): void => { clearTimeout(timer); this.waiters.delete(check); };
      this.waiters.add(check); check();
    });
  }
  /** Nothing of this tab is in flight and the wire evidence of every answer is known. */
  settled(ms = 15_000): Promise<void> {
    return this.when(() => this.probing === 0 && this.exchanges.every(exchange => exchange.state !== "pending"), "traffic never settled", ms);
  }
  /** One bounded line of safe text: method, safe route, status or state, and cookie evidence (c=1 sent, c=0 not sent, c=_ unknown). */
  describe(limit = 300): string {
    const cookie = (verdict: ProbeVerdict | undefined): string => verdict === true ? "c=1" : verdict === false ? "c=0" : "c=_";
    const text = `${this.label}[${this.exchanges.length}]: ` + this.exchanges.map(exchange =>
      `${exchange.method} ${safeRoute(exchange.path)} ${exchange.state === "answered" ? exchange.status : exchange.state} ${cookie(exchange.wireCookie)}`).join(" ; ");
    return text.replace(/[^\x20-\x7e]/g, "_").slice(0, limit);
  }
}

/** Problems that make the initial reads of a dashboard NOT a successful initialisation (pure). A 404 is legitimate only for "no open cash register". */
export function dashboardReadProblems(reads: readonly Exchange[]): string[] {
  if (reads.length === 0) return ["NO_READS"];
  const problems: string[] = [];
  for (const read of reads) {
    const where = safeRoute(read.path);
    if (read.state !== "answered") problems.push(`${read.state.toUpperCase()}:${where}`);
    else if (!(read.status === 200 || (read.path === CASH && read.status === 404))) problems.push(`STATUS_${read.status}:${where}`);
  }
  return problems;
}
/**
 * The dashboard of `page` is rendered, none of its KPIs is still loading, and every protected read of the tab ended successfully (with the credential on the wire).
 * Based on what the dashboard really does: the KPIs depend on the role and on the tab being visible, so no fixed list of routes is assumed.
 */
export async function dashboardReady(page: Page, traffic: PageTraffic): Promise<void> {
  await expect(page.locator("app-dashboard .kpi-card").first(), "the dashboard rendered its KPI cards").toBeVisible();
  await expect(page.locator("app-dashboard .kpi-value--loading"), "no KPI is still loading").toHaveCount(0);
  await traffic.settled();
  const problems = dashboardReadProblems(traffic.reads());
  if (problems.length) throw new Error(`H2_DASHBOARD_NOT_READY ${problems.join(" ")}`);
}

// ---- Facts of the race regression -------------------------------------------------------------------------------------------------------
export interface LogoutFacts { state: string; ambiguous: boolean; status: number | null; exact: boolean; statusOk: boolean; headers: string | null; }
export interface WindowFacts {
  /** Tab A's own reads, under a valid session, carried the cookie according to the probe: the evidence of "no cookie" below is not blindness. */
  probeSeesCookie: boolean;
  logoutStatus: number;
  /** What the guard recorded about THE logout of tab A (armed before it was made): bound by identity, so no other logout can stand in for it. */
  logout: LogoutFacts;
  /** The dashboard's own `auth/me` was still without an answer in the browser when the preconditions were checked (its release is the next step, not an accident). */
  dashboardAnswerWithheld: boolean;
  /** State while the FIRST `auth/me` of the new session (the layout's) is held. */
  layout: { status: number; dashboardElements: number; meCreated: number; readsCreated: number };
  /** State while the SECOND one (the dashboard's own) is held. */
  dashboard: { status: number; dashboardElements: number; meCreated: number; readsCreated: number; otherTabMeCreated: number };
  jarWhileHeld: number; jarAfterLateAnswer: number;
}
/** Throws `H2_WINDOW_NOT_EXERCISED:<code>` unless the target window really existed: an invalid run, never a pass. */
export function assertWindowExercised(f: WindowFacts): void {
  const fail = (code: string): never => { throw new Error(`H2_WINDOW_NOT_EXERCISED:${code}`); };
  if (!f.probeSeesCookie) fail("PROBE_BLIND");
  if (f.logoutStatus !== 204) fail("LOGOUT_NOT_COMMITTED");
  if (f.logout.state !== "answered") fail("LOGOUT_NOT_OBSERVED");
  if (f.logout.ambiguous || !f.logout.exact || !f.logout.statusOk || f.logout.headers !== "ok") fail("LOGOUT_INVALID");
  if (f.layout.status !== 200 || f.layout.dashboardElements !== 0 || f.layout.meCreated !== 1 || f.layout.readsCreated !== 0) fail("LAYOUT_VERIFICATION");
  if (f.dashboard.status !== 200 || f.dashboard.dashboardElements < 1 || f.dashboard.meCreated !== 2 || f.dashboard.readsCreated !== 0 || f.dashboard.otherTabMeCreated !== 0) fail("DASHBOARD_VERIFICATION");
  if (f.jarWhileHeld !== 1) fail("COOKIE_NOT_PRESENT_BEFORE");
  if (f.jarAfterLateAnswer !== 0) fail("COOKIE_NOT_DELETED");
  if (!f.dashboardAnswerWithheld) fail("DASHBOARD_ANSWER_RELEASED");
}

export interface ReadFact { method: string; path: string; status: number | null; wireCookie: boolean | null; }
export interface OutcomeFacts {
  oldSessionStatus: number; newSessionStatus: number; browserWithoutCookieStatus: number;
  /** Every protected request the tab created after the dashboard's answer was released; `status` null = ended without any answer (cancelled in the browser). */
  reads: ReadFact[];
  /** The 401 answers the guard recognised as transitional. */
  recognised: { path: string; status: number }[];
  ui: { bUrlPath: string; bDashboard: number; bKpiCards: number; bMarker: boolean; aDashboard: number; aKpiCards: number; aMarker: boolean };
  businessWrites: number;
}
const sorted = (paths: readonly string[]): string => [...paths].sort().join("|");
/**
 * The behaviour that must hold however the browser orders its cancellations. It does NOT fix how many reads are answered: a read cancelled in the
 * browser has no answer, and nothing is inferred about what the server did with it. Throws `H2_TRANSITION_UNSAFE:<code>`.
 */
export function assertTransitionSafety(f: OutcomeFacts, allowed: readonly string[]): void {
  const fail = (code: string): never => { throw new Error(`H2_TRANSITION_UNSAFE:${code}`); };
  if (f.oldSessionStatus !== 401) fail("OLD_SESSION_NOT_REVOKED");
  if (f.newSessionStatus !== 200) fail("NEW_SESSION_REVOKED");
  if (f.browserWithoutCookieStatus !== 401) fail("BROWSER_NOT_ANONYMOUS");
  if (f.reads.some(read => read.method !== "GET" || !allowed.includes(read.path))) fail("READ_OUT_OF_SCOPE");
  if (new Set(f.reads.map(read => read.path)).size !== f.reads.length) fail("READ_REPEATED");
  const answered = f.reads.filter(read => read.status !== null);
  if (answered.some(read => read.status! < 400)) fail("UNAUTHENTICATED_SUCCESS");
  if (answered.some(read => read.status !== 401)) fail("UNEXPECTED_STATUS");
  if (answered.some(read => read.wireCookie !== false)) fail("CREDENTIAL_ON_WIRE");
  if (sorted(f.recognised.map(entry => entry.path)) !== sorted(answered.map(read => read.path)) || f.recognised.some(entry => entry.status !== 401)) fail("TOLERANCE_MISMATCH");
  if (f.ui.bUrlPath !== "/login" || f.ui.bDashboard !== 0 || f.ui.bMarker) fail("VIEW_NOT_WITHDRAWN");
  if (f.ui.aDashboard !== 0 || f.ui.aMarker) fail("IDENTITY_ADOPTED");
  if (f.ui.bKpiCards !== 0 || f.ui.aKpiCards !== 0) fail("DATA_IN_UI");
  if (f.businessWrites !== 0) fail("BUSINESS_WRITE");
}
