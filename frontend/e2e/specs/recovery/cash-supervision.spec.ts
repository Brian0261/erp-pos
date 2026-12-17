import {test,expect,fixture,login,logout,expectRevocations,browserApi,snapshot,prepareBody,screenshot} from "../../helpers/recovery-commercial";

// COMM-RECOVERY-2 (DP-1 B): W1, the administrative close of another user's cash, reserved to an ADMIN without CAJERO. The whole journey runs on the
// real backend and database of the isolated Commercial gate: a cashier leaves one completed sale and one prepared purchase, the ADMIN counts and closes,
// and the guarantees that must survive are checked in the database (not only in the UI): single close, attribution, untouched sale/stock, the prepared
// operation neither completed nor cancelled by the close, and a second close refused.
// The QA recovery filter also writes `Cache-Control: no-store`, so a handler that sets it too may arrive as "no-store, no-store".
// What matters is that the header exists and carries nothing but no-store (never a cacheable directive).
const onlyNoStore=(value:string|null):boolean=>value!==null&&value.split(",").every(token=>token.trim()==="no-store");

test("E2E 8 administrative cash close: ADMIN without CAJERO closes another cashier's cash once, attributed and audited, and the prepared sale stays unexecutable",async({page,qa,posts})=>{
  const f=qa.adminCloseCase,admin=process.env.E2E_QA_USER+"_admin",reason="Cierre excepcional QA: el cajero no volvio al turno";
  await login(page,f.username);await page.goto("/caja");
  const kept=prepareBody(f),sold=prepareBody(f);
  expect((await browserApi(page,"POST","/api/v1/sales/operations",kept)).status).toBe(201);
  expect((await browserApi(page,"POST","/api/v1/sales/operations",sold)).status).toBe(201);
  expect((await browserApi(page,"POST","/api/v1/sales",sold.command)).status).toBe(201);
  const before=await snapshot(page,12,kept.operationId);
  expect(before.cash_status).toBe("OPEN");expect(before.close_mode).toBeNull();expect(before.sales).toBe(1);expect(Number(before.stock)).toBe(99);
  expect(before.operation!.state).toBe("PREPARED");
  // A cashier is neither a supervisor nor an administrator: backend authorization by actor, operation and resource (no UI involved).
  const cashierList=await browserApi(page,"GET","/api/v1/cash-registers?status=OPEN&page=0&size=10");expect(cashierList.status).toBe(403);expect(onlyNoStore(cashierList.noStore)).toBe(true);
  const cashierClose=await browserApi(page,"POST",`/api/v1/cash-registers/${f.cash_id}/administrative-close`,{countedAmount:10,reason});
  expect(cashierClose.status).toBe(403);expect(JSON.stringify(cashierClose.body)).not.toContain(reason);
  expect(await snapshot(page,12)).toMatchObject({cash_status:"OPEN",close_mode:null,close_reason:null});
  expect(await page.locator("app-cash-supervision details").count()).toBe(0); // the host element exists, the panel renders nothing for a cashier
  await logout(page);await login(page,admin);await page.goto("/caja");

  const supervision=page.locator("app-cash-supervision details");await expect(supervision).toBeVisible();
  await supervision.locator("summary").click();
  const row=supervision.getByRole("row").filter({has:page.getByRole("rowheader",{name:`#${f.cash_id}`,exact:true})});
  await expect(row).toContainText(f.username);await expect(row.locator("td").nth(3)).toContainText("10.00");await expect(row.locator("td").nth(4)).toHaveText("1");
  await row.getByRole("button",{name:"Cierre administrativo",exact:true}).click();
  const dialog=page.getByRole("dialog",{name:`Cierre administrativo · Caja #${f.cash_id}`,exact:true});await expect(dialog).toBeVisible();
  const submit=dialog.getByRole("button",{name:"Cerrar caja de otro usuario",exact:true});await expect(submit).toBeDisabled();
  await dialog.getByLabel(/^Efectivo contado/).fill("9.5");await dialog.getByLabel(/^Motivo del cierre administrativo/).fill(reason);
  await expect(submit).toBeDisabled();await dialog.getByRole("checkbox").check();await expect(submit).toBeEnabled();await screenshot(page,"08-w1-dialog");
  const closes=()=>posts.filter(p=>p.path===`/api/v1/cash-registers/${f.cash_id}/administrative-close`).length,attempted=closes();
  await submit.dblclick(); // a double click must still dispatch exactly one write
  await expect(dialog.getByText("Cierre confirmado.")).toBeVisible();
  await expect(dialog.getByText("Efectivo esperado",{exact:true}).locator("xpath=following-sibling::dd")).toContainText("10.00");
  await expect(dialog.getByText("Diferencia",{exact:true}).locator("xpath=following-sibling::dd")).toContainText("0.50");
  await screenshot(page,"08-w1-confirmed");
  expect(closes()-attempted).toBe(1);
  await dialog.getByRole("button",{name:"Cerrar ventana",exact:true}).click();await expect(dialog).toBeHidden(); // the confirmed result is dismissed explicitly

  // Database truth: one OPEN->CLOSED winner, attributed to the administrator; the commercial facts did not move.
  const after=await snapshot(page,12,kept.operationId);
  expect(after).toMatchObject({cash_status:"CLOSED",close_mode:"ADMINISTRATIVE",closed_by_username:admin,close_reason:reason,sales:1,payments:1,movements:1});
  expect(Number(after.expected_cash_amount)).toBe(10);expect(Number(after.counted_amount)).toBe(9.5);expect(Number(after.difference_amount)).toBe(-0.5);
  expect(Number(after.stock)).toBe(99);expect(after.operation!.state).toBe("PREPARED");
  // The close is not repeatable: the second attempt is refused with its own code and changes nothing.
  const again=await browserApi(page,"POST",`/api/v1/cash-registers/${f.cash_id}/administrative-close`,{countedAmount:1,reason:"Segundo intento que no debe aplicarse"});
  expect(again.status).toBe(409);expect(again.body.code).toBe("CASH_REGISTER_ALREADY_CLOSED");expect(onlyNoStore(again.noStore)).toBe(true);
  expect(await snapshot(page,12)).toMatchObject({cash_status:"CLOSED",close_reason:reason});expect(Number((await snapshot(page,12)).counted_amount)).toBe(9.5);
  await logout(page);

  // The owner sees the attribution and the prepared purchase cannot be executed on the closed cash; it can only be cancelled.
  await login(page,f.username);await page.goto("/caja");
  const owner=await browserApi(page,"GET",`/api/v1/cash-registers/${f.cash_id}`);
  expect(owner.status).toBe(200);expect(owner.body).toMatchObject({status:"CLOSED",closeMode:"ADMINISTRATIVE"});
  expect((await browserApi(page,"POST","/api/v1/sales",kept.command)).status).toBe(409);
  const stuck=await snapshot(page,12,kept.operationId);expect(stuck.sales).toBe(1);expect(Number(stuck.stock)).toBe(99);expect(stuck.operation!.state).toBe("PREPARED");
  expect((await browserApi(page,"POST",`/api/v1/sales/operations/${kept.operationId}/cancel`,{})).status).toBe(200);
  const cancelled=await snapshot(page,12,kept.operationId);expect(cancelled.operation!.state).toBe("CANCELLED");expect(cancelled.sales).toBe(1);expect(Number(cancelled.stock)).toBe(99);
  expectRevocations(page,2); // the two explicit closes of this scenario (cashier, then administrator), each with the credential it closed.
});
