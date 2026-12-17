import type { BrowserContext, Page, Request, Response } from "@playwright/test";
import { SESSION_COOKIE } from "../helpers/session-http";
import { requireIsolatedQa } from "./environment.guard";

// One record per infraction, kept in memory only. SEC-HEADERS-1 T4: the record used to be {method, path, reason} and the error thrown at the end
// was a bare code, so a failure published by the runner could not tell WHICH infraction happened. A record now carries only safe, closed-vocabulary
// facts (reason code, normalised method, route template, status, outcome of the two isolation-header checks, tab index and order) and
// `describeViolations` renders them within the budget of the runner's reporter. `path` never holds a raw pathname: unknown routes are categories.
export type HeaderCheck = "ok" | "missing" | "wrong";
export type ResponseCause = "STATUS" | "RUN_ID_HEADER" | "NO_WRITE_HEADER";
export interface BlockedRequestRecord {
  method: string; path: string; reason: string;
  /** Only for QA_RESPONSE_REJECTED: the HTTP status and what the two isolation headers (x-qa-run-id, x-qa-no-write) showed. */
  status?: number; causes?: ResponseCause[]; runIdHeader?: HeaderCheck; noWriteHeader?: HeaderCheck;
  /** Index of the page (tab) of the context, -1 when it cannot be told; `at` is a monotonic millisecond stamp (only differences are published). */
  tab?: number; at?: number;
}
export const VIOLATION_CODE = "QA_NO_WRITE_OR_AUTH_VIOLATION";
export function assertNoWriteViolations(blocked: BlockedRequestRecord[]): void {
  if (blocked.length) throw new Error(describeViolations(blocked));
}
export const QA_ORIGIN = "http://erp-qa.localhost:4201";
export const READ_PATHS = new Set([
  "/api/v1/auth/me", "/api/v1/auth/session", "/api/v1/warehouses", "/api/v1/billing/series", "/api/v1/cash-registers/current",
  "/api/v1/pos/products/search", "/api/v1/pos/products/lookup", "/api/v1/sales", "/api/v1/sales/today", "/api/v1/quotes",
  "/api/v1/billing/documents", "/api/v1/inventory/stocks", "/api/v2/inventory/stocks", "/api/v1/health/e2e-identity",
  // COMM-RECOVERY-2: fiscal capability read issued by the shell on every verified session.
  "/api/v1/billing/issuance-status",
]);
export function allowedQaRequest(method: string, address: string): boolean {
  const url = new URL(address);
  if (url.origin !== QA_ORIGIN || url.username || url.password) return false;
  // SEC-SESSION-1C: login and the exact logout (no query, no trailing slash, same origin, no userinfo) are the only writes.
  // The raw address is checked as well: URL.search is "" for a bare "?", which must not pass as "no query".
  if (method === "POST") return (url.pathname === "/api/v1/auth/login" || url.pathname === "/api/v1/auth/logout") && !/[?#]/.test(address);
  if (method !== "GET") return false;
  return !url.pathname.startsWith("/api") || READ_PATHS.has(url.pathname);
}

// ---- Safe diagnostics ---------------------------------------------------------------------------------------------------------------------
// A pathname is NOT safe by itself (an unknown route can carry anything in any segment). Only these are ever published: a route that is
// literally one of the application's known routes, `<known resource>/*` (everything after the resource name is dropped) or a category.
const KNOWN_ROUTES: ReadonlySet<string> = new Set([...READ_PATHS, "/api/v1/auth/login", "/api/v1/auth/logout", "/api/v1/auth/credential/discard"]);
const KNOWN_RESOURCES: ReadonlySet<string> = new Set([...KNOWN_ROUTES].map(route => /^\/api\/v\d+\/[a-z][a-z-]*/.exec(route)![0]));
const CATEGORIES: ReadonlySet<string> = new Set(["<non-api>", "<external-origin>", "<unknown-api>", "<invalid-url>", "<none>"]);
const METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS", "TRACE", "CONNECT", "WEBSOCKET"]);
const REASONS: ReadonlySet<string> = new Set(["QA_REQUEST_DENIED", "QA_WEBSOCKET_DENIED", "QA_RESPONSE_REJECTED", "QA_TRANSITION_WINDOW_OPEN"]);
const CAUSES: ReadonlySet<string> = new Set(["STATUS", "RUN_ID_HEADER", "NO_WRITE_HEADER"]);
const CHECKS: ReadonlySet<string> = new Set(["ok", "missing", "wrong"]);

/** Safe route of a pathname: a known route, `/api/vN/<known resource>/*` or a category. Idempotent on its own output. */
export function safeRoute(pathname: string): string {
  if (KNOWN_ROUTES.has(pathname) || CATEGORIES.has(pathname)) return pathname;
  const resource = /^\/api\/v\d+\/[a-z][a-z-]*(?=\/|$)/.exec(pathname)?.[0];
  if (resource && KNOWN_RESOURCES.has(resource)) return resource + "/*";
  return pathname.startsWith("/api/") ? "<unknown-api>" : "<non-api>";
}
const methodOf = (method: string): string => METHODS.has(method.toUpperCase()) ? method.toUpperCase() : "OTHER";
const stampOf = (): number => Math.round(performance.now());
/** Index of the tab (page) a request or response belongs to; never throws (service-worker requests have no frame). */
function tabOf(context: BrowserContext, source: { frame(): { page(): Page } }): number {
  try { return context.pages().indexOf(source.frame().page()); } catch { return -1; }
}

/** Records a request the guard denied. The decision (allowedQaRequest) is taken by the caller and is unchanged. */
export function deniedRequestRecord(method: string, address: string, tab = -1): BlockedRequestRecord {
  let path = "<invalid-url>";
  try { const url = new URL(address); path = url.origin === QA_ORIGIN ? safeRoute(url.pathname) : "<external-origin>"; } catch { /* category stays */ }
  return { method: methodOf(method), path, reason: "QA_REQUEST_DENIED", tab, at: stampOf() };
}
export function deniedWebSocketRecord(): BlockedRequestRecord {
  return { method: "WEBSOCKET", path: "<none>", reason: "QA_WEBSOCKET_DENIED", tab: -1, at: stampOf() };
}

export interface ResponseFacts { method: string; pathname: string; status: number; runIdHeader: string | undefined; noWriteHeader: string | undefined; tab: number; }
export interface ResponsePolicy {
  runId: string;
  /** Statuses that are an infraction unless tolerated; the same lists the fixtures always used. */
  rejected: readonly number[];
  tolerated: readonly number[];
}
const check = (value: string | undefined, expected: string): HeaderCheck => value === undefined ? "missing" : value === expected ? "ok" : "wrong";
/**
 * The former rule, with its reasons kept: a response is an infraction when a header is not what the isolated run guarantees OR its status is
 * rejected and not tolerated. Returns null when the response is acceptable. Several causes can hold at once and all are kept.
 */
export function assessResponse(facts: ResponseFacts, policy: ResponsePolicy): BlockedRequestRecord | null {
  const runIdHeader = check(facts.runIdHeader, policy.runId), noWriteHeader = check(facts.noWriteHeader, "enforced");
  const causes: ResponseCause[] = [];
  if (policy.rejected.includes(facts.status) && !policy.tolerated.includes(facts.status)) causes.push("STATUS");
  if (runIdHeader !== "ok") causes.push("RUN_ID_HEADER");
  if (noWriteHeader !== "ok") causes.push("NO_WRITE_HEADER");
  if (causes.length === 0) return null;
  return { method: methodOf(facts.method), path: safeRoute(facts.pathname), reason: "QA_RESPONSE_REJECTED", status: facts.status, causes, runIdHeader, noWriteHeader, tab: facts.tab, at: stampOf() };
}
/** The facts of a Playwright response, read at the moment its event fires (nothing is awaited). */
export function responseFacts(context: BrowserContext, response: Response, pathname: string): ResponseFacts {
  const headers = response.headers();
  return { method: response.request().method(), pathname, status: response.status(), runIdHeader: headers["x-qa-run-id"], noWriteHeader: headers["x-qa-no-write"], tab: tabOf(context, response.request()) };
}

// ---- SEC-HEADERS-1 T4: contextual recognition of the transitional 401 (H-2 regression) ------------------------------------------------------
// The guard stays fail-closed: nothing here touches the tolerated statuses, the allowlist or `relaxed`. A scenario OPENS a window; the window can
// recognise a 401 only for requests that were created while it was open, by ONE tab, GET, to one of the scenario's own read routes, once per route,
// that left the browser WITHOUT the session cookie, and whose answer carries both isolation headers. A response that is not that 401 is judged by the
// ordinary rule, and an unauthenticated request answered with anything other than 401 (a 2xx or a 404 would be access without credential) is
// an infraction too. The window is closed by the scenario, and the teardown of the fixture records one if it was left open.
export const TRANSITION_SCENARIOS = {
  /**
   * The late answer of an old logout (`Max-Age=0`) deleted the shared cookie of a NEWER session while that session's dashboard verification (`auth/me`)
   * was answered by the server but not yet delivered: the dashboard then asks for its initial reads without credential and the server, correctly, says 401.
   */
  H2_LATE_LOGOUT_DASHBOARD_READS: ["/api/v1/sales", "/api/v1/sales/today", "/api/v1/cash-registers/current", "/api/v1/quotes", "/api/v1/billing/documents", "/api/v1/inventory/stocks"],
} as const;
export type TransitionScenario = keyof typeof TRANSITION_SCENARIOS;
export interface TransitionalRecord { tab: number; method: string; path: string; status: number; at: number; }
/** true: the request carried the session cookie on the wire; false: it did not; null: that could not be told (never treated as "without credential"). */
export type ProbeVerdict = boolean | null;
/** What the browser really sent (raw headers, read once the answer exists). `name` is a parameter only so the probe itself can be proven against a throw-away cookie. */
export async function requestCarriesSessionCookie(request: Request, name: string = SESSION_COOKIE): Promise<ProbeVerdict> {
  try {
    const header = await request.headerValue("cookie");
    return header !== null && header.split(";").some(part => part.trim().startsWith(name + "="));
  } catch { return null; }
}
const sameTab = (request: Request, page: Page): boolean => { try { return request.frame().page() === page; } catch { return false; } };

const LOGOUT_ROUTE = "/api/v1/auth/logout";
/** The one authorised logout: this origin, this path, no query, no fragment, no userinfo (the same exactness `allowedQaRequest` demands). */
const isLogoutAddress = (address: string): boolean => {
  try { const url = new URL(address); return url.origin === QA_ORIGIN && url.pathname === LOGOUT_ROUTE && !url.username && !url.password && !/[?#]/.test(address); } catch { return false; }
};
/** Bounded wait for the answer of a logout (failure only: the condition itself is an event, never a timer). Same bound the page-traffic tracker uses. */
export const SYNC_DEADLINE_MS = 15000;
/**
 * The safe facts of what the guard recorded about ONE logout request (never a header value, an address or a body).
 * `exact`: method, origin and route were the authorised logout. `statusOk`: the status the contract expects (204 unless the scenario says otherwise).
 * `headers`: both isolation headers ("ok"), one missing, or one wrong. `ambiguous`: the tab created more than one logout request while this one was awaited.
 */
export interface LogoutSummary { state: "armed" | "answered" | "cancelled"; ambiguous: boolean; status: number | null; exact: boolean; statusOk: boolean; headers: HeaderCheck | null; }
/**
 * Evidence about the logout of ONE tab, armed BEFORE the operation that produces it (so no event can be missed) and bound by identity to the first
 * logout request that tab creates afterwards: an earlier logout, another tab's logout or a later one can never satisfy it. Only the guard records into it.
 */
export interface LogoutExpectation {
  readonly state: LogoutSummary["state"];
  /** Resolves, event-driven, with the facts of the bound logout once ITS answer reached the browser and the guard recorded it; rejects `QA_TRANSITION_SYNC_TIMEOUT` past the deadline. */
  observed(deadlineMs?: number): Promise<LogoutSummary>;
  /** Gives the expectation up: it resolves as "cancelled" and can no longer open a window. */
  cancel(): void;
}
interface LogoutWatch {
  page: Page; expectedStatus: number; request: Request | null; extra: number; state: LogoutSummary["state"]; used: boolean;
  summary: LogoutSummary | null; settled: Promise<LogoutSummary>; done: (summary: LogoutSummary) => void;
}

interface TransitionWindow { page: Page; routes: ReadonlySet<string>; requests: WeakSet<Request>; seen: Set<string>; }
export class TransitionGuard {
  /** The 401 answers recognised as transitional, kept as evidence of the scenario (never as infractions). */
  readonly recognised: TransitionalRecord[] = [];
  private window: TransitionWindow | null = null;
  private readonly armed = new Set<LogoutWatch>();
  private readonly watches = new WeakMap<LogoutExpectation, LogoutWatch>();
  private readonly judging = new Set<Promise<void>>();
  private readonly onRequest = (request: Request): void => {
    // The logout expectations bind the first authorised logout request of their own tab created after they were armed; a second one makes the evidence ambiguous.
    if (request.method() === "POST" && isLogoutAddress(request.url())) {
      for (const watch of this.armed) {
        if (!sameTab(request, watch.page)) continue;
        if (watch.request === null) watch.request = request; else watch.extra++;
      }
    }
    const w = this.window;
    if (!w || request.method() !== "GET" || !sameTab(request, w.page)) return;
    try { if (w.routes.has(new URL(request.url()).pathname)) w.requests.add(request); } catch { /* not an address: never claimed */ }
  };
  private readonly onResponse = (response: Response): void => {
    const request = response.request();
    for (const watch of [...this.armed]) if (watch.request === request) this.record(watch, response);
  };

  constructor(private readonly context: BrowserContext, private readonly probe: (request: Request) => Promise<ProbeVerdict> = request => requestCarriesSessionCookie(request)) {
    context.on("request", this.onRequest);
    context.on("response", this.onResponse);
  }

  get isOpen(): boolean { return this.window !== null; }

  /** Arms the evidence of a logout of THIS tab. It must be called before the operation that creates the logout request. */
  expectLogout(page: Page, expectedStatus = 204): LogoutExpectation {
    if (page.context() !== this.context) throw new Error("QA_TRANSITION_SCENARIO_REJECTED");
    let done!: (summary: LogoutSummary) => void;
    const settled = new Promise<LogoutSummary>(resolve => { done = resolve; });
    const watch: LogoutWatch = { page, expectedStatus, request: null, extra: 0, state: "armed", used: false, summary: null, settled, done };
    this.armed.add(watch);
    const expectation: LogoutExpectation = {
      get state() { return watch.state; },
      observed: (deadlineMs = SYNC_DEADLINE_MS) => this.awaitWatch(watch, deadlineMs),
      cancel: () => this.cancelWatch(watch),
    };
    this.watches.set(expectation, watch);
    return expectation;
  }
  private record(watch: LogoutWatch, response: Response): void {
    let headers: HeaderCheck = "wrong";   // evidence that cannot be established is not evidence
    try {
      const rejected = assessResponse(responseFacts(this.context, response, new URL(response.url()).pathname), { runId: requireIsolatedQa(), rejected: [], tolerated: [] });
      headers = rejected === null ? "ok" : rejected.runIdHeader === "wrong" || rejected.noWriteHeader === "wrong" ? "wrong" : "missing";
    } catch { /* stays "wrong" */ }
    const status = response.status();
    const exact = response.request().method() === "POST" && isLogoutAddress(response.url());
    const summary: LogoutSummary = { state: "answered", ambiguous: watch.extra > 0, status, exact, statusOk: status === watch.expectedStatus, headers };
    watch.state = "answered"; watch.summary = summary; this.armed.delete(watch); watch.done(summary);
  }
  private cancelWatch(watch: LogoutWatch): void {
    if (watch.state !== "armed") return;
    const summary: LogoutSummary = { state: "cancelled", ambiguous: watch.extra > 0, status: null, exact: false, statusOk: false, headers: null };
    watch.state = "cancelled"; watch.summary = summary; this.armed.delete(watch); watch.done(summary);
  }
  private async awaitWatch(watch: LogoutWatch, deadlineMs: number): Promise<LogoutSummary> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`QA_TRANSITION_SYNC_TIMEOUT bound=${watch.request !== null} ambiguous=${watch.extra > 0}`)), deadlineMs); });
    try { return await Promise.race([watch.settled, deadline]); } finally { clearTimeout(timer); }
  }

  /**
   * Only after the answer of THE logout the scenario armed was delivered to the browser and recorded by this guard (exact route, expected status, valid
   * isolation headers, no ambiguity) AND the session cookie is really gone: the cause of the transition is a precondition, not a claim. Which of the two
   * happens first does not matter: the wait is on the recorded answer (an event), the cookie is read once that answer exists.
   */
  async open(scenario: TransitionScenario, page: Page, logout: LogoutExpectation, deadlineMs: number = SYNC_DEADLINE_MS): Promise<void> {
    if (this.window) throw new Error("QA_TRANSITION_ALREADY_OPEN");
    const routes = TRANSITION_SCENARIOS[scenario] as readonly string[] | undefined;
    const watch = this.watches.get(logout);
    if (!routes || page.context() !== this.context || !watch) throw new Error("QA_TRANSITION_SCENARIO_REJECTED");
    if (watch.used) throw new Error("QA_TRANSITION_LOGOUT_USED");
    const summary = await this.awaitWatch(watch, deadlineMs);
    if (summary.state !== "answered") throw new Error("QA_TRANSITION_LOGOUT_NOT_OBSERVED");
    if (summary.ambiguous || !summary.exact || !summary.statusOk || summary.headers !== "ok") {
      throw new Error(`QA_TRANSITION_LOGOUT_INVALID status=${num(summary.status ?? undefined)} exact=${summary.exact} headers=${summary.headers} ambiguous=${summary.ambiguous}`);
    }
    if ((await this.context.cookies(QA_ORIGIN)).some(cookie => cookie.name === SESSION_COOKIE)) throw new Error("QA_TRANSITION_COOKIE_PRESENT");
    if (this.window) throw new Error("QA_TRANSITION_ALREADY_OPEN");   // nothing awaited between this check and the assignment
    watch.used = true;
    this.window = { page, routes: new Set(routes), requests: new WeakSet(), seen: new Set() };
  }
  close(): void { this.window = null; }

  /** Synchronous: is this answer about a request of the open window? The first answer for each route is the only one that can be recognised. */
  claim(response: Response, pathname: string): { firstForRoute: boolean } | null {
    const w = this.window;
    if (!w || response.request().method() !== "GET" || !w.routes.has(pathname) || !w.requests.has(response.request())) return null;
    const firstForRoute = !w.seen.has(pathname); w.seen.add(pathname);
    return { firstForRoute };
  }
  /** Judges a claimed answer. Fail-closed: anything unexpected becomes an ordinary infraction. */
  judge(claim: { firstForRoute: boolean }, response: Response, facts: ResponseFacts, policy: ResponsePolicy, sink: BlockedRequestRecord[]): void {
    const task = (async () => {
      try {
        const cookieless = (await this.probe(response.request())) === false;
        const recognise = cookieless && facts.status === 401 && claim.firstForRoute;
        const rejected = assessResponse(facts, {
          runId: policy.runId,
          rejected: cookieless && facts.status !== 401 ? [...policy.rejected, facts.status] : policy.rejected,   // no credential, no success
          tolerated: recognise ? [...policy.tolerated, 401] : policy.tolerated,
        });
        if (rejected) sink.push(rejected);
        else if (recognise) this.recognised.push({ tab: facts.tab, method: "GET", path: safeRoute(facts.pathname), status: 401, at: stampOf() });
      } catch {
        const rejected = assessResponse(facts, { runId: policy.runId, rejected: [...policy.rejected, facts.status], tolerated: [] });
        if (rejected) sink.push(rejected);
      }
    })();
    const drop = (): void => { this.judging.delete(task); };
    this.judging.add(task); void task.then(drop, drop);   // a judgment that itself fails stays rejected for whoever awaits it; this derived promise never goes unhandled
  }
  /**
   * Resolves when every judgment started so far (and any started while waiting) has been made: the recognised answers and the infractions are complete.
   * `PageTraffic.settled()` does not say it: the guard's probe and the tab's probe are independent. The wait is the judgments themselves (the same set `finish` awaits);
   * the deadline only turns a judgment that never ends into a bounded, diagnosable failure and is never a way to wait.
   */
  async judged(deadlineMs = SYNC_DEADLINE_MS): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`QA_TRANSITION_JUDGMENT_TIMEOUT pending=${this.judging.size}`)), deadlineMs); });
    const all = (async () => { while (this.judging.size > 0) await Promise.all([...this.judging]); })();
    try { await Promise.race([all, deadline]); } finally { clearTimeout(timer); void all.catch(() => undefined); }
  }
  /** Teardown: every judgment is awaited and a window left open is an infraction of its own. */
  async finish(sink: BlockedRequestRecord[]): Promise<void> {
    await Promise.all([...this.judging]);
    for (const watch of [...this.armed]) this.cancelWatch(watch);   // an expectation nobody used is cleaned up, not an infraction
    if (this.window) { sink.push({ method: "OTHER", path: "<none>", reason: "QA_TRANSITION_WINDOW_OPEN", tab: -1, at: stampOf() }); this.window = null; }
  }
  /** Detaches the guard's listeners from the context (the fixture does it after `finish`): nothing of this guard stays attached or pending. */
  dispose(): void {
    for (const watch of [...this.armed]) this.cancelWatch(watch);
    this.context.off("request", this.onRequest);
    this.context.off("response", this.onResponse);
  }
}

