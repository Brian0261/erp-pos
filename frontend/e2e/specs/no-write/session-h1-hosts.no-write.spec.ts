import { connect, createServer as createTcpServer, type Server as TcpServer, type Socket } from "node:net";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { test as base, expect } from "@playwright/test";
import type { BrowserContext } from "@playwright/test";
import { getQaCredentials } from "../../fixtures/qa-users";
import { requireIsolatedQa } from "../../guards/environment.guard";
import { allowedQaRequest } from "../../guards/network-write.guard";
import { QA_PUBLIC_ORIGIN } from "../../helpers/session-http";
import { closeFromMenu, sessionCookies, signInUi } from "../../helpers/session-ui";

// SEC-SESSION-1D, gate H-1 (completion): the host boundaries of the ERP cookie, exercised with an isolated decoy that answers to the
// Storefront's hostname (tienda.localhost), over IPv4 and over IPv6. The decoy lives in the private network namespace of the run
// (loopback only: no route leaves it); it is not the Storefront and nothing of the Storefront is touched. Chromium goes direct here
// (no barrier proxy) so that it resolves and connects by itself, exactly as it does against a real *.localhost host.
// Only booleans, counts and addresses are compared: no cookie value is ever read, printed or sent anywhere.
const DECOY_PORT = 4292;
const FORWARD_PORT = 4293;
const ERP_PORT = 4201;
const DECOY_ORIGINS = [`http://tienda.localhost:${DECOY_PORT}`, `http://127.0.0.1:${DECOY_PORT}`, `http://[::1]:${DECOY_PORT}`];

interface Hit { host: string; path: string; family: string; cookie: boolean; authorization: boolean; }

class Decoy {
  readonly hits: Hit[] = [];
  private servers: Server[] = [];
  private handle = (request: IncomingMessage, response: ServerResponse): void => {
    this.hits.push({ host: String(request.headers.host), path: String(request.url), family: request.socket.remoteFamily ?? "?",
      cookie: request.headers.cookie !== undefined, authorization: request.headers.authorization !== undefined });
    if (request.url === "/to-erp") { response.writeHead(302, { Location: `${QA_PUBLIC_ORIGIN}/api/v1/auth/session` }).end(); return; }
    response.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>decoy</title>decoy");
  };
  async start(families: Array<"127.0.0.1" | "::1">): Promise<void> {
    for (const address of families) {
      const server = createServer(this.handle);
      await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(DECOY_PORT, address, resolve); });
      this.servers.push(server);
    }
  }
  async stop(): Promise<void> {
    await Promise.all(this.servers.map(server => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); })));
    this.servers = [];
  }
}

// The browser may only reach the ERP (reads, login and logout, as every other gate) and the decoy (reads). Anything else is aborted and counted.
const test = base.extend<{ violations: string[] }>({
  violations: [async ({ context }, use) => {
    requireIsolatedQa();
    const violations: string[] = [];
    await context.route("**/*", async route => {
      const request = route.request();
      const toDecoy = request.method() === "GET" && DECOY_ORIGINS.some(origin => request.url().startsWith(origin + "/"));
      if (toDecoy || allowedQaRequest(request.method(), request.url())) { await route.continue(); return; }
      violations.push(`${request.method()} ${new URL(request.url()).origin}`);
      await route.abort("blockedbyclient");
    });
    await use(violations);
    expect(violations, "nothing outside the ERP and the decoy was requested").toEqual([]);
  }, { auto: true }],
});

/** What the browser really sent (network-level headers, CDP) on the next request whose URL matches. */
const sent = (context: BrowserContext, match: (url: string) => boolean) => new Promise<{ cookie: boolean; status: number | null }>(resolve => {
  const listener = async (request: import("@playwright/test").Request) => {
    if (!match(request.url())) return;
    context.off("request", listener);
    const headers = await request.allHeaders();
    const response = await request.response();
    resolve({ cookie: headers["cookie"] !== undefined, status: response?.status() ?? null });
  };
  context.on("request", listener);
});

const rawHttp = (port: number, address: string, host: string): Promise<{ status: number }> => new Promise((resolve, reject) => {
  const socket: Socket = connect({ host: address, port });
  let data = "";
  socket.setTimeout(4000, () => { socket.destroy(); reject(new Error("QA_RAW_TIMEOUT")); });
  socket.on("connect", () => socket.write(`GET / HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`));
  socket.on("data", chunk => { data += chunk.toString("latin1"); });
  socket.on("error", error => reject(error));
  socket.on("close", () => resolve({ status: Number(/^HTTP\/1\.1 (\d{3})/.exec(data)?.[1] ?? 0) }));
});

