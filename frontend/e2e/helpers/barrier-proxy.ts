import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect as netConnect } from "node:net";
import { requireIsolatedQa } from "../guards/environment.guard";
import { SESSION_COOKIE } from "./session-http";

// SEC-SESSION-1D, gate H-2. A real HTTP proxy between Chromium and the attested QA application (Chromium is launched with
// `--proxy-server` pointing here). It forwards every request at once and can withhold, per request and deterministically
// (promises, never timers), what the browser receives: the whole response, or everything after the headers; or it can destroy
// the browser connection after the server has answered. The server always commits first, exactly as when a response is lost.
// It only serves the QA origin, ignores any other destination and never writes credentials to a log or a report.
export const BARRIER_PORT = 4290;
const UPSTREAM = { host: "127.0.0.1", port: 4201 };
const QA_AUTHORITY = "erp-qa.localhost:4201";
const TUNNEL_AUTHORITIES = new Set([QA_AUTHORITY, "127.0.0.1:4201", "localhost:4201"]);

export type Barrier = "headers" | "body";
/** What the first hop saw of a browser request: server-side evidence of the headers the browser really sent. */
export interface Observed { method: string; path: string; site: string | null; cookie: boolean; }
export interface Seen { status: number; cookie: string | null; binding: string | null; csrf: string | null; }
export interface Hold {
  /** The attested server has answered (the commit happened): its answer is held here. */
  readonly arrived: Promise<Seen>;
  /** The browser closed its side before this proxy released anything. */
  readonly clientClosed: Promise<void>;
  closedByClient(): boolean;
  release(): void;
  cut(): void;
}

class HoldImpl implements Hold {
  private settleArrived!: (value: Seen) => void; private decide!: (value: "release" | "cut") => void; private markClosed!: () => void;
  private closed = false;
  readonly arrived = new Promise<Seen>(resolve => { this.settleArrived = resolve; });
  readonly decision = new Promise<"release" | "cut">(resolve => { this.decide = resolve; });
  readonly clientClosed = new Promise<void>(resolve => { this.markClosed = () => { this.closed = true; resolve(); }; });
  closedByClient(): boolean { return this.closed; }
  release(): void { this.decide("release"); }
  cut(): void { this.decide("cut"); }
  answered(seen: Seen): void { this.settleArrived(seen); }
  clientGone(): void { this.markClosed(); }
}
interface Rule { method: string; path: string; mode: Barrier; persistent: boolean; hold: HoldImpl; lost: number; dropRequest: boolean; }

export class BarrierProxy {
  private server: Server | null = null;
  private rules: Rule[] = [];
  readonly forwarded: string[] = [];
  readonly observed: Observed[] = [];
  private sockets = new Set<import("node:net").Socket>();

  async start(): Promise<void> {
    requireIsolatedQa();
    this.server = createServer((request, response) => this.handle(request, response));
    this.server.on("connection", socket => { this.sockets.add(socket); socket.on("close", () => this.sockets.delete(socket)); });
    // Playwright's own request client (context.request) reaches the QA application through a CONNECT tunnel: allowed only to the
    // exact QA authorities, spliced to the attested upstream, never observed or held. Any other destination is refused.
    this.server.on("connect", (request, client) => {
      if (!TUNNEL_AUTHORITIES.has(request.url ?? "")) { client.destroy(); return; }
      const upstream = netConnect(UPSTREAM.port, UPSTREAM.host);
      this.sockets.add(upstream); upstream.on("close", () => this.sockets.delete(upstream));
      upstream.once("connect", () => { client.write("HTTP/1.1 200 Connection Established\r\n\r\n"); upstream.pipe(client); client.pipe(upstream); });
      upstream.on("error", () => client.destroy()); client.on("error", () => upstream.destroy());
    });
    this.server.on("upgrade", (_request, socket) => socket.destroy());
    await new Promise<void>((resolve, reject) => { this.server!.once("error", reject); this.server!.listen(BARRIER_PORT, "127.0.0.1", resolve); });
  }

