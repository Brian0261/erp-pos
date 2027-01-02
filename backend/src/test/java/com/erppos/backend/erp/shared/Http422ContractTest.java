package com.erppos.backend.erp.shared;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

import org.junit.jupiter.api.Test;
import org.springframework.boot.test.context.TestComponent;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

import com.erppos.backend.erp.billing.domain.exception.BillingBusinessRuleException;
import com.erppos.backend.erp.catalog.domain.exception.CatalogBusinessRuleException;
import com.erppos.backend.erp.ecommerce.domain.exception.EcommerceBusinessRuleException;
import com.erppos.backend.erp.integrations.domain.exception.IntegrationBusinessRuleException;
import com.erppos.backend.erp.inventory.domain.exception.InventoryBusinessRuleException;
import com.erppos.backend.erp.purchases.domain.exception.PurchaseBusinessRuleException;
import com.erppos.backend.erp.quotes.domain.exception.QuoteBusinessRuleException;
import com.erppos.backend.erp.reports.domain.exception.ReportBusinessRuleException;
import com.erppos.backend.erp.sales.adapter.rest.SaleOperationController;
import com.erppos.backend.erp.sales.application.usecase.SaleOperationPreparationResult;
import com.erppos.backend.erp.sales.application.usecase.SaleOperationUseCase;
import com.erppos.backend.erp.sales.domain.exception.SalesBusinessRuleException;
import com.erppos.backend.erp.security.adapter.rest.SensitiveFailureAdvice;
import com.erppos.backend.erp.security.application.sensitive.SensitiveFailure;
import com.erppos.backend.erp.shared.adapter.rest.ErrorResponseFactory;
import com.erppos.backend.erp.shared.adapter.rest.GlobalExceptionHandler;
import com.erppos.backend.erp.shared.adapter.rest.TraceIdFilter;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/**
 * PREPROD-GATE-1 P1 B5b-2b: contrato observable de todos los productores de HTTP 422 de INKTOY (codigo, campo {@code error},
 * claves y orden del JSON, mensajes, cabeceras). Los literales se observaron en la base 9139101 (Spring Framework 7.1.1) antes
 * de sustituir las APIs deprecadas y deben mantenerse: una variacion de las descripciones de Spring no puede cambiar el contrato.
 */
class Http422ContractTest {

    private static final List<String> API_ERROR_KEYS = List.of("timestamp", "status", "error", "message", "path", "traceId");
    private static final List<String> PUBLIC_ERROR_KEYS = List.of("timestamp", "status", "code", "message", "path", "traceId");

    private final ObjectMapper objectMapper = new ObjectMapper();

    @RestController @TestComponent
    static class Probe {
        static final java.util.Map<String, Supplier<RuntimeException>> RULES = new java.util.LinkedHashMap<>();
        static {
            RULES.put("catalog", () -> new CatalogBusinessRuleException("rule catalog"));
            RULES.put("inventory", () -> new InventoryBusinessRuleException("rule inventory"));
            RULES.put("purchase", () -> new PurchaseBusinessRuleException("rule purchase"));
            RULES.put("sales", () -> new SalesBusinessRuleException("rule sales"));
            RULES.put("quote", () -> new QuoteBusinessRuleException("rule quote"));
            RULES.put("billing", () -> new BillingBusinessRuleException("rule billing"));
            RULES.put("report", () -> new ReportBusinessRuleException("rule report"));
            RULES.put("integration", () -> new IntegrationBusinessRuleException("rule integration"));
            RULES.put("ecommerce", () -> new EcommerceBusinessRuleException("rule ecommerce"));
        }

        @GetMapping({"/api/v1/probe/rule/{family}", "/api/v1/storefront/probe/rule/{family}"})
        String rule(@PathVariable String family) { throw RULES.get(family).get(); }

