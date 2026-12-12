package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.doAnswer;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MvcResult;

import com.erppos.backend.erp.security.application.login.LoginThrottleService;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * SEC-SESSION-1D (R-2): resolucion del origen del cliente de extremo a extremo y saturacion de la capacidad de login.
 * Modo {@code trusted-proxy} con un unico bloque de confianza TEST-NET-2 (198.51.100.0/24): un par de confianza aporta el
 * cliente real por {@code X-Forwarded-For}; un par que no es de confianza NO puede suplantar su origen. Capacidad: un
 * permiso, sin cola. Direcciones y cuentas sinteticas.
 */
@TestPropertySource(properties = {
        "app.security.auth.client-address.mode=trusted-proxy",
        "app.security.auth.client-address.trusted-proxies=198.51.100.0/24",
        "app.security.auth.throttle.account-source-limit=3",
        "app.security.auth.throttle.account-limit=5",
        "app.security.auth.throttle.source-limit=6",
        "app.security.auth.throttle.permits=1",
        "app.security.auth.throttle.max-waiting=0",
        "app.security.auth.throttle.permit-wait=PT0.05S"
})
class LoginThrottleOriginAndSaturationIntegrationTest extends AbstractSessionIntegrationTest {

    private static final String TRUSTED_PEER = "198.51.100.7";
    private static final String UNTRUSTED_PEER = "192.0.2.9";

    @MockitoSpyBean
    private LoginThrottleService spyThrottle;
    @Autowired
    private ObjectMapper json;

    @AfterEach
    void cleanUp() {
        Mockito.reset(spyThrottle);
    }

    @Test
    void aTrustedPeerCarriesTheRealClientAndAnUntrustedPeerCannotSpoofItsOrigin() throws Exception {
        // Par de confianza: cada cliente real (X-Forwarded-For) tiene su propia cubeta de origen; ninguno agota el limite (6).
        for (int client = 1; client <= 8; client++) {
            assertEquals(401, attempt("ghost-" + UUID.randomUUID(), TRUSTED_PEER, "203.0.113." + client).getResponse().getStatus(),
                    "client " + client + " behind the trusted proxy has its own bucket");
        }
        // Par que no es de confianza: X-Forwarded-For es ignorado, toda la rotacion cae en la cubeta del par (limite 6).
        for (int i = 1; i <= 6; i++) {
            assertEquals(401, attempt("ghost-" + UUID.randomUUID(), UNTRUSTED_PEER, "203.0.113." + (100 + i)).getResponse().getStatus());
        }
        MvcResult blocked = attempt("ghost-" + UUID.randomUUID(), UNTRUSTED_PEER, "203.0.113.200");
        assertEquals(429, blocked.getResponse().getStatus(), "rotating X-Forwarded-For from an untrusted peer never evades the origin limit");
        assertEquals("LOGIN_THROTTLED", json.readTree(blocked.getResponse().getContentAsString()).path("code").asText());
        assertTrue(Long.parseLong(blocked.getResponse().getHeader(HttpHeaders.RETRY_AFTER)) >= 1);
        assertNull(blocked.getResponse().getHeader(HttpHeaders.SET_COOKIE));
    }

    @Test
    void aTrustedProxyThatForwardsTheSameClientSharesOneBucketAndAnAlreadyThrottledClientStaysThrottled() throws Exception {
        UUID user = newUser(true);
        String client = "203.0.113.50";
        for (int i = 0; i < 3; i++) {
            assertEquals(401, attempt("s1c-" + user, TRUSTED_PEER, client, "wrong").getResponse().getStatus());
        }
        assertEquals(429, attempt("s1c-" + user, TRUSTED_PEER, client, "synthetic-" + user).getResponse().getStatus(),
                "the account+client limit (3) holds even when the proxy peer is trusted");
        // Otro cliente real detras del mismo proxy no hereda el bloqueo de ese par cuenta+origen.
        assertEquals(200, attempt("s1c-" + user, TRUSTED_PEER, "203.0.113.51", "synthetic-" + user).getResponse().getStatus());
    }

