package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.COOKIE;
import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static com.erppos.backend.integration.SessionTestSupport.cookieOnly;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.time.OffsetDateTime;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.mockito.invocation.InvocationOnMock;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.util.AopTestUtils;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionStatus;
import org.springframework.transaction.TransactionSystemException;

import com.erppos.backend.erp.security.application.login.LoginThrottleService;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import jakarta.servlet.http.Cookie;

/**
 * SEC-SESSION-1D: resultados inciertos y condiciones limite de la admision de login sobre PostgreSQL real.
 * <ul>
 * <li>K4: el fin de la transaccion se pierde DESPUES de un commit real (o tras un rollback real). El servidor responde
 * 503 {@code unknown}, nunca emite cookie ni credencial y el cliente reconcilia por el bootstrap.</li>
 * <li>Vigencia evaluada tras adquirir todos los locks (una espera no extiende una sesion vencida).</li>
 * <li>Cuenta contabilizada por el throttle distinta del principal autenticado (carrera de identificadores).</li>
 * <li>BCrypt: ninguna contrasena de mas de 72 bytes se trunca en silencio.</li>
 * <li>Bootstrap {@code GET /auth/session}: identidad nunca cruzada y codigos discriminantes.</li>
 * </ul>
 * Solo datos sinteticos; ninguna credencial se imprime.
 */
@TestPropertySource(properties = "app.security.session.lock-timeout=PT5S")
class SessionOutcomeIntegrationTest extends AbstractSessionIntegrationTest {

    /** Como se pierde el final de la transaccion: tras un commit real o tras un rollback real. */
    enum Loss {
        COMMIT_THEN_LOSE, ROLLBACK_THEN_LOSE
    }

    /** Solo la transaccion de create/revoke del almacen es afectada (el throttle y las lecturas no). */
    private static final ThreadLocal<Loss> IN_FLIGHT = new ThreadLocal<>();

    @MockitoSpyBean
    private AuthSessionStore spyStore;
    @MockitoSpyBean
    private PlatformTransactionManager spyTransactions;
    @MockitoSpyBean
    private LoginThrottleService spyThrottle;
    @Autowired
    private ObjectMapper json;

    private volatile Loss armed;

    @BeforeEach
    void wire() {
        doAnswer(invocation -> {
            Loss loss = IN_FLIGHT.get();
            TransactionStatus status = invocation.getArgument(0);
            if (loss == null || !status.isNewTransaction()) {
                return invocation.callRealMethod();
            }
            IN_FLIGHT.remove();
            if (loss == Loss.COMMIT_THEN_LOSE) {
                invocation.callRealMethod();
            } else {
                ((PlatformTransactionManager) invocation.getMock()).rollback(status);
            }
            throw new TransactionSystemException("synthetic: the end of the transaction was lost");
        }).when(spyTransactions).commit(any());
        doAnswer(this::withArmedLoss).when(spyStore).create(any());
        doAnswer(this::withArmedLoss).when(spyStore).revoke(any(), any());
        doAnswer(invocation -> {
            var result = invocation.callRealMethod();
            if (armed != null) IN_FLIGHT.set(armed);
            return result;
        }).when(AopTestUtils.<AuthSessionStore>getUltimateTargetObject(spyStore)).rotate(any());
    }

    @AfterEach
    void cleanUp() {
        armed = null;
        IN_FLIGHT.remove();
        Mockito.reset(spyStore, spyTransactions, spyThrottle);
    }

    private Object withArmedLoss(InvocationOnMock invocation) throws Throwable {
        IN_FLIGHT.set(armed);
        try {
            return invocation.callRealMethod();
        } finally {
            IN_FLIGHT.remove();
        }
    }

    // ---------- resultado incierto (K4) ----------