        @GetMapping({"/api/v1/probe/status/{kind}", "/api/v1/storefront/probe/status/{kind}"})
        String status(@PathVariable String kind) {
            var status = org.springframework.http.HttpStatusCode.valueOf(422);
            throw kind.equals("reason") ? new ResponseStatusException(status, "explicit reason") : new ResponseStatusException(status);
        }

        @GetMapping("/api/v1/probe/sensitive")
        String sensitive() { throw SensitiveFailure.reject(422, "SENSITIVE_VERIFICATION_FAILED"); }
    }

    private MockMvc mvc(Object... controllers) {
        return MockMvcBuilders.standaloneSetup(controllers)
                .setControllerAdvice(new SensitiveFailureAdvice(), new GlobalExceptionHandler(new ErrorResponseFactory()))
                .addFilters(new TraceIdFilter()).build();
    }

    @Test
    void everyBusinessRuleFamilyAnswers422WithTheUnprocessableEntityLabel() throws Exception {
        MockMvc mvc = mvc(new Probe());
        for (String family : Probe.RULES.keySet()) {
            for (String path : List.of("/api/v1/probe/rule/" + family, "/api/v1/storefront/probe/rule/" + family)) {
                MvcResult result = mvc.perform(get(path)).andReturn();
                JsonNode body = assertEnvelope(result, path, API_ERROR_KEYS);
                assertEquals("Unprocessable Entity", body.path("error").asString(), path);
                assertEquals("rule " + family, body.path("message").asString(), path);
            }
        }
    }

    @Test
    void aBare422ResponseStatusKeepsTheSpringSevenLabelAndMessage() throws Exception {
        MockMvc mvc = mvc(new Probe());
        JsonNode reason = assertEnvelope(mvc.perform(get("/api/v1/probe/status/reason")).andReturn(), "/api/v1/probe/status/reason", API_ERROR_KEYS);
        assertEquals("Unprocessable Content", reason.path("error").asString());
        assertEquals("explicit reason", reason.path("message").asString());
        JsonNode bare = assertEnvelope(mvc.perform(get("/api/v1/probe/status/none")).andReturn(), "/api/v1/probe/status/none", API_ERROR_KEYS);
        assertEquals("Unprocessable Content", bare.path("error").asString());
        assertEquals("Unprocessable Content", bare.path("message").asString());
    }

    /**
     * Comportamiento real de la base (sin productor en produccion): desde Spring Framework 7, un 422 construido como
     * {@code ResponseStatusException} sobre Storefront se publica con el codigo generico. Se congela, no se corrige aqui.
     */
    @Test
    void aBare422ResponseStatusOnTheStorefrontKeepsTheInternalErrorCode() throws Exception {
        MockMvc mvc = mvc(new Probe());
        String withReason = "/api/v1/storefront/probe/status/reason";
        JsonNode reason = assertEnvelope(mvc.perform(get(withReason)).andReturn(), withReason, PUBLIC_ERROR_KEYS);
        assertEquals("PUBLIC_INTERNAL_ERROR", reason.path("code").asString());
        assertEquals("explicit reason", reason.path("message").asString());
        String withoutReason = "/api/v1/storefront/probe/status/none";
        JsonNode none = assertEnvelope(mvc.perform(get(withoutReason)).andReturn(), withoutReason, PUBLIC_ERROR_KEYS);
        assertEquals("PUBLIC_INTERNAL_ERROR", none.path("code").asString());
        assertEquals("Unexpected public error", none.path("message").asString());
    }