/** The reporter of the Auth runner shows `Error: ` + the first line within 500 characters: this line has to fit in it, total and main reason first. */
export const DIAGNOSTIC_LIMIT = 430;
const num = (value: unknown): string => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < 1000 ? String(value) : "_";
function formatRecord(record: BlockedRequestRecord, order: number, origin: number): string {
  const reason = REASONS.has(record.reason) ? record.reason.slice(3) : "UNKNOWN";
  const parts = [`#${order}`, `+${Math.max(0, Math.min(99999, (record.at ?? origin) - origin))}ms`, `tab=${record.tab !== undefined && record.tab >= 0 && record.tab < 100 ? record.tab : "_"}`,
    methodOf(record.method), safeRoute(record.path), reason];
  if (record.reason === "QA_RESPONSE_REJECTED") {
    const causes = (record.causes ?? []).filter(cause => CAUSES.has(cause)).join("+") || "_";
    parts.push(`status=${num(record.status)}`, `causes=${causes}`, `run=${CHECKS.has(record.runIdHeader ?? "") ? record.runIdHeader : "_"}`, `nowrite=${CHECKS.has(record.noWriteHeader ?? "") ? record.noWriteHeader : "_"}`);
  }
  return parts.join(" ");
}
/** One bounded, single-line, closed-vocabulary description of every infraction: it never prints a URL, a query, a header value or a body. */
export function describeViolations(blocked: readonly BlockedRequestRecord[]): string {
  const total = blocked.length, origin = blocked[0]?.at ?? 0;
  const first = blocked[0];
  const main = first ? (REASONS.has(first.reason) ? first.reason.slice(3) : "UNKNOWN") + (first.reason === "QA_RESPONSE_REJECTED" ? "/" + ((first.causes ?? []).filter(cause => CAUSES.has(cause)).join("+") || "_") : "") : "NONE";
  const head = `${VIOLATION_CODE} total=${total} main=${main}`;
  let text = head, shown = 0;
  for (const record of blocked) {
    const next = text + " ; " + formatRecord(record, shown + 1, origin);
    const rest = total - shown - 1;
    if ((rest > 0 ? next + ` ; +${rest} more` : next).length > DIAGNOSTIC_LIMIT) break;
    text = next; shown++;
  }
  if (total > shown) text += ` ; +${total - shown} more`;
  return text.replace(/[^\x20-\x7e]/g, "_").slice(0, DIAGNOSTIC_LIMIT);
}

export async function installNoWriteNetworkGuard(context: BrowserContext, blocked: BlockedRequestRecord[]): Promise<void> {
  requireIsolatedQa();
  await context.route("**/*", async route => {
    const request = route.request();
    if (allowedQaRequest(request.method(), request.url())) { await route.continue(); return; }
    blocked.push(deniedRequestRecord(request.method(), request.url(), tabOf(context, request)));
    await route.abort("blockedbyclient");
  });
  await context.routeWebSocket(/.*/, socket => {
    blocked.push(deniedWebSocketRecord()); socket.close();
  });
}
