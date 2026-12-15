import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { noteSale } from "../../src/app/features/sales/internal-note/note-test-data";
import { ME_HEADERS, SYNTHETIC_CSRF } from "../helpers/session-contract";
import { assertNotePdf, inspectPdf } from "../qa/pdf-inspect.cjs";

// SEC-HEADERS-1. The Content-Security-Policy and the other headers of the SPA, observed in a real Chromium against the
// static production build that e2e/qa/static-serve.mjs serves with the canonical headers (frontend/nginx-security-headers.conf).
//
// - Compatibility: the application (login, shell, themes, every route, the internal-note PDF viewer) runs with ZERO CSP
//   violations. Violations are recorded from the first byte of every document (context init script) in every window and frame.
// - Efficacy (negative controls): each stimulus an attacker would use once they can run script in the page is first proven
//   EFFECTIVE without the policy (control page on a decoy origin without CSP: the effect happens or the decoy receives the
//   request), then proven BLOCKED under the policy, by the responsible directive, with zero requests reaching the decoy. The
//   decoy answers every request with permissive CORS, so a block can be told from a CORS/MIME/network failure.
// - The stimuli run from a synthetic same-origin script loaded as a normal <script src> (which `script-src 'self'` allows).
//   Nothing here proves a block through `page.evaluate`: DevTools evaluation is not subject to the page policy. `bypassCSP`
//   is never enabled.
// - Everything is synthetic and on loopback; no commercial write, no backend. The decoys only record request paths.
//
// - `worker-src 'none'`: the PDF flows must complete WITHOUT creating any Worker (every `new Worker` attempt of every document is counted,
//   allowed or not), and the PDF itself is inspected (paper size, one image without alpha mask, decoded text) and presented by the viewer.
//
// `channel: "chromium"` is the full Chromium (new headless) because the default headless shell has no PDF viewer.

test.use({ channel: "chromium" });

const TOKEN = "synthetic-csp-session";
const user = { id: "synthetic-csp-user", username: "admin.sintetico", email: "synthetic@example.invalid", roles: ["ADMIN"] };
const sessionState = (bindingId: string) => ({ bindingId, expiresAt: "2099-01-01T00:00:00Z", csrfToken: SYNTHETIC_CSRF, user });
const PDF_VIEWER_FRAME = /^chrome-extension:\/\/mhjfbmdgcfjbbpaeojofohoefgiehjai\//;

interface Violation { directive: string; blocked: string; disposition: string; frame: "top" | "child" }

/** Records every `securitypolicyviolation` of every document of the context from document start (windows and frames too). */
async function recordViolations(context: BrowserContext): Promise<Violation[]> {
  const violations: Violation[] = [];
  await context.exposeFunction("__inktoyCspViolation", (value: Violation) => { violations.push(value); });
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", event => {
      let blocked = event.blockedURI;
      try {
        if (/^(?:https?|wss?|blob|data):/.test(blocked)) {
          const url = new URL(blocked);
          blocked = url.protocol === "blob:" || url.protocol === "data:" ? url.protocol : url.origin + url.pathname;
        }
      } catch { /* keep the raw keyword (eval, inline, ...) */ }
      const send = (window as unknown as { __inktoyCspViolation?: (value: unknown) => void }).__inktoyCspViolation;
      send?.({ directive: event.effectiveDirective, blocked, disposition: event.disposition, frame: window === window.top ? "top" : "child" });
    }, true);
  });
  return violations;
}

function collectPageErrors(context: BrowserContext): string[] {
  const errors: string[] = [];
  const watch = (page: Page) => page.on("pageerror", error => errors.push(error.name + ": " + error.message));
  context.pages().forEach(watch);
  context.on("page", watch);
  return errors;
}

/** Counts every `new Worker(...)` / `new SharedWorker(...)` attempt of every document of the context, whether or not the policy lets it through. */
async function trackWorkerAttempts(context: BrowserContext): Promise<string[]> {
  const attempts: string[] = [];
  await context.exposeFunction("__inktoyWorkerAttempt", (kind: string) => { attempts.push(kind); });
  await context.addInitScript(() => {
    const scope = window as unknown as Record<string, unknown> & { __inktoyWorkerAttempt?: (kind: string) => void };
    for (const name of ["Worker", "SharedWorker"]) {
      const Original = scope[name] as (new (...args: unknown[]) => unknown) | undefined;
      if (!Original) continue;
      scope[name] = new Proxy(Original, { construct(target, args, newTarget) { scope.__inktoyWorkerAttempt?.(name); return Reflect.construct(target, args, newTarget); } });
    }
  });
  return attempts;
}

