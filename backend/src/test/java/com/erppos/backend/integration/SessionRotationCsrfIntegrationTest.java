package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MvcResult;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * SEC-CREDENTIAL-1: la rotacion formal (cambio propio de contrasena y cierre efectivo de las demas sesiones propias) sustituye
 * tambien el token CSRF. La sucesora recibe cookie, vinculacion y CSRF propios; el CSRF de la predecesora no autoriza una
 * peticion hecha con la cookie y la vinculacion nuevas y esa peticion no produce efectos ni cookie. La operacion protegida es
 * la propia ruta de cambio de contrasena con un campo de cuenta ajena: tras la proteccion CSRF la rechaza una guarda posterior
 * (el DTO estricto: codigo INVALID_REQUEST y resultado not-applied), sin efectos. Cuentas y valores sinteticos. Ningun mensaje
 * incluye cookies, vinculaciones ni tokens: se comparan booleanos y estados HTTP. La instantanea de efectos cubre versiones,
 * huellas de credencial, sesiones, auditoria, acciones sensibles y reintentos de las dos cuentas; no es una comparacion
 * exhaustiva de todo el estado persistido.
 */
class SessionRotationCsrfIntegrationTest extends AbstractSessionIntegrationTest {
    private static final String PASSWORD_CHANGE = "/api/v1/auth/password/change";
    private static final String SESSIONS = "/api/v1/auth/sessions";
    private final ObjectMapper json = new ObjectMapper();

    @Test
    void ownPasswordChangeRotatesTheCsrfTokenAndThePredecessorsTokenAuthorizesNothing() throws Exception {
        UUID user = newUser(true);
        String predecessor = loginHandle(user);
        MvcResult result = mockMvc.perform(post(PASSWORD_CHANGE).with(session(predecessor))
                .contentType(MediaType.APPLICATION_JSON).content(json.createObjectNode()
                        .put("currentPassword", "synthetic-" + user).put("newPassword", "Nueva frase sintética " + user)
                        .toString())).andReturn();
        assertEquals(200, result.getResponse().getStatus());
        String successor = SessionTestSupport.handleOf(result);

        assertCsrfBoundary(user, predecessor, successor);
    }

    @Test
    void effectiveRemoteRevocationRotatesTheCsrfTokenAndThePredecessorsTokenAuthorizesNothing() throws Exception {
        UUID user = newUser(true);
        String predecessor = loginHandle(user);
        loginHandle(user);
        JsonNode page = json.readTree(mockMvc.perform(get(SESSIONS).with(session(predecessor))).andReturn()
                .getResponse().getContentAsString());
        List<String> refs = new ArrayList<>();
        page.path("otherSessions").forEach(entry -> refs.add(entry.path("sessionRef").asText()));
        assertEquals(1, refs.size(), "the other session of the same account is listed");

        var body = json.createObjectNode().put("currentPassword", "synthetic-" + user)
                .put("actionId", UUID.randomUUID().toString());
        body.set("expectedSessionRefs", json.valueToTree(refs));
        MvcResult result = mockMvc.perform(post(SESSIONS + "/revoke-others").with(session(predecessor))
                .contentType(MediaType.APPLICATION_JSON).content(body.toString())).andReturn();
        assertEquals(200, result.getResponse().getStatus());
        JsonNode state = json.readTree(result.getResponse().getContentAsString());
        assertEquals("APPLIED", state.path("result").asText());
        String successor = SessionTestSupport.handleOf(result, state.path("session"));

        assertCsrfBoundary(user, predecessor, successor);
    }

