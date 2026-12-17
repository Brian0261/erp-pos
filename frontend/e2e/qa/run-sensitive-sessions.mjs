// Browser-only, deny by default. The host serves a runner-owned static application on loopback.
// No storageState, recordings, raw HTTP diagnostics or persisted Playwright reports.
import { chromium, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const csrf = 'synthetic-csrf-token-0123456789abcdefghijklmnopq';
const user = { id: 'qa', username: 'qa', email: 'qa@example.test', roles: ['ADMIN'] };
const binding = 'synthetic-zoneless';
const api = '/api/v1';
const sessionPath = '/auth/sessions';
const profilePath = '/billing/company-profile';
const deletionPath = '/products/71/permanent-delete';

export async function runSensitiveSessions(origin) {
  if (!/^http:\/\/127\.0\.0\.1:[0-9]+$/.test(origin)) throw Error('QA_LOOPBACK_REQUIRED');
  const browser = await chromium.launch();
  let step = 'init';
  const reports = [];
  try {
    for (const scenario of ['sessions','selection','profile','profileUnavailable','delete','blocked','dependencies','history','eligibilityUnavailable','uncertain','permissions','ordinary','expired','stale']) {
      step = scenario;
      const mobile = ['blocked','sessions','uncertain'].includes(scenario);
      const context = await browser.newContext({ serviceWorkers:'block', viewport:mobile ? {width:390,height:844} : {width:1366,height:800} });
      const page = await context.newPage();
      const sentinel = randomUUID();
      const current = { sessionRef:binding, createdAt:new Date().toISOString(), lastSeenAt:new Date().toISOString(), expiresAt:new Date(Date.now()+600000).toISOString() };
      let activeBinding = binding;
      let activeCsrf = csrf;
      const row = { id:71, name:'Cartulina de prueba', sku:'QA-71', barcode:null, categoryId:1, unitId:1,
        active:true, salePrice:3, createdAt:current.createdAt, updatedAt:current.createdAt };
      let others = (scenario==='selection'?[1,2,3]:[1,2]).map(i=>({...current,sessionRef:'00000000-0000-4000-a000-00000000000'+i}));
      const counters = {writes:0, leaks:0, denied:0, eligibility:0, ordinary:0};
      let deleted=false, confirmed=false, id=null, stale=false, revoked=false;
      page.setDefaultTimeout(6500);
      page.on('console',event=>{if(event.text().includes(sentinel))counters.leaks++;});
      page.on('pageerror',error=>{if(error.message.includes(sentinel))counters.leaks++;});
      await page.addInitScript(({binding,mobile})=>{
        localStorage.setItem('erp_pos_session:'+location.hostname,binding);
        localStorage.setItem('erp_pos_theme',mobile?'dark':'light');
      },{binding,mobile});
      await context.route('**/*', async route=>{
        const req=route.request();
        const url=new URL(req.url());
        const deny=()=>{ counters.denied++; return route.abort(); };
        if (req.url().includes(sentinel) || JSON.stringify(req.headers()).includes(sentinel)) counters.leaks++;
        if (url.origin!==origin) return deny();
        const method=req.method();
        if (!url.pathname.startsWith('/api/')) return method==='GET' ? route.continue() : deny();
        const path=url.pathname.slice(api.length);
        const respond=(json,status=200,headers={})=>route.fulfill({status,headers,json});
        const state = () => ({bindingId:activeBinding,csrfToken:activeCsrf,expiresAt:current.expiresAt,user});
        const rotated = (affectedCount) => {
          activeBinding=randomUUID();
          current.sessionRef=activeBinding;
          activeCsrf=randomUUID();
          return respond({result:'APPLIED',affectedCount,session:state()});
        };
        if(method==='GET'&&path==='/auth/session'&&['sessions','selection'].includes(scenario)
            &&!req.headers()['x-inktoy-session']) return respond(state());
        if(req.headers()['x-inktoy-session']!==activeBinding) return deny();
        if(method==='GET'){
          if(path==='/auth/me'&&revoked)return respond({code:'SESSION_INVALID'},401);
          if(path==='/auth/me')return respond({...user,roles:scenario==='permissions'?['SUPERVISOR']:['ADMIN']},200,{'x-inktoy-csrf':activeCsrf});
          // COMM-RECOVERY-2: the shell reads the fiscal capability once per verified session; a productive-like profile answers DISABLED.
          if(path==='/billing/issuance-status')return respond({mode:'DISABLED'});
          if(['sessions','selection'].includes(scenario)&&path===sessionPath)return respond({currentSession:current,otherSessions:others,complete:true,hasMore:false});
          if(scenario==='profileUnavailable'&&path===profilePath)return respond({},404);
          if(['profile','profileUnavailable'].includes(scenario)&&path==='/billing/series')return respond([]);
          if(scenario==='profile'&&path===profilePath){
            const env=url.searchParams.get('environment');
            return env==='LOCAL'?respond({id:14,active:true,legalName:'Synthetic',fiscalAddress:'QA',ruc:'10000000000',environment:env},
              200,{etag:'"billing-profile-LOCAL-14-v1"'}):respond({code:'BILLING_PROFILE_NOT_FOUND',absenceRevision:env+'-0'},404);
          }
          if(scenario==='ordinary'&&['/sales','/sales/today','/cash-registers/current','/reports/low-stock',
              '/quotes','/billing/documents','/inventory/stocks','/products','/reports/top-products'].includes(path)){
            return respond({content:[],totalElements:0,totalPages:0});
          }
          if(['delete','uncertain','permissions','blocked','dependencies','history','eligibilityUnavailable','expired','stale'].includes(scenario)){
            if(path==='/categories'||path==='/units'||path==='/ecommerce-admin/products/online-profile-status')return respond([]);
            if(path==='/products')return respond({content:deleted?[]:[row],totalElements:deleted?0:1,totalPages:1,number:0,size:20});
            if(path==='/products/71/deletion-eligibility'){
              counters.eligibility++;
              if (scenario==='eligibilityUnavailable') return respond({code:'SENSITIVE_ACTION_UNAVAILABLE'},503);
              const reasons=scenario==='blocked'?['SALES']:scenario==='dependencies'?['STOCK']:scenario==='history'?['INCOMPLETE_HISTORY']:[];
              return respond({...row,eligible:reasons.length===0,reasons,revision:'a'.repeat(64)});
            }
            if(scenario==='uncertain'&&id&&path==='/auth/sensitive-actions/'+id){
              confirmed=true;
              return respond({operation:'PRODUCT_DELETED',targetDigest:url.searchParams.get('targetDigest'),productId:71,affectedCount:1});
            }
          }
          return deny();
        }
        if(req.headers()['x-xsrf-token']!==activeCsrf)return deny();
        if(scenario==='blocked'&&method==='DELETE'&&path==='/products/71'){
          row.active=false;counters.ordinary++;return route.fulfill({status:204});
        }
        const body=req.postDataJSON();
        if(!body?.actionId||body.currentPassword!==sentinel)return deny();
        if(scenario==='selection'&&method==='POST'&&path===sessionPath+'/revoke'
            &&body.sessionRefs.join()===others.slice(0,counters.writes===0?2:1).map(r=>r.sessionRef).join()){
          counters.writes++;others=others.slice(body.sessionRefs.length);
          return rotated(body.sessionRefs.length);
        }
        if(scenario==='stale'&&method==='POST'&&path===deletionPath){
          counters.writes++;return respond({code:'PRODUCT_CHANGED'},412);
        }
        if(scenario==='sessions'&&method==='POST'&&path===sessionPath+'/revoke-others'
             &&body.expectedSessionRefs.join()===others.map(r=>r.sessionRef).join()){
          if(++counters.writes===1)return respond({code:'SENSITIVE_VERIFICATION_FAILED'},422);
          others=[];return rotated(2);
        }
        if(scenario==='profile'&&method==='PUT'&&path===profilePath&&req.headers()['if-match']==='"billing-profile-LOCAL-14-v1"'){
          counters.writes++;stale=true;return respond({code:'PROFILE_CHANGED'},412);
        }
        if(['delete','uncertain'].includes(scenario)&&method==='POST'&&path===deletionPath&&body.expectedRevision==='a'.repeat(64)){
          deleted=true;id=body.actionId;counters.writes++;
          return scenario==='delete'?respond({productId:71,actionId:id}):route.abort();
        }
        return deny();
      });
      const button=(name)=>page.getByRole('button',{name,exact:true});
      const field=page.getByLabel('Contraseña actual');
      const dialog=page.locator('app-sensitive-dialog dialog');
      if(scenario==='sessions'){
        await page.goto(origin+'/cuenta/sesiones');
        await button('Cerrar las demás sesiones').click();
        await expect(dialog).toContainText('00000000-0000-4000-A000-000000000001');
        await field.fill(sentinel);
        await field.press('Enter');
        await expect(dialog.getByRole('alert')).toContainText('contraseña');
        await expect(field).toBeEmpty();
        await field.fill(sentinel);
        await field.press('Enter');
        await expect(page.getByText('Solo tienes abierta esta sesión.')).toBeVisible();
        expect(counters.writes).toBe(2);
      }else if(scenario==='selection'){
        await page.goto(origin+'/cuenta/sesiones');
        const boxes=page.getByRole('checkbox',{name:/Seleccionar Sesión/});
        await boxes.nth(0).check();await boxes.nth(1).check();
        await button('Cerrar seleccionadas (2)').click();
        await field.fill(sentinel);await field.press('Enter');
        await expect(page.getByText('Sesiones cerradas: 2.')).toBeVisible();
        await page.getByRole('button',{name:/Cerrar Sesión 1 ·/}).click();
        await field.fill(sentinel);await field.press('Enter');
        await expect(page.getByText('Solo tienes abierta esta sesión.')).toBeVisible();
        expect(counters.writes).toBe(2);
      }else if(scenario==='profileUnavailable'){
        await page.goto(origin+'/facturacion/configuracion');
        await expect(page.getByText(/No se pudo verificar el perfil/)).toBeVisible();
        await expect(button('Guardar perfil')).toBeDisabled();
        expect(counters.writes).toBe(0);
      }else if(scenario==='profile'){
        await page.goto(origin+'/facturacion/configuracion');
        await button('Actualizar perfil').click();
        await field.fill(sentinel);
        await field.press('Enter');
        await expect(page.getByText(/El perfil cambió/)).toBeVisible();
        await expect(button('Guardar perfil')).toBeDisabled();
        expect(stale).toBe(true);
      }else if(scenario==='ordinary'){
        await page.goto(origin+'/admin/test-data-cleanup/products');
        await expect(page).toHaveURL(/\/dashboard$/);
        await expect(page.locator('app-product-cleanup-preview-page')).toHaveCount(0);
        await expect(page.getByText('Limpieza de pruebas')).toHaveCount(0);
      }else{
        await page.goto(origin+'/catalogo/productos');
        await expect(page.getByText(row.name,{exact:true})).toBeVisible();
        const trigger=button('Eliminar definitivamente '+row.name);
        expect(counters.eligibility).toBe(0);
        if(scenario==='permissions'){
          await expect(trigger).toHaveCount(0);
        }else{
          await trigger.focus();await trigger.press('Enter');
          if(scenario==='eligibilityUnavailable'){
            await expect(button('Verificar sesión')).toBeVisible();
            await expect(page.getByText(/históricas cuyos productos no se pueden verificar/)).toHaveCount(0);
            await expect(dialog).toHaveCount(0);
            expect(counters.writes).toBe(0);
          }else{
            await expect(dialog).toBeVisible();
            await expect(page.locator('body')).toHaveAttribute('data-theme',mobile?'dark':'light');
            expect(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1)).toBe(true);
            if(scenario==='expired'){
              await field.fill(sentinel);
              revoked=true;
              await page.evaluate(()=>{
                window.dispatchEvent(new Event('blur'));
                window.dispatchEvent(new Event('focus'));
              });
              await expect(dialog).toHaveCount(0);
              await expect(field).toHaveCount(0);
              expect(counters.writes).toBe(0);
            }else if(scenario==='stale'){
              await field.fill(sentinel);await field.press('Enter');
              await expect(page.getByText(/El producto cambió/)).toBeVisible();
              await expect(trigger).toBeVisible();
              expect(counters.writes).toBe(1);
            }else if(scenario==='history'){
              await expect(dialog).toContainText('bloqueada en el catálogo');
              await expect(dialog).not.toContainText('Se debe conservar el producto por');
              await expect(dialog.getByRole('button',{name:'Desactivar producto'})).toBeVisible();
              await expect(field).toHaveCount(0);
              expect(counters.writes).toBe(0);
            }else if(scenario==='dependencies'){
              await expect(dialog).toContainText('registros de existencias');
              await expect(dialog).not.toContainText('bloqueada en el catálogo');
              await expect(field).toHaveCount(0);
              expect(counters.writes).toBe(0);
            }else if(scenario==='blocked'){
              await expect(dialog).toContainText('ventas');
              await expect(field).toHaveCount(0);
              await dialog.getByRole('button',{name:'Desactivar producto'}).click();
              await page.getByRole('alertdialog').getByRole('button',{name:'Desactivar producto'}).click();
              await expect(page.getByText('Producto desactivado correctamente.')).toBeVisible();
              expect(counters.ordinary).toBe(1);
              expect(counters.writes).toBe(0);
            }else{
              await expect(field).toHaveAttribute('autocomplete','current-password');
              await field.fill(sentinel);await field.press('Escape');
              await expect(trigger).toBeFocused();
              await trigger.press('Enter');await expect(field).toBeEmpty();
              await field.fill(sentinel);await field.press('Enter');
              if(scenario==='uncertain'){
                await button('Verificar eliminación').click();
                await expect.poll(()=>confirmed).toBe(true);
              }
              await expect(page.getByText('Producto eliminado correctamente.')).toBeVisible();
              await expect(trigger).toHaveCount(0);
              expect(counters.writes).toBe(1);
              await expect(page.getByRole('heading',{name:'Productos',exact:true})).toBeFocused();
            }
          }
        }
      }
      const leak=await page.evaluate(value=>[localStorage,sessionStorage].some(store=>JSON.stringify(store).includes(value)),sentinel);
      if(leak||counters.leaks||counters.denied)throw Error('BOUNDARY');
      reports.push(scenario);
      console.log('[SENSITIVE_QA] PASS '+scenario);
      await context.close();
    }
    if(reports.length!==14)throw Error('INVENTORY');
  } catch(error) {
    // Do not surface Playwright's request dumps, markup, filled values or exception messages.
    const line=error?.stack?.match(/run-sensitive-sessions[.]mjs:(\d+)/)?.[1] ?? 'unknown';
    throw Error('QA_SENSITIVE_FAILED_'+step.toUpperCase()+'_'+line);
  } finally { await browser.close(); }
}
