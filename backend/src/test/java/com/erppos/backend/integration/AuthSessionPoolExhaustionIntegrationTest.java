package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MvcResult;

import com.erppos.backend.erp.sales.application.usecase.SalesUseCase;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * SEC-SESSION-1C — agotamiento del pool de conexiones (pool de 2 y timeout de adquisicion de 1,5 s SOLO en este
 * contexto de prueba; la configuracion productiva del pool no se modifica). Distingue el timeout de adquisicion de
 * conexion (HikariCP) del timeout SQL y del de locks de la sesion: con el pool agotado la admision falla cerrada con un
 * 503 explicito DESPUES de esperar la adquisicion (nunca inmediato), ninguna operacion protegida llega al controlador,
 * ninguna sesion se revoca ni se crea a medias, y al liberar el pool todo se recupera sin residuos.
 */
@TestPropertySource(properties = {
        "spring.datasource.hikari.maximum-pool-size=2",
        "spring.datasource.hikari.minimum-idle=2",
        "spring.datasource.hikari.connection-timeout=1500"
})
class AuthSessionPoolExhaustionIntegrationTest extends AbstractSessionIntegrationTest {

    private static final Duration ACQUISITION_TIMEOUT = Duration.ofMillis(1500);

    @Autowired private DataSource dataSource;
    @Autowired private ObjectMapper json;
    @MockitoSpyBean private AuthSessionStore spyStore;
    /** Centinela de la ejecucion comercial: ninguna solicitud con una sesion vencida debe alcanzar el caso de uso. */
    @MockitoBean private SalesUseCase salesUseCase;

