package com.erppos.backend.integration;

import com.erppos.backend.erp.reports.domain.port.ReportsQueryPort;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import javax.sql.DataSource;
import java.math.BigDecimal;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static com.erppos.backend.integration.SessionTestSupport.origin;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.springframework.http.HttpHeaders.CACHE_CONTROL;
import static org.springframework.http.MediaType.APPLICATION_JSON;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Timeout(45)
class CashRegisterAuthorizationIntegrationTest extends AbstractHttpIntegrationTest {

    private static final String CASH = "/api/v1/cash-registers";
    private static final String REPORT = "/api/v1/reports/cash-registers/{id}";
    private static final long MISSING_CASH = Long.MAX_VALUE;
    private static final String NOTE = "observacion sintetica";

    @Autowired JdbcTemplate jdbc;
    @Autowired DataSource dataSource;
    @Autowired PasswordEncoder passwords;
    @MockitoSpyBean ReportsQueryPort reportQueries;

    private record Actor(UUID id, String handle) {}

    @Test
    void cashiersCanReadOnlyTheirOwnOpenAndClosedCashAndNotesStayPrivate() throws Exception {
        Actor cashier = actor("CAJERO");
        Actor other = actor("CAJERO");
        long ownClosed = openCash(cashier.handle(), BigDecimal.TEN, NOTE);
        closeCash(cashier.handle(), ownClosed, BigDecimal.TEN, NOTE);
        assertDenied(404, perform(get(CASH + "/current"), cashier));
        long ownOpen = openCash(cashier.handle(), BigDecimal.TEN, NOTE);
        long foreignClosed = openCash(other.handle(), BigDecimal.TEN, NOTE);
        closeCash(other.handle(), foreignClosed, BigDecimal.TEN, NOTE);
        long foreignOpen = openCash(other.handle(), BigDecimal.TEN, NOTE);

        var current = perform(get(CASH + "/current"), cashier);
        assertEquals(200, current.getResponse().getStatus());
        assertEquals(ownOpen, readJson(current).path("id").asLong());
        assertTrue(readJson(current).path("notes").asText().contains(NOTE));
        assertDetail(cashier, cashier, ownOpen, "OPEN");
        assertDetail(cashier, cashier, ownClosed, "CLOSED");
        assertDetail(other, other, foreignOpen, "OPEN");
        assertDetail(other, other, foreignClosed, "CLOSED");
        JsonNode missing = assertDenied(404, perform(get(CASH + "/{id}", MISSING_CASH), cashier));
        assertEquals(missing, assertDenied(404, perform(get(CASH + "/{id}", foreignOpen), cashier)));
        assertEquals(missing, assertDenied(404, perform(get(CASH + "/{id}", foreignClosed), cashier)));
    }

    @Test
    void roleMatrixPermitsSupervisedReadsButNeverDelegatedClosure() throws Exception {
        Actor owner = actor("CAJERO");
        long closed = openCash(owner.handle(), BigDecimal.TEN, NOTE);
        closeCash(owner.handle(), closed, BigDecimal.TEN, NOTE);
        long open = openCash(owner.handle(), BigDecimal.TEN, NOTE);

        for (String role : List.of("ADMIN", "SUPERVISOR")) {
            Actor supervisor = actor(role);
            Actor mixed = actor(role, "CAJERO");
            assertDetail(supervisor, owner, open, "OPEN");
            assertDetail(supervisor, owner, closed, "CLOSED");
            assertDenied(404, perform(get(CASH + "/{id}", MISSING_CASH), supervisor));

            var baseline = commercialState();
            for (Actor nonOwner : List.of(supervisor, mixed)) {
                var missing = assertDenied(404, perform(closeRequest(MISSING_CASH), nonOwner));
                assertEquals(missing, assertDenied(404, perform(closeRequest(open), nonOwner)));
                assertEquals(missing, assertDenied(404, perform(closeRequest(closed), nonOwner)));
            }
            assertEquals(baseline, commercialState());

            for (long id : new long[] {open, closed}) {
                assertDenied(404, perform(get(CASH + "/{id}", id), mixed));
                var report = perform(get(REPORT, id), supervisor);
                assertNoStore(200, report);
                JsonNode body = readJson(report);
                assertTrue(body.has("totalSales") && body.has("salesByPaymentMethod"));
                assertFalse(body.has("openedByUserId") || body.has("notes"));
            }
            assertDenied(404, perform(get(REPORT, MISSING_CASH), supervisor));
            clearInvocations(reportQueries);
            assertDenied(403, perform(get(REPORT, open), mixed));
            assertDenied(403, perform(get(REPORT, closed), mixed));
            assertDenied(403, perform(get(REPORT, open), owner));
            verify(reportQueries, never()).cashRegister(anyLong());

            for (Actor operator : List.of(supervisor, mixed)) {
                long own = openCash(operator.handle(), BigDecimal.TEN, NOTE);
                assertDetail(operator, operator, own, "OPEN");
                MvcResult ownClose = perform(closeRequest(own), operator);
                assertNoStore(200, ownClose);
                JsonNode body = readJson(ownClose);
                assertEquals("CLOSED", body.path("status").textValue());
                assertTrue(body.path("notes").asText().contains(NOTE));
                assertEquals(0, BigDecimal.TEN.compareTo(body.path("expectedCashAmount").decimalValue()));
                assertEquals(0, BigDecimal.ZERO.compareTo(body.path("differenceAmount").decimalValue()));
                assertDenied(409, perform(closeRequest(own), operator));
                assertDetail(operator, operator, own, "CLOSED");
            }
        }
    }

