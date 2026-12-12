package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.COOKIE;
import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static com.erppos.backend.integration.SessionTestSupport.origin;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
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

import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.UUID;
import java.util.regex.Pattern;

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
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.Cookie;

/**
 * Contrato HTTP de autenticacion con credencial opaca (SEC-SESSION-1D): login, cookie, 401/403/409/428/429/503/500,
 * cabeceras, F-1, F-3, H-1, admision temporal y logout. Claves, usuarios y credenciales exclusivamente sinteticos.
 *
 * <p>SUSTITUCIONES DELIBERADAS DE IDENTIDAD respecto de 1C (el bearer JWT ya no existe):
 * {@code loginIssuesTheProfileTokenBoundToThePersistedSession} -> {@code loginIssuesAnOpaqueCookieBoundToThePersistedSession}
 * (la garantia pasa de "claims del JWT coinciden con la fila" a "la cookie es opaca, el servidor solo guarda su hash y la
 * vinculacion coincide con la fila"); {@code missingCredentialsYield401WithBearerChallengeNoStoreAndATraceId} ->
 * {@code missingCredentialsYield401WithoutAnyBearerChallengeNoStoreAndATraceId} (ya no se anuncia el reto Bearer);
 * {@code invalidCredentialsYield401WithInvalidTokenChallengeAndAGenericBody} ->
 * {@code invalidCredentialsYield401WithAGenericBodyAndNoSetCookie} (idem). El resto conserva su nombre y finalidad.
 */
class AuthHttpContractIntegrationTest extends AbstractSessionIntegrationTest {

    private static final Pattern SET_COOKIE = Pattern.compile(
            "^__Host-inktoy-test-session=v1\\.[A-Za-z0-9_-]{22}\\.[A-Za-z0-9_-]{43}; Path=/; Secure; HttpOnly; SameSite=Strict$");

    @MockitoSpyBean
    private AuthSessionStore spyStore;
    @MockitoSpyBean
    private JpaUserDetailsService spyUsers;
    @Autowired
    private ObjectMapper json;

    // ---------- login ----------

    @Test
    void loginIssuesAnOpaqueCookieBoundToThePersistedSession() throws Exception {
        UUID user = newUser(true);
        MvcResult result = login(user).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andReturn();
        JsonNode body = json.readTree(result.getResponse().getContentAsString());
        assertEquals(java.util.Set.of("bindingId", "expiresAt", "csrfToken", "user"), fieldNames(body), "no accessToken, no tokenType");
        java.util.List<String> cookies = result.getResponse().getHeaders(HttpHeaders.SET_COOKIE);
        assertEquals(1, cookies.size(), "exactly one Set-Cookie");
        assertTrue(SET_COOKIE.matcher(cookies.get(0)).matches(), "__Host- prefix, Secure, HttpOnly, SameSite=Strict, Path=/, no Domain, no Max-Age/Expires: " + cookies.get(0).replaceAll("=v1\\.[^;]+", "=<redacted>"));

        String value = cookies.get(0).substring(COOKIE.length() + 1, cookies.get(0).indexOf(';'));
        SessionCredentialCodec.Parsed parsed = new SessionCredentialCodec().parse(value).orElseThrow();
        var row = jdbc.queryForMap("select id, credential_hash, binding_id, expires_at from auth_sessions where user_id=?", user);
        assertEquals(parsed.sessionId(), row.get("id"), "the selector is the session id");
        assertArrayEquals(SessionCredentialCodec.hash(parsed.secret()), (byte[]) row.get("credential_hash"), "only the verifier is stored");
        assertFalse(MessageDigest.isEqual(parsed.secret(), (byte[]) row.get("credential_hash")), "the stored value is not the secret");
        assertEquals(UUID.fromString(body.path("bindingId").asText()), row.get("binding_id"));
        assertEquals(SessionCredentialCodec.csrf(parsed.secret()), body.path("csrfToken").asText());
        assertFalse(value.contains(body.path("bindingId").asText()), "the binding never travels in the cookie");
        assertEquals(((java.sql.Timestamp) row.get("expires_at")).toInstant().truncatedTo(java.time.temporal.ChronoUnit.MILLIS),
                Instant.parse(body.path("expiresAt").asText()).truncatedTo(java.time.temporal.ChronoUnit.MILLIS));
        assertEquals(policy.absoluteTtl(), Duration.between(
                jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant(),
                Instant.parse(body.path("expiresAt").asText())).truncatedTo(java.time.temporal.ChronoUnit.SECONDS));
        assertEquals(user.toString(), body.path("user").path("id").asText());
        parsed.clear();
    }

