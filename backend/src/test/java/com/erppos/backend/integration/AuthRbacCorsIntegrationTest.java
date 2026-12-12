package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpHeaders;
import org.springframework.test.web.servlet.MvcResult;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

class AuthRbacCorsIntegrationTest extends AbstractHttpIntegrationTest {

    @Test
    void shouldReturnHealthAndHealthDbUp() throws Exception {
        mockMvc.perform(get("/api/v1/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));

        mockMvc.perform(get("/api/v1/health/db"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("UP"));
    }

    @Test
    void shouldLoginAndResolveCurrentUserWithToken() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD);

        MvcResult meResult = mockMvc.perform(get("/api/v1/auth/me")
                        .with(session(token)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value(ADMIN_EMAIL))
                .andExpect(jsonPath("$.roles").isArray())
                .andReturn();

        assertNotNull(readJson(meResult).path("roles"));
        assertTrue(readJson(meResult).path("roles").toString().contains("ADMIN"));
    }

    @Test
    void shouldReturn401ForCurrentUserWithoutToken() throws Exception {
        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void shouldEnforceRbacWithReal403Cases() throws Exception {
        String adminToken = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String cajeroToken = login(CAJERO_EMAIL, CAJERO_PASSWORD);
        String almaceneroToken = login(ALMACENERO_EMAIL, ALMACENERO_PASSWORD);
        String supervisorToken = login(SUPERVISOR_EMAIL, SUPERVISOR_PASSWORD);

        mockMvc.perform(get("/api/v1/integrations/outbox-events")
                        .with(session(cajeroToken)))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/quotes")
                        .with(session(almaceneroToken)))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/integrations/outbox-events")
                        .with(session(supervisorToken)))
                .andExpect(status().isForbidden());

        mockMvc.perform(get("/api/v1/integrations/outbox-events")
                        .with(session(adminToken)))
                .andExpect(status().isOk());
    }

    @Test
    void shouldApplyCorsPolicyForAllowedAndBlockedOrigins() throws Exception {
        // SEC-SESSION-1D: CORS autoriza SOLO el origen exacto del ERP (sin credenciales); cualquier otro, incluidos
        // localhost y 127.0.0.1 del puerto de desarrollo anterior, queda bloqueado.
        MvcResult erpPreflight = preflight(SessionTestSupport.ORIGIN);
        assertEquals(200, erpPreflight.getResponse().getStatus());
        assertEquals(SessionTestSupport.ORIGIN, erpPreflight.getResponse().getHeader("Access-Control-Allow-Origin"));
        assertNull(erpPreflight.getResponse().getHeader("Access-Control-Allow-Credentials"));

        for (String blocked : new String[]{"http://localhost:4200", "http://127.0.0.1:4200", "http://evil.local:4200",
                "http://erp-test.localhost:4201", "https://erp-test.localhost:4200", "null"}) {
            MvcResult result = preflight(blocked);
            assertEquals(403, result.getResponse().getStatus(), blocked);
            assertNull(result.getResponse().getHeader("Access-Control-Allow-Origin"), blocked);
        }
    }

    @Test
    void shouldAllowPatchPreflightForCatalogStatusEndpoints() throws Exception {
        MvcResult categoryPreflight = mockMvc.perform(options("/api/v1/categories/1/status")
                        .header(HttpHeaders.ORIGIN, SessionTestSupport.ORIGIN)
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "PATCH")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "X-Inktoy-Session,X-XSRF-TOKEN,Content-Type"))
                .andReturn();

        MvcResult unitPreflight = mockMvc.perform(options("/api/v1/units/1/status")
                        .header(HttpHeaders.ORIGIN, SessionTestSupport.ORIGIN)
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "PATCH")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "X-Inktoy-Session,X-XSRF-TOKEN,Content-Type"))
                .andReturn();

        assertEquals(200, categoryPreflight.getResponse().getStatus());
        assertEquals(200, unitPreflight.getResponse().getStatus());
        assertTrue(categoryPreflight.getResponse().getHeader("Access-Control-Allow-Methods").contains("PATCH"));
        assertTrue(unitPreflight.getResponse().getHeader("Access-Control-Allow-Methods").contains("PATCH"));
    }

    @Test
    void shouldAllowPatchPreflightForWarehouseStatusEndpoint() throws Exception {
        MvcResult warehousePreflight = mockMvc.perform(options("/api/v1/warehouses/1/status")
                        .header(HttpHeaders.ORIGIN, SessionTestSupport.ORIGIN)
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "PATCH")
                        .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "X-Inktoy-Session,X-XSRF-TOKEN,Content-Type"))
                .andReturn();

        assertEquals(200, warehousePreflight.getResponse().getStatus());
        assertTrue(warehousePreflight.getResponse().getHeader("Access-Control-Allow-Methods").contains("PATCH"));
    }

    @Test
    void shouldAllowUnauthenticatedGetUnderStorefrontNamespace() throws Exception {
        mockMvc.perform(get("/api/v1/storefront/catalog/products"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.items").isArray())
                .andExpect(jsonPath("$.page").value(0))
                .andExpect(jsonPath("$.size").value(20));
    }

    @Test
    void shouldBlockUnauthenticatedWritesUnderStorefrontNamespace() throws Exception {
        mockMvc.perform(post("/api/v1/storefront/catalog/products").with(SessionTestSupport.origin()))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(put("/api/v1/storefront/catalog/products").with(SessionTestSupport.origin()))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(patch("/api/v1/storefront/catalog/products").with(SessionTestSupport.origin()))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(delete("/api/v1/storefront/catalog/products").with(SessionTestSupport.origin()))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void shouldKeepEcommerceAdminAndInternalRoutesProtectedWithoutToken() throws Exception {
        mockMvc.perform(get("/api/v1/ecommerce-admin/brands"))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(get("/api/v1/integrations/outbox-events"))
                .andExpect(status().isUnauthorized());
    }
}


