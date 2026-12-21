package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MvcResult;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

/**
 * B5b-0 (B-26): una preparacion electronica persistida por la linea anterior (Spring Boot 3.5.16 / Jackson 2.21.10) se
 * repite con el codigo actual como replay idempotente, sin {@code OPERATION_CONTENT_MISMATCH} y sin reescribir el contenido
 * historico.
 *
 * <p>Fixtures heredados: {@code intent_hash} y el JSONB de {@code receipt_intent} son literales generados ejecutando la linea
 * base anterior (no se derivan del codigo bajo prueba). La fila se crea con una preparacion real de ticket y se reescribe por
 * SQL con el contenido heredado, igual que la prueba B5a del ticket; la serie (990001/990002) solo existe dentro de la
 * intencion congelada porque el replay no vuelve a validarla. El cliente envia las propiedades en otro orden y con espacios:
 * el texto hasheado lo fija el servidor. Cada operacion se cancela al final. Valores sinteticos.
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class LegacyOperationReplayCompatibilityIntegrationTest extends AbstractHttpIntegrationTest {

    private static final String TICKET = "{\"receiptType\":\"TICKET\",\"payload\":null}";

    record Legacy(String name, String type, long series, String customerName, String customerDocument, String clientIntent,
                  String intentHash, String storedJsonb) {}

    private static final List<Legacy> LEGACY = List.of(
            new Legacy("RECEIPT with identity", "RECEIPT", 990001L, "Cliente Sintetico", "12345678",
                    "{\"payload\":{\"customerDocument\":\" 12345678 \",\"customerName\":\"  Cliente Sintetico \",\"billingSeriesId\":990001,"
                            + "\"documentType\":\"RECEIPT\"},\"receiptType\":\"RECEIPT\"}",
                    "630a34916911602e49b4b0c89ec8c32a6c6e474c99b05c6b1e62b634caed1cad",
                    "{\"payload\": {\"customerName\": \"Cliente Sintetico\", \"documentType\": \"RECEIPT\", \"billingSeriesId\": 990001, "
                            + "\"customerDocument\": \"12345678\"}, \"receiptType\": \"RECEIPT\"}"),
            new Legacy("INVOICE with non-ASCII and escaped quotes", "INVOICE", 990002L, "Empresa Sint\u00e9tica \"\u00d1and\u00fa\" S.A.C.", "20123456789",
                    "{\"payload\":{\"customerDocument\":\"20123456789\",\"customerName\":\" Empresa Sint\u00e9tica \\\"\u00d1and\u00fa\\\" S.A.C. \","
                            + "\"billingSeriesId\":990002,\"documentType\":\"INVOICE\"},\"receiptType\":\"INVOICE\"}",
                    "fe1996e027bb236623fdf3f1d4559f80c8fc45d314a7a890ee7e32d0334566c2",
                    "{\"payload\": {\"customerName\": \"Empresa Sint\u00e9tica \\\"\u00d1and\u00fa\\\" S.A.C.\", \"documentType\": \"INVOICE\", "
                            + "\"billingSeriesId\": 990002, \"customerDocument\": \"20123456789\"}, \"receiptType\": \"INVOICE\"}"),
            new Legacy("RECEIPT without identity", "RECEIPT", 990001L, null, null,
                    "{\"payload\":{\"customerDocument\":\"   \",\"billingSeriesId\":990001,\"documentType\":\"RECEIPT\"},\"receiptType\":\"RECEIPT\"}",
                    "9eea271f5601ad2448474df57de9d7568059a02102885b6033c6672f93350d27",
                    "{\"payload\": {\"customerName\": null, \"documentType\": \"RECEIPT\", \"billingSeriesId\": 990001, "
                            + "\"customerDocument\": null}, \"receiptType\": \"RECEIPT\"}"));

    @Autowired JdbcTemplate jdbc;

    record Fixture(String token, long warehouse, long product) {}

    @Test
    void electronicPreparationsPersistedByThePreviousLineAreReplayedWithoutContentMismatch() throws Exception {
        Fixture f = fixture();
        for (Legacy legacy : LEGACY) {
            ObjectNode command = sale(f);
            UUID id = UUID.fromString(command.path("operationId").asText());
            assertEquals(201, prepare(f.token(), pos(command, TICKET)).getResponse().getStatus(), legacy.name());
            assertEquals(1, jdbc.update("update sale_operations set intent_hash=?, receipt_intent=?::jsonb where operation_id=? and state='PREPARED'",
                    legacy.intentHash(), legacy.storedJsonb(), id), legacy.name());

            MvcResult replay = prepare(f.token(), pos(command, legacy.clientIntent()));
            assertEquals(201, replay.getResponse().getStatus(),
                    legacy.name() + ": same durable 201 detail, not a 409 mismatch: " + replay.getResponse().getContentAsString());
            JsonNode detail = readJson(replay);
            assertEquals(id.toString(), detail.path("operationId").asText(), legacy.name());
            assertEquals("PREPARED", detail.path("state").asText(), legacy.name());
            JsonNode intent = detail.path("receiptIntent");
            assertEquals(legacy.type(), intent.path("receiptType").asText(), legacy.name());
            JsonNode payload = intent.path("payload");
            assertEquals(legacy.type(), payload.path("documentType").asText(), legacy.name());
            assertTrue(payload.path("billingSeriesId").isIntegralNumber(), legacy.name() + ": billingSeriesId stays a JSON number");
            assertEquals(legacy.series(), payload.path("billingSeriesId").asLong(), legacy.name());
            assertNullableText(legacy.customerName(), payload.path("customerName"), legacy.name() + ": customerName");
            assertNullableText(legacy.customerDocument(), payload.path("customerDocument"), legacy.name() + ": customerDocument");

            // El replay no reescribe el contenido historico.
            var row = jdbc.queryForMap("select intent_hash, receipt_intent::text as intent, state from sale_operations where operation_id=?", id);
            assertEquals(legacy.intentHash(), row.get("intent_hash"), legacy.name());
            assertEquals(legacy.storedJsonb(), row.get("intent"), legacy.name());
            assertEquals("PREPARED", row.get("state"), legacy.name());

            // Control negativo: otra identidad del cliente sobre la misma operacion sigue siendo un conflicto de contenido.
            ObjectNode altered = pos(command, legacy.clientIntent());
            ((ObjectNode) altered.path("receiptIntent").path("payload")).put("customerDocument", legacy.type().equals("INVOICE") ? "20999999999" : "87654321");
            MvcResult conflict = prepare(f.token(), altered);
            assertEquals(409, conflict.getResponse().getStatus(), legacy.name());
            assertEquals("OPERATION_CONTENT_MISMATCH", readJson(conflict).path("code").asText(), legacy.name());

            cancel(f.token(), id);
        }
    }

    /**
     * El orden de las propiedades forma parte de la identidad: si la fila se hubiese hasheado sobre el texto alfabetico (lo que
     * emitiria un serializador sin orden explicito con los valores por defecto de Jackson 3), el mismo reintento seria un
     * conflicto. Hash literal calculado fuera de la aplicacion sobre
     * {@code POS:null:{"payload":{"billingSeriesId":990001,"customerDocument":"12345678","customerName":"Cliente Sintetico","documentType":"RECEIPT"},"receiptType":"RECEIPT"}}.
     */
    @Test
    void aRowHashedOverAnotherPropertyOrderIsAContentMismatch() throws Exception {
        Fixture f = fixture();
        Legacy legacy = LEGACY.get(0);
        ObjectNode command = sale(f);
        UUID id = UUID.fromString(command.path("operationId").asText());
        assertEquals(201, prepare(f.token(), pos(command, TICKET)).getResponse().getStatus());
        assertEquals(1, jdbc.update("update sale_operations set intent_hash=?, receipt_intent=?::jsonb where operation_id=? and state='PREPARED'",
                "58344b10a080f340e56785d2bf2e2c4be50d809663d8cabdd862e99e1d8a5623", legacy.storedJsonb(), id));

        MvcResult replay = prepare(f.token(), pos(command, legacy.clientIntent()));
        assertEquals(409, replay.getResponse().getStatus());
        assertEquals("OPERATION_CONTENT_MISMATCH", readJson(replay).path("code").asText());
        cancel(f.token(), id);
    }

    // ---------------------------------------------------------------- helpers

    private static void assertNullableText(String expected, JsonNode actual, String message) {
        if (expected == null) assertTrue(actual.isNull(), message + " must be an explicit null");
        else assertEquals(expected, actual.asText(), message);
    }

    private Fixture fixture() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD), suffix = "LR" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        long category = createCategory(token, suffix), unit = createUnit(token, suffix), warehouse = createWarehouse(token, suffix);
        long product = createProduct(token, category, unit, suffix, BigDecimal.TEN);
        registerInitialStock(token, product, warehouse, BigDecimal.TEN, "Synthetic B5b-0 stock");
        openCash(token, BigDecimal.ZERO, suffix);
        return new Fixture(token, warehouse, product);
    }

    private ObjectNode sale(Fixture f) {
        ObjectNode command = objectMapper.createObjectNode().put("warehouseId", f.warehouse());
        command.putArray("items").addObject().put("productId", f.product()).put("quantity", 1).put("discountAmount", 0);
        command.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 10);
        confirmSalePayload(command);
        return command;
    }

    private ObjectNode pos(ObjectNode command, String intentText) throws Exception {
        ObjectNode request = objectMapper.createObjectNode().put("protocolVersion", 1).put("origin", "POS")
                .put("operationId", command.path("operationId").asText());
        request.set("command", command.deepCopy());
        request.set("receiptIntent", objectMapper.readTree(intentText));
        return request;
    }

    private MvcResult prepare(String token, ObjectNode request) throws Exception {
        return mockMvc.perform(post("/api/v1/sales/operations").with(session(token))
                .contentType(MediaType.APPLICATION_JSON).content(request.toString())).andReturn();
    }

    private void cancel(String token, UUID id) throws Exception {
        MvcResult cancelled = mockMvc.perform(post("/api/v1/sales/operations/{id}/cancel", id).with(session(token))).andReturn();
        assertEquals(200, cancelled.getResponse().getStatus(), cancelled.getResponse().getContentAsString());
        assertEquals("CANCELLED", readJson(cancelled).path("state").asText());
    }
}