/** Session marker + theme for every document of the context (not for popups or frames). */
async function seedSession(context: BrowserContext, theme?: "light" | "dark") {
  await context.addInitScript(({ token, theme }) => {
    if (window !== window.top || location.protocol !== "http:") return;
    localStorage.setItem("erp_pos_session:" + location.hostname, token);
    if (theme) localStorage.setItem("erp_pos_theme", theme);
  }, { token: TOKEN, theme });
}

/** Mock transport: only GETs are answered with data; any other write is recorded and refused. */
async function mockTransport(context: BrowserContext, answer?: (pathname: string) => unknown) {
  const writes: string[] = [];
  await context.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() !== "GET") { writes.push(request.method() + " " + url.pathname); await route.abort("blockedbyclient"); return; }
    if (url.pathname.endsWith("/auth/me")) return route.fulfill({ headers: ME_HEADERS, json: user });
    if (url.pathname.endsWith("/sales/81")) return route.fulfill({ json: noteSale() });
    if (url.pathname.endsWith("/warehouses")) return route.fulfill({ json: [{ id: 3, code: "SYN", name: "Almacén sintético", active: true, type: "MAIN_WAREHOUSE" }] });
    if (url.pathname.endsWith("/cash-registers/current")) return route.fulfill({ json: { id: 7, openedByUserId: user.id, openedAt: "2026-10-28T01:00:00Z", status: "OPEN", openingAmount: 0 } });
    const specific = answer?.(url.pathname);
    return route.fulfill({ json: specific ?? [] });
  });
  return writes;
}

const directives = (policy: string) => new Map(policy.split(";").map(part => part.trim().split(/\s+/)).filter(tokens => tokens[0]).map(([name, ...sources]) => [name, sources] as const));
const flush = (page: Page) => page.evaluate(() => 0); // a CDP round trip: earlier violation reports have been delivered when it returns

// --- Decoys: loopback origins that only record what reaches them ---------------------------------------------------------

const PIXEL_BASE64 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAHnOcQAAAAABJRU5ErkJggg==";
const PIXEL = Buffer.from(PIXEL_BASE64, "base64");
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Cross-Origin-Resource-Policy": "cross-origin" };

interface Decoy { origin: string; hits: Map<string, number>; close(): Promise<void> }

/** A decoy origin. It answers every probe path with a real, usable response and permissive CORS, and sends NO CSP. */
async function startDecoy(workerBody: string, probe: (url: URL) => string): Promise<Decoy> {
  const hits = new Map<string, number>();
  const server: Server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://decoy.invalid");
    hits.set(url.pathname, (hits.get(url.pathname) ?? 0) + 1);
    const send = (type: string, body: string | Buffer) => response.writeHead(200, { "Content-Type": type, "Cache-Control": "no-store", ...CORS }).end(body);
    switch (url.pathname) {
      case "/s/script.js": return send("text/javascript", "window.__cross = true;");
      case "/s/module.js": return send("text/javascript", "export default 1;");
      case "/s/pixel.png": case "/s/css-bg.png": return send("image/png", PIXEL);
      case "/s/style.css": return send("text/css", "body { --probe: 1; }");
      case "/s/font.woff2": return send("font/woff2", Buffer.alloc(64));
      case "/s/frame.html": case "/s/object.html": case "/s/embed.html": case "/s/form": return send("text/html", "<!doctype html><title>decoy</title><p>decoy</p>");
      case "/worker.js": return send("text/javascript", workerBody);
      case "/probe.js": return send("text/javascript", probe(url));
      case "/control.html": return send("text/html", `<!doctype html><meta charset="utf-8"><title>control</title><body><script src="/probe.js${url.search}"></script></body>`);
      case "/framer.html": return send("text/html", `<!doctype html><meta charset="utf-8"><title>framer</title><body><iframe id="victim" src="${(url.searchParams.get("src") ?? "").replace(/[^\w:/.?&=%-]/g, "")}"></iframe></body>`);
      default: return send("application/json", "{}");
    }
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { origin: "http://127.0.0.1:" + port, hits, close: () => new Promise<void>(resolve => { server.closeAllConnections(); server.close(() => resolve()); }) };
}

// Worker that proves it ran by answering the page.
const WORKER_BODY = "postMessage('ran');";

/**
 * The stimuli. Each runs in a page whose only privilege is "a script of this origin runs" (what XSS gives). In-page results are
 * `ran` (the effect happened), `blocked` (the browser refused it) or `attempted` (the effect is only visible at the decoy).
 */
