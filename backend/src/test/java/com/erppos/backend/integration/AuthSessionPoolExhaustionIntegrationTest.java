package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Duration;
import java.util.UUID;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MvcResult;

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
}
