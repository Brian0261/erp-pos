package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import com.erppos.backend.erp.billing.application.service.FiscalIssuanceGate;
import com.erppos.backend.erp.billing.application.usecase.CreateElectronicDocumentFromSaleCommand;
import com.erppos.backend.erp.billing.application.usecase.ElectronicDocumentUseCase;
import com.erppos.backend.erp.billing.domain.exception.FiscalIssuanceDisabledException;
import com.erppos.backend.erp.billing.domain.model.ElectronicDocumentType;
import com.erppos.backend.erp.billing.domain.model.FiscalIssuanceMode;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.webmvc.test.autoconfigure.MockMvcPrint;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.reset;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

/**
 * COMM-RECOVERY-2 B1 sobre PostgreSQL 16 real. La suite arranca con el perfil de despliegue {@code local} (simulacion
 * disponible, como el resto de suites historicas) y el modo DISABLED se fuerza sobre la unica compuerta de produccion: asi se
 * prueba el cableado real (controladores, decorador, preparacion y checkout durable) sin reproducir el arranque productivo,
 * cuya resolucion de perfil se acredita en {@code FiscalIssuanceGateTest}.
 */
@AutoConfigureMockMvc(print = MockMvcPrint.NONE)
@DirtiesContext(classMode = DirtiesContext.ClassMode.AFTER_CLASS)
@Timeout(60)
class FiscalIssuanceIsolationIntegrationTest extends AbstractHttpIntegrationTest {
    @Autowired JdbcTemplate jdbc;
    @Autowired PlatformTransactionManager transactions;
    @Autowired ElectronicDocumentUseCase documents;
    @MockitoSpyBean FiscalIssuanceGate gate;

    record Fixture(String token, long cash, long warehouse, long product) {}
    private final List<Long> ownedSeries = new ArrayList<>();

    @AfterEach void release() {
        reset(gate);
        for (long id : ownedSeries) jdbc.update("update billing_series set active=false where id=?", id);
        ownedSeries.clear();
        jdbc.update("delete from billing_series where series like 'ZB%' and environment='BETA' and not exists (select 1 from electronic_documents d where d.billing_series_id=billing_series.id)");
    }

    private void disable() { doReturn(FiscalIssuanceMode.DISABLED).when(gate).mode(); }

    // ---- B1 / direct fiscal mutations -------------------------------------------------------------------------------

