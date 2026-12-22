package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import org.junit.jupiter.api.Test;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.http.MediaType;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * B5a: contrato JSON/HTTP observable de la linea 3.5.x (Jackson 2, Spring MVC 6.2) que un cliente Angular o un
 * integrador ve hoy. Congela nombres de campo, tipos JSON, escala de importes/cantidades (texto crudo), formato de
 * instantes y fechas, envoltura de paginas Spring Data y el comportamiento ante entradas y errores de framework.
 *
 * <p>Las formas esperadas son literales (observadas en la linea 3.5.16 con datos sinteticos). No se congela el ORDEN
 * de las propiedades de las respuestas (no es contrato de cliente); si importa, lo cubre
 * {@link OperationProtocolContractIntegrationTest} (hash de intencion). Para B5b la unica adaptacion mecanica
 * prevista es el paquete de {@code JsonNode} ({@code com.fasterxml.jackson.databind} a {@code tools.jackson.databind}) y los
 * nombres de recorrido ({@code fields()} a {@code properties()}).
 *
 * <p>HALLAZGOS PREEXISTENTES congelados tal cual (NO se corrigen en B5a; reportados fuera de alcance): varios errores
 * de cliente salen como 500 "Unexpected error" (tipo de contenido no soportado, id no numerico, ruta inexistente
 * autenticada, barra final, Accept ilegible). Si una migracion los cambia (p. ej. a 400/404/415) esta prueba
 * lo detecta y el cambio debe aceptarse de forma consciente y documentada, no heredarse en silencio.
 *
 * <p>B5b-1 (decision del propietario, H-B5b-1-1 / B-24): la familia "cuerpo de solicitud ilegible" (JSON malformado,
 * contenido sobrante, anidamiento excesivo, fecha invalida en un miembro) dejo de ser 500 y es 400 saneado; sus casos
 * salieron de la congelacion de 500 y se verifican en {@link UnreadableRequestBodyContractIntegrationTest}. Las demas
 * familias siguen congeladas como estaban (H-B5a-1/H-B5a-2 permanecen abiertos para ellas).
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
class HttpJsonContractCharacterizationIntegrationTest extends AbstractHttpIntegrationTest {

    private static final Pattern INSTANT = Pattern.compile("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}(\\.\\d{3}|\\.\\d{6}|\\.\\d{9})?Z");
    private static final Pattern DATE = Pattern.compile("\\d{4}-\\d{2}-\\d{2}");
    private static final Pattern UUID_TEXT = Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    private static final String API_ERROR = "{error:str,message:str,path:str,status:num,timestamp:instant,traceId:uuid}";
    private static final String PAGE_ENVELOPE_KEYS = "[content, empty, first, last, number, numberOfElements, pageable, size, sort, totalElements, totalPages]";

    record Fixture(String token, long category, long unit, long warehouse, long product, long cash, long quote) {}

