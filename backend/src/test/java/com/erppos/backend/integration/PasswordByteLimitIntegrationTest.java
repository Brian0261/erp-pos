package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.COOKIE;
import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.web.servlet.MvcResult;

import com.erppos.backend.erp.security.adapter.rest.LoginRequest;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * SEC-SESSION-1D: BCrypt solo usa los primeros 72 BYTES de la contrasena; una entrada mayor se rechaza con la misma
 * respuesta generica (nunca se trunca). La medida son los bytes UTF-8 de la entrada efectiva (no los caracteres): se
 * prueban 71, 72 y 73 bytes con caracteres de 1, 2, 3 y 4 bytes; el rechazo no distingue cuentas existentes de inexistentes,
 * sigue consumiendo cupo del throttle y no deja la contrasena en los registros. Complementa
 * {@code SessionOutcomeIntegrationTest.aPasswordLongerThanTheBcryptLimitIsNeverTruncatedSilently}. Datos sinteticos.
 */
@ExtendWith(OutputCaptureExtension.class)
class PasswordByteLimitIntegrationTest extends AbstractSessionIntegrationTest {

    private static final BCryptPasswordEncoder LEGACY = new BCryptPasswordEncoder(10);

    @Autowired
    private ObjectMapper json;

    private static String repeat(String unit, int times) {
        return unit.repeat(times);
    }

    private static int bytes(String value) {
        return value.getBytes(StandardCharsets.UTF_8).length;
    }

    private UUID userWithPassword(String password) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)",
                id, "s1c-" + id, "s1c-" + id + "@synthetic.invalid", LEGACY.encode(password));
        jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='CAJERO'", id);
        return id;
    }

    private MvcResult login(String identifier, String password) throws Exception {
        String body = json.createObjectNode().put("usernameOrEmail", identifier).put("password", password).toString();
        return mockMvc.perform(post("/api/v1/auth/login").header("Origin", ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content(body)).andReturn();
    }

    private int sessions(UUID user) {
        return jdbc.queryForObject("select count(*) from auth_sessions where user_id = ?", Integer.class, user);
    }

    private void assertGenericRejection(MockHttpServletResponse response, String what) throws Exception {
        assertEquals(401, response.getStatus(), what);
        assertEquals("INVALID_CREDENTIALS", json.readTree(response.getContentAsString()).path("code").asText(), what);
        assertNull(response.getHeader("Set-Cookie"), what);
        assertEquals("not-applied", response.getHeader("X-Inktoy-Auth-Outcome"), what);
    }

    @Test
    void theLimitIsMeasuredInUtf8BytesAt71And72AcceptedAnd73Rejected() throws Exception {
        // {etiqueta, contrasena, aceptada}
        List<Object[]> cases = List.of(
                new Object[] {"71 ascii bytes", repeat("p", 71), true},
                new Object[] {"72 ascii bytes", repeat("p", 72), true},
                new Object[] {"73 ascii bytes", repeat("p", 73), false},
                new Object[] {"35 two-byte chars + 1 ascii = 71 bytes", repeat("\u00e9", 35) + "a", true},
                new Object[] {"36 two-byte chars = 72 bytes", repeat("\u00e9", 36), true},
                new Object[] {"36 two-byte chars + 1 ascii = 73 bytes", repeat("\u00e9", 36) + "a", false},
                new Object[] {"71 ascii + one two-byte char = 72 chars but 73 bytes", repeat("p", 71) + "\u00e9", false},
                new Object[] {"24 three-byte chars = 72 bytes", repeat("\u20ac", 24), true},
                new Object[] {"24 three-byte chars + 1 ascii = 73 bytes", repeat("\u20ac", 24) + "a", false},
                new Object[] {"18 four-byte chars = 72 bytes", repeat("\ud83d\ude00", 18), true},
                new Object[] {"18 four-byte chars + 1 ascii = 73 bytes", repeat("\ud83d\ude00", 18) + "a", false},
                new Object[] {"19 four-byte chars = 76 bytes", repeat("\ud83d\ude00", 19), false});
        for (Object[] c : cases) {
            String label = (String) c[0];
            String password = (String) c[1];
            boolean accepted = (Boolean) c[2];
            if (accepted) {
                assertTrue(bytes(password) <= 72, label);
                UUID user = userWithPassword(password);
                MvcResult result = login("s1c-" + user, password);
                assertEquals(200, result.getResponse().getStatus(), label);
                String setCookie = result.getResponse().getHeader("Set-Cookie");
                assertNotNull(setCookie, label);
                assertTrue(setCookie.startsWith(COOKIE + "="), label);
            } else {
                assertTrue(bytes(password) > 72, label);
                // La cuenta guarda el prefijo de 72 bytes en un limite de caracter: con truncamiento BCrypt la aceptaria.
                String stored = password;
                while (bytes(stored) > 72) {
                    stored = stored.substring(0, stored.offsetByCodePoints(stored.length(), -1));
                }
                UUID user = userWithPassword(stored);
                assertGenericRejection(login("s1c-" + user, password).getResponse(), label);
                assertEquals(0, sessions(user), label + ": no session was created");
            }
        }
        // El limite de entrada de la solicitud (1024) no cambia: 1024 llega a la verificacion y se rechaza; 1025 es 400.
        UUID user = userWithPassword(repeat("p", 72));
        assertGenericRejection(login("s1c-" + user, repeat("p", 1024)).getResponse(), "1024 ascii bytes");
        assertEquals(400, login("s1c-" + user, repeat("p", 1025)).getResponse().getStatus());
    }

    @Test
    void anOverLimitPasswordIsTheSameForKnownAndUnknownAccountsAndStillConsumesQuota() throws Exception {
        UUID known = userWithPassword(repeat("p", 72));
        String tooLong = repeat("p", 73);
        Long before = jdbc.queryForObject("select coalesce(sum(attempts), 0) from auth_login_throttle", Long.class);
        MockHttpServletResponse knownResponse = login("s1c-" + known, tooLong).getResponse();
        Long afterKnown = jdbc.queryForObject("select coalesce(sum(attempts), 0) from auth_login_throttle", Long.class);
        MockHttpServletResponse unknownResponse = login("s1c-" + UUID.randomUUID(), tooLong).getResponse();
        Long afterUnknown = jdbc.queryForObject("select coalesce(sum(attempts), 0) from auth_login_throttle", Long.class);

        assertGenericRejection(knownResponse, "known account");
        assertGenericRejection(unknownResponse, "unknown account");
        JsonNode a = json.readTree(knownResponse.getContentAsString());
        JsonNode b = json.readTree(unknownResponse.getContentAsString());
        assertEquals(a.path("code").asText(), b.path("code").asText());
        assertEquals(a.path("message").asText(), b.path("message").asText(), "no wording tells the cases apart");
        assertEquals(3L, afterKnown - before, "the over-limit attempt consumed its quota in the three scopes");
        assertEquals(3L, afterUnknown - afterKnown, "an unknown account consumes exactly the same quota");
    }

    @Test
    void anOverLimitPasswordNeverReachesTheLogsOrTheRequestToString(CapturedOutput output) throws Exception {
        String secret = "Zq9-" + UUID.randomUUID() + repeat("x", 80);
        UUID user = userWithPassword(repeat("p", 72));
        assertGenericRejection(login("s1c-" + user, secret).getResponse(), "over-limit");
        assertFalse(output.getAll().contains(secret), "the password never appears in the application logs");
        assertFalse(new LoginRequest("s1c-" + user, secret, null).toString().contains(secret), "LoginRequest redacts the password");
    }
}