    @Test
    void everyCredentialFailureIsTheSameGenericUnauthorizedAndNeverA500() throws Exception {
        UUID disabled = newUser(false);
        UUID enabled = newUser(true);
        MvcResult[] results = {
                loginRaw("nobody-" + UUID.randomUUID(), "synthetic-wrong"),                        // usuario inexistente
                loginRaw("s1c-" + enabled, "synthetic-wrong"),                                       // contrasena incorrecta
                loginRaw("s1c-" + disabled, "synthetic-" + disabled),                                // cuenta desactivada, contrasena correcta (F-1)
                loginRaw("s1c-" + disabled, "synthetic-wrong")                                       // cuenta desactivada, contrasena incorrecta
        };
        for (MvcResult result : results) {
            JsonNode node = json.readTree(result.getResponse().getContentAsString());
            assertEquals(401, node.path("status").asInt());
            assertEquals("Invalid credentials", node.path("message").asText());
            assertEquals("INVALID_CREDENTIALS", node.path("code").asText());
            assertEquals(java.util.Set.of("timestamp", "status", "error", "code", "message", "path", "traceId"), fieldNames(node));
            assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE), "a rejection never sets a cookie (I-1)");
            assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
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
        assertNull(result.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        long retryAfter = Long.parseLong(result.getResponse().getHeader(HttpHeaders.RETRY_AFTER));
        assertEquals(3600 - 69, retryAfter, "oldest session (69 s ago) leaves the window in 3531 s");
        assertEquals(60, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
        clock.advance(Duration.ofSeconds(retryAfter));
        login(user).andExpect(status().isOk());
    }

    @Test
    void storeOutageOnLoginIs503AndDefectsAre500NotUnauthorized() throws Exception {
        UUID user = newUser(true);
        // Rollback acreditado: 503 con not-applied y sin cookie.
        doThrow(new SessionStoreUnavailableException("synthetic", null)).when(spyStore).create(any());
        MvcResult notApplied = login(user).andExpect(status().isServiceUnavailable()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.message").value("Session service unavailable")).andReturn();
        assertEquals("not-applied", notApplied.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertNull(notApplied.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        org.mockito.Mockito.reset(spyStore);
        // Commit que pudo ocurrir: 503 con unknown (nunca se afirma rollback) y sin cookie.
        doThrow(new SessionStoreUnavailableException("synthetic", null, true)).when(spyStore).create(any());
        MvcResult unknown = login(user).andExpect(status().isServiceUnavailable()).andReturn();
        assertEquals("unknown", unknown.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertNull(unknown.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        org.mockito.Mockito.reset(spyStore);
        doThrow(new IllegalStateException("synthetic defect")).when(spyStore).create(any());
        MvcResult defect = login(user).andExpect(status().isInternalServerError()).andExpect(jsonPath("$.message").value("Unexpected error")).andReturn();
        assertNull(defect.getResponse().getHeader("X-Inktoy-Auth-Outcome"), "a 500 never claims a rollback");
        assertNull(defect.getResponse().getHeader(HttpHeaders.SET_COOKIE));
        org.mockito.Mockito.reset(spyStore);
        doThrow(new DataAccessResourceFailureException("synthetic outage")).when(spyUsers).loadUserByUsername(anyString());
        login(user).andExpect(status().isServiceUnavailable());
        org.mockito.Mockito.reset(spyUsers);
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user), "no failed login left a session");
    }

    // ---------- 401 / F-3 ----------

    @Test
    void missingCredentialsYield401WithoutAnyBearerChallengeNoStoreAndATraceId() throws Exception {
        MvcResult result = mockMvc.perform(get("/api/v1/auth/me").header("X-Trace-Id", "attacker-controlled"))
                .andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist(HttpHeaders.WWW_AUTHENTICATE))
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andReturn();
        String bodyTrace = json.readTree(result.getResponse().getContentAsString()).path("traceId").asText();
        String headerTrace = result.getResponse().getHeader("X-Trace-Id");
        assertNotEquals("N/A", bodyTrace, "F-3: security-chain errors are correlated");
        assertEquals(bodyTrace, headerTrace);
        assertNotEquals("attacker-controlled", headerTrace, "client trace ids are never trusted");
        UUID.fromString(bodyTrace);
    }

    @Test
    void invalidCredentialsYield401WithAGenericBodyAndNoSetCookie() throws Exception {
        UUID user = newUser(true);
        String valid = login(user).andReturn().getResponse().getHeader(HttpHeaders.SET_COOKIE);
        String value = valid.substring(COOKIE.length() + 1, valid.indexOf(';'));
        SessionCredentialCodec codec = new SessionCredentialCodec();
        String[] bad = {
                "garbage", value + "x", value.substring(0, value.length() - 3) + "AAA", "a".repeat(2000),
                codec.issue().cookieValue(), // formato valido, sesion inexistente
                value.substring(0, 25) + "B".repeat(43) // selector real, secreto equivocado
        };
        for (String cookie : bad) {
            MvcResult result = mockMvc.perform(get("/api/v1/auth/me").with(request -> {
                        request.setCookies(new Cookie(COOKIE, cookie));
                        return request;
                    }))
                    .andExpect(status().isUnauthorized())
                    .andExpect(header().doesNotExist(HttpHeaders.WWW_AUTHENTICATE))
                    .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE))
                    .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                    .andExpect(jsonPath("$.message").value("Unauthorized")).andReturn();
            assertTrue(!result.getResponse().getContentAsString().contains("ENDED") && !result.getResponse().getContentAsString().contains("expired"));
        }
        mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Basic abc")).andExpect(status().isUnauthorized())
                .andExpect(header().doesNotExist(HttpHeaders.WWW_AUTHENTICATE));
    }

    @Test
    void sessionLifecycleChangesAreAllRejectedWithTheSameGenericResponse() throws Exception {
        UUID revoked = newUser(true), passwordChanged = newUser(true), deactivated = newUser(true), reactivated = newUser(true), deleted = newUser(true);
        String t1 = handleOf(login(revoked));
        String t2 = handleOf(login(passwordChanged));
        String t3 = handleOf(login(deactivated));
        String t4 = handleOf(login(reactivated));
        String t5 = handleOf(login(deleted));
        for (String token : new String[]{t1, t2, t3, t4, t5}) {
            me(token).andExpect(status().isOk());
        }
        mockMvc.perform(post("/api/v1/auth/logout").with(session(t1))).andExpect(status().isNoContent());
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
        String token = handleOf(login(user));
        Instant created = jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant();
        clock.set(created.plus(policy.idleTimeout()).minusMillis(1));
        me(token).andExpect(status().isOk());
        clock.set(created.plus(policy.idleTimeout())); // /auth/me no cuenta como actividad: sigue inactiva
        me(token).andExpect(status().isUnauthorized());

        UUID active = newUser(true);
        clock.set(created);
        String continuous = handleOf(login(active));
        Instant start = clock.instant(); // la sesion ya no se trunca a segundos (no hay claims JWT que coincidan)
        for (int minute = 10; minute <= 50; minute += 10) { // actividad continua cada 10 min
            clock.set(start.plus(Duration.ofMinutes(minute)));
            mockMvc.perform(get("/api/v1/units").with(session(continuous))).andExpect(status().isOk());
        }
        clock.set(start.plus(policy.absoluteTtl()).minusMillis(1));
        mockMvc.perform(get("/api/v1/units").with(session(continuous))).andExpect(status().isOk());
        clock.set(start.plus(policy.absoluteTtl())); // la actividad nunca renueva la expiracion absoluta
        mockMvc.perform(get("/api/v1/units").with(session(continuous))).andExpect(status().isUnauthorized());
    }

    // ---------- actividad / touch ----------

    @Test
    void onlyAdmittedBusinessRequestsCountAsActivity() throws Exception {
        UUID user = newUser(true);
        String token = handleOf(login(user));
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        Instant created = jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant();

        clock.set(created.plusSeconds(120));
        me(token).andExpect(status().isOk()); // verificacion automatica: no cuenta
        mockMvc.perform(get("/api/v1/auth/session").with(session(token))).andExpect(status().isOk()); // bootstrap: no cuenta
        mockMvc.perform(get("/api/v1/health").with(session(token))).andExpect(status().isOk()); // publica
        verify(spyStore, never()).touch(sid);
        assertEquals(created, lastSeen(sid));

        mockMvc.perform(get("/api/v1/units").with(session(token))).andExpect(status().isOk());
        verify(spyStore, times(1)).touch(sid);
        assertEquals(created.plusSeconds(120), lastSeen(sid));
        clock.advance(Duration.ofSeconds(30)); // dentro del intervalo: sin escritura adicional
        mockMvc.perform(get("/api/v1/units").with(session(token))).andExpect(status().isOk());
        verify(spyStore, times(1)).touch(sid);
        // Una peticion rechazada nunca cuenta como actividad.
        clock.advance(Duration.ofMinutes(20));
        mockMvc.perform(get("/api/v1/units").with(session(token))).andExpect(status().isUnauthorized());
        verify(spyStore, times(1)).touch(sid);
    }

    /**
     * Mutation finding (M12): only the ERROR dispatch of the container is public (so that the real error body is delivered); the
     * {@code /error} path itself is never an anonymous entry point, for a stranger or for a session without business access.
     */
    @Test
    void theErrorPathIsNotAPublicEntryPointAndTheErrorDispatchStillDeliversTheRealError() throws Exception {
        mockMvc.perform(get("/error")).andExpect(status().isUnauthorized());
        mockMvc.perform(post("/error").header("Origin", ORIGIN).contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().is4xxClientError());
        // The container's ERROR dispatch IS public (mutation M18): security never replaces the real error with a 401/403 for a stranger.
        int errorDispatch = mockMvc.perform(get("/error").requestAttr("jakarta.servlet.error.status_code", 404).with(request -> {
            request.setDispatcherType(jakarta.servlet.DispatcherType.ERROR);
            return request;
        })).andReturn().getResponse().getStatus();
        assertNotEquals(401, errorDispatch, "the ERROR dispatch is not an authentication challenge");
        assertNotEquals(403, errorDispatch, "the ERROR dispatch is not an authorization denial");
    }

    /**
     * Mutation finding (M06): the session was ADMITTED (a candidate for activity exists) and a later layer rejected the request
     * (403). A rejected request never extends the idle window, not even when its credential was valid.
     */
    @Test
    void anAdmittedRequestThatIsRejectedWithForbiddenNeverCountsAsActivity() throws Exception {
        UUID user = newUser(true);
        String token = handleOf(login(user));
        SessionTestSupport.Handle parts = SessionTestSupport.Handle.parse(token);
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        Instant created = jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant();

        clock.set(created.plusSeconds(120));
        // Valid cookie, binding and Origin but no CSRF token on an unsafe method: admitted, then rejected by the CSRF check.
        mockMvc.perform(post("/api/v1/units").cookie(new Cookie(COOKIE, parts.cookie())).header("X-Inktoy-Session", parts.binding())
                .header("Origin", ORIGIN).contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isForbidden());
        verify(spyStore, never()).touch(sid);
        assertEquals(created, lastSeen(sid), "a rejected request is not activity");
        // Admitted for real (cookie, binding and CSRF are valid) and then denied by authorization: a cashier asking for an administrator's resource.
        mockMvc.perform(get("/api/v1/integrations/outbox-events").with(session(token))).andExpect(status().isForbidden());
        verify(spyStore, never()).touch(sid);
        assertEquals(created, lastSeen(sid), "an authorization denial is not activity either");

        mockMvc.perform(get("/api/v1/units").with(session(token))).andExpect(status().isOk());   // the same session, admitted and answered
        verify(spyStore, times(1)).touch(sid);
        assertEquals(created.plusSeconds(120), lastSeen(sid));
    }

    @Test
    void aFailedTouchNeverFailsAnAdmittedRequestAndNeverRevivesTheSession() throws Exception {
        UUID user = newUser(true);
        String token = handleOf(login(user));
        Instant created = jdbc.queryForObject("select created_at from auth_sessions where user_id=?", java.time.OffsetDateTime.class, user).toInstant();
        doThrow(new SessionStoreUnavailableException("synthetic", null)).when(spyStore).touch(any());
        clock.set(created.plusSeconds(120));
        mockMvc.perform(get("/api/v1/units").with(session(token))).andExpect(status().isOk());
        assertEquals(created, lastSeen(jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user)), "no touch was pretended");
        clock.set(created.plus(policy.idleTimeout())); // la expiracion conservadora aplica
        mockMvc.perform(get("/api/v1/units").with(session(token))).andExpect(status().isUnauthorized());
    }

