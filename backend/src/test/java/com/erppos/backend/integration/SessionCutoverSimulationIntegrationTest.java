package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpHeaders;
import org.springframework.test.web.servlet.ResultActions;

import jakarta.servlet.http.Cookie;

/**
 * SEC-SESSION-1D — simulacro aislado de corte, rollback, regreso y restauracion con material SINTETICO generado en
 * tiempo de ejecucion (no ejecuta ningun runbook real, no toca secretos ni infraestructura y no imprime valores).
 *
 * Sustituye al simulacro de 1C (claves JWT): con credenciales opacas ya no hay clave que rotar para invalidar sesiones; el
 * corte se garantiza porque (1) ningun bearer ni JWT se admite jamas, ni siquiera uno valido bajo las reglas anteriores
 * (control negativo con un verificador de firma/expiracion de fixture), (2) V31 revoca toda sesion anterior y el esquema
 * impide sesiones vigentes sin verificador, y (3) la restauracion de una base anterior se reconcilia con revocacion global.
 */
class SessionCutoverSimulationIntegrationTest extends AbstractSessionIntegrationTest {

    private final String legacyKey = "synthetic-cutover-" + UUID.randomUUID() + UUID.randomUUID();

    // ---------- corte: ninguna credencial del regimen anterior se admite ----------

