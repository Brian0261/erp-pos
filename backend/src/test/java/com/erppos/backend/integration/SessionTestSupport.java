package com.erppos.backend.integration;

import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.Cookie;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Soporte de pruebas para la sesion por cookie opaca (SEC-SESSION-1D). Un "handle" de sesion es la cadena
 * {@code cookie|binding|csrf} obtenida de un login real; {@link #session(String)} lo traduce a las peticiones que
 * hace el navegador: cookie de sesion, vinculacion, token CSRF y Origin exacto. Valores sinteticos de prueba.
 */
public final class SessionTestSupport {

    public static final String ORIGIN = "http://erp-test.localhost:4200";
    public static final String COOKIE = "__Host-inktoy-test-session";
    private static final ObjectMapper JSON = new ObjectMapper();

    private SessionTestSupport() {
    }

    public record Handle(String cookie, String binding, String csrf) {
        public static Handle parse(String handle) {
            String[] parts = handle.split("\\|", -1);
            if (parts.length != 3) {
                throw new IllegalArgumentException("not a session handle");
            }
            return new Handle(parts[0], parts[1], parts[2]);
        }

        public String value() {
            return cookie + "|" + binding + "|" + csrf;
        }
    }

    /** Login real; devuelve el handle de la sesion creada. */
    public static String login(MockMvc mockMvc, String usernameOrEmail, String password) throws Exception {
        String body = JSON.createObjectNode().put("usernameOrEmail", usernameOrEmail).put("password", password).toString();
        return handleOf(mockMvc.perform(post("/api/v1/auth/login").header("Origin", ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk()).andReturn());
    }

    /** Handle a partir de la respuesta 200 de un login (Set-Cookie + cuerpo). */
    public static String handleOf(MvcResult result) throws Exception {
        return handleOf(result, JSON.readTree(result.getResponse().getContentAsString()));
    }

    public static String handleOf(MvcResult result, JsonNode state) {
        String setCookie = result.getResponse().getHeader("Set-Cookie");
        String prefix = COOKIE + "=";
        if (setCookie == null || !setCookie.startsWith(prefix)) {
            throw new AssertionError("login did not set the session cookie");
        }
        String cookie = setCookie.substring(prefix.length(), setCookie.indexOf(';'));
        return new Handle(cookie, state.path("bindingId").asText(), state.path("csrfToken").asText()).value();
    }

    /** Peticion tal como la hace el navegador: cookie, vinculacion, CSRF y Origin. */
    public static RequestPostProcessor session(String handle) {
        Handle h = Handle.parse(handle);
        return request -> {
            request.setCookies(new Cookie(COOKIE, h.cookie()));
            request.addHeader("X-Inktoy-Session", h.binding());
            request.addHeader("X-XSRF-TOKEN", h.csrf());
            request.addHeader("Origin", ORIGIN);
            return request;
        };
    }

    /** Crea una sesion directamente en el almacen con credencial sintetica propia (sin predecesora ni binding esperado). */
    public static com.erppos.backend.erp.security.application.port.AuthSessionStore.SessionCreation create(
            com.erppos.backend.erp.security.application.port.AuthSessionStore store, java.util.UUID userId, long version) {
        com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec.Issued issued =
                new com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec().issue();
        return store.create(new com.erppos.backend.erp.security.application.port.AuthSessionStore.CreateSessionCommand(
                userId, version, issued.sessionId(), issued.bindingId(), issued.credentialHash(), null, null));
    }

    /** Cabeceras de un navegador para un cliente java.net.http (cookie, vinculacion, CSRF y Origin). */
    public static java.net.http.HttpRequest.Builder apply(java.net.http.HttpRequest.Builder builder, String handle) {
        Handle h = Handle.parse(handle);
        return builder.header("Cookie", COOKIE + "=" + h.cookie()).header("X-Inktoy-Session", h.binding())
                .header("X-XSRF-TOKEN", h.csrf()).header("Origin", ORIGIN);
    }

    /** Solo la cookie (sin vinculacion ni CSRF): para probar rechazos. */
    public static RequestPostProcessor cookieOnly(String handle) {
        Handle h = Handle.parse(handle);
        return request -> {
            request.setCookies(new Cookie(COOKIE, h.cookie()));
            return request;
        };
    }

    /** UUID de sesion (selector) codificado en la cookie del handle. */
    public static java.util.UUID sessionIdOf(String handle) {
        byte[] raw = java.util.Base64.getUrlDecoder().decode(Handle.parse(handle).cookie().split("\\.")[1]);
        java.nio.ByteBuffer buffer = java.nio.ByteBuffer.wrap(raw);
        return new java.util.UUID(buffer.getLong(), buffer.getLong());
    }

    public static RequestPostProcessor origin() {
        return request -> {
            request.addHeader("Origin", ORIGIN);
            return request;
        };
    }
}