    // ---------- disponibilidad: 503 / 500 / H-1 ----------

    @Test
    void admissionOutageIs503AndDefectIs500NeverUnauthorizedAndTheProtectedExecutionNeverRuns() throws Exception {
        UUID user = newUser(true);
        String token = handleOf(login(user));
        doThrow(new SessionStoreUnavailableException("synthetic outage", null)).when(spyStore).find(any());
        me(token).andExpect(status().isServiceUnavailable()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(header().doesNotExist(HttpHeaders.SET_COOKIE))
                .andExpect(jsonPath("$.message").value("Session verification unavailable")).andExpect(jsonPath("$.traceId").exists());
        mockMvc.perform(post("/api/v1/auth/logout").with(session(token))).andExpect(status().isServiceUnavailable());
        verify(spyStore, never()).revoke(any(), any()); // centinela: la ejecucion protegida nunca ocurrio
        mockMvc.perform(get("/api/v1/health").with(session(token))).andExpect(status().isOk());

        org.mockito.Mockito.reset(spyStore);
        doThrow(new IllegalStateException("synthetic defect")).when(spyStore).find(any());
        me(token).andExpect(status().isInternalServerError()).andExpect(jsonPath("$.message").value("Unexpected error"));
        mockMvc.perform(post("/api/v1/auth/logout").with(session(token))).andExpect(status().isInternalServerError());
        verify(spyStore, never()).revoke(any(), any());

        org.mockito.Mockito.reset(spyStore);
        me(token).andExpect(status().isOk()); // recupera sin estado residual
    }

    @Test
    void forbiddenIsNotALogout() throws Exception {
        UUID user = newUser(true); // CAJERO
        String token = handleOf(login(user));
        mockMvc.perform(get("/api/v1/integrations/outbox-events").with(session(token)))
                .andExpect(status().isForbidden());
        me(token).andExpect(status().isOk());
    }

    // ---------- logout ----------

    @Test
    void logoutContractIsAuthenticatedIdempotentScopedAndNotCacheable() throws Exception {
        UUID user = newUser(true);
        String first = handleOf(login(user));
        String second = handleOf(login(user));
        UUID firstSid = SessionTestSupport.sessionIdOf(first);
        UUID secondSid = SessionTestSupport.sessionIdOf(second);

        mockMvc.perform(post("/api/v1/auth/logout").with(origin())).andExpect(status().isUnauthorized());
        // Identificadores del cliente (query/cuerpo) se ignoran: solo se revoca la sesion del principal.
        MvcResult logout = mockMvc.perform(post("/api/v1/auth/logout").param("sid", secondSid.toString()).param("sessionId", secondSid.toString())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"sid\":\"" + secondSid + "\"}")
                        .with(session(first)))
                .andExpect(status().isNoContent()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andReturn();
        String expired = logout.getResponse().getHeader(HttpHeaders.SET_COOKIE);
        assertEquals(COOKIE + "=; Path=/; Max-Age=0; Expires=Thu, 1 Jan 1970 00:00:00 GMT; Secure; HttpOnly; SameSite=Strict", expired,
                "logout expires exactly the same cookie (name, path, attributes), without Domain");
        me(first).andExpect(status().isUnauthorized());
        me(second).andExpect(status().isOk());
        assertTrue(jdbc.queryForObject("select revoked_at is not null from auth_sessions where id=?", Boolean.class, firstSid));
        assertFalse(jdbc.queryForObject("select revoked_at is not null from auth_sessions where id=?", Boolean.class, secondSid));
        mockMvc.perform(post("/api/v1/auth/logout").with(session(first))).andExpect(status().isUnauthorized());
        // Solo POST revoca; el contrato de los metodos no permitidos se acredita en wrongMethodsOnLogout...
        me(second).andExpect(status().isOk());
    }

    @Test
    void wrongMethodsOnLogoutAreMethodNotAllowedWithAllowPostNeverRevokeAndKeepTheExistingProtections() throws Exception {
        UUID user = newUser(true);
        String token = handleOf(login(user));
        UUID sid = SessionTestSupport.sessionIdOf(token);
        org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder[] wrong = {
                get("/api/v1/auth/logout"),
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/v1/auth/logout"),
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch("/api/v1/auth/logout"),
                org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete("/api/v1/auth/logout")};
        for (org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder request : wrong) {
            MvcResult result = mockMvc.perform(request.with(session(token)))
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
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/v1/auth/logout").with(origin())).andExpect(status().isUnauthorized());
        // A revoked credential is rejected before reaching the method check.
        mockMvc.perform(post("/api/v1/auth/logout").with(session(token))).andExpect(status().isNoContent());
        mockMvc.perform(get("/api/v1/auth/logout").with(session(token))).andExpect(status().isUnauthorized());
        // CORS: a legitimate preflight for the exact origin succeeds (no credentials-less wildcard) and a foreign origin is refused.
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/api/v1/auth/logout")
                        .header(HttpHeaders.ORIGIN, ORIGIN).header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "x-xsrf-token,x-inktoy-session,content-type"))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN, ORIGIN));
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options("/api/v1/auth/logout")
                        .header(HttpHeaders.ORIGIN, "https://evil.example").header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "POST"))
                .andExpect(status().isForbidden());
    }

    // ---------- utilidades ----------

    private org.springframework.test.web.servlet.ResultActions login(UUID user) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login").with(origin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"usernameOrEmail\":\"s1c-" + user + "\",\"password\":\"synthetic-" + user + "\"}"));
    }

    private String handleOf(org.springframework.test.web.servlet.ResultActions login) throws Exception {
        return SessionTestSupport.handleOf(login.andExpect(status().isOk()).andReturn());
    }

    private MvcResult loginRaw(String username, String password) throws Exception {
        return mockMvc.perform(post("/api/v1/auth/login").with(origin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"usernameOrEmail\":\"" + username + "\",\"password\":\"" + password + "\"}"))
                .andExpect(status().isUnauthorized()).andReturn();
    }

    private org.springframework.test.web.servlet.ResultActions me(String token) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").with(session(token)));
    }

    private static java.util.Set<String> fieldNames(JsonNode node) {
        java.util.Set<String> names = new java.util.TreeSet<>();
        node.fieldNames().forEachRemaining(names::add);
        return names;
    }
}