const probeSource = (caseName: string, target: string, workerUrl: string) => `(() => {
  "use strict";
  const T = ${JSON.stringify(target)}, C = ${JSON.stringify(caseName)}, W = ${JSON.stringify(workerUrl)};
  const state = window.__probe = { case: C, result: "pending", done: false };
  const loaded = element => new Promise(resolve => { element.onload = () => resolve("ran"); element.onerror = () => resolve("blocked"); });
  const worker = url => new Promise(resolve => {
    const timer = setTimeout(() => resolve("timeout"), 4000);
    try { const w = new Worker(url); w.onmessage = event => { clearTimeout(timer); resolve(event.data); }; w.onerror = () => { clearTimeout(timer); resolve("blocked"); }; }
    catch { clearTimeout(timer); resolve("blocked"); }
  });
  const cases = {
    eval: async () => { try { return eval("1 + 1") === 2 ? "ran" : "odd"; } catch { return "blocked"; } },
    newFunction: async () => { try { return new Function("return 7")() === 7 ? "ran" : "odd"; } catch { return "blocked"; } },
    timerString: async () => {
      window.__timer = false;
      try { setTimeout("window.__timer = true", 0); } catch { return "blocked"; }
      await new Promise(resolve => setTimeout(resolve, 30));
      return window.__timer ? "ran" : "blocked";
    },
    wasm: async () => { try { await WebAssembly.compile(new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0])); return "ran"; } catch { return "blocked"; } },
    inlineScript: async () => {
      window.__inline = false;
      const script = document.createElement("script"); script.textContent = "window.__inline = true"; document.body.appendChild(script);
      return window.__inline ? "ran" : "blocked";
    },
    inlineHandler: async () => {
      window.__handler = false;
      const button = document.createElement("button"); button.setAttribute("onclick", "window.__handler = true"); document.body.appendChild(button); button.click();
      return window.__handler ? "ran" : "blocked";
    },
    crossScript: async () => {
      window.__cross = false;
      const script = document.createElement("script"); script.src = T + "/s/script.js";
      const outcome = loaded(script); document.head.appendChild(script);
      return (await outcome) === "ran" && window.__cross ? "ran" : "blocked";
    },
    blobScript: async () => {
      window.__blobScript = false;
      const script = document.createElement("script"); script.src = URL.createObjectURL(new Blob(["window.__blobScript = true"], { type: "text/javascript" }));
      const outcome = loaded(script); document.head.appendChild(script);
      return (await outcome) === "ran" && window.__blobScript ? "ran" : "blocked";
    },
    dataScript: async () => {
      window.__dataScript = false;
      const script = document.createElement("script"); script.src = "data:text/javascript,window.__dataScript%20%3D%20true";
      const outcome = loaded(script); document.head.appendChild(script);
      return (await outcome) === "ran" && window.__dataScript ? "ran" : "blocked";
    },
    dataImage: async () => { const image = new Image(); const outcome = loaded(image); image.src = "data:image/png;base64,${PIXEL_BASE64}"; return outcome; },
    dynamicImport: async () => { try { await import(T + "/s/module.js"); return "ran"; } catch { return "blocked"; } },
    crossImage: async () => { const image = new Image(); const outcome = loaded(image); image.src = T + "/s/pixel.png"; return outcome; },
    cssBackground: async () => {
      const box = document.createElement("div"); box.style.width = "10px"; box.style.height = "10px";
      box.style.backgroundImage = "url(" + T + "/s/css-bg.png)"; document.body.appendChild(box); return "attempted";
    },
    fetch: async () => { try { const response = await fetch(T + "/s/fetch", { mode: "cors" }); return response.ok ? "ran" : "odd"; } catch { return "blocked"; } },
    beacon: async () => { navigator.sendBeacon(T + "/s/beacon", "x"); return "attempted"; },
    crossIframe: async () => { const frame = document.createElement("iframe"); frame.src = T + "/s/frame.html"; document.body.appendChild(frame); return "attempted"; },
    form: async () => {
      const sink = document.createElement("iframe"); sink.name = "probe-sink"; document.body.appendChild(sink);
      const form = document.createElement("form"); form.method = "post"; form.action = T + "/s/form"; form.target = "probe-sink";
      document.body.appendChild(form); form.submit(); return "attempted";
    },
    object: async () => { const object = document.createElement("object"); object.data = T + "/s/object.html"; object.type = "text/html"; document.body.appendChild(object); return "attempted"; },
    embed: async () => { const embed = document.createElement("embed"); embed.src = T + "/s/embed.html"; embed.type = "text/html"; document.body.appendChild(embed); return "attempted"; },
    base: async () => {
      const base = document.createElement("base"); base.href = T + "/s/base/"; document.head.appendChild(base);
      const changed = document.baseURI.startsWith(T); base.remove(); return changed ? "ran" : "blocked";
    },
    workerSame: async () => worker(W),
    workerBlob: async () => worker(URL.createObjectURL(new Blob(["postMessage('ran');"], { type: "text/javascript" }))),
    workerData: async () => worker("data:text/javascript,postMessage('ran')"),
    stylesheet: async () => { const link = document.createElement("link"); link.rel = "stylesheet"; link.href = T + "/s/style.css"; document.head.appendChild(link); return "attempted"; },
    font: async () => { try { await new FontFace("probe", "url(" + T + "/s/font.woff2)").load(); } catch { /* an unusable font file is fine: the request is what matters */ } return "attempted"; },
  };
  cases[C]().then(result => { state.result = result; state.done = true; }, () => { state.result = "error"; state.done = true; });
})();`;

