package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MvcResult;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * B5a (caracterizacion previa a la migracion mayor de Spring Boot): congela el contrato que el protocolo de operacion
 * comercial persiste y con el que se identifica una operacion, de modo que un cambio de serializador JSON (Jackson 2 a 3)
 * o de la pila web no pueda alterarlo sin que esta suite falle.
 *
 * <p>Que protege y por que importa:
 * <ul>
 *   <li>{@code intent_hash} = SHA-256 de {@code origen:quoteId:JSON(receiptIntent)} calculado sobre el TEXTO que produce el
 *       serializador (orden de propiedades, nulos y separadores incluidos). Una operacion PREPARED escrita por el despliegue
 *       anterior se reproduce con el mismo hash; si el nuevo serializador emitiese otro texto, un reintento legitimo seria
 *       rechazado como {@code OPERATION_CONTENT_MISMATCH}.</li>
 *   <li>{@code command_snapshot}/{@code receipt_intent} son JSONB: su lectura no depende del orden, pero si de los nombres y
 *       tipos JSON (la migracion V32 consume {@code command_snapshot->'items'[].productId} como numero).</li>
 *   <li>Lectura por el codigo nuevo de JSON escrito por el codigo anterior: se reescribe la fila con el texto "heredado".</li>
 * </ul>
 * Los textos esperados son literales en este archivo: no se derivan del serializador bajo prueba. Valores sinteticos.
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class OperationProtocolContractIntegrationTest extends AbstractHttpIntegrationTest {

    /** SHA-256 de {@code POS:null:{"receiptType":"TICKET","payload":null}} (calculado fuera de la aplicacion). */
    private static final String TICKET_INTENT_HASH = "2945b8b75a979aec80c9ea683c297e7697836a4b633336222904888a4c26e662";
    /** Texto exacto que la linea actual persiste/hashea para un ticket. */
    private static final String TICKET_INTENT_TEXT = "{\"receiptType\":\"TICKET\",\"payload\":null}";

    @Autowired JdbcTemplate jdbc;
    private final Map<Long, String> createdSeries = new LinkedHashMap<>();

    @AfterEach
    void releaseOwnedSeries() {
        for (var series : createdSeries.entrySet()) {
            assertEquals(1, jdbc.update("update billing_series set active=false where id=? and series=?", series.getKey(), series.getValue()));
        }
        createdSeries.clear();
    }

    record Fixture(String token, long warehouse, long cash, long product) {}

    @Test
    void ticketIntentIsHashedOverTheExactFrozenJsonTextAndPersistedWithStableNamesAndTypes() throws Exception {
        Fixture f = fixture();
        ObjectNode command = sale(f);
        MvcResult prepared = prepare(f.token(), pos(command, TICKET_INTENT_TEXT));
        assertEquals(201, prepared.getResponse().getStatus());

        var row = jdbc.queryForMap("select intent_hash, origin, protocol_version, state, receipt_intent::text as intent, command_snapshot::text as snapshot "
                + "from sale_operations where operation_id=?", uuid(command));
        assertEquals(TICKET_INTENT_HASH, row.get("intent_hash"), "intent_hash frozen: sha256('POS:null:' + exact JSON text of the intent)");
        assertEquals(sha256("POS:null:" + TICKET_INTENT_TEXT), row.get("intent_hash"));
        assertEquals("POS", row.get("origin"));
        assertEquals(1, ((Number) row.get("protocol_version")).intValue());
        assertEquals("PREPARED", row.get("state"));

        JsonNode intent = objectMapper.readTree((String) row.get("intent"));
        assertEquals(new TreeSet<>(List.of("receiptType", "payload")), fieldNames(intent));
        assertEquals("TICKET", intent.path("receiptType").asString());
        assertTrue(intent.has("payload") && intent.path("payload").isNull(), "ticket payload is persisted as an explicit JSON null");

        assertSnapshotContract(objectMapper.readTree((String) row.get("snapshot")), command);
    }

    @Test
    void electronicIntentTextAndHashAreFrozenFieldByFieldInDeclarationOrder() throws Exception {
        Fixture f = fixture();
        for (String type : List.of("RECEIPT", "INVOICE")) {
            ObjectNode command = sale(f);
            long series = series(type);
            String document = type.equals("RECEIPT") ? "12345678" : "20123456789";
            String expectedText = "{\"receiptType\":\"" + type + "\",\"payload\":{\"documentType\":\"" + type + "\",\"billingSeriesId\":" + series
                    + ",\"customerName\":\"Cliente Sintetico\",\"customerDocument\":\"" + document + "\"}}";
            ObjectNode request = pos(command, null);
            ObjectNode intent = request.putObject("receiptIntent").put("receiptType", type);
            // Se envia con el orden alfabetico opuesto: el texto hasheado lo fija el servidor, no el cliente.
            intent.putObject("payload").put("customerDocument", document).put("customerName", "  Cliente Sintetico  ")
                    .put("billingSeriesId", series).put("documentType", type);
            assertEquals(201, prepare(f.token(), request).getResponse().getStatus(), type);

            String hash = jdbc.queryForObject("select intent_hash from sale_operations where operation_id=?", String.class, uuid(command));
            assertEquals(sha256("POS:null:" + expectedText), hash, type + ": the hashed intent text is the normalized, declaration-ordered JSON");

            JsonNode stored = objectMapper.readTree(jdbc.queryForObject("select receipt_intent::text from sale_operations where operation_id=?", String.class, uuid(command)));
            JsonNode payload = stored.path("payload");
            assertEquals(new TreeSet<>(List.of("documentType", "billingSeriesId", "customerName", "customerDocument")), fieldNames(payload));
            assertTrue(payload.path("billingSeriesId").isIntegralNumber(), "billingSeriesId must stay a JSON number");
            assertEquals("Cliente Sintetico", payload.path("customerName").asString(), "customer name is trimmed before it is frozen");
            assertEquals(document, payload.path("customerDocument").asString());
        }
    }

    @Test
    void quoteOriginHashesTheLiteralNullIntent() throws Exception {
        Fixture f = fixture();
        long quote = createQuote(f.token(), f.product(), BigDecimal.ONE, LocalDate.now().plusDays(3), "B5A" + UUID.randomUUID().toString().substring(0, 6));
        ObjectNode quoteCommand = objectMapper.createObjectNode().put("warehouseId", f.warehouse());
        quoteCommand.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 10);
        confirmQuotePayload(quote, quoteCommand);
        ObjectNode request = objectMapper.createObjectNode().put("protocolVersion", 1).put("origin", "QUOTE")
                .put("operationId", quoteCommand.path("operationId").asString()).put("quoteId", quote);
        request.set("quoteCommand", quoteCommand);
        assertEquals(201, prepare(f.token(), request).getResponse().getStatus());

        var row = jdbc.queryForMap("select intent_hash, receipt_intent is null as no_intent, quote_snapshot::text as quote_snapshot, command_snapshot::text as command_snapshot "
                + "from sale_operations where operation_id=?", UUID.fromString(quoteCommand.path("operationId").asString()));
        assertEquals(sha256("QUOTE:" + quote + ":null"), row.get("intent_hash"), "quote origin: no intent is hashed as the text 'null'");
        assertEquals(Boolean.TRUE, row.get("no_intent"));
        JsonNode frozenQuote = objectMapper.readTree((String) row.get("quote_snapshot"));
        assertEquals(new TreeSet<>(List.of("warehouseId", "items", "payments", "operationId", "confirmedTotal", "comment")), fieldNames(frozenQuote));
        assertTrue(frozenQuote.path("items").get(0).path("quoteItemId").isIntegralNumber());
        assertTrue(frozenQuote.path("confirmedTotal").isNumber());
    }

    /**
     * Fila escrita por el despliegue anterior (hash y textos heredados fijados por SQL, no por el codigo bajo prueba):
     * la repeticion de la misma preparacion debe ser un replay idempotente, y el detalle debe poder leerla.
     */
    @Test
    void anOperationPersistedByThePreviousDeploymentIsReplayedWithoutContentMismatch() throws Exception {
        Fixture f = fixture();
        ObjectNode command = sale(f);
        ObjectNode request = pos(command, TICKET_INTENT_TEXT);
        assertEquals(201, prepare(f.token(), request).getResponse().getStatus());

        // Estado "heredado": exactamente lo que escribio la linea 3.5.x (literal congelado), reescrito por SQL.
        assertEquals(1, jdbc.update("update sale_operations set intent_hash=?, receipt_intent=?::jsonb where operation_id=?",
                TICKET_INTENT_HASH, TICKET_INTENT_TEXT, uuid(command)));

        MvcResult replay = prepare(f.token(), request);
        assertEquals(201, replay.getResponse().getStatus(), "a replay of a frozen preparation is the same durable 201 detail (not a 409 mismatch): " + replay.getResponse().getContentAsString());
        JsonNode detail = readJson(replay);
        assertEquals("PREPARED", detail.path("state").asString());
        assertEquals("TICKET", detail.path("receiptIntent").path("receiptType").asString());
        assertTrue(detail.path("receiptIntent").path("payload").isNull());
        assertEquals(command.path("operationId").asString(), detail.path("operationId").asString());
        assertEquals(0, command.path("confirmedTotal").decimalValue().compareTo(detail.path("command").path("confirmedTotal").decimalValue()));

        // Control negativo: un intent distinto sobre la misma operacion sigue siendo un conflicto de contenido.
        ObjectNode changed = request.deepCopy();
        ((ObjectNode) changed.path("command").path("payments").get(0)).put("amount", 99);
        MvcResult conflict = prepare(f.token(), changed);
        assertEquals(409, conflict.getResponse().getStatus());
        assertEquals("OPERATION_CONTENT_MISMATCH", readJson(conflict).path("code").asString());
    }

    @Test
    void theOperationDetailContractKeepsNamesTypesAndExplicitNulls() throws Exception {
        Fixture f = fixture();
        ObjectNode command = sale(f);
        assertEquals(201, prepare(f.token(), pos(command, TICKET_INTENT_TEXT)).getResponse().getStatus());
        MvcResult response = mockMvc.perform(get("/api/v1/sales/operations/{id}", command.path("operationId").asString()).with(session(f.token()))).andReturn();
        assertEquals(200, response.getResponse().getStatus());
        assertEquals("no-store", response.getResponse().getHeader("Cache-Control"));
        assertTrue(response.getResponse().getContentType().startsWith("application/json"));
        JsonNode detail = readJson(response);
        assertEquals(new TreeSet<>(List.of("operationId", "protocolVersion", "origin", "state", "cashRegisterSessionId", "saleId", "quoteId", "command",
                "quoteCommand", "receiptIntent", "documentId", "documentStatus", "receiptState", "createdAt", "updatedAt")), fieldNames(detail));
        assertTrue(detail.path("protocolVersion").isInt());
        assertTrue(detail.path("cashRegisterSessionId").isIntegralNumber());
        for (String nullField : List.of("saleId", "quoteId", "quoteCommand", "documentId", "documentStatus"))
            assertTrue(detail.has(nullField) && detail.path(nullField).isNull(), nullField + " is an explicit null on a fresh POS preparation");
        assertEquals("NOT_REQUIRED", detail.path("receiptState").asString(), "a ticket needs no electronic receipt");
        assertEquals(new TreeSet<>(List.of("warehouseId", "items", "payments", "operationId", "confirmedTotal")), fieldNames(detail.path("command")),
                "the returned command omits 'source' (the persisted snapshot keeps it)");
        for (String instant : List.of("createdAt", "updatedAt"))
            assertTrue(detail.path(instant).asString().matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3}|\\.\\d{6}|\\.\\d{9})?Z"), instant + " must be an ISO-8601 UTC instant string: " + detail.path(instant));
        assertTrue(detail.path("command").path("confirmedTotal").isNumber());
        assertTrue(detail.path("command").path("operationId").isString());
        assertTrue(detail.path("command").path("items").get(0).path("productId").isIntegralNumber());
        assertEquals("CASH", detail.path("command").path("payments").get(0).path("paymentMethod").asString(), "enum serialized by name");
    }

    // ---------------------------------------------------------------- helpers

    private void assertSnapshotContract(JsonNode snapshot, ObjectNode sent) {
        assertEquals(new TreeSet<>(List.of("warehouseId", "items", "payments", "operationId", "confirmedTotal", "source")), fieldNames(snapshot));
        assertTrue(snapshot.path("warehouseId").isIntegralNumber());
        assertTrue(snapshot.path("operationId").isString());
        assertEquals(sent.path("operationId").asString(), snapshot.path("operationId").asString());
        assertEquals("POS", snapshot.path("source").asString());
        assertTrue(snapshot.path("confirmedTotal").isNumber(), "confirmedTotal must stay a JSON number (never a string)");
        assertEquals(0, sent.path("confirmedTotal").decimalValue().compareTo(snapshot.path("confirmedTotal").decimalValue()));
        JsonNode item = snapshot.path("items").get(0);
        assertEquals(new TreeSet<>(List.of("productId", "quantity", "discountAmount", "confirmedUnitPrice")), fieldNames(item));
        assertTrue(item.path("productId").isIntegralNumber(), "V32 consumes items[].productId as a JSON number");
        for (String money : List.of("quantity", "discountAmount", "confirmedUnitPrice")) assertTrue(item.path(money).isNumber(), money);
        JsonNode payment = snapshot.path("payments").get(0);
        assertEquals(new TreeSet<>(List.of("paymentMethod", "amount", "reference")), fieldNames(payment));
        assertEquals("CASH", payment.path("paymentMethod").asString());
        assertTrue(payment.path("amount").isNumber());
        assertFalse(snapshot.path("items").isEmpty());
    }

    private static TreeSet<String> fieldNames(JsonNode node) {
        TreeSet<String> names = new TreeSet<>();
        node.propertyNames().forEach(names::add);
        return names;
    }

    private static String sha256(String value) throws Exception {
        return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
    }

    private Fixture fixture() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD), suffix = "OP" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        long category = createCategory(token, suffix), unit = createUnit(token, suffix), warehouse = createWarehouse(token, suffix);
        long product = createProduct(token, category, unit, suffix, BigDecimal.TEN);
        registerInitialStock(token, product, warehouse, BigDecimal.TEN, "Synthetic B5a stock");
        return new Fixture(token, warehouse, openCash(token, BigDecimal.ZERO, suffix), product);
    }

    private ObjectNode sale(Fixture f) {
        ObjectNode command = objectMapper.createObjectNode().put("warehouseId", f.warehouse());
        command.putArray("items").addObject().put("productId", f.product()).put("quantity", 1).put("discountAmount", 0);
        command.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 10);
        confirmSalePayload(command);
        return command;
    }

    /** Preparacion POS; con {@code intentText} fijo el intent (el texto JSON exacto que el cliente envia). */
    private ObjectNode pos(ObjectNode command, String intentText) throws Exception {
        ObjectNode request = objectMapper.createObjectNode().put("protocolVersion", 1).put("origin", "POS")
                .put("operationId", command.path("operationId").asString());
        request.set("command", command.deepCopy());
        if (intentText != null) request.set("receiptIntent", objectMapper.readTree(intentText));
        return request;
    }

    private MvcResult prepare(String token, ObjectNode request) throws Exception {
        return mockMvc.perform(post("/api/v1/sales/operations").with(session(token))
                .contentType(MediaType.APPLICATION_JSON).content(request.toString())).andReturn();
    }

    private UUID uuid(ObjectNode command) {
        return UUID.fromString(command.path("operationId").asString());
    }

    private long series(String type) {
        if (jdbc.queryForObject("select count(*) from company_billing_profile where environment='LOCAL' and active", Integer.class) == 0)
            jdbc.update("insert into company_billing_profile(ruc,legal_name,fiscal_address,environment,active,created_by,updated_by) values('20123456789','Synthetic B5a','Synthetic address','LOCAL',true,'synthetic','synthetic')");
        var existing = jdbc.queryForList("select id from billing_series where environment='LOCAL' and document_type=? and active order by id", Long.class, type);
        if (!existing.isEmpty()) return existing.get(0);
        String series = (type.equals("RECEIPT") ? "B" : "F") + UUID.randomUUID().toString().replace("-", "").substring(0, 3).toUpperCase();
        long id = jdbc.queryForObject("insert into billing_series(document_type,series,current_number,environment,active,created_by,updated_by) values(?,?,1,'LOCAL',true,'synthetic','synthetic') returning id",
                Long.class, type, series);
        createdSeries.put(id, series);
        return id;
    }
}