    @Test
    void formalPasswordRotationWithLostCommitNeverEmitsCredential() throws Exception {
        UUID user = newUser(true);
        String before = loginHandle(user);
        armed = Loss.COMMIT_THEN_LOSE;
        MvcResult result;
        try {
            result = mockMvc.perform(post("/api/v1/auth/password/change").with(session(before))
                    .contentType(MediaType.APPLICATION_JSON).content(json.createObjectNode()
                            .put("currentPassword", "synthetic-" + user)
                            .put("newPassword", "Frase nueva sintética " + user).toString())).andReturn();
        } finally {
            armed = null;
        }
        assertEquals(503, result.getResponse().getStatus());
        assertEquals("unknown", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertNull(result.getResponse().getHeader("Set-Cookie"));
        assertEquals(1, userVersion(user));
        assertEquals(401, me(before).getResponse().getStatus());
        assertNotNull(jdbc.queryForObject("select replaced_by from auth_sessions where id=?",
                UUID.class, SessionTestSupport.sessionIdOf(before)));
    }

    @Test
    void aLostCommitOnLoginIsAnUnknownOutcomeWithoutCookieAndTheSessionItCommittedStaysUnreachable() throws Exception {
        UUID user = newUser(true);
        armed = Loss.COMMIT_THEN_LOSE;
        MvcResult lost = login(user, null, null);
        assertUnknown(lost);
        assertEquals(1, count(user), "the commit really happened: the client cannot tell and must not assume it");

        armed = null;
        String handle = loginHandle(user);
        assertEquals(2, count(user), "a fresh login is not blocked by the orphan: nobody holds its credential");
        assertEquals(200, me(handle).getResponse().getStatus());
    }

    @Test
    void aRollbackReportedAsLostIsStillUnknownToTheClientAndLeavesNoSession() throws Exception {
        UUID user = newUser(true);
        armed = Loss.ROLLBACK_THEN_LOSE;
        assertUnknown(login(user, null, null));
        assertEquals(0, count(user));
        armed = null;
        assertEquals(200, me(loginHandle(user)).getResponse().getStatus());
    }

    @Test
    void aSubstitutionWhoseCommitWasLostIsReconciledByTheBootstrapAndNothingIsAdoptedSilently() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        UUID s1 = SessionTestSupport.sessionIdOf(h1);
        armed = Loss.COMMIT_THEN_LOSE;
        assertUnknown(login(user, SessionTestSupport.Handle.parse(h1).cookie(), bindingOf(h1)));

        // El servidor SI sustituyo: la predecesora termino y tiene sucesora; el cliente solo conserva la cookie anterior.
        var predecessor = jdbc.queryForMap("select revoked_at, replaced_by from auth_sessions where id=?", s1);
        assertNotNull(predecessor.get("revoked_at"));
        assertNotNull(predecessor.get("replaced_by"));
        assertEquals(2, count(user));

        armed = null;
        MvcResult bootstrap = bootstrap(h1);
        assertFailure(bootstrap, "CREDENTIAL_SUPERSEDED");
        MvcResult discard = mockMvc.perform(post("/api/v1/auth/credential/discard").header("Origin", ORIGIN)
                .cookie(new Cookie(COOKIE, SessionTestSupport.Handle.parse(h1).cookie()))
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andReturn();
        assertEquals(204, discard.getResponse().getStatus());
        assertTrue(discard.getResponse().getHeader(HttpHeaders.SET_COOKIE).contains("Max-Age=0"));
        assertEquals(200, me(loginHandle(user)).getResponse().getStatus(), "after discarding, a fresh login proceeds");
    }

    @Test
    void aSubstitutionWhoseRollbackWasReportedAsLostLeavesThePredecessorAdmittedAndTheBootstrapProvesIt() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        UUID s1 = SessionTestSupport.sessionIdOf(h1);
        armed = Loss.ROLLBACK_THEN_LOSE;
        assertUnknown(login(user, SessionTestSupport.Handle.parse(h1).cookie(), bindingOf(h1)));
        armed = null;

        assertEquals(1, count(user));
        assertNull(jdbc.queryForMap("select revoked_at from auth_sessions where id=?", s1).get("revoked_at"));
        MvcResult bootstrap = bootstrap(h1);
        assertEquals(200, bootstrap.getResponse().getStatus());
        assertEquals(bindingOf(h1).toString(), json.readTree(bootstrap.getResponse().getContentAsString()).path("bindingId").asText());
        assertNull(bootstrap.getResponse().getHeader(HttpHeaders.SET_COOKIE));
    }