interface Stimulus {
  name: string;
  /** Directive that reports the block (`effectiveDirective`) in the document; absent when nothing is reported there. */
  directive?: string;
  /** Other directives the browser reports for the same stimulus (the submission target frame is refused as well). */
  alsoReports?: readonly string[];
  /** Path the decoy receives when nothing blocks the request (absent for effects that never leave the page). */
  path?: string;
  /** What the control page must show: the in-page effect, or `attempted` when only the decoy can tell. */
  control: "ran" | "attempted";
}

const STIMULI: readonly Stimulus[] = [
  { name: "eval", directive: "script-src", control: "ran" },
  { name: "newFunction", directive: "script-src", control: "ran" },
  { name: "timerString", directive: "script-src", control: "ran" },
  { name: "wasm", directive: "script-src", control: "ran" },
  { name: "inlineScript", directive: "script-src-elem", control: "ran" },
  { name: "inlineHandler", directive: "script-src-attr", control: "ran" },
  { name: "crossScript", directive: "script-src-elem", path: "/s/script.js", control: "ran" },
  { name: "blobScript", directive: "script-src-elem", control: "ran" },
  { name: "dataScript", directive: "script-src-elem", control: "ran" },
  { name: "dynamicImport", directive: "script-src-elem", path: "/s/module.js", control: "ran" },
  { name: "dataImage", directive: "img-src", control: "ran" },
  { name: "crossImage", directive: "img-src", path: "/s/pixel.png", control: "ran" },
  { name: "cssBackground", directive: "img-src", path: "/s/css-bg.png", control: "attempted" },
  { name: "fetch", directive: "connect-src", path: "/s/fetch", control: "ran" },
  { name: "beacon", directive: "connect-src", path: "/s/beacon", control: "attempted" },
  { name: "crossIframe", directive: "frame-src", path: "/s/frame.html", control: "attempted" },
  { name: "form", directive: "form-action", alsoReports: ["frame-src"], path: "/s/form", control: "attempted" },
  { name: "object", directive: "object-src", path: "/s/object.html", control: "attempted" },
  { name: "embed", directive: "object-src", path: "/s/embed.html", control: "attempted" },
  { name: "base", directive: "base-uri", control: "ran" },
  { name: "workerSame", directive: "worker-src", control: "ran" },
  // The three ways a worker can start (same origin file, Blob, data: URL). A cross-origin worker script is refused by every browser with or
  // without a policy, so it cannot be proven effective in the control and is not a stimulus.
  { name: "workerBlob", directive: "worker-src", control: "ran" },
  { name: "workerData", directive: "worker-src", control: "ran" },
  { name: "stylesheet", directive: "style-src-elem", path: "/s/style.css", control: "attempted" },
  { name: "font", directive: "font-src", path: "/s/font.woff2", control: "attempted" },
];

let attacker: Decoy;      // receives what the policy must keep from leaving the page
let controlHost: Decoy;   // hosts the control pages and the framing page, without any CSP
let currentCase = "";

test.beforeAll(async () => {
  attacker = await startDecoy(WORKER_BODY, () => "");
  controlHost = await startDecoy(WORKER_BODY, url => probeSource(url.searchParams.get("case") ?? "", attacker.origin, "/worker.js"));
});
test.afterAll(async () => { await Promise.all([attacker?.close(), controlHost?.close()]); });

const probeResult = (page: Page) => page.evaluate(() => (window as unknown as { __probe: { result: string; done: boolean } }).__probe);
const probeDone = (page: Page) => page.waitForFunction(() => (window as unknown as { __probe?: { done: boolean } }).__probe?.done === true);

// --- 1. The shell under the real policy ------------------------------------------------------------------------------------