    @Test
    void aRejectedSalePreparationKeepsItsProofBodyAndNoStore() throws Exception {
        UUID operation = UUID.randomUUID(), actor = UUID.randomUUID();
        SaleOperationUseCase useCase = mock(SaleOperationUseCase.class);
        when(useCase.prepare(any())).thenReturn(new SaleOperationPreparationResult.Rejected(operation, actor, "POS", "COMMAND_INVALID"));
        MvcResult result = mvc(new SaleOperationController(useCase)).perform(post("/api/v1/sales/operations")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"protocolVersion\":1,\"origin\":\"POS\",\"operationId\":\"" + operation + "\"}")).andReturn();
        assertEquals(422, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        assertEquals("application/json", result.getResponse().getContentType());
        assertEquals("no-store", result.getResponse().getHeader("Cache-Control"));
        JsonNode body = objectMapper.readTree(result.getResponse().getContentAsString());
        assertEquals(List.of("protocolVersion", "operationId", "actorUserId", "origin", "code", "outcome", "reasonCode"), keys(body));
        assertEquals(1, body.path("protocolVersion").asInt());
        assertEquals(operation.toString(), body.path("operationId").asString());
        assertEquals(actor.toString(), body.path("actorUserId").asString());
        assertEquals("OPERATION_PREPARATION_REJECTED", body.path("code").asString());
        assertEquals("NOT_STORED", body.path("outcome").asString());
        assertEquals("COMMAND_INVALID", body.path("reasonCode").asString());
    }

    @Test
    void aSensitive422KeepsTheCodeBodyAndTheNotAppliedHeaders() throws Exception {
        MvcResult result = mvc(new Probe()).perform(get("/api/v1/probe/sensitive")).andReturn();
        assertEquals(422, result.getResponse().getStatus());
        assertEquals("SENSITIVE_VERIFICATION_FAILED", result.getResponse().getHeader("X-Inktoy-Auth-Code"));
        assertEquals("not-applied", result.getResponse().getHeader("X-Inktoy-Auth-Outcome"));
        assertEquals("no-store", result.getResponse().getHeader("Cache-Control"));
        JsonNode body = objectMapper.readTree(result.getResponse().getContentAsString());
        assertEquals(List.of("code", "traceId"), keys(body));
        assertEquals("SENSITIVE_VERIFICATION_FAILED", body.path("code").asString());
        assertEquals(result.getResponse().getHeader("X-Trace-Id"), body.path("traceId").asString());
    }

    @Test
    void theOtherStatusesKeepTheirErrorLabels() {
        var request = new org.springframework.mock.web.MockHttpServletRequest("GET", "/api/v1/probe");
        var factory = new ErrorResponseFactory();
        var expected = new java.util.LinkedHashMap<HttpStatus, String>();
        expected.put(HttpStatus.BAD_REQUEST, "Bad Request");
        expected.put(HttpStatus.UNAUTHORIZED, "Unauthorized");
        expected.put(HttpStatus.FORBIDDEN, "Forbidden");
        expected.put(HttpStatus.NOT_FOUND, "Not Found");
        expected.put(HttpStatus.METHOD_NOT_ALLOWED, "Method Not Allowed");
        expected.put(HttpStatus.CONFLICT, "Conflict");
        expected.put(HttpStatus.PRECONDITION_FAILED, "Precondition Failed");
        expected.put(HttpStatus.PRECONDITION_REQUIRED, "Precondition Required");
        expected.put(HttpStatus.INTERNAL_SERVER_ERROR, "Internal Server Error");
        expected.put(HttpStatus.SERVICE_UNAVAILABLE, "Service Unavailable");
        expected.forEach((status, label) -> assertEquals(label, factory.build(request, status, "m").error(), status.name()));
    }

    private JsonNode assertEnvelope(MvcResult result, String path, List<String> expectedKeys) throws Exception {
        String raw = result.getResponse().getContentAsString();
        assertEquals(422, result.getResponse().getStatus(), raw);
        assertEquals("application/json", result.getResponse().getContentType());
        JsonNode body = objectMapper.readTree(raw);
        assertEquals(expectedKeys, keys(body), raw);
        assertEquals(422, body.path("status").asInt());
        assertEquals(path, body.path("path").asString());
        assertNotNull(java.time.Instant.parse(body.path("timestamp").asString()));
        assertEquals(result.getResponse().getHeader("X-Trace-Id"), body.path("traceId").asString());
        assertFalse(raw.contains("Exception"), raw);
        return body;
    }

    private static List<String> keys(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.propertyNames().forEach(names::add);
        return names;
    }
}
