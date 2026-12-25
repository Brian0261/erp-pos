package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

import java.util.ArrayList;
import java.util.List;

import org.junit.jupiter.api.Test;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import tools.jackson.databind.JsonNode;

/**
 * PREPROD-GATE-1 P1 B5b-2b: un 422 de regla de negocio a traves de la aplicacion real (filtros, seguridad y Jackson propios).
 * Congela el cuerpo exacto y que la misma peticion sin sesion o sin rol nunca llega a la regla (401/403).
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class Http422ContractIntegrationTest extends AbstractHttpIntegrationTest {

    @Test
    void aBusinessRule422KeepsItsContractBehindAuthenticationAndRoles() throws Exception {
        MvcResult result = mockMvc.perform(invertedRange().with(session(login(ADMIN_EMAIL, ADMIN_PASSWORD)))).andReturn();
        assertEquals(422, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        assertEquals("application/json", result.getResponse().getContentType());
        assertEquals("nosniff", result.getResponse().getHeader("X-Content-Type-Options"));
        assertEquals("no-cache, no-store, max-age=0, must-revalidate", result.getResponse().getHeader("Cache-Control"));
        JsonNode body = readJson(result);
        List<String> keys = new ArrayList<>();
        body.propertyNames().forEach(keys::add);
        assertEquals(List.of("timestamp", "status", "error", "message", "path", "traceId"), keys);
        assertEquals(422, body.path("status").asInt());
        assertEquals("Unprocessable Entity", body.path("error").asString());
        assertEquals("to must be >= from", body.path("message").asString());
        assertEquals("/api/v1/reports/sales", body.path("path").asString());
        assertEquals(result.getResponse().getHeader("X-Trace-Id"), body.path("traceId").asString());

        MvcResult anonymous = mockMvc.perform(invertedRange()).andReturn();
        assertEquals(401, anonymous.getResponse().getStatus());
        assertFalse(anonymous.getResponse().getContentAsString().contains("to must be"));

        MvcResult cashier = mockMvc.perform(invertedRange().with(session(login(CAJERO_EMAIL, CAJERO_PASSWORD)))).andReturn();
        assertEquals(403, cashier.getResponse().getStatus(), cashier.getResponse().getContentAsString());
        assertEquals("Forbidden", readJson(cashier).path("error").asString());
        assertFalse(cashier.getResponse().getContentAsString().contains("to must be"));
    }

    private static MockHttpServletRequestBuilder invertedRange() {
        return get("/api/v1/reports/sales").param("from", "2033-01-02").param("to", "2033-01-01");
    }
}
