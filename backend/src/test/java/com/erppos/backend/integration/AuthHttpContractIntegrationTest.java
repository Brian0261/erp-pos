package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MvcResult;

import com.erppos.backend.erp.security.adapter.security.JpaUserDetailsService;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * L2 — contrato HTTP de autenticacion (401/403/429/503/500), cabeceras, F-1, F-3, H-1, admision temporal y logout.
 * Claves, usuarios y credenciales exclusivamente sinteticos.
 */
class AuthHttpContractIntegrationTest extends AbstractSessionIntegrationTest {

    @MockitoSpyBean
    private AuthSessionStore spyStore;
    @MockitoSpyBean
    private JpaUserDetailsService spyUsers;
    @Autowired
    private JwtTokenService tokens;
    @Autowired
    private ObjectMapper json;

    // ---------- login ----------

    @Test
    void loginIssuesTheProfileTokenBoundToThePersistedSession() throws Exception {
        UUID user = newUser(true);
        MvcResult result = login(user).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.tokenType").value("Bearer")).andReturn();
        String token = json.readTree(result.getResponse().getContentAsString()).path("accessToken").asText();
        String[] parts = token.split("\\.");
        JsonNode header = decode(parts[0]);
        JsonNode payload = decode(parts[1]);
        assertEquals("HS256", header.path("alg").asText());
        assertEquals("inktoy-session+jwt", header.path("typ").asText());
        assertEquals(java.util.Set.of("alg", "typ"), fieldNames(header));
        assertEquals(java.util.Set.of("iss", "aud", "sub", "sid", "iat", "exp"), fieldNames(payload));
        assertEquals(user.toString(), payload.path("sub").asText());
        UUID sid = UUID.fromString(payload.path("sid").asText());
        var row = jdbc.queryForMap("select extract(epoch from created_at)::bigint c, extract(epoch from expires_at)::bigint e, security_version v from auth_sessions where id=?", sid);
        assertEquals(((Number) row.get("c")).longValue(), payload.path("iat").asLong());
        assertEquals(((Number) row.get("e")).longValue(), payload.path("exp").asLong());
        assertEquals(policy.absoluteTtl().toSeconds(), payload.path("exp").asLong() - payload.path("iat").asLong());
    }

    @Test
    void everyCredentialFailureIsTheSameGenericUnauthorizedAndNeverA500() throws Exception {
        UUID disabled = newUser(false);
        UUID enabled = newUser(true);
        String[] bodies = {
                loginRaw("nobody-" + UUID.randomUUID(), "synthetic-wrong"),                        // usuario inexistente
                loginRaw("s1c-" + enabled, "synthetic-wrong"),                                       // contrasena incorrecta
                loginRaw("s1c-" + disabled, "synthetic-" + disabled),                                // cuenta desactivada, contrasena correcta (F-1)
                loginRaw("s1c-" + disabled, "synthetic-wrong")                                       // cuenta desactivada, contrasena incorrecta
        };
        for (String body : bodies) {
            JsonNode node = json.readTree(body);
            assertEquals(401, node.path("status").asInt());
            assertEquals("Invalid credentials", node.path("message").asText());
            assertEquals(java.util.Set.of("timestamp", "status", "error", "message", "path", "traceId"), fieldNames(node));
        }
    }

