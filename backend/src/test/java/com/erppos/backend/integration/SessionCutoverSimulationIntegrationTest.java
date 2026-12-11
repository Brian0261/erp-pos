package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.List;
import java.util.UUID;

import javax.crypto.SecretKey;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;

import com.erppos.backend.erp.security.infrastructure.jwt.InvalidSessionTokenException;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtProperties;
import com.erppos.backend.erp.security.infrastructure.jwt.JwtTokenService;
import com.fasterxml.jackson.databind.ObjectMapper;

import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import io.jsonwebtoken.security.MacAlgorithm;

/**
 * SEC-SESSION-1C — simulacro aislado de corte, rollback, regreso y restauracion (D1/D8) con claves SINTETICAS generadas
 * en tiempo de ejecucion. No ejecuta ningun runbook real, no toca secretos ni infraestructura y no imprime claves.
 *
 * Fixture "regimen anterior": un verificador JWT con la semantica previa a 1C (solo firma y expiracion), usado como
 * control negativo: el token legado es VALIDO bajo las reglas anteriores y, aun asi, 1C no lo admite. No se modifica
 * codigo productivo para que el control pase.
 */
class SessionCutoverSimulationIntegrationTest extends AbstractSessionIntegrationTest {

    /** K2: clave activa del regimen 1C (la del contexto de prueba). */
    @Value("${app.security.jwt.secret}")
    private String k2;

    private final String k1 = synthetic(); // retirada en el corte
    private final String k3 = synthetic(); // rollback
    private final String k4 = synthetic(); // regreso a 1C o restauracion

    // ---------- D1: sin ventana legada ----------

    @Test
    void aStillValidLegacyCredentialIsNeverAdmittedBy1CNotEvenWithTheSameKey() throws Exception {
        UUID user = newUser(true);
        for (MacAlgorithm algorithm : new MacAlgorithm[]{Jwts.SIG.HS256, Jwts.SIG.HS512}) {
            String underK1 = legacyToken(k1, "s1c-" + user, algorithm);
            String underK2 = legacyToken(k2, "s1c-" + user, algorithm);
            // Control negativo: ambos son validos bajo las reglas anteriores (firma y expiracion).
            assertTrue(legacyRulesAccept(underK1, k1), "fixture must be valid in the former regime");
            assertTrue(legacyRulesAccept(underK2, k2), "fixture must be valid in the former regime");
            // 1C rechaza ambos: clave retirada y, aunque la clave se reutilizara, formato sin sesion.
            me(underK1).andExpect(status().isUnauthorized()).andExpect(invalidToken());
            me(underK2).andExpect(status().isUnauthorized()).andExpect(invalidToken());
        }
    }

    // ---------- D8: rollback ----------

    @Test
    void aSharedKeyWouldLeaveRevokedCredentialsCryptographicallyValidSoRollbackNeedsANewKey() throws Exception {
        UUID user = newUser(true);
        String token = loginToken(user);
        me(token).andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isNoContent());
        me(token).andExpect(status().isUnauthorized()); // la base de datos es la autoridad

