package com.erppos.backend.integration;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;
import com.erppos.backend.erp.sales.domain.port.SaleOperationRecoveryPort;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.junit.jupiter.api.*;
import org.springframework.boot.test.autoconfigure.web.servlet.*;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;

@AutoConfigureMockMvc(print=MockMvcPrint.NONE,printOnlyOnFailure=false)
class ProductDeletionIntegrationTest extends AbstractSessionIntegrationTest {
    private final ObjectMapper json = new ObjectMapper();
    private UUID user;
    private String handle;
    private long id;
    private String sku;

    @BeforeEach void init() throws Exception {
        user = newUser(true);
        jdbc.update("insert into user_roles select ?, id from roles where name='ADMIN'",user);
        handle=loginHandle(user);
        sku="D6-"+user;
        id=product(sku,true);
    }
    private long product(String code, boolean active) {
        return jdbc.queryForObject("""
                insert into products(sku,barcode,name,category_id,unit_id,sale_price,active)
                values(?,?,'Synthetic duplicate',(select min(id) from categories),(select min(id) from units),1,?)
                returning id
                """,Long.class,code,code,active);
    }

    private String route(long target) { return "/api/v1/products/"+target; }

    private JsonNode review(long product) throws Exception {
        var response = mockMvc.perform(get(route(product)+"/deletion-eligibility").with(session(handle))).andReturn().getResponse();
        assertEquals(200,response.getStatus());
        return json.readTree(response.getContentAsString());
    }

    private ObjectNode intent(long product) throws Exception {
        var info=review(product);
        assertTrue(info.get("eligible").asBoolean(), () -> info.get("reasons").toString());
        return json.createObjectNode().put("actionId",UUID.randomUUID().toString())
                .put("currentPassword","synthetic-"+user).put("expectedRevision",info.path("revision").asText());
    }

    private int remove(long target, ObjectNode cmd) throws Exception {
        var response=mockMvc.perform(post(route(target)+"/permanent-delete").with(session(handle))
                .with(r -> { r.setRemoteAddr("192.0.2.71"); return r; })
                .contentType("application/json").content(cmd.toString())).andReturn().getResponse();
        assertFalse(response.containsHeader("Set-Cookie"));
        assertFalse(response.getContentAsString().contains("synthetic-"+user));
        return response.getStatus();
    }

    private Map<String,String> integrity() {
        var snapshot=new TreeMap<String,String>();
        for (var table:List.of("sales","sale_items","sale_payments","purchase_orders","purchase_order_items",
                "purchase_receipts","purchase_receipt_items","quotes","quote_items","stock_balances","inventory_movements",
                "stock_transfer_items","electronic_documents","electronic_document_items","sale_operations","sale_operation_products","products")) {
            snapshot.put(table,jdbc.queryForObject("select md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t))::text,'')) from "
                    +table+" t"+(table.equals("products") ? " where id<>"+id : ""),String.class));
        }
        return snapshot;
    }

    @Test void ordinaryContextCannotExposeCleanup() throws Exception {
        for(var action:List.of("preview","execute")) {
            var result=mockMvc.perform(post("/api/v1/admin/test-data-cleanup/products/"+action)
                    .with(session(handle)).contentType("application/json").content("{}")).andReturn();
            assertFalse(result.getHandler() instanceof org.springframework.web.method.HandlerMethod);
            assertNotEquals(200,result.getResponse().getStatus());
        }
        var main=com.erppos.backend.erp.catalog.application.service.ProductDeletionService.class
                .getProtectionDomain().getCodeSource().getLocation().toURI();
        assertFalse(java.nio.file.Files.exists(java.nio.file.Path.of(main).resolve("com/erppos/backend/erp/admin/cleanup")));
    }

    @Test void activeInactiveDuplicateAndLostResponse() throws Exception {
        for (boolean active : List.of(true,false)) {
            if (!active) jdbc.update("update products set active=false where id=?",id);
            var cmd=intent(id);
            var before=integrity();
            assertEquals(200,remove(id,cmd));
            assertEquals(before,integrity());
            assertEquals(0,jdbc.queryForObject("select count(*) from products where id=?",Integer.class,id));
            var action=new com.erppos.backend.erp.security.application.sensitive.SensitiveAction(
                    UUID.fromString(cmd.path("actionId").asText()),
                    com.erppos.backend.erp.security.application.sensitive.SensitiveAction.Operation.PRODUCT_DELETED,Long.toString(id));
            var response=mockMvc.perform(get("/api/v1/auth/sensitive-actions/"+action.id()).with(session(handle))
                    .param("operation","PRODUCT_DELETED").param("targetDigest",HexFormat.of().formatHex(action.digest())))
                    .andReturn().getResponse();
            assertEquals(200,response.getStatus());
            assertEquals(id,json.readTree(response.getContentAsString()).path("productId").asLong());
            long replacement=product(sku,true);
            assertNotEquals(id,replacement);
            assertEquals(409,remove(replacement,cmd.put("expectedRevision",review(replacement).path("revision").asText())));
            id=replacement;
        }
    }

