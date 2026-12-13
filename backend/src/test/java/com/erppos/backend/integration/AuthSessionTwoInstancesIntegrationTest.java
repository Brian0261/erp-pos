package com.erppos.backend.integration;

import static com.erppos.backend.integration.SessionTestSupport.session;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;

import com.erppos.backend.BackendApplication;
import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.fasterxml.jackson.databind.ObjectMapper;

/**
 * L1/L2 — consistencia entre DOS contextos Spring independientes (dos instancias reales con servidor HTTP) sobre el
 * mismo PostgreSQL: sin cache positiva, la revocacion confirmada en una instancia se aplica en la siguiente
 * admision de la otra (G1); reinicio, touch simultaneo y limpieza concurrente.
 */
class AuthSessionTwoInstancesIntegrationTest {

    private static ConfigurableApplicationContext instanceA;
    private static ConfigurableApplicationContext instanceB;
    private static JdbcTemplate jdbc;
    private static PasswordEncoder encoder;
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @BeforeAll
    static void startInstances() {
        instanceA = start();
        instanceB = start();
        jdbc = instanceA.getBean(JdbcTemplate.class);
        encoder = instanceA.getBean(PasswordEncoder.class);
    }

    @AfterAll
    static void stopInstances() {
        for (ConfigurableApplicationContext context : new ConfigurableApplicationContext[]{instanceA, instanceB}) {
            if (context != null) {
                context.close();
            }
        }
    }

    private static ConfigurableApplicationContext start() {
        return new SpringApplicationBuilder(BackendApplication.class).run(
                "--server.port=0",
                "--server.address=127.0.0.1",
                "--spring.main.banner-mode=off",
                "--spring.datasource.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.datasource.username=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.datasource.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.url=" + AbstractSessionIntegrationTest.POSTGRES.getJdbcUrl(),
                "--spring.flyway.user=" + AbstractSessionIntegrationTest.POSTGRES.getUsername(),
                "--spring.flyway.password=" + AbstractSessionIntegrationTest.POSTGRES.getPassword(),
                "--spring.flyway.placeholders.harden_default_seed_users=false",
                "--spring.flyway.placeholders.harden_default_seed_users_include_admin=false",
                "--app.security.session.max-sessions-per-window=60",
                "--app.security.session.cleanup.enabled=true");
    }

    @Test
    void sessionIssuedByOneInstanceIsAdmittedByTheOtherAndRevokedEverywhereAfterLogout() throws Exception {
        Synthetic user = newUser();
        String token = login(instanceA, user);
        assertEquals(200, call(instanceA, "GET", "/api/v1/auth/me", token).statusCode());
        assertEquals(200, call(instanceB, "GET", "/api/v1/auth/me", token).statusCode());

        HttpResponse<String> logout = call(instanceA, "POST", "/api/v1/auth/logout", token);
        assertEquals(204, logout.statusCode());
        assertEquals("no-store", logout.headers().firstValue("Cache-Control").orElse(""));
        assertEquals(401, call(instanceB, "GET", "/api/v1/auth/me", token).statusCode(), "G1 across instances");
        assertEquals(401, call(instanceA, "GET", "/api/v1/auth/me", token).statusCode());
        assertEquals(401, call(instanceB, "POST", "/api/v1/auth/logout", token).statusCode(), "repeating logout is not admitted");
    }

    @Test
    void logoutLeavesOtherSessionsOfTheSameUserUntouched() throws Exception {
        Synthetic user = newUser();
        String first = login(instanceA, user);
        String second = login(instanceB, user);
        assertEquals(204, call(instanceA, "POST", "/api/v1/auth/logout", first).statusCode());
        assertEquals(401, call(instanceB, "GET", "/api/v1/auth/me", first).statusCode());
        assertEquals(200, call(instanceA, "GET", "/api/v1/auth/me", second).statusCode());
    }

    @Test
    void passwordChangeAndDeactivationInvalidateEverySessionOnEveryInstance() throws Exception {
        Synthetic user = newUser();
        String a1 = login(instanceA, user);
        String b1 = login(instanceB, user);
        jdbc.update("update users set password_hash=? where id=?", encoder.encode("new-synthetic-password"), user.id());
        assertEquals(401, call(instanceA, "GET", "/api/v1/auth/me", a1).statusCode());
        assertEquals(401, call(instanceB, "GET", "/api/v1/auth/me", b1).statusCode());

        Synthetic other = newUser();
        String token = login(instanceB, other);
        jdbc.update("update users set active=false where id=?", other.id());
        assertEquals(401, call(instanceA, "GET", "/api/v1/auth/me", token).statusCode());
        jdbc.update("update users set active=true where id=?", other.id());
        assertEquals(401, call(instanceB, "GET", "/api/v1/auth/me", token).statusCode(), "reactivation never revives old sessions");
        assertEquals(200, call(instanceA, "GET", "/api/v1/auth/me", login(instanceA, other)).statusCode());
    }

    @Test
    void sessionsSurviveAnInstanceRestart() throws Exception {
        Synthetic user = newUser();
        String token = login(instanceA, user);
        ConfigurableApplicationContext restarted = start();
        try {
            assertEquals(200, call(restarted, "GET", "/api/v1/auth/me", token).statusCode());
        } finally {
            restarted.close();
        }
    }

