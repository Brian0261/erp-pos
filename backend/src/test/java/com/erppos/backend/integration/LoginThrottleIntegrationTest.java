package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * SEC-SESSION-1D (L4, R-2): contabilidad durable de intentos con los limites REALES de prueba (cuenta+origen 3, cuenta 5,
 * origen 50; ventana de 15 min con el reloj de prueba). Cada intento autorizado consume cupo, haya o no exito; un rechazo
 * por limite no consume ni extiende la ventana. Datos y credenciales sinteticos; las direcciones de origen son TEST-NET.
 */
@TestPropertySource(properties = {
        "app.security.auth.throttle.account-source-limit=3",
        "app.security.auth.throttle.account-limit=5",
        "app.security.auth.throttle.source-limit=50",
        "app.security.auth.throttle.permits=4",
        "app.security.auth.throttle.max-waiting=16"
})
class LoginThrottleIntegrationTest extends AbstractSessionIntegrationTest {

    private static final AtomicInteger NEXT_ADDRESS = new AtomicInteger(10);

    @Autowired
    private ObjectMapper json;

    @BeforeEach
    void startWithIndependentBuckets() {
        // Other suites share this synthetic database and use different quotas for the same bounded bucket space.
        jdbc.update("delete from auth_login_throttle");
    }

    private static String freshAddress() {
        int n = NEXT_ADDRESS.incrementAndGet();
        return "198.51.100." + n;
    }