    @Test void staleWrongPasswordOtherResourceAndDeniedRole() throws Exception {
        var cmd=intent(id);
        long other=product("other-"+user,true);
        assertEquals(412,remove(other,cmd));
        jdbc.update("update products set name='updated' where id=?",id);
        assertEquals(412,remove(id,cmd));
        assertEquals(422,remove(id,intent(id).put("currentPassword","invalid")));
        assertTrue(review(id).get("eligible").asBoolean());
        handle=loginHandle(newUser(true));
        assertEquals(403,remove(id,cmd));
    }

    @Test void zeroBalanceBlocksEvenWithForgedEligibility() throws Exception {
        var cmd=intent(id).put("eligible",true);
        jdbc.update("insert into stock_balances(product_id,warehouse_id,quantity) values(?,(select min(id) from warehouses),0)",id);
        var before=integrity();
        assertTrue(review(id).get("reasons").toString().contains("STOCK"));
        assertEquals(409,remove(id,cmd));
        assertEquals(before,integrity());
        assertEquals(1,jdbc.queryForObject("select count(*) from products where id=?",Integer.class,id));
    }

    @Autowired com.erppos.backend.erp.catalog.domain.port.ProductDeletionPort deletion;
    @Autowired SaleOperationRecoveryPort recovery;
    @Autowired org.springframework.transaction.PlatformTransactionManager transactions;

    private long key(String sql,Object... params) { return jdbc.queryForObject(sql+" returning id",Long.class,params); }
    private long cash() {
        return key("insert into cash_register_sessions(opened_by_user_id,opened_at,opening_amount,status) values(?,now(),0,'OPEN')",user);
    }

    private String writer(String kind) {
        long w=jdbc.queryForObject("select min(id) from warehouses",Long.class);
        return switch(kind) {
            case "SALES", "VOIDED", "DOCUMENTS" -> {
                long sale=key("insert into sales(cash_register_session_id,warehouse_id,sale_number,status,subtotal_amount,"
                        +"discount_amount,total_amount,paid_amount,change_amount,sold_at,created_by) values(?,?,?,?,1,0,1,1,0,now(),'qa')",
                        cash(),w,user.toString(),kind.equals("VOIDED")?"VOIDED":"COMPLETED");
                jdbc.update("insert into sale_payments(sale_id,payment_method,amount) values(?,'CASH',1)",sale);
                if (kind.equals("DOCUMENTS")) {
                    String series="T"+user.toString().substring(0,3);
                    long sid=key("insert into billing_series(document_type,series,current_number,environment,created_by,updated_by)"
                            +" values('RECEIPT',?,1,'LOCAL','qa','qa')",series);
                    long doc=key("insert into electronic_documents(sale_id,billing_series_id,document_type,status,environment,series,"
                            +"number,full_number,subtotal_amount,tax_amount,total_amount,created_by,updated_by)"
                            +" values(?,?,'RECEIPT','CANCELLED','LOCAL',?,1,?,1,0,1,'qa','qa')",sale,sid,series,series+"-1");
                    yield "insert into electronic_document_items(electronic_document_id,product_id,description,quantity,unit_price,discount_amount,line_total) values("+doc+",?,'qa',1,1,0,1)";
                }
                yield "insert into sale_items(sale_id,product_id,quantity,unit_price,discount_amount,line_total) values("+sale+",?,1,1,0,1)";
            }
            case "QUOTES" -> {
                long quote=key("insert into quotes(quote_number,customer_name,status,issue_date,expires_at,subtotal_amount,"
                        +"discount_amount,total_amount,created_by,updated_by) values(?,'qa','CANCELLED',current_date,current_date,1,0,1,'qa','qa')",user.toString());
                yield "insert into quote_items(quote_id,product_id,quantity,unit_price,discount_amount,line_total) values("+quote+",?,1,1,0,1)";
            }
            case "PURCHASES","RECEIPTS" -> {
                long supplier=key("insert into suppliers(name) values(?)",sku);
                long order=key("insert into purchase_orders(supplier_id,warehouse_id,status,order_date,total_amount) values(?,?,'CANCELLED',current_date,1)",supplier,w);
                String item="insert into purchase_order_items(purchase_order_id,product_id,quantity_ordered,unit_cost,line_total) values("+order+",?,1,1,1)";
                if(kind.equals("PURCHASES")) yield item;
                long line=key(item,id);
                long receipt=key("insert into purchase_receipts(purchase_order_id,receipt_date) values(?,current_date)",order);
                yield "insert into purchase_receipt_items(purchase_receipt_id,purchase_order_item_id,product_id,quantity_received) values("+receipt+","+line+",?,1)";
            }
            case "TRANSFERS" -> {
                long transfer=key("insert into stock_transfers(source_warehouse_id,target_warehouse_id,status,reason) values(?,(select max(id) from warehouses),'COMPLETED','qa')",w);
                yield "insert into stock_transfer_items(transfer_id,product_id,quantity) values("+transfer+",?,1)";
            }
            case "STOCK" -> "insert into stock_balances(product_id,warehouse_id,quantity) values(?,"+w+",3)";
            case "MOVEMENTS","RETURN" -> "insert into inventory_movements(product_id,warehouse_id,movement_type,quantity,previous_stock,new_stock,reason) values(?,"
                    +w+",'ADJUSTMENT_OUT',1,1,0,'"+kind+"')";
            case "ONLINE_PROFILE" -> "insert into ecommerce_product_online_profiles(product_id) values(?)";
            case "EDIT" -> "update products set active=false where id=?";
            default -> throw new IllegalArgumentException();
        };
    }

