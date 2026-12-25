package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.origin;
import static com.erppos.backend.integration.SessionTestSupport.session;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.http.MediaType.APPLICATION_JSON;

/**
 * COMM-RECOVERY-2 B2 on PostgreSQL 16: supervision (R0/R1), administrative close (W1, DP-1 B) and attribution (V34).
 * Real roles, real sessions and real row locks; authorization is asserted by actor, operation and resource, and every
 * denial or rejection is verified to leave the commercial state untouched.
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Timeout(90)
class CashRegisterSupervisionIntegrationTest extends AbstractHttpIntegrationTest {
    private static final String CASH = "/api/v1/cash-registers";
    private static final String REASON = "Cajero ausente; cierre excepcional sintetico";

    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @Autowired PasswordEncoder passwords;

    record Actor(UUID id, String handle) {}
    record Fixture(long warehouse, long product) {}

    // ---- W1 authorization and effects ------------------------------------------------------------------------------

    @Test void onlyAdminWithoutCajeroMayCloseAnotherUsersCashAndEveryOtherActorIsDeniedWithoutEffects() throws Exception {
        Fixture f = fixture(); Actor owner = actor("CAJERO");
        long cash = open(owner, "100.00"); checkout(owner, f);
        var before = state(cash);
        List<Actor> denied = List.of(actor("SUPERVISOR"), actor("ADMIN", "CAJERO"), actor("SUPERVISOR", "CAJERO"),
                actor("CAJERO"), actor("ALMACENERO"), owner);
        for (Actor actor : denied) {
            MvcResult response = w1(actor, cash, "105", REASON);
            assertEquals(403, response.getResponse().getStatus(), "role set must not close another cash");
            assertNoSensitiveBody(response);
            assertEquals(before, state(cash));
        }
        assertEquals(401, mockMvc.perform(MockMvcRequestBuilders.post(CASH + "/{id}/administrative-close", cash).with(origin()).contentType(APPLICATION_JSON)
                .content("{\"countedAmount\":105,\"reason\":\"" + REASON + "\"}")).andReturn().getResponse().getStatus());
        assertEquals(before, state(cash));
        assertEquals("OPEN", jdbc.queryForObject("select status from cash_register_sessions where id=?", String.class, cash));
        assertNull(jdbc.queryForObject("select close_mode from cash_register_sessions where id=?", String.class, cash));
    }

    @Test void administrativeCloseCalculatesInsideTheLockKeepsEverythingElseAndRecordsAttribution() throws Exception {
        Fixture f = fixture(); Actor owner = actor("CAJERO"), admin = actor("ADMIN");
        long cash = open(owner, "100.00"); long sale = checkout(owner, f);
        var effects = commercial(f, cash);
        JsonNode estimate = find(readJson(get(admin, CASH + "?status=OPEN&size=100")), cash);
        assertEquals(0, new BigDecimal("110.00").compareTo(estimate.path("expectedCashEstimate").decimalValue()), "informative estimate = opening + cash received - change");
        String openedBy = jdbc.queryForObject("select opened_by_user_id::text from cash_register_sessions where id=?", String.class, cash);

        MvcResult closed = w1(admin, cash, "105.00", "  " + REASON + "  ");
        assertEquals(200, closed.getResponse().getStatus());
        assertNoStore(closed);
        JsonNode body = readJson(closed);
        assertEquals("CLOSED", body.path("status").asString());
        assertEquals("ADMINISTRATIVE", body.path("closeMode").asString());
        assertEquals(admin.id().toString(), body.path("closedByUserId").asString());
        assertEquals(REASON, body.path("closeReason").asString(), "the reason is stored trimmed");
        assertEquals(openedBy, body.path("openedByUserId").asString(), "the original owner is preserved");
        assertEquals(0, new BigDecimal("110.00").compareTo(body.path("expectedCashAmount").decimalValue()), "opening + cash paid - change");
        assertEquals(0, estimate.path("expectedCashEstimate").decimalValue().compareTo(body.path("expectedCashAmount").decimalValue()), "with no concurrent activity the estimate equals the definitive figure");
        assertTrue(find(readJson(get(admin, CASH + "?status=CLOSED&size=100")), cash).path("expectedCashEstimate").isNull(), "closed sessions carry no estimate");
        assertEquals(0, new BigDecimal("105.00").compareTo(body.path("countedAmount").decimalValue()));
        assertEquals(0, new BigDecimal("-5.00").compareTo(body.path("differenceAmount").decimalValue()), "the difference is not hidden or corrected");
        assertEquals(effects, commercial(f, cash), "sale identity, payments, stock and movements are untouched");
        var row = jdbc.queryForMap("select * from cash_register_sessions where id=?", cash);
        assertEquals("ADMINISTRATIVE", row.get("close_mode"));
        assertEquals(admin.id(), row.get("closed_by_user_id"));
        assertEquals(REASON, row.get("close_reason"));
        assertNotNull(row.get("closed_at"));
        assertEquals(sale, jdbc.queryForObject("select id from sales where cash_register_session_id=?", Long.class, cash));

        // Exactly one winner: a replay (for example after a lost response) never applies a second effect.
        MvcResult replay = w1(admin, cash, "1", "Segundo intento sintetico");
        assertEquals(409, replay.getResponse().getStatus());
        assertEquals("CASH_REGISTER_ALREADY_CLOSED", readJson(replay).path("code").asString());
        assertEquals(row, jdbc.queryForMap("select * from cash_register_sessions where id=?", cash));
        assertEquals(409, post(owner, CASH + "/" + cash + "/close", "{\"countedAmount\":1}").getResponse().getStatus(), "ordinary close after the winner");
        assertEquals(row, jdbc.queryForMap("select * from cash_register_sessions where id=?", cash));

        // The reason is only visible to supervision readers; the owner learns the mode but not who or why.
        JsonNode asOwner = readJson(get(owner, CASH + "/" + cash));
        assertEquals("ADMINISTRATIVE", asOwner.path("closeMode").asString());
        assertTrue(asOwner.path("closedByUserId").isNull());
        assertTrue(asOwner.path("closeReason").isNull());
        assertFalse(asOwner.toString().contains(REASON));
        JsonNode asSupervisor = readJson(get(actor("SUPERVISOR"), CASH + "/" + cash));
        assertEquals(REASON, asSupervisor.path("closeReason").asString());
        assertEquals(admin.id().toString(), asSupervisor.path("closedByUserId").asString());
        // R0 never lists the reason.
        assertFalse(get(actor("SUPERVISOR"), CASH + "?size=100").getResponse().getContentAsString().contains(REASON));
    }

    @Test void administrativeCloseValidatesInputBeforeLockingAndRefusesTheOperatorsOwnCash() throws Exception {
        Fixture f = fixture(); Actor owner = actor("CAJERO"), admin = actor("ADMIN");
        long cash = open(owner, "50.00"); checkout(owner, f);
        var before = state(cash);
        assertEquals(404, w1(admin, Long.MAX_VALUE, "1", REASON).getResponse().getStatus());
        for (String reason : new String[]{"corto", "         123456789         ", "x".repeat(401), "", "          "}) {
            int status = w1(admin, cash, "10", reason).getResponse().getStatus();
            assertTrue(status == 400 || status == 422, "reason '" + reason.trim() + "' -> " + status);
        }
        for (String counted : new String[]{"10.001", "10.005", "-0.01"}) {
            int status = w1(admin, cash, counted, REASON).getResponse().getStatus();
            assertTrue(status == 400 || status == 422, "counted " + counted + " -> " + status + " (CommercialMoneyPolicy: at most 2 decimals, never negative)");
        }
        assertEquals(400, post(admin, CASH + "/" + cash + "/administrative-close", "{\"reason\":\"" + REASON + "\"}").getResponse().getStatus());
        assertEquals(400, post(admin, CASH + "/" + cash + "/administrative-close", "{\"countedAmount\":-1,\"reason\":\"" + REASON + "\"}").getResponse().getStatus());
        assertEquals(400, post(admin, CASH + "/" + cash + "/administrative-close", "{\"countedAmount\":1,\"reason\":null}").getResponse().getStatus());
        assertEquals(before, state(cash));

        long own = open(admin, "20.00");
        MvcResult self = w1(admin, own, "20", REASON);
        assertEquals(409, self.getResponse().getStatus());
        assertEquals("CASH_REGISTER_OWNER_CLOSE_REQUIRED", readJson(self).path("code").asString());
        assertEquals("OPEN", jdbc.queryForObject("select status from cash_register_sessions where id=?", String.class, own));
        // The ordinary close of the operator's own cash keeps its contract and records OWNER attribution.
        MvcResult ordinary = post(admin, CASH + "/" + own + "/close", "{\"countedAmount\":20}");
        assertEquals(200, ordinary.getResponse().getStatus());
        assertEquals("OWNER", readJson(ordinary).path("closeMode").asString());
        assertEquals(admin.id().toString(), readJson(ordinary).path("closedByUserId").asString());
        assertTrue(readJson(ordinary).path("closeReason").isNull());
        var attribution = jdbc.queryForMap("select closed_by_user_id, opened_by_user_id, close_mode, close_reason from cash_register_sessions where id=?", own);
        assertEquals(attribution.get("opened_by_user_id"), attribution.get("closed_by_user_id"));
        assertEquals("OWNER", attribution.get("close_mode"));
        assertNull(attribution.get("close_reason"));
    }

    @Test void historicalClosedCashKeepsUnknownAuthorshipAndIsNotCloseableAgain() throws Exception {
        Actor owner = actor("CAJERO"), admin = actor("ADMIN");
        long cash = jdbc.queryForObject("""
                insert into cash_register_sessions(opened_by_user_id,opened_at,closed_at,opening_amount,counted_amount,expected_cash_amount,difference_amount,status)
                values(?,now()-interval '2 days',now()-interval '1 day',10,10,10,0,'CLOSED') returning id
                """, Long.class, owner.id());
        JsonNode detail = readJson(get(admin, CASH + "/" + cash));
        assertTrue(detail.path("closeMode").isNull() && detail.path("closedByUserId").isNull() && detail.path("closeReason").isNull());
        // Two days old and the listing is newest first: other classes share this database and may fill the first page.
        JsonNode listed = sessions(admin, "status=CLOSED&").stream().filter(item -> item.path("id").asLong() == cash).findFirst().orElse(null);
        assertNotNull(listed); assertTrue(listed.path("closeMode").isNull());
        assertEquals(409, w1(admin, cash, "10", REASON).getResponse().getStatus());
        assertNull(jdbc.queryForObject("select close_mode from cash_register_sessions where id=?", String.class, cash));
    }

    // ---- authorization happens before any lock ----------------------------------------------------------------------

    @Test void deniedAdministrativeCloseNeverWaitsForTheCashRowLock() throws Exception {
        Actor owner = actor("CAJERO"); long cash = open(owner, "10.00");
        ExecutorService worker = Executors.newFixedThreadPool(2);
        try (Connection blocker = dataSource.getConnection()) {
            blocker.setAutoCommit(false);
            lock(blocker, cash);
            Actor supervisor = actor("SUPERVISOR"), mixed = actor("ADMIN", "CAJERO");
            for (Actor denied : List.of(supervisor, mixed, owner)) {
                MvcResult result = worker.submit(() -> w1(denied, cash, "10", REASON)).get(10, TimeUnit.SECONDS);
                assertEquals(403, result.getResponse().getStatus());
            }
            blocker.rollback();
        } finally {
            worker.shutdownNow();
            assertTrue(worker.awaitTermination(10, TimeUnit.SECONDS));
        }
        assertEquals("OPEN", jdbc.queryForObject("select status from cash_register_sessions where id=?", String.class, cash));
    }

    // ---- concurrency ------------------------------------------------------------------------------------------------

    @Test void twoConcurrentAdministrativeClosesHaveASingleWinnerAndASingleAttribution() throws Exception {
        Actor owner = actor("CAJERO"), a = actor("ADMIN"), b = actor("ADMIN");
        long cash = open(owner, "10.00");
        List<MvcResult> results = concurrently(() -> w1(a, cash, "10", "Primer cierre sintetico"), () -> w1(b, cash, "10", "Segundo cierre sintetico"));
        List<Integer> statuses = results.stream().map(r -> r.getResponse().getStatus()).sorted().toList();
        assertEquals(List.of(200, 409), statuses);
        MvcResult loser = results.stream().filter(r -> r.getResponse().getStatus() == 409).findFirst().orElseThrow();
        assertEquals("CASH_REGISTER_ALREADY_CLOSED", readJson(loser).path("code").asString());
        var row = jdbc.queryForMap("select * from cash_register_sessions where id=?", cash);
        assertEquals("ADMINISTRATIVE", row.get("close_mode"));
        UUID closer = (UUID) row.get("closed_by_user_id");
        assertTrue(closer.equals(a.id()) || closer.equals(b.id()));
        assertEquals(closer.equals(a.id()) ? "Primer cierre sintetico" : "Segundo cierre sintetico", row.get("close_reason"),
                "the stored reason belongs to the winning actor, never mixed");
    }

    @Test void ownerCloseAndAdministrativeCloseRaceForTheSingleOpenToClosedTransition() throws Exception {
        Actor owner = actor("CAJERO"), admin = actor("ADMIN");
        long cash = open(owner, "10.00");
        List<MvcResult> results = concurrently(() -> post(owner, CASH + "/" + cash + "/close", "{\"countedAmount\":10}"),
                () -> w1(admin, cash, "10", REASON));
        assertEquals(List.of(200, 409), results.stream().map(r -> r.getResponse().getStatus()).sorted().toList());
        var row = jdbc.queryForMap("select * from cash_register_sessions where id=?", cash);
        if ("OWNER".equals(row.get("close_mode"))) {
            assertEquals(owner.id(), row.get("closed_by_user_id"));
            assertNull(row.get("close_reason"));
        } else {
            assertEquals("ADMINISTRATIVE", row.get("close_mode"));
            assertEquals(admin.id(), row.get("closed_by_user_id"));
            assertEquals(REASON, row.get("close_reason"));
        }
    }

    @Test void checkoutAndAdministrativeCloseQueuedOnTheSameCashLockStayConsistentInEitherOrder() throws Exception {
        Fixture f = fixture(); Actor owner = actor("CAJERO"), admin = actor("ADMIN");
        long cash = open(owner, "100.00");
        ObjectNode command = saleCommand(f);
        assertEquals(201, post(owner, "/api/v1/sales/operations", prepareBody(command).toString()).getResponse().getStatus());
        ExecutorService pool = Executors.newFixedThreadPool(2);
        MvcResult checkout, close;
        try (Connection blocker = dataSource.getConnection()) {
            blocker.setAutoCommit(false);
            int pid = lock(blocker, cash);
            Future<MvcResult> sale = pool.submit(() -> post(owner, "/api/v1/sales", command.toString()));
            Future<MvcResult> admins = pool.submit(() -> w1(admin, cash, "110", REASON));
            awaitBlockedBy(pid, 2);
            blocker.rollback();
            checkout = sale.get(20, TimeUnit.SECONDS); close = admins.get(20, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
            assertTrue(pool.awaitTermination(10, TimeUnit.SECONDS));
        }
        assertEquals(200, close.getResponse().getStatus());
        int sales = jdbc.queryForObject("select count(*) from sales where cash_register_session_id=?", Integer.class, cash);
        BigDecimal expected = jdbc.queryForObject("select expected_cash_amount from cash_register_sessions where id=?", BigDecimal.class, cash);
        if (checkout.getResponse().getStatus() == 201) {
            assertEquals(1, sales);
            assertEquals(0, new BigDecimal("110.00").compareTo(expected), "a sale that committed first is part of the expected cash");
        } else {
            assertTrue(checkout.getResponse().getStatus() == 409 || checkout.getResponse().getStatus() == 422, "checkout after the close is refused");
            assertEquals(0, sales);
            assertEquals(0, new BigDecimal("100.00").compareTo(expected));
            assertEquals("PREPARED", jdbc.queryForObject("select state from sale_operations where operation_id=?", String.class, UUID.fromString(command.path("operationId").asString())));
        }
    }

    @Test void preparedOperationOnAClosedCashIsNotExecutableAndVoidIsRefusedWithoutDoubleEffects() throws Exception {
        Fixture f = fixture(); Actor owner = actor("CAJERO"), admin = actor("ADMIN");
        long cash = open(owner, "100.00"); long sale = checkout(owner, f);
        ObjectNode pending = saleCommand(f);
        assertEquals(201, post(owner, "/api/v1/sales/operations", prepareBody(pending).toString()).getResponse().getStatus());
        assertEquals(200, w1(admin, cash, "110", REASON).getResponse().getStatus());
        var effects = commercial(f, cash);

        MvcResult executed = post(owner, "/api/v1/sales", pending.toString());
        assertTrue(executed.getResponse().getStatus() == 409 || executed.getResponse().getStatus() == 422);
        assertEquals(effects, commercial(f, cash), "no sale, payment or stock effect after the close");
        UUID operation = UUID.fromString(pending.path("operationId").asString());
        assertEquals("PREPARED", jdbc.queryForObject("select state from sale_operations where operation_id=?", String.class, operation));
        // The owner can cancel the stale preparation and nothing else changes.
        assertEquals(200, post(owner, "/api/v1/sales/operations/" + operation + "/cancel", null).getResponse().getStatus());
        // A void on the closed cash is refused: the close is final and no double effect appears.
        MvcResult voided = post(admin, "/api/v1/sales/" + sale + "/void", "{\"reason\":\"Anulacion sintetica posterior al cierre\"}");
        assertTrue(voided.getResponse().getStatus() == 409 || voided.getResponse().getStatus() == 422);
        assertEquals(effects, commercial(f, cash));
        assertEquals("COMPLETED", jdbc.queryForObject("select status from sales where id=?", String.class, sale));
    }

    // ---- session identity -------------------------------------------------------------------------------------------

    @Test void aRevokedSessionCannotCloseAnythingAndTheActorIsAlwaysTheSessionsOwner() throws Exception {
        Actor owner = actor("CAJERO"), admin = actor("ADMIN"), other = actor("ADMIN");
        long cash = open(owner, "10.00");
        assertEquals(204, mockMvc.perform(MockMvcRequestBuilders.post("/api/v1/auth/logout").with(session(admin.handle()))).andReturn().getResponse().getStatus());
        MvcResult revoked = w1(admin, cash, "10", REASON);
        assertEquals(401, revoked.getResponse().getStatus());
        assertEquals("OPEN", jdbc.queryForObject("select status from cash_register_sessions where id=?", String.class, cash));
        // Attribution always comes from the authenticated session, never from the request body.
        MvcResult forged = post(other, CASH + "/" + cash + "/administrative-close",
                "{\"countedAmount\":10,\"reason\":\"" + REASON + "\",\"closedByUserId\":\"" + owner.id() + "\",\"closeMode\":\"OWNER\"}");
        assertEquals(200, forged.getResponse().getStatus());
        var row = jdbc.queryForMap("select closed_by_user_id, close_mode from cash_register_sessions where id=?", cash);
        assertEquals(other.id(), row.get("closed_by_user_id"));
        assertEquals("ADMINISTRATIVE", row.get("close_mode"));
    }

    // ---- R0 / R1 -----------------------------------------------------------------------------------------------------

    @Test void supervisionReadsAreRestrictedPaginatedStableAndReadOnly() throws Exception {
        Actor c1 = actor("CAJERO"), c2 = actor("CAJERO"), c3 = actor("CAJERO");
        long k1 = open(c1, "1.00"), k2 = open(c2, "2.00"), k3 = open(c3, "3.00");
        assertEquals(200, post(c2, CASH + "/" + k2 + "/close", "{\"countedAmount\":2}").getResponse().getStatus());
        var before = jdbc.queryForMap("select (select count(*) from sales) s, (select count(*) from sale_operations) o, (select count(*) from cash_register_sessions) c");

        for (Actor reader : List.of(actor("ADMIN"), actor("SUPERVISOR"))) {
            MvcResult page = get(reader, CASH + "?size=2");
            assertEquals(200, page.getResponse().getStatus()); assertNoStore(page);
            JsonNode body = readJson(page);
            assertEquals(2, body.path("items").size()); assertEquals(0, body.path("page").asInt()); assertEquals(2, body.path("size").asInt());
            assertTrue(body.path("totalItems").asLong() >= 3);
            // Stable total order across pages: no gaps, no duplicates, newest first.
            List<JsonNode> all = allSessions(reader);
            assertEquals(body.path("totalItems").asLong(), all.size());
            assertEquals(all.size(), all.stream().map(n -> n.path("id").asLong()).distinct().count());
            List<JsonNode> sorted = new ArrayList<>(all);
            sorted.sort(Comparator.<JsonNode, String>comparing(n -> n.path("openedAt").asString()).thenComparingLong(n -> n.path("id").asLong()).reversed());
            assertEquals(sorted.stream().map(n -> n.path("id").asLong()).toList(), all.stream().map(n -> n.path("id").asLong()).toList());
            Set<Long> ids = new HashSet<>(all.stream().map(n -> n.path("id").asLong()).toList());
            assertTrue(ids.containsAll(List.of(k1, k2, k3)));
            for (JsonNode item : all) assertFalse(item.has("closeReason") || item.has("notes"));
            JsonNode own = find(readJson(get(reader, CASH + "?status=CLOSED&size=100")), k2);
            assertNotNull(own); assertEquals("OWNER", own.path("closeMode").asString()); assertEquals(c2.id().toString(), own.path("closedByUserId").asString());
            assertEquals(c2.id().toString(), own.path("openedByUserId").asString()); assertTrue(own.path("openedByUsername").asString().startsWith("cash_authz_"));
            assertNull(find(readJson(get(reader, CASH + "?status=CLOSED&size=100")), k1));
            assertNotNull(find(readJson(get(reader, CASH + "?status=OPEN&size=100")), k1));
            assertEquals(422, get(reader, CASH + "?status=BOGUS").getResponse().getStatus());
            assertEquals(400, get(reader, CASH + "?page=-1").getResponse().getStatus());
            assertEquals(400, get(reader, CASH + "?size=0").getResponse().getStatus());
            assertEquals(400, get(reader, CASH + "?size=101").getResponse().getStatus());
            assertEquals(400, get(reader, CASH + "?page=100001").getResponse().getStatus());
        }
        for (Actor denied : List.of(actor("CAJERO"), actor("ADMIN", "CAJERO"), actor("SUPERVISOR", "CAJERO"), actor("ALMACENERO"))) {
            assertEquals(403, get(denied, CASH).getResponse().getStatus());
            assertEquals(403, get(denied, CASH + "/" + k1 + "/operations").getResponse().getStatus());
        }
        assertEquals(401, mockMvc.perform(MockMvcRequestBuilders.get(CASH).with(origin())).andReturn().getResponse().getStatus());
        assertEquals(before, jdbc.queryForMap("select (select count(*) from sales) s, (select count(*) from sale_operations) o, (select count(*) from cash_register_sessions) c"));
    }

    @Test void operationsOfASelectedCashExposeOnlyPresentationDataAndDeclareTheirCoverage() throws Exception {
        Fixture f = fixture(); Actor owner = actor("CAJERO"), other = actor("CAJERO"), supervisor = actor("SUPERVISOR");
        long cash = open(owner, "100.00"); long otherCash = open(other, "5.00");
        long sale = checkout(owner, f);
        ObjectNode pending = saleCommand(f);
        assertEquals(201, post(owner, "/api/v1/sales/operations", prepareBody(pending).toString()).getResponse().getStatus());
        ObjectNode cancelled = saleCommand(f);
        assertEquals(201, post(owner, "/api/v1/sales/operations", prepareBody(cancelled).toString()).getResponse().getStatus());
        assertEquals(200, post(owner, "/api/v1/sales/operations/" + cancelled.path("operationId").asString() + "/cancel", null).getResponse().getStatus());
        checkout(other, f);
        // Legacy (protocol 0) history: attributable only when its sale is stored.
        UUID legacyWithSale = UUID.randomUUID(), tombstone = UUID.randomUUID();
        long legacySale = jdbc.queryForObject("""
                insert into sales(cash_register_session_id,warehouse_id,sale_number,status,subtotal_amount,discount_amount,total_amount,paid_amount,change_amount,sold_at,created_by)
                values(?,?,?,'COMPLETED',0,0,0,0,0,now(),'synthetic') returning id
                """, Long.class, cash, f.warehouse(), "LEG-" + UUID.randomUUID().toString().substring(0, 8));
        jdbc.update("insert into sale_operations(actor_user_id,operation_id,request_hash,sale_id) values(?,?,?,?)", owner.id(), legacyWithSale, "c".repeat(64), legacySale);
        jdbc.update("insert into sale_operations(actor_user_id,operation_id,request_hash,sale_id) values(?,?,?,null)", owner.id(), tombstone, "d".repeat(64));
        var before = jdbc.queryForMap("select (select count(*) from sales) s, (select count(*) from sale_operations) o");

        MvcResult response = get(supervisor, CASH + "/" + cash + "/operations?size=100");
        assertEquals(200, response.getResponse().getStatus()); assertNoStore(response);
        JsonNode items = readJson(response).path("items");
        Map<String, JsonNode> byId = new java.util.HashMap<>();
        for (JsonNode item : items) byId.put(item.path("operationId").asString(), item);
        assertEquals("PREPARED", byId.get(pending.path("operationId").asString()).path("state").asString());
        assertEquals(0, new BigDecimal("10.00").compareTo(byId.get(pending.path("operationId").asString()).path("preparedTotal").decimalValue()));
        assertEquals("CANCELLED", byId.get(cancelled.path("operationId").asString()).path("state").asString());
        assertTrue(byId.get(cancelled.path("operationId").asString()).path("preparedTotal").isNull());
        JsonNode completed = byId.get(command(sale));
        assertEquals("COMPLETED", completed.path("state").asString()); assertEquals(sale, completed.path("saleId").asLong());
        assertTrue(completed.path("preparedTotal").isNull());
        assertTrue(byId.containsKey(legacyWithSale.toString()), "legacy completed operations with a stored sale are covered");
        assertEquals("LEGACY", byId.get(legacyWithSale.toString()).path("origin").asString());
        assertFalse(byId.containsKey(tombstone.toString()), "a legacy tombstone carries no cash reference and cannot be attributed (documented limit)");
        assertEquals(4, items.size());
        // Other owners' operations never leak into this cash.
        long foreign = jdbc.queryForObject("select count(*) from sale_operations where actor_user_id=?", Long.class, other.id());
        assertEquals(1, foreign);
        assertFalse(items.toString().contains(jdbc.queryForObject("select operation_id::text from sale_operations where actor_user_id=?", String.class, other.id())));
        // Only presentation data: exact key set, no snapshots, customer data or payment references.
        Set<String> keys = new HashSet<>(); items.get(0).propertyNames().forEach(keys::add);
        assertEquals(Set.of("operationId", "protocolVersion", "origin", "state", "saleId", "saleNumber", "quoteId", "receiptType",
                "documentStatus", "preparedTotal", "createdAt", "updatedAt"), keys);
        // State filter, pagination and unknown resources.
        assertEquals(1, readJson(get(supervisor, CASH + "/" + cash + "/operations?state=PREPARED")).path("items").size());
        assertEquals(2, readJson(get(supervisor, CASH + "/" + cash + "/operations?size=2")).path("items").size());
        assertEquals(422, get(supervisor, CASH + "/" + cash + "/operations?state=RESULT_UNAVAILABLE").getResponse().getStatus());
        assertEquals(404, get(supervisor, CASH + "/" + Long.MAX_VALUE + "/operations").getResponse().getStatus());
        assertEquals(1, readJson(get(supervisor, CASH + "/" + otherCash + "/operations")).path("items").size());
        // A completed operation whose result is no longer retrievable is still visible (RESULT_UNAVAILABLE).
        jdbc.update("update sale_operations set sale_id=null where operation_id=?", UUID.fromString(command(sale)));
        JsonNode unavailable = readJson(get(supervisor, CASH + "/" + cash + "/operations?size=100")).path("items");
        boolean found = false;
        for (JsonNode item : unavailable) if (item.path("operationId").asString().equals(command(sale))) { found = true; assertEquals("COMPLETED", item.path("state").asString()); assertTrue(item.path("saleId").isNull()); }
        assertTrue(found, "RESULT_UNAVAILABLE stays attributable through its captured original cash");
        assertEquals(before, jdbc.queryForMap("select (select count(*) from sales) s, (select count(*) from sale_operations) o"));
    }

    // ---- helpers ----------------------------------------------------------------------------------------------------

    private Actor actor(String... roles) throws Exception {
        UUID id = UUID.randomUUID();
        String username = "cash_authz_" + id.toString().replace("-", "");
        String email = username + "@example.invalid", password = "Synthetic#" + UUID.randomUUID();
        assertEquals(1, jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)", id, username, email, passwords.encode(password)));
        for (String role : roles) assertEquals(1, jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name=?", id, role));
        return new Actor(id, login(email, password));
    }

    private Fixture fixture() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD), suffix = "CS" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        long category = createCategory(token, suffix), unit = createUnit(token, suffix), warehouse = createWarehouse(token, suffix);
        long product = createProduct(token, category, unit, suffix, BigDecimal.TEN);
        registerInitialStock(token, product, warehouse, BigDecimal.valueOf(100), "Synthetic cash supervision");
        return new Fixture(warehouse, product);
    }

    private long open(Actor actor, String opening) throws Exception {
        MvcResult result = post(actor, CASH + "/open", "{\"openingAmount\":" + opening + ",\"notes\":\"observacion sintetica\"}");
        assertEquals(201, result.getResponse().getStatus());
        return readJson(result).path("id").asLong();
    }

    private ObjectNode saleCommand(Fixture f) {
        ObjectNode body = objectMapper.createObjectNode().put("warehouseId", f.warehouse()).put("operationId", UUID.randomUUID().toString()).put("confirmedTotal", 10);
        body.putArray("items").addObject().put("productId", f.product()).put("quantity", 1).put("discountAmount", 0).put("confirmedUnitPrice", 10);
        body.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 10);
        return body;
    }

    private ObjectNode prepareBody(ObjectNode command) {
        ObjectNode body = objectMapper.createObjectNode().put("protocolVersion", 1).put("origin", "POS").put("operationId", command.path("operationId").asString());
        body.set("command", command.deepCopy());
        body.putObject("receiptIntent").put("receiptType", "TICKET").putNull("payload");
        return body;
    }

    private final Map<Long, String> operationOfSale = new java.util.HashMap<>();
    private String command(long sale) { return operationOfSale.get(sale); }

    private long checkout(Actor actor, Fixture f) throws Exception {
        ObjectNode command = saleCommand(f);
        assertEquals(201, post(actor, "/api/v1/sales/operations", prepareBody(command).toString()).getResponse().getStatus());
        MvcResult done = post(actor, "/api/v1/sales", command.toString());
        assertEquals(201, done.getResponse().getStatus());
        long sale = readJson(done).path("id").asLong();
        operationOfSale.put(sale, command.path("operationId").asString());
        return sale;
    }

    private MvcResult w1(Actor actor, long cash, String counted, String reason) throws Exception {
        ObjectNode body = objectMapper.createObjectNode().put("countedAmount", new BigDecimal(counted)).put("reason", reason);
        return post(actor, CASH + "/" + cash + "/administrative-close", body.toString());
    }

    private MvcResult post(Actor actor, String path, String body) throws Exception {
        var request = MockMvcRequestBuilders.post(path).with(session(actor.handle()));
        if (body != null) request.contentType(APPLICATION_JSON).content(body);
        return mockMvc.perform(request).andReturn();
    }

    private MvcResult get(Actor actor, String path) throws Exception {
        return mockMvc.perform(MockMvcRequestBuilders.get(path).with(session(actor.handle()))).andReturn();
    }

    private void assertNoStore(MvcResult result) {
        String cache = result.getResponse().getHeader(CACHE_CONTROL);
        assertNotNull(cache); assertTrue(cache.contains("no-store"));
    }

    private void assertNoSensitiveBody(MvcResult result) throws Exception {
        String body = result.getResponse().getContentAsString();
        for (String field : List.of("openedByUserId", "openingAmount", "countedAmount", "expectedCashAmount", "differenceAmount", "closeReason", "stackTrace"))
            assertFalse(body.contains(field), field);
    }

    private Map<String, Object> state(long cash) {
        return jdbc.queryForMap("""
                select c.*, (select count(*) from sales) sales, (select count(*) from sale_payments) payments,
                       (select count(*) from inventory_movements) movements
                from cash_register_sessions c where c.id=?
                """, cash);
    }

    private Map<String, Object> commercial(Fixture f, long cash) {
        return jdbc.queryForMap("""
                select (select count(*) from sales where cash_register_session_id=?) sales,
                       (select count(*) from sale_payments p join sales s on s.id=p.sale_id where s.cash_register_session_id=?) payments,
                       (select count(*) from inventory_movements where warehouse_id=?) movements,
                       (select sum(quantity) from stock_balances where warehouse_id=?) stock
                """, cash, cash, f.warehouse(), f.warehouse());
    }

    private JsonNode find(JsonNode page, long id) {
        for (JsonNode item : page.path("items")) if (item.path("id").asLong() == id) return item;
        return null;
    }

    private List<JsonNode> allSessions(Actor reader) throws Exception { return sessions(reader, ""); }

    private List<JsonNode> sessions(Actor reader, String filter) throws Exception {
        List<JsonNode> all = new ArrayList<>();
        for (int page = 0; ; page++) {
            JsonNode body = readJson(get(reader, CASH + "?" + filter + "size=100&page=" + page));
            body.path("items").forEach(all::add);
            if (page + 1 >= body.path("totalPages").asInt()) return all;
        }
    }

    private int lock(Connection blocker, long cash) throws Exception {
        try (PreparedStatement statement = blocker.prepareStatement("select id from cash_register_sessions where id=? for update")) {
            statement.setLong(1, cash);
            try (var rows = statement.executeQuery()) { assertTrue(rows.next()); }
        }
        try (var statement = blocker.createStatement(); var rows = statement.executeQuery("select pg_backend_pid()")) { rows.next(); return rows.getInt(1); }
    }

    private void awaitBlockedBy(int pid, int waiters) throws InterruptedException {
        long end = System.nanoTime() + TimeUnit.SECONDS.toNanos(2);
        while (System.nanoTime() < end) {
            // Row-lock waiters queue behind each other (the second waits for the first one's tuple lock), so every
            // waiter is counted, whichever session it is directly blocked by, as long as the controlled holder is in the chain.
            Integer count = jdbc.queryForObject("select count(*) from pg_stat_activity where wait_event_type='Lock' and datname=current_database() and pid<>pg_backend_pid()", Integer.class);
            if (count != null && count >= waiters) return;
            Thread.sleep(5);
        }
        fail("Expected " + waiters + " real PostgreSQL waiters blocked by controlled transaction " + pid);
    }

    @SafeVarargs
    private List<MvcResult> concurrently(Callable<MvcResult>... operations) throws Exception {
        CyclicBarrier start = new CyclicBarrier(operations.length);
        ExecutorService workers = Executors.newFixedThreadPool(operations.length);
        try {
            List<Future<MvcResult>> futures = new ArrayList<>();
            for (Callable<MvcResult> operation : operations) futures.add(workers.submit(() -> { start.await(10, TimeUnit.SECONDS); return operation.call(); }));
            List<MvcResult> results = new ArrayList<>();
            for (Future<MvcResult> future : futures) results.add(future.get(20, TimeUnit.SECONDS));
            return results;
        } finally {
            workers.shutdownNow();
            assertTrue(workers.awaitTermination(10, TimeUnit.SECONDS));
        }
    }
}
