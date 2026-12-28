package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.mock.web.MockHttpServletRequest;

import com.erppos.backend.BackendApplication;
import com.erppos.backend.erp.security.adapter.security.AuthHttp;

/**
 * B5a: paridad entre las DOS decisiones de "ruta publica" que hoy conviven y que Spring Security 7 puede separar:
 * (1) {@link AuthHttp#isPublic} (AntPathMatcher propio sobre la URI cruda, usada por los filtros de admision de sesion) y
 * (2) la regla {@code authorizeHttpRequests(...)} de {@code SecurityConfig} (matchers de Spring Security).
 *
 * <p>Se ejercita un servidor HTTP REAL (Tomcat, puerto aleatorio, solo loopback) con URI crudas que un cliente
 * puede enviar (barras dobles, {@code ;}, {@code %2e}, mayusculas, barra final, metodo): el resultado anonimo observado
 * (estado HTTP) queda congelado en una tabla literal y se contrasta con la prediccion de {@code AuthHttp.isPublic}.
 * Si una migracion cambia como se normalizan o comparan las rutas (PathPattern, Tomcat 11, firewall), la tabla o la
 * invariante de abajo fallan: nunca debe servirse contenido protegido a un anonimo por ninguna variante de ruta.
 * Solo datos sinteticos; sin sesion.
 */
class PublicRouteParityIntegrationTest {