    @Test void disabledModeRejectsEveryDirectFiscalMutationWithoutEffectsAndKeepsHistoricalReads() throws Exception {
        Fixture f = fixture(); long receipt = series("RECEIPT"), beta = betaSeries();
        long sale1 = completeSale(f, "TICKET", 0), sale2 = completeSale(f, "TICKET", 0);
        MvcResult created = post(f.token(), "/api/v1/billing/documents/from-sale/" + sale1, documentBody("RECEIPT", receipt));
        assertEquals(201, created.getResponse().getStatus());
        long doc = readJson(created).path("id").asLong();
        assertEquals("DRAFT", readJson(created).path("status").asString());

        disable();
        var before = fiscal(receipt);
        String createBody = documentBody("RECEIPT", receipt).toString();
        for (String token : List.of(f.token(), login(SUPERVISOR_EMAIL, SUPERVISOR_PASSWORD), login(CAJERO_EMAIL, CAJERO_PASSWORD))) {
            assertDisabled(postRaw(token, "/api/v1/billing/documents/from-sale/" + sale2, createBody));
        }
        assertDisabled(post(f.token(), "/api/v1/billing/documents/from-sale/" + sale2, documentBody("RECEIPT", beta)));
        assertDisabled(post(f.token(), "/api/v1/billing/documents/from-sale/" + sale1, documentBody("RECEIPT", receipt))); // replay too
        assertDisabled(post(f.token(), "/api/v1/billing/documents/" + doc + "/generate-xml", null));
        assertDisabled(post(f.token(), "/api/v1/billing/documents/" + doc + "/sign", null));
        assertDisabled(post(f.token(), "/api/v1/billing/documents/" + doc + "/send", null));
        assertDisabled(post(login(SUPERVISOR_EMAIL, SUPERVISOR_PASSWORD), "/api/v1/billing/documents/" + doc + "/send", null));
        assertEquals(before, fiscal(receipt), "A rejected fiscal mutation must create no document, correlative, history, XML, attempt or evidence");
        assertEquals("DRAFT", jdbc.queryForObject("select status from electronic_documents where id=?", String.class, doc));
        assertEquals(0, jdbc.queryForObject("select count(*) from electronic_documents where sale_id=?", Integer.class, sale2));

        // Authorization still comes first and authorized historical reads are untouched.
        String warehouse = login(ALMACENERO_EMAIL, ALMACENERO_PASSWORD);
        assertEquals(403, post(warehouse, "/api/v1/billing/documents/" + doc + "/send", null).getResponse().getStatus());
        assertEquals(200, getJson(f.token(), "/api/v1/billing/documents/" + doc).getResponse().getStatus());
        assertEquals(200, getJson(f.token(), "/api/v1/billing/documents/" + doc + "/history").getResponse().getStatus());
        assertEquals(200, getJson(f.token(), "/api/v1/billing/documents").getResponse().getStatus());

        // Service-level invocation is independent of the REST adapter.
        assertThrows(FiscalIssuanceDisabledException.class, () -> documents.createFromSale(sale2,
                new CreateElectronicDocumentFromSaleCommand(ElectronicDocumentType.RECEIPT, receipt, null, null)));
        assertThrows(FiscalIssuanceDisabledException.class, () -> documents.generateXml(doc));
        assertThrows(FiscalIssuanceDisabledException.class, () -> documents.sign(doc));
        assertThrows(FiscalIssuanceDisabledException.class, () -> documents.send(doc));
        assertThrows(FiscalIssuanceDisabledException.class, () -> documents.retrySend(doc));
        assertEquals(before, fiscal(receipt));

        // Restoring the capability (a local/qa deployment) leaves the same document fully operable: nothing was damaged.
        reset(gate);
        assertEquals(200, post(f.token(), "/api/v1/billing/documents/" + doc + "/generate-xml", null).getResponse().getStatus());
        assertEquals("GENERATED", jdbc.queryForObject("select status from electronic_documents where id=?", String.class, doc));
    }

    @Test void issuanceStatusIsReadableByCommercialRolesOnlyAndReflectsTheGate() throws Exception {
        for (String[] user : List.of(new String[]{ADMIN_EMAIL, ADMIN_PASSWORD}, new String[]{SUPERVISOR_EMAIL, SUPERVISOR_PASSWORD},
                new String[]{CAJERO_EMAIL, CAJERO_PASSWORD})) {
            MvcResult local = getJson(login(user[0], user[1]), "/api/v1/billing/issuance-status");
            assertEquals(200, local.getResponse().getStatus());
            assertEquals("no-store", local.getResponse().getHeader(HttpHeaders.CACHE_CONTROL));
            assertEquals("SIMULATION", readJson(local).path("mode").asString());
        }
        disable();
        MvcResult off = getJson(login(CAJERO_EMAIL, CAJERO_PASSWORD), "/api/v1/billing/issuance-status");
        assertEquals("DISABLED", readJson(off).path("mode").asString());
        assertEquals(1, readJson(off).size(), "Only the mode is exposed");
        assertEquals(403, getJson(login(ALMACENERO_EMAIL, ALMACENERO_PASSWORD), "/api/v1/billing/issuance-status").getResponse().getStatus());
        assertEquals(401, mockMvc.perform(get("/api/v1/billing/issuance-status")).andReturn().getResponse().getStatus());
    }

    // ---- B1 / durable preparation ----------------------------------------------------------------------------------

