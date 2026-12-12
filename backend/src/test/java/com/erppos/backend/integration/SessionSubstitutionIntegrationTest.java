package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.COOKIE;
import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static com.erppos.backend.integration.SessionTestSupport.origin;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doThrow;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.sql.Timestamp;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import jakarta.servlet.http.Cookie;

/**
 * SEC-SESSION-1D: sustitucion de sesion con unico ganador (D20), descarte de cookie invalida, CSRF por cabecera y orden de
 * filtros sobre HTTP real (MockMvc sobre la cadena Spring completa) con PostgreSQL. Solo datos sinteticos; ningun valor
 * secreto se imprime (las aserciones comparan estados, no credenciales).
 */
class SessionSubstitutionIntegrationTest extends AbstractSessionIntegrationTest {

    @MockitoSpyBean
    private AuthSessionStore spyStore;
    @Autowired
    private ObjectMapper json;

    @AfterEach
    void cleanUp() {
        org.mockito.Mockito.reset(spyStore);
        jdbc.execute("DROP TRIGGER IF EXISTS deny_session_writes ON auth_sessions");
        jdbc.execute("DROP TRIGGER IF EXISTS deny_session_link ON auth_sessions");
    }

    // ---------- sustitucion ----------

    @Test
    void substitutionIssuesOneSuccessorAndRevokesThePredecessorInTheSameTransaction() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        MvcResult result = loginAs(user, h1, bindingOf(h1));
        assertEquals(200, result.getResponse().getStatus());
        String h2 = SessionTestSupport.handleOf(result);
        UUID s1 = SessionTestSupport.sessionIdOf(h1);
        UUID s2 = SessionTestSupport.sessionIdOf(h2);
        assertNotEquals(s1, s2);

