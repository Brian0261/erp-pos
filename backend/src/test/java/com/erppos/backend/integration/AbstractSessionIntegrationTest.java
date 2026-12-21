package com.erppos.backend.integration;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.UUID;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.context.annotation.Primary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import com.erppos.backend.testcontainers.TestImages;

import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;

/**
 * Base de las pruebas de sesiones (SEC-SESSION-1C). PostgreSQL 16 propio (no comparte cuota ni filas con el resto de
 * la suite), reloj controlable, cuota real de 60 sesiones/hora, lock_timeout corto y datos sinteticos.
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(AbstractSessionIntegrationTest.SessionTestConfiguration.class)
@TestPropertySource(properties = {
        "spring.flyway.placeholders.harden_default_seed_users=false",
        "spring.flyway.placeholders.harden_default_seed_users_include_admin=false",
        "app.security.session.max-sessions-per-window=60",
        "app.security.session.lock-timeout=PT1S",
        "app.security.session.cleanup.enabled=true"
})
abstract class AbstractSessionIntegrationTest {

    static final PostgreSQLContainer<?> POSTGRES = new PostgreSQLContainer<>(TestImages.POSTGRES);

    static {
        POSTGRES.start();
    }

    @DynamicPropertySource
    static void datasource(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", POSTGRES::getJdbcUrl);
        registry.add("spring.datasource.username", POSTGRES::getUsername);
        registry.add("spring.datasource.password", POSTGRES::getPassword);
        registry.add("spring.flyway.url", POSTGRES::getJdbcUrl);
        registry.add("spring.flyway.user", POSTGRES::getUsername);
        registry.add("spring.flyway.password", POSTGRES::getPassword);
    }

    @TestConfiguration
    static class SessionTestConfiguration {
        @Bean
        @Primary
        MutableClock testClock() {
            return new MutableClock();
        }
    }

    @Autowired protected JdbcTemplate jdbc;
    @Autowired protected AuthSessionStore store;
    @Autowired protected MutableClock clock;
    @Autowired protected SessionSecurityPolicy policy;
    @Autowired protected PasswordEncoder encoder;
    @Autowired protected MockMvc mockMvc;

    @BeforeEach
    void resetClockBefore() {
        clock.resetToSystem();
    }

    @AfterEach
    void resetClockAfter() {
        clock.resetToSystem();
    }

    /** Usuario sintetico con rol CAJERO. Devuelve su UUID. */
    protected UUID newUser(boolean active) {
        UUID id = UUID.randomUUID();
        jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,?)",
                id, "s1c-" + id, "s1c-" + id + "@synthetic.invalid", encoder.encode("synthetic-" + id), active);
        jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='CAJERO'", id);
        return id;
    }

    protected long userVersion(UUID userId) {
        return jdbc.queryForObject("select security_version from users where id=?", Long.class, userId);
    }

    protected void insertSession(UUID id, UUID userId, long version, Instant createdAt, Instant lastSeenAt, Instant expiresAt,
                                 Instant revokedAt) {
        // Sesion con verificador sintetico propio (el esquema exige verificador y vinculacion para toda sesion no revocada).
        byte[] verifier = new byte[32];
        new java.security.SecureRandom().nextBytes(verifier);
        jdbc.update("insert into auth_sessions(id,user_id,security_version,created_at,last_seen_at,expires_at,revoked_at,credential_hash,binding_id) values(?,?,?,?,?,?,?,?,?)",
                id, userId, version, odt(createdAt), odt(lastSeenAt), odt(expiresAt), revokedAt == null ? null : odt(revokedAt),
                verifier, UUID.randomUUID());
    }

    /** Login real de un usuario sintetico creado con {@link #newUser(boolean)}; devuelve el handle {@code cookie|binding|csrf}. */
    protected String loginHandle(UUID user) throws Exception {
        return SessionTestSupport.login(mockMvc, "s1c-" + user, "synthetic-" + user);
    }

    /** Sesion valida creada "ahora" segun el reloj de prueba. */
    protected UUID liveSession(UUID userId, long version) {
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        UUID id = UUID.randomUUID();
        insertSession(id, userId, version, now, now, now.plus(policy.absoluteTtl()), null);
        return id;
    }

    protected Instant lastSeen(UUID sessionId) {
        return jdbc.queryForObject("select last_seen_at from auth_sessions where id=?", OffsetDateTime.class, sessionId).toInstant();
    }

    protected static OffsetDateTime odt(Instant instant) {
        return OffsetDateTime.ofInstant(instant, ZoneOffset.UTC);
    }

    /** Conexion independiente (autocommit apagado) para sostener locks/transacciones de forma controlada. */
    protected Connection rawConnection() throws SQLException {
        Connection connection = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        connection.setAutoCommit(false);
        return connection;
    }

    /** Espera (con plazo) a que al menos {@code count} sesiones de la BD esten bloqueadas esperando un lock. */
    protected void awaitBlockedBackends(int count) throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (System.nanoTime() < deadline) {
            Integer blocked = jdbc.queryForObject(
                    "select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'",
                    Integer.class);
            if (blocked != null && blocked >= count) {
                return;
            }
            java.util.concurrent.locks.LockSupport.parkNanos(Duration.ofMillis(10).toNanos());
        }
        throw new AssertionError("expected " + count + " backends blocked on a lock");
    }
}