    @Test
    void anExhaustedPoolFailsAdmissionClosedAfterTheAcquisitionTimeoutWithoutExecutingOrLeavingResidue() throws Exception {
        // Effective configuration of THIS test context (no secrets involved); the productive pool keeps the library defaults.
        com.zaxxer.hikari.HikariDataSource pool = dataSource.unwrap(com.zaxxer.hikari.HikariDataSource.class);
        assertEquals(2, pool.getMaximumPoolSize());
        assertEquals(ACQUISITION_TIMEOUT.toMillis(), pool.getConnectionTimeout());
        assertEquals(30_000L, new com.zaxxer.hikari.HikariConfig().getConnectionTimeout(), "library default acquisition timeout (productive)");
        assertEquals(10, new com.zaxxer.hikari.HikariConfig().getMaximumPoolSize(), "library default pool size (productive)");
        UUID user = newUser(true);
        String token = json.readTree(mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"usernameOrEmail\":\"s1c-" + user + "\",\"password\":\"synthetic-" + user + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("accessToken").asText();
        int sessionsBefore = jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user);

        try (Connection first = dataSource.getConnection(); Connection second = dataSource.getConnection()) {
            // Admission (every protected request) waits for the connection, then answers 503 explicitly: never 401, never 200.
            long started = System.nanoTime();
            MvcResult protectedRead = mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isServiceUnavailable()).andReturn();
            Duration waited = Duration.ofNanos(System.nanoTime() - started);
            assertTrue(waited.compareTo(ACQUISITION_TIMEOUT.minusMillis(300)) >= 0,
                    "the 503 comes AFTER the connection acquisition timeout, not immediately: " + waited);
            assertTrue(waited.compareTo(Duration.ofSeconds(15)) < 0, "and it is bounded: " + waited);
            assertFalse(protectedRead.getResponse().getContentAsString().contains("Exception"), "sanitized body");

            // A commercial write never reaches its controller: admission fails first (no validation, no side effects).
            mockMvc.perform(post("/api/v1/sales").contentType(MediaType.APPLICATION_JSON).content("{}")
                            .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isServiceUnavailable());
            // Logout cannot be confirmed: 503, and the session is NOT revoked (checked through an independent connection).
            mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isServiceUnavailable());
            // A new login cannot create a session half-way: it answers 503 without issuing a credential.
            String loginBody = mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                            .content("{\"usernameOrEmail\":\"s1c-" + user + "\",\"password\":\"synthetic-" + user + "\"}"))
                    .andExpect(status().isServiceUnavailable()).andReturn().getResponse().getContentAsString();
            assertFalse(loginBody.contains("accessToken"));

            try (Connection independent = rawConnection(); Statement statement = independent.createStatement();
                 ResultSet rs = statement.executeQuery("select count(*), count(revoked_at) from auth_sessions where user_id='" + user + "'")) {
                assertTrue(rs.next());
                assertEquals(sessionsBefore, rs.getInt(1), "no session was created while the pool was exhausted");
                assertEquals(0, rs.getInt(2), "no session was revoked while the pool was exhausted");
            }
        }

        // Pool released: the same credential is admitted again and nothing stays blocked.
        mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isNoContent());
        mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isUnauthorized());
    }

    // ---------- P2 (PR #92): la vigencia se evalua con el instante posterior a la lectura de la sesion ----------

    private static final String SYNTHETIC_SALE = "{\"warehouseId\":1,\"items\":[{\"productId\":1,\"quantity\":1,\"confirmedUnitPrice\":1.00}],"
            + "\"payments\":[{\"paymentMethod\":\"CASH\",\"amount\":1.00}],\"operationId\":\"00000000-0000-4000-8000-000000000001\",\"confirmedTotal\":1.00}";

    private String loginToken(UUID user) throws Exception {
        return json.readTree(mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"usernameOrEmail\":\"s1c-" + user + "\",\"password\":\"synthetic-" + user + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString()).path("accessToken").asText();
    }

    /**
     * Ejecuta {@code request} en otro hilo con el pool agotado: la consulta de admision espera una conexion (observable por
     * {@code getThreadsAwaitingConnection}, sin esperas arbitrarias), el reloj se mueve a {@code clockDuringTheWait} y UNA
     * conexion se libera dentro del plazo de adquisicion. Todos los recursos se liberan aunque la prueba falle.
     */
    private MvcResult requestWhileAdmissionWaitsForAConnection(org.springframework.test.web.servlet.RequestBuilder request,
                                                               Instant clockDuringTheWait) throws Exception {
        com.zaxxer.hikari.HikariPoolMXBean poolState = dataSource.unwrap(com.zaxxer.hikari.HikariDataSource.class).getHikariPoolMXBean();
        ExecutorService executor = Executors.newSingleThreadExecutor();
        Connection first = dataSource.getConnection();
        Connection second = dataSource.getConnection();
        try {
            Future<MvcResult> pending = executor.submit(() -> mockMvc.perform(request).andReturn());
            long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (poolState.getThreadsAwaitingConnection() < 1) {
                assertTrue(System.nanoTime() < deadline, "the admission query never started waiting for a connection");
                java.util.concurrent.locks.LockSupport.parkNanos(Duration.ofMillis(1).toNanos());
            }
            clock.set(clockDuringTheWait); // el tiempo transcurre MIENTRAS la consulta de admision espera
            first.close();                 // libera una conexion antes de agotarse el timeout de adquisicion (1,5 s)
            return pending.get(10, TimeUnit.SECONDS);
        } finally {
            second.close();
            first.close();
            executor.shutdownNow();
            clock.resetToSystem();
        }
    }

    private static org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder commercialWrite(String token) {
        return post("/api/v1/sales").contentType(MediaType.APPLICATION_JSON).content(SYNTHETIC_SALE)
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token);
    }

    @Test
    void anAbsoluteExpiryReachedWhileAdmissionWaitsForAConnectionIsRejectedWithoutExecutingOrTouching() throws Exception {
        UUID user = newUser(true);
        String token = loginToken(user);
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        Instant expiresAt = jdbc.queryForObject("select expires_at from auth_sessions where id=?", java.time.OffsetDateTime.class, sid).toInstant();
        // Actividad reciente sintetica: la inactividad no interviene, solo el limite absoluto de la sesion.
        jdbc.update("update auth_sessions set last_seen_at=? where id=?", odt(expiresAt.minusSeconds(120)), sid);
        Instant lastSeenBefore = lastSeen(sid);
        clock.set(expiresAt.minusSeconds(2)); // el JWT (exp truncado al segundo) y la sesion siguen vigentes al iniciar la admision

        MvcResult result = requestWhileAdmissionWaitsForAConnection(commercialWrite(token), expiresAt);

        assertEquals(401, result.getResponse().getStatus(), "expired while waiting: 401, never 200 and never 503");
        verifyNoInteractions(salesUseCase); // la escritura comercial nunca llego a su caso de uso
        verify(spyStore, never()).touch(any());
        assertEquals(lastSeenBefore, lastSeen(sid), "a rejected request does not move last_seen_at");
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where id=? and revoked_at is not null", Integer.class, sid));
    }

    @Test
    void anIdleLimitReachedWhileAdmissionWaitsForAConnectionIsRejectedWithoutExecutingOrTouching() throws Exception {
        UUID user = newUser(true);
        String token = loginToken(user);
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        Instant lastSeenBefore = lastSeen(sid);
        Instant idleLimit = lastSeenBefore.plus(policy.idleTimeout());
        clock.set(idleLimit.minusSeconds(1)); // vigente al iniciar; la expiracion absoluta queda lejos

        MvcResult result = requestWhileAdmissionWaitsForAConnection(commercialWrite(token), idleLimit);

        assertEquals(401, result.getResponse().getStatus(), "idle limit reached while waiting: 401, never 200 and never 503");
        verifyNoInteractions(salesUseCase);
        verify(spyStore, never()).touch(any());
        assertEquals(lastSeenBefore, lastSeen(sid), "a rejected request does not move last_seen_at");
    }

    @Test
    void aCredentialStillValidAfterTheWaitIsAdmittedAndItsTouchCarriesTheInstantAfterTheRead() throws Exception {
        UUID user = newUser(true);
        String token = loginToken(user);
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        Instant lastSeenBefore = lastSeen(sid);
        Instant started = lastSeenBefore.plus(policy.touchInterval()).plusSeconds(1);
        Instant afterTheWait = started.plusMillis(250);
        clock.set(started);

        MvcResult result = requestWhileAdmissionWaitsForAConnection(
                get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + token), afterTheWait);

        assertEquals(200, result.getResponse().getStatus(), "positive control: the wait alone never rejects a valid credential");
        verify(spyStore).touch(sid);
        assertEquals(afterTheWait, lastSeen(sid), "activity is stamped with the instant taken after the row was read");
    }
}