    private Fixture fixture() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD), s = "JC" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        long category = createCategory(token, s), unit = createUnit(token, s), warehouse = createWarehouse(token, s);
        long product = createProduct(token, category, unit, s, new BigDecimal("10.50"));
        registerInitialStock(token, product, warehouse, new BigDecimal("25"), "Synthetic B5a contract stock");
        long cash = openCash(token, new BigDecimal("100.00"), s);
        long quote = createQuote(token, product, new BigDecimal("2"), LocalDate.now().plusDays(3), s);
        return new Fixture(token, category, unit, warehouse, product, cash, quote);
    }

    @Test
    void successBodiesKeepFieldNamesJsonTypesAndNumericScales() throws Exception {
        Fixture f = fixture();

        MvcResult product = ok(get("/api/v1/products/{id}", f.product()).with(session(f.token())));
        assertShape("product", "{active:bool,barcode:str,categoryId:num,createdAt:instant,description:str,id:num,name:str,salePrice:num,sku:str,unitId:num,updatedAt:instant}", product);
        assertRaw(product, "\"salePrice\":10.50", "an 'amount' keeps the DB scale as a JSON number, never a string or 10.5");

        assertShape("warehouse", "{active:bool,code:str,createdAt:instant,id:num,name:str,type:str,updatedAt:instant}",
                ok(get("/api/v1/warehouses/{id}", f.warehouse()).with(session(f.token()))));

        MvcResult quote = ok(get("/api/v1/quotes/{id}", f.quote()).with(session(f.token())));
        assertShape("quote", "{convertedSaleId:null,createdBy:str,customerDocument:str,customerEmail:str,customerName:str,customerPhone:str,discountAmount:num,"
                + "expiresAt:date,id:num,issueDate:date,items:[{discountAmount:num,id:num,lineTotal:num,productId:num,quantity:num,unitPrice:num}],"
                + "notes:str,quoteNumber:str,sentAt:null,status:str,subtotalAmount:num,totalAmount:num}", quote);
        assertRaw(quote, "\"quantity\":2.000", "quantities keep three decimals");
        assertRaw(quote, "\"lineTotal\":21.00", "line totals keep two decimals");
        assertRaw(quote, "\"expiresAt\":\"" + LocalDate.now().plusDays(3) + "\"", "LocalDate is ISO yyyy-MM-dd text");

        MvcResult cash = ok(get("/api/v1/cash-registers/current").with(session(f.token())));
        assertShape("cash-register", "{closeMode:null,closeReason:null,closedAt:null,closedByUserId:null,countedAmount:null,differenceAmount:num,"
                + "expectedCashAmount:num,id:num,notes:str,openedAt:instant,openedByUserId:uuid,openingAmount:num,status:str}", cash);
        assertRaw(cash, "\"openingAmount\":100.00", "cash amounts keep two decimals");
        assertEquals("OPEN", readJson(cash).path("status").asString(), "enums are serialized by name");

        ObjectNode sale = objectMapper.createObjectNode().put("warehouseId", f.warehouse());
        sale.putArray("items").addObject().put("productId", f.product()).put("quantity", 2).put("discountAmount", 0);
        sale.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 21);
        confirmSalePayload(sale);
        assertEquals(null, prepareSaleFixture(f.token(), sale));
        MvcResult created = mockMvc.perform(post("/api/v1/sales").with(session(f.token())).contentType(MediaType.APPLICATION_JSON).content(sale.toString())).andReturn();
        assertEquals(201, created.getResponse().getStatus());
        assertEquals("application/json", created.getResponse().getContentType());
        long saleId = readJson(created).path("id").asLong();

        MvcResult stored = ok(get("/api/v1/sales/{id}", saleId).with(session(f.token())));
        assertShape("sale", "{cashRegisterSessionId:num,changeAmount:num,createdBy:str,discountAmount:num,id:num,"
                + "items:[{barcode:str,discountAmount:num,id:num,lineTotal:num,productId:num,productName:str,productNameSnapshot:str,quantity:num,quantityText:str,sku:str,skuSnapshot:str,unitPrice:num}],"
                + "paidAmount:num,payments:[{amount:num,createdAt:instant,id:num,paymentMethod:str,reference:null}],saleNumber:str,soldAt:instant,status:str,"
                + "subtotalAmount:num,totalAmount:num,voidReason:null,voidedAt:null,voidedByUserId:null,warehouseId:num}", stored);
        assertRaw(stored, "\"totalAmount\":21.00", "sale totals keep two decimals");
        assertRaw(stored, "\"quantity\":2.000", "sale quantities keep three decimals");
        assertRaw(stored, "\"quantityText\":\"2.000\"", "the text twin of a quantity is a JSON string");
        assertEquals("COMPLETED", readJson(stored).path("status").asString());
    }

    @Test
    void theLegacySpringDataPageEnvelopeConsumedByAngularKeepsItsFields() throws Exception {
        Fixture f = fixture();
        MvcResult stocks = ok(get("/api/v1/inventory/stocks").param("warehouseId", String.valueOf(f.warehouse())).with(session(f.token())));
        JsonNode page = readJson(stocks);
        assertEquals(PAGE_ENVELOPE_KEYS, names(page).toString(), "full legacy envelope (Spring Data PageImpl serialized directly)");
        // Los cinco campos que el cliente Angular lee (catalog.models.ts / inventory.models.ts: PageResponse<T>).
        assertTrue(page.path("content").isArray());
        for (String field : List.of("totalElements", "totalPages", "size", "number")) assertTrue(page.path(field).isIntegralNumber(), field);
        assertEquals(1, page.path("totalElements").asInt());
        assertEquals(0, page.path("number").asInt());
        assertEquals(20, page.path("size").asInt());
        assertShape("stock-row", "{id:num,productId:num,quantity:num,updatedAt:instant,version:num,warehouseCode:str,warehouseId:num,warehouseName:str}", page.path("content").get(0));
        assertRaw(stocks, "\"quantity\":25.000", "stock quantities keep three decimals");
        assertShape("pageable", "{offset:num,pageNumber:num,pageSize:num,paged:bool,sort:{empty:bool,sorted:bool,unsorted:bool},unpaged:bool}", page.path("pageable"));

        JsonNode products = readJson(ok(get("/api/v1/products").param("page", "0").param("size", "1").with(session(f.token()))));
        assertEquals(PAGE_ENVELOPE_KEYS, names(products).toString());
        assertEquals(1, products.path("size").asInt());
        assertEquals(1, products.path("content").size());
    }

    @Test
    void lenientInputRulesOfTheCurrentSerializerAreCharacterized() throws Exception {
        Fixture f = fixture();
        String s = "LN" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);

        // Propiedad desconocida: se ignora (FAIL_ON_UNKNOWN_PROPERTIES desactivado).
        MvcResult unknown = json(post("/api/v1/categories"), f.token(), "{\"name\":\"UP-" + s + "\",\"zzUnknown\":1}");
        assertEquals(201, unknown.getResponse().getStatus());
        assertFalse(readJson(unknown).has("zzUnknown"));

        // Contenido sobrante tras el objeto: Jackson 2 lo toleraba (201); Jackson 3 lo rechaza por defecto
        // (FAIL_ON_TRAILING_TOKENS) y B5b-1 lo traduce a 400 saneado, sin crear la categoria. Cambio contractual
        // autorizado por el propietario (H-B5b-1-1 / B-24); el detalle completo esta en UnreadableRequestBodyContractIntegrationTest.
        MvcResult trailing = json(post("/api/v1/categories"), f.token(), "{\"name\":\"TT-" + s + "\"} {\"x\":1}");
        assertError(trailing, 400, "Invalid request body");

        // Cadena numerica -> BigDecimal: se coacciona.
        MvcResult coerced = json(post("/api/v1/products"), f.token(), "{\"sku\":\"CS-" + s + "\",\"name\":\"n\",\"categoryId\":" + f.category() + ",\"unitId\":" + f.unit() + ",\"salePrice\":\"3.5\"}");
        assertEquals(201, coerced.getResponse().getStatus());
        assertRaw(coerced, "\"salePrice\":3.50", "a numeric string is coerced and stored/returned with the DB scale");

        // Enum desconocido: 400 acotado (nunca 500) con mensaje del contrato.
        MvcResult enumFail = json(post("/api/v1/units"), f.token(), "{\"code\":\"E" + s + "\",\"name\":\"n\",\"quantityPolicy\":\"NOPE\"}");
        assertEquals(400, enumFail.getResponse().getStatus());
        assertShape("api-error", API_ERROR, enumFail);
        assertEquals("Invalid unit request or quantityPolicy", readJson(enumFail).path("message").asString());

        // Fuera de rango en paginacion: se acota, no falla.
        JsonNode clamped = readJson(ok(get("/api/v1/products").param("page", "-1").with(session(f.token()))));
        assertEquals(0, clamped.path("number").asInt());
    }

    @Test
    void errorResponsesKeepStatusAndSanitizedBodyShape() throws Exception {
        Fixture f = fixture();
        String token = f.token();

        MvcResult notFound = mockMvc.perform(get("/api/v1/products/{id}", 987654321L).with(session(token))).andReturn();
        assertError(notFound, 404, "Product not found");

        MvcResult validation = json(post("/api/v1/categories"), token, "{\"name\":\"\"}");
        assertError(validation, 400, "name name is required");

        MvcResult method = mockMvc.perform(delete("/api/v1/categories").with(session(token))).andReturn();
        assertError(method, 405, "Method not allowed");
        assertEquals(java.util.Set.of("GET", "POST"), java.util.Set.of(method.getResponse().getHeader("Allow").split(",")), "Allow lists the supported methods (order is not a contract)");

        MvcResult accept = mockMvc.perform(get("/api/v1/products/{id}", f.product()).with(session(token)).accept(MediaType.APPLICATION_XML)).andReturn();
        assertEquals(406, accept.getResponse().getStatus());
        assertEquals("", accept.getResponse().getContentAsString(), "406 carries no body");

        // Anonimo: 401 propio de admision, con codigo y sin cabecera de desafio.
        MvcResult anon = mockMvc.perform(get("/api/v1/products")).andReturn();
        assertEquals(401, anon.getResponse().getStatus());
        assertShape("anonymous-401", "{code:str,error:str,message:str,path:str,status:num,timestamp:instant,traceId:uuid}", anon);
        assertEquals("UNAUTHORIZED", readJson(anon).path("code").asString());
        assertEquals("no-store", anon.getResponse().getHeader("Cache-Control"));
        assertEquals(null, anon.getResponse().getHeader("WWW-Authenticate"));
    }

    /**
     * Congelacion consciente de HALLAZGOS PREEXISTENTES (ver Javadoc de la clase): errores de cliente que hoy terminan en
     * 500 con el cuerpo generico saneado. Lo que SI se exige y no debe regresar: que nunca filtren el detalle de la excepcion.
     */
    @Test
    void clientErrorsThatTodayEndAsGeneric500AreFrozenAndNeverLeakInternals() throws Exception {
        Fixture f = fixture();
        String token = f.token();
        List<MvcResult> results = new ArrayList<>();

        results.add(assertGeneric500("unsupported media type", mockMvc.perform(post("/api/v1/categories").with(session(token)).contentType(MediaType.TEXT_PLAIN).content("x")).andReturn()));
        results.add(assertGeneric500("non numeric id", mockMvc.perform(get("/api/v1/products/{id}", "abc").with(session(token))).andReturn()));
        results.add(assertGeneric500("unknown authenticated route", mockMvc.perform(get("/api/v1/no-such-route").with(session(token))).andReturn()));
        results.add(assertGeneric500("trailing slash on a mapped route", mockMvc.perform(get("/api/v1/categories/").with(session(token))).andReturn()));
        assertEquals(4, results.size());

        MvcResult invalidAccept = mockMvc.perform(get("/api/v1/products/{id}", f.product()).with(session(token)).header("Accept", "not/a/valid;;")).andReturn();
        assertEquals(500, invalidAccept.getResponse().getStatus(), "an unparsable Accept header ends as 500 today (Framework 7.1 documents 406)");
    }

    // ---------------------------------------------------------------- helpers

    private MvcResult ok(MockHttpServletRequestBuilder request) throws Exception {
        MvcResult result = mockMvc.perform(request).andReturn();
        assertEquals(200, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        assertEquals("application/json", result.getResponse().getContentType(), "Content-Type is exactly application/json (no charset suffix)");
        return result;
    }

    private MvcResult json(MockHttpServletRequestBuilder request, String token, String body) throws Exception {
        return mockMvc.perform(request.with(session(token)).contentType(MediaType.APPLICATION_JSON).content(body)).andReturn();
    }

    private void assertError(MvcResult result, int status, String message) throws Exception {
        assertEquals(status, result.getResponse().getStatus(), result.getResponse().getContentAsString());
        assertShape("api-error", API_ERROR, result);
        JsonNode body = readJson(result);
        assertEquals(status, body.path("status").asInt());
        assertEquals(message, body.path("message").asString());
    }

    private MvcResult assertGeneric500(String what, MvcResult result) throws Exception {
        assertEquals(500, result.getResponse().getStatus(), what + " (frozen pre-existing behavior): " + result.getResponse().getContentAsString());
        assertShape(what, API_ERROR, result);
        JsonNode body = readJson(result);
        assertEquals("Internal Server Error", body.path("error").asString());
        assertEquals("Unexpected error", body.path("message").asString(), what + ": the body must stay generic");
        String raw = result.getResponse().getContentAsString();
        for (String leak : List.of("Exception", "jackson", "Jackson", "at com.", "springframework", "org.apache", "Caused by"))
            assertFalse(raw.contains(leak), what + " leaks internals: " + leak);
        return result;
    }

    private void assertShape(String name, String expected, MvcResult result) throws Exception {
        assertShape(name, expected, readJson(result));
    }

    private void assertShape(String name, String expected, JsonNode node) {
        assertEquals(expected, shape(node), "JSON shape of " + name);
    }

    private void assertRaw(MvcResult result, String fragment, String why) throws Exception {
        String raw = result.getResponse().getContentAsString();
        assertTrue(raw.contains(fragment), why + ": expected raw fragment " + fragment + " in " + raw);
    }

    private static List<String> names(JsonNode node) {
        List<String> names = new ArrayList<>();
        node.propertyNames().forEach(names::add);
        names.sort(String::compareTo);
        return names;
    }

    /** Firma estable: claves ordenadas, tipo de cada valor (instant/date/uuid se reconocen por formato) y primer elemento de arreglos. */
    static String shape(JsonNode node) {
        if (node.isObject()) {
            TreeMap<String, String> members = new TreeMap<>();
            node.propertyNames().forEach(name -> members.put(name, shape(node.get(name))));
            return members.entrySet().stream().map(e -> e.getKey() + ":" + e.getValue()).collect(Collectors.joining(",", "{", "}"));
        }
        if (node.isArray()) return node.isEmpty() ? "[]" : "[" + shape(node.get(0)) + "]";
        if (node.isNull()) return "null";
        if (node.isBoolean()) return "bool";
        if (node.isNumber()) return "num";
        String text = node.asString();
        if (INSTANT.matcher(text).matches()) return "instant";
        if (DATE.matcher(text).matches()) return "date";
        if (UUID_TEXT.matcher(text).matches()) return "uuid";
        return "str";
    }
}
