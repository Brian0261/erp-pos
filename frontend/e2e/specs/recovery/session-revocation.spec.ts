import { test, expect, Browser, Page } from "@playwright/test";
import { requireIsolatedQa } from "../../guards/environment.guard";
import {
  browserApi, CaseFixture, closeCheckoutIfOpen, DIAG, login, posCart, prepareBody, selectOperation, snapshot,
} from "../../helpers/recovery-commercial";

const ORIGIN = "http://erp-qa.localhost:4201";
const SESSIONS = "/api/v1/auth/sessions";
const REVOKE = SESSIONS + "/revoke";
const OTHERS = SESSIONS + "/revoke-others";
const CHANGE_PASSWORD = "/api/v1/auth/password/change";
const PREPARE = "/api/v1/sales/operations";
const ME = "/api/v1/auth/me";
const RECEIPTS = "/api/v1/auth/sensitive-actions/";
const qaPassphrase = () => {
  const value = process.env.E2E_QA_PASSWORD;
  if (!value) throw Error("QA_SESSION_SYNTHETIC_INPUT_REQUIRED");
  return value;
};

interface SessionRow { sessionRef: string; lastSeenAt: string }
interface SessionList { currentSession: SessionRow; otherSessions: SessionRow[]; complete: boolean }

function responseAt(page: Page, method: string, path: string) {
  return page.waitForResponse(r => new URL(r.url()).pathname === path && r.request().method() === method);
}

async function openSessions(page: Page): Promise<SessionList> {
  const read = responseAt(page, "GET", SESSIONS);
  await page.goto("/cuenta/sesiones");
  const response = await read;
  expect(response.status()).toBe(200);
  expect(await response.headerValue("set-cookie") === null).toBe(true);
  await expect(page.getByRole("heading", {name:"Sesión actual",exact:true})).toBeVisible();
  return response.json();
}

async function binding(page: Page): Promise<string> {
  return page.evaluate(() => JSON.parse(localStorage.getItem("erp_pos_session:" + location.hostname) ?? "{}").binding);
}

async function selectIndividual(page: Page, toClose: string, list: SessionList) {
  const ordinal = list.otherSessions.findIndex(row => row.sessionRef === toClose) + 1;
  expect(ordinal > 0).toBe(true);
  await page.getByRole("button", { name: new RegExp("^Cerrar Sesión " + ordinal + " ·") }).click();
  const dialog = page.getByRole("dialog", { name:"Cerrar otra sesión",exact:true });
  const reference = toClose.slice(0, 8).toUpperCase();
  expect((await dialog.innerText()).includes(reference)).toBe(true);
  return dialog;
}

async function submit(page: Page, methodPath: string, status: number, correct = true) {
  const result = responseAt(page, "POST", methodPath);
  const input = page.getByLabel("Contraseña actual");
  await input.fill(correct ? qaPassphrase() : crypto.randomUUID());
  await input.press("Enter");
  const response = await result;
  expect(response.status()).toBe(status);
  expect(Boolean(await response.headerValue("set-cookie"))).toBe(status === 200);
}

async function ownList(page: Page): Promise<SessionList> {
  const result = await browserApi(page, "GET", SESSIONS);
  expect(result.status).toBe(200);
  expect(result.body.complete).toBe(true);
  return result.body;
}

async function assertAdmission(page: Page, expected: number, actor?: string) {
  const result = await browserApi(page, "GET", ME);
  expect(result.status).toBe(expected);
  if (actor) expect(result.body?.id === actor).toBe(true);
}

