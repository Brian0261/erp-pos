package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.containers.PostgreSQLContainer;
import com.erppos.backend.testcontainers.TestImages;

import com.erppos.backend.BackendApplication;

/**
 * B5a: contrato de migraciones sobre PostgreSQL 16 desechable (imagen {@code postgres:16-alpine}, la de toda la suite).
 *
 * <ol>
 *   <li>Congela version, tipo, script y CHECKSUM de las 34 migraciones V1..V34 tal como las registra Flyway 11.7.2: una
 *       actualizacion de Flyway/Spring Boot no debe alterar como se calcula un checksum (ya aplicado en produccion).</li>
 *   <li>Una base ya migrada a V34 (como la dejaria el JAR actual) arranca con el codigo bajo prueba sin tocar
 *       {@code flyway_schema_history} y con {@code ddl-auto: validate} de Hibernate satisfecho (contrato para B5b).</li>
 *   <li>Control negativo: un checksum alterado en el historial hace FALLAR el arranque (validacion al migrar activa).</li>
 * </ol>
 * Los checksums esperados son literales de este archivo. Solo datos sinteticos de las migraciones (usuarios seed locales).
 */
@Timeout(240)
class FlywayHistoryContractIntegrationTest {

    private static final Map<String, String> PLACEHOLDERS = Map.of(
            "harden_default_seed_users", "false", "harden_default_seed_users_include_admin", "false");

    /** version|type|script|checksum, orden de instalacion; observado con Flyway 11.7.2 sobre db/migration (V1..V34). */
    private static final List<String> EXPECTED = new ArrayList<>();
    static {
        EXPECTED.add("1|SQL|V1__init_security_schema.sql|938196681");
        EXPECTED.add("2|SQL|V2__seed_initial_admin.sql|1142349541");
        EXPECTED.add("3|SQL|V3__catalog_schema.sql|-313031298");
        EXPECTED.add("4|SQL|V4__seed_catalog_initial_data.sql|1917150917");
        EXPECTED.add("5|SQL|V5__inventory_schema.sql|-229572813");
        EXPECTED.add("6|SQL|V6__seed_inventory_initial_data.sql|-416090827");
        EXPECTED.add("7|SQL|V7__seed_dev_users_non_admin.sql|-2080335429");
        EXPECTED.add("8|SQL|V8__purchases_schema.sql|-852406183");
        EXPECTED.add("9|SQL|V9__sales_pos_schema.sql|581754334");
        EXPECTED.add("10|SQL|V10__quotes_schema.sql|687132573");
        EXPECTED.add("11|SQL|V11__billing_schema.sql|-2017497837");
        EXPECTED.add("12|SQL|V12__outbox_reports_hardening_schema.sql|1179580138");
        EXPECTED.add("13|SQL|V13__cash_register_open_unique.sql|1885403375");
        EXPECTED.add("14|SQL|V14__inventory_initial_stock_unique.sql|1781483626");
        EXPECTED.add("15|SQL|V15__security_seed_users_hardening.sql|-105804012");
        EXPECTED.add("16|SQL|V16__billing_series_active_unique.sql|-1375261371");
        EXPECTED.add("17|SQL|V17__ecommerce_catalog_base_schema.sql|2034174815");
        EXPECTED.add("18|SQL|V18__ecommerce_product_asset_storage_metadata.sql|759877777");
        EXPECTED.add("19|SQL|V19__ecommerce_product_asset_variants.sql|-1246288769");
        EXPECTED.add("20|SQL|V20__ecommerce_responsive_webp_asset_variants.sql|-975642981");
        EXPECTED.add("21|SQL|V21__billing_fiscal_secret_refs.sql|-1078561596");
        EXPECTED.add("22|SQL|V22__billing_lifecycle_hardening.sql|-1108750514");
        EXPECTED.add("23|SQL|V23__billing_fiscal_attempts.sql|-852475297");
        EXPECTED.add("24|SQL|V24__billing_document_evidence.sql|-1191288922");
        EXPECTED.add("25|SQL|V25__billing_series_optimistic_concurrency.sql|-2070983475");
        EXPECTED.add("26|SQL|V26__unit_quantity_policy.sql|-1532691245");
        EXPECTED.add("27|SQL|V27__sale_operation_idempotency.sql|-505409625");
        EXPECTED.add("28|SQL|V28__durable_sale_operation_recovery.sql|-1453159815");
        EXPECTED.add("29|SQL|V29__sale_item_identity_snapshot.sql|-1280149396");
        EXPECTED.add("30|SQL|V30__auth_session_revocation.sql|1481281259");
        EXPECTED.add("31|SQL|V31__opaque_session_credentials.sql|-495004833");
        EXPECTED.add("32|SQL|V32__sensitive_action_controls.sql|570098272");
        EXPECTED.add("33|SQL|V33__credential_controls.sql|-1538103936");
        EXPECTED.add("34|SQL|V34__cash_close_attribution.sql|917849558");
    }