    @Test
    void sessionQuotaYields429WithRetryAfterAndNeverCreatesTheSession() throws Exception {
        UUID user = newUser(true);
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        for (int i = 0; i < 60; i++) {
            insertSession(UUID.randomUUID(), user, 0, now.minusSeconds(10 + i), now.minusSeconds(10 + i), now.plusSeconds(3000), null);
        }
        MvcResult result = login(user).andExpect(status().isTooManyRequests())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.message").value("Session creation quota exceeded")).andReturn();
        long retryAfter = Long.parseLong(result.getResponse().getHeader(HttpHeaders.RETRY_AFTER));
        assertEquals(3600 - 69, retryAfter, "oldest session (69 s ago) leaves the window in 3531 s");
        assertEquals(60, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
        clock.advance(Duration.ofSeconds(retryAfter));
        login(user).andExpect(status().isOk());
    }

    @Test
    void storeOutageOnLoginIs503AndDefectsAre500NotUnauthorized() throws Exception {
        UUID user = newUser(true);
        doThrow(new SessionStoreUnavailableException("synthetic", null)).when(spyStore).create(any(), anyLong());
        login(user).andExpect(status().isServiceUnavailable()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.message").value("Session service unavailable"));
        org.mockito.Mockito.reset(spyStore);
        doThrow(new IllegalStateException("synthetic defect")).when(spyStore).create(any(), anyLong());
        login(user).andExpect(status().isInternalServerError()).andExpect(jsonPath("$.message").value("Unexpected error"));
        org.mockito.Mockito.reset(spyStore);
        doThrow(new DataAccessResourceFailureException("synthetic outage")).when(spyUsers).loadUserByUsername(anyString());
        login(user).andExpect(status().isServiceUnavailable());
    }

    // ---------- 401 / F-3 ----------

    @Test
    void missingCredentialsYield401WithBearerChallengeNoStoreAndATraceId() throws Exception {
        MvcResult result = mockMvc.perform(get("/api/v1/auth/me").header("X-Trace-Id", "attacker-controlled"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer"))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andReturn();
        String bodyTrace = json.readTree(result.getResponse().getContentAsString()).path("traceId").asText();
        String headerTrace = result.getResponse().getHeader("X-Trace-Id");
        assertNotEquals("N/A", bodyTrace, "F-3: security-chain errors are correlated");
        assertEquals(bodyTrace, headerTrace);
        assertNotEquals("attacker-controlled", headerTrace, "client trace ids are never trusted");
        UUID.fromString(bodyTrace);
    }

    @Test
    void invalidCredentialsYield401WithInvalidTokenChallengeAndAGenericBody() throws Exception {
        UUID user = newUser(true);
        String valid = tokenOf(login(user).andReturn());
        String[] bad = {
                "garbage", valid + "x", valid.substring(0, valid.length() - 3) + "AAA", "a".repeat(2000),
                tokens.issue(user, UUID.randomUUID(), clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS),
                        clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS).plus(policy.absoluteTtl())) // sesion inexistente
        };
        for (String token : bad) {
            mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isUnauthorized())
                    .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer error=\"invalid_token\""))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.message").value("Unauthorized"));
        }
        mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Basic abc")).andExpect(status().isUnauthorized())
                .andExpect(header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer"));
    }