test("SEC-SESSION-2 real remote revocation, receipt and durable POS continuity", async ({browser}) => {
  const run = requireIsolatedQa();
  const errors: string[] = [];
  const contexts: Awaited<ReturnType<Browser["newContext"]>>[] = [];
  const mutations: string[] = [];
  let lossForwarded = 0;

  async function tab() {
    const context = await browser.newContext({baseURL:ORIGIN,serviceWorkers:"block"});
    contexts.push(context);
    await context.route("**/*", async route => {
      const request = route.request();
      const url = new URL(request.url());
      const method = request.method();
      if (url.origin !== ORIGIN || (
        method !== "GET" && (method !== "POST" ||
          !["/api/v1/auth/login", REVOKE, OTHERS, PREPARE, CHANGE_PASSWORD].includes(url.pathname) || url.search !== "")
      )) {
        errors.push("QA_SESSION_UNEXPECTED_REQUEST");
        return route.abort();
      }
      if (method === "POST" && url.pathname !== "/api/v1/auth/login") mutations.push(url.pathname);
      return route.continue();
    });
    context.on("response", response => {
      if (new URL(response.url()).pathname.startsWith("/api/") &&
          (response.headers()["x-qa-run-id"] !== run || response.headers()["x-qa-recovery"] !== "enforced")) {
        errors.push("QA_SESSION_FOREIGN_BACKEND");
      }
    });
    const page = await context.newPage();
    page.on("pageerror",()=>errors.push("QA_SESSION_PAGE_ERROR"));
    return page;
  }

  try {
    const a = await tab();
    await a.goto("/login");
    const identity = await browserApi(a, "GET", DIAG);
    const f = identity.body?.sessionCase as CaseFixture;
    expect(identity.status).toBe(200);
    expect(identity.body.runId === run && identity.body.database === process.env.QA_DB_NAME
      && identity.body.systemId === process.env.QA_SYSTEM_ID && identity.body.proxyRunId === run
      && identity.body.markerMatched && identity.body.ready && identity.body.pid === 1
      && identity.body.filter === "recovery-enforced" && f.username === process.env.E2E_QA_USER + "_11").toBe(true);
    await login(a, f.username);
    const aRef = await binding(a);

    await test.step("Wrong password and individual revocation with independent browser contexts", async () => {
      const b = await tab();
      await login(b, f.username);
      const bRef = await binding(b);
      const rows = await openSessions(a);
      expect(rows.currentSession.sessionRef === aRef && aRef !== bRef && rows.otherSessions.length === 1).toBe(true);
      const dialog = await selectIndividual(a, bRef, rows);
      await submit(a, REVOKE, 422, false);
      await expect(dialog.getByRole("alert")).toContainText("contraseña");
      await expect(dialog.getByLabel("Contraseña actual")).toBeEmpty();
      await assertAdmission(a, 200, f.actor_id);
      await assertAdmission(b, 200, f.actor_id);

      await submit(a, REVOKE, 200);
      await expect(a.getByText("Solo tienes abierta esta sesión.")).toBeVisible();
      expect((await binding(a)) === aRef).toBe(false);
      await assertAdmission(a, 200, f.actor_id);
      await assertAdmission(b, 401);
      await b.reload();
      await expect(b).toHaveURL(/\/login$/);
      await expect(b.locator(".layout-shell")).toHaveCount(0);
    });

    await test.step("Collective confirmation refuses a new session and leaves the old group intact", async () => {
      const c = await tab();
      const d = await tab();
      await login(c, f.username);
      await login(d, f.username);
      const refs = [await binding(c), await binding(d)];
      const reviewed = await openSessions(a);
      expect(reviewed.otherSessions.length === 2 && refs.every(ref=>reviewed.otherSessions.some(row=>row.sessionRef===ref))).toBe(true);
      await a.getByRole("button", {name:"Cerrar las demás sesiones",exact:true}).click();
      await expect(a.getByRole("dialog")).toContainText("Se cerrarán 2 sesiones.");
      const newcomer = await tab();
      await login(newcomer, f.username);
      await submit(a, OTHERS, 409);
      await assertAdmission(c, 200, f.actor_id);
      await assertAdmission(d, 200, f.actor_id);
      await assertAdmission(newcomer, 200, f.actor_id);
      expect((await openSessions(a)).otherSessions.length).toBe(3);

      await a.getByRole("button", {name:"Cerrar las demás sesiones",exact:true}).click();
      await expect(a.getByRole("dialog")).toContainText("Se cerrarán 3 sesiones.");
      await submit(a, OTHERS, 200);
      await expect(a.getByText("Solo tienes abierta esta sesión.")).toBeVisible();
      await assertAdmission(a, 200, f.actor_id);
      for (const closed of [c,d,newcomer]) await assertAdmission(closed,401);
    });

    await test.step("Deny unapproved session routes, other fixtures and foreign target references", async () => {
      const other = await tab();
      await login(other, process.env.E2E_QA_USER + "_other");
      const otherRef = await binding(other);
      expect((await browserApi(a,"GET",SESSIONS+"?cursor="+otherRef)).status).toBe(405);
      expect((await browserApi(other,"GET",SESSIONS)).status).toBe(405);
      const refusal = await browserApi(a,"POST",REVOKE,{
        sessionRefs:[otherRef],actionId:crypto.randomUUID(),currentPassword:qaPassphrase(),
      });
      expect(refusal.status).toBe(403);
      await assertAdmission(other,200);
      await assertAdmission(a,200,f.actor_id);
    });

    await test.step("Lost response, inactive tab and exact durable prepared POS recovery", async () => {
      const b = await tab();
      await login(b, f.username);
      const modal = await posCart(b, f);
      await closeCheckoutIfOpen(b);
      await expect(modal).toHaveCount(0);
      const draft = () => b.evaluate(() => sessionStorage.getItem("erp_pos_sales_draft_v1"));
      const beforeDraft = await draft();
      expect(Boolean(beforeDraft && JSON.parse(beforeDraft).cart.length===1)).toBe(true);
      const body = prepareBody(f);
      const prepared = await browserApi(b, "POST", PREPARE, body);
      expect(prepared.status).toBe(201);
      const before = await snapshot(b, 11, body.operationId);
      expect(before.operation?.state === "PREPARED" && before.cash_id === f.cash_id && before.sales === 0
        && before.payments === 0 && before.movements === 0 && before.documents === 0).toBe(true);

      const bRef = await binding(b);
      const list = await openSessions(a);
      const originalLastSeen = list.otherSessions.find(row => row.sessionRef===bRef)?.lastSeenAt;
      expect(Boolean(originalLastSeen)).toBe(true);
      let verifies = 0;
      b.on("request", r=>{ if(new URL(r.url()).pathname===ME) verifies++; });
      const lifecycle = await b.context().newCDPSession(b);
      // Chromium headless emulates focus independently for each page. Drive the app's real activity handler at
      // the lifecycle edges, with an actual frozen Chromium page between them.
      await b.evaluate(() => window.dispatchEvent(new Event("blur")));
      await lifecycle.send("Page.setWebLifecycleState", {state:"frozen"});
      await a.bringToFront();
      expect((await ownList(a)).otherSessions.find(row => row.sessionRef===bRef)?.lastSeenAt===originalLastSeen).toBe(true);
      expect(verifies).toBe(0);

      await a.route("**/api/v1/auth/sessions/revoke", async route=>{
        if (route.request().method()!=="POST") return route.fallback();
        lossForwarded++;
        const response=await route.fetch({maxRedirects:0,maxRetries:0});
        const cookie = response.headers()["set-cookie"];
        if (response.status()!==200 || response.headers()["x-qa-run-id"]!==run || !cookie) {
          errors.push("QA_SESSION_COMMIT_RESPONSE_REJECTED");
          return route.abort("failed");
        }
        // The browser received the new cookie, but a gateway dropped the successful response body.
        await route.fulfill({ status:503, headers:{
          "set-cookie":cookie,"x-qa-run-id":run,"x-qa-recovery":"enforced","cache-control":"no-store",
        }, json:{code:"QA_SIMULATED_GATEWAY_UNCERTAIN"} });
      });
      await selectIndividual(a,bRef,list);
      const failed = responseAt(a, "POST", REVOKE);
      await a.getByLabel("Contraseña actual").fill(qaPassphrase());
      await a.getByLabel("Contraseña actual").press("Enter");
      expect((await failed).status()).toBe(503);
      await expect(a.getByText(/No pudimos confirmar el cambio/)).toBeVisible();
      await expect(a.locator(".layout-shell")).toHaveCount(0);
      await a.getByRole("button",{name:"Volver a iniciar sesión",exact:true}).click();
      await a.getByLabel("Usuario o Email").fill(f.username);
      await a.getByLabel("Password").fill(qaPassphrase());
      const recoveredLogin = responseAt(a, "POST", "/api/v1/auth/login");
      await a.getByRole("button",{name:"Ingresar",exact:true}).click();
      expect((await recoveredLogin).status()).toBe(200);
      await expect(a).toHaveURL(/\/dashboard$/);
      await openSessions(a);
      expect(lossForwarded).toBe(1);
      expect((await snapshot(a,11,body.operationId))).toEqual(before);

      const receipt = a.waitForResponse(r=>new URL(r.url()).pathname.startsWith(RECEIPTS));
      await a.getByRole("button", {name:"Verificar resultado",exact:true}).click();
      expect((await receipt).status()).toBe(200);
      await expect(a.getByText("Sesiones cerradas: 1.")).toBeVisible();
      expect(lossForwarded).toBe(1);
      expect(verifies).toBe(0);

      const resumed = responseAt(b,"GET",ME);
      await lifecycle.send("Page.setWebLifecycleState", {state:"active"});
      await b.bringToFront();
      await b.evaluate(() => window.dispatchEvent(new Event("focus")));
      expect((await resumed).status()).toBe(401);
      await expect(b).toHaveURL(/\/login$/);
      await expect(b.locator(".layout-shell")).toHaveCount(0);
      expect(verifies).toBe(1);
      expect((await draft())===beforeDraft).toBe(true);

      const recovered = await tab();
      await login(recovered, f.username);
      await assertAdmission(recovered,200,f.actor_id);
      await recovered.goto("/pos");
      await selectOperation(recovered,body.operationId);
      expect(await snapshot(recovered,11,body.operationId)).toEqual(before);

      const foreign = await tab();
      await login(foreign, process.env.E2E_QA_USER + "_other");
      expect((await browserApi(foreign,"GET",PREPARE+"/"+body.operationId)).status).toBe(404);

      const previousBinding = await binding(a);
      const nextPassword = "Frase sintética de recuperación " + crypto.randomUUID();
      await a.getByRole("button",{name:"Cambiar contraseña",exact:true}).click();
      await a.getByLabel("Contraseña actual",{exact:true}).fill(qaPassphrase());
      await a.getByLabel("Contraseña nueva",{exact:true}).fill(nextPassword);
      await a.getByLabel("Confirma la contraseña nueva",{exact:true}).fill(nextPassword);
      const changed = responseAt(a, "POST", CHANGE_PASSWORD);
      await a.getByRole("button",{name:"Guardar contraseña",exact:true}).click();
      const changeResponse = await changed;
      expect(changeResponse.status()).toBe(200);
      expect(Boolean(await changeResponse.headerValue("set-cookie"))).toBe(true);
      await expect(a.getByText("Contraseña actualizada. Las otras sesiones se cerraron.")).toBeVisible();
      expect((await binding(a)) === previousBinding).toBe(false);
      await assertAdmission(recovered,401);
      const freshlyAuthenticated = await tab();
      await login(freshlyAuthenticated,f.username,nextPassword);
      expect(await snapshot(freshlyAuthenticated,11,body.operationId)).toEqual(before);
      const freshBinding = await binding(freshlyAuthenticated);
      const overQuotaResponse = responseAt(freshlyAuthenticated, "POST", REVOKE);
      const overQuota = await browserApi(freshlyAuthenticated, "POST", REVOKE, {
        sessionRefs:[bRef], actionId:crypto.randomUUID(), currentPassword:nextPassword,
      });
      expect(overQuota.status).toBe(429);
      expect(overQuota.body?.code).toBe("SENSITIVE_VERIFICATION_THROTTLED");
      expect(Boolean(await (await overQuotaResponse).headerValue("set-cookie"))).toBe(false);
      expect((await binding(freshlyAuthenticated)) === freshBinding).toBe(true);
      await assertAdmission(freshlyAuthenticated,200,f.actor_id);
      expect(lossForwarded).toBe(1);
      expect(mutations).toEqual([REVOKE,REVOKE,OTHERS,OTHERS,REVOKE,PREPARE,CHANGE_PASSWORD,REVOKE]);
      // The lost-response route forwards exactly once with route.fetch and bypasses this context ledger.
      expect(errors).toEqual([]);
    });
  } finally {
    await Promise.all(contexts.map(context=>context.close()));
  }
});