    @Test void preparationRejectsOnlyNewFiscalIntentsAsNotStoredAndPreservesReplayConflictAndTicket() throws Exception {
        Fixture f = fixture(); long receipt = series("RECEIPT");
        ObjectNode previous = saleCommand(f), fiscalPrepared = prepareBody(previous, "RECEIPT", receipt, "Synthetic buyer");
        assertEquals(201, post(f.token(), "/api/v1/sales/operations", fiscalPrepared).getResponse().getStatus()); // prepared while allowed
        var stored = operation(previous);

        disable();
        var effects = effects(f);
        // 1. A brand-new fiscal intent: definitive, certified NOT_STORED, nothing written.
        ObjectNode fresh = saleCommand(f);
        MvcResult rejected = post(f.token(), "/api/v1/sales/operations", prepareBody(fresh, "RECEIPT", receipt, "Synthetic buyer"));
        assertEquals(422, rejected.getResponse().getStatus());
        assertEquals("no-store", rejected.getResponse().getHeader(HttpHeaders.CACHE_CONTROL));
        JsonNode proof = readJson(rejected);
        assertEquals("OPERATION_PREPARATION_REJECTED", proof.path("code").asString());
        assertEquals("NOT_STORED", proof.path("outcome").asString());
        assertEquals("COMMAND_INVALID", proof.path("reasonCode").asString());
        assertEquals(0, countOperation(fresh));
        assertEquals(effects, effects(f));

        // 2. The identical, already durable fiscal preparation is replayed as stored, never reported as NOT_STORED.
        MvcResult replay = post(f.token(), "/api/v1/sales/operations", fiscalPrepared);
        assertEquals(201, replay.getResponse().getStatus());
        assertEquals("PREPARED", readJson(replay).path("state").asString());
        assertEquals(stored, operation(previous));

        // 3. A different content under that identity still conflicts, with the existing contract.
        MvcResult mismatch = post(f.token(), "/api/v1/sales/operations", prepareBody(previous, "RECEIPT", receipt, "Different buyer"));
        assertEquals(409, mismatch.getResponse().getStatus());
        assertEquals("OPERATION_CONTENT_MISMATCH", readJson(mismatch).path("code").asString());
        assertEquals(stored, operation(previous));

        // 4. TICKET keeps working and so does the quote conversion.
        ObjectNode ticket = saleCommand(f);
        assertEquals(201, post(f.token(), "/api/v1/sales/operations", prepareBody(ticket, "TICKET", 0, null)).getResponse().getStatus());
        assertEquals(201, post(f.token(), "/api/v1/sales", ticket).getResponse().getStatus());
        long quote = quote(f);
        ObjectNode conversion = conversion(f, quote);
        assertEquals(201, post(f.token(), "/api/v1/sales/operations", quotePreparation(quote, conversion)).getResponse().getStatus());
        MvcResult converted = post(f.token(), "/api/v1/quotes/" + quote + "/convert-to-sale", conversion);
        assertEquals(200, converted.getResponse().getStatus());
        assertEquals("CONVERTED", readJson(converted).path("status").asString());
        assertEquals(2, ((Number) effects(f).get("sales")).intValue(), "The ticket sale and the converted quote are real commercial sales");
    }

