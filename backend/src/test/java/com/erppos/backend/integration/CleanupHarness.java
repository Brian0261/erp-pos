package com.erppos.backend.integration;

import com.erppos.backend.erp.admin.cleanup.adapter.rest.ProductCleanupPreviewController;
import com.erppos.backend.erp.admin.cleanup.application.service.ProductCleanupPreviewApplicationService;
import com.erppos.backend.erp.admin.cleanup.application.usecase.*;
import com.erppos.backend.erp.admin.cleanup.domain.exception.CleanupBusinessRuleException;
import com.erppos.backend.erp.admin.cleanup.domain.port.*;
import com.erppos.backend.erp.admin.cleanup.infrastructure.persistence.*;
import com.erppos.backend.erp.security.application.sensitive.*;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.boot.test.context.*;
import org.springframework.boot.test.autoconfigure.web.servlet.*;
import org.springframework.context.annotation.Import;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.test.context.*;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.bind.annotation.*;
import org.testcontainers.containers.PostgreSQLContainer;
import com.erppos.backend.testcontainers.TestImages;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.sql.DriverManager;
import java.time.Clock;
import java.util.*;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.Collectors;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.junit.jupiter.api.Assertions.*;

/** Explicit opt-in only. No configuration points at a pre-existing database. */
@AutoConfigureMockMvc(print=MockMvcPrint.NONE,printOnlyOnFailure=false)
@TestPropertySource(properties={"app.security.auth.deployment-profile=qa",
        "app.security.auth.sensitive.account-source-limit=200","app.security.auth.sensitive.account-limit=200",
        "app.security.auth.sensitive.source-limit=300"})
@Import(CleanupHarness.Configuration.class)
abstract class CleanupHarness extends HttpFixtureSupport {
    private static final UUID RUN = UUID.randomUUID(), MARKER = UUID.randomUUID();
    private static final PostgreSQLContainer<?> PG = new PostgreSQLContainer<>(TestImages.POSTGRES)
            .withReuse(false).withDatabaseName("cleanup_" + RUN.toString().replace("-",""));
    private static final String SYSTEM;
    private static final AtomicBoolean QUARANTINE = new AtomicBoolean();
    static {
        PG.start();
        try (var c=DriverManager.getConnection(PG.getJdbcUrl(),PG.getUsername(),PG.getPassword());
             var s=c.createStatement()) {
            s.execute("create schema guard");
            s.execute("create table guard.cleanup_origin(run_id uuid primary key, marker uuid not null)");
            try (var insert=c.prepareStatement("insert into guard.cleanup_origin values(?,?)")) {
                insert.setObject(1,RUN);
                insert.setObject(2,MARKER);
                insert.executeUpdate();
            }
            try (var rs=s.executeQuery("select system_identifier from pg_control_system()")) {
                rs.next();
                SYSTEM=rs.getString(1);
            }
        } catch (Exception e) { throw new ExceptionInInitializerError("Cannot establish synthetic database identity"); }
    }