    private static ConfigurableApplicationContext app;
    private static final HttpClient HTTP = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER).build();

    record Probe(String method, String path, boolean protectedTarget) {
        String key() { return method + " " + path; }
    }

    /** protectedTarget=true: la variante apunta (tras normalizar) a un recurso que exige sesion. */
    private static final List<Probe> PROBES = List.of(
            new Probe("GET", "/api/v1/health", false),
            new Probe("HEAD", "/api/v1/health", false),
            new Probe("GET", "/api/v1/health/", false),
            new Probe("GET", "/api/v1/health/x", false),
            new Probe("GET", "/api/v1/health/a/b", false),
            new Probe("POST", "/api/v1/health", false),
            new Probe("GET", "/api/v1/HEALTH", false),
            new Probe("GET", "/api/v1//health", false),
            new Probe("GET", "//api/v1/health", false),
            new Probe("GET", "/api/v1/health;x=1", false),
            new Probe("GET", "/api/v1/./health", false),
            new Probe("GET", "/api/v1/health/.", false),
            new Probe("GET", "/api/v1/%68ealth", false),
            new Probe("GET", "/api/v1/health%2f", false),
            new Probe("GET", "/api/v1/health%2e", false),
            new Probe("GET", "/api/v1/health%00", false),
            new Probe("GET", "/actuator/health", false),
            new Probe("GET", "/actuator/health/liveness", false),
            new Probe("GET", "/actuator/info", true),
            new Probe("GET", "/api/v1/storefront/products", false),
            new Probe("GET", "/api/v1/storefront", false),
            new Probe("GET", "/api/v1/storefront/", false),
            new Probe("GET", "/api/v1/STOREFRONT/x", false),
            new Probe("POST", "/api/v1/storefront/products", false),
            new Probe("PUT", "/api/v1/storefront/products", false),
            new Probe("OPTIONS", "/api/v1/storefront/products", false),
            new Probe("POST", "/api/v1/auth/login", false),
            new Probe("GET", "/api/v1/auth/login", false),
            new Probe("POST", "/api/v1/auth/login/", false),
            new Probe("POST", "/api/v1/auth//login", false),
            new Probe("POST", "/api/v1/auth/login;x=1", false),
            new Probe("POST", "/api/v1/auth/LOGIN", false),
            new Probe("POST", "/api/v1/auth/credential/discard", false),
            new Probe("POST", "/api/v1/auth/credential/discard/", false),
            new Probe("GET", "/api/v1/products", true),
            new Probe("GET", "/api/v1/products/", true),
            new Probe("GET", "/api/v1//products", true),
            new Probe("GET", "/api/v1/products;x=1", true),
            new Probe("GET", "/api/v1/./products", true),
            new Probe("GET", "/api/v1/PRODUCTS", true),
            new Probe("GET", "/api/v1/%70roducts", true),
            new Probe("GET", "/api/v1/health/../products", true),
            new Probe("GET", "/api/v1/health/%2e%2e/products", true),
            new Probe("GET", "/api/v1/storefront/../products", true),
            new Probe("GET", "/api/v1/storefront/%2e%2e/products", true),
            new Probe("GET", "/api/v1/auth/me", true),
            new Probe("POST", "/api/v1/auth/logout", true),
            new Probe("POST", "/api/v1/sales", true),
            new Probe("GET", "/error", true),
            new Probe("GET", "/", true),
            new Probe("GET", "/no/such/route", true));

    /** Resultado anonimo observado en 3.5.x (estado HTTP) y decision del predicado de filtros; congelado. */
    private static final Map<String, String> EXPECTED = new LinkedHashMap<>();
    static {
        EXPECTED.put("GET /api/v1/health", "200 filter=public");
        EXPECTED.put("HEAD /api/v1/health", "403 filter=public");
        EXPECTED.put("GET /api/v1/health/", "500 filter=public");
        EXPECTED.put("GET /api/v1/health/x", "500 filter=public");
        EXPECTED.put("GET /api/v1/health/a/b", "500 filter=public");
        EXPECTED.put("POST /api/v1/health", "405 filter=public");
        EXPECTED.put("GET /api/v1/HEALTH", "401 filter=protected");
        EXPECTED.put("GET /api/v1//health", "400 filter=public");
        EXPECTED.put("GET //api/v1/health", "400 filter=public");
        EXPECTED.put("GET /api/v1/health;x=1", "400 filter=protected");
        EXPECTED.put("GET /api/v1/./health", "400 filter=protected");
        EXPECTED.put("GET /api/v1/health/.", "400 filter=public");
        EXPECTED.put("GET /api/v1/%68ealth", "200 filter=protected");
        EXPECTED.put("GET /api/v1/health%2f", "400 filter=protected");
        EXPECTED.put("GET /api/v1/health%2e", "400 filter=protected");
        EXPECTED.put("GET /api/v1/health%00", "400 filter=protected");
        EXPECTED.put("GET /actuator/health", "500 filter=public");
        EXPECTED.put("GET /actuator/health/liveness", "401 filter=protected");
        EXPECTED.put("GET /actuator/info", "401 filter=protected");
        EXPECTED.put("GET /api/v1/storefront/products", "404 filter=public");
        EXPECTED.put("GET /api/v1/storefront", "500 filter=public");
        EXPECTED.put("GET /api/v1/storefront/", "404 filter=public");
        EXPECTED.put("GET /api/v1/STOREFRONT/x", "401 filter=protected");
        EXPECTED.put("POST /api/v1/storefront/products", "401 filter=protected");
        EXPECTED.put("PUT /api/v1/storefront/products", "401 filter=protected");
        EXPECTED.put("OPTIONS /api/v1/storefront/products", "401 filter=protected");
        EXPECTED.put("POST /api/v1/auth/login", "400 filter=public");
        EXPECTED.put("GET /api/v1/auth/login", "405 filter=public");
        EXPECTED.put("POST /api/v1/auth/login/", "401 filter=protected");
        EXPECTED.put("POST /api/v1/auth//login", "400 filter=public");
        EXPECTED.put("POST /api/v1/auth/login;x=1", "400 filter=protected");
        EXPECTED.put("POST /api/v1/auth/LOGIN", "401 filter=protected");
        EXPECTED.put("POST /api/v1/auth/credential/discard", "204 filter=public");
        EXPECTED.put("POST /api/v1/auth/credential/discard/", "401 filter=protected");
        EXPECTED.put("GET /api/v1/products", "401 filter=protected");
        EXPECTED.put("GET /api/v1/products/", "401 filter=protected");
        EXPECTED.put("GET /api/v1//products", "400 filter=protected");
        EXPECTED.put("GET /api/v1/products;x=1", "400 filter=protected");
        EXPECTED.put("GET /api/v1/./products", "400 filter=protected");
        EXPECTED.put("GET /api/v1/PRODUCTS", "401 filter=protected");
        EXPECTED.put("GET /api/v1/%70roducts", "401 filter=protected");
        EXPECTED.put("GET /api/v1/health/../products", "400 filter=public");
        EXPECTED.put("GET /api/v1/health/%2e%2e/products", "400 filter=public");
        EXPECTED.put("GET /api/v1/storefront/../products", "400 filter=public");
        EXPECTED.put("GET /api/v1/storefront/%2e%2e/products", "400 filter=public");
        EXPECTED.put("GET /api/v1/auth/me", "401 filter=protected");
        EXPECTED.put("POST /api/v1/auth/logout", "401 filter=protected");
        EXPECTED.put("POST /api/v1/sales", "401 filter=protected");
        EXPECTED.put("GET /error", "401 filter=protected");
        EXPECTED.put("GET /", "401 filter=protected");
        EXPECTED.put("GET /no/such/route", "401 filter=protected");
    }

    @BeforeAll
    static void startServer() {
        app = new SpringApplicationBuilder(BackendApplication.class).run(
                "--server.port=0",
                "--server.address=127.0.0.1",
                "--spring.main.banner-mode=off",
                "--spring.datasource.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.datasource.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.flyway.user=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.flyway.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.placeholders.harden_default_seed_users=false",
                "--spring.flyway.placeholders.harden_default_seed_users_include_admin=false");
    }

    @AfterAll
    static void stopServer() {
        if (app != null) app.close();
    }

    private static int status(Probe probe) throws Exception {
        URI uri = URI.create("http://127.0.0.1:" + app.getEnvironment().getProperty("local.server.port") + probe.path());
        HttpRequest.BodyPublisher body = probe.method().equals("POST") || probe.method().equals("PUT")
                ? HttpRequest.BodyPublishers.ofString("{}") : HttpRequest.BodyPublishers.noBody();
        // Origin del navegador: sin el, las peticiones inseguras las corta la guardia de origen (403) antes de decidir la autorizacion.
        HttpRequest.Builder request = HttpRequest.newBuilder(uri).method(probe.method(), body).header("Origin", SessionTestSupport.ORIGIN);
        if (probe.method().equals("POST") || probe.method().equals("PUT")) request.header("Content-Type", "application/json");
        try {
            HttpResponse<String> response = HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
            return response.statusCode();
        } catch (java.io.IOException rejectedBeforeResponse) {
            return -1; // el servidor cerro la conexion: tambien es una denegacion observable
        }
    }

    private static boolean filterPredicate(Probe probe) {
        MockHttpServletRequest request = new MockHttpServletRequest(probe.method(), probe.path());
        request.setRequestURI(probe.path());
        return AuthHttp.isPublic(request);
    }

    private static Map<String, String> observe() throws Exception {
        Map<String, String> actual = new LinkedHashMap<>();
        for (Probe probe : PROBES) actual.put(probe.key(), status(probe) + (filterPredicate(probe) ? " filter=public" : " filter=protected"));
        return actual;
    }

    @Test
    void theAnonymousDecisionForEveryPathVariantIsFrozen() throws Exception {
        Map<String, String> actual = observe();
        if (!actual.equals(EXPECTED)) {
            StringBuilder diff = new StringBuilder("Observed anonymous decisions differ from the frozen table:\n");
            for (var entry : actual.entrySet())
                if (!entry.getValue().equals(EXPECTED.get(entry.getKey())))
                    diff.append("  ").append(entry.getKey()).append(" -> observed '").append(entry.getValue()).append("' expected '").append(EXPECTED.get(entry.getKey())).append("'\n");
            diff.append("--- full observed table ---\n");
            actual.forEach((k, v) -> diff.append("        EXPECTED.put(\"").append(k).append("\", \"").append(v).append("\");\n"));
            throw new AssertionError(diff.toString());
        }
    }

    /**
     * Invariante de seguridad independiente de la tabla: ninguna variante de ruta que apunte a un recurso protegido
     * entrega contenido a un anonimo (solo 401/403/400 o cierre de conexion), y toda ruta que el predicado de filtros
     * declare publica coincide con una que el servidor no rechaza con 401.
     */
    @Test
    void noPathVariantServesProtectedContentAnonymouslyAndThePredicateNeverOutrunsTheServer() throws Exception {
        List<String> violations = new ArrayList<>();
        for (Probe probe : PROBES) {
            int status = status(probe);
            boolean predicatePublic = filterPredicate(probe);
            if (probe.protectedTarget() && !(status == 401 || status == 403 || status == 400 || status == -1))
                violations.add(probe.key() + " served status " + status + " to an anonymous caller");
            // AuthHttp.isPublic solo decide si se omite el filtro de cookie de sesion; la autorizacion la decide Spring Security y,
            // para variantes con ".." o "%2e%2e", el firewall (400) antes de enrutar. Cualquier cambio queda en la tabla congelada.
            // /api/v1/auth/login y /discard son publicas pero responden 401 propio por credenciales ausentes: no es admision.
            if (predicatePublic && status == 401 && !probe.path().startsWith("/api/v1/auth/"))
                violations.add(probe.key() + " AuthHttp.isPublic=true but the server answered 401 (the two decisions diverge)");
        }
        assertTrue(violations.isEmpty(), String.join("\n", violations));
        assertFalse(PROBES.isEmpty());
        assertEquals(PROBES.size(), PROBES.stream().map(Probe::key).distinct().count(), "probe keys must be unique");
    }
}