        // Fuera del regimen de sesiones (verificador anterior) solo importan firma y expiracion.
        // No se afirma que el backend anterior admita este token: solo que la firma YA NO lo protege si se comparte la clave.
        assertTrue(legacyRulesAccept(token, k2), "with a shared key the revoked credential still verifies cryptographically");
        assertFalse(legacyRulesAccept(token, k3), "a fresh rollback key rejects every credential issued under 1C");
        assertFalse(legacyRulesAccept(legacyToken(k1, "s1c-" + user, Jwts.SIG.HS256), k3), "former credentials do not survive a rotation either");
    }

    @Test
    void returningToTheSessionRegimeWithANewKeyRejectsEverythingIssuedBefore() throws Exception {
        UUID user = newUser(true);
        String underK2 = loginToken(user);
        String underK3 = legacyToken(k3, "s1c-" + user, Jwts.SIG.HS256);
        JwtTokenService returned = codec(k4);
        for (String earlier : new String[]{underK2, underK3}) {
            InvalidSessionTokenException error = assertThrows(InvalidSessionTokenException.class, () -> returned.parse(earlier));
            assertTrue(error.getReason() == InvalidSessionTokenException.Reason.SIGNATURE
                    || error.getReason() == InvalidSessionTokenException.Reason.TYPE, "earlier credential rejected: " + error.getReason());
        }
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        String fresh = returned.issue(UUID.randomUUID(), UUID.randomUUID(), now, now.plus(policy.absoluteTtl()));
        assertEquals(1, returned.parse(fresh).sessionId().toString().length() > 0 ? 1 : 0);
        assertThrows(InvalidSessionTokenException.class, () -> codec(k2).parse(fresh));
    }

    // ---------- D8: restauracion de PostgreSQL ----------

    @Test
    void anOlderDatabaseRestoredWithTheSameKeyResurrectsRevokedSessionsAndGlobalRevocationReconcilesIt() throws Exception {
        UUID user = newUser(true);
        String token = loginToken(user);
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        long versionBefore = userVersion(user);

        mockMvc.perform(post("/api/v1/auth/logout").header(HttpHeaders.AUTHORIZATION, "Bearer " + token)).andExpect(status().isNoContent());
        me(token).andExpect(status().isUnauthorized());

        // "Restauracion": la copia anterior al logout no conoce la revocacion (y no se asume que auth_security_events sobreviva).
        jdbc.update("update auth_sessions set revoked_at=null where id=?", sid);
        me(token).andExpect(status().isOk()); // riesgo demostrado: sesion revivida si solo se restaura la base

        // Reconciliacion operativa: revocacion global por incremento de version (sin tocar las filas de sesion).
        jdbc.update("update users set security_version = security_version + 1");
        assertTrue(userVersion(user) > versionBefore);
        me(token).andExpect(status().isUnauthorized());
        assertEquals(1, jdbc.queryForObject("select count(*) from auth_sessions where id=? and revoked_at is null", Integer.class, sid),
                "the restored row stays; it is simply never admitted again");
        // Un login nuevo funciona con la version vigente.
        String fresh = loginToken(user);
        me(fresh).andExpect(status().isOk());
        assertNotEquals(token, fresh);
    }

    @Test
    void anOlderDatabaseRestoredWithRotatedKeyNeverAdmitsAnyEarlierCredential() throws Exception {
        UUID user = newUser(true);
        String token = loginToken(user);
        me(token).andExpect(status().isOk());
        // Tras rotar a K4 la firma de todo credencial emitido con K2 deja de ser valida, con independencia del estado de la base.
        assertThrows(InvalidSessionTokenException.class, () -> codec(k4).parse(token));
    }

    // ---------- utilidades ----------

    private org.springframework.test.web.servlet.ResultActions me(String token) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + token));
    }

    private static org.springframework.test.web.servlet.ResultMatcher invalidToken() {
        return header().string(HttpHeaders.WWW_AUTHENTICATE, "Bearer error=\"invalid_token\"");
    }

    private String loginToken(UUID user) throws Exception {
        String body = mockMvc.perform(post("/api/v1/auth/login").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"usernameOrEmail\":\"s1c-" + user + "\",\"password\":\"synthetic-" + user + "\"}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        return new ObjectMapper().readTree(body).path("accessToken").asText();
    }

    /** Credencial del regimen anterior: sub = nombre de usuario, claim roles, sin sid ni typ propio. */
    private String legacyToken(String secret, String username, MacAlgorithm algorithm) {
        SecretKey key = Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8));
        Instant now = clock.instant();
        return Jwts.builder().subject(username).claim("roles", List.of("CAJERO"))
                .issuedAt(Date.from(now.minusSeconds(60))).expiration(Date.from(now.plus(Duration.ofMinutes(30))))
                .signWith(key, algorithm).compact();
    }

    /** Semantica del regimen anterior: firma valida con la clave del entorno y credencial no expirada. */
    private boolean legacyRulesAccept(String token, String secret) {
        try {
            Jwts.parser().verifyWith(Keys.hmacShaKeyFor(secret.getBytes(StandardCharsets.UTF_8)))
                    .clock(() -> Date.from(clock.instant())).build().parseSignedClaims(token);
            return true;
        } catch (JwtException | IllegalArgumentException ex) {
            return false;
        }
    }

    private JwtTokenService codec(String secret) {
        JwtProperties properties = new JwtProperties();
        properties.setSecret(secret);
        properties.setExpirationMs(policy.absoluteTtl().toMillis());
        return new JwtTokenService(properties, clock);
    }

    private static String synthetic() {
        return "synthetic-cutover-" + UUID.randomUUID() + UUID.randomUUID();
    }
}