    @Test
    void sessionAdmissionRejectsAbsentRevokedInactiveAndInsufficientActors() throws Exception {
        Actor warehouse = actor("ALMACENERO");
        Actor noRoles = actor();
        Actor revoked = actor("CAJERO");
        Actor inactive = actor("ADMIN");
        assertEquals(1, jdbc.update("update auth_sessions set revoked_at=now() where user_id=?", revoked.id()));
        assertEquals(1, jdbc.update("update users set active=false where id=?", inactive.id()));
        var baseline = commercialState();
        for (Actor denied : new Actor[] {null, revoked, inactive, warehouse, noRoles}) {
            int status = denied == warehouse || denied == noRoles ? 403 : 401;
            assertDenied(status, perform(openRequest(), denied));
            assertDenied(status, perform(get(CASH + "/current"), denied));
            assertDenied(status, perform(get(CASH + "/{id}", MISSING_CASH), denied));
            assertDenied(status, perform(closeRequest(MISSING_CASH), denied));
            assertDenied(status, perform(get(REPORT, MISSING_CASH), denied));
        }
        assertEquals(baseline, commercialState());
    }

    @Test
    void currentSessionUsesLiveRolesWhenCashierRoleIsAdded() throws Exception {
        Actor owner = actor("CAJERO");
        Actor supervisor = actor("SUPERVISOR");
        long cash = openCash(owner.handle(), BigDecimal.TEN, NOTE);
        assertDetail(supervisor, owner, cash, "OPEN");
        assertNoStore(200, perform(get(REPORT, cash), supervisor));
        addRole(supervisor.id(), "CAJERO");
        assertDenied(404, perform(get(CASH + "/{id}", cash), supervisor));
        assertDenied(403, perform(get(REPORT, cash), supervisor));
    }

    @Test
    void simultaneousOwnOpensAndClosesAllowOnlyOneTransition() throws Exception {
        Actor cashier = actor("CAJERO");
        var openStatuses = concurrently(() -> perform(openRequest(), cashier));
        assertEquals(List.of(201, 409), openStatuses);
        var openIds = jdbc.queryForList("select id from cash_register_sessions where opened_by_user_id=? and status='OPEN'",
                Long.class, cashier.id());
        assertEquals(1, openIds.size());
        long id = openIds.get(0);
        var closeStatuses = concurrently(() -> perform(closeRequest(id), cashier));
        assertEquals(List.of(200, 409), closeStatuses);
        assertDetail(cashier, cashier, id, "CLOSED");
        assertEquals(1L, jdbc.queryForObject("select count(*) from cash_register_sessions where opened_by_user_id=?",
                Long.class, cashier.id()));
    }

    @Test
    void deniedCloseCompletesBeforeIndependentOwnerLockIsReleased() throws Exception {
        Actor owner = actor("CAJERO");
        Actor other = actor("SUPERVISOR");
        long id = openCash(owner.handle(), BigDecimal.TEN, NOTE);
        var baseline = commercialState();
        ExecutorService worker = Executors.newSingleThreadExecutor();
        try (Connection blocker = dataSource.getConnection()) {
            blocker.setAutoCommit(false);
            try (PreparedStatement lock = blocker.prepareStatement("select id from cash_register_sessions where id=? for update")) {
                lock.setLong(1, id);
                try (var locked = lock.executeQuery()) {
                    assertTrue(locked.next());
                }
                Future<MvcResult> denied = worker.submit(() -> perform(closeRequest(id), other));
                assertDenied(404, denied.get(10, TimeUnit.SECONDS));
                assertEquals(baseline, commercialState());
            } finally {
                blocker.rollback();
            }
        } finally {
            worker.shutdownNow();
            assertTrue(worker.awaitTermination(10, TimeUnit.SECONDS));
        }
    }