    @Test
    void everyAuthorizedAttemptConsumesQuotaSuccessOrNotAndASuccessNeverRefundsIt() throws Exception {
        UUID user = newUser(true);
        String address = freshAddress();
        assertEquals(401, attempt("s1c-" + user, "wrong", address).getResponse().getStatus());
        assertEquals(200, attempt("s1c-" + user, "synthetic-" + user, address).getResponse().getStatus());
        assertEquals(401, attempt("s1c-" + user, "wrong", address).getResponse().getStatus());

        // El cuarto intento (aunque la contrasena sea correcta) ya no se evalua: 429 sin cookie ni sesion nueva.
        MvcResult throttled = attempt("s1c-" + user, "synthetic-" + user, address);
        assertThrottled(throttled);
        assertEquals(1, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user),
                "the throttled attempt did not authenticate or create a session");
    }

    @Test
    void aRejectionByLimitDoesNotConsumeOrExtendTheWindowAndTheWindowIsFixed() throws Exception {
        UUID user = newUser(true);
        String address = freshAddress();
        for (int i = 0; i < 3; i++) {
            assertEquals(401, attempt("s1c-" + user, "wrong", address).getResponse().getStatus());
        }
        List<java.util.Map<String, Object>> evaluated = throttleRows();
        MvcResult first = attempt("s1c-" + user, "wrong", address);
        assertThrottled(first);
        long retry = Long.parseLong(first.getResponse().getHeader(HttpHeaders.RETRY_AFTER));
        for (int i = 0; i < 5; i++) {
            assertThrottled(attempt("s1c-" + user, "wrong", address));
        }
        assertEquals(evaluated, throttleRows(), "rejections change no counter and no window start");
        MvcResult later = attempt("s1c-" + user, "wrong", address);
        assertTrue(Long.parseLong(later.getResponse().getHeader(HttpHeaders.RETRY_AFTER)) <= retry, "the window is fixed, never extended by rejected attempts");

        clock.advance(Duration.ofSeconds(retry));
        assertEquals(200, attempt("s1c-" + user, "synthetic-" + user, address).getResponse().getStatus(), "a new window starts after the retry time");
    }

    @Test
    void theAccountLimitAppliesAcrossSourcesAndTheSourceLimitAcrossAccounts() throws Exception {
        UUID user = newUser(true);
        for (int i = 0; i < 5; i++) {
            assertEquals(401, attempt("s1c-" + user, "wrong", freshAddress()).getResponse().getStatus(), "attempt " + i);
        }
        assertThrottled(attempt("s1c-" + user, "synthetic-" + user, freshAddress())); // otra direccion, misma cuenta

        String crowded = freshAddress();
        for (int i = 0; i < 50; i++) {
            assertEquals(401, attempt("nobody-" + UUID.randomUUID(), "wrong", crowded).getResponse().getStatus(), "attempt " + i);
        }
        assertThrottled(attempt("nobody-" + UUID.randomUUID(), "wrong", crowded)); // misma direccion, otra cuenta
        UUID innocent = newUser(true);
        assertEquals(200, attempt("s1c-" + innocent, "synthetic-" + innocent, freshAddress()).getResponse().getStatus(),
                "another source and another account are not affected");
    }

    @Test
    void usernameEmailAndCaseVariantsOfTheSameAccountShareOneBucket() throws Exception {
        UUID user = newUser(true);
        String address = freshAddress();
        assertEquals(401, attempt("s1c-" + user, "wrong", address).getResponse().getStatus());
        assertEquals(401, attempt("s1c-" + user + "@synthetic.invalid", "wrong", address).getResponse().getStatus());
        assertEquals(401, attempt(("s1c-" + user).toUpperCase(), "wrong", address).getResponse().getStatus());
        assertThrottled(attempt("s1c-" + user, "synthetic-" + user, address));
    }

    @Test
    void concurrentAttemptsNeverExceedTheLimitAndTheStateStaysBounded() throws Exception {
        UUID user = newUser(true);
        String address = freshAddress();
        int racers = 4;
        CyclicBarrier barrier = new CyclicBarrier(racers);
        ExecutorService pool = Executors.newFixedThreadPool(racers);
        try {
            List<Future<Integer>> futures = new ArrayList<>();
            for (int round = 0; round < 2; round++) {
                for (int i = 0; i < racers; i++) {
                    futures.add(pool.submit(() -> {
                        barrier.await();
                        return attempt("s1c-" + user, "wrong", address).getResponse().getStatus();
                    }));
                }
            }
            int unauthorized = 0;
            int throttled = 0;
            for (Future<Integer> future : futures) {
                int status = future.get();
                if (status == 401) {
                    unauthorized++;
                } else if (status == 429) {
                    throttled++;
                } else {
                    throw new AssertionError("unexpected status " + status);
                }
            }
            assertEquals(3, unauthorized, "exactly the configured account+source limit is evaluated");
            assertEquals(racers * 2 - 3, throttled);
        } finally {
            pool.shutdownNow();
        }
        // Sin texto reconocible (solo cubetas HMAC) y con filas acotadas: a lo sumo una por ambito consultado.
        List<String> columns = jdbc.queryForList("select column_name from information_schema.columns where table_name='auth_login_throttle' order by 1", String.class);
        assertEquals(List.of("attempts", "bucket", "scope", "window_start"), columns, "no identifier, address or credential material is stored");
        assertTrue(jdbc.queryForObject("select count(*) from auth_login_throttle", Integer.class) <= 3 * 200,
                "bounded by the closed bucket space and the number of attempts");
    }

    @Test
    void anUnreadableThrottleStoreFailsClosedWithAGenericServiceError() throws Exception {
        UUID user = newUser(true);
        jdbc.execute("ALTER TABLE auth_login_throttle RENAME TO auth_login_throttle_down");
        try {
            MvcResult result = attempt("s1c-" + user, "synthetic-" + user, freshAddress());
            assertTrue(result.getResponse().getStatus() >= 500, "never a successful login without accounting");
            assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        } finally {
            jdbc.execute("ALTER TABLE auth_login_throttle_down RENAME TO auth_login_throttle");
        }
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
    }

    // ---------- soporte ----------

    private MvcResult attempt(String identifier, String password, String address) throws Exception {
        String body = json.createObjectNode().put("usernameOrEmail", identifier).put("password", password).toString();
        return mockMvc.perform(post("/api/v1/auth/login").header("Origin", ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content(body).with(request -> {
                    request.setRemoteAddr(address);
                    return request;
                })).andReturn();
    }

    private void assertThrottled(MvcResult result) throws Exception {
        assertEquals(429, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        assertEquals("LOGIN_THROTTLED", json.readTree(result.getResponse().getContentAsString()).path("code").asText());
        assertNotNull(result.getResponse().getHeader(HttpHeaders.RETRY_AFTER));
        assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
    }

    /** Estado completo de la contabilidad (cubetas opacas): una comparacion antes/despues no depende de otras pruebas. */
    private List<java.util.Map<String, Object>> throttleRows() {
        return jdbc.queryForList("select scope, bucket, window_start, attempts from auth_login_throttle order by scope, bucket");
    }
}