    @Test
    void aLostCommitOnLogoutIsUnknownAndBothOutcomesAreReconciledByTheBootstrap() throws Exception {
        UUID user = newUser(true);
        String committed = loginHandle(user);
        armed = Loss.COMMIT_THEN_LOSE;
        MvcResult lost = mockMvc.perform(post("/api/v1/auth/logout").with(session(committed))).andReturn();
        assertUnknown(lost);
        armed = null;
        assertFailure(bootstrap(committed), "CREDENTIAL_ENDED");

        String rolledBack = loginHandle(user);
        armed = Loss.ROLLBACK_THEN_LOSE;
        assertUnknown(mockMvc.perform(post("/api/v1/auth/logout").with(session(rolledBack))).andReturn());
        armed = null;
        assertEquals(200, bootstrap(rolledBack).getResponse().getStatus(), "the revocation never happened: the session is still current");
        assertEquals(204, mockMvc.perform(post("/api/v1/auth/logout").with(session(rolledBack))).andReturn().getResponse().getStatus());
    }

    // ---------- vigencia tras los locks ----------

    @Test
    void anExpiryReachedWhileWaitingForTheUserLockIsEvaluatedAfterTheLocksAreAcquired() throws Exception {
        UUID user = newUser(true);
        expiryWhileWaiting(user, "select id from users where id = ? for update", user);
    }