    @Test void previouslyPreparedFiscalOperationIsNotExecutableButStaysIntactAndCancellable() throws Exception {
        Fixture f = fixture(); long receipt = series("RECEIPT");
        ObjectNode command = saleCommand(f);
        assertEquals(201, post(f.token(), "/api/v1/sales/operations", prepareBody(command, "RECEIPT", receipt, "Synthetic buyer")).getResponse().getStatus());
        var stored = operation(command);
        long numberBefore = number(receipt);

        disable();
        var effects = effects(f);
        MvcResult refused = post(f.token(), "/api/v1/sales", command);
        assertEquals(409, refused.getResponse().getStatus());
        assertEquals("FISCAL_ISSUANCE_DISABLED", readJson(refused).path("code").asString());
        assertEquals("no-store", refused.getResponse().getHeader(HttpHeaders.CACHE_CONTROL));
        assertEquals(effects, effects(f), "No sale, payment, stock movement or cash effect");
        assertEquals(stored, operation(command), "State, snapshot, fingerprints and intent are untouched");
        assertEquals("PREPARED", stored.get("state"));
        assertEquals(numberBefore, number(receipt));
        MvcResult read = getJson(f.token(), "/api/v1/sales/operations/" + command.path("operationId").asString());
        assertEquals("PREPARED", readJson(read).path("state").asString());

        // The cashier may only cancel it; cancellation is the existing explicit action and has no commercial effect.
        MvcResult cancelled = post(f.token(), "/api/v1/sales/operations/" + command.path("operationId").asString() + "/cancel", null);
        assertEquals(200, cancelled.getResponse().getStatus());
        assertEquals("CANCELLED", readJson(cancelled).path("state").asString());
        assertEquals(effects, effects(f));
    }

    @Test void restoredCapabilityExecutesTheUntouchedPreparationExactlyOnce() throws Exception {
        Fixture f = fixture(); long receipt = series("RECEIPT");
        ObjectNode command = saleCommand(f);
        assertEquals(201, post(f.token(), "/api/v1/sales/operations", prepareBody(command, "RECEIPT", receipt, "Synthetic buyer")).getResponse().getStatus());
        disable();
        assertEquals(409, post(f.token(), "/api/v1/sales", command).getResponse().getStatus());
        reset(gate);
        MvcResult done = post(f.token(), "/api/v1/sales", command);
        assertEquals(201, done.getResponse().getStatus());
        assertEquals(1, ((Number) effects(f).get("sales")).intValue());
        assertEquals(readJson(done).path("id").asLong(), readJson(post(f.token(), "/api/v1/sales", command)).path("id").asLong());
        assertEquals(1, ((Number) effects(f).get("sales")).intValue());
    }

    @Test void completedFiscalSalesAreReplayedAndStillReadableWhenTheCapabilityIsDisabled() throws Exception {
        Fixture f = fixture(); long receipt = series("RECEIPT");
        ObjectNode command = saleCommand(f);
        assertEquals(201, post(f.token(), "/api/v1/sales/operations", prepareBody(command, "RECEIPT", receipt, "Synthetic buyer")).getResponse().getStatus());
        MvcResult done = post(f.token(), "/api/v1/sales", command);
        assertEquals(201, done.getResponse().getStatus());
        long sale = readJson(done).path("id").asLong();
        var committed = effects(f);

        disable();
        MvcResult replay = post(f.token(), "/api/v1/sales", command);
        assertEquals(201, replay.getResponse().getStatus());
        assertEquals(sale, readJson(replay).path("id").asLong());
        assertEquals(committed, effects(f), "A completed sale is never executed again");
        MvcResult detail = getJson(f.token(), "/api/v1/sales/operations/" + command.path("operationId").asString());
        assertEquals("COMPLETED", readJson(detail).path("state").asString());
        assertEquals(sale, readJson(detail).path("saleId").asLong());
        assertEquals(200, getJson(f.token(), "/api/v1/sales/" + sale).getResponse().getStatus());
    }

    // ---- helpers ---------------------------------------------------------------------------------------------------

    private void assertDisabled(MvcResult result) throws Exception {
        assertEquals(409, result.getResponse().getStatus());
        assertEquals("FISCAL_ISSUANCE_DISABLED", readJson(result).path("code").asString());
        assertEquals("no-store", result.getResponse().getHeader(HttpHeaders.CACHE_CONTROL));
    }

    private Fixture fixture() throws Exception {
        String token = login(ADMIN_EMAIL, ADMIN_PASSWORD), suffix = "FI" + UUID.randomUUID().toString().replace("-", "").substring(0, 8);
        long category = createCategory(token, suffix), unit = createUnit(token, suffix), warehouse = createWarehouse(token, suffix);
        long product = createProduct(token, category, unit, suffix, BigDecimal.TEN);
        registerInitialStock(token, product, warehouse, BigDecimal.valueOf(40), "Synthetic fiscal isolation");
        return new Fixture(token, openCash(token, BigDecimal.ZERO, suffix), warehouse, product);
    }

