package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * B5b-1 (H-B5b-1-1 / B-24, decision del propietario): el contenido sobrante tras un documento JSON y, en general, los
 * cuerpos de solicitud ilegibles por causa del cliente se rechazan con 400 saneado ({@code Invalid request body}), nunca
 * con 500. Jackson 3 activa {@code FAIL_ON_TRAILING_TOKENS} por defecto y NO se relaja; el unico cambio es el mapeo de
 * {@code HttpMessageNotReadableException} en {@code GlobalExceptionHandler}.
 *
 * <p>Cubre: lo valido sigue aceptado (incluidos los espacios en blanco finales), los rechazos conservan la forma de
 * {@code ApiError} que lee Angular ({@code message} de texto), no filtran internos ni el cuerpo recibido, no producen
 * escrituras (categorias, operaciones, ventas, movimientos de inventario, caja) y no alteran el orden de las capas de
 * seguridad (401/403/CSRF se deciden igual con cuerpo valido o invalido).
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class UnreadableRequestBodyContractIntegrationTest extends AbstractHttpIntegrationTest {

    private static final String MESSAGE = "Invalid request body";
    private static final String CHECKOUT_MESSAGE = "Invalid checkout request format";
    private static final List<String> API_ERROR_FIELDS = List.of("error", "message", "path", "status", "timestamp", "traceId");

    @Autowired
    private JdbcTemplate jdbc;

    private record Counts(long categories, long operations, long sales, long movements, long cash, long payments, String stock) {}

    private Counts counts() {
        return new Counts(
                jdbc.queryForObject("select count(*) from categories", Long.class),
                jdbc.queryForObject("select count(*) from sale_operations", Long.class),
                jdbc.queryForObject("select count(*) from sales", Long.class),
                jdbc.queryForObject("select count(*) from inventory_movements", Long.class),
                jdbc.queryForObject("select count(*) from cash_register_sessions", Long.class),
                jdbc.queryForObject("select count(*) from sale_payments", Long.class),
                jdbc.queryForObject("select coalesce(sum(quantity),0)::text from stock_balances", String.class));
    }

    private MvcResult send(String path, String token, String body) throws Exception {
        MockHttpServletRequestBuilder request = post(path).with(session(token)).contentType(MediaType.APPLICATION_JSON);
        return mockMvc.perform(body == null ? request : request.content(body)).andReturn();
    }

    private void assertSanitized400(String what, MvcResult result, String message, String... mustNotAppear) throws Exception {
        String raw = result.getResponse().getContentAsString();
        assertEquals(400, result.getResponse().getStatus(), what + ": " + raw);
        assertEquals("application/json", result.getResponse().getContentType(), what);
        JsonNode body = readJson(result);
        List<String> names = new java.util.ArrayList<>();
        body.propertyNames().forEach(names::add);
        names.sort(String::compareTo);
        assertEquals(API_ERROR_FIELDS, names, what + ": the error envelope read by Angular is unchanged");
        assertEquals(400, body.path("status").asInt(), what);
        assertEquals("Bad Request", body.path("error").asString(), what);
        assertEquals(message, body.path("message").asString(), what + ": the message is fixed, never derived from the parser");
        assertTrue(body.path("message").isString(), what + ": Angular reads message as text");
        for (String leak : List.of("Exception", "jackson", "Jackson", "tools.", "at com.", "springframework", "org.apache", "Caused by",
                "Unexpected character", "Unexpected end-of-input", "Cannot deserialize", "line:", "column:", "Source:", "Trailing token"))
            assertFalse(raw.contains(leak), what + " leaks internals: " + leak);
        for (String echoed : mustNotAppear) assertFalse(raw.contains(echoed), what + " echoes request content: " + echoed);
    }

    @Test
    void validDocumentsAndTrailingWhitespaceAreStillAccepted() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String s = "UB" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);

        assertEquals(201, send("/api/v1/categories", token, "{\"name\":\"OK-" + s + "\"}").getResponse().getStatus());
        assertEquals(201, send("/api/v1/categories", token, "{\"name\":\"WS-" + s + "\"}   \n\t \r\n").getResponse().getStatus(),
                "whitespace after the document is not trailing content");
        assertEquals(201, send("/api/v1/categories", token, "  \n{\"name\":\"LW-" + s + "\"}").getResponse().getStatus());
        assertEquals(201, send("/api/v1/categories", token, "{\"name\":\"UP-" + s + "\",\"zzUnknown\":1}").getResponse().getStatus(),
                "unknown properties stay ignored (the strictness is about the document, not about its members)");
        assertEquals(4, jdbc.queryForObject("select count(*) from categories where name like ?", Long.class, "%-" + s));
        assertEquals(1, jdbc.queryForObject("select count(*) from categories where name = ?", Long.class, "UP-" + s));
    }

    @Test
    void unreadableBodiesAreRejectedWith400AndWriteNothing() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String s = "UB" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        Map<String, String> bodies = new LinkedHashMap<>();
        bodies.put("trailing JSON value", "{\"name\":\"TT-" + s + "\"} {\"x\":1}");
        bodies.put("trailing text", "{\"name\":\"TG-" + s + "\"} secret-garbage");
        bodies.put("two documents back to back", "{\"name\":\"TB-" + s + "\"}{\"name\":\"TC-" + s + "\"}");
        bodies.put("malformed", "{");
        bodies.put("truncated", "{\"name\":\"TR-" + s + "\"");
        bodies.put("array instead of object", "[]");
        bodies.put("string instead of object", "\"x\"");
        bodies.put("wrong member type", "{\"name\":{\"a\":\"WT-" + s + "\"}}");
        bodies.put("deeply nested", "{\"name\":\"DN-" + s + "\",\"a\":" + "[".repeat(1100) + "]".repeat(1100) + "}");
        bodies.put("empty body", null);

        Counts before = counts();
        for (Map.Entry<String, String> body : bodies.entrySet()) {
            MvcResult result = send("/api/v1/categories", token, body.getValue());
            assertSanitized400(body.getKey(), result, MESSAGE, "secret-garbage", "-" + s);
        }
        assertEquals(before, counts(), "rejected bodies must not write anything");
        assertEquals(0, jdbc.queryForObject("select count(*) from categories where name like ?", Long.class, "%-" + s));

        // Fecha invalida en un miembro: tambien es un cuerpo no interpretable por causa del cliente.
        assertSanitized400("invalid date member", send("/api/v1/quotes", token,
                "{\"customerName\":\"x\",\"expiresAt\":\"2026-13-45\",\"items\":[]}"), MESSAGE, "2026-13-45");
    }

    @Test
    void rejectedCommercialRequestsNeverReachTheOperationAndDoNotPoisonIt() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String s = "UC" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        long category = createCategory(token, s), unit = createUnit(token, s), warehouse = createWarehouse(token, s);
        long product = createProduct(token, category, unit, s, new BigDecimal("10.50"));
        registerInitialStock(token, product, warehouse, new BigDecimal("25"), "Synthetic B5b-1 body contract stock");
        long cash = openCash(token, new BigDecimal("100.00"), s);
        long quote = createQuote(token, product, new BigDecimal("2"), LocalDate.now().plusDays(3), s);

        ObjectNode sale = objectMapper.createObjectNode().put("warehouseId", warehouse);
        sale.putArray("items").addObject().put("productId", product).put("quantity", 2).put("discountAmount", 0);
        sale.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 21);
        confirmSalePayload(sale);
        ObjectNode prepare = objectMapper.createObjectNode().put("protocolVersion", 1).put("origin", "POS")
                .put("operationId", sale.path("operationId").asString());
        prepare.set("command", sale.deepCopy());
        prepare.putObject("receiptIntent").put("receiptType", "TICKET").putNull("payload");
        ObjectNode convert = objectMapper.createObjectNode().put("warehouseId", warehouse);
        confirmQuotePayload(quote, convert);
        convert.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 21);

        Counts before = counts();
        String trailing = " {\"x\":1}";
        assertSanitized400("prepare with trailing content", send("/api/v1/sales/operations", token, prepare + trailing), CHECKOUT_MESSAGE);
        assertSanitized400("prepare truncated", send("/api/v1/sales/operations", token, prepare.toString().substring(0, 40)), CHECKOUT_MESSAGE);
        assertSanitized400("confirm sale with trailing content", send("/api/v1/sales", token, sale + trailing), CHECKOUT_MESSAGE);
        assertSanitized400("confirm sale truncated", send("/api/v1/sales", token, sale.toString().substring(0, 30)), CHECKOUT_MESSAGE);
        assertSanitized400("convert quote with trailing content", send("/api/v1/quotes/" + quote + "/convert-to-sale", token, convert + trailing), CHECKOUT_MESSAGE);
        assertEquals(before, counts(), "no operation, sale, payment, inventory movement, cash movement or stock change");
        assertEquals(404, mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                .get("/api/v1/sales/operations/{id}", sale.path("operationId").asString()).with(session(token))).andReturn().getResponse().getStatus(),
                "the rejected operation does not exist");

        // La misma operacion, enviada despues sin sobrantes, se prepara y confirma una sola vez: el rechazo no la contamino.
        assertEquals(null, prepareSaleFixture(token, sale));
        MvcResult created = send("/api/v1/sales", token, sale.toString());
        assertEquals(201, created.getResponse().getStatus(), created.getResponse().getContentAsString());
        Counts after = counts();
        assertEquals(before.operations() + 1, after.operations());
        assertEquals(before.sales() + 1, after.sales());
        assertEquals(before.payments() + 1, after.payments());
        assertEquals(0, new BigDecimal(before.stock()).subtract(new BigDecimal("2")).compareTo(new BigDecimal(after.stock())), "the sale consumed exactly its two units");
        assertEquals(before.cash(), after.cash());
        assertEquals(cash, jdbc.queryForObject("select id from cash_register_sessions where status = 'OPEN' and opened_by_user_id = (select id from users where email = ?)", Long.class, ADMIN_EMAIL));
    }

    @Test
    void securityLayersKeepTheirOrderAndNeverWidenAccess() throws Exception {
        String admin = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        String cashier = login(CAJERO_EMAIL, CAJERO_PASSWORD);
        String valid = "{\"name\":\"SL-" + UUID.randomUUID().toString().replace("-", "").substring(0, 8) + "\"}";
        String broken = "{\"name\":\"SL-x\"} {\"x\":1}";

        // Anonimo y con CSRF invalido (filtros previos al controlador): el estado es el mismo con cuerpo valido que con cuerpo roto (la capa de seguridad decide primero).
        MvcResult anonymousValid = mockMvc.perform(post("/api/v1/categories").contentType(MediaType.APPLICATION_JSON).content(valid)).andReturn();
        MvcResult anonymousBroken = mockMvc.perform(post("/api/v1/categories").contentType(MediaType.APPLICATION_JSON).content(broken)).andReturn();
        assertTrue(anonymousValid.getResponse().getStatus() == 401 || anonymousValid.getResponse().getStatus() == 403, "anonymous mutations are rejected before the controller");
        assertEquals(anonymousValid.getResponse().getStatus(), anonymousBroken.getResponse().getStatus());

        String handleNoCsrf = SessionTestSupport.Handle.parse(admin).cookie() + "|" + SessionTestSupport.Handle.parse(admin).binding() + "|wrong-csrf";
        MvcResult csrfValid = mockMvc.perform(post("/api/v1/categories").with(session(handleNoCsrf)).contentType(MediaType.APPLICATION_JSON).content(valid)).andReturn();
        MvcResult csrfBroken = mockMvc.perform(post("/api/v1/categories").with(session(handleNoCsrf)).contentType(MediaType.APPLICATION_JSON).content(broken)).andReturn();
        assertTrue(csrfValid.getResponse().getStatus() == 401 || csrfValid.getResponse().getStatus() == 403, "a wrong CSRF token is rejected: " + csrfValid.getResponse().getStatus());
        assertEquals(csrfValid.getResponse().getStatus(), csrfBroken.getResponse().getStatus());

        // Rol sin permiso sobre una ruta administrativa. La autorizacion es por metodo (@PreAuthorize): Spring MVC resuelve
        // el cuerpo ANTES de invocar el metodo, asi que con un cuerpo roto un rol sin permiso recibe 400 (antes del cambio,
        // 500) y con un cuerpo valido 403. En ningun caso hay ejecucion ni escritura: el rechazo nunca amplia acceso.
        long before = jdbc.queryForObject("select count(*) from billing_series", Long.class);
        String series = "{\"documentType\":\"RECEIPT\",\"series\":\"ZZ9\",\"currentNumber\":1,\"environment\":\"BETA\",\"active\":false}";
        MvcResult forbiddenValid = send("/api/v1/billing/series", cashier, series);
        MvcResult forbiddenBroken = send("/api/v1/billing/series", cashier, series + " {\"x\":1}");
        assertEquals(403, forbiddenValid.getResponse().getStatus(), forbiddenValid.getResponse().getContentAsString());
        assertEquals(400, forbiddenBroken.getResponse().getStatus(), "method security runs after the body is resolved (pre-existing ordering)");
        assertEquals(before, jdbc.queryForObject("select count(*) from billing_series", Long.class), "nothing is written for an unauthorized role");
    }

    @Test
    void authenticationRoutesKeepTheirOwnSanitizedContract() throws Exception {
        // AuthController tiene su propio asesor (AuthExceptionAdvice, maxima precedencia): INVALID_REQUEST, sin cambios.
        MvcResult login = mockMvc.perform(post("/api/v1/auth/login").header("Origin", SessionTestSupport.ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content("{\"usernameOrEmail\":\"user-zz9\",\"password\":\"pwd-zz9\"} {\"x\":1}")).andReturn();
        assertEquals(400, login.getResponse().getStatus(), login.getResponse().getContentAsString());
        assertEquals("Invalid request", readJson(login).path("message").asString());
        assertEquals("INVALID_REQUEST", readJson(login).path("code").asString());
        assertFalse(login.getResponse().getContentAsString().contains("zz9"), "the submitted credentials are never echoed");

        // Rutas sensibles fuera de AuthController: conservan su mensaje dedicado (nunca el generico de cuerpo).
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD);
        MvcResult sensitive = send("/api/v1/auth/sessions/revoke", token, "{\"x\":\"pwd-zz9\"} {\"x\":1}");
        assertEquals(400, sensitive.getResponse().getStatus(), sensitive.getResponse().getContentAsString());
        assertEquals("Sensitive request failed", readJson(sensitive).path("message").asString());
        assertFalse(sensitive.getResponse().getContentAsString().contains("zz9"));
    }
}