    private static PostgreSQLContainer<?> postgres;
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @BeforeAll
    static void startDatabase() {
        postgres = new PostgreSQLContainer<>(TestImages.POSTGRES);
        postgres.start();
    }

    @AfterAll
    static void stopDatabase() {
        if (postgres != null) postgres.stop();
    }

    private static String url(String database) {
        return "jdbc:postgresql://" + postgres.getHost() + ":" + postgres.getMappedPort(PostgreSQLContainer.POSTGRESQL_PORT) + "/" + database;
    }

    private static void createDatabase(String name) throws Exception {
        try (Connection c = DriverManager.getConnection(url("test"), postgres.getUsername(), postgres.getPassword()); Statement s = c.createStatement()) {
            s.execute("create database " + name);
        }
    }

    private static Flyway flyway(String database) {
        return Flyway.configure().dataSource(url(database), postgres.getUsername(), postgres.getPassword())
                .locations("classpath:db/migration").placeholders(PLACEHOLDERS).load();
    }

    private static List<String> history(String database) throws Exception {
        List<String> rows = new ArrayList<>();
        try (Connection c = DriverManager.getConnection(url(database), postgres.getUsername(), postgres.getPassword()); Statement s = c.createStatement();
             ResultSet rs = s.executeQuery("select version, type, script, checksum, success from flyway_schema_history order by installed_rank")) {
            while (rs.next()) {
                assertTrue(rs.getBoolean("success"), "migration " + rs.getString("version") + " must be recorded as successful");
                rows.add(rs.getString("version") + "|" + rs.getString("type") + "|" + rs.getString("script") + "|" + rs.getInt("checksum"));
            }
        }
        return rows;
    }

    private static ConfigurableApplicationContext boot(String database) {
        return new SpringApplicationBuilder(BackendApplication.class).run(
                "--server.port=0", "--server.address=127.0.0.1", "--spring.main.banner-mode=off",
                "--spring.datasource.url=" + url(database), "--spring.datasource.username=" + postgres.getUsername(),
                "--spring.datasource.password=" + postgres.getPassword(),
                "--spring.flyway.url=" + url(database), "--spring.flyway.user=" + postgres.getUsername(),
                "--spring.flyway.password=" + postgres.getPassword(),
                "--spring.flyway.placeholders.harden_default_seed_users=false",
                "--spring.flyway.placeholders.harden_default_seed_users_include_admin=false");
    }

    @Test
    void theThirtyFourMigrationsKeepTheirVersionScriptAndChecksum() throws Exception {
        createDatabase("b5a_checksums");
        var result = flyway("b5a_checksums").migrate();
        assertEquals(34, result.migrationsExecuted);
        List<String> actual = history("b5a_checksums");
        if (!actual.equals(EXPECTED)) {
            StringBuilder dump = new StringBuilder("Flyway history differs from the frozen contract; full observed history:\n");
            actual.forEach(row -> dump.append("        EXPECTED.add(\"").append(row).append("\");\n"));
            throw new AssertionError(dump.toString());
        }
        assertEquals(34, EXPECTED.size());
        flyway("b5a_checksums").validate();
    }

    @Test
    void anAlreadyMigratedSchemaBootsWithoutTouchingTheHistoryAndSatisfiesHibernateValidation() throws Exception {
        createDatabase("b5a_existing");
        flyway("b5a_existing").migrate();
        List<String> before = history("b5a_existing");
        try (ConfigurableApplicationContext app = boot("b5a_existing")) {
            String port = app.getEnvironment().getProperty("local.server.port");
            HttpResponse<String> health = HTTP.send(HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + "/api/v1/health")).GET().build(),
                    HttpResponse.BodyHandlers.ofString());
            assertEquals(200, health.statusCode());
            assertNotNull(app.getBean(org.flywaydb.core.Flyway.class), "Flyway must remain wired into the application context");
        }
        assertEquals(before, history("b5a_existing"), "booting on an already migrated schema must not rewrite the history");
        assertEquals(34, before.size());
    }

    @Test
    void aTamperedChecksumMakesTheApplicationRefuseToStart() throws Exception {
        createDatabase("b5a_tampered");
        flyway("b5a_tampered").migrate();
        try (Connection c = DriverManager.getConnection(url("b5a_tampered"), postgres.getUsername(), postgres.getPassword()); Statement s = c.createStatement()) {
            assertEquals(1, s.executeUpdate("update flyway_schema_history set checksum = checksum + 1 where version = '17'"));
        }
        Throwable failure = assertThrows(Throwable.class, () -> boot("b5a_tampered").close());
        StringBuilder chain = new StringBuilder();
        for (Throwable t = failure; t != null; t = t.getCause()) chain.append(t.getClass().getSimpleName()).append(": ").append(t.getMessage()).append('\n');
        assertTrue(chain.toString().contains("Validate failed") || chain.toString().contains("checksum"),
                "startup must fail on a checksum mismatch, got:\n" + chain);
    }
}