    /** Mutation finding (M15): a throttle store that cannot be reached never lets a login through (fail-closed, nothing accounted or issued). */
    @Test
    void whenTheThrottleStoreCannotBeReachedTheLoginFailsClosedWithoutIssuingAnything() throws Exception {
        UUID user = newUser(true);
        try (java.sql.Connection held = jdbc.getDataSource().getConnection()) {
            held.setAutoCommit(false);
            try (java.sql.Statement lock = held.createStatement()) {
                lock.execute("LOCK TABLE auth_login_throttle IN ACCESS EXCLUSIVE MODE");
            }
            MvcResult unavailable = attempt("s1c-" + user, TRUSTED_PEER, "203.0.113.70", "synthetic-" + user);
            held.rollback();
            assertEquals(503, unavailable.getResponse().getStatus());
            assertEquals("AUTH_UNAVAILABLE", unavailable.getResponse().getHeader("X-Inktoy-Auth-Code"));
            assertEquals("not-applied", unavailable.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
            assertNull(unavailable.getResponse().getHeader(HttpHeaders.SET_COOKIE));
            assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
        }
        assertEquals(200, attempt("s1c-" + user, TRUSTED_PEER, "203.0.113.70", "synthetic-" + user).getResponse().getStatus(),
                "once the store is reachable again the same login is accepted");
    }

    @Test
    void whenTheCapacityIsExhaustedANewLoginIsBusyWithoutAccountingAndTheHeldLoginCompletes() throws Exception {
        UUID user = newUser(true);
        CountDownLatch entered = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        AtomicInteger calls = new AtomicInteger();
        doAnswer(invocation -> {
            if (calls.incrementAndGet() == 1) {
                entered.countDown();
                if (!release.await(20, TimeUnit.SECONDS)) {
                    throw new AssertionError("the held login was never released");
                }
            }
            return invocation.callRealMethod();
        }).when(spyThrottle).admit(any(), any());

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try {
            // El primer login conserva el unico permiso (dentro del throttle, antes de contabilizar).
            Future<MvcResult> held = pool.submit(() -> attempt("s1c-" + user, TRUSTED_PEER, "203.0.113.60", "synthetic-" + user));
            assertTrue(entered.await(10, TimeUnit.SECONDS));
            List<Map<String, Object>> before = throttleRows();

            MvcResult busy = attempt("s1c-" + user, TRUSTED_PEER, "203.0.113.61", "synthetic-" + user);
            assertEquals(503, busy.getResponse().getStatus());
            assertEquals("LOGIN_BUSY", busy.getResponse().getHeader("X-Inktoy-Auth-Code"));
            assertEquals("not-applied", busy.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
            assertEquals("2", busy.getResponse().getHeader(HttpHeaders.RETRY_AFTER));
            assertNull(busy.getResponse().getHeader(HttpHeaders.SET_COOKIE));
            assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
            assertEquals(before, throttleRows(), "a busy rejection happens before any accounting");

            release.countDown();
            MvcResult completed = held.get(20, TimeUnit.SECONDS);
            assertEquals(200, completed.getResponse().getStatus(), "the held login was never affected by the rejected one");
        } finally {
            release.countDown();
            pool.shutdownNow();
        }
    }

    private MvcResult attempt(String identifier, String peer, String forwarded) throws Exception {
        return attempt(identifier, peer, forwarded, "wrong");
    }

    private MvcResult attempt(String identifier, String peer, String forwarded, String password) throws Exception {
        String body = json.createObjectNode().put("usernameOrEmail", identifier).put("password", password).toString();
        return mockMvc.perform(post("/api/v1/auth/login").header("Origin", ORIGIN).header("X-Forwarded-For", forwarded)
                .contentType(MediaType.APPLICATION_JSON).content(body).with(request -> {
                    request.setRemoteAddr(peer);
                    return request;
                })).andReturn();
    }

    private List<Map<String, Object>> throttleRows() {
        return jdbc.queryForList("select scope, bucket, window_start, attempts from auth_login_throttle order by scope, bucket");
    }
}