    private List<Integer> concurrently(Callable<MvcResult> operation) throws Exception {
        CyclicBarrier start = new CyclicBarrier(2);
        ExecutorService workers = Executors.newFixedThreadPool(2);
        Callable<Integer> request = () -> {
            start.await(10, TimeUnit.SECONDS);
            return operation.call().getResponse().getStatus();
        };
        try {
            var first = workers.submit(request);
            var second = workers.submit(request);
            return List.of(first.get(15, TimeUnit.SECONDS), second.get(15, TimeUnit.SECONDS))
                    .stream().sorted().toList();
        } finally {
            workers.shutdownNow();
            assertTrue(workers.awaitTermination(10, TimeUnit.SECONDS));
        }
    }

    private void assertDetail(Actor viewer, Actor owner, long id, String state) throws Exception {
        MvcResult result = perform(get(CASH + "/{id}", id), viewer);
        assertNoStore(200, result);
        JsonNode body = readJson(result);
        assertEquals(id, body.path("id").asLong());
        assertEquals(owner.id().toString(), body.path("openedByUserId").textValue());
        assertEquals(state, body.path("status").textValue());
        assertTrue(body.path("notes").isNull());
        assertTrue(body.has("openingAmount") && body.has("countedAmount") && body.has("expectedCashAmount")
                && body.has("differenceAmount") && body.has("openedAt") && body.has("closedAt"));
    }

    private ObjectNode assertDenied(int status, MvcResult result) throws Exception {
        assertNoStore(status, result);
        ObjectNode body = (ObjectNode) readJson(result);
        assertEquals(status, body.path("status").asInt());
        for (String field : List.of("openedByUserId", "openingAmount", "countedAmount", "expectedCashAmount",
                "differenceAmount", "openedAt", "closedAt", "notes", "totalSales", "salesByPaymentMethod", "stackTrace")) {
            assertFalse(body.has(field), field);
        }
        assertFalse(body.toString().contains(NOTE));
        body.remove(List.of("path", "traceId", "timestamp"));
        return body;
    }

    private void assertNoStore(int status, MvcResult result) {
        assertEquals(status, result.getResponse().getStatus());
        String cacheControl = result.getResponse().getHeader(CACHE_CONTROL);
        assertNotNull(cacheControl);
        assertTrue(cacheControl.contains("no-store"));
    }

    private MvcResult perform(MockHttpServletRequestBuilder request, Actor actor) throws Exception {
        return mockMvc.perform(actor == null ? request.with(origin()) : request.with(session(actor.handle()))).andReturn();
    }

    private MockHttpServletRequestBuilder openRequest() {
        return post(CASH + "/open").contentType(APPLICATION_JSON).content("{\"openingAmount\":10}");
    }

    private MockHttpServletRequestBuilder closeRequest(long id) {
        return post(CASH + "/{id}/close", id).contentType(APPLICATION_JSON).content("{\"countedAmount\":10}");
    }

    private Actor actor(String... roles) throws Exception {
        UUID id = UUID.randomUUID();
        String username = "cash_authz_" + id.toString().replace("-", "");
        String email = username + "@example.invalid";
        String password = "Synthetic#" + UUID.randomUUID();
        assertEquals(1, jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)",
                id, username, email, passwords.encode(password)));
        for (String role : roles) addRole(id, role);
        return new Actor(id, login(email, password));
    }

    private void addRole(UUID id, String role) {
        assertEquals(1, jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name=?", id, role));
    }

    private List<Map<String, Object>> commercialState() {
        return jdbc.queryForList("""
                select (select count(*) from cash_register_sessions) as cash_count,
                       (select count(*) from cash_register_sessions where status='CLOSED') as closed_count,
                       (select count(*) from sales) as sales_count,
                       (select count(*) from sale_payments) as payment_count,
                       (select count(*) from inventory_movements) as movement_count
                """);
    }
}