    @DynamicPropertySource
    static void configureDatasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url",PG::getJdbcUrl);
        registry.add("spring.datasource.username",PG::getUsername);
        registry.add("spring.datasource.password",PG::getPassword);
        registry.add("spring.flyway.url",PG::getJdbcUrl);
        registry.add("spring.flyway.user",PG::getUsername);
        registry.add("spring.flyway.password",PG::getPassword);
    }

    @TestConfiguration
    @Import({ProductCleanupPreviewController.class, JdbcProductCleanupPreviewQueryAdapter.class,
            GuardedCleanup.class, Advice.class})
    static class Configuration {
        @org.springframework.context.annotation.Bean
        JdbcProductCleanupExecuteAdapter cleanupAdapter(
                org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate jdbc,
                com.erppos.backend.erp.sales.domain.port.CommercialOperationCoordinationPort coordination) {
            return new JdbcProductCleanupExecuteAdapter(jdbc,coordination,() ->
                    TransactionSynchronizationManager.isActualTransactionActive()
                            && Boolean.TRUE.equals(GRANT.get()) && !QUARANTINE.get());
        }
    }
    private static final ThreadLocal<Boolean> GRANT = new ThreadLocal<>();

    @RestControllerAdvice @TestComponent @Order(-15)
    static class Advice {
        @ExceptionHandler(CleanupBusinessRuleException.class)
        @ResponseStatus(org.springframework.http.HttpStatus.UNPROCESSABLE_ENTITY)
        Map<String,String> reason(CleanupBusinessRuleException ex) { return Map.of("message",ex.getMessage()); }
    }

    @PreAuthorize("hasRole('ADMIN')")
    static class GuardedCleanup implements ProductCleanupExecuteUseCase, ProductCleanupPreviewUseCase {
        private static final List<String> TABLES=List.of("quotes","quote_items","quote_status_history",
                "sale_operations","sale_operation_products","cash_register_sessions","sales","sale_items","sale_payments",
                "electronic_documents","electronic_document_items","electronic_document_attempts","electronic_document_evidence",
                "electronic_document_status_history","billing_xml_files","products","purchase_orders","purchase_order_items",
                "purchase_receipts","purchase_receipt_items","stock_transfers","stock_transfer_items","stock_balances",
                "inventory_movements","warehouses","ecommerce_product_online_profiles","outbox_events");
        // Whole synthetic fixture rather than a subset. An unrelated change can only invalidate a review.
        private static final String STATE = "select " + TABLES.stream().map(t ->
                "(select encode(digest(coalesce(jsonb_agg(to_jsonb(r) order by to_jsonb(r))::text,''),'sha256'),'hex') from "
                        + t + " r)").collect(Collectors.joining(" || "));
        private final JdbcTemplate jdbc;
        private final SensitiveActionVerifier verifier;
        private final AuthSecuritySettings settings;
        private final ProductCleanupPreviewApplicationService rules;
        private final byte[] key = new byte[32];
        private final ObjectMapper json;
        private final Clock clock;

        GuardedCleanup(JdbcTemplate jdbc, SensitiveActionVerifier verifier, AuthSecuritySettings settings,
                       ProductCleanupPreviewQueryPort query, ProductCleanupExecutePort execute, ObjectMapper json, Clock clock) {
            this.jdbc=jdbc; this.verifier=verifier; this.settings=settings; this.json=json; this.clock=clock;
            rules=new ProductCleanupPreviewApplicationService(query,execute);
            new SecureRandom().nextBytes(key);
            attest(false);
        }

        private void attest(boolean tx) {
            if (tx && TransactionSynchronizationManager.isActualTransactionActive())
                jdbc.execute("lock table guard.cleanup_origin in share mode nowait");
            if (QUARANTINE.get() || settings.profile()!=AuthSecuritySettings.Profile.QA || !PG.isRunning()
                    || (tx && !TransactionSynchronizationManager.isActualTransactionActive())
                    || !Boolean.TRUE.equals(jdbc.queryForObject("""
                       select current_database()=? and current_user=? and (select system_identifier::text from pg_control_system())=?
                         and (select count(*) from guard.cleanup_origin where run_id=? and marker=?)=1
                       """,Boolean.class,PG.getDatabaseName(),PG.getUsername(),SYSTEM,RUN,MARKER)))
                throw reject(403,"CLEANUP_NOT_AUTHORIZED");
        }

        private String revision(Actor a, ProductCleanupPreviewCommand cmd, long expiration, String state) {
            try {
                var mac=Mac.getInstance("HmacSHA256");
                mac.init(new SecretKeySpec(key,"HmacSHA256"));
                byte[] payload=json.writeValueAsBytes(List.of("purge-v1",RUN,SYSTEM,a.user(),a.binding(),a.version(),
                        cmd,expiration,state));
                return expiration+"."+HexFormat.of().formatHex(mac.doFinal(payload));
            } catch (GeneralSecurityException | com.fasterxml.jackson.core.JsonProcessingException ex) {
                throw reject(503,"CLEANUP_REVIEW_UNAVAILABLE");
            }
        }

        public Review preview(ProductCleanupPreviewCommand cmd) {
            return verifier.read(true,a -> {
                attest(true);
                String state=jdbc.queryForObject(STATE,String.class);
                var preview=rules.preview(cmd);
                if (!state.equals(jdbc.queryForObject(STATE,String.class))) throw reject(409,"CLEANUP_PREVIEW_STALE");
                return new Review(preview,revision(a,cmd,clock.instant().getEpochSecond()+120,state));
            });
        }

        public ProductCleanupExecuteResult execute(ProductCleanupExecuteCommand cmd, UUID actionId, String revision, String password) {
            if ((cmd.productIds()==null || cmd.productIds().isEmpty()) && (cmd.skus()==null || cmd.skus().isEmpty()))
                throw new CleanupBusinessRuleException("At least one productId or sku is required");
            if (revision==null || !revision.matches("[0-9]{1,12}[.][0-9a-f]{64}")) throw reject(409,"CLEANUP_PREVIEW_STALE");
            long expires=Long.parseLong(revision.substring(0,revision.indexOf('.')));
            var selection=new ProductCleanupPreviewCommand(cmd.productIds()==null ? null : List.copyOf(cmd.productIds()),
                    cmd.skus()==null ? null : List.copyOf(cmd.skus()));
            var frozen=new ProductCleanupExecuteCommand(selection.productIds(),selection.skus(),cmd.confirmationText());
            var action=new SensitiveAction(actionId,Operation.TEST_DATA_PURGED,RUN+":"+revision);
            try {
                return verifier.execute(action,password,check -> {
                    attest(true);
                    ProductCleanupExecuteResult result;
                    try {
                        result=rules.execute(frozen,() -> {
                            // Row locks already held in commercial order. No new child, update or phantom can enter.
                            jdbc.execute("lock table "+String.join(",",TABLES)+" in share row exclusive mode nowait");
                            attest(true);
                            String actual=revision(check.actor(),selection,expires,jdbc.queryForObject(STATE,String.class));
                            if (clock.instant().getEpochSecond()>=expires || !MessageDigest.isEqual(
                                    actual.getBytes(StandardCharsets.US_ASCII),revision.getBytes(StandardCharsets.US_ASCII)))
                                throw reject(409,"CLEANUP_PREVIEW_STALE");
                            check.beforeWrite();
                            GRANT.set(true);
                        });
                    } finally {
                        GRANT.remove();
                    }
                    if (result.deletedProductIds().size()!=result.deletedProducts()
                            || result.deletedSaleIds().size()!=result.deletedSales()
                            || result.deletedPurchaseOrderIds().size()!=result.deletedPurchaseOrders()
                            || result.deletedPurchaseReceiptIds().size()!=result.deletedPurchaseReceipts())
                        throw reject(409,"CLEANUP_PREVIEW_STALE");
                    return new Effect<>(result,result.deletedProducts(),null,null,null,RUN,null);
                });
            } catch (SensitiveFailure failure) {
                if (failure.unknown()) QUARANTINE.set(true);
                throw failure;
            }
        }
    }

    protected ObjectNode confirmedCleanup(String handle, ObjectNode input) throws Exception {
        var selection=input.deepCopy();
        selection.remove("confirmationText");
        var response=mockMvc.perform(post("/api/v1/admin/test-data-cleanup/products/preview")
                .with(SessionTestSupport.session(handle)).contentType("application/json").content(selection.toString()))
                .andReturn().getResponse();
        assertEquals(200,response.getStatus());
        String revision=response.getHeader("X-Cleanup-Revision");
        assertNotNull(revision);
        return input.put("revision",revision).put("actionId",UUID.randomUUID().toString())
                .put("currentPassword",ADMIN_PASSWORD);
    }
}