        var first = jdbc.queryForMap("select revoked_at, replaced_by from auth_sessions where id=?", s1);
        var second = jdbc.queryForMap("select revoked_at, replaced_by from auth_sessions where id=?", s2);
        assertNotNull(first.get("revoked_at"), "the predecessor ends in the same transaction as the successor is created");
        assertEquals(s2, first.get("replaced_by"));
        assertNull(second.get("revoked_at"));
        assertNull(second.get("replaced_by"));
        assertEquals(2, count(user));
        assertEquals(401, me(h1).getResponse().getStatus(), "the replaced credential is no longer admitted");
        assertEquals(200, me(h2).getResponse().getStatus());
    }

    @Test
    void aFreshLoginOverAnAdmissibleCookieWithoutDeclaredContextIsSessionPresentAndChangesNothing() throws Exception {
        UUID owner = newUser(true);
        UUID other = newUser(true);
        String h1 = loginHandle(owner);

        MvcResult same = loginAs(owner, h1, null);
        assertRejected(same, 409, "LOGIN_SESSION_PRESENT");
        MvcResult otherAccount = loginAs(other, h1, null);
        assertRejected(otherAccount, 409, "LOGIN_SESSION_PRESENT");

        assertEquals(1, count(owner));
        assertEquals(0, count(other), "another account never silently takes over a browser that holds a valid session");
        assertEquals(200, me(h1).getResponse().getStatus());
    }

    @Test
    void aDeclaredContextThatCannotBeAccreditedIsNeverDegradedToAFreshLogin() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        UUID declared = bindingOf(h1);

        assertRejected(loginRaw(user, null, declared), 409, "LOGIN_CONTEXT_MISMATCH");            // sin cookie
        assertRejected(loginRaw(user, "garbage", declared), 409, "LOGIN_CONTEXT_MISMATCH");       // cookie malformada
        String cookie = SessionTestSupport.Handle.parse(h1).cookie();
        String wrongSecret = cookie.substring(0, cookie.length() - 1) + (cookie.endsWith("A") ? "B" : "A");
        assertRejected(loginRaw(user, wrongSecret, declared), 409, "LOGIN_CONTEXT_MISMATCH");     // selector valido, verificador distinto
        assertRejected(loginAs(user, h1, UUID.randomUUID()), 409, "LOGIN_SESSION_CHANGED");       // vinculacion distinta

        assertEquals(1, count(user), "no rejection created a session");
        assertEquals(200, me(h1).getResponse().getStatus(), "no rejection ended the current session");
    }

    @Test
    void exactlyOneOfSeveralConcurrentSubstitutionsWinsAndTheLosersHaveNoEffect() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        UUID binding = bindingOf(h1);
        int racers = 4;
        CyclicBarrier barrier = new CyclicBarrier(racers);
        ExecutorService pool = Executors.newFixedThreadPool(racers);
        try {
            List<Future<MvcResult>> futures = new ArrayList<>();
            for (int i = 0; i < racers; i++) {
                Callable<MvcResult> task = () -> {
                    barrier.await();
                    return loginAs(user, h1, binding);
                };
                futures.add(pool.submit(task));
            }
            List<MvcResult> winners = new ArrayList<>();
            for (Future<MvcResult> future : futures) {
                MvcResult result = future.get();
                if (result.getResponse().getStatus() == 200) {
                    winners.add(result);
                } else {
                    assertRejected(result, 409, "LOGIN_SUPERSEDED");
                }
            }
            assertEquals(1, winners.size(), "exactly one winner per predecessor");
            String h2 = SessionTestSupport.handleOf(winners.get(0));
            assertEquals(2, count(user), "the losers created no session");
            var predecessor = jdbc.queryForMap("select revoked_at, replaced_by from auth_sessions where id=?", SessionTestSupport.sessionIdOf(h1));
            assertEquals(SessionTestSupport.sessionIdOf(h2), predecessor.get("replaced_by"));
            assertNotNull(predecessor.get("revoked_at"));
            assertEquals(200, me(h2).getResponse().getStatus(), "the winner's session is untouched by the losers");
        } finally {
            pool.shutdownNow();
        }
    }

    /**
     * Mutation finding (M01a): the user lock of the NEW login only serializes logins of the same account. Several different
     * accounts replacing the same predecessor are serialized by the lock of the predecessor's own row; without it the losers would
     * reach the link statement and fail with a server error instead of the clean, rolled-back 409.
     */
    @Test
    void exactlyOneOfSeveralDifferentAccountsReplacingTheSamePredecessorWinsAndTheLosersAreRejectedCleanly() throws Exception {
        UUID owner = newUser(true);
        String h1 = loginHandle(owner);
        UUID binding = bindingOf(h1);
        List<UUID> racers = List.of(newUser(true), newUser(true), newUser(true), newUser(true));
        CyclicBarrier barrier = new CyclicBarrier(racers.size());
        ExecutorService pool = Executors.newFixedThreadPool(racers.size());
        try {
            List<Future<MvcResult>> futures = new ArrayList<>();
            for (UUID racer : racers) {
                Callable<MvcResult> task = () -> {
                    barrier.await();
                    return loginAs(racer, h1, binding);
                };
                futures.add(pool.submit(task));
            }
            List<MvcResult> winners = new ArrayList<>();
            for (Future<MvcResult> future : futures) {
                MvcResult result = future.get();
                if (result.getResponse().getStatus() == 200) {
                    winners.add(result);
                } else {
                    assertRejected(result, 409, "LOGIN_SUPERSEDED");
                }
            }
            assertEquals(1, winners.size(), "exactly one winner per predecessor, whichever accounts race");
            int created = 0;
            for (UUID racer : racers) {
                created += count(racer);
            }
            assertEquals(1, created, "the losers created no session");
            String h2 = SessionTestSupport.handleOf(winners.get(0));
            var predecessor = jdbc.queryForMap("select revoked_at, replaced_by from auth_sessions where id=?", SessionTestSupport.sessionIdOf(h1));
            assertEquals(SessionTestSupport.sessionIdOf(h2), predecessor.get("replaced_by"));
            assertNotNull(predecessor.get("revoked_at"));
            assertEquals(200, me(h2).getResponse().getStatus(), "the winner's session is untouched by the losers");
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void aSupersededCredentialCannotAdministerItsSuccessor() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        UUID b1 = bindingOf(h1);
        String h2 = SessionTestSupport.handleOf(loginAs(user, h1, b1));
        UUID s2 = SessionTestSupport.sessionIdOf(h2);

        assertRejected(loginAs(user, h1, b1), 409, "LOGIN_SUPERSEDED");
        assertRejected(loginAs(user, h1, null), 409, "LOGIN_SUPERSEDED");
        assertEquals(2, count(user), "a superseded credential never creates a further session");

        // Con la credencial anterior no se cierra, se descarta con efecto ni se lee a la sucesora.
        assertEquals(401, mockMvc.perform(post("/api/v1/auth/logout").with(session(h1))).andReturn().getResponse().getStatus());
        MvcResult bootstrap = mockMvc.perform(get("/api/v1/auth/session").with(SessionTestSupport.cookieOnly(h1))).andReturn();
        assertEquals(401, bootstrap.getResponse().getStatus());
        assertNull(bootstrap.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        assertFalse(bootstrap.getResponse().getContentAsString().contains(SessionTestSupport.Handle.parse(h2).binding()),
                "no information about the successor reaches the old credential");
        MvcResult discard = discard(h1);
        assertEquals(204, discard.getResponse().getStatus());
        assertNull(jdbc.queryForObject("select revoked_at from auth_sessions where id=?", Timestamp.class, s2),
                "the successor is never revoked by the superseded credential");
        assertEquals(200, me(h2).getResponse().getStatus());
    }

    @Test
    void aSubstitutionThatFailsMidwayLeavesNeitherASuccessorNorARevokedPredecessor() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        // Defecto inyectado en el enlace de la predecesora (despues del INSERT de la sucesora): rollback conjunto.
        jdbc.execute("""
                CREATE OR REPLACE FUNCTION deny_session_link() RETURNS trigger AS $$
                BEGIN
                    IF NEW.replaced_by IS NOT NULL THEN RAISE EXCEPTION 'synthetic link failure'; END IF;
                    RETURN NEW;
                END $$ LANGUAGE plpgsql""");
        jdbc.execute("CREATE TRIGGER deny_session_link BEFORE UPDATE ON auth_sessions FOR EACH ROW EXECUTE FUNCTION deny_session_link()");

        MvcResult failed = loginAs(user, h1, bindingOf(h1));
        assertTrue(failed.getResponse().getStatus() >= 500, "an unexpected defect is a 5xx, never a login");
        assertNull(failed.getResponse().getHeader(HttpHeaders.SET_COOKIE), "no cookie without a known commit");
        assertEquals(1, count(user), "the successor insert rolled back together with the failed link");
        jdbc.execute("DROP TRIGGER deny_session_link ON auth_sessions");
        assertEquals(200, me(h1).getResponse().getStatus(), "the predecessor is still valid");
        assertNull(jdbc.queryForObject("select replaced_by from auth_sessions where id=?", UUID.class, SessionTestSupport.sessionIdOf(h1)));
    }

    // ---------- descarte de cookie ----------

    @Test
    void discardNeverClearsAnAdmittedCookieAndNeverWritesToTheDatabase() throws Exception {
        UUID user = newUser(true);
        String valid = loginHandle(user);
        UUID s1 = SessionTestSupport.sessionIdOf(valid);
        String h2 = SessionTestSupport.handleOf(loginAs(user, valid, bindingOf(valid)));
        // Cualquier escritura en auth_sessions durante el descarte falla: el descarte solo lee.
        jdbc.execute("""
                CREATE OR REPLACE FUNCTION deny_session_writes() RETURNS trigger AS $$
                BEGIN RAISE EXCEPTION 'discard must not write'; END $$ LANGUAGE plpgsql""");
        jdbc.execute("CREATE TRIGGER deny_session_writes BEFORE INSERT OR UPDATE OR DELETE ON auth_sessions FOR EACH ROW EXECUTE FUNCTION deny_session_writes()");

        MvcResult admitted = discard(h2);
        assertEquals(409, admitted.getResponse().getStatus());
        assertEquals("CREDENTIAL_VALID", json.readTree(admitted.getResponse().getContentAsString()).path("code").asText());
        assertNull(admitted.getResponse().getHeader(HttpHeaders.SET_COOKIE), "a valid cookie is never discarded");

        MvcResult superseded = discard(valid);                   // sustituida
        assertEquals(204, superseded.getResponse().getStatus());
        assertExpiredCookie(superseded);
        MvcResult malformed = discardRaw(new Cookie(COOKIE, "garbage"));
        assertEquals(204, malformed.getResponse().getStatus());
        assertExpiredCookie(malformed);
        MvcResult ambiguous = discardRaw(new Cookie(COOKIE, "a"), new Cookie(COOKIE, "b"));
        assertEquals(204, ambiguous.getResponse().getStatus());
        assertExpiredCookie(ambiguous);
        MvcResult none = discardRaw();
        assertEquals(204, none.getResponse().getStatus());
        assertNull(none.getResponse().getHeader(HttpHeaders.SET_COOKIE), "nothing to discard: no Set-Cookie");

        jdbc.execute("DROP TRIGGER deny_session_writes ON auth_sessions");
        assertNotNull(jdbc.queryForObject("select revoked_at from auth_sessions where id=?", Timestamp.class, s1));
        assertEquals(200, me(h2).getResponse().getStatus());
    }

    @Test
    void discardIsStrictAboutOriginContentTypeAndStoreAvailability() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        String cookie = SessionTestSupport.Handle.parse(h1).cookie();
        Cookie expired = new Cookie(COOKIE, cookie.substring(0, cookie.length() - 1) + (cookie.endsWith("A") ? "B" : "A"));

        MvcResult wrongOrigin = mockMvc.perform(post("/api/v1/auth/credential/discard").header("Origin", "https://evil.example")
                .contentType(MediaType.APPLICATION_JSON).content("{}").cookie(expired)).andReturn();
        assertEquals(403, wrongOrigin.getResponse().getStatus());
        assertNull(wrongOrigin.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        MvcResult wrongType = mockMvc.perform(post("/api/v1/auth/credential/discard").with(origin())
                .contentType(MediaType.TEXT_PLAIN).content("{}").cookie(expired)).andReturn();
        assertTrue(wrongType.getResponse().getStatus() >= 400 && wrongType.getResponse().getStatus() < 500);
        assertNull(wrongType.getResponse().getHeader(HttpHeaders.SET_COOKIE));

        // Almacen no disponible: fail-closed (503) y sin Set-Cookie; el cliente no asume que la cookie quedo descartada.
        doThrow(new SessionStoreUnavailableException("synthetic outage", new DataAccessResourceFailureException("db down"))).when(spyStore).find(any());
        MvcResult outage = discardRaw(new Cookie(COOKIE, SessionTestSupport.Handle.parse(h1).cookie()));
        assertEquals(503, outage.getResponse().getStatus());
        assertNull(outage.getResponse().getHeader(HttpHeaders.SET_COOKIE));
    }

    // ---------- CSRF y orden de filtros ----------

    @Test
    void csrfIsHeaderOnlyAndEveryRejectionLeavesTheSessionAndTheDataUntouched() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        SessionTestSupport.Handle parts = SessionTestSupport.Handle.parse(h1);
        String otherCsrf = SessionTestSupport.Handle.parse(loginHandle(newUser(true))).csrf();

        record Attempt(String label, MockHttpServletRequestBuilder request) {
        }
        List<Attempt> attempts = List.of(
                new Attempt("missing", post("/api/v1/auth/logout").with(origin()).cookie(new Cookie(COOKIE, parts.cookie()))
                        .header("X-Inktoy-Session", parts.binding())),
                new Attempt("another session's token", post("/api/v1/auth/logout").with(origin()).cookie(new Cookie(COOKIE, parts.cookie()))
                        .header("X-Inktoy-Session", parts.binding()).header("X-XSRF-TOKEN", otherCsrf)),
                new Attempt("token in a cookie", post("/api/v1/auth/logout").with(origin()).cookie(new Cookie(COOKIE, parts.cookie()),
                        new Cookie("XSRF-TOKEN", parts.csrf())).header("X-Inktoy-Session", parts.binding())),
                new Attempt("token as a parameter", post("/api/v1/auth/logout").with(origin()).cookie(new Cookie(COOKIE, parts.cookie()))
                        .header("X-Inktoy-Session", parts.binding()).param("_csrf", parts.csrf())),
                new Attempt("business write", post("/api/v1/sales").with(origin()).contentType(MediaType.APPLICATION_JSON).content("{}")
                        .cookie(new Cookie(COOKIE, parts.cookie())).header("X-Inktoy-Session", parts.binding())));
        for (Attempt attempt : attempts) {
            MvcResult result = mockMvc.perform(attempt.request()).andReturn();
            assertEquals(403, result.getResponse().getStatus(), attempt.label());
            assertEquals("CSRF_REJECTED", json.readTree(result.getResponse().getContentAsString()).path("code").asText(), attempt.label());
            assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE), attempt.label());
        }
        assertEquals(200, me(h1).getResponse().getStatus(), "a CSRF rejection is not a logout");

        MvcResult withToken = mockMvc.perform(post("/api/v1/auth/logout").with(session(h1))).andReturn();
        assertEquals(204, withToken.getResponse().getStatus());
        assertEquals(401, me(h1).getResponse().getStatus());
    }

    @Test
    void theBindingAndTheOriginAreEnforcedBeforeAnyBusinessLogic() throws Exception {
        UUID user = newUser(true);
        String h1 = loginHandle(user);
        SessionTestSupport.Handle parts = SessionTestSupport.Handle.parse(h1);

        MvcResult noBinding = mockMvc.perform(get("/api/v1/units").cookie(new Cookie(COOKIE, parts.cookie()))).andReturn();
        assertEquals(428, noBinding.getResponse().getStatus());
        assertEquals("BINDING_REQUIRED", json.readTree(noBinding.getResponse().getContentAsString()).path("code").asText());
        MvcResult wrongBinding = mockMvc.perform(get("/api/v1/units").cookie(new Cookie(COOKIE, parts.cookie()))
                .header("X-Inktoy-Session", UUID.randomUUID().toString())).andReturn();
        assertEquals(409, wrongBinding.getResponse().getStatus());
        assertEquals("AUTH_SESSION_MISMATCH", json.readTree(wrongBinding.getResponse().getContentAsString()).path("code").asText());
        MvcResult badOrigin = mockMvc.perform(post("/api/v1/auth/logout").cookie(new Cookie(COOKIE, parts.cookie()))
                .header("X-Inktoy-Session", parts.binding()).header("X-XSRF-TOKEN", parts.csrf()).header("Origin", "https://evil.example")).andReturn();
        assertEquals(403, badOrigin.getResponse().getStatus(), "CORS (first in the chain) rejects a foreign origin before authentication");
        assertNull(badOrigin.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        MvcResult noOrigin = mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content("{\"usernameOrEmail\":\"s1c-" + user + "\",\"password\":\"synthetic-" + user + "\"}")).andReturn();
        assertEquals(403, noOrigin.getResponse().getStatus());
        assertEquals("ORIGIN_REJECTED", json.readTree(noOrigin.getResponse().getContentAsString()).path("code").asText());
        assertNull(noOrigin.getResponse().getHeader(HttpHeaders.SET_COOKIE));

        assertEquals(1, count(user), "none of the rejections created or ended a session");
        assertEquals(200, me(h1).getResponse().getStatus());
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

    private MvcResult loginAs(UUID user, String presentedHandle, UUID expected) throws Exception {
        return loginRaw(user, presentedHandle == null ? null : SessionTestSupport.Handle.parse(presentedHandle).cookie(), expected);
    }

    private MvcResult loginRaw(UUID user, String cookieValue, UUID expected) throws Exception {
        ObjectNode body = json.createObjectNode().put("usernameOrEmail", "s1c-" + user).put("password", "synthetic-" + user);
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

    private MvcResult discard(String handle) throws Exception {
        return discardRaw(new Cookie(COOKIE, SessionTestSupport.Handle.parse(handle).cookie()));
    }

    private MvcResult discardRaw(Cookie... cookies) throws Exception {
        MockHttpServletRequestBuilder request = post("/api/v1/auth/credential/discard").with(origin())
                .contentType(MediaType.APPLICATION_JSON).content("{}");
        if (cookies.length > 0) {
            request.cookie(cookies);
        }
        return mockMvc.perform(request).andReturn();
    }

    private void assertRejected(MvcResult result, int status, String code) throws Exception {
        assertEquals(status, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        JsonNode body = json.readTree(result.getResponse().getContentAsString());
        assertEquals(code, body.path("code").asText());
        assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE), "a rejection never sets a cookie (I-1)");
        assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
    }

    private static void assertExpiredCookie(MvcResult result) {
        String cookie = result.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertNotNull(cookie);
        assertTrue(cookie.startsWith(COOKIE + "=;") && cookie.contains("Max-Age=0") && cookie.contains("Secure")
                && cookie.contains("HttpOnly") && cookie.contains("SameSite=Strict") && !cookie.contains("Domain"), "expires the same cookie");
    }
}
