package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.ORIGIN;
import static com.erppos.backend.integration.SessionTestSupport.cookieOnly;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.UUID;
import java.util.regex.Pattern;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import com.erppos.backend.integration.SessionTestSupport.Handle;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.Cookie;

/**
 * SEC-SESSION-1D: la cabecera de respuesta {@code X-Inktoy-Csrf} de {@code GET /auth/me} es un atajo de latencia (la pestana
 * conoce su token tras verificar la sesion, sin una segunda solicitud al bootstrap); no es una credencial. Se entrega solo a
 * una solicitud ADMITIDA (cookie valida + vinculacion correcta), con el mismo token derivado que el bootstrap, sin
 * {@code Set-Cookie}, con {@code Cache-Control: no-store}, nunca en un rechazo, nunca como eco de lo enviado por el cliente y
 * sin exposicion a scripts de otro origen (CORS solo expone {@code ETag}). Que {@code /auth/me} no cuenta como actividad lo
 * acredita {@code AuthHttpContractIntegrationTest} (limite exacto de inactividad). Datos sinteticos.
 */
class CsrfResponseHeaderIntegrationTest extends AbstractSessionIntegrationTest {

    private static final String HEADER = "X-Inktoy-Csrf";
    private static final Pattern TOKEN = Pattern.compile("^[A-Za-z0-9_-]{16,128}$");

    @Autowired
    private ObjectMapper json;

    private static RequestPostProcessor cookieAndBinding(Handle handle, String binding) {
        return request -> {
            request.setCookies(new Cookie(SessionTestSupport.COOKIE, handle.cookie()));
            request.addHeader("X-Inktoy-Session", binding);
            return request;
        };
    }

    @Test
    void anAdmittedBoundVerificationDeliversTheSameDerivedTokenAsTheBootstrapAndNothingElse() throws Exception {
        String handle = loginHandle(newUser(true));
        Handle h = Handle.parse(handle);

        // El cliente intenta influir: un X-XSRF-TOKEN distinto no se refleja; el valor es el derivado de la sesion.
        MockHttpServletResponse me = mockMvc.perform(get("/api/v1/auth/me").with(session(handle)).header("X-XSRF-TOKEN", "a".repeat(43)))
                .andExpect(status().isOk()).andReturn().getResponse();
        String token = me.getHeader(HEADER);
        assertNotNull(token, "the verification of an admitted bound session delivers the token");
        assertTrue(TOKEN.matcher(token).matches());
        assertEquals(h.csrf(), token, "it is the token derived from the session (login and bootstrap), never an echo");
        assertEquals("no-store", me.getHeader("Cache-Control"));
        assertNull(me.getHeader("Set-Cookie"), "the verification never sets or renews a cookie");
        assertEquals(1, me.getHeaders(HEADER).size());

        String bootstrap = mockMvc.perform(get("/api/v1/auth/session").with(cookieOnly(handle))).andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        assertEquals(token, json.readTree(bootstrap).path("csrfToken").asText(), "the header is redundant with the bootstrap: same token");
    }

    @Test
    void noRejectionCarriesTheTokenAndTheTokenNeverAuthenticatesByItself() throws Exception {
        String handle = loginHandle(newUser(true));
        Handle h = Handle.parse(handle);

        // Sin cookie: el token (cabecera o parametro) y la vinculacion no autentican.
        assertAbsent(mockMvc.perform(get("/api/v1/auth/me").header("X-Inktoy-Session", h.binding()).header("X-XSRF-TOKEN", h.csrf())
                .header("Origin", ORIGIN)).andExpect(status().isUnauthorized()).andReturn().getResponse());
        assertAbsent(mockMvc.perform(get("/api/v1/auth/me").param("_csrf", h.csrf()).header("X-Inktoy-Session", h.binding()))
                .andExpect(status().isUnauthorized()).andReturn().getResponse());
        // Cookie sin vinculacion / con otra vinculacion.
        assertAbsent(mockMvc.perform(get("/api/v1/auth/me").with(cookieOnly(handle))).andExpect(status().is(428)).andReturn().getResponse());
        assertAbsent(mockMvc.perform(get("/api/v1/auth/me").with(cookieAndBinding(h, UUID.randomUUID().toString())))
                .andExpect(status().isConflict()).andReturn().getResponse());
        // Origen ajeno: lo rechaza CORS antes de cualquier otra cosa.
        assertAbsent(mockMvc.perform(get("/api/v1/auth/me").with(session(handle)).header("Origin", "https://evil.example"))
                .andExpect(status().isForbidden()).andReturn().getResponse());
        // Sesion terminada: ni siquiera con cookie, vinculacion y token correctos.
        mockMvc.perform(post("/api/v1/auth/logout").with(session(handle))).andExpect(status().isNoContent());
        assertAbsent(mockMvc.perform(get("/api/v1/auth/me").with(session(handle))).andExpect(status().isUnauthorized()).andReturn().getResponse());
    }

    @Test
    void theTokenIsNotExposedToScriptsOfAnotherOrigin() throws Exception {
        String handle = loginHandle(newUser(true));
        MockHttpServletResponse response = mockMvc.perform(get("/api/v1/auth/me").with(session(handle))).andExpect(status().isOk())
                .andReturn().getResponse();
        assertNotNull(response.getHeader(HEADER));
        String exposed = response.getHeader("Access-Control-Expose-Headers");
        assertFalse(exposed != null && exposed.toLowerCase(java.util.Locale.ROOT).contains("csrf"),
                "CORS must not expose the token header to any origin (exposed: " + exposed + ")");
    }

    private static void assertAbsent(MockHttpServletResponse response) {
        assertNull(response.getHeader(HEADER), "a rejected request never carries the CSRF token (status " + response.getStatus() + ")");
        assertNull(response.getHeader("Set-Cookie"), "a rejection never sets a cookie");
    }
}
