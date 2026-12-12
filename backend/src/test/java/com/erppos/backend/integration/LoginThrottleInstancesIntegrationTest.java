package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.UUID;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import com.erppos.backend.BackendApplication;
import com.erppos.backend.erp.security.application.port.LoginThrottleStore;

/**
 * SEC-SESSION-1D (R-2, K5): la contabilidad de intentos es DURABLE y compartida. Dos instancias (contextos Spring con
 * servidor HTTP) sobre el mismo PostgreSQL suman sus intentos; un reinicio no los pierde; rotar la clave HMAC abre una
 * contabilidad nueva (accion de mantenimiento, documentada: no es un desbloqueo operativo); la limpieza solo borra filas
 * vencidas y por lotes acotados. Cuentas, clave y direcciones sinteticas generadas por ejecucion.
 */
class LoginThrottleInstancesIntegrationTest {

    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static ConfigurableApplicationContext instanceA;
    private static ConfigurableApplicationContext instanceB;
    private static JdbcTemplate jdbc;
    private static PasswordEncoder encoder;

    @BeforeAll
    static void startInstances() {
        instanceA = start(null);
        instanceB = start(null);
        jdbc = instanceA.getBean(JdbcTemplate.class);
        encoder = instanceA.getBean(PasswordEncoder.class);
    }

    @AfterAll
    static void stopInstances() {
        for (ConfigurableApplicationContext context : new ConfigurableApplicationContext[] {instanceA, instanceB}) {
            if (context != null) {
                context.close();
            }
        }
    }

    /** {@code key} nulo = la clave sintetica de las pruebas; otro valor = clave distinta (rotacion). */
    private static ConfigurableApplicationContext start(String key) {
        java.util.List<String> args = new java.util.ArrayList<>(java.util.List.of(
                "--server.port=0",
                "--spring.main.banner-mode=off",
                "--spring.datasource.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.datasource.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.flyway.user=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.flyway.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.placeholders.harden_default_seed_users=false",
                "--spring.flyway.placeholders.harden_default_seed_users_include_admin=false",
                "--app.security.session.cleanup.enabled=false",
                "--app.security.auth.throttle.account-source-limit=3",
                "--app.security.auth.throttle.account-limit=5"));
        if (key != null) {
            args.add("--app.security.auth.throttle-key=" + key);
        }
        return new SpringApplicationBuilder(BackendApplication.class).run(args.toArray(String[]::new));
    }

    @Test
    void attemptsAreSharedByTwoInstancesAndSurviveARestart() throws Exception {
        Account account = newAccount();
        assertEquals(401, login(instanceA, account, "wrong").statusCode());
        assertEquals(401, login(instanceB, account, "wrong").statusCode());
        assertEquals(401, login(instanceA, account, "wrong").statusCode());
        // Tres intentos entre dos instancias agotan el limite cuenta+origen (3): ninguna de las dos evalua el cuarto.
        assertEquals(429, login(instanceA, account, account.password()).statusCode());
        assertEquals(429, login(instanceB, account, account.password()).statusCode());

        ConfigurableApplicationContext restarted = start(null);
        try {
            HttpResponse<String> afterRestart = login(restarted, account, account.password());
            assertEquals(429, afterRestart.statusCode(), "the accounting lives in PostgreSQL, not in memory");
            assertTrue(Long.parseLong(afterRestart.headers().firstValue("Retry-After").orElseThrow()) >= 1);
        } finally {
            restarted.close();
        }
    }

    @Test
    void rotatingTheHmacKeyOpensANewAccountingAndTheSameKeyKeepsTheOldOne() throws Exception {
        Account account = newAccount();
        for (int i = 0; i < 3; i++) {
            assertEquals(401, login(instanceA, account, "wrong").statusCode());
        }
        assertEquals(429, login(instanceB, account, account.password()).statusCode());

        byte[] random = new byte[32];
        new SecureRandom().nextBytes(random);
        ConfigurableApplicationContext rotated = start(Base64.getEncoder().encodeToString(random));
        try {
            // Documentado: con otra clave las cubetas son otras. Rotar la clave reinicia la contabilidad (mantenimiento
            // controlado); nunca debe usarse como desbloqueo ni hacerse con trafico de ataque en curso.
            assertEquals(200, login(rotated, account, account.password()).statusCode());
        } finally {
            rotated.close();
        }
        ConfigurableApplicationContext sameKey = start(null);
        try {
            assertEquals(429, login(sameKey, account, account.password()).statusCode(), "the same key keeps the same buckets");
        } finally {
            sameKey.close();
        }
    }

    @Test
    void cleanupRemovesOnlyStaleRowsAndInBoundedBatches() {
        LoginThrottleStore store = instanceA.getBean(LoginThrottleStore.class);
        Instant now = Instant.now();
        int[] stale = {61001, 61002, 61003, 61004, 61005};
        for (int bucket : stale) {
            jdbc.update("insert into auth_login_throttle(scope, bucket, window_start, attempts) values (3, ?, ?, 1)",
                    bucket, odt(now.minus(3, ChronoUnit.HOURS)));
        }
        jdbc.update("insert into auth_login_throttle(scope, bucket, window_start, attempts) values (3, 61006, ?, 1)", odt(now));
        Instant cutoff = now.minus(1, ChronoUnit.HOURS);

        assertEquals(2, store.deleteStale(cutoff, 2), "a batch never deletes more than its bound");
        assertEquals(2, store.deleteStale(cutoff, 2));
        assertEquals(1, store.deleteStale(cutoff, 2));
        assertEquals(0, store.deleteStale(cutoff, 2));
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_login_throttle where scope=3 and bucket between 61001 and 61005", Integer.class));
        assertEquals(1, jdbc.queryForObject("select count(*) from auth_login_throttle where scope=3 and bucket=61006", Integer.class),
                "a row of a window still running is never deleted");
        jdbc.update("delete from auth_login_throttle where scope=3 and bucket=61006");
    }

    private record Account(String username, String password) {
    }

    private static Account newAccount() {
        UUID id = UUID.randomUUID();
        String password = "synthetic-" + UUID.randomUUID();
        jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)",
                id, "s1d-" + id, "s1d-" + id + "@synthetic.invalid", encoder.encode(password));
        jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='CAJERO'", id);
        return new Account("s1d-" + id, password);
    }

    private static HttpResponse<String> login(ConfigurableApplicationContext instance, Account account, String password) throws Exception {
        return HTTP.send(HttpRequest.newBuilder(URI.create("http://localhost:" + instance.getEnvironment().getProperty("local.server.port")
                        + "/api/v1/auth/login"))
                .header("Content-Type", "application/json").header("Origin", SessionTestSupport.ORIGIN)
                .POST(HttpRequest.BodyPublishers.ofString("{\"usernameOrEmail\":\"" + account.username() + "\",\"password\":\"" + password + "\"}"))
                .build(), HttpResponse.BodyHandlers.ofString());
    }

    private static OffsetDateTime odt(Instant instant) {
        return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
    }
}
