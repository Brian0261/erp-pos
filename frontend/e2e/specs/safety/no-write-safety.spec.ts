import { test, expect } from "@playwright/test";
import { createServer, connect } from "node:net";
import { allowedQaRequest, installNoWriteNetworkGuard, BlockedRequestRecord, assertNoWriteViolations } from "../../guards/network-write.guard";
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