test("SEC-HEADERS-1 the production shell is served under the enforced policy and the global stylesheet applies", async ({ page, context }) => {
  const violations = await recordViolations(context);
  const errors = collectPageErrors(context);
  // No session yet: the bootstrap read is answered 401 in the browser, nothing reaches the server.
  await context.route("**/api/**", route => route.fulfill({ status: 401, json: { message: "Synthetic" } }));
  const response = await page.goto("/login");
  const headers = response!.headers();
  const policy = directives(headers["content-security-policy"]!);
  expect(policy.get("default-src")).toEqual(["'none'"]);
  expect(policy.get("script-src")).toEqual(["'self'"]);
  expect(policy.get("script-src-attr")).toEqual(["'none'"]);
  expect(policy.get("object-src")).toEqual(["'none'"]);
  expect(policy.get("worker-src")).toEqual(["'none'"]);
  expect(policy.get("frame-ancestors")).toEqual(["'none'"]);
  expect(policy.get("connect-src")).toEqual(["'self'", "blob:"]);
  expect(policy.get("frame-src")).toEqual(["blob:"]);
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("same-origin");
  expect(headers["permissions-policy"]).toContain("camera=()");
  expect(headers["strict-transport-security"]).toBeUndefined();

  await expect(page.locator("form")).toBeVisible();
  // The external stylesheet is the one applying (critical CSS is not inlined: inline handlers are forbidden).
  const sheets = await page.evaluate(() => [...document.styleSheets].filter(sheet => sheet.href).map(sheet => ({ path: new URL(sheet.href!).pathname, rules: sheet.cssRules.length })));
  expect(sheets.some(sheet => /^\/styles-[A-Z0-9]+\.css$/.test(sheet.path) && sheet.rules > 20)).toBe(true);
  const shell = await (await page.request.get("/index.html")).text();
  expect(shell).not.toMatch(/<style[\s>]|\sonload=|\sonerror=/i);
  expect(shell.match(/<script\b[^>]*>/g)!.every(tag => /\ssrc="[^"]+"/.test(tag))).toBe(true);
  await flush(page);
  expect(violations).toEqual([]);
  expect(errors).toEqual([]);
});

// --- 2. Login, dashboard and logout in both themes -----------------------------------------------------------------------------

for (const theme of ["light", "dark"] as const) {
  test(`SEC-HEADERS-1 login, dashboard and logout run without CSP violations in the ${theme} theme`, async ({ page, context }) => {
    const violations = await recordViolations(context);
    const errors = collectPageErrors(context);
    await context.addInitScript(t => localStorage.setItem("erp_pos_theme", t), theme);
    const writes: string[] = [];
    await context.route("**/api/v1/**", async route => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      if (pathname === "/api/v1/auth/login" && request.method() === "POST") return route.fulfill({ json: sessionState("synthetic-csp-binding") });
      if (pathname === "/api/v1/auth/logout" && request.method() === "POST") return route.fulfill({ status: 204, headers: { "cache-control": "no-store" } });
      if (pathname === "/api/v1/auth/me") return route.fulfill({ headers: ME_HEADERS, json: user });
      if (request.method() !== "GET") writes.push(request.method() + " " + pathname);
      return route.fulfill({ json: [] });
    });
    await page.goto("/login");
    await page.locator("[formcontrolname=usernameOrEmail]").fill("synthetic-csp");
    await page.locator("[formcontrolname=password]").fill("synthetic-only");
    await page.getByRole("button", { name: "Ingresar" }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator("app-dashboard")).toBeVisible();
    await expect(page.locator("body")).toHaveAttribute("data-theme", theme);
    // Both themes paint through the external stylesheet and the component styles (style-src 'self' 'unsafe-inline').
    const painted = await page.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(painted).not.toBe("rgba(0, 0, 0, 0)");
    await page.getByRole("button", { name: /Abrir menú de usuario/ }).click();
    await page.getByRole("menuitem", { name: "Cerrar sesion", exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await flush(page);
    expect(violations).toEqual([]);
    expect(errors).toEqual([]);
    expect(writes).toEqual([]);
  });
}

// --- 3. Every route -----------------------------------------------------------------------------------------------------------

const ROUTES = [
  "/dashboard", "/pos", "/caja", "/ventas", "/ventas/81", "/ventas/81/anular",
  "/catalogo", "/catalogo/productos", "/catalogo/productos/importar", "/catalogo/productos/nuevo", "/catalogo/productos/1/editar", "/catalogo/categorias", "/catalogo/unidades",
  "/ecommerce-admin", "/ecommerce-admin/perfiles", "/ecommerce-admin/perfiles/importar", "/ecommerce-admin/perfiles/imagenes/importar",
  "/ecommerce-admin/perfiles/imagenes/importar-zip", "/ecommerce-admin/marcas", "/ecommerce-admin/categorias", "/ecommerce-admin/perfiles/1",
  "/inventario", "/inventario/almacenes", "/inventario/stock", "/inventario/stock-inicial", "/inventario/ajustes", "/inventario/transferencias", "/inventario/kardex",
  "/compras", "/compras/proveedores", "/compras/ordenes", "/compras/ordenes/nueva", "/compras/ordenes/1", "/compras/ordenes/1/editar", "/compras/ordenes/1/recibir",
  "/cotizaciones", "/cotizaciones/nueva", "/cotizaciones/1", "/cotizaciones/1/editar", "/cotizaciones/1/convertir",
  "/facturacion", "/facturacion/configuracion", "/facturacion/series", "/facturacion/comprobantes", "/facturacion/comprobantes/1", "/facturacion/emitir/81",
  "/reportes", "/reportes/ventas", "/reportes/caja", "/reportes/stock-bajo", "/reportes/movimientos-inventario", "/reportes/compras",
  "/reportes/productos-mas-vendidos", "/reportes/cotizaciones", "/reportes/comprobantes",
  "/integraciones/eventos", "/integraciones/eventos/1", "/cuenta/sesiones", "/admin/test-data-cleanup/products",
];

/** Module index routes that redirect to their default child. Every other route must stay where it was requested. */
const DEFAULT_CHILD: Readonly<Record<string, string>> = {
  "/catalogo": "/catalogo/productos", "/ecommerce-admin": "/ecommerce-admin/perfiles", "/inventario": "/inventario/stock",
  "/compras": "/compras/ordenes", "/facturacion": "/facturacion/comprobantes",
};

test("SEC-HEADERS-1 every application route renders without CSP violations", async ({ page, context }) => {
  test.setTimeout(180_000);
  const violations = await recordViolations(context);
  const errors = collectPageErrors(context);
  await seedSession(context);
  const writes = await mockTransport(context);
  for (const route of ROUTES) {
    const cleanup = route === "/admin/test-data-cleanup/products";
    const fixture = process.env["FOCAL_CLEANUP_URL"];
    if (cleanup && (!fixture || !/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(fixture))) throw Error("QA_FIXTURE_REQUIRED");
    await page.goto(cleanup ? fixture + route : route);
    await expect(page.locator("app-layout"), route).toBeVisible();
    await expect(page, route).toHaveURL(new RegExp("^[^?#]*" + (DEFAULT_CHILD[route] ?? route).replace(/\//g, "\\/") + "$"));
    await flush(page);
  }
  expect(violations, "CSP violations while sweeping the routes").toEqual([]);
  expect(errors.filter(error => /EvalError|Content Security Policy|Refused to/i.test(error))).toEqual([]);
  expect(writes).toEqual([]);
});

test("SEC-HEADERS-1 the documented style exception works: static style attributes are applied", async ({ page, context }) => {
  const violations = await recordViolations(context);
  await seedSession(context);
  await mockTransport(context);
  await page.goto("/dashboard");
  await expect(page.locator("app-dashboard")).toBeVisible();
  // `style-src 'unsafe-inline'` is the one documented exception (Angular component styles and static style attributes).
  const width = await page.evaluate(() => {
    const holder = document.createElement("div");
    holder.innerHTML = '<table><colgroup><col style="width: 40px"></colgroup><tbody><tr><td>x</td></tr></tbody></table>';
    document.body.appendChild(holder);
    return holder.querySelector("col")!.style.width;
  });
  expect(width).toBe("40px");
  await flush(page);
  expect(violations, "a static style attribute is allowed").toEqual([]);
});

// --- 4. Internal note PDF: preview, open, print, download ------------------------------------------------------------------------

async function ready(page: Page) { await expect(page.getByRole("button", { name: "Descargar PDF", exact: true })).toBeEnabled({ timeout: 60_000 }); }

/** The native viewer is a child of the document that holds the PDF: proof that the PDF is really presented. */
/** The PDF viewer frame of a page or popup, once presented. */
async function viewerOf(page: Page) {
  await expect.poll(() => page.frames().some(frame => PDF_VIEWER_FRAME.test(frame.url())), { message: "the PDF viewer is presented", timeout: 20_000 }).toBe(true);
  return page.frames().find(frame => PDF_VIEWER_FRAME.test(frame.url()))!;
}

/**
 * What the viewer itself reports once PDFium has parsed the document: its page count and, for the preview frame, the title in its toolbar (from the
 * PDF metadata; a top-level window may still show the blob name there, so the windows are checked by page count). An iframe or a
 * `%PDF-` signature alone proves neither that the viewer opened the document nor that the document is whole.
 */
async function expectViewerPresents(frame: Page["mainFrame"] extends () => infer F ? F : never, pages: number, title?: string) {
  await expect.poll(() => frame.evaluate(() => {
    const find = (root: ParentNode, id: string): HTMLElement | null => {
      for (const element of Array.from(root.querySelectorAll("*"))) {
        if ((element as HTMLElement).id === id) return element as HTMLElement;
        const shadow = (element as HTMLElement).shadowRoot;
        const found = shadow ? find(shadow, id) : null;
        if (found) return found;
      }
      return null;
    };
    return { title: find(document, "title")?.textContent?.trim() ?? "", pages: find(document, "pagelength")?.textContent?.trim() ?? "" };
  }), { message: "the viewer parsed the document: page count" + (title ? " and title" : ""), timeout: 20_000 })
    .toEqual(expect.objectContaining({ pages: String(pages), ...(title ? { title } : {}) }));
}

const NOTE_FORMATS = [
  { id: "a4", label: "A4", profile: "a4" },
  { id: "ticket", label: "ticket", profile: "ticket80" },          // the "ticket" identity is the default 80 mm profile
  { id: "ticket58", label: "ticket 58 mm", profile: "ticket58" },
] as const;
const NOTE_TEXT = ["NOTA DE VENTA", "V-SYN-0081", "Artículo 001", "Artículo 003", "Subtotal S/ 160.25", "TOTAL S/ 150.00", "Gracias por tu compra."];

for (const { id, label, profile } of NOTE_FORMATS) {
  test(`SEC-HEADERS-1 internal note PDF preview, open, print and download work under the policy in ${label} format`, async ({ page, context }) => {
    test.setTimeout(120_000);
    const violations = await recordViolations(context);
    const workers = await trackWorkerAttempts(context);
    const errors = collectPageErrors(context);
    await seedSession(context);
    const writes = await mockTransport(context);
    const evidence = await mkdtemp(path.join(os.tmpdir(), "inktoy-sechdr-pdf-"));
    try {
      await page.goto("/ventas/81/nota");
      await ready(page);
      if (id !== "a4") { await page.getByLabel("Formato", { exact: true }).selectOption("ticket"); await ready(page); }
      if (id === "ticket58") { await page.getByLabel("Perfil de papel", { exact: true }).selectOption("ticket58"); await ready(page); }

      // Preview: the blob PDF in an iframe (frame-src blob:) is presented by the viewer (object-src 'none' does not get in the way).
      const preview = page.locator("iframe");
      await expect(preview).toBeVisible();
      await expect(preview).toHaveAttribute("src", /^blob:http:\/\/127\.0\.0\.1:\d+\/[0-9a-f-]+#toolbar=1&navpanes=0&view=Fit$/);

      // Download: a real PDF, inspected, not just signed: paper size of the profile, ONE image without alpha mask, and the decoded text.
      const downloading = page.waitForEvent("download");
      await page.getByRole("button", { name: "Descargar PDF", exact: true }).click();
      const download = await downloading;
      const file = path.join(evidence, "note.pdf");
      await download.saveAs(file);
      const bytes = await readFile(file);
      expect(bytes.length).toBeGreaterThan(1024);
      const inspection = assertNotePdf(inspectPdf(bytes), { profile, expectedText: profile === "a4" ? [...NOTE_TEXT, "REGISTRADA"] : NOTE_TEXT });

      // The viewer of the preview and of the windows presents the document: title from the PDF metadata (preview) and its page count.
      const title = "NOTA DE VENTA V-SYN-0081";
      await expectViewerPresents(await viewerOf(page), inspection.pages.length, title);

      // Open and print: a window (fetch of the blob needs connect-src blob:) that navigates to the blob and shows the viewer.
      for (const action of ["Abrir PDF ↗", "Imprimir"] as const) {
        const opened = context.waitForEvent("page");
        await page.getByRole("button", { name: action, exact: true }).click();
        const popup = await opened;
        await expect.poll(() => popup.url(), { message: action + " navigates the window to the PDF", timeout: 60_000 }).toMatch(/^blob:http:\/\/127\.0\.0\.1:\d+\//);
        await expectViewerPresents(await viewerOf(popup), inspection.pages.length);
        await popup.close();
        if (action === "Imprimir") await expect(page.getByText(/Impresión solicitada al visor/)).toBeVisible();
      }
      await flush(page);
      expect(workers, "the PDF flows create no Worker at all (worker-src 'none')").toEqual([]);
      expect(violations, "CSP violations in the internal note flows").toEqual([]);
      expect(errors).toEqual([]);
      expect(writes).toEqual([]);
    } finally {
      await rm(evidence, { recursive: true, force: true });
    }
  });
}

// --- 5. Negative controls -------------------------------------------------------------------------------------------------------

test("SEC-HEADERS-1 negative controls: every stimulus is effective without the policy", async ({ page, context }) => {
  test.setTimeout(120_000);
  const violations = await recordViolations(context);
  for (const stimulus of STIMULI) {
    attacker.hits.clear();
    violations.length = 0;
    const response = await page.goto(controlHost.origin + "/control.html?case=" + stimulus.name);
    expect(response!.headers()["content-security-policy"], "the control page has no policy").toBeUndefined();
    await probeDone(page);
    const { result } = await probeResult(page);
    expect(result, stimulus.name + ": the effect happens without the policy").toBe(stimulus.control);
    if (stimulus.path) await expect.poll(() => attacker.hits.get(stimulus.path!) ?? 0, { message: stimulus.name + ": the decoy receives the request", timeout: 10_000 }).toBeGreaterThan(0);
    expect(violations, stimulus.name + ": nothing reports a violation without a policy").toEqual([]);
  }
});

test("SEC-HEADERS-1 negative controls: the policy blocks every stimulus with the responsible directive and nothing reaches the decoy", async ({ page, context }) => {
  test.setTimeout(120_000);
  const violations = await recordViolations(context);
  // The policy under test is the exact header the server sends for the shell.
  const served = (await page.request.get("/index.html")).headers()["content-security-policy"]!;
  expect(served).toContain("script-src 'self'");
  await page.route("**/__csp-probe/**", async route => {
    const pathname = new URL(route.request().url()).pathname;
    if (pathname.endsWith("/host.html")) {
      return route.fulfill({ contentType: "text/html", headers: { "content-security-policy": served, "cache-control": "no-store" },
        body: '<!doctype html><meta charset="utf-8"><title>csp probe host</title><body><script src="/__csp-probe/probe.js"></script></body>' });
    }
    if (pathname.endsWith("/probe.js")) return route.fulfill({ contentType: "text/javascript", body: probeSource(currentCase, attacker.origin, "/__csp-probe/worker.js") });
    if (pathname.endsWith("/worker.js")) return route.fulfill({ contentType: "text/javascript", body: WORKER_BODY });
    return route.fulfill({ status: 404, body: "" });
  });
  for (const stimulus of STIMULI) {
    attacker.hits.clear();
    violations.length = 0;
    currentCase = stimulus.name;
    await page.goto("/__csp-probe/host.html");
    await probeDone(page);
    const { result } = await probeResult(page);
    expect(result, stimulus.name + ": the browser refuses the stimulus").toBe(stimulus.control === "ran" ? "blocked" : "attempted");
    if (stimulus.directive) await expect.poll(() => violations.map(v => v.directive), { message: stimulus.name + ": reported by " + stimulus.directive, timeout: 10_000 }).toContain(stimulus.directive);
    await flush(page);
    expect([...new Set(violations.map(v => v.directive))].sort(), stimulus.name + ": only the responsible directives report")
      .toEqual((stimulus.directive ? [stimulus.directive, ...(stimulus.alsoReports ?? [])] : []).sort());
    expect(violations.every(v => v.disposition === "enforce"), stimulus.name + ": enforced, not report-only").toBe(true);
    if (stimulus.path) expect(attacker.hits.get(stimulus.path) ?? 0, stimulus.name + ": nothing reaches the decoy").toBe(0);
    expect([...attacker.hits.keys()].filter(key => key.startsWith("/s/")), stimulus.name + ": no decoy path was touched").toEqual([]);
  }
});

test("SEC-HEADERS-1 the ERP cannot be framed by another origin while a page without protection can", async ({ page, context, baseURL }) => {
  const violations = await recordViolations(context);
  // Control: the decoy page embeds another decoy page: the embedding works.
  attacker.hits.clear();
  await page.goto(controlHost.origin + "/framer.html?src=" + encodeURIComponent(attacker.origin + "/s/frame.html"));
  await expect.poll(() => attacker.hits.get("/s/frame.html") ?? 0, { message: "control: the unprotected page is framed", timeout: 10_000 }).toBeGreaterThan(0);
  await expect.poll(() => page.frames().some(frame => frame.url() === attacker.origin + "/s/frame.html"), { timeout: 10_000 }).toBe(true);

  // The ERP shell answers with frame-ancestors 'none' and X-Frame-Options: DENY: the browser refuses to render it in a frame.
  const erp = new URL(baseURL!).origin;
  const framed = page.waitForResponse(response => response.url() === erp + "/login");
  await page.goto(controlHost.origin + "/framer.html?src=" + encodeURIComponent(erp + "/login"));
  const answer = await framed;
  expect(answer.headers()["x-frame-options"]).toBe("DENY");
  expect(answer.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  await expect.poll(() => page.frames().some(frame => frame !== page.mainFrame() && /^chrome-error:/.test(frame.url())), { message: "the framed ERP is replaced by the browser's error document", timeout: 10_000 }).toBe(true);
  expect(page.frames().some(frame => frame.url() === erp + "/login"), "the ERP login never renders inside the frame").toBe(false);
  expect(violations).toEqual([]);
});