    @Test
    void twoInstancesTouchingTheSameSessionUpdateItOnce() throws Exception {
        Synthetic user = newUser();
        Instant now = Instant.now().truncatedTo(ChronoUnit.SECONDS);
        UUID session = UUID.randomUUID();
        Instant created = now.minusSeconds(300);
        jdbc.update("insert into auth_sessions(id,user_id,security_version,created_at,last_seen_at,expires_at,credential_hash,binding_id) values(?,?,0,?,?,?,decode(repeat('ab',32),'hex'),gen_random_uuid())",
                session, user.id(), odt(created), odt(now.minusSeconds(120)), odt(created.plusSeconds(3600)));
        AuthSessionStore storeA = instanceA.getBean(AuthSessionStore.class);
        AuthSessionStore storeB = instanceB.getBean(AuthSessionStore.class);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Future<Boolean> a = pool.submit(() -> { go.await(); return storeA.touch(session); });
            Future<Boolean> b = pool.submit(() -> { go.await(); return storeB.touch(session); });
            go.countDown();
            List<Boolean> results = List.of(a.get(10, TimeUnit.SECONDS), b.get(10, TimeUnit.SECONDS));
            assertEquals(1, results.stream().filter(Boolean::booleanValue).count());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void twoInstancesRunningCleanupConcurrentlyDeleteEachRowOnceWithoutErrors() throws Exception {
        Synthetic user = newUser();
        Instant old = Instant.now().truncatedTo(ChronoUnit.SECONDS).minusSeconds(60L * 24 * 3600);
        for (int i = 0; i < 30; i++) {
            jdbc.update("insert into auth_sessions(id,user_id,security_version,created_at,last_seen_at,expires_at,credential_hash,binding_id) values(?,?,0,?,?,?,decode(repeat('ab',32),'hex'),gen_random_uuid())",
                    UUID.randomUUID(), user.id(), odt(old.plusSeconds(i)), odt(old.plusSeconds(i)), odt(old.plusSeconds(i + 3600)));
        }
        Instant cutoff = Instant.now().minusSeconds(30L * 24 * 3600);
        long before = jdbc.queryForObject("select count(*) from auth_sessions where expires_at < ?", Long.class, odt(cutoff));
        AuthSessionStore storeA = instanceA.getBean(AuthSessionStore.class);
        AuthSessionStore storeB = instanceB.getBean(AuthSessionStore.class);
        CountDownLatch go = new CountDownLatch(1);
        ExecutorService pool = Executors.newFixedThreadPool(2);
        try {
            Callable<Integer> drainA = () -> drain(storeA, cutoff, go);
            Callable<Integer> drainB = () -> drain(storeB, cutoff, go);
            Future<Integer> a = pool.submit(drainA);
            Future<Integer> b = pool.submit(drainB);
            go.countDown();
            int total = a.get(30, TimeUnit.SECONDS) + b.get(30, TimeUnit.SECONDS);
            assertEquals(before, total);
            assertTrue(jdbc.queryForObject("select count(*) from auth_sessions where expires_at < ?", Long.class, odt(cutoff)) == 0);
        } finally {
            pool.shutdownNow();
        }
    }

    // ---------- utilidades ----------

    private static int drain(AuthSessionStore store, Instant cutoff, CountDownLatch go) throws Exception {
        go.await();
        int total = 0;
        int deleted;
        do {
            deleted = store.deleteExpiredSessions(cutoff, 5);
            total += deleted;
        } while (deleted > 0);
        return total;
    }

    private record Synthetic(UUID id, String username, String password) {
    }

    private static Synthetic newUser() {
        UUID id = UUID.randomUUID();
        String password = "synthetic-" + UUID.randomUUID();
        jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)",
                id, "s1c2-" + id, "s1c2-" + id + "@synthetic.invalid", encoder.encode(password));
        jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='CAJERO'", id);
        return new Synthetic(id, "s1c2-" + id, password);
    }

    private static String login(ConfigurableApplicationContext instance, Synthetic user) throws Exception {
        HttpResponse<String> response = HTTP.send(HttpRequest.newBuilder(uri(instance, "/api/v1/auth/login"))
                .header("Content-Type", "application/json").header("Origin", SessionTestSupport.ORIGIN)
                .POST(HttpRequest.BodyPublishers.ofString("{\"usernameOrEmail\":\"" + user.username() + "\",\"password\":\"" + user.password() + "\"}"))
                .build(), HttpResponse.BodyHandlers.ofString());
        assertEquals(200, response.statusCode());
        String cookie = response.headers().firstValue("Set-Cookie").orElseThrow();
        var body = JSON.readTree(response.body());
        String token = new SessionTestSupport.Handle(cookie.substring(SessionTestSupport.COOKIE.length() + 1, cookie.indexOf(';')),
                body.path("bindingId").asText(), body.path("csrfToken").asText()).value();
        assertNotNull(token);
        return token;
    }

    private static HttpResponse<String> call(ConfigurableApplicationContext instance, String method, String path, String token) throws Exception {
        return HTTP.send(SessionTestSupport.apply(HttpRequest.newBuilder(uri(instance, path)), token)
                .method(method, HttpRequest.BodyPublishers.noBody()).build(), HttpResponse.BodyHandlers.ofString());
    }

    private static URI uri(ConfigurableApplicationContext instance, String path) {
        return URI.create("http://127.0.0.1:" + instance.getEnvironment().getProperty("local.server.port") + path);
    }

    private static OffsetDateTime odt(Instant instant) {
        return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
    }
}
