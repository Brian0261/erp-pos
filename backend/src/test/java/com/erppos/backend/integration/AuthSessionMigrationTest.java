package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.DriverManager;
import java.util.Map;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.testcontainers.containers.PostgreSQLContainer;
import com.erppos.backend.testcontainers.TestImages;

/** V30 es aditiva: conserva usuarios existentes (version 0), agrega tablas y el trigger sin tocar datos historicos. */
class AuthSessionMigrationTest {

    @Test
    @Timeout(120)
    void v30IsAdditivePreservesExistingUsersAndActivatesTheTrigger() throws Exception {
        try (var postgres = new PostgreSQLContainer<>(TestImages.POSTGRES)) {
            postgres.start();
            var placeholders = Map.of("harden_default_seed_users", "false", "harden_default_seed_users_include_admin", "false");
            Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                    .placeholders(placeholders).target("29").load().migrate();
            try (var connection = DriverManager.getConnection(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
                 var statement = connection.createStatement()) {
                statement.executeUpdate("INSERT INTO users(id,username,email,password_hash,active) VALUES "
                        + "('00000000-0000-0000-0000-0000000000a1','legacy-a','legacy-a@synthetic.invalid','x',true),"
                        + "('00000000-0000-0000-0000-0000000000a2','legacy-b','legacy-b@synthetic.invalid','x',false)");
                long users;
                try (var rows = statement.executeQuery("SELECT COUNT(*) FROM users")) { rows.next(); users = rows.getLong(1); }

                assertEquals(1, Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                        .placeholders(placeholders).target("30").load().migrate().migrationsExecuted);

                try (var rows = statement.executeQuery("SELECT COUNT(*) FROM users WHERE security_version = 0")) {
                    rows.next(); assertEquals(users, rows.getLong(1), "every existing account starts at version 0");
                }
                try (var rows = statement.executeQuery("SELECT is_nullable, column_default FROM information_schema.columns "
                        + "WHERE table_name='users' AND column_name='security_version'")) {
                    assertTrue(rows.next()); assertEquals("NO", rows.getString(1)); assertEquals("0", rows.getString(2));
                }
                for (String table : new String[]{"auth_sessions", "auth_security_events"}) {
                    try (var rows = statement.executeQuery("SELECT COUNT(*) FROM " + table)) { rows.next(); assertEquals(0, rows.getLong(1)); }
                }
                statement.executeUpdate("UPDATE users SET active=true WHERE username='legacy-b'");
                try (var rows = statement.executeQuery("SELECT security_version FROM users WHERE username='legacy-b'")) {
                    rows.next(); assertEquals(1, rows.getLong(1), "trigger is live right after the migration");
                }
                try (var rows = statement.executeQuery("SELECT COUNT(*) FROM flyway_schema_history WHERE version='30' AND success")) {
                    rows.next(); assertEquals(1, rows.getLong(1));
                }
            }
        }
    }
}
