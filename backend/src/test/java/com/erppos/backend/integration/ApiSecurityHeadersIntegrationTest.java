package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.cookieOnly;
import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.RequestPostProcessor;

import com.erppos.backend.integration.SessionTestSupport.Handle;

import jakarta.servlet.http.Cookie;

/**
 * SEC-HEADERS-1: cabeceras de seguridad que emite el propio Spring (sin Nginx) en respuestas de la API reales, con la cadena
 * de filtros completa: exito autenticado, publica y cada rechazo (401, 403 por rol, 403 por origen, 405, 400, 409, 428).
 * Datos sinteticos; ninguna cabecera de aqui es una credencial.
 *
 * <p><b>Que prueba y que no.</b> Prueba lo que el backend aporta DIRECTAMENTE: {@code X-Content-Type-Options: nosniff} y
 * {@code X-Frame-Options: DENY} (los mismos valores que Nginx reafirma sin duplicarlos: el Nginx de la SPA oculta la copia del
 * backend y emite la suya), la cabecera heredada {@code X-XSS-Protection: 0} (valor que DESACTIVA el filtro heredado de los
 * navegadores; no es una proteccion) y que {@code Cache-Control} nunca falta ni se debilita (cada respuesta lleva
 * {@code no-store}: la propia de la aplicacion o la predeterminada de Spring Security). NO prueba que lo que ve el navegador
 * a traves de Nginx sea correcto (una sola copia de cada cabecera, CSP de la API, errores 502/504 generados por Nginx): eso lo
 * prueba el runner con Nginx real {@code frontend/e2e/qa/verify-nginx-headers.mjs}. Es la evidencia "Spring directo"; la
 * evidencia "via Nginx" es el runner.
 *
 * <p><b>Autoridad unica.</b> Spring no emite {@code Content-Security-Policy}, {@code Referrer-Policy} ni
 * {@code Permissions-Policy}: las emite Nginx. Si alguna vez Spring las emitiera, Nginx (que no las oculta) las duplicaria y
 * el navegador aplicaria ambas; este test lo detecta antes. {@code Strict-Transport-Security} no se emite sobre HTTP simple:
 * HSTS es responsabilidad del perimetro que termina TLS (PREPROD-GATE-1) y no se activa en esta fase.
 *
 * <p>Reutiliza el contexto de {@link AbstractHttpIntegrationTest} (sin anotaciones propias): no agrega contexto ni pool.
 */
class ApiSecurityHeadersIntegrationTest extends AbstractHttpIntegrationTest {

    private static final String OUTBOX = "/api/v1/integrations/outbox-events";
    private static final List<String> NEVER_FROM_SPRING = List.of("Content-Security-Policy", "Content-Security-Policy-Report-Only",
            "Referrer-Policy", "Permissions-Policy", "Strict-Transport-Security", "Server", "X-Powered-By");

    private static RequestPostProcessor cookieAndBinding(Handle handle, String binding) {
        return request -> {
            request.setCookies(new Cookie(SessionTestSupport.COOKIE, handle.cookie()));
            request.addHeader("X-Inktoy-Session", binding);
            return request;
        };
    }

    private MockHttpServletResponse call(MockHttpServletRequestBuilder request, int expectedStatus) throws Exception {
        MockHttpServletResponse response = mockMvc.perform(request).andReturn().getResponse();
        assertEquals(expectedStatus, response.getStatus(), request.toString());
        return response;
    }

