import { test as base, expect, Page, Locator, BrowserContext, Request as PlaywrightRequest } from "@playwright/test";
import { requireIsolatedQa } from "../guards/environment.guard";
import { browserSession, status as sessionStatus } from "./session-http";

export const DIAG="/api/v1/health/recovery-e2e";
export interface CaseFixture {username:string;actor_id:string;cash_id:number;product_id:number;product_name:string;warehouse_id:number;quote_id:number|null;}
export interface QaIdentity {runId:string;database:string;dbUser:string;systemId:string;markerMatched:boolean;filter:string;ready:boolean;pid:number;proxyRunId:string;
  cases:CaseFixture[];adminCloseCase:CaseFixture;series:Array<{id:number;document_type:string;series:string;current_number:number}>;}
export type Snapshot={runId:string;cash_id:number;cash_status:string;expected_cash_amount:number|null;counted_amount:number|null;difference_amount:number|null;
  close_mode:string|null;close_reason:string|null;closed_by_username:string|null;sales:number;payments:number;paid:number;cash_change:number;
  movements:number;movement_quantity:number;stock:number;documents:number;quote_sale_id:number|null;operation?:Record<string,any>|null};
// SEC-SESSION-1C revocation accounting. Two flows can emit the exact logout POST (the user menu and the replacement of a stored
// session), so it is counted apart from commercial writes (`posts` excludes it and its exact assertions are untouched) and a
// revocation is accepted only when a scenario claims it first (`logout(page)` below). Anything else is aborted and flagged.
// The ledger lives in memory only: the binding of the closed session is compared there and neither it nor the credential ever reaches a
// report, an artifact or an assertion message (SEC-SESSION-1D: the credential is an HttpOnly cookie, the binding is not a secret).
export interface Revocation{binding:string|null;status:number|null;request:PlaywrightRequest;}
export interface RevocationLedger{expected:number;claimed:number;observed:Revocation[];}
const ledgers=new WeakMap<BrowserContext,RevocationLedger>();
export function revocationLedger(context:BrowserContext):RevocationLedger{
  let ledger=ledgers.get(context);if(!ledger){ledger={expected:0,claimed:0,observed:[]};ledgers.set(context,ledger);}return ledger;
}
export function expectRevocations(page:Page,count:number){
  const ledger=revocationLedger(page.context());
  expect(ledger.observed.length).toBe(count);expect(ledger.claimed).toBe(count);expect(ledger.expected).toBe(0);
  expect(ledger.observed.every(entry=>entry.status===204)).toBe(true);
}
export async function guardContext(context:BrowserContext,violations:string[],pageErrors:string[]){
  const runId=requireIsolatedQa();
  await context.route("**/*",async route=>{
    const url=new URL(route.request().url()),method=route.request().method();
    if(url.origin!=="http://erp-qa.localhost:4201"){violations.push("EXTERNAL_REQUEST");return route.abort();}
    if(url.pathname.startsWith("/api/")&&!["GET","POST"].includes(method)){violations.push("UNAPPROVED_METHOD");return route.abort();}
    if(method==="POST"&&url.pathname==="/api/v1/auth/logout"){
      const exact=!/[?#]/.test(route.request().url())&&!url.username&&!url.password,ledger=revocationLedger(context);
      if(!exact||ledger.expected<=0){violations.push(exact?"UNEXPECTED_REVOCATION":"UNAPPROVED_POST");return route.abort();}
      ledger.expected--;ledger.observed.push({binding:route.request().headers()["x-inktoy-session"]??null,status:null,request:route.request()});
      return route.continue();
    }
    if(method==="POST"&&!(["/api/v1/auth/login","/api/v1/sales","/api/v1/sales/operations"].includes(url.pathname)
      ||/^\/api\/v1\/sales\/operations\/[0-9a-f-]{36}\/cancel$/i.test(url.pathname)
      ||/^\/api\/v1\/billing\/documents\/from-sale\/\d+$/.test(url.pathname)
      ||/^\/api\/v1\/quotes\/\d+\/convert-to-sale$/.test(url.pathname)
      ||/^\/api\/v1\/cash-registers\/\d+\/close$/.test(url.pathname)
      ||(/^\/api\/v1\/cash-registers\/\d+\/administrative-close$/.test(url.pathname)&&!url.search))){violations.push("UNAPPROVED_POST");return route.abort();}
    return route.continue();
  });
  context.on("response",r=>{const entry=revocationLedger(context).observed.find(value=>value.request===r.request());if(entry)entry.status=r.status();
    if(new URL(r.url()).pathname.startsWith("/api/")&&(r.headers()["x-qa-run-id"]!==runId||r.headers()["x-qa-recovery"]!=="enforced"))violations.push("FOREIGN_BACKEND");});
  context.on("page",p=>p.on("pageerror",()=>pageErrors.push("BROWSER_PAGE_ERROR")));
  for(const p of context.pages())p.on("pageerror",()=>pageErrors.push("BROWSER_PAGE_ERROR"));
}
export const test=base.extend<{qa:QaIdentity;posts:Array<{path:string;operationId:string|null}>}>({
  qa:async({page,context},use,testInfo)=>{
    const runId=requireIsolatedQa(),violations:string[]=[],pageErrors:string[]=[];
    await guardContext(context,violations,pageErrors);
    await page.goto("/login");
    const response=await browserApi(page,"GET",DIAG);expect(response.status).toBe(200);const qa=response.body as QaIdentity;
    expect(qa.runId).toBe(runId);expect(qa.database).toBe(process.env.QA_DB_NAME);expect(qa.dbUser).toBe(qa.database);
    expect(qa.systemId).toBe(process.env.QA_SYSTEM_ID);expect(qa.markerMatched).toBe(true);expect(qa.ready).toBe(true);
    expect(qa.filter).toBe("recovery-enforced");expect(qa.proxyRunId).toBe(runId);expect(qa.pid).toBe(1);expect(qa.cases).toHaveLength(10);
    await use(qa);
    const ledger=revocationLedger(context);if(ledger.expected!==0||ledger.observed.length!==ledger.claimed)violations.push("REVOCATION_ACCOUNTING_MISMATCH");
    if(testInfo.status!==testInfo.expectedStatus&&!page.isClosed()&&!page.url().includes("/login"))await page.screenshot({path:`/qa-run/screenshots/failure-${testInfo.testId.replace(/[^a-z0-9]/gi,"_")}.png`}).catch(()=>{});
    expect(violations).toEqual([]);expect(pageErrors).toEqual([]);
  },
  posts:async({page},use)=>{const values:Array<{path:string;operationId:string|null}>=[];page.on("request",request=>{
    const path=new URL(request.url()).pathname;if(request.method()!=="POST"||path==="/api/v1/auth/login"||path==="/api/v1/auth/logout")return;
    let id=null;try{id=request.postDataJSON()?.operationId??null;}catch{}
    values.push({path,operationId:id});});await use(values);},
});
export {expect};
export function fixture(qa:QaIdentity,n:number):CaseFixture {const row=qa.cases.find(r=>r.username===`${process.env.E2E_QA_USER}_${n}`);if(!row)throw Error("QA_CASE_MISSING");return row;}
export async function browserApi(page:Page,method:string,path:string,body?:unknown):Promise<{status:number;body:any;noStore:string|null}>{
  return page.evaluate(async({method,path,body})=>{
    if(!path.startsWith("/api/"))throw Error("QA_RELATIVE_API_REQUIRED");
    // SEC-SESSION-1D: the credential is the HttpOnly cookie (sent by the browser); the page only supplies the binding of its marker
    // and, for an unsafe method, the CSRF token the server derives for that credential (read from the verified profile).
    const headers:Record<string,string>={"Content-Type":"application/json"};
    const raw=localStorage.getItem("erp_pos_session:"+location.hostname);
    if(raw){
      const record:{version?:unknown;binding?:unknown}=JSON.parse(raw);
      if(record.version!==2||typeof record.binding!=="string"||!/^[0-9a-f-]{36}$/i.test(record.binding))throw Error("QA_SESSION_RECORD_INVALID");
      headers["X-Inktoy-Session"]=record.binding;
      if(method!=="GET"){
        // The CSRF token comes from the approved bootstrap (cookie sent by the browser); it must name the same binding.
        const state=await fetch("/api/v1/auth/session");const session:{bindingId?:string;csrfToken?:string}=state.status===200?await state.json():{};
        if(session.bindingId!==record.binding||!session.csrfToken)throw Error("QA_CSRF_UNAVAILABLE");
        headers["X-XSRF-TOKEN"]=session.csrfToken;
      }
    }
    const response=await fetch(path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
    return {status:response.status,body:await response.json(),noStore:response.headers.get("cache-control")};
  },{method,path,body});
}
export async function login(page:Page,username:string,password=process.env.E2E_QA_PASSWORD!){
  await page.goto("/login");await page.getByLabel("Usuario o Email").fill(username);await page.getByLabel("Password").fill(password);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/v1/auth/login");await page.getByRole("button",{name:"Ingresar",exact:true}).click();
  expect((await response).status()).toBe(200);await expect(page).toHaveURL(/\/dashboard$/);
}
// SEC-SESSION-1C: closing the session revokes it on the real backend. The helper proves it: the exact POST answers 204 with
// no-store and the closed credential is then rejected by the real admission (a protected-path replay never reaches commercial state).
export async function logout(page:Page){
  const closed=await browserSession(page);
  expect(closed).not.toBeNull();expect(await sessionStatus("/api/v1/auth/me",closed!)).toBe(200);
  const ledger=revocationLedger(page.context()),before=ledger.observed.length;ledger.expected++;
  const revocation=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/v1/auth/logout"&&r.request().method()==="POST");
  await page.getByRole("button",{name:/Abrir menú de usuario/}).click();await page.getByRole("menuitem",{name:"Cerrar sesion",exact:true}).click();
  const response=await revocation;expect(response.status()).toBe(204);
  // Exactly one revocation for this close, made with the binding of the session that was closed (booleans: nothing printed).
  expect(ledger.observed.length).toBe(before+1);expect(ledger.observed[before].binding===closed!.binding).toBe(true);
  expect(ledger.observed[before].status).toBe(204);ledger.claimed++;
  // RecoveryQaFilter pre-sets no-store on every response, so this backend may repeat the directive; nothing weaker passes.
  expect(response.headers()["cache-control"]).toMatch(/^no-store(, no-store)?$/);
  await expect(page).toHaveURL(/\/login$/);
  // The browser no longer holds the cookie: the replay presents the closed credential itself, as a stolen copy would.
  expect(await sessionStatus("/api/v1/auth/me",closed!)).toBe(401);
}
export async function snapshot(page:Page,n:number,id?:string):Promise<Snapshot>{
  const response=await browserApi(page,"GET",DIAG+`/snapshot?case=${n}`+(id?`&operationId=${encodeURIComponent(id)}`:""));expect(response.status).toBe(200);
  expect(response.body.runId).toBe(process.env.QA_RUN_ID);return response.body;
}
export function prepareBody(f:CaseFixture,id=crypto.randomUUID()){
  return {protocolVersion:1,origin:"POS",operationId:id,command:{warehouseId:f.warehouse_id,operationId:id,confirmedTotal:10,
    items:[{productId:f.product_id,quantity:1,discountAmount:0,confirmedUnitPrice:10}],payments:[{paymentMethod:"CASH",amount:10,reference:null}]},
    quoteId:null,quoteCommand:null,receiptIntent:{receiptType:"TICKET",payload:null}};
}
export async function posCart(page:Page,f:CaseFixture,quantity=1){
  await page.goto("/pos");await expect(page.getByRole("heading",{name:"Punto de venta",exact:true})).toBeVisible();
  const warehouse=page.getByRole("combobox",{name:/^Almacén de salida/});
  await expect(warehouse.locator("option")).toHaveCount(2);
  await expect(warehouse).toHaveValue(new RegExp(`: ${f.warehouse_id}$`));
  const cashStatus=page.locator('.pos-utility-header .pos-context > strong');
  await expect(cashStatus).toBeVisible();await expect(cashStatus).toHaveAttribute('data-state','open');
  await expect(cashStatus).toContainText('Caja abierta');await expect(cashStatus).toContainText(`Sesión #${f.cash_id}`);
  const search=page.getByLabel("Buscar producto por nombre, SKU o código");await search.fill(f.product_name);
  const response=page.waitForResponse(r=>new URL(r.url()).pathname==="/api/v1/pos/products/search");
  await page.getByRole("button",{name:"Buscar",exact:true}).click();expect((await response).status()).toBe(200);
  const product=page.getByRole("article").filter({has:page.getByRole("heading",{name:f.product_name,exact:true})});
  await expect(product).toBeVisible();await product.getByRole("button",{name:"Agregar",exact:true}).click();
  await expect(page.getByLabel("Cantidad del producto")).toHaveValue("1");
  if(quantity!==1)await page.getByLabel("Cantidad del producto").fill(String(quantity));
  await page.getByRole("button",{name:"COBRAR",exact:true}).click();const modal=page.getByRole("dialog",{name:"Cobrar venta",exact:true});
  await expect(modal).toBeVisible();await expect(modal.getByRole("button",{name:"Cerrar",exact:true})).toBeFocused();
  await modal.getByLabel("Monto *",{exact:true}).fill(String(quantity*10));return modal;
}
export async function confirmSale(page:Page,modal:Locator,double=false){
  const action=modal.getByRole('button',{name:'Confirmar venta',exact:true});await expect(action).toBeEnabled();
  await expect(page.getByRole('dialog',{name:'Confirmar venta',exact:true})).toHaveCount(0);
  if(double)await action.dblclick();else await action.click();
}
export async function closeCheckoutIfOpen(page:Page){const modal=page.getByRole("dialog",{name:"Cobrar venta",exact:true});if(await modal.isVisible())await modal.getByRole("button",{name:"Cerrar",exact:true}).click();}
export async function openRecovery(page:Page){
  const toggle=page.locator('app-sale-operation-recovery > button');
  await expect(toggle).toBeVisible();if(await toggle.getAttribute("aria-expanded")==="false")await toggle.click();
  const panel=page.getByRole("region",{name:"Mis operaciones comerciales"});await expect(panel).toBeVisible();
  const back=panel.getByRole('button',{name:'Volver a operaciones',exact:true});if(await back.count())await back.click();
  if(await panel.getByLabel('Filtrar operaciones',{exact:true}).inputValue()!=='')await panel.getByLabel('Filtrar operaciones',{exact:true}).selectOption('');
  else if(await panel.getByRole('button',{name:'Actualizar',exact:true}).count())await panel.getByRole('button',{name:'Actualizar',exact:true}).click();
  return panel;
}
export async function selectOperation(page:Page,id:string){const panel=await openRecovery(page);
  await panel.locator(`.recovery-list li[data-operation-id="${id}"]`).getByRole('button').click();
  const detail=panel.locator(`.recovery-detail[data-operation-id="${id}"]`);await expect(detail).toBeVisible();
  await detail.getByText(/^(Detalles técnicos|Referencias para soporte)$/).click();await expect(detail.getByText(`Operación: ${id}`,{exact:true})).toBeVisible();return panel;}
export async function screenshot(page:Page,name:string,fullPage=true){if(page.url().includes("/login"))throw Error("QA_LOGIN_SCREENSHOT_FORBIDDEN");await page.screenshot({path:`/qa-run/screenshots/${name}.png`,fullPage});}
export async function usable(locator:Locator){await expect(locator).toBeVisible();await expect(locator).toBeEnabled();await locator.scrollIntoViewIfNeeded();
  expect(await locator.evaluate(element=>{const r=element.getBoundingClientRect();const hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return r.width>0&&r.height>0&&!!hit&&(hit===element||element.contains(hit));})).toBe(true);}