    private ObjectNode saleCommand(Fixture f) {
        ObjectNode body = objectMapper.createObjectNode().put("warehouseId", f.warehouse()).put("operationId", UUID.randomUUID().toString()).put("confirmedTotal", 10);
        body.putArray("items").addObject().put("productId", f.product()).put("quantity", 1).put("discountAmount", 0).put("confirmedUnitPrice", 10);
        body.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 10);
        return body;
    }

    private ObjectNode prepareBody(ObjectNode command, String type, long series, String buyer) {
        ObjectNode body = objectMapper.createObjectNode().put("protocolVersion", 1).put("origin", "POS").put("operationId", command.path("operationId").asString());
        body.set("command", command.deepCopy());
        ObjectNode intent = body.putObject("receiptIntent").put("receiptType", type);
        if (type.equals("TICKET")) intent.putNull("payload");
        else intent.putObject("payload").put("documentType", type).put("billingSeriesId", series).put("customerName", buyer).put("customerDocument", "12345678");
        return body;
    }

    private long completeSale(Fixture f, String type, long series) throws Exception {
        ObjectNode command = saleCommand(f);
        assertEquals(201, post(f.token(), "/api/v1/sales/operations", prepareBody(command, type, series, null)).getResponse().getStatus());
        MvcResult done = post(f.token(), "/api/v1/sales", command);
        assertEquals(201, done.getResponse().getStatus());
        return readJson(done).path("id").asLong();
    }

    private ObjectNode documentBody(String type, long series) {
        return objectMapper.createObjectNode().put("documentType", type).put("billingSeriesId", series);
    }

    private MvcResult post(String token, String path, ObjectNode body) throws Exception {
        return postRaw(token, path, body == null ? null : body.toString());
    }

    private MvcResult postRaw(String token, String path, String body) throws Exception {
        var request = org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post(path).with(session(token));
        if (body != null) request.contentType(MediaType.APPLICATION_JSON).content(body);
        return mockMvc.perform(request).andReturn();
    }

    private MvcResult getJson(String token, String path) throws Exception {
        return mockMvc.perform(get(path).with(session(token))).andReturn();
    }

    private int countOperation(ObjectNode command) {
        return jdbc.queryForObject("select count(*) from sale_operations where operation_id=?", Integer.class, UUID.fromString(command.path("operationId").asString()));
    }

    private Map<String, Object> operation(ObjectNode command) {
        return jdbc.queryForMap("select * from sale_operations where operation_id=?", UUID.fromString(command.path("operationId").asString()));
    }

    private Map<String, Object> effects(Fixture f) {
        return jdbc.queryForMap("""
                select (select count(*) from sales where cash_register_session_id=?) sales,
                (select count(*) from sale_items i join sales s on s.id=i.sale_id where s.cash_register_session_id=?) items,
                (select count(*) from sale_payments p join sales s on s.id=p.sale_id where s.cash_register_session_id=?) payments,
                (select count(*) from inventory_movements where warehouse_id=?) movements,
                (select sum(quantity) from stock_balances where warehouse_id=?) stock
                """, f.cash(), f.cash(), f.cash(), f.warehouse(), f.warehouse());
    }

    private Map<String, Object> fiscal(long series) {
        return jdbc.queryForMap("""
                select (select count(*) from electronic_documents) documents,
                (select count(*) from electronic_document_items) items,
                (select count(*) from electronic_document_status_history) history,
                (select count(*) from billing_xml_files) xml,
                (select count(*) from electronic_document_attempts) attempts,
                (select count(*) from electronic_document_evidence) evidence,
                (select current_number from billing_series where id=?) correlative
                """, series);
    }

    private long number(long series) { return jdbc.queryForObject("select current_number from billing_series where id=?", Long.class, series); }

    private long series(String type) {
        if (jdbc.queryForObject("select count(*) from company_billing_profile where environment='LOCAL' and active", Integer.class) == 0)
            jdbc.update("insert into company_billing_profile(ruc,legal_name,fiscal_address,environment,active,created_by,updated_by) values('20123456789','Synthetic fiscal isolation','Synthetic address','LOCAL',true,'qa','qa')");
        var existing = jdbc.queryForList("select id from billing_series where environment='LOCAL' and document_type=? and active order by id", Long.class, type);
        if (!existing.isEmpty()) return existing.get(0);
        String series = SyntheticBillingSeries.nextFree(jdbc, type, "LOCAL");
        long id = jdbc.queryForObject("insert into billing_series(document_type,series,current_number,environment,active,created_by,updated_by) values(?,?,1,'LOCAL',true,'qa','qa') returning id", Long.class, type, series);
        ownedSeries.add(id);
        return id;
    }

    @Test void syntheticSeriesNeverReuseTheNameOfAnInactiveOne() {
        // Todos los nombres ocupados por series INACTIVAS salvo uno: el generador aleatorio anterior chocaba con el indice unico.
        new TransactionTemplate(transactions).executeWithoutResult(status -> {
            jdbc.update("update billing_series set active=false where environment='LOCAL' and document_type='RECEIPT'");
            String free = SyntheticBillingSeries.nextFree(jdbc, "RECEIPT", "LOCAL");
            jdbc.update("""
                    insert into billing_series(document_type,series,current_number,environment,active,created_by,updated_by)
                    select 'RECEIPT','B'||lpad(upper(to_hex(n)),3,'0'),1,'LOCAL',false,'qa','qa' from generate_series(0,4095) n
                     where 'B'||lpad(upper(to_hex(n)),3,'0')<>? on conflict do nothing""", free);
            long id = series("RECEIPT");
            assertEquals(free, jdbc.queryForObject("select series from billing_series where id=? and active", String.class, id));
            assertEquals(id, series("RECEIPT"), "An active series is reused, never duplicated");
            jdbc.update("update billing_series set active=false where id=?", id);
            assertThrows(IllegalStateException.class, () -> series("RECEIPT"));
            ownedSeries.clear();
            status.setRollbackOnly();
        });
    }

    /** A series configured for the BETA fiscal environment: it must not reactivate the integrated issuance. */
    private long betaSeries() {
        String series = "ZB" + UUID.randomUUID().toString().replace("-", "").substring(0, 2).toUpperCase();
        return jdbc.queryForObject("insert into billing_series(document_type,series,current_number,environment,active,created_by,updated_by) values('RECEIPT',?,1,'BETA',true,'qa','qa') returning id", Long.class, series);
    }

    private long quote(Fixture f) throws Exception {
        ObjectNode body = objectMapper.createObjectNode().put("customerName", "Synthetic fiscal isolation").put("expiresAt", LocalDate.now().plusDays(1).toString());
        body.putArray("items").addObject().put("productId", f.product()).put("quantity", 1).put("discountAmount", 0);
        MvcResult response = post(f.token(), "/api/v1/quotes", body);
        assertEquals(201, response.getResponse().getStatus());
        return readJson(response).path("id").asLong();
    }

    private ObjectNode conversion(Fixture f, long quote) {
        ObjectNode command = objectMapper.createObjectNode().put("warehouseId", f.warehouse());
        command.putArray("payments").addObject().put("paymentMethod", "CASH").put("amount", 10);
        confirmQuotePayload(quote, command);
        return command;
    }

    private ObjectNode quotePreparation(long quote, ObjectNode command) {
        ObjectNode request = objectMapper.createObjectNode().put("protocolVersion", 1).put("origin", "QUOTE")
                .put("operationId", command.path("operationId").asString()).put("quoteId", quote);
        request.set("quoteCommand", command.deepCopy());
        request.putNull("receiptIntent");
        return request;
    }
}