    @ParameterizedTest
    @ValueSource(strings={"SALES","VOIDED","PURCHASES","RECEIPTS","QUOTES","MOVEMENTS","RETURN","TRANSFERS","STOCK","ONLINE_PROFILE","DOCUMENTS","EDIT"})
    void rechecksAfterConcurrentWriter(String kind) throws Exception {
        var cmd=intent(id);
        var sql=writer(kind);
        var pool=Executors.newSingleThreadExecutor();
        try(var c=rawConnection(); var add=c.prepareStatement(sql)) {
            add.setLong(1,id);
            assertEquals(1,add.executeUpdate());
            var pending=pool.submit(() -> remove(id,cmd));
            awaitBlockedBackends(1);
            c.commit();
            assertEquals(kind.equals("EDIT")?412:409,pending.get(8,TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
        if (kind.equals("EDIT")) return;
        var expected=switch(kind) {case "VOIDED" -> "SALES"; case "RETURN" -> "MOVEMENTS"; default -> kind;};
        assertTrue(review(id).get("reasons").toString().contains(expected));
        var before=integrity();
        assertEquals(409,remove(id,cmd));
        assertEquals(before,integrity());
    }

    @Test void preparationAndCancellationNeverLoseProductIdentity() throws Exception {
        var cmd=intent(id);
        var operation=UUID.randomUUID();
        long cash=cash();
        var tx=new TransactionTemplate(transactions);
        var pool=Executors.newSingleThreadExecutor();
        var prepared=new CountDownLatch(1);
        try {
            var pending=pool.submit(() -> removeAfter(prepared,cmd));
            tx.executeWithoutResult(status -> {
                recovery.prepare(new SaleOperationRecoveryPort.Operation(user,operation,1,"POS","PREPARED","a".repeat(64),
                        "b".repeat(64),cash,null,null,"{}",null,"{}",null,null,null,null), List.of(id));
                prepared.countDown();
                try { awaitBlockedBackends(1); } catch(Exception ex) { throw new AssertionError(ex); }
            });
            assertEquals(409,pending.get(8,TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
        tx.executeWithoutResult(status -> recovery.cancel(user,operation));
        assertTrue(review(id).get("reasons").toString().contains("DURABLE_OPERATION"));
        assertEquals(409,remove(id,cmd));
        assertEquals(1,jdbc.queryForObject("select count(*) from sale_operation_products where product_id=?",Integer.class,id));
    }

    private int removeAfter(CountDownLatch ready,ObjectNode cmd) throws Exception {
        assertTrue(ready.await(5,TimeUnit.SECONDS));
        return remove(id,cmd);
    }

    @Test void preparationWaitsForDeleteAndNeverRebindsToReplacement() throws Exception {
        var cmd=intent(id);
        var op=UUID.randomUUID();
        long till=cash();
        var tx=new TransactionTemplate(transactions);
        var pool=Executors.newFixedThreadPool(2);
        try (var c=rawConnection();var barrier=c.createStatement()) {
            // A receipt read can pass. Only INSERT (after DELETE) has to wait.
            barrier.execute("lock table sensitive_action_events in share mode");
            var removal=pool.submit(() -> remove(id,cmd));
            awaitBlockedBackends(1);
            var preparation=pool.submit(() -> tx.executeWithoutResult(status -> recovery.prepare(
                    new SaleOperationRecoveryPort.Operation(user,op,1,"POS","PREPARED","a".repeat(64),
                            "b".repeat(64),till,null,null,"{}",null,"{}",null,null,null,null), List.of(id))));
            awaitBlockedBackends(2);
            c.commit();
            assertEquals(200,removal.get(8,TimeUnit.SECONDS));
            assertNotEquals(id,product(sku,true));
            var failure=assertThrows(ExecutionException.class,() -> preparation.get(8,TimeUnit.SECONDS));
            assertInstanceOf(com.erppos.backend.erp.sales.domain.exception.SaleOperationConflictException.class,failure.getCause());
            assertEquals(0,jdbc.queryForObject("select count(*) from sale_operations where operation_id=?",Integer.class,op));
            assertEquals(0,jdbc.queryForObject("select count(*) from sale_operation_products where operation_id=?",Integer.class,op));
        } finally { pool.shutdownNow(); }
    }

    @Test void failedReferenceInsertRollsBackPreparation() {
        long till=cash();
        UUID op=UUID.randomUUID();
        jdbc.execute("alter table sale_operation_products add constraint qa_reference_fault check (operation_id <> '"+op+"')");
        try {
            assertThrows(org.springframework.dao.DataIntegrityViolationException.class, () ->
                new TransactionTemplate(transactions).executeWithoutResult(status -> recovery.prepare(
                        new SaleOperationRecoveryPort.Operation(user,op,1,"POS","PREPARED","a".repeat(64),
                                "b".repeat(64),till,null,null,"{}",null,"{}",null,null,null,null), List.of(id))));
            assertEquals(0,jdbc.queryForObject("select count(*) from sale_operations where operation_id=?",Integer.class,op));
        } finally { jdbc.execute("alter table sale_operation_products drop constraint qa_reference_fault"); }
    }

    @ParameterizedTest @ValueSource(booleans={true,false})
    void permissionOrRevocationWinsBeforeResourceLock(boolean role) throws Exception {
        var cmd=intent(id);
        var before=integrity();
        var pool=Executors.newSingleThreadExecutor();
        try (var c=rawConnection();var change=c.prepareStatement(role
                ? "delete from user_roles where user_id=? and role_id=(select id from roles where name='ADMIN')"
                : "update auth_sessions set revoked_at=now() where user_id=?")) {
            change.setObject(1,user);
            assertEquals(1,change.executeUpdate());
            var removal=pool.submit(() -> remove(id,cmd));
            awaitBlockedBackends(1);
            c.commit();
            assertEquals(role?403:401,removal.get(8,TimeUnit.SECONDS));
        } finally { pool.shutdownNow(); }
        assertEquals(1,jdbc.queryForObject("select count(*) from products where id=?",Integer.class,id));
        assertEquals(0,jdbc.queryForObject("select count(*) from sensitive_action_events where product_id=?",Integer.class,id));
        assertEquals(before,integrity());
    }

    @Test void rejectsUnexpectedCascadesAndFailedDelete() throws Exception {
        var cmd=intent(id);
        var before=integrity();
        jdbc.execute("create table qa_unsafe_relation(pid bigint references products(id) on delete cascade)");
        try {
            assertTrue(review(id).path("reasons").toString().contains("UNVERIFIED_SCHEMA"));
            assertEquals(409,remove(id,cmd));
        } finally { jdbc.execute("drop table qa_unsafe_relation"); }
        jdbc.execute("create table qa_protected_relation(pid bigint references products(id))");
        try {
            jdbc.update("insert into qa_protected_relation values(?)",id);
            assertEquals(503,remove(id,cmd));
            assertEquals(1,jdbc.queryForObject("select count(*) from qa_protected_relation",Integer.class));
            assertEquals(1,jdbc.queryForObject("select count(*) from products where id=?",Integer.class,id));
            assertEquals(0,jdbc.queryForObject("select count(*) from sensitive_action_events where product_id=?",Integer.class,id));
            assertEquals(before,integrity());
        } finally { jdbc.execute("drop table qa_protected_relation"); }
    }

    @Test void outboxWriterMakesDeleteFailClosedWithoutWaitingForCommit() throws Exception {
        var cmd=intent(id);
        var before=integrity();
        var pool=Executors.newSingleThreadExecutor();
        try (var writer=rawConnection(); var insert=writer.prepareStatement("""
                insert into outbox_events(event_type,aggregate_type,aggregate_id,payload_json,status)
                values('PRODUCT_UPDATED','PRODUCT',?,'{}','PENDING')
                """)) {
            insert.setString(1,Long.toString(id));
            assertEquals(1,insert.executeUpdate());
            var deletion=pool.submit(() -> mockMvc.perform(post(route(id)+"/permanent-delete").with(session(handle))
                    .contentType("application/json").content(cmd.toString())).andReturn().getResponse());
            var response=deletion.get(8,TimeUnit.SECONDS);
            assertEquals(503,response.getStatus());
            assertEquals("not-applied",response.getHeader("X-Inktoy-Auth-Outcome"));
            assertEquals(1,jdbc.queryForObject("select count(*) from products where id=?",Integer.class,id));
            assertEquals(0,jdbc.queryForObject("select count(*) from sensitive_action_events where product_id=?",Integer.class,id));
            assertEquals(before,integrity());
            writer.commit();
        } finally { pool.shutdownNow(); }
        assertTrue(review(id).get("reasons").toString().contains("INTEGRATION"));
    }

    @Test void outboxAndIncompleteHistoryFailClosed() throws Exception {
        var cmd=intent(id);
        jdbc.update("insert into outbox_events(event_type,aggregate_type,aggregate_id,payload_json,status) values('PRODUCT_UPDATED','PRODUCT',?,'{}','PENDING')",Long.toString(id));
        assertTrue(review(id).get("reasons").toString().contains("INTEGRATION"));
        assertEquals(409,remove(id,cmd));
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            jdbc.update("insert into sale_operations(actor_user_id,operation_id,request_hash) values(?,gen_random_uuid(),repeat('a',64))",user);
            assertEquals(1,jdbc.queryForObject("select count(*) from sale_operations o where actor_user_id=? and not exists "
                    +"(select 1 from sale_operation_products p where p.operation_id=o.operation_id)",Integer.class,user));
            long unrelated=product("untouched-"+user,true);
            var review=deletion.review(unrelated,true);
            assertFalse(review.eligible());
            assertTrue(review.reasons().contains(com.erppos.backend.erp.catalog.domain.port.ProductDeletionPort.Blocker.INCOMPLETE_HISTORY));
            status.setRollbackOnly();
        });
    }

    @Test void wrongBindingCsrfAndBatchNeverReachMutation() throws Exception {
        var cmd=intent(id);
        var path=route(id)+"/permanent-delete";
        for(String header:List.of("X-XSRF-TOKEN","X-Inktoy-Session")) {
            var response=mockMvc.perform(post(path).with(session(handle)).with(r -> {
                r.removeHeader(header); r.addHeader(header,UUID.randomUUID().toString()); return r;
            }).contentType("application/json").content(cmd.toString())).andReturn().getResponse();
            assertEquals(header.equals("X-XSRF-TOKEN") ? 403 : 409,response.getStatus());
        }
        assertEquals(400,mockMvc.perform(post(path).with(session(handle)).contentType("application/json")
                .content("["+cmd+"]")).andReturn().getResponse().getStatus());
        assertTrue(review(id).get("eligible").asBoolean());
    }

    @Test void auditFailureKeepsProductAndHistory() throws Exception {
        var cmd=intent(id);
        var before=integrity();
        // Force a failure only for this test's action, after the physical delete.
        jdbc.execute("alter table sensitive_action_events add constraint qa_d6_fault check (action_id <> '"
                +UUID.fromString(cmd.get("actionId").asText())+"')");
        try {
            assertEquals(503,remove(id,cmd));
            assertEquals(before,integrity());
            assertTrue(review(id).get("eligible").asBoolean());
            assertEquals(0,jdbc.queryForObject("select count(*) from sensitive_action_events where actor_user_id=?",Integer.class,user));
        } finally { jdbc.execute("alter table sensitive_action_events drop constraint qa_d6_fault"); }
    }

    @Test void concurrentDeleteHasOneTransitionOnly() throws Exception {
        var cmd=intent(id);
        var second=intent(id);
        var pool=Executors.newFixedThreadPool(2);
        try (var c=rawConnection();var lock=c.prepareStatement("select id from products where id=? for update")) {
            lock.setLong(1,id);
            lock.execute();
            var first=pool.submit(() -> remove(id,cmd));
            awaitBlockedBackends(1);
            var late=pool.submit(() -> remove(id,second));
            awaitBlockedBackends(2);
            c.commit();
            assertEquals(200,first.get(8,TimeUnit.SECONDS));
            assertEquals(404,late.get(8,TimeUnit.SECONDS));
            assertEquals(1,jdbc.queryForObject("select count(*) from sensitive_action_events where product_id=?",Integer.class,id));
        } finally { pool.shutdownNow(); }
    }
}