test("@no-write H-1 hosts: the ERP session reaches neither the Storefront decoy nor an IP literal, over IPv4 and IPv6, and every host keeps its boundary", async ({ page, context }) => {
  requireIsolatedQa();
  const credentials = getQaCredentials();
  if (!credentials) throw new Error("Missing E2E_QA_USER or E2E_QA_PASSWORD for authenticated E2E login.");
  const decoy = new Decoy();
  let forwarder: TcpServer | undefined;
  try {
    // (g1) The development server accepts the ERP host and every *.localhost name (that is the premise of the dedicated host), and still
    // refuses a name outside that family: its allowed-hosts check is by Host header, whatever the address it was reached on.
    expect((await rawHttp(ERP_PORT, "127.0.0.1", `erp-qa.localhost:${ERP_PORT}`)).status, "ERP host accepted").toBe(200);
    expect((await rawHttp(ERP_PORT, "127.0.0.1", `tienda.localhost:${ERP_PORT}`)).status, "any *.localhost name accepted").toBe(200);
    expect((await rawHttp(ERP_PORT, "127.0.0.1", `evil.example:${ERP_PORT}`)).status, "a name outside *.localhost refused").toBe(403);
    // (g2) The namespace has both loopback families and they are independent: IPv6 is reachable here (no environmental limit).
    forwarder = createTcpServer(client => {   // an IPv6 hop in front of the same development server: only the address family changes
      const upstream = connect({ host: "127.0.0.1", port: ERP_PORT });
      client.pipe(upstream).pipe(client); client.on("error", () => upstream.destroy()); upstream.on("error", () => client.destroy());
    });
    await new Promise<void>((resolve, reject) => { forwarder!.once("error", reject); forwarder!.listen(FORWARD_PORT, "::1", resolve); });
    expect((await rawHttp(FORWARD_PORT, "::1", `erp-qa.localhost:${ERP_PORT}`)).status, "ERP host accepted through an IPv6 connection").toBe(200);
    expect((await rawHttp(FORWARD_PORT, "::1", `evil.example:${ERP_PORT}`)).status, "a name outside *.localhost refused through an IPv6 connection").toBe(403);
    // Effective topology of the QA development server: it listens on 127.0.0.1 only (`ng serve --host 127.0.0.1`); the browser falls back.
    const v6 = await rawHttp(ERP_PORT, "::1", `erp-qa.localhost:${ERP_PORT}`).then(() => "served", (error: NodeJS.ErrnoException) => error.code ?? "error");
    expect(v6, "the QA development server has no IPv6 listener of its own").toBe("ECONNREFUSED");

    // A real ERP session in the browser.
    await signInUi(page, credentials);
    await expect(page).toHaveURL(/\/dashboard$/);
    expect((await sessionCookies(context)).length).toBe(1);

    // Control of the instrument: the decoy does report a cookie when one really exists for its host (a synthetic one, never the ERP's).
    await decoy.start(["127.0.0.1"]);
    try {
      await context.addCookies([{ name: "qa-control", value: "1", domain: "tienda.localhost", path: "/" }]);
      await page.goto(`http://tienda.localhost:${DECOY_PORT}/control`);
      expect(decoy.hits.at(-1)?.cookie, "the decoy sees a cookie that exists for its host").toBe(true);
      await context.clearCookies({ name: "qa-control" });
      await page.goto(`http://tienda.localhost:${DECOY_PORT}/control`);
      expect(decoy.hits.at(-1)?.cookie, "and sees none once it is gone").toBe(false);
    } finally { await decoy.stop(); }
    decoy.hits.length = 0;

    // (d)+(g) For each reachable family combination the Storefront hostname is resolved and served by Chromium itself, and nothing of the ERP goes with it.
    const phases: Array<{ name: string; bind: Array<"127.0.0.1" | "::1">; family: string | null }> = [
      { name: "IPv4 only", bind: ["127.0.0.1"], family: "IPv4" },
      { name: "IPv6 only", bind: ["::1"], family: "IPv6" },
      { name: "IPv4 and IPv6", bind: ["127.0.0.1", "::1"], family: null },
    ];
    for (const phase of phases) {
      decoy.hits.length = 0;
      await decoy.start(phase.bind);
      try {
        // Top-level navigation from the ERP to the Storefront host.
        await page.goto(`http://tienda.localhost:${DECOY_PORT}/probe`);
        expect(await page.title(), phase.name).toBe("decoy");
        expect((await context.cookies(`http://tienda.localhost:${DECOY_PORT}`)).length, `${phase.name}: the jar holds nothing for the Storefront host`).toBe(0);
        // Subresource request from the ERP page to the Storefront host asking for credentials.
        await page.goto(`${QA_PUBLIC_ORIGIN}/dashboard`);
        await expect(page.locator("app-dashboard")).toBeVisible();
        await page.evaluate(url => fetch(url, { mode: "no-cors", credentials: "include", headers: {} }).then(() => true, () => false), `http://tienda.localhost:${DECOY_PORT}/from-erp`);
        // Request from the Storefront host to the ERP API asking for credentials: the browser does not attach the host-only cookie and the
        // ERP refuses the cross-site request before it reads any credential (403 from its origin guard: Sec-Fetch-Site is not same-origin).
        await page.goto(`http://tienda.localhost:${DECOY_PORT}/probe`);
        const crossSite = sent(context, url => url === `${QA_PUBLIC_ORIGIN}/api/v1/auth/session`);
        await page.evaluate(url => fetch(url, { mode: "no-cors", credentials: "include" }).then(() => true, () => false), `${QA_PUBLIC_ORIGIN}/api/v1/auth/session`);
        const observed = await crossSite;
        expect(observed, `${phase.name}: Storefront → ERP`).toEqual({ cookie: false, status: 403 });
        // A redirect from the Storefront host into the ERP, in a navigation that page script started there (an address typed by the user would
        // legitimately carry the ERP's own cookie to the ERP), carries no credential either and is refused the same way.
        await page.goto(`http://tienda.localhost:${DECOY_PORT}/probe`);
        const [landed] = await Promise.all([
          page.waitForResponse(response => response.url() === `${QA_PUBLIC_ORIGIN}/api/v1/auth/session`),
          page.evaluate(() => { location.assign("/to-erp"); }),
        ]);
        expect({ status: landed.status(), code: (await landed.allHeaders())["x-inktoy-auth-code"] }, `${phase.name}: redirect Storefront → ERP`).toEqual({ status: 403, code: "ORIGIN_REJECTED" });
        expect((await landed.request().allHeaders())["cookie"] === undefined, `${phase.name}: the redirected navigation carried no cookie`).toBe(true);
        await page.waitForURL(`${QA_PUBLIC_ORIGIN}/api/v1/auth/session`);   // the navigation has committed before the next step
        // What the decoy itself received.
        expect(decoy.hits.length, `${phase.name}: the decoy was really reached`).toBeGreaterThanOrEqual(3);
        expect(decoy.hits.every(hit => hit.host === `tienda.localhost:${DECOY_PORT}`), `${phase.name}: addressed by its hostname`).toBe(true);
        expect(decoy.hits.filter(hit => hit.cookie || hit.authorization).length, `${phase.name}: no cookie, no Authorization`).toBe(0);
        if (phase.family) expect(new Set(decoy.hits.map(hit => hit.family)), `${phase.name}: connected over the only family that listens`).toEqual(new Set([phase.family]));
        else expect(decoy.hits.every(hit => hit.family === "IPv4" || hit.family === "IPv6")).toBe(true);
      } finally { await decoy.stop(); }
    }

    // The same boundary for the literals of both families: other hosts, no cookie.
    await page.goto("about:blank");
    decoy.hits.length = 0;
    await decoy.start(["127.0.0.1", "::1"]);
    try {
      for (const [origin, family] of [[`http://127.0.0.1:${DECOY_PORT}`, "IPv4"], [`http://[::1]:${DECOY_PORT}`, "IPv6"]] as const) {
        await page.goto(`${origin}/probe`);
        expect(await page.title(), origin).toBe("decoy");
        expect((await context.cookies(origin)).length, `${origin}: the jar holds nothing`).toBe(0);
        expect(decoy.hits.at(-1)?.family, origin).toBe(family);
      }
      expect(decoy.hits.filter(hit => hit.cookie || hit.authorization).length, "literals: no cookie, no Authorization").toBe(0);
    } finally { await decoy.stop(); }

    // The ERP session is intact after all of it, and is still closed normally.
    await page.goto(`${QA_PUBLIC_ORIGIN}/dashboard`);
    await expect(page.locator("app-dashboard")).toBeVisible();
    expect((await sessionCookies(context)).length).toBe(1);
    await closeFromMenu(page);
    await expect(page).toHaveURL(/\/login$/);
    await expect.poll(async () => (await sessionCookies(context)).length).toBe(0);
  } finally {
    await decoy.stop();
    await new Promise<void>(resolve => forwarder ? forwarder.close(() => resolve()) : resolve());
  }
});