    /** Linea base de Spring: una sola copia de cada cabecera, valor exacto, cache restrictiva y nada que Nginx deba poseer. */
    private static void assertBaseline(MockHttpServletResponse response, String label) {
        assertEquals(List.of("nosniff"), response.getHeaders("X-Content-Type-Options"), label + ": X-Content-Type-Options");
        assertEquals(List.of("DENY"), response.getHeaders("X-Frame-Options"), label + ": X-Frame-Options");
        assertEquals(List.of("0"), response.getHeaders("X-XSS-Protection"), label + ": X-XSS-Protection disables the legacy filter");
        List<String> cache = response.getHeaders("Cache-Control");
        assertEquals(1, cache.size(), label + ": exactly one Cache-Control");
        assertTrue(cache.get(0).toLowerCase(Locale.ROOT).contains("no-store"), label + ": Cache-Control keeps no-store, was " + cache.get(0));
        for (String name : NEVER_FROM_SPRING) {
            assertTrue(response.getHeaders(name).isEmpty(), label + ": Spring must not emit " + name);
        }
    }

    @Test
    void authenticatedSuccessResponsesCarryTheBaselineOnceAndKeepNoStore() throws Exception {
        String admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);

        MockHttpServletResponse me = call(get("/api/v1/auth/me").with(session(admin)), 200);
        assertBaseline(me, "GET /auth/me");
        assertEquals("no-store", me.getHeader("Cache-Control"), "the application's own no-store is not replaced");

        MockHttpServletResponse list = call(get(OUTBOX).with(session(admin)), 200);
        assertBaseline(list, "GET " + OUTBOX);
        assertNotNull(list.getContentType());
        assertTrue(MediaType.parseMediaType(list.getContentType()).isCompatibleWith(MediaType.APPLICATION_JSON));
    }

    @Test
    void thePublicHealthResponseCarriesTheBaselineWithTheDefaultNoStore() throws Exception {
        MockHttpServletResponse health = call(get("/api/v1/health"), 200);
        assertBaseline(health, "GET /health");
        // Sin Cache-Control propio, Spring Security anade el trio restrictivo completo.
        assertEquals("no-cache, no-store, max-age=0, must-revalidate", health.getHeader("Cache-Control"));
        assertEquals("no-cache", health.getHeader("Pragma"));
        assertEquals("0", health.getHeader("Expires"));
    }

    @Test
    void everyRejectionCarriesTheSameBaseline() throws Exception {
        String admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String cajero = login(CAJERO_EMAIL, CAJERO_PASSWORD);
        Handle adminHandle = Handle.parse(admin);

        assertBaseline(call(get("/api/v1/auth/me"), 401), "401 without session");
        assertBaseline(call(get(OUTBOX).with(session(cajero)), 403), "403 by role");
        assertBaseline(call(get("/api/v1/auth/me").with(session(admin)).header("Origin", "https://evil.example"), 403), "403 by foreign Origin");
        assertBaseline(call(get("/api/v1/auth/me").with(cookieOnly(admin)), 428), "428 cookie without binding");
        assertBaseline(call(get("/api/v1/auth/me").with(cookieAndBinding(adminHandle, UUID.randomUUID().toString())), 409), "409 binding mismatch");
        assertBaseline(call(get("/api/v1/auth/logout").with(session(admin)), 405), "405 wrong method");
        assertBaseline(call(post("/api/v1/auth/login").header("Origin", SessionTestSupport.ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content("{}"), 400), "400 malformed login");
        // Un fallo de login 401 con cuerpo valido: sigue la misma linea base (sin cookie de sesion).
        MockHttpServletResponse wrong = call(post("/api/v1/auth/login").header("Origin", SessionTestSupport.ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content("{\"usernameOrEmail\":\"nobody@erp.local\",\"password\":\"Nope-12345!\"}"), 401);
        assertBaseline(wrong, "401 failed login");
        assertNull(wrong.getHeader("Set-Cookie"), "a failed login sets no cookie");
    }

    @Test
    void hstsIsNeverEmittedOverPlainHttp() throws Exception {
        String admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        assertTrue(call(get("/api/v1/auth/me").with(session(admin)), 200).getHeaders("Strict-Transport-Security").isEmpty());
        assertTrue(call(get("/api/v1/health"), 200).getHeaders("Strict-Transport-Security").isEmpty());
        assertTrue(call(get("/api/v1/auth/me"), 401).getHeaders("Strict-Transport-Security").isEmpty());
    }
}