    @Test
    void aStillValidLegacyBearerIsNeverAdmittedNotEvenWithTheSameKey() throws Exception {
        UUID user = newUser(true);
        for (String alg : new String[]{"HS256", "HS512"}) {
            String legacy = legacyJwt(legacyKey, "s1c-" + user, alg);
            // Control negativo: es VALIDO bajo las reglas anteriores (firma y expiracion).
            assertTrue(legacyRulesAccept(legacy, legacyKey, alg), "fixture must be valid in the former regime");
            // 1D: rechazado como bearer (sin tocar la base de datos) y tambien como valor de cookie.
            ResultActions asBearer = mockMvc.perform(get("/api/v1/auth/me").header(HttpHeaders.AUTHORIZATION, "Bearer " + legacy));
            asBearer.andExpect(status().isUnauthorized());
            assertNull(asBearer.andReturn().getResponse().getHeader(HttpHeaders.WWW_AUTHENTICATE), "no Bearer challenge is advertised any more");
            mockMvc.perform(get("/api/v1/auth/me").with(request -> {
                request.setCookies(new Cookie(SessionTestSupport.COOKIE, legacy));
                return request;
            })).andExpect(status().isUnauthorized());
        }
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user),
                "rejected legacy credentials never create or touch sessions");
    }

    @Test
    void aValidHandleIsNotHonouredWhenAnAuthorizationHeaderAccompaniesIt() throws Exception {
        UUID user = newUser(true);
        String handle = loginHandle(user);
        mockMvc.perform(get("/api/v1/auth/me").with(session(handle)).header(HttpHeaders.AUTHORIZATION, "Bearer synthetic"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/auth/me").with(session(handle))).andExpect(status().isOk());
    }

    // ---------- esquema: sin sesiones vigentes sin verificador ----------

    @Test
    void theSchemaRejectsALiveSessionWithoutAVerifierAndAcceptsRevokedLegacyRows() {
        UUID user = newUser(true);
        Instant now = clock.instant();
        assertThrows(DataIntegrityViolationException.class, () -> jdbc.update(
                "insert into auth_sessions(id,user_id,security_version,created_at,last_seen_at,expires_at) values(?,?,?,?,?,?)",
                UUID.randomUUID(), user, 0, odt(now), odt(now), odt(now.plusSeconds(3600))));
        // Una fila legada ya revocada (como las que deja V31) es admisible por el esquema y nunca se admite.
        jdbc.update("insert into auth_sessions(id,user_id,security_version,created_at,last_seen_at,expires_at,revoked_at) values(?,?,?,?,?,?,?)",
                UUID.randomUUID(), user, 0, odt(now), odt(now), odt(now.plusSeconds(3600)), odt(now));
    }

    // ---------- restauracion de PostgreSQL ----------

    @Test
    void anOlderDatabaseRestoredResurrectsRevokedSessionsAndGlobalRevocationReconcilesIt() throws Exception {
        UUID user = newUser(true);
        String handle = loginHandle(user);
        UUID sid = jdbc.queryForObject("select id from auth_sessions where user_id=?", UUID.class, user);
        long versionBefore = userVersion(user);

        mockMvc.perform(post("/api/v1/auth/logout").with(session(handle))).andExpect(status().isNoContent());
        me(handle).andExpect(status().isUnauthorized()); // la base de datos es la autoridad

        // "Restauracion": la copia anterior al logout no conoce la revocacion (y no se asume que auth_security_events sobreviva).
        jdbc.update("update auth_sessions set revoked_at=null where id=?", sid);
        me(handle).andExpect(status().isOk()); // riesgo demostrado: sesion revivida si solo se restaura la base

        // Reconciliacion operativa: revocacion global por incremento de version (sin tocar las filas de sesion).
        jdbc.update("update users set security_version = security_version + 1");
        assertTrue(userVersion(user) > versionBefore);
        me(handle).andExpect(status().isUnauthorized());
        assertEquals(1, jdbc.queryForObject("select count(*) from auth_sessions where id=? and revoked_at is null", Integer.class, sid),
                "the restored row stays; it is simply never admitted again");
        String fresh = loginHandle(user); // un login nuevo funciona con la version vigente
        me(fresh).andExpect(status().isOk());
        assertNotEquals(handle, fresh);
    }

    @Test
    void anOlderDatabaseRestoredNeverAdmitsACredentialWhoseVerifierIsNotInIt() throws Exception {
        UUID user = newUser(true);
        String handle = loginHandle(user);
        me(handle).andExpect(status().isOk());
        // Restauracion de una copia anterior a la creacion de la sesion: la fila no existe y la credencial es inutil.
        jdbc.update("delete from auth_sessions where user_id=?", user);
        me(handle).andExpect(status().isUnauthorized());
        // Y una fila con el mismo selector pero OTRO verificador tampoco la admite (el secreto no se deduce del selector).
        UUID selector = UUID.fromString(selectorOf(handle));
        Instant now = clock.instant();
        byte[] other = MessageDigest.getInstance("SHA-256").digest("another".getBytes(StandardCharsets.UTF_8));
        jdbc.update("insert into auth_sessions(id,user_id,security_version,created_at,last_seen_at,expires_at,credential_hash,binding_id) values(?,?,?,?,?,?,?,?)",
                selector, user, userVersion(user), odt(now), odt(now), odt(now.plusSeconds(1800)), other, UUID.randomUUID());
        me(handle).andExpect(status().isUnauthorized());
    }

    // ---------- utilidades ----------

    private ResultActions me(String handle) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").with(session(handle)));
    }

    /** Selector (UUID) codificado en la cookie: 16 bytes en base64url. */
    private static String selectorOf(String handle) {
        byte[] raw = Base64.getUrlDecoder().decode(handle.split("\\|")[0].split("\\.")[1]);
        java.nio.ByteBuffer buffer = java.nio.ByteBuffer.wrap(raw);
        return new UUID(buffer.getLong(), buffer.getLong()).toString();
    }

    /** Credencial del regimen anterior: sub = nombre de usuario, claim roles, sin sid; firmada HMAC con la clave dada. */
    private String legacyJwt(String secret, String username, String algorithm) throws Exception {
        Instant now = clock.instant();
        Base64.Encoder b64 = Base64.getUrlEncoder().withoutPadding();
        String header = b64.encodeToString(("{\"alg\":\"" + algorithm + "\"}").getBytes(StandardCharsets.UTF_8));
        String payload = b64.encodeToString(("{\"sub\":\"" + username + "\",\"roles\":[\"CAJERO\"],\"iat\":" + now.minusSeconds(60).getEpochSecond()
                + ",\"exp\":" + now.plus(Duration.ofMinutes(30)).getEpochSecond() + "}").getBytes(StandardCharsets.UTF_8));
        return header + "." + payload + "." + b64.encodeToString(hmac(secret, algorithm, header + "." + payload));
    }

    /** Semantica del regimen anterior: firma valida con la clave del entorno y credencial no expirada. */
    private boolean legacyRulesAccept(String token, String secret, String algorithm) throws Exception {
        String[] parts = token.split("\\.");
        byte[] expected = hmac(secret, algorithm, parts[0] + "." + parts[1]);
        byte[] presented = Base64.getUrlDecoder().decode(parts[2]);
        return MessageDigest.isEqual(expected, presented);
    }

    private static byte[] hmac(String secret, String algorithm, String data) throws Exception {
        String jca = "HS512".equals(algorithm) ? "HmacSHA512" : "HmacSHA256";
        Mac mac = Mac.getInstance(jca);
        mac.init(new SecretKeySpec(secret.getBytes(StandardCharsets.UTF_8), jca));
        return mac.doFinal(data.getBytes(StandardCharsets.UTF_8));
    }
}