    private void assertCsrfBoundary(UUID user, String predecessor, String successor) throws Exception {
        var before = SessionTestSupport.Handle.parse(predecessor);
        var after = SessionTestSupport.Handle.parse(successor);

        // 1 and 2. The previous credential is dead and the new cookie is the successor's: linked, live and the same account.
        assertEquals(401, me(predecessor), "the predecessor's credential is invalidated");
        assertEquals(200, me(successor), "the successor's credential is accepted");
        UUID predecessorId = SessionTestSupport.sessionIdOf(predecessor);
        UUID successorId = SessionTestSupport.sessionIdOf(successor);
        assertFalse(predecessorId.equals(successorId), "the successor is another session");
        assertEquals(successorId, jdbc.queryForObject("select replaced_by from auth_sessions where id=?", UUID.class, predecessorId),
                "the new cookie is the one the predecessor was replaced by");
        assertEquals(user, jdbc.queryForObject("select user_id from auth_sessions where id=?", UUID.class, successorId));
        assertTrue(jdbc.queryForObject("select revoked_at is null from auth_sessions where id=?", Boolean.class, successorId),
                "the successor is live");

        // 3 and 4. Binding and CSRF token are both replaced (booleans only: no value is ever part of a message).
        assertFalse(before.cookie().equals(after.cookie()), "the cookie is replaced");
        assertFalse(before.binding().equals(after.binding()), "the binding is replaced");
        assertFalse(before.csrf().isBlank() || after.csrf().isBlank(), "both sessions carry a CSRF token");
        assertFalse(before.csrf().equals(after.csrf()), "the CSRF token is replaced");

        // 5 and 7. New cookie and new binding with the predecessor's CSRF token: rejected by the CSRF protection, no effect, no cookie.
        UUID foreign = newUser(true);
        String snapshot = effects(user, foreign);
        String mixed = new SessionTestSupport.Handle(after.cookie(), after.binding(), before.csrf()).value();
        MvcResult rejected = protectedRequest(user, foreign, mixed);
        assertEquals(403, rejected.getResponse().getStatus(), "the predecessor's CSRF token does not authorize the successor's requests");
        assertEquals("CSRF_REJECTED", json.readTree(rejected.getResponse().getContentAsString()).path("code").asText());
        assertEquals("not-applied", rejected.getResponse().getHeader("X-Inktoy-Auth-Outcome"), "the request never reached the controller");
        assertFalse(rejected.getResponse().containsHeader("Set-Cookie"), "a rejected request emits no cookie");
        assertTrue(snapshot.equals(effects(user, foreign)), "a rejected request leaves no effect");
        assertEquals(200, me(successor), "a CSRF rejection is not a logout");

        // 6. The same class of request with the successor's own cookie, binding and token passes the CSRF protection and meets the next guard.
        MvcResult guarded = protectedRequest(user, foreign, successor);
        assertEquals(400, guarded.getResponse().getStatus(), "with its own token the request reaches the account guard");
        assertEquals("INVALID_REQUEST", guarded.getResponse().getHeader("X-Inktoy-Auth-Code"), "the 400 is the strict-DTO guard, not an earlier filter");
        assertEquals("not-applied", guarded.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertFalse(guarded.getResponse().containsHeader("Set-Cookie"), "the guarded request emits no cookie");
        assertTrue(snapshot.equals(effects(user, foreign)), "the guarded request has no effect either");
    }

    private MvcResult protectedRequest(UUID user, UUID foreign, String handle) throws Exception {
        return mockMvc.perform(post(PASSWORD_CHANGE).with(session(handle)).contentType(MediaType.APPLICATION_JSON)
                .content(json.createObjectNode().put("currentPassword", "synthetic-" + user)
                        .put("newPassword", "Otra frase sintética " + user).put("userId", foreign.toString()).toString()))
                .andReturn();
    }

    private int me(String handle) throws Exception {
        return mockMvc.perform(get("/api/v1/auth/me").with(session(handle))).andReturn().getResponse().getStatus();
    }

    /** Version, credential fingerprint, sessions (all and live), security audit, sensitive actions and retries of both accounts. */
    private String effects(UUID user, UUID foreign) {
        return jdbc.queryForObject("""
                select (select string_agg(security_version::text || ':' || md5(password_hash), ',' order by id) from users where id in (?, ?))
                    || '|' || (select count(*) from auth_sessions where user_id in (?, ?))
                    || '|' || (select count(*) from auth_sessions where user_id in (?, ?) and revoked_at is null)
                    || '|' || (select count(*) from auth_security_events where user_id in (?, ?))
                    || '|' || (select count(*) from sensitive_action_events where actor_user_id in (?, ?))
                    || '|' || (select count(*) from auth_password_retry where user_id in (?, ?))
                """, String.class, user, foreign, user, foreign, user, foreign, user, foreign, user, foreign, user, foreign);
    }
}