    @Test
    void sessionLifecycleChangesAreAllRejectedWithTheSameGenericResponse() throws Exception {
        UUID revoked = newUser(true), passwordChanged = newUser(true), deactivated = newUser(true), reactivated = newUser(true), deleted = newUser(true);
        String t1 = tokenOf(login(revoked).andReturn());
        String t2 = tokenOf(login(passwordChanged).andReturn());
        String t3 = tokenOf(login(deactivated).andReturn());
        String t4 = tokenOf(login(reactivated).andReturn());
        String t5 = tokenOf(login(deleted).andReturn());
        for (String token : new String[]{t1, t2, t3, t4, t5}) {
            me(token).andExpect(status().isOk());
        }
        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + t1)).andExpect(status().isNoContent());
        jdbc.update("update users set password_hash=? where id=?", encoder.encode("rotated-synthetic"), passwordChanged);
        jdbc.update("update users set active=false where id=?", deactivated);
        jdbc.update("update users set active=false where id=?", reactivated);
        jdbc.update("update users set active=true where id=?", reactivated);
        jdbc.update("delete from users where id=?", deleted);
        for (String token : new String[]{t1, t2, t3, t4, t5}) {
            me(token).andExpect(status().isUnauthorized()).andExpect(jsonPath("$.message").value("Unauthorized"))
                    .andExpect(jsonPath("$.username").doesNotExist());
        }
    }

    @Test
    void idleAndAbsoluteTimeoutsAreEnforcedAtTheExactBoundary() throws Exception {
        UUID user = newUser(true);
        String token = tokenOf(login(user).andReturn());
        Instant created = jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant();
        clock.set(created.plus(policy.idleTimeout()).minusMillis(1));
        me(token).andExpect(status().isOk());
        clock.set(created.plus(policy.idleTimeout())); // /auth/me no cuenta como actividad: sigue inactiva
        me(token).andExpect(status().isUnauthorized());

        UUID active = newUser(true);
        clock.set(created);
        String continuous = tokenOf(login(active).andReturn());
        Instant start = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        for (int minute = 10; minute <= 50; minute += 10) { // actividad continua cada 10 min
            clock.set(start.plus(Duration.ofMinutes(minute)));
            mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + continuous)).andExpect(status().isOk());
        }
        clock.set(start.plus(policy.absoluteTtl()).minusMillis(1));
        mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + continuous)).andExpect(status().isOk());
        clock.set(start.plus(policy.absoluteTtl())); // la actividad nunca renueva la expiracion absoluta
        mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + continuous)).andExpect(status().isUnauthorized());
    }

    // ---------- actividad / touch ----------

    @Test
    void onlyAdmittedBusinessRequestsCountAsActivity() throws Exception {
        UUID user = newUser(true);
        String token = tokenOf(login(user).andReturn());
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        Instant created = jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant();

        clock.set(created.plusSeconds(120));
        me(token).andExpect(status().isOk()); // verificacion automatica: no cuenta
        mockMvc.perform(get("/api/v1/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isOk()); // publica
        verify(spyStore, never()).touch(sid);
        assertEquals(created, lastSeen(sid));

        mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isOk());
        verify(spyStore, times(1)).touch(sid);
        assertEquals(created.plusSeconds(120), lastSeen(sid));
        clock.advance(Duration.ofSeconds(30)); // dentro del intervalo: sin escritura adicional
        mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isOk());
        verify(spyStore, times(1)).touch(sid);
        // Una peticion rechazada nunca cuenta como actividad.
        clock.advance(Duration.ofMinutes(20));
        mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isUnauthorized());
        verify(spyStore, times(1)).touch(sid);
    }

    @Test
    void aFailedTouchNeverFailsAnAdmittedRequestAndNeverRevivesTheSession() throws Exception {
        UUID user = newUser(true);
        String token = tokenOf(login(user).andReturn());
        Instant created = jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant();
        doThrow(new SessionStoreUnavailableException("synthetic", null)).when(spyStore).touch(any());
        clock.set(created.plusSeconds(120));
        mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isOk());
        assertEquals(created, lastSeen(jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user)), "no touch was pretended");
        clock.set(created.plus(policy.idleTimeout())); // la expiracion conservadora aplica
        mockMvc.perform(get("/api/v1/units").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isUnauthorized());
    }

    // ---------- disponibilidad: 503 / 500 / H-1 ----------

    @Test
    void admissionOutageIs503AndDefectIs500NeverUnauthorizedAndTheProtectedExecutionNeverRuns() throws Exception {
        UUID user = newUser(true);
        String token = tokenOf(login(user).andReturn());
        doThrow(new SessionStoreUnavailableException("synthetic outage", null)).when(spyStore).find(any());
        me(token).andExpect(status().isServiceUnavailable()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.message").value("Session verification unavailable")).andExpect(jsonPath("$.traceId").exists());
        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isServiceUnavailable());
        verify(spyStore, never()).revoke(any(), any()); // centinela: la ejecucion protegida nunca ocurrio
        mockMvc.perform(get("/api/v1/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isOk());

        org.mockito.Mockito.reset(spyStore);
        doThrow(new IllegalStateException("synthetic defect")).when(spyStore).find(any());
        me(token).andExpect(status().isInternalServerError()).andExpect(jsonPath("$.message").value("Unexpected error"));
        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isInternalServerError());
        verify(spyStore, never()).revoke(any(), any());

        org.mockito.Mockito.reset(spyStore);
        me(token).andExpect(status().isOk()); // recupera sin estado residual
    }

    @Test
    void forbiddenIsNotALogout() throws Exception {
        UUID user = newUser(true); // CAJERO
        String token = tokenOf(login(user).andReturn());
        mockMvc.perform(get("/api/v1/integrations/outbox-events").header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isForbidden());
        me(token).andExpect(status().isOk());
    }

    // ---------- logout ----------

    @Test
    void logoutContractIsAuthenticatedIdempotentScopedAndNotCacheable() throws Exception {
        UUID user = newUser(true);
        String first = tokenOf(login(user).andReturn());
        String second = tokenOf(login(user).andReturn());
        UUID firstSid = UUID.fromString(decode(first.split("\\.")[1]).path("sid").asText());
        UUID secondSid = UUID.fromString(decode(second.split("\\.")[1]).path("sid").asText());

        mockMvc.perform(post("/api/v1/auth/logout")).andExpect(status().isUnauthorized());
        // Identificadores del cliente (query/cuerpo) se ignoran: solo se revoca la sesion del principal.
        mockMvc.perform(post("/api/v1/auth/logout").param("sid", secondSid.toString()).param("sessionId", secondSid.toString())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"sid\":\"" + secondSid + "\"}")
                        .header(HttpHeaders.AUTHORIZATION, "Bearer " + first))
                .andExpect(status().isNoContent()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"));
        me(first).andExpect(status().isUnauthorized());
        me(second).andExpect(status().isOk());
        assertTrue(jdbc.queryForObject("select revoked_at is not null from auth_sessions where id=?", Boolean.class, firstSid));
        assertFalse(jdbc.queryForObject("select revoked_at is not null from auth_sessions where id=?", Boolean.class, secondSid));
        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + first)).andExpect(status().isUnauthorized());
        // Solo POST revoca; el contrato de los metodos no permitidos se acredita en wrongMethodsOnLogout...
        me(second).andExpect(status().isOk());
    }

    @Test
    void wrongMethodsOnLogoutAreMethodNotAllowedWithAllowPostNeverRevokeAndKeepTheExistingProtections() throws Exception {
        UUID user = newUser(true);
        String token = tokenOf(login(user).andReturn());
        UUID sid = UUID.fromString(decode(token.split("\\.")[1]).path("sid").asText());
        org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder[] wrong = {
                get("/api/v1/auth/logout"),
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/v1/auth/logout"),
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/v1/auth/logout"),
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/v1/auth/logout")};
        for (org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder request : wrong) {
            MvcResult result = mockMvc.perform(request.header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                    .andExpect(status().isMethodNotAllowed())
                    .andExpect(header().string(HttpHeaders.ALLOW, "POST")).andReturn();
            JsonNode body = json.readTree(result.getResponse().getContentAsString());
            assertEquals(405, body.path("status").asInt());
            assertEquals(java.util.Set.of("timestamp", "status", "error", "message", "path", "traceId"), fieldNames(body), "sanitized body only");
            assertFalse(result.getResponse().getContentAsString().contains("HttpRequestMethodNotSupportedException"));
            assertFalse(jdbc.queryForObject("select revoked_at is not null from auth_sessions where id=?", Boolean.class, sid),
                    "a wrong method never revokes");
        }
        me(token).andExpect(status().isOk());
        // Unauthenticated callers keep the existing protection: 401, never a 405 that would disclose the route's methods.
        mockMvc.perform(get("/api/v1/auth/logout")).andExpect(status().isUnauthorized());
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/v1/auth/logout")).andExpect(status().isUnauthorized());
        // A revoked credential is rejected before reaching the method check.
        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isNoContent());
        mockMvc.perform(get("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isUnauthorized());
        // CORS is untouched: a legitimate preflight succeeds and a foreign origin is still refused.
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/api/v1/auth/logout")
                        .header(HttpHeaders.ORIGIN, "http://localhost:4200").header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "authorization"))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, "http://localhost:4200"));
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/api/v1/auth/logout")
                        .header(HttpHeaders.ORIGIN, "https://evil.example").header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST"))
                .andExpect(status().isForbidden());
    }

    // ---------- utilidades ----------

    private org.springframework.test.web.servlet.ResultActions login(UUID user) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content("{\"usernameOrEmail\":\"s1c-" + user + "\",\"password\":\"synthetic-" + user + "\"}"));
    }

    private String loginRaw(String username, String password) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"usernameOrEmail\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isUnauthorized()).andReturn().getResponse().getContentAsString();
    }

    private org.springframework.test.web.servlet.ResultActions me(String token) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token));
    }

    private String tokenOf(MvcResult result) throws Exception {
        return json.readTree(result.getResponse().getContentAsString()).path("accessToken").asText();
    }

    private JsonNode decode(String segment) throws Exception {
        return json.readTree(new String(Base64.getUrlDecoder().decode(segment), StandardCharsets.UTF_8));
    }

    private static java.util.Set<String> fieldNames(JsonNode node) {
        java.util.Set<String> names = new java.util.TreeSet<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }
}
