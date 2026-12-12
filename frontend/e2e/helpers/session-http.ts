import type { Page } from "@playwright/test";
import { requireIsolatedQa } from "../guards/environment.guard";

// SEC-SESSION-1D. Node-side requests to the attested QA application, made outside the browser guard and therefore bounded here
// by their own network frontier. They send Cookie/Origin/binding/CSRF as the browser would, but a Node request never proves how
// a browser stores, scopes or sends a cookie (that is only shown by the specs that use the real page). They exist for replay and
// negative checks. Values are synthetic, live in memory only and never reach an assertion message, a report or a storageState.
//
// Frontier (enforced for every request, in this order):
//  - the destination is fixed (QA_API); callers give a path, never a URL, and the effective URL is re-validated;
//  - GET only under /api/v1/, POST only to the three security endpoints (login, logout, credential/discard): this helper can
//    never perform a commercial write, and the attested backend filter still denies anything else;
//  - redirects are never followed and a 3xx answer is an error (no credential can travel to a second destination);
//  - RequestInit is not accepted: a caller cannot replace redirect, signal, dispatcher or credentials mode;
//  - Host/forwarding headers cannot be set, and an explicit session cannot be combined with hand-written credential headers.
// Deliberate negative requests (another Origin, a forged CSRF token, no binding) are expressed through `headers` without `session`.
const QA_API = "http://127.0.0.1:4201";
export const QA_PUBLIC_ORIGIN = "http://erp-qa.localhost:4201";
export const SESSION_COOKIE = "__Host-inktoy-qa-session";
const API_PREFIX = "/api/v1/";
const POST_PATHS: ReadonlySet<string> = new Set(["/api/v1/auth/login", "/api/v1/auth/logout", "/api/v1/auth/credential/discard"]);
const FORBIDDEN_HEADERS = /^(host|forwarded|x-forwarded-.*|x-real-ip|proxy-.*|connection|content-length|transfer-encoding|upgrade)$/i;
const CREDENTIAL_HEADERS = /^(cookie|x-inktoy-session|x-xsrf-token)$/i;

export interface QaSession { readonly cookie: string; readonly binding: string; readonly csrf: string; }
export interface QaInit { method?: "GET" | "POST"; body?: string; headers?: Record<string, string>; session?: QaSession; }

function target(base: string, path: string, method: string): URL {
  if (typeof path !== "string" || !path.startsWith(API_PREFIX) || /[\\\s#@\u0000-\u001f]|\/\/|\.\./.test(path)) throw new Error("QA_REQUEST_PATH_REJECTED");
  const url = new URL(path, base);
  if (url.origin !== new URL(base).origin || url.username || url.password || url.hash || !url.pathname.startsWith(API_PREFIX)) throw new Error("QA_REQUEST_TARGET_REJECTED");
  if (method === "POST" ? (url.search !== "" || !POST_PATHS.has(url.pathname)) : method !== "GET") throw new Error("QA_REQUEST_METHOD_REJECTED");
  return url;
}

/** The only fetch of this helper. `base` is a parameter solely so the frontier can be proven against a throw-away local server. */
export async function requestAt(base: string, path: string, init: QaInit = {}): Promise<Response> {
  requireIsolatedQa();
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(base)) throw new Error("QA_REQUEST_TARGET_REJECTED");
  const method = init.method ?? "GET";
  const url = target(base, path, method);
  const headers: Record<string, string> = { Origin: QA_PUBLIC_ORIGIN };
  for (const [name, value] of Object.entries(init.headers ?? {})) {
    if (FORBIDDEN_HEADERS.test(name)) throw new Error("QA_REQUEST_HEADER_REJECTED");
    if (init.session && CREDENTIAL_HEADERS.test(name)) throw new Error("QA_REQUEST_AMBIGUOUS_CREDENTIAL");
    headers[name] = value;
  }
  if (init.session) {
    const { cookie, binding, csrf } = init.session;
    headers["Cookie"] = `${SESSION_COOKIE}=${cookie}`;
    headers["X-Inktoy-Session"] = binding;
    if (method === "POST") {
      if (!csrf) throw new Error("QA_SESSION_INCOMPLETE");   // an incomplete session is never used for an ordinary unsafe request
      headers["X-XSRF-TOKEN"] = csrf;
    }
  }
  let response: Response;
  try {
    response = await fetch(url, { method, headers, ...(init.body === undefined ? {} : { body: init.body }),
      redirect: "manual", cache: "no-store", credentials: "omit", signal: AbortSignal.timeout(5000) });
  } catch {
    throw new Error("QA_REQUEST_FAILED");   // never the cause: it can carry the request URL
  }
  if ((response.status >= 300 && response.status < 400) || response.type === "opaqueredirect" || (response.url && new URL(response.url).origin !== url.origin)) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("QA_REDIRECT_REJECTED");
  }
  return response;
}

export const qaRequest = (path: string, init: QaInit = {}): Promise<Response> => requestAt(QA_API, path, init);

/** A real login; the credential is read from Set-Cookie and the body, never from storage. */
export async function qaLogin(username: string, password: string, extra: Record<string, unknown> = {}, cookie?: string): Promise<{ response: Response; session?: QaSession }> {
  const response = await qaRequest("/api/v1/auth/login", { method: "POST", headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: `${SESSION_COOKIE}=${cookie}` } : {}) },
    body: JSON.stringify({ usernameOrEmail: username, password, ...extra }) });
  if (response.status !== 200) return { response };
  const setCookie = response.headers.getSetCookie().find(value => value.startsWith(SESSION_COOKIE + "="));
  const body = await response.clone().json() as { bindingId?: string; csrfToken?: string };
  if (!setCookie || !body.bindingId || !body.csrfToken) throw new Error("QA_LOGIN_RESPONSE_INCOMPLETE");
  return { response, session: { cookie: setCookie.slice(SESSION_COOKIE.length + 1, setCookie.indexOf(";")), binding: body.bindingId, csrf: body.csrfToken } };
}

export async function requireSession(username: string, password: string): Promise<QaSession> {
  const { response, session } = await qaLogin(username, password);
  if (!session) throw new Error("QA_LOGIN_FAILED:" + response.status);
  return session;
}

/**
 * The session of the browser under test: the HttpOnly cookie from the context's jar, the binding from the (non secret) marker
 * `erp_pos_session:<hostname>` exactly as AuthService writes it (`{version:2,instanceId,binding}`) and the CSRF token from the
 * approved bootstrap `GET /auth/session`, which must name the same binding. Null when any part is missing or inconsistent.
 */
export async function browserSession(page: Page): Promise<QaSession | null> {
  const cookie = (await page.context().cookies(QA_PUBLIC_ORIGIN)).find(value => value.name === SESSION_COOKIE);
  const marker = await page.evaluate(() => localStorage.getItem("erp_pos_session:" + location.hostname));
  if (!cookie || !marker) return null;
  const binding = (JSON.parse(marker) as { binding?: unknown }).binding;
  if (typeof binding !== "string") return null;
  const state = await qaRequest("/api/v1/auth/session", { headers: { Cookie: `${SESSION_COOKIE}=${cookie.value}` } });
  if (state.status !== 200) return null;
  const body = await state.json() as { bindingId?: string; csrfToken?: string };
  return body.bindingId === binding && body.csrfToken ? { cookie: cookie.value, binding, csrf: body.csrfToken } : null;
}

export const status = async (path: string, session?: QaSession): Promise<number> => (await qaRequest(path, { session })).status;
