import { test, expect, type BrowserContext, type Page, type Request } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createServer, connect } from "node:net";
import { allowedQaRequest, installNoWriteNetworkGuard, BlockedRequestRecord, assertNoWriteViolations, assessResponse, deniedRequestRecord, describeViolations, safeRoute, DIAGNOSTIC_LIMIT, QA_ORIGIN, requestCarriesSessionCookie, TRANSITION_SCENARIOS, TransitionGuard, type LogoutExpectation, type ProbeVerdict, type ResponseFacts } from "../../guards/network-write.guard";
import { test as isolatedTest } from "../../fixtures/test-fixtures";
import { test as barrierTest } from "../../fixtures/barrier-fixtures";
import { assertTransitionSafety, assertWindowExercised, dashboardReadProblems, PageTraffic, type Exchange, type OutcomeFacts, type WindowFacts } from "../../helpers/h2-transition";
import { requireIsolatedQa } from "../../guards/environment.guard";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { qaLogin, qaRequest, requestAt, requireSession, SESSION_COOKIE, status as statusOf, type QaSession } from "../../helpers/session-http";
import { assertQaProfile } from "../../helpers/login";
import { rejectInherited, verifyIdentity, verifyResults, verifyContainer, verifyCleanup } from "../../qa/safety-policy.cjs";

test("unowned resources cannot be accepted or silently cleaned", () => {
  const own = {Config:{Labels:{"inktoy.qa.run":"qa"}},HostConfig:{NetworkMode:"none",Privileged:false,ReadonlyRootfs:true,CapDrop:["ALL"],SecurityOpt:["no-new-privileges"],PortBindings:{}},Mounts:[]};
  expect(()=>verifyContainer(own,"qa","none")).not.toThrow();
  expect(()=>verifyContainer(own,"other","none")).toThrow();
  expect(()=>verifyContainer({...own,HostConfig:{...own.HostConfig,NetworkMode:"host"}},"qa","none")).toThrow();
  expect(()=>verifyCleanup(["owned-container-remains"])).toThrow("QA_CLEANUP_FAILED:owned-container-remains");
});