    @Test
    void anExpiryReachedWhileWaitingForThePredecessorLockIsEvaluatedAfterTheLocksAreAcquired() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        expiryWhileWaiting(user, h1, "select id from auth_sessions where id = ? for update", SessionTestSupport.sessionIdOf(h1));
    }

    private void expiryWhileWaiting(UUID user, String lockSql, UUID lockedId) throws Exception {
        expiryWhileWaiting(user, loginHandle(user), lockSql, lockedId);
    }

    private void expiryWhileWaiting(UUID user, String h1, String lockSql, UUID lockedId) throws Exception {
        UUID s1 = SessionTestSupport.sessionIdOf(h1);
        Connection lock = rawConnection();
        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            try (PreparedStatement statement = lock.prepareStatement(lockSql)) {
                statement.setObject(1, lockedId);
                statement.execute();
            }
            // Sin binding declarado y con la sesion vigente al llegar: antes de los locks esto seria SESSION_PRESENT.
            Future<MvcResult> pending = pool.submit(() -> login(user, SessionTestSupport.Handle.parse(h1).cookie(), null));
            awaitBlockedBackends(1);
            clock.advance(policy.absoluteTtl().plusSeconds(1));
            lock.commit();
            MvcResult result = pending.get(15, TimeUnit.SECONDS);
            assertEquals(200, result.getResponse().getStatus(), result.getResponse().getContentAsString());

            var predecessor = jdbc.queryForMap("select revoked_at, replaced_by from auth_sessions where id=?", s1);
            assertNotNull(predecessor.get("revoked_at"), "the expired predecessor is replaced, not preserved");
            assertNotNull(predecessor.get("replaced_by"));
            OffsetDateTime created = jdbc.queryForObject("select created_at from auth_sessions where id=?", OffsetDateTime.class,
                    predecessor.get("replaced_by"));
            assertTrue(Duration.between(created.toInstant(), clock.instant()).abs().compareTo(Duration.ofSeconds(5)) < 0,
                    "the successor is stamped with the instant AFTER the wait, not the one before it");
        } finally {
            lock.rollback();
            lock.close();
            pool.shutdownNow();
        }
    }

    // ---------- cuenta contabilizada != principal ----------

    @Test
    void anIdentifierThatChangesOwnerAfterTheAccountingNeverBypassesTheLimitAndNeverGetsASession() throws Exception {
        UUID accounted = newUser(true);
        UUID authenticated = newUser(true);
        String identifier = "shared-" + UUID.randomUUID();
        jdbc.update("update users set username=? where id=?", identifier, accounted);
        long before = accountAttempts();
        doAnswer(invocation -> {
            Object ticket = invocation.callRealMethod(); // contabiliza la cuenta que hoy posee el identificador
            jdbc.update("update users set username=? where id=?", "renamed-" + accounted, accounted);
            jdbc.update("update users set username=? where id=?", identifier, authenticated);
            return ticket;
        }).when(spyThrottle).admit(any(), any());

        MvcResult result = loginWith(identifier, "synthetic-" + authenticated);
        assertEquals(401, result.getResponse().getStatus(), "a different principal is a generic credential failure");
        assertEquals("INVALID_CREDENTIALS", json.readTree(result.getResponse().getContentAsString()).path("code").asText());
        assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertEquals(0, count(authenticated), "the authenticated principal got no session");
        assertEquals(before + 1, accountAttempts(), "the attempt was accounted (it consumed quota) before being rejected");
    }

    private long accountAttempts() {
        return jdbc.queryForObject("select coalesce(sum(attempts),0) from auth_login_throttle where scope=1", Long.class);
    }

    // ---------- BCrypt ----------

    @Test
    void aPasswordLongerThanTheBcryptLimitIsNeverTruncatedSilently() throws Exception {
        String exact = "p".repeat(72);
        UUID ascii = userWithPassword(exact);
        assertEquals(200, loginWith("s1c-" + ascii, exact).getResponse().getStatus());
        for (String longer : new String[] {exact + "Z", exact + "ZZZZZZZZ", "p".repeat(200)}) {
            assertGeneric401(loginWith("s1c-" + ascii, longer));
        }
        assertEquals(1, count(ascii), "no longer password created a session");

        String multibyte = "\u00e9".repeat(36); // 72 bytes en UTF-8
        UUID accented = userWithPassword(multibyte);
        assertEquals(200, loginWith("s1c-" + accented, multibyte).getResponse().getStatus());
        assertGeneric401(loginWith("s1c-" + accented, multibyte + "x"));
        assertGeneric401(loginWith("s1c-" + accented, "\u00e9".repeat(40)));
        assertEquals(1, count(accented));

        MvcResult tooLong = loginWith("s1c-" + ascii, "x".repeat(1025));
        assertEquals(400, tooLong.getResponse().getStatus());
        assertEquals("INVALID_REQUEST", json.readTree(tooLong.getResponse().getContentAsString()).path("code").asText());
    }

    private UUID userWithPassword(String password) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)",
                id, "s1c-" + id, "s1c-" + id + "@synthetic.invalid",
                new org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder(10).encode(password));
        jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='CAJERO'", id);
        return id;
    }

    private void assertGeneric401(MvcResult result) throws Exception {
        assertEquals(401, result.getResponse().getStatus());
        assertEquals("INVALID_CREDENTIALS", json.readTree(result.getResponse().getContentAsString()).path("code").asText());
        assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
    }

    // ---------- bootstrap GET /auth/session ----------

    @Test
    void theBootstrapNeverMixesIdentitiesAndTakesTheBindingFromTheServerNotFromTheRequest() throws Exception {
        UUID a = newUser(true);
        UUID b = newUser(true);
        String ha = loginHandle(a);
        String hb = loginHandle(b);

        MvcResult mixed = mockMvc.perform(get("/api/v1/auth/session").with(cookieOnly(ha))
                .header("X-Inktoy-Session", bindingOf(hb).toString())).andReturn();
        assertEquals(200, mixed.getResponse().getStatus());
        JsonNode body = json.readTree(mixed.getResponse().getContentAsString());
        assertEquals(a.toString(), body.path("user").path("id").asText(), "the identity is the cookie's, never the declared binding's");
        assertEquals(bindingOf(ha).toString(), body.path("bindingId").asText());
        assertNull(mixed.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        assertEquals("no-store", mixed.getResponse().getHeader(HttpHeaders.CACHE_CONTROL));

        // Cualquier otra ruta protegida SI exige que la vinculacion declarada coincida con la de la cookie.
        MvcResult other = mockMvc.perform(get("/api/v1/auth/me").with(cookieOnly(ha))
                .header("X-Inktoy-Session", bindingOf(hb).toString())).andReturn();
        assertEquals(409, other.getResponse().getStatus());
        assertEquals("AUTH_SESSION_MISMATCH", json.readTree(other.getResponse().getContentAsString()).path("code").asText());
    }

    @Test
    void everyBootstrapFailureHasItsOwnDiscriminatingCodeAndNeverSetsACookie() throws Exception {
        UUID user = newUser(true);
        String live = loginHandle(user);
        assertFailure(mockMvc.perform(get("/api/v1/auth/session")).andReturn(), "NO_CREDENTIAL");
        assertFailure(mockMvc.perform(get("/api/v1/auth/session").cookie(new Cookie(COOKIE, "garbage"))).andReturn(), "CREDENTIAL_INVALID");
        String cookie = SessionTestSupport.Handle.parse(live).cookie();
        String wrongSecret = cookie.substring(0, cookie.length() - 1) + (cookie.endsWith("A") ? "B" : "A");
        assertFailure(mockMvc.perform(get("/api/v1/auth/session").cookie(new Cookie(COOKIE, wrongSecret))).andReturn(), "CREDENTIAL_INVALID");
        assertFailure(mockMvc.perform(get("/api/v1/auth/session").cookie(new Cookie(COOKIE, cookie), new Cookie(COOKIE, cookie))).andReturn(),
                "AMBIGUOUS_CREDENTIAL");

        String ended = loginHandle(user);
        assertEquals(204, mockMvc.perform(post("/api/v1/auth/logout").with(session(ended))).andReturn().getResponse().getStatus());
        assertFailure(bootstrap(ended), "CREDENTIAL_ENDED");

        String first = loginHandle(user);
        MvcResult substitution = login(user, SessionTestSupport.Handle.parse(first).cookie(), bindingOf(first));
        assertEquals(200, substitution.getResponse().getStatus());
        assertFailure(bootstrap(first), "CREDENTIAL_SUPERSEDED");
        assertEquals(200, bootstrap(SessionTestSupport.handleOf(substitution)).getResponse().getStatus());
    }

    @Test
    void theBootstrapAndTheDiscardAreStrictAboutTheirMethods() throws Exception {
        UUID user = newUser(true);
        String handle = loginHandle(user);
        MvcResult wrongOnSession = mockMvc.perform(post("/api/v1/auth/session").with(session(handle))).andReturn();
        assertEquals(405, wrongOnSession.getResponse().getStatus());
        assertTrue(wrongOnSession.getResponse().getHeader(HttpHeaders.ALLOW).contains("GET"));
        MvcResult wrongOnDiscard = mockMvc.perform(get("/api/v1/auth/credential/discard").with(session(handle))).andReturn();
        assertEquals(405, wrongOnDiscard.getResponse().getStatus());
        assertTrue(wrongOnDiscard.getResponse().getHeader(HttpHeaders.ALLOW).contains("POST"));
        assertEquals(200, me(handle).getResponse().getStatus(), "no wrong method touched the session");
    }

    // ---------- soporte ----------

    private int count(UUID user) {
        return jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user);
    }

    private static UUID bindingOf(String handle) {
        return UUID.fromString(SessionTestSupport.Handle.parse(handle).binding());
    }

    private MvcResult me(String handle) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").with(session(handle))).andReturn();
    }

    private MvcResult bootstrap(String handle) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/session").with(cookieOnly(handle))).andReturn();
    }

    private MvcResult login(UUID user, String cookieValue, UUID expected) throws Exception {
        return submitLogin("s1c-" + user, "synthetic-" + user, cookieValue, expected);
    }

    private MvcResult loginWith(String identifier, String password) throws Exception {
        return submitLogin(identifier, password, null, null);
    }

    private MvcResult submitLogin(String identifier, String password, String cookieValue, UUID expected) throws Exception {
        ObjectNode body = json.createObjectNode().put("usernameOrEmail", identifier).put("password", password);
        if (expected != null) {
            body.put("expectedBinding", expected.toString());
        }
        MockHttpServletRequestBuilder request = post("/api/v1/auth/login").header("Origin", ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content(body.toString());
        if (cookieValue != null) {
            request.cookie(new Cookie(COOKIE, cookieValue));
        }
        return mockMvc.perform(request).andReturn();
    }

    private void assertUnknown(MvcResult result) throws Exception {
        MockHttpServletResponse response = result.getResponse();
        assertEquals(503, response.getStatus(), response.getContentAsString());
        assertEquals("unknown", response.getHeader("X-Inktoy-Auth-Outcome"));
        assertEquals("AUTH_UNAVAILABLE", response.getHeader("X-Inktoy-Auth-Code"));
        assertNull(response.getHeader(HttpHeaders.SET_COOKIE), "an unknown outcome never delivers a credential (I-1)");
        String body = response.getContentAsString();
        assertFalse(body.contains("csrfToken") || body.contains("bindingId") || body.contains("expiresAt"),
                "an unknown outcome never discloses session material");
    }

    private void assertFailure(MvcResult result, String code) throws Exception {
        assertEquals(401, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        assertEquals(code, json.readTree(result.getResponse().getContentAsString()).path("code").asText());
        assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE), "a rejection never sets a cookie (I-1)");
    }
}