  async stop(): Promise<void> {
    for (const socket of this.sockets) socket.destroy();
    await new Promise<void>(resolve => this.server ? this.server.close(() => resolve()) : resolve());
  }

  /** One-shot barrier for the next matching request. */
  arm(method: string, path: string, mode: Barrier): Hold {
    const rule: Rule = { method, path, mode, persistent: false, hold: new HoldImpl(), lost: 0, dropRequest: false };
    this.rules.push(rule); return rule.hold;
  }

  /**
   * Every matching exchange is lost until `stop()`: `response` = the server answers and the browser never hears (the commit
   * happened); `request` = the request never reaches the server (nothing happened).
   */
  lose(method: string, path: string, what: "response" | "request" = "response"): { count: () => number; stop: () => void } {
    const rule: Rule = { method, path, mode: "headers", persistent: true, hold: new HoldImpl(), lost: 0, dropRequest: what === "request" };
    this.rules.push(rule);
    return { count: () => rule.lost, stop: () => { this.rules = this.rules.filter(candidate => candidate !== rule); } };
  }

  private take(method: string, path: string): { rule: Rule; hold: HoldImpl } | null {
    const index = this.rules.findIndex(rule => rule.method === method && rule.path === path);
    if (index < 0) return null;
    const rule = this.rules[index];
    if (!rule.persistent) { this.rules.splice(index, 1); return { rule, hold: rule.hold }; }
    const hold = new HoldImpl(); hold.cut(); rule.lost++;
    return { rule, hold };
  }

  private handle(request: IncomingMessage, response: ServerResponse): void {
    let target: URL;
    try { target = new URL(request.url ?? ""); } catch { response.writeHead(502).end(); return; }
    if (target.protocol !== "http:" || target.host !== QA_AUTHORITY) { response.writeHead(502).end(); return; }   // only the QA application
    const path = target.pathname;
    const method = request.method ?? "GET";
    this.forwarded.push(`${method} ${path}`);
    const site = request.headers["sec-fetch-site"];
    this.observed.push({ method, path, site: typeof site === "string" ? site : null, cookie: (request.headers["cookie"] ?? "").includes(SESSION_COOKIE + "=") });
    const taken = this.take(method, path);
    if (taken?.rule.dropRequest) { request.resume(); response.destroy(); return; }   // the request is lost on the way: the server never sees it
    const headers = { ...request.headers }; delete headers["proxy-connection"]; delete headers["proxy-authorization"];
    const upstream = httpRequest({ ...UPSTREAM, method, path: path + target.search, headers, agent: false }, up => {
      if (!taken) { response.writeHead(up.statusCode ?? 502, up.headers); up.pipe(response); return; }
      const { rule, hold } = taken;
      const chunks: Buffer[] = [];
      response.on("close", () => { if (!response.writableEnded) hold.clientGone(); });
      if (rule.mode === "body") { response.writeHead(up.statusCode ?? 502, up.headers); response.flushHeaders(); }
      up.on("data", chunk => chunks.push(chunk as Buffer));
      up.on("end", () => {
        const body = Buffer.concat(chunks);
        hold.answered(describe(up.statusCode ?? 0, up.headers["set-cookie"] ?? [], body));
        void hold.decision.then(decision => {
          if (decision === "cut" || response.destroyed) { response.destroy(); return; }
          if (rule.mode === "headers") response.writeHead(up.statusCode ?? 502, up.headers);
          response.end(body);
        });
      });
    });
    upstream.on("error", () => { response.destroy(); });
    request.pipe(upstream);
  }
}

function describe(status: number, setCookie: string[], body: Buffer): Seen {
  const cookie = setCookie.find(value => value.startsWith(SESSION_COOKIE + "="));
  let parsed: { bindingId?: string; csrfToken?: string } = {};
  try { parsed = JSON.parse(body.toString("utf8")); } catch { /* not JSON */ }
  const value = cookie ? cookie.slice(SESSION_COOKIE.length + 1, cookie.indexOf(";")) : null;
  return { status, cookie: value && value.length > 0 ? value : null, binding: parsed.bindingId ?? null, csrf: parsed.csrfToken ?? null };
}