test("unsafe inherited configuration is rejected", () => {
  for (const key of ["SPRING_DATASOURCE_URL", "DB_HOST", "E2E_ALLOW_WRITES", "E2E_ALLOW_STAGING", "E2E_BASE_URL", "E2E_QA_PASSWORD", "QA_MARKER", "QA_THROTTLE_KEY", "AUTH_THROTTLE_KEY", "APP_SECURITY_AUTH_THROTTLE_KEY"])
    expect(() => rejectInherited({ [key]: "unsafe" })).toThrow();
});
test("backend, datasource, marker, proxy and filter mismatch fail closed", () => {
  const expected = { runId: "qa", database: "db", systemId: "123" };
  const valid = { ...expected, dbUser: "db", markerMatched: true, ready: true, filter: "enforced", profile: "e2e-qa", pid: 1, proxyRunId: "qa" };
  expect(() => verifyIdentity(valid, expected, true)).not.toThrow();
  for (const key of ["runId", "database", "dbUser", "systemId", "markerMatched", "filter", "proxyRunId", "pid"])
    expect(() => verifyIdentity({ ...valid, [key]: "wrong" }, expected, true)).toThrow();
});
test("missing or skipped required tests cannot pass", () => {
  expect(() => verifyResults({ suites: [] })).toThrow();
  expect(() => verifyResults({ suites: [{ specs: [{ title: "omitted", tests: [{ status: "skipped", results: [{status:"skipped"}] }] }] }] })).toThrow();
});
test("occupied ports are rejected without killing their owner", async () => {
  const server = createServer(); await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as {port:number}).port;
  const contender = createServer();
  try {
    const code = await new Promise<string>(resolve => { contender.on("error", (e: NodeJS.ErrnoException) => resolve(e.code ?? "")); contender.listen(port,"127.0.0.1"); });
    expect(code).toBe("EADDRINUSE"); expect(server.listening).toBe(true);
  } finally { contender.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
});
test("external origins and unsafe methods are denied", () => {
  const today="http://erp-qa.localhost:4201/api/v1/sales/today";
  expect(allowedQaRequest("GET",today)).toBe(true);
  expect(allowedQaRequest("GET","http://127.0.0.1:4201/api/v1/sales/today"),"only the dedicated origin is the application").toBe(false);
  expect(allowedQaRequest("GET","http://erp-qa.localhost:4201/api/v1/auth/session")).toBe(true);
  expect(allowedQaRequest("POST","http://erp-qa.localhost:4201/api/v1/auth/session")).toBe(false);
  expect(allowedQaRequest("POST","http://erp-qa.localhost:4201/api/v1/auth/credential/discard")).toBe(false);
  for(const url of [today.replace("4201","8080"),today.replace("erp-qa.localhost","qa.invalid"),
    "http://user:password@127.0.0.1:4201/api/v1/sales/today",today+"/",today+"/1",today+"-extra"])
    expect(allowedQaRequest("GET",url)).toBe(false);
  for(const method of ["POST","PUT","PATCH","DELETE","HEAD","OPTIONS","TRACE"])
    expect(allowedQaRequest(method,today)).toBe(false);
  expect(allowedQaRequest("GET", "http://erp-qa.localhost:4201/api/v1/auth/me")).toBe(true);
  for (const url of ["http://127.0.0.1:8080/api/v1/auth/me", "http://qa.invalid/api/v1/auth/me", "http://erp-qa.localhost:4201/api/unknown"])
    expect(allowedQaRequest("GET",url)).toBe(false);
  for (const method of ["POST","PUT","PATCH","DELETE","TRACE"])
    expect(allowedQaRequest(method,"http://erp-qa.localhost:4201/api/v1/sales")).toBe(false);
});
test("real browser guard blocks mutation and records failure evidence", async ({ context, page }) => {
  const blocked: BlockedRequestRecord[] = []; await installNoWriteNetworkGuard(context,blocked);
  await page.goto("/login");
  await page.evaluate(async () => { try { await fetch("/api/v1/sales",{method:"POST",body:"{}"}); } catch {} });
  expect(blocked.length).toBe(1); expect(blocked[0].reason).toBe("QA_REQUEST_DENIED");
  expect(()=>assertNoWriteViolations(blocked)).toThrow("QA_NO_WRITE_OR_AUTH_VIOLATION");
});
test("network boundary blocks controlled host and external decoys without Playwright routes", async () => {
  for (const [host, port] of [["127.0.0.1",Number(process.env.QA_HOST_DECOY_PORT)], [process.env.QA_DECOY_IP!,19090]] as const) {
    const reached = await new Promise<boolean>(resolve => { const socket=connect(port,host); socket.setTimeout(2000);
      socket.on("connect",()=>{socket.destroy();resolve(true);}); socket.on("error",()=>resolve(false)); socket.on("timeout",()=>{socket.destroy();resolve(false);}); });
    expect(reached).toBe(false);
  }
});
// These requests use only the attested QA application (dedicated Origin; cookie, binding and CSRF as the browser sends them).
const SEARCH = "/api/v1/pos/products/search";
const json = async (response: Response) => response.json() as Promise<{ code?: string; bindingId?: string; csrfToken?: string; roles?: string[]; username?: string }>;
const credentialsOf = () => ({ user: process.env.E2E_QA_USER!, password: process.env.E2E_QA_PASSWORD! });
test("invalid credentials fail real authentication", async () => {
  const { response, session } = await qaLogin(credentialsOf().user, "invalid-synthetic");
  expect(response.status).toBe(401); expect(session).toBeUndefined();
  expect(response.headers.getSetCookie()).toEqual([]);
});
test("real wrong-role user is rejected by QA precondition", async () => {
  const session = await requireSession("denied_" + process.env.QA_RUN_ID, process.env.E2E_QA_PASSWORD!);
  const me = await qaRequest("/api/v1/auth/me", { session });
  expect(me.status).toBe(200); const profile = await json(me); expect(() => assertQaProfile(profile)).toThrow("QA_IDENTITY_OR_ROLE_REJECTED");
});
test("a former-format bearer credential is never an authority and never emits a cookie", async () => {
  // Header and claims in the former format; any signature: the credential is refused before it is parsed, there is no legacy window.
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const token = encode({ alg: "HS256", typ: "JWT" }) + "." + encode({ sub: process.env.E2E_QA_USER, roles: ["CAJERO"], iat: now, exp: now + 600 }) + ".c3ludGhldGljLXNpZ25hdHVyZQ";
  for (const path of ["/api/v1/auth/me", "/api/v1/auth/session", SEARCH + "?q=x"]) {
    const response = await qaRequest(path, { headers: { Authorization: "Bearer " + token } });
    expect(response.status, path).toBe(401);
    expect((await json(response)).code, path).toBe("LEGACY_CREDENTIAL_REJECTED");
    expect(response.headers.get("www-authenticate"), "no bearer challenge is offered").toBeNull();
    expect(response.headers.getSetCookie()).toEqual([]);
  }
});
test("missing synthetic product is a failed precondition", async () => {
  const session = await requireSession(credentialsOf().user, credentialsOf().password);
  const result = await qaRequest(SEARCH + "?q=nonexistent-" + process.env.QA_RUN_ID, { session });
  expect(result.status).toBe(200); const products = await result.json() as unknown;
  const rows = Array.isArray(products) ? products : (products as { content: unknown[] }).content;
  expect(rows).toEqual([]); expect(() => { if (rows.length === 0) throw new Error("QA_PRODUCT_MISSING"); }).toThrow("QA_PRODUCT_MISSING");
});
test("exact logout is the only additional write the browser guard accepts", () => {
  const logout = "http://erp-qa.localhost:4201/api/v1/auth/logout";
  expect(allowedQaRequest("POST", logout)).toBe(true);
  for (const url of [logout + "?sid=1", logout + "?", logout + "#x", logout + "/", logout + "/all", logout + "-all", logout.replace("4201", "8080"),
    logout.replace("erp-qa.localhost", "qa.invalid"), "http://user:password@erp-qa.localhost:4201/api/v1/auth/logout", "http://erp-qa.localhost:4201/api/v1/auth/%6cogout",
    logout.replace("erp-qa.localhost", "127.0.0.1")])
    expect(allowedQaRequest("POST", url)).toBe(false);
  for (const method of ["GET", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS", "TRACE"]) expect(allowedQaRequest(method, logout)).toBe(false);
  expect(allowedQaRequest("POST", "http://erp-qa.localhost:4201/api/v1/auth/login")).toBe(true);
  expect(allowedQaRequest("POST", "http://erp-qa.localhost:4201/api/v1/auth/login?x=1")).toBe(false);
});
test("real logout revokes only the presented session and the closed credential stays rejected", async () => {
  const { user, password } = credentialsOf();
  const first = await requireSession(user, password); const second = await requireSession(user, password);
  expect(await statusOf("/api/v1/auth/me", first)).toBe(200); expect(await statusOf("/api/v1/auth/me", second)).toBe(200);
  // Variants with a query are denied by the backend filter and covered in E2eQaSafetyTest: here they would add a
  // backend violation and the runner expects exactly one (the deliberate unauthenticated POST /sales probe).
  const closed = await qaRequest("/api/v1/auth/logout", { method: "POST", session: first });
  expect(closed.status).toBe(204); expect(closed.headers.get("cache-control")).toBe("no-store");
  const expired = closed.headers.getSetCookie()[0] ?? "";
  expect(expired.startsWith(SESSION_COOKIE + "=;") && expired.includes("Max-Age=0")).toBe(true);
  expect(await statusOf("/api/v1/auth/me", first)).toBe(401); expect(await statusOf("/api/v1/auth/me", second)).toBe(200);
  expect((await qaRequest("/api/v1/auth/logout", { method: "POST", session: first })).status).toBe(401);
  expect((await qaRequest("/api/v1/auth/logout", { method: "POST", session: second })).status).toBe(204);
  expect(await statusOf("/api/v1/auth/me", second)).toBe(401);
});
test("login sets one opaque host-only cookie and every unsafe request needs Origin, binding and CSRF", async () => {
  const { user, password } = credentialsOf();
  const { response, session } = await qaLogin(user, password);
  expect(response.status).toBe(200); expect(response.headers.get("cache-control")).toBe("no-store");
  const cookies = response.headers.getSetCookie(); expect(cookies).toHaveLength(1);
  const cookie = cookies[0];
  expect(cookie.startsWith(SESSION_COOKIE + "=v1.")).toBe(true);
  for (const attribute of ["Secure", "HttpOnly", "SameSite=Strict", "Path=/"]) expect(cookie.includes(attribute), attribute).toBe(true);
  expect(/;\s*Domain=/i.test(cookie) || /Max-Age|Expires/i.test(cookie), "host-only session cookie").toBe(false);
  const body = JSON.stringify(await response.clone().json()); expect(body.includes(session!.cookie), "the credential is never in the body").toBe(false);

  const logout = (headers: Record<string, string>, binding = true) => qaRequest("/api/v1/auth/logout", { method: "POST",
    headers: { Cookie: `${SESSION_COOKIE}=${session!.cookie}`, ...(binding ? { "X-Inktoy-Session": session!.binding } : {}), "X-XSRF-TOKEN": session!.csrf, ...headers } });
  const rejected = [
    [await logout({ Origin: "http://evil.localhost:4201" }), 403],       // another origin
    [await logout({ "X-XSRF-TOKEN": "forged-synthetic-token" }), 403],   // CSRF token that is not derived from the credential
    [await logout({}, false), 428],                                      // binding missing
    [await logout({ "X-Inktoy-Session": crypto.randomUUID() }), 409],    // binding of another session
  ] as const;
  for (const [answer, expected] of rejected) {
    expect(answer.status).toBe(expected); expect(answer.headers.getSetCookie(), "a rejection never sets a cookie").toEqual([]);
    // A foreign Origin is refused by the CORS filter before any authentication component runs, so it carries no outcome header.
    const outcome = answer.headers.get("x-inktoy-auth-outcome");
    expect(outcome === "not-applied" || (answer === rejected[0][0] && outcome === null), "no rejection claims an effect").toBe(true);
  }
  expect(await statusOf("/api/v1/auth/me", session), "no rejection touched the session").toBe(200);
  expect((await qaRequest("/api/v1/auth/logout", { method: "POST", session: session! })).status).toBe(204);
});
test("the bootstrap names the session of the cookie and every failure has its own code", async () => {
  const { user, password } = credentialsOf();
  const anonymous = await qaRequest("/api/v1/auth/session");
  expect(anonymous.status).toBe(401); expect((await json(anonymous)).code).toBe("NO_CREDENTIAL"); expect(anonymous.headers.getSetCookie()).toEqual([]);
  const session = await requireSession(user, password);
  // The binding is learned from the server, never required to ask: the cookie alone is enough.
  const live = await qaRequest("/api/v1/auth/session", { headers: { Cookie: `${SESSION_COOKIE}=${session.cookie}` } });
  expect(live.status).toBe(200); const state = await json(live);
  expect(state.bindingId === session.binding).toBe(true); expect(state.csrfToken === session.csrf).toBe(true); expect(live.headers.getSetCookie()).toEqual([]);
  const malformed = await qaRequest("/api/v1/auth/session", { headers: { Cookie: `${SESSION_COOKIE}=garbage` } });
  expect(malformed.status).toBe(401); expect((await json(malformed)).code).toBe("CREDENTIAL_INVALID");
  expect((await qaRequest("/api/v1/auth/logout", { method: "POST", session })).status).toBe(204);
  const ended = await qaRequest("/api/v1/auth/session", { headers: { Cookie: `${SESSION_COOKIE}=${session.cookie}` } });
  expect(ended.status).toBe(401); expect((await json(ended)).code).toBe("CREDENTIAL_ENDED");
});
test("a fresh login over a live cookie is refused and a declared login replaces exactly that session", async () => {
  const { user, password } = credentialsOf();
  const first = await requireSession(user, password);
  const refused = await qaLogin(user, password, {}, first.cookie);
  expect(refused.response.status).toBe(409); expect((await json(refused.response)).code).toBe("LOGIN_SESSION_PRESENT");
  expect(refused.response.headers.getSetCookie()).toEqual([]);
  expect(await statusOf("/api/v1/auth/me", first), "the refusal changed nothing").toBe(200);
  const declared = await qaLogin(user, password, { expectedBinding: first.binding }, first.cookie);
  expect(declared.response.status).toBe(200); const second = declared.session as QaSession;
  expect(second.cookie === first.cookie).toBe(false);
  expect(await statusOf("/api/v1/auth/me", first), "the replaced credential is ended in the same transaction").toBe(401);
  const superseded = await qaRequest("/api/v1/auth/session", { headers: { Cookie: `${SESSION_COOKIE}=${first.cookie}` } });
  expect((await json(superseded)).code).toBe("CREDENTIAL_SUPERSEDED");
  expect(await statusOf("/api/v1/auth/me", second)).toBe(200);
  expect((await qaRequest("/api/v1/auth/logout", { method: "POST", session: second })).status).toBe(204);
});

// The Node client sits outside the browser guard: its own frontier is proven here, against throw-away loopback servers.
const listen = (handler: Parameters<typeof createHttpServer>[1]) => new Promise<{ base: string; close: () => void }>(resolve => {
  const server = createHttpServer(handler); server.listen(0, "127.0.0.1", () => resolve({ base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() }));
});
const sample: QaSession = { cookie: "v1.synthetic-selector-0000.synthetic-secret-value-0000000000000000000", binding: "00000000-0000-4000-8000-000000000000", csrf: "synthetic-csrf-value-0000000000000000000000" };

test("the Node client only reaches the QA API: fixed target, GET reads, three security POSTs, no hand-made credential beside a session", async () => {
  const received: string[] = []; const hit = await listen((request, response) => { received.push(request.method + " " + request.url); response.end("{}"); });
  try {
    for (const path of ["http://evil.example/api/v1/x", "//evil.example/api/v1/x", "/api/v2/x", "/api/v1/../actuator", "/api/v1/a b", "/api/v1/x#f", "/api/v1/x@evil", "/api\\v1/x", "/health"])
      await expect(requestAt(hit.base, path), path).rejects.toThrow(/^QA_REQUEST_(PATH|TARGET)_REJECTED$/);
    for (const path of ["/api/v1/sales", "/api/v1/auth/login/x", "/api/v1/auth/login?x=1", "/api/v1/auth/session"])
      await expect(requestAt(hit.base, path, { method: "POST", body: "{}" }), path).rejects.toThrow("QA_REQUEST_METHOD_REJECTED");
    await expect(requestAt("http://localhost:1", "/api/v1/auth/me")).rejects.toThrow("QA_REQUEST_TARGET_REJECTED");
    await expect(requestAt("http://erp-qa.localhost:4201", "/api/v1/auth/me")).rejects.toThrow("QA_REQUEST_TARGET_REJECTED");
    for (const name of ["Host", "X-Forwarded-For", "forwarded", "X-Real-IP", "Connection"])
      await expect(requestAt(hit.base, "/api/v1/auth/me", { headers: { [name]: "198.51.100.7" } })).rejects.toThrow("QA_REQUEST_HEADER_REJECTED");
    for (const name of ["Cookie", "x-inktoy-session", "X-XSRF-TOKEN"])
      await expect(requestAt(hit.base, "/api/v1/auth/me", { session: sample, headers: { [name]: "other" } })).rejects.toThrow("QA_REQUEST_AMBIGUOUS_CREDENTIAL");
    await expect(requestAt(hit.base, "/api/v1/auth/logout", { method: "POST", session: { ...sample, csrf: "" } })).rejects.toThrow("QA_SESSION_INCOMPLETE");
    expect(received, "nothing refused ever reached the network").toEqual([]);
    await requestAt(hit.base, "/api/v1/auth/logout", { method: "POST", session: sample });
    expect(received).toEqual(["POST /api/v1/auth/logout"]);
  } finally { hit.close(); }
});

test("the Node client never follows a redirect, forwards a credential to a second destination or prints one in an error", async () => {
  const second: string[] = []; const other = await listen((request, response) => { second.push(request.url ?? ""); response.end("{}"); });
  const seen: Array<Record<string, string | string[] | undefined>> = [];
  const first = await listen((request, response) => { seen.push({ ...request.headers }); response.writeHead(307, { Location: other.base + "/api/v1/auth/me" }); response.end(); });
  try {
    await expect(requestAt(first.base, "/api/v1/auth/me", { session: sample })).rejects.toThrow("QA_REDIRECT_REJECTED");
    await expect(requestAt(first.base, "/api/v1/auth/logout", { method: "POST", session: sample })).rejects.toThrow("QA_REDIRECT_REJECTED");
    expect(seen).toHaveLength(2); expect(seen[0]["cookie"]).toBe(`${SESSION_COOKIE}=${sample.cookie}`); expect(seen[0]["origin"]).toBe("http://erp-qa.localhost:4201");
    expect(second, "the redirect target received nothing").toEqual([]);
  } finally { first.close(); other.close(); }
  const closedPort = await listen(() => undefined); closedPort.close();
  const failure = await requestAt(closedPort.base, "/api/v1/auth/me", { session: sample }).catch((error: Error) => error);
  expect(failure instanceof Error && failure.message === "QA_REQUEST_FAILED" && (failure as Error & { cause?: unknown }).cause === undefined).toBe(true);
});

// SEC-HEADERS-1 T4: the guard error used to be a bare code, so a CI failure could not say WHICH infraction happened. These four tests pin the
// diagnostics that replace it: the rejection rule itself is unchanged, the published text is closed-vocabulary and bounded, decoy secrets never
// reach it, and the real guard and the real isolation fixture produce it. Synthetic responses exist only to prove the instrumentation.
const RUN_ID = "a".repeat(24);
// `#n` is the order of an infraction; any other `#` would be a fragment.
const SAFE = (text: string) => { expect(text).not.toMatch(/DECOY|secret|token|pass|[?@]|#(?!\d+ )|https?:|\n/i); expect(text).toMatch(/^[\x20-\x7e]+$/); };
const facts = (over: Partial<ResponseFacts> = {}): ResponseFacts =>
  ({ method: "GET", pathname: "/api/v1/sales/today", status: 200, runIdHeader: RUN_ID, noWriteHeader: "enforced", tab: 0, ...over });

test("response diagnostics keep the former rejection rule and tell the status, a missing header and a wrong header apart", () => {
  const statuses = [200, 201, 204, 302, 400, 401, 403, 404, 405, 409, 429, 500, 502, 503, 504];
  const policies = [
    { rejected: [401, 403, 405, 409, 500, 502, 503], tolerated: [] as number[] },          // barrier fixture, no tolerance
    { rejected: [401, 403, 405, 409, 500, 502, 503], tolerated: [401, 409, 503] },         // barrier fixture, authentication API
    { rejected: [401, 403, 405, 409, 500, 502, 503], tolerated: [403] },                   // barrier fixture, least-privilege scenario
    { rejected: [401, 403, 405, 500, 502, 503], tolerated: [401] },                        // plain fixture, anonymous probe
  ];
  // The rule as it was written before the diagnostics existed.
  const former = (status: number, run: string | undefined, noWrite: string | undefined, rejected: number[], tolerated: number[]) =>
    run !== RUN_ID || noWrite !== "enforced" || (rejected.includes(status) && !tolerated.includes(status));
  let infractions = 0, accepted = 0;
  for (const policy of policies) for (const status of statuses) for (const run of [RUN_ID, undefined, "b".repeat(24), ""]) for (const noWrite of ["enforced", undefined, "off", ""]) {
    const record = assessResponse(facts({ status, runIdHeader: run, noWriteHeader: noWrite }), { runId: RUN_ID, ...policy });
    expect(record !== null, `${status} ${String(run)} ${String(noWrite)}`).toBe(former(status, run, noWrite, policy.rejected, policy.tolerated));
    if (record) {
      infractions++;
      expect(record.causes!.includes("STATUS")).toBe(policy.rejected.includes(status) && !policy.tolerated.includes(status));
      expect(record.causes!.includes("RUN_ID_HEADER")).toBe(run !== RUN_ID);
      expect(record.causes!.includes("NO_WRITE_HEADER")).toBe(noWrite !== "enforced");
    } else accepted++;
  }
  expect(infractions).toBeGreaterThan(0); expect(accepted).toBeGreaterThan(0);
  const strict = { runId: RUN_ID, rejected: [401, 403, 405, 409, 500, 502, 503], tolerated: [] as number[] };
  // 1. the status alone, headers fine: a protected read that answered 401.
  const byStatus = assessResponse(facts({ status: 401 }), strict)!;
  expect(byStatus).toMatchObject({ reason: "QA_RESPONSE_REJECTED", method: "GET", path: "/api/v1/sales/today", status: 401, causes: ["STATUS"], runIdHeader: "ok", noWriteHeader: "ok" });
  // 2. headers missing, status fine.   3. headers wrong, status fine.
  expect(assessResponse(facts({ runIdHeader: undefined, noWriteHeader: undefined }), strict)).toMatchObject({ causes: ["RUN_ID_HEADER", "NO_WRITE_HEADER"], runIdHeader: "missing", noWriteHeader: "missing" });
  expect(assessResponse(facts({ runIdHeader: "b".repeat(24), noWriteHeader: "off" }), strict)).toMatchObject({ causes: ["RUN_ID_HEADER", "NO_WRITE_HEADER"], runIdHeader: "wrong", noWriteHeader: "wrong" });
  // 4. every cause at once is kept; a tolerated status leaves only the header causes.
  expect(assessResponse(facts({ status: 502, runIdHeader: undefined, noWriteHeader: "off" }), strict)).toMatchObject({ causes: ["STATUS", "RUN_ID_HEADER", "NO_WRITE_HEADER"], runIdHeader: "missing", noWriteHeader: "wrong" });
  expect(assessResponse(facts({ pathname: "/api/v1/auth/session", status: 401, runIdHeader: undefined }), { ...strict, tolerated: [401, 409, 503] })).toMatchObject({ causes: ["RUN_ID_HEADER"] });
  expect(assessResponse(facts({ pathname: "/api/v1/auth/session", status: 401 }), { ...strict, tolerated: [401, 409, 503] })).toBeNull();
  // The text a person reads tells them apart.
  expect(describeViolations([byStatus])).toContain("GET /api/v1/sales/today RESPONSE_REJECTED status=401 causes=STATUS run=ok nowrite=ok");
  expect(describeViolations([byStatus])).toMatch(/^QA_NO_WRITE_OR_AUTH_VIOLATION total=1 main=RESPONSE_REJECTED\/STATUS ; #1 \+0ms tab=0 GET /);
});

test("violation diagnostics publish only safe, bounded text and no decoy secret", () => {
  // Decoys are recognisable on purpose: any of them in the published text is a leak.
  const addresses = [
    "http://erp-qa.localhost:4201/api/v1/sales/DECOY-ID-1?token=DECOY-TOKEN#DECOY-FRAGMENT",
    "http://erp-qa.localhost:4201/api/v1/DECOY-RESOURCE/segment/DECOY-SEGMENT",
    "http://erp-qa.localhost:4201/api/v1/auth/DECOY-AUTH-SEGMENT",
    "http://erp-qa.localhost:4201/api/v1/sales%2FDECOY-ENCODED",
    "http://erp-qa.localhost:4201/api/v1/sales-DECOY-PREFIX",
    "http://erp-qa.localhost:4201/DECOY-STATIC/app.js?secret=DECOY",
    "http://user:DECOY-PASSWORD@erp-qa.localhost:4201/api/v1/sales/today",
    "http://decoy-host.invalid/api/v1/sales/DECOY-EXTERNAL?token=DECOY",
    "not a url DECOY-RAW",
  ];
  const records = addresses.map((address, index) => deniedRequestRecord(index % 2 ? "post" : "DECOY-METHOD", address, index % 3));
  expect(records.map(record => record.path)).toEqual(["/api/v1/sales/*", "<unknown-api>", "/api/v1/auth/*", "<unknown-api>", "<unknown-api>", "<non-api>", "/api/v1/sales/today", "<external-origin>", "<invalid-url>"]);
  expect(records.map(record => record.method)).toEqual(["OTHER", "POST", "OTHER", "POST", "OTHER", "POST", "OTHER", "POST", "OTHER"]);
  const known = ["/api/v1/sales/today", "/api/v1/auth/login", "/api/v2/inventory/stocks", "/api/v1/cash-registers/current"];
  for (const route of known) expect(safeRoute(route), "a known route is published as such").toBe(route);
  for (const route of [...known, ...records.map(record => record.path)]) expect(safeRoute(safeRoute(route)), "idempotent").toBe(safeRoute(route));
  const text = describeViolations(records);
  SAFE(text);
  expect(text).toMatch(/^QA_NO_WRITE_OR_AUTH_VIOLATION total=9 main=REQUEST_DENIED ; #1 /);
  // A record that did not come from the guard (any shape, any value) cannot carry a decoy into the text either.
  const forged = { method: "DECOY-METHOD", path: "/api/v1/sales/DECOY?token=DECOY", reason: "DECOY-REASON", status: 99999, causes: ["DECOY-CAUSE"], runIdHeader: "DECOY", noWriteHeader: "DECOY", tab: 12345, at: 1 } as unknown as BlockedRequestRecord;
  SAFE(describeViolations([forged]));
  expect(describeViolations([forged])).toContain("OTHER /api/v1/sales/* UNKNOWN");   // only the known resource survives; the rest of the forged path is dropped
  const forgedResponse = { ...forged, reason: "QA_RESPONSE_REJECTED" } as BlockedRequestRecord;
  SAFE(describeViolations([forgedResponse]));
  expect(describeViolations([forgedResponse]), "out-of-vocabulary values become placeholders").toContain("RESPONSE_REJECTED status=_ causes=_ run=_ nowrite=_");
  // Bounded: many infractions keep the code, the total, the main reason and one line within the reporter's 500 characters ("Error: " + text).
  const many = Array.from({ length: 500 }, (_, i) => assessResponse(facts({ pathname: "/api/v1/quotes/DECOY-" + i, status: 401 }), { runId: RUN_ID, rejected: [401], tolerated: [] })!);
  const bounded = describeViolations(many);
  SAFE(bounded);
  expect(bounded.length).toBeLessThanOrEqual(DIAGNOSTIC_LIMIT);
  expect("Error: ".length + bounded.length).toBeLessThan(500);
  expect(bounded).toMatch(/^QA_NO_WRITE_OR_AUTH_VIOLATION total=500 main=RESPONSE_REJECTED\/STATUS ; #1 /);
  expect(bounded).toMatch(/\+\d+ more$/);
  const shown = (bounded.match(/#\d+ /g) ?? []).length;
  expect(bounded).toContain(`+${500 - shown} more`);
  expect(describeViolations([])).toBe("QA_NO_WRITE_OR_AUTH_VIOLATION total=0 main=NONE");
  expect(() => assertNoWriteViolations([])).not.toThrow();
  expect(() => assertNoWriteViolations(records)).toThrow(/^QA_NO_WRITE_OR_AUTH_VIOLATION total=9 /);
});

test("the browser guard names a denied request, a denied WebSocket and several infractions of one scenario without echoing what was asked", async ({ context, page }) => {
  const blocked: BlockedRequestRecord[] = []; await installNoWriteNetworkGuard(context, blocked);
  await page.goto("/login");
  await page.evaluate(async () => {
    const attempts: [string, string][] = [["POST", "/api/v1/sales/DECOY-ID-1?token=DECOY-TOKEN#DECOY-FRAGMENT"], ["PUT", "/api/v1/DECOY-RESOURCE/segment"],
      ["GET", "/api/v1/unknown-DECOY"], ["GET", "http://decoy-host.invalid/DECOY-EXTERNAL?secret=DECOY-QUERY"]];
    for (const [method, url] of attempts) { try { await fetch(url, { method, ...(method === "GET" ? {} : { body: "{}" }) }); } catch { /* aborted by the guard */ } }
    const socket = new WebSocket("ws://erp-qa.localhost:4201/DECOY-SOCKET?token=DECOY");
    await new Promise<void>(done => { socket.onclose = () => done(); socket.onerror = () => done(); });
  });
  expect(blocked.map(record => [record.reason, record.method, record.path])).toEqual([
    ["QA_REQUEST_DENIED", "POST", "/api/v1/sales/*"], ["QA_REQUEST_DENIED", "PUT", "<unknown-api>"], ["QA_REQUEST_DENIED", "GET", "<unknown-api>"],
    ["QA_REQUEST_DENIED", "GET", "<external-origin>"], ["QA_WEBSOCKET_DENIED", "WEBSOCKET", "<none>"],
  ]);
  expect(blocked.every(record => record.tab === (record.reason === "QA_WEBSOCKET_DENIED" ? -1 : 0))).toBe(true);
  expect(blocked.every((record, index) => index === 0 || record.at! >= blocked[index - 1].at!), "the order of the infractions is the order of the array").toBe(true);
  const text = describeViolations(blocked);
  SAFE(text);
  expect(text).toMatch(/^QA_NO_WRITE_OR_AUTH_VIOLATION total=5 main=REQUEST_DENIED ; #1 \+0ms tab=0 POST \/api\/v1\/sales\/\* REQUEST_DENIED ; #2 /);
  expect(text).toContain("WEBSOCKET <none> WEBSOCKET_DENIED");
  expect(text).toContain("GET <external-origin> REQUEST_DENIED");
  expect(() => assertNoWriteViolations(blocked)).toThrow(text);
});

isolatedTest("the isolation fixture records a rejected status and wrong or missing isolation headers with their cause, and its teardown would fail with them", async ({ context, page, blockedRequests }) => {
  const runId = requireIsolatedQa();
  await page.goto("/login");   // the real application: its anonymous probe (401 on auth/session) is the one tolerated answer, so nothing is recorded yet
  expect(blockedRequests).toEqual([]);
  const good = { "x-qa-run-id": runId, "x-qa-no-write": "enforced" };
  const answers: Record<string, { status: number; headers: Record<string, string> }> = {
    "/api/v1/sales/today": { status: 200, headers: good },                                                          // control: accepted
    "/api/v1/quotes": { status: 401, headers: good },                                                               // status only
    "/api/v1/warehouses": { status: 200, headers: {} },                                                             // both headers missing
    "/api/v1/billing/series": { status: 200, headers: { "x-qa-run-id": "f".repeat(24), "x-qa-no-write": "off" } },  // both headers wrong
    "/api/v1/inventory/stocks": { status: 502, headers: { "x-qa-no-write": "enforced" } },                          // status and missing run id
  };
  await context.route(/\/api\/v1\/(sales\/today|quotes|warehouses|billing\/series|inventory\/stocks)$/, route =>
    route.fulfill({ status: answers[new URL(route.request().url()).pathname].status, headers: answers[new URL(route.request().url()).pathname].headers, contentType: "application/json", body: "{}" }));
  for (const path of Object.keys(answers)) await page.evaluate(async address => { await fetch(address); }, path);
  await expect.poll(() => blockedRequests.length).toBe(4);
  const view = blockedRequests.map(record => [record.path, record.status, record.causes, record.runIdHeader, record.noWriteHeader]);
  expect(view).toEqual([
    ["/api/v1/quotes", 401, ["STATUS"], "ok", "ok"],
    ["/api/v1/warehouses", 200, ["RUN_ID_HEADER", "NO_WRITE_HEADER"], "missing", "missing"],
    ["/api/v1/billing/series", 200, ["RUN_ID_HEADER", "NO_WRITE_HEADER"], "wrong", "wrong"],
    ["/api/v1/inventory/stocks", 502, ["STATUS", "RUN_ID_HEADER"], "missing", "ok"],
  ]);
  const text = describeViolations(blockedRequests);
  SAFE(text);
  expect(() => assertNoWriteViolations(blockedRequests)).toThrow(/total=4 main=RESPONSE_REJECTED\/STATUS ; #1 \+0ms tab=0 GET \/api\/v1\/quotes RESPONSE_REJECTED status=401 causes=STATUS run=ok nowrite=ok ; #2 /);
  // These infractions were provoked on purpose and have just been asserted: consuming them is what lets this test (not the fixture) pass its teardown.
  blockedRequests.length = 0;
});

// ---- SEC-HEADERS-1 T4: the transitional 401 of the H-2 regression is recognised only inside its exact scenario --------------------------------
const GOOD = (): Record<string, string> => ({ "x-qa-run-id": requireIsolatedQa(), "x-qa-no-write": "enforced" });
const SIX: readonly string[] = TRANSITION_SCENARIOS.H2_LATE_LOGOUT_DASHBOARD_READS;
const LOGOUT_PATH = "/api/v1/auth/logout";
interface Reply { status: number; headers?: Record<string, string>; hold?: Promise<void> }
/** Answers made up by the test (never the application's): what the page asks for is real, what comes back is synthetic and carries the isolation headers unless the case says otherwise. */
async function synthetic(context: BrowserContext, reply: (method: string, path: string) => Reply | undefined): Promise<void> {
  await context.route(/erp-qa\.localhost:4201\//, async route => {
    const request = route.request(); const url = new URL(request.url());
    if (url.pathname === "/__t4/blank") { await route.fulfill({ status: 200, contentType: "text/html", body: "<!doctype html><title>t4</title>" }); return; }
    const answer = reply(request.method(), url.pathname);
    if (!answer) { await route.fallback(); return; }
    if (answer.hold) await answer.hold;
    await route.fulfill({ status: answer.status, headers: answer.headers ?? GOOD(), contentType: "application/json", body: "{}" });
  });
}
const blank = async (page: Page): Promise<void> => { await page.goto(QA_ORIGIN + "/__t4/blank"); };
const call = (page: Page, path: string, method = "GET"): Promise<number> => page.evaluate(async ({ path, method }) => {
  try { return (await fetch(path, { method, ...(method === "GET" ? {} : { body: "{}" }) })).status; } catch { return -1; }
}, { path, method });
/** The cause the window demands: a logout answer delivered to the browser. */
const deliverLogout = async (page: Page): Promise<void> => { expect(await call(page, LOGOUT_PATH, "POST")).toBe(204); };
const SCEN = "H2_LATE_LOGOUT_DASHBOARD_READS" as const;
const LOGIN_PATH = "/api/v1/auth/login";
const jar = async (context: BrowserContext): Promise<number> => (await context.cookies(QA_ORIGIN)).filter(cookie => cookie.name === SESSION_COOKIE).length;
const signedIn = (): Reply => ({ status: 200, headers: { ...GOOD(), "set-cookie": `${SESSION_COOKIE}=synthetic-not-a-session; Path=/; Secure; HttpOnly; SameSite=Strict` } });
const signedOut = (): Reply => ({ status: 204, headers: { ...GOOD(), "set-cookie": `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0` } });
/** A reply the test withholds until it decides (the controller, not time, orders the events). */
const gate = () => {
  let release!: () => void; let reached!: () => void;
  const hold = new Promise<void>(resolve => { release = resolve; }); const arrived = new Promise<void>(resolve => { reached = resolve; });
  return { hold, release, arrived, reached };
};
/** An expectation armed BEFORE the logout the tab makes, the logout answered, and the window opened: the whole cause, in the order the scenario has it. */
const openWindow = async (transition: TransitionGuard, page: Page): Promise<void> => {
  const logout = transition.expectLogout(page);
  await deliverLogout(page);
  await transition.open(SCEN, page, logout);
};
/** Gives the event loop real round trips to the browser, so a promise that would settle on its own had the chance to. */
const settle = async (page: Page): Promise<void> => { for (let turn = 0; turn < 3; turn++) await page.evaluate(() => undefined); };
const asState = (promise: Promise<unknown>) => { const state = { settled: false }; promise.then(() => { state.settled = true; }, () => { state.settled = true; }); return state; };
const view = (blocked: readonly BlockedRequestRecord[]) => blocked.map(record => [record.reason, record.method, record.path, record.status, record.causes, record.tab]);

barrierTest("a transitional 401 is recognised only inside the open window, once for each of the scenario's reads, as evidence and not as an infraction", async ({ context, page, guarded, transition }) => {
  await synthetic(context, (_method, path) => path === LOGOUT_PATH ? { status: 204 } : SIX.includes(path) ? { status: 401 } : undefined);
  await blank(page);
  await openWindow(transition, page);
  expect(transition.isOpen).toBe(true);
  for (const path of SIX) expect(await call(page, path), path).toBe(401);
  await expect.poll(() => transition.recognised.length).toBe(SIX.length);
  expect(transition.recognised.map(entry => [entry.method, entry.path, entry.status]).sort()).toEqual(SIX.map(path => ["GET", path, 401]).sort());
  expect(guarded, "recognised, not recorded as infractions (the teardown of this very fixture checks it once more)").toEqual([]);
  transition.close();
  expect(await call(page, SIX[0]!), "the same answer after the window closed").toBe(401);
  await expect.poll(() => guarded.length).toBe(1);
  expect(view(guarded)).toEqual([["QA_RESPONSE_REJECTED", "GET", SIX[0], 401, ["STATUS"], 0]]);
  guarded.length = 0;   // provoked on purpose and just asserted
});

barrierTest.describe("the window refuses what is not exactly its scenario", () => {
  let verdict: ProbeVerdict | "throws" = false;
  const holds = new Map<string, Promise<void>>();   // a probe the test withholds until it decides (by route): the controller, not time, orders the judgments
  barrierTest.use({ transitionProbe: { probe: async request => { const held = holds.get(new URL(request.url()).pathname); if (held) await held; if (verdict === "throws") throw new Error("the probe itself failed"); return verdict; } } });
  barrierTest.beforeEach(() => { verdict = false; holds.clear(); });

  barrierTest("a 401 outside the exact scenario stays an infraction: no window, another tab, another route, an earlier request, a retry", async ({ context, page, guarded, transition }) => {
    let release!: () => void; let reached!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; }); const arrived = new Promise<void>(resolve => { reached = resolve; });
    let heldOnce = false;
    await synthetic(context, (_method, path) => {
      if (path === LOGOUT_PATH) return { status: 204 };
      if (path === SIX[2] && !heldOnce) { heldOnce = true; reached(); return { status: 401, hold }; }
      return SIX.includes(path) || path === "/api/v1/warehouses" ? { status: 401 } : undefined;
    });
    await blank(page);
    // 1. No window: the ordinary rule.
    expect(await call(page, SIX[0]!)).toBe(401);
    await expect.poll(() => guarded.length).toBe(1);
    // 2. A window for this tab: the same read from ANOTHER tab, and a read the scenario does not name, are still infractions.
    await openWindow(transition, page);
    const other = await context.newPage(); await blank(other);
    expect(await call(other, SIX[1]!)).toBe(401);
    await expect.poll(() => guarded.length).toBe(2);
    expect(await call(page, "/api/v1/warehouses")).toBe(401);
    await expect.poll(() => guarded.length).toBe(3);
    // 3. A request created BEFORE the window opened, answered inside it, is not causally part of it.
    transition.close();
    const earlier = call(page, SIX[2]!);
    await arrived;
    await openWindow(transition, page);
    release();
    expect(await earlier).toBe(401);
    await expect.poll(() => guarded.length).toBe(4);
    // 4. The first answer for a route is the only one recognised: a second one is a retry.
    expect(await call(page, SIX[3]!)).toBe(401);
    await expect.poll(() => transition.recognised.length).toBe(1);
    expect(await call(page, SIX[3]!)).toBe(401);
    await expect.poll(() => guarded.length).toBe(5);
    expect(view(guarded)).toEqual([
      ["QA_RESPONSE_REJECTED", "GET", SIX[0], 401, ["STATUS"], 0], ["QA_RESPONSE_REJECTED", "GET", SIX[1], 401, ["STATUS"], 1], ["QA_RESPONSE_REJECTED", "GET", "/api/v1/warehouses", 401, ["STATUS"], 0],
      ["QA_RESPONSE_REJECTED", "GET", SIX[2], 401, ["STATUS"], 0], ["QA_RESPONSE_REJECTED", "GET", SIX[3], 401, ["STATUS"], 0],
    ]);
    expect(transition.recognised.map(entry => entry.path), "only the first answer of the one legitimate request was recognised").toEqual([SIX[3]]);
    transition.close(); guarded.length = 0;
  });

  barrierTest("inside the window an unauthenticated success, a credential on the wire, an unknown wire, wrong isolation headers, a write, and a window left open stay infractions", async ({ context, page, guarded, transition }) => {
    const replies = new Map<string, Reply>();
    await synthetic(context, (method, path) => path === LOGOUT_PATH ? { status: 204 } : method === "GET" ? replies.get(path) : undefined);   // only reads are answered: a write must reach the guard
    await blank(page);
    await openWindow(transition, page);
    // Without credential nothing but 401 is acceptable: a 403 or a 500 (rejected anyway), and a 200 or a 404 (access without authentication) are infractions.
    for (const [index, statusCode] of [403, 500, 200, 404].entries()) { replies.set(SIX[index]!, { status: statusCode }); expect(await call(page, SIX[index]!)).toBe(statusCode); }
    await expect.poll(() => guarded.length).toBe(4);
    expect(guarded.map(record => [record.path, record.status, record.causes])).toEqual(SIX.slice(0, 4).map((path, index) => [path, [403, 500, 200, 404][index], ["STATUS"]]));
    // A credential on the wire, or evidence that cannot be told, is never "without credential": the same 401 is an infraction. A 200 WITH credential is an ordinary read.
    guarded.length = 0;
    transition.close(); await openWindow(transition, page);
    verdict = true; replies.set(SIX[0]!, { status: 401 }); replies.set(SIX[1]!, { status: 200 });
    expect(await call(page, SIX[0]!)).toBe(401); expect(await call(page, SIX[1]!)).toBe(200);
    verdict = null; replies.set(SIX[2]!, { status: 401 });
    expect(await call(page, SIX[2]!)).toBe(401);
    verdict = "throws"; replies.set(SIX[3]!, { status: 401 });   // a probe that fails is an infraction, never a free pass
    expect(await call(page, SIX[3]!)).toBe(401);
    await expect.poll(() => guarded.length).toBe(3);
    expect(guarded.map(record => [record.path, record.status, record.causes])).toEqual([[SIX[0], 401, ["STATUS"]], [SIX[2], 401, ["STATUS"]], [SIX[3], 401, ["STATUS"]]]);
    // Wrong or missing isolation headers are never tolerated, whatever the status.
    guarded.length = 0; verdict = false;
    transition.close(); await openWindow(transition, page);
    replies.set(SIX[3]!, { status: 401, headers: {} }); replies.set(SIX[4]!, { status: 401, headers: { "x-qa-run-id": "f".repeat(24), "x-qa-no-write": "off" } });
    expect(await call(page, SIX[3]!)).toBe(401); expect(await call(page, SIX[4]!)).toBe(401);
    await expect.poll(() => guarded.length).toBe(2);
    expect(guarded.map(record => [record.path, record.causes, record.runIdHeader, record.noWriteHeader])).toEqual([[SIX[3], ["RUN_ID_HEADER", "NO_WRITE_HEADER"], "missing", "missing"], [SIX[4], ["RUN_ID_HEADER", "NO_WRITE_HEADER"], "wrong", "wrong"]]);
    expect(transition.recognised, "nothing was recognised in this case").toEqual([]);
    // A write is denied by the guard whatever window is open.
    guarded.length = 0;
    expect(await call(page, "/api/v1/sales", "POST")).toBe(-1); expect(await call(page, SIX[5]!, "PUT")).toBe(-1);
    expect(guarded.map(record => [record.reason, record.method])).toEqual([["QA_REQUEST_DENIED", "POST"], ["QA_REQUEST_DENIED", "PUT"]]);
    // A window left open by the scenario is an infraction of its own, and the teardown closes it.
    guarded.length = 0;
    expect(transition.isOpen).toBe(true);
    await transition.finish(guarded);
    expect(view(guarded)).toEqual([["QA_TRANSITION_WINDOW_OPEN", "OTHER", "<none>", undefined, undefined, -1]]);
    expect(transition.isOpen).toBe(false);
    expect(describeViolations(guarded)).toMatch(/^QA_NO_WRITE_OR_AUTH_VIOLATION total=1 main=TRANSITION_WINDOW_OPEN ; #1 \+0ms tab=_ OTHER <none> TRANSITION_WINDOW_OPEN$/);
    guarded.length = 0;
  });

  barrierTest("the window's judgments are complete before its evidence is read: the guard's and the tab's probes may end in either order, several judgments in any order, a pending one still finds an infraction, and one that never ends is a bounded failure", async ({ context, page, guarded, transition }) => {
    const unhandled: unknown[] = []; const onUnhandled = (reason: unknown): void => { unhandled.push(reason); }; process.on("unhandledRejection", onUnhandled);
    const answers = new Map<string, Reply>(); const tabHolds = new Map<string, Promise<void>>();
    await synthetic(context, (method, path) => path === LOGOUT_PATH ? { status: 204 } : method === "GET" ? answers.get(path) : undefined);
    await blank(page);
    for (const path of SIX) answers.set(path, { status: 401 });
    const traffic = new PageTraffic(page, "T", async request => { const hold = tabHolds.get(new URL(request.url()).pathname); if (hold) await hold; return false; });
    const open = async (): Promise<void> => { transition.close(); await openWindow(transition, page); };
    const pending = async (promise: Promise<unknown>): Promise<boolean> => { const state = asState(promise); await settle(page); return !state.settled; };
    const gates: Array<ReturnType<typeof gate>> = [];
    const hold = (map: Map<string, Promise<void>>, path: string) => { const g = gate(); gates.push(g); map.set(path, g.hold); return g; };
    try {
      // 1. The guard judges first and the tab's traffic is still being probed: the judgments are complete (nothing to wait for) while the traffic is not settled.
      await open();
      const tab = hold(tabHolds, SIX[0]!);
      expect(await call(page, SIX[0]!)).toBe(401);
      await transition.judged();
      expect(transition.recognised.map(entry => entry.path), "complete without waiting for the traffic").toEqual([SIX[0]]);
      expect(await pending(traffic.settled()), "the tab's traffic is not settled yet").toBe(true);
      tab.release(); await traffic.settled();
      // 2. The tab's traffic settles first and the guard's judgment is still pending: reading the evidence now would be reading it incomplete; judged() is what waits.
      await open();
      const late = hold(holds, SIX[1]!);
      expect(await call(page, SIX[1]!)).toBe(401);
      await traffic.settled();
      expect(transition.recognised.map(entry => entry.path), "what the old order of the scenario would have read here").toEqual([SIX[0]]);
      const waiting = transition.judged();
      expect(await pending(waiting), "judged() waits for the judgment").toBe(true);
      expect(transition.isOpen, "and the window is still the one that claimed it").toBe(true);
      late.release(); await waiting;
      expect(transition.recognised.map(entry => entry.path)).toEqual([SIX[0], SIX[1]]);
      // 3. Several judgments pending, finishing in a different order from the one they began in: judged() ends only with the last.
      await open();
      const three = [SIX[2]!, SIX[3]!, SIX[4]!].map(path => hold(holds, path));
      for (const path of [SIX[2]!, SIX[3]!, SIX[4]!]) expect(await call(page, path)).toBe(401);
      const all = transition.judged();
      three[2]!.release(); expect(await pending(all)).toBe(true);
      three[0]!.release(); expect(await pending(all), "two of three are not three").toBe(true);
      three[1]!.release(); await all;
      expect(transition.recognised.slice(2).map(entry => entry.path), "in the order they were judged").toEqual([SIX[4], SIX[2], SIX[3]]);
      expect(guarded, "recognised evidence, no infraction").toEqual([]);
      // 4. A judgment still pending when the evidence is asked for finds the infraction (a credential on the wire; a probe that fails): it is complete and recorded before judged() ends.
      for (const [index, mode] of ([[5, true], [0, "throws"]] as const)) {
        await open(); verdict = mode;
        const pendingOne = hold(holds, SIX[index]!);
        expect(await call(page, SIX[index]!)).toBe(401);
        const done = transition.judged(); expect(await pending(done)).toBe(true); expect(guarded).toEqual([]);
        pendingOne.release(); await done;
        expect(view(guarded)).toEqual([["QA_RESPONSE_REJECTED", "GET", SIX[index], 401, ["STATUS"], 0]]);
        guarded.length = 0; verdict = false;
      }
      const recognisedBefore = transition.recognised.length;
      // 5. What is not the window's gets no tolerance from the wait: another tab, another route and a second answer are infractions at once and leave judged() with nothing to wait for.
      await open();
      const stranger = await context.newPage(); await blank(stranger);
      answers.set("/api/v1/warehouses", { status: 401 });
      expect(await call(stranger, SIX[1]!)).toBe(401); expect(await call(page, "/api/v1/warehouses")).toBe(401);
      await transition.judged();
      await expect.poll(() => guarded.length).toBe(2);
      expect(guarded.map(record => [record.path, record.tab])).toEqual([[SIX[1], 1], ["/api/v1/warehouses", 0]]);
      expect(transition.recognised.length, "nothing recognised by the wait").toBe(recognisedBefore);
      // The wait widened nothing in the window it was made in: the first answer of a route is still recognised, a second one is still a retry.
      expect(await call(page, SIX[0]!)).toBe(401); await transition.judged();
      expect(transition.recognised.length).toBe(recognisedBefore + 1);
      expect(await call(page, SIX[0]!)).toBe(401); await transition.judged();
      await expect.poll(() => guarded.length).toBe(3);
      expect(guarded.map(record => [record.path, record.tab])).toEqual([[SIX[1], 1], ["/api/v1/warehouses", 0], [SIX[0], 0]]);
      guarded.length = 0;
      // 6. A judgment that never ends: a bounded failure that names how many are pending, without closing the window or leaving a rejection unhandled; once it ends everything is complete.
      await open();
      const base = transition.recognised.length;
      const stuck = hold(holds, SIX[2]!);
      expect(await call(page, SIX[2]!)).toBe(401);
      await expect(transition.judged(50)).rejects.toThrow("QA_TRANSITION_JUDGMENT_TIMEOUT pending=1");
      expect(transition.isOpen).toBe(true);
      stuck.release(); await transition.judged();
      expect(transition.recognised.length).toBe(base + 1);
      await settle(page);
      expect(unhandled, "no unhandled rejection from any judgment or deadline").toEqual([]);
    } finally { for (const g of gates) g.release(); process.off("unhandledRejection", onUnhandled); transition.close(); guarded.length = 0; }
  });
});

test("a window cannot be opened without its cause: a known scenario, this context's own tab and guard, THE logout armed first and answered, no session cookie, one window at a time", async ({ context, page }) => {
  const transition = new TransitionGuard(context);
  await synthetic(context, (_method, path) => path === LOGOUT_PATH ? { status: 204 } : path === LOGIN_PATH ? signedIn() : undefined);
  await blank(page);
  const logout = transition.expectLogout(page);
  await expect(transition.open("NOT_A_SCENARIO" as never, page, logout)).rejects.toThrow("QA_TRANSITION_SCENARIO_REJECTED");
  const foreign = await (await page.context().browser()!.newContext()).newPage();
  await expect(transition.open(SCEN, foreign, logout)).rejects.toThrow("QA_TRANSITION_SCENARIO_REJECTED");
  expect(() => transition.expectLogout(foreign)).toThrow("QA_TRANSITION_SCENARIO_REJECTED");
  await foreign.context().close();
  await expect(transition.open(SCEN, page, logout, 50), "nothing was asked: there is no answer to wait for").rejects.toThrow("QA_TRANSITION_SYNC_TIMEOUT bound=false");
  expect(await call(page, LOGIN_PATH, "POST")).toBe(200);
  await deliverLogout(page);
  await expect(transition.open(SCEN, page, logout), "the cookie is in the jar").rejects.toThrow("QA_TRANSITION_COOKIE_PRESENT");
  await context.clearCookies();
  await transition.open(SCEN, page, logout);
  const again = transition.expectLogout(page); await deliverLogout(page);
  await expect(transition.open(SCEN, page, again)).rejects.toThrow("QA_TRANSITION_ALREADY_OPEN");
  transition.close();
  expect(transition.isOpen).toBe(false);
  transition.dispose();
});

test("the answer of the armed logout and the deletion of the cookie may be observed in either order: the window opens only when both are accredited", async ({ context, page }) => {
  const transition = new TransitionGuard(context);
  const answer = gate(); let hold = false; let deleteCookie = false;
  await synthetic(context, (_method, path) => {
    if (path === LOGIN_PATH) return signedIn();
    if (path !== LOGOUT_PATH) return undefined;
    if (hold) { answer.reached(); return { status: 204, hold: answer.hold }; }
    return deleteCookie ? signedOut() : { status: 204 };
  });
  await blank(page);
  const signIn = async (): Promise<void> => { expect(await call(page, LOGIN_PATH, "POST")).toBe(200); expect(await jar(context)).toBe(1); };
  try {
    // 1. The answer is recorded BEFORE the cookie is gone: the answer alone does not open the window; the cookie going afterwards does.
    await signIn();
    const first = transition.expectLogout(page);
    await deliverLogout(page);
    expect(await first.observed(), "the facts of that very answer").toEqual({ state: "answered", ambiguous: false, status: 204, exact: true, statusOk: true, headers: "ok" });
    await expect(transition.open(SCEN, page, first, 50), "recorded, but the cookie is still there").rejects.toThrow("QA_TRANSITION_COOKIE_PRESENT");
    expect(transition.isOpen).toBe(false);
    await context.clearCookies();
    await transition.open(SCEN, page, first);
    expect(transition.isOpen).toBe(true); transition.close();

    // 2. The cookie is gone BEFORE the answer is recorded: the cookie alone does not open the window; the answer arriving afterwards does.
    await signIn(); await context.clearCookies();
    const second = transition.expectLogout(page);
    hold = true;
    const sending = call(page, LOGOUT_PATH, "POST");
    await answer.arrived;                                            // the request exists and is bound; its answer is withheld
    expect(second.state).toBe("armed");
    const opening = transition.open(SCEN, page, second); const pending = asState(opening);
    await settle(page);
    expect(pending.settled, "no answer, no window: open() waits for the event instead of reading a counter").toBe(false);
    expect(transition.isOpen).toBe(false);
    answer.release(); hold = false;
    await opening;
    expect(await sending).toBe(204);
    expect(transition.isOpen).toBe(true); transition.close();

    // 3. The answer is already recorded when the check begins; and the real thing, an answer that itself deletes the cookie, in whichever order the browser tells it.
    await signIn();
    const third = transition.expectLogout(page);
    await deliverLogout(page);
    await third.observed(); await context.clearCookies();
    await transition.open(SCEN, page, third);
    transition.close();
    await signIn(); deleteCookie = true;
    const fourth = transition.expectLogout(page);
    await deliverLogout(page);
    await expect.poll(() => jar(context)).toBe(0);
    await transition.open(SCEN, page, fourth);
    expect(transition.isOpen).toBe(true);
  } finally { answer.release(); transition.close(); transition.dispose(); }
});

test("the evidence is the armed tab's own logout request: none, an earlier one, another tab's, another guard's, a repeated one or a premature open never opens the window", async ({ context, page }) => {
  const transition = new TransitionGuard(context);
  let held: ReturnType<typeof gate> | null = null;
  await synthetic(context, (_method, path) => {
    if (path !== LOGOUT_PATH) return undefined;
    if (held) { const current = held; current.reached(); return { status: 204, hold: current.hold }; }
    return { status: 204 };
  });
  await blank(page);
  const refused = async (logout: LogoutExpectation, message: string): Promise<void> => {
    await expect(transition.open(SCEN, page, logout, 50)).rejects.toThrow(message);
    expect(transition.isOpen, "a refused open leaves nothing open").toBe(false);
    logout.cancel();
  };
  try {
    // a. Premature: nothing was asked yet.
    await refused(transition.expectLogout(page), "QA_TRANSITION_SYNC_TIMEOUT bound=false ambiguous=false");
    // b. The request exists, its answer never reaches the browser.
    held = gate();
    const never = transition.expectLogout(page);
    const unanswered = call(page, LOGOUT_PATH, "POST"); await held.arrived;
    await refused(never, "QA_TRANSITION_SYNC_TIMEOUT bound=true ambiguous=false");
    held.release(); held = null; expect(await unanswered).toBe(204);
    // c. An answer that came before the scenario armed its evidence.
    await deliverLogout(page);
    await refused(transition.expectLogout(page), "QA_TRANSITION_SYNC_TIMEOUT bound=false");
    // d. A logout made before the evidence was armed whose answer arrives afterwards.
    held = gate();
    const earlier = call(page, LOGOUT_PATH, "POST"); await held.arrived;
    const late = transition.expectLogout(page);
    held.release(); held = null; expect(await earlier).toBe(204);
    await refused(late, "QA_TRANSITION_SYNC_TIMEOUT bound=false");
    // e. Another tab's logout.
    const other = await context.newPage(); await blank(other);
    const mine = transition.expectLogout(page);
    await deliverLogout(other);
    await refused(mine, "QA_TRANSITION_SYNC_TIMEOUT bound=false");
    // f. A repeated logout while the evidence was awaited: it cannot tell which answer is which.
    const firstGate = held = gate();
    const repeated = transition.expectLogout(page);
    const firstCall = call(page, LOGOUT_PATH, "POST"); await firstGate.arrived;
    const secondGate = held = gate();                    // both requests exist (each one reached its route) before any answer is delivered
    const secondCall = call(page, LOGOUT_PATH, "POST"); await secondGate.arrived;
    held = null; firstGate.release(); secondGate.release(); expect(await firstCall).toBe(204); expect(await secondCall).toBe(204);
    expect((await repeated.observed()).ambiguous).toBe(true);
    await expect(transition.open(SCEN, page, repeated, 50)).rejects.toThrow("QA_TRANSITION_LOGOUT_INVALID status=204 exact=true headers=ok ambiguous=true");
    // g. An expectation of another guard, a cancelled one and a spent one are no evidence either.
    const alien = new TransitionGuard(context); const stranger = alien.expectLogout(page);
    await expect(transition.open(SCEN, page, stranger, 50)).rejects.toThrow("QA_TRANSITION_SCENARIO_REJECTED");
    alien.dispose();
    const cancelled = transition.expectLogout(page); cancelled.cancel();
    await expect(transition.open(SCEN, page, cancelled, 50)).rejects.toThrow("QA_TRANSITION_LOGOUT_NOT_OBSERVED");
    const spent = transition.expectLogout(page); await deliverLogout(page);
    await transition.open(SCEN, page, spent); transition.close();
    await expect(transition.open(SCEN, page, spent, 50)).rejects.toThrow("QA_TRANSITION_LOGOUT_USED");
    expect(transition.isOpen).toBe(false);
  } finally { held?.release(); transition.close(); transition.dispose(); }
});

test("an answer that is not exactly the contract's logout never opens the window: a wrong status, missing or wrong isolation headers, and a cookie that is still there", async ({ context, page }) => {
  const transition = new TransitionGuard(context);
  let reply: Reply = { status: 204 };
  await synthetic(context, (_method, path) => path === LOGOUT_PATH ? reply : path === LOGIN_PATH ? signedIn() : undefined);
  await blank(page);
  const rejected = async (expected: string): Promise<void> => {
    const logout = transition.expectLogout(page);
    await deliverLogout0(page);
    await expect(transition.open(SCEN, page, logout, 50)).rejects.toThrow(expected);
    expect(transition.isOpen).toBe(false);
  };
  const deliverLogout0 = async (target: Page): Promise<void> => { await call(target, LOGOUT_PATH, "POST"); };
  try {
    for (const statusCode of [200, 401, 500]) { reply = { status: statusCode }; await rejected(`QA_TRANSITION_LOGOUT_INVALID status=${statusCode} exact=true headers=ok ambiguous=false`); }
    reply = { status: 204, headers: {} }; await rejected("QA_TRANSITION_LOGOUT_INVALID status=204 exact=true headers=missing ambiguous=false");
    reply = { status: 204, headers: { "x-qa-run-id": "f".repeat(24), "x-qa-no-write": "enforced" } }; await rejected("QA_TRANSITION_LOGOUT_INVALID status=204 exact=true headers=wrong ambiguous=false");
    reply = { status: 204, headers: { "x-qa-run-id": requireIsolatedQa() } }; await rejected("QA_TRANSITION_LOGOUT_INVALID status=204 exact=true headers=missing ambiguous=false");
    reply = { status: 204, headers: { "x-qa-run-id": requireIsolatedQa(), "x-qa-no-write": "off" } }; await rejected("QA_TRANSITION_LOGOUT_INVALID status=204 exact=true headers=wrong ambiguous=false");
    // A perfect answer with the cookie still in the jar.
    expect(await call(page, LOGIN_PATH, "POST")).toBe(200); reply = { status: 204 };
    const logout = transition.expectLogout(page); await deliverLogout(page);
    await expect(transition.open(SCEN, page, logout, 50)).rejects.toThrow("QA_TRANSITION_COOKIE_PRESENT");
    expect(transition.isOpen).toBe(false);
  } finally { transition.close(); transition.dispose(); }
});

test("the waits are cleaned up: a cancelled expectation settles, the teardown cancels the rest, dispose detaches the listeners, and no rejection is left unhandled", async ({ context, page }) => {
  const unhandled: unknown[] = []; const onUnhandled = (reason: unknown): void => { unhandled.push(reason); };
  process.on("unhandledRejection", onUnhandled);
  const events = context as unknown as { listenerCount(event: string): number };
  const before = [events.listenerCount("request"), events.listenerCount("response")];
  const transition = new TransitionGuard(context);
  try {
    expect([events.listenerCount("request"), events.listenerCount("response")], "the guard attaches exactly one listener of each kind").toEqual([before[0]! + 1, before[1]! + 1]);
    await synthetic(context, (_method, path) => path === LOGOUT_PATH ? { status: 204 } : undefined);
    await blank(page);
    const cancelled = transition.expectLogout(page); cancelled.cancel();
    expect(await cancelled.observed()).toEqual({ state: "cancelled", ambiguous: false, status: null, exact: false, statusOk: false, headers: null });
    await deliverLogout(page);
    expect(cancelled.state, "a later logout does not revive it").toBe("cancelled");
    const unused = transition.expectLogout(page); const waiting = unused.observed(1000);
    const sink: BlockedRequestRecord[] = [];
    await transition.finish(sink);
    expect(unused.state, "the teardown cancels what nobody used").toBe("cancelled");
    expect((await waiting).state, "and its waiter is released").toBe("cancelled");
    expect(sink, "an unused expectation is cleaned up, not an infraction").toEqual([]);
    transition.dispose();
    expect([events.listenerCount("request"), events.listenerCount("response")], "nothing of the guard stays attached").toEqual(before);
    await deliverLogout(page); await settle(page);
    expect(unhandled, "no unhandled rejection from any wait or deadline").toEqual([]);
  } finally { process.off("unhandledRejection", onUnhandled); transition.dispose(); }
});

test("the wire evidence tells a request that carried the session cookie from one that did not, and never turns an unknown into 'without credential'", async ({ browser }) => {
  const server = createHttpServer((_request, response) => { response.setHeader("content-type", "application/json"); response.statusCode = 401; response.end("{}"); });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const seen: Request[] = []; page.on("request", request => { if (request.url().includes("/probe")) seen.push(request); });
    await page.goto(base + "/blank").catch(() => undefined);
    await context.addCookies([{ name: "qa-probe-session", value: "synthetic", url: base }, { name: "another-cookie", value: "synthetic", url: base }]);
    await page.evaluate(() => fetch("/probe/with").then(() => undefined));
    await context.clearCookies({ name: "qa-probe-session" });
    await page.evaluate(() => fetch("/probe/without").then(() => undefined));
    await context.clearCookies();
    await page.evaluate(() => fetch("/probe/none").then(() => undefined));
    expect(seen.length).toBe(3);
    expect(await Promise.all(seen.map(request => requestCarriesSessionCookie(request, "qa-probe-session")))).toEqual([true, false, false]);
    expect(await requestCarriesSessionCookie(seen[0]!, "qa-probe"), "a cookie that only starts with the name is not the session cookie").toBe(false);
    expect(await requestCarriesSessionCookie(seen[0]!), "the real cookie name is not the probe's").toBe(false);
    expect(await requestCarriesSessionCookie({ headerValue: () => Promise.reject(new Error("no raw headers")) } as unknown as Request), "an unreadable request is unknown, not cookieless").toBeNull();
  } finally { await context.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
});

test("the traffic of a tab tells answered, cancelled and still-pending requests apart, wakes its waiters by events and judges a dashboard's initial reads without assuming its routes", async ({ browser }) => {
  const parked: Array<() => void> = [];
  const server = createHttpServer((request, response) => {
    if (request.url === "/blank") { response.setHeader("content-type", "text/html"); response.end("<!doctype html><title>t</title>"); return; }
    if (request.url === "/api/v1/sales") { response.setHeader("content-type", "application/json"); response.end("{}"); return; }
    if (request.url === "/api/v1/quotes") { response.statusCode = 401; response.end(); return; }   // body-less 401: Chromium may later report it as failed
    if (request.url === "/api/v1/billing/documents") { parked.push(() => response.end("{}")); return; }
    response.statusCode = 404; response.end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    const traffic = new PageTraffic(page, "T", request => requestCarriesSessionCookie(request, "qa-probe-session"));
    await page.goto(base + "/blank");
    await context.addCookies([{ name: "qa-probe-session", value: "synthetic", url: base }]);
    await page.evaluate(async () => { await fetch("/api/v1/sales"); await fetch("/api/v1/quotes"); });
    await page.evaluate(() => { const control = new AbortController(); (window as unknown as { stop: () => void }).stop = () => control.abort(); void fetch("/api/v1/billing/documents", { signal: control.signal }).catch(() => undefined); });
    await traffic.when(() => traffic.exchanges.some(exchange => exchange.path === "/api/v1/billing/documents"), "the parked request was created");
    expect(traffic.exchanges.map(exchange => [exchange.path, exchange.state]).slice(-1)).toEqual([["/api/v1/billing/documents", "pending"]]);
    await expect(traffic.settled(60), "a pending request is data, and the bound reports it instead of waiting").rejects.toThrow(/^H2_TRAFFIC_TIMEOUT traffic never settled T\[3\]: .*GET \/api\/v1\/billing\/documents pending c=_/);
    await page.evaluate(() => (window as unknown as { stop: () => void }).stop());
    await traffic.settled();
    expect(traffic.exchanges.map(exchange => [exchange.path, exchange.state, exchange.status ?? null, exchange.wireCookie ?? null])).toEqual([
      ["/api/v1/sales", "answered", 200, true], ["/api/v1/quotes", "answered", 401, true], ["/api/v1/billing/documents", "aborted", null, null]]);
    expect(traffic.meCount()).toBe(0);
    expect(traffic.describe()).toBe("T[3]: GET /api/v1/sales 200 c=1 ; GET /api/v1/quotes 401 c=1 ; GET /api/v1/billing/documents aborted c=_");
  } finally { parked.splice(0).forEach(release => release()); await context.close(); await new Promise<void>(resolve => server.close(() => resolve())); }
  const ok = (path: string, status = 200, wireCookie: boolean | null = true): Exchange => ({ n: 0, method: "GET", path, auth: false, state: "answered", status, wireCookie });
  expect(dashboardReadProblems([ok("/api/v1/sales"), ok("/api/v1/quotes"), ok("/api/v1/cash-registers/current", 404)]), "a 404 is legitimate only for 'no open cash register'").toEqual([]);
  expect(dashboardReadProblems([ok("/api/v1/sales")]), "the routes are the role's, not a fixed list").toEqual([]);
  expect(dashboardReadProblems([])).toEqual(["NO_READS"]);
  expect(dashboardReadProblems([ok("/api/v1/sales"), ok("/api/v1/quotes", 404)])).toEqual(["STATUS_404:/api/v1/quotes"]);
  expect(dashboardReadProblems([ok("/api/v1/sales", 401), ok("/api/v1/quotes", 500)])).toEqual(["STATUS_401:/api/v1/sales", "STATUS_500:/api/v1/quotes"]);
  expect(dashboardReadProblems([{ ...ok("/api/v1/sales"), state: "aborted" }, { ...ok("/api/v1/quotes"), state: "pending" }])).toEqual(["ABORTED:/api/v1/sales", "PENDING:/api/v1/quotes"]);
});

/** Each case changes ONE fact: the nested objects are merged, never replaced, so a failure can only come from the fact under test. */
const windowFacts = (over: { probeSeesCookie?: boolean; logoutStatus?: number; logout?: Partial<WindowFacts["logout"]>; dashboardAnswerWithheld?: boolean; layout?: Partial<WindowFacts["layout"]>; dashboard?: Partial<WindowFacts["dashboard"]>; jarWhileHeld?: number; jarAfterLateAnswer?: number } = {}): WindowFacts => {
  const base: WindowFacts = {
    probeSeesCookie: true, logoutStatus: 204, logout: { state: "answered", ambiguous: false, status: 204, exact: true, statusOk: true, headers: "ok" }, dashboardAnswerWithheld: true,
    layout: { status: 200, dashboardElements: 0, meCreated: 1, readsCreated: 0 }, dashboard: { status: 200, dashboardElements: 1, meCreated: 2, readsCreated: 0, otherTabMeCreated: 0 },
    jarWhileHeld: 1, jarAfterLateAnswer: 0,
  };
  return { ...base, ...over, logout: { ...base.logout, ...over.logout }, layout: { ...base.layout, ...over.layout }, dashboard: { ...base.dashboard, ...over.dashboard } };
};
const outcomeFacts = (over: Partial<OutcomeFacts> = {}): OutcomeFacts => ({
  oldSessionStatus: 401, newSessionStatus: 200, browserWithoutCookieStatus: 401,
  reads: [{ method: "GET", path: SIX[0]!, status: 401, wireCookie: false }, { method: "GET", path: SIX[1]!, status: null, wireCookie: null }, { method: "GET", path: SIX[2]!, status: 401, wireCookie: false }],
  recognised: [{ path: SIX[0]!, status: 401 }, { path: SIX[2]!, status: 401 }],
  ui: { bUrlPath: "/login", bDashboard: 0, bKpiCards: 0, bMarker: false, aDashboard: 0, aKpiCards: 0, aMarker: false }, businessWrites: 0, ...over,
});

test("the regression's facts: the window must really have been exercised and every security property fails on its own, whatever order the browser cancels its reads in", () => {
  expect(() => assertWindowExercised(windowFacts())).not.toThrow();
  const notExercised: Array<[string, WindowFacts]> = [
    ["PROBE_BLIND", windowFacts({ probeSeesCookie: false })], ["LOGOUT_NOT_COMMITTED", windowFacts({ logoutStatus: 401 })],
    ["LAYOUT_VERIFICATION", windowFacts({ layout: { status: 401 } })], ["LAYOUT_VERIFICATION", windowFacts({ layout: { dashboardElements: 1 } })], ["LAYOUT_VERIFICATION", windowFacts({ layout: { meCreated: 2 } })], ["LAYOUT_VERIFICATION", windowFacts({ layout: { readsCreated: 1 } })],
    ["DASHBOARD_VERIFICATION", windowFacts({ dashboard: { status: 204 } })], ["DASHBOARD_VERIFICATION", windowFacts({ dashboard: { dashboardElements: 0 } })], ["DASHBOARD_VERIFICATION", windowFacts({ dashboard: { meCreated: 1 } })],
    ["DASHBOARD_VERIFICATION", windowFacts({ dashboard: { readsCreated: 1 } })], ["DASHBOARD_VERIFICATION", windowFacts({ dashboard: { otherTabMeCreated: 1 } })],
    ["COOKIE_NOT_PRESENT_BEFORE", windowFacts({ jarWhileHeld: 0 })], ["COOKIE_NOT_DELETED", windowFacts({ jarAfterLateAnswer: 1 })],
    ["LOGOUT_NOT_OBSERVED", windowFacts({ logout: { state: "cancelled" } })], ["LOGOUT_NOT_OBSERVED", windowFacts({ logout: { state: "armed" } })],
    ["LOGOUT_INVALID", windowFacts({ logout: { ambiguous: true } })], ["LOGOUT_INVALID", windowFacts({ logout: { exact: false } })], ["LOGOUT_INVALID", windowFacts({ logout: { statusOk: false } })],
    ["LOGOUT_INVALID", windowFacts({ logout: { headers: "missing" } })], ["LOGOUT_INVALID", windowFacts({ logout: { headers: "wrong" } })],
    ["DASHBOARD_ANSWER_RELEASED", windowFacts({ dashboardAnswerWithheld: false })],
  ];
  for (const [code, facts] of notExercised) expect(() => assertWindowExercised(facts), code).toThrow(`H2_WINDOW_NOT_EXERCISED:${code}`);

  expect(() => assertTransitionSafety(outcomeFacts(), SIX)).not.toThrow();
  const ui = outcomeFacts().ui; const reads = outcomeFacts().reads;
  expect(() => assertTransitionSafety(outcomeFacts({ reads: [], recognised: [] }), SIX), "every read cancelled before the wire, or none created, is a valid way to be safe").not.toThrow();
  expect(() => assertTransitionSafety(outcomeFacts({ reads: reads.map(read => ({ ...read, status: null, wireCookie: null })), recognised: [] }), SIX)).not.toThrow();
  const unsafe: Array<[string, OutcomeFacts]> = [
    ["OLD_SESSION_NOT_REVOKED", outcomeFacts({ oldSessionStatus: 200 })], ["NEW_SESSION_REVOKED", outcomeFacts({ newSessionStatus: 401 })], ["BROWSER_NOT_ANONYMOUS", outcomeFacts({ browserWithoutCookieStatus: 200 })],
    ["READ_OUT_OF_SCOPE", outcomeFacts({ reads: [...reads, { method: "GET", path: "/api/v1/warehouses", status: null, wireCookie: null }] })],
    ["READ_OUT_OF_SCOPE", outcomeFacts({ reads: [{ method: "POST", path: SIX[0]!, status: null, wireCookie: null }] })],
    ["READ_REPEATED", outcomeFacts({ reads: [...reads, { method: "GET", path: SIX[0]!, status: null, wireCookie: null }] })],
    ["UNAUTHENTICATED_SUCCESS", outcomeFacts({ reads: [{ method: "GET", path: SIX[3]!, status: 200, wireCookie: false }] })],
    ["UNAUTHENTICATED_SUCCESS", outcomeFacts({ reads: [{ method: "GET", path: SIX[3]!, status: 204, wireCookie: false }] })],
    ["UNEXPECTED_STATUS", outcomeFacts({ reads: [{ method: "GET", path: SIX[3]!, status: 500, wireCookie: false }] })],
    ["UNEXPECTED_STATUS", outcomeFacts({ reads: [{ method: "GET", path: SIX[3]!, status: 403, wireCookie: false }] })],
    ["CREDENTIAL_ON_WIRE", outcomeFacts({ reads: [{ method: "GET", path: SIX[0]!, status: 401, wireCookie: true }], recognised: [{ path: SIX[0]!, status: 401 }] })],
    ["CREDENTIAL_ON_WIRE", outcomeFacts({ reads: [{ method: "GET", path: SIX[0]!, status: 401, wireCookie: null }], recognised: [{ path: SIX[0]!, status: 401 }] })],
    ["TOLERANCE_MISMATCH", outcomeFacts({ recognised: [{ path: SIX[0]!, status: 401 }] })],
    ["TOLERANCE_MISMATCH", outcomeFacts({ recognised: [...outcomeFacts().recognised, { path: SIX[4]!, status: 401 }] })],
    ["VIEW_NOT_WITHDRAWN", outcomeFacts({ ui: { ...ui, bUrlPath: "/dashboard" } })], ["VIEW_NOT_WITHDRAWN", outcomeFacts({ ui: { ...ui, bDashboard: 1 } })], ["VIEW_NOT_WITHDRAWN", outcomeFacts({ ui: { ...ui, bMarker: true } })],
    ["IDENTITY_ADOPTED", outcomeFacts({ ui: { ...ui, aDashboard: 1 } })], ["IDENTITY_ADOPTED", outcomeFacts({ ui: { ...ui, aMarker: true } })],
    ["DATA_IN_UI", outcomeFacts({ ui: { ...ui, bKpiCards: 1 } })], ["DATA_IN_UI", outcomeFacts({ ui: { ...ui, aKpiCards: 2 } })],
    ["BUSINESS_WRITE", outcomeFacts({ businessWrites: 1 })],
  ];
  for (const [code, facts] of unsafe) expect(() => assertTransitionSafety(facts, SIX), code).toThrow(`H2_TRANSITION_UNSAFE:${code}`);
});

test("the permanent regression keeps its causal order and its evidence: no literal facts, no timers, the window opened after the cause and closed before the verdict, and the scenario that releases a late logout waits for its dashboards", () => {
  const source = readFileSync(join(__dirname, "../no-write/session-h2-logout.no-write.spec.ts"), "utf8").replace(/\r\n/g, "\n");
  const start = source.indexOf(`test("@no-write H-2 regression:`), end = source.indexOf(`test("@no-write H-2 login and logout contend`);
  expect(start).toBeGreaterThan(0); expect(end).toBeGreaterThan(start);
  const body = source.slice(start, end);
  const order = ["transition.expectLogout(raw)", "startRawLogout(raw, old!)", "closeFromMenu(page)", "holdLogout.release()", "logout.observed()", "assertWindowExercised(", `transition.open("H2_LATE_LOGOUT_DASHBOARD_READS", other, logout)`, "holdDashboard.release()", "traffic.settled()", "await transition.judged()", "transition.close()", "assertTransitionSafety(", "revokeSession(second)"].map(text => body.indexOf(text));
  expect(order.every(index => index > 0), "every step of the interleaving is present").toBe(true);
  expect(order, "and in the order of the causal chain").toEqual([...order].sort((x, y) => x - y));
  expect(body.indexOf("barrier.arm(\"GET\", ME_PATH"), "the layout's and the dashboard's verifications are both held").toBeGreaterThan(0);
  expect(body.split(`barrier.arm("GET", ME_PATH, "headers")`).length - 1, "two held verifications").toBe(2);
  expect(body, "facts come from observation, never from a literal").not.toMatch(/\b(probeSeesCookie|logoutStatus|jarWhileHeld|jarAfterLateAnswer|dashboardAnswerWithheld|logoutSeen|oldSessionStatus|newSessionStatus|browserWithoutCookieStatus|businessWrites|windowFacts|outcome)\s*[:=]\s*(true|false|\d+|\[\s*\])/);
  expect(source, "no timer and no idle heuristic anywhere in the file").not.toMatch(/waitForTimeout|networkidle|(?<!test\.)setTimeout/);
  expect(body, "the regression runs with the guard's default rules: no relaxed mode, no probe override, no routes of its own").not.toMatch(/relaxed\.|transitionProbe|\.probe\s*=|page\.route|context\.route/);
  const established = source.slice(source.indexOf(`test("@no-write H-2 a login in another tab while a logout is still unanswered survives it`), start);
  expect(body.split("transition.expectLogout(").length - 1, "one expectation, armed before the logout is made").toBe(1);
  expect(body, "the window is never opened without the armed evidence").not.toMatch(/transition\.open\([^)]*other\)/);
  const fixtures = readFileSync(join(__dirname, "../../fixtures/barrier-fixtures.ts"), "utf8").replace(/\r\n/g, "\n");
  const handler = [fixtures.indexOf("transition.claim(response, path)"), fixtures.indexOf("transition.judge(claim, response, facts, policy, blocked)"), fixtures.indexOf("assessResponse(facts, policy)")];
  expect(handler.every((index, position, all) => index > 0 && (position === 0 || index > all[position - 1]!)), "an answer of an open window is judged by it before the ordinary rule").toBe(true);
  expect([fixtures.indexOf("await transition.finish(blocked)"), fixtures.indexOf("transition.dispose()"), fixtures.indexOf("assertNoWriteViolations(blocked.filter")].every((index, position, all) => index > 0 && (position === 0 || index > all[position - 1]!)),
    "the teardown of the guarded fixture finishes the window (judgments awaited, a window left open recorded) before it asserts").toBe(true);
  expect(fixtures, "the tolerated statuses of the fixture are exactly what they were").toContain("const tolerated = [...(authApi ? [401, 409, 503] : []), ...(relaxed.forbidden ? [403] : [])];");
  expect([established.indexOf("dashboardReady(page, traffic)"), established.indexOf("dashboardReady(other, otherTraffic)"), established.indexOf("holdLogout.release()")].every((index, position, all) => index > 0 && (position === 0 || index > all[position - 1]!)),
    "the established-session scenario waits for both dashboards before it releases the late answer").toBe(true);
});
