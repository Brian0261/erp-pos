package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MvcResult;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * B5a: matriz rol x endpoint de la autorizacion por metodo ({@code @PreAuthorize} con {@code hasRole/hasAnyRole}), un
 * representante GET sin parametros obligatorios por cada una de las seis expresiones distintas que usa el backend.
 * Spring Security 7 cambia el soporte de expresiones y plantillas de metodo; si cambia quien puede llamar a que, la matriz
 * congelada falla. Estados observados con usuarios seed locales sinteticos (ADMIN, SUPERVISOR, ALMACENERO, CAJERO) y sin sesion.
 *
 * <p>Complementa (no sustituye) {@code AuthRbacCorsIntegrationTest#shouldEnforceRbacWithReal403Cases}.
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class RoleAuthorizationMatrixIntegrationTest extends AbstractHttpIntegrationTest {

    /** Expresion de cada ruta (documental): se congela la matriz resultante. */
    private static final Map<String, String> ROUTES = new LinkedHashMap<>();
    static {
        ROUTES.put("/api/v1/integrations/outbox-events", "hasRole('ADMIN')");
        ROUTES.put("/api/v1/products/import/template", "hasRole('ADMIN')");
        ROUTES.put("/api/v1/quotes", "hasAnyRole('ADMIN','SUPERVISOR','CAJERO')");
        ROUTES.put("/api/v1/billing/series", "hasAnyRole('ADMIN','SUPERVISOR','CAJERO')");
        ROUTES.put("/api/v1/categories", "hasAnyRole('ADMIN','SUPERVISOR','ALMACENERO','CAJERO')");
        ROUTES.put("/api/v1/units", "hasAnyRole('ADMIN','SUPERVISOR','ALMACENERO','CAJERO')");
        ROUTES.put("/api/v1/ecommerce-admin/brands", "hasAnyRole('ADMIN','SUPERVISOR')");
        ROUTES.put("/api/v1/ecommerce-admin/online-categories", "hasAnyRole('ADMIN','SUPERVISOR')");
        ROUTES.put("/api/v1/suppliers", "hasAnyRole('ADMIN','SUPERVISOR','ALMACENERO')");
        ROUTES.put("/api/v1/purchase-orders", "hasAnyRole('ADMIN','SUPERVISOR','ALMACENERO')");
        ROUTES.put("/api/v1/cash-registers/current", "hasAnyRole('CAJERO','ADMIN','SUPERVISOR')");
        ROUTES.put("/api/v1/sales", "hasAnyRole('CAJERO','ADMIN','SUPERVISOR')");
    }

    private static final Map<String, String> EXPECTED = new LinkedHashMap<>();
    static {
        EXPECTED.put("ADMIN /api/v1/integrations/outbox-events", "200");
        EXPECTED.put("SUPERVISOR /api/v1/integrations/outbox-events", "403");
        EXPECTED.put("ALMACENERO /api/v1/integrations/outbox-events", "403");
        EXPECTED.put("CAJERO /api/v1/integrations/outbox-events", "403");
        EXPECTED.put("ANONYMOUS /api/v1/integrations/outbox-events", "401");
        EXPECTED.put("ADMIN /api/v1/products/import/template", "200");
        EXPECTED.put("SUPERVISOR /api/v1/products/import/template", "403");
        EXPECTED.put("ALMACENERO /api/v1/products/import/template", "403");
        EXPECTED.put("CAJERO /api/v1/products/import/template", "403");
        EXPECTED.put("ANONYMOUS /api/v1/products/import/template", "401");
        EXPECTED.put("ADMIN /api/v1/quotes", "200");
        EXPECTED.put("SUPERVISOR /api/v1/quotes", "200");
        EXPECTED.put("ALMACENERO /api/v1/quotes", "403");
        EXPECTED.put("CAJERO /api/v1/quotes", "200");
        EXPECTED.put("ANONYMOUS /api/v1/quotes", "401");
        EXPECTED.put("ADMIN /api/v1/billing/series", "200");
        EXPECTED.put("SUPERVISOR /api/v1/billing/series", "200");
        EXPECTED.put("ALMACENERO /api/v1/billing/series", "403");
        EXPECTED.put("CAJERO /api/v1/billing/series", "200");
        EXPECTED.put("ANONYMOUS /api/v1/billing/series", "401");
        EXPECTED.put("ADMIN /api/v1/categories", "200");
        EXPECTED.put("SUPERVISOR /api/v1/categories", "200");
        EXPECTED.put("ALMACENERO /api/v1/categories", "200");
        EXPECTED.put("CAJERO /api/v1/categories", "200");
        EXPECTED.put("ANONYMOUS /api/v1/categories", "401");
        EXPECTED.put("ADMIN /api/v1/units", "200");
        EXPECTED.put("SUPERVISOR /api/v1/units", "200");
        EXPECTED.put("ALMACENERO /api/v1/units", "200");
        EXPECTED.put("CAJERO /api/v1/units", "200");
        EXPECTED.put("ANONYMOUS /api/v1/units", "401");
        EXPECTED.put("ADMIN /api/v1/ecommerce-admin/brands", "200");
        EXPECTED.put("SUPERVISOR /api/v1/ecommerce-admin/brands", "200");
        EXPECTED.put("ALMACENERO /api/v1/ecommerce-admin/brands", "403");
        EXPECTED.put("CAJERO /api/v1/ecommerce-admin/brands", "403");
        EXPECTED.put("ANONYMOUS /api/v1/ecommerce-admin/brands", "401");
        EXPECTED.put("ADMIN /api/v1/ecommerce-admin/online-categories", "200");
        EXPECTED.put("SUPERVISOR /api/v1/ecommerce-admin/online-categories", "200");
        EXPECTED.put("ALMACENERO /api/v1/ecommerce-admin/online-categories", "403");
        EXPECTED.put("CAJERO /api/v1/ecommerce-admin/online-categories", "403");
        EXPECTED.put("ANONYMOUS /api/v1/ecommerce-admin/online-categories", "401");
        EXPECTED.put("ADMIN /api/v1/suppliers", "200");
        EXPECTED.put("SUPERVISOR /api/v1/suppliers", "200");
        EXPECTED.put("ALMACENERO /api/v1/suppliers", "200");
        EXPECTED.put("CAJERO /api/v1/suppliers", "403");
        EXPECTED.put("ANONYMOUS /api/v1/suppliers", "401");
        EXPECTED.put("ADMIN /api/v1/purchase-orders", "200");
        EXPECTED.put("SUPERVISOR /api/v1/purchase-orders", "200");
        EXPECTED.put("ALMACENERO /api/v1/purchase-orders", "200");
        EXPECTED.put("CAJERO /api/v1/purchase-orders", "403");
        EXPECTED.put("ANONYMOUS /api/v1/purchase-orders", "401");
        EXPECTED.put("ADMIN /api/v1/cash-registers/current", "404");
        EXPECTED.put("SUPERVISOR /api/v1/cash-registers/current", "404");
        EXPECTED.put("ALMACENERO /api/v1/cash-registers/current", "403");
        EXPECTED.put("CAJERO /api/v1/cash-registers/current", "404");
        EXPECTED.put("ANONYMOUS /api/v1/cash-registers/current", "401");
        EXPECTED.put("ADMIN /api/v1/sales", "200");
        EXPECTED.put("SUPERVISOR /api/v1/sales", "200");
        EXPECTED.put("ALMACENERO /api/v1/sales", "403");
        EXPECTED.put("CAJERO /api/v1/sales", "200");
        EXPECTED.put("ANONYMOUS /api/v1/sales", "401");
    }

    @Test
    void theRoleByRouteDecisionMatrixIsFrozen() throws Exception {
        Map<String, String> sessions = new LinkedHashMap<>();
        sessions.put("ADMIN", login(ADMIN_EMAIL, ADMIN_PASSWORD));
        sessions.put("SUPERVISOR", login(SUPERVISOR_EMAIL, SUPERVISOR_PASSWORD));
        sessions.put("ALMACENERO", login(ALMACENERO_EMAIL, ALMACENERO_PASSWORD));
        sessions.put("CAJERO", login(CAJERO_EMAIL, CAJERO_PASSWORD));

        Map<String, String> actual = new LinkedHashMap<>();
        for (String route : ROUTES.keySet()) {
            for (var role : sessions.entrySet()) {
                MvcResult result = mockMvc.perform(get(route).with(session(role.getValue()))).andReturn();
                actual.put(role.getKey() + " " + route, String.valueOf(result.getResponse().getStatus()));
                if (result.getResponse().getStatus() == 403) assertForbiddenBody(result);
            }
            MvcResult anonymous = mockMvc.perform(get(route)).andReturn();
            actual.put("ANONYMOUS " + route, String.valueOf(anonymous.getResponse().getStatus()));
        }

        if (!actual.equals(EXPECTED)) {
            StringBuilder diff = new StringBuilder("Role decision matrix differs from the frozen contract:\n");
            for (var entry : actual.entrySet())
                if (!entry.getValue().equals(EXPECTED.get(entry.getKey())))
                    diff.append("  ").append(entry.getKey()).append(" -> observed ").append(entry.getValue()).append(" expected ").append(EXPECTED.get(entry.getKey())).append('\n');
            diff.append("--- full observed matrix ---\n");
            actual.forEach((k, v) -> diff.append("        EXPECTED.put(\"").append(k).append("\", \"").append(v).append("\");\n"));
            throw new AssertionError(diff.toString());
        }

        // Invariantes independientes de la tabla: sin sesion siempre 401; un rol solo recibe 403 o un estado de negocio, nunca 5xx.
        for (var entry : actual.entrySet()) {
            int status = Integer.parseInt(entry.getValue());
            if (entry.getKey().startsWith("ANONYMOUS ")) assertEquals(401, status, entry.getKey());
            else assertTrue(status < 500, entry.getKey() + " must not be a server error");
        }
        assertFalse(EXPECTED.isEmpty());
        assertEquals(ROUTES.size() * 5, EXPECTED.size());
        assertEquals(List.of("ADMIN", "SUPERVISOR", "ALMACENERO", "CAJERO"), List.copyOf(sessions.keySet()));
    }

    private void assertForbiddenBody(MvcResult result) throws Exception {
        JsonNode body = readJson(result);
        assertEquals(403, body.path("status").asInt());
        assertTrue(body.has("traceId") && body.has("timestamp") && body.has("path") && body.has("message"));
        String raw = result.getResponse().getContentAsString();
        for (String leak : List.of("hasRole", "hasAnyRole", "AuthorizationDenied", "springframework"))
            assertFalse(raw.contains(leak), "403 must not reveal the authorization expression: " + leak);
    }
}
