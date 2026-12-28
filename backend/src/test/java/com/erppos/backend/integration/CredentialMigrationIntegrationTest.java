package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Map;
import java.util.UUID;

import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.testcontainers.containers.PostgreSQLContainer;
import com.erppos.backend.testcontainers.TestImages;

class CredentialMigrationIntegrationTest {
    @Test
    @Timeout(120)
    void upgradesV32WithoutChangingHistoryAndRollsBackALateFailure() throws Exception {
        try (var pg = new PostgreSQLContainer<>(TestImages.POSTGRES)) {
            pg.start();
            var config = Flyway.configure().dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                    .placeholders(Map.of("harden_default_seed_users", "true", "harden_default_seed_users_include_admin", "true"));
            config.target("32").load().migrate();
            try (var db = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
                 var stmt = db.createStatement()) {
                UUID user = UUID.randomUUID();
                String existing = new BCryptPasswordEncoder(10).encode("Frase anterior sintética " + user);
                try (var insert = db.prepareStatement("insert into users (id, username,email,password_hash) values (?,?,?,?)")) {
                    insert.setObject(1, user);
                    insert.setString(2, "qa-credential-v32");
                    insert.setString(3, "qa-credential-v32@synthetic.invalid");
                    insert.setString(4, existing);
                    assertEquals(1, insert.executeUpdate());
                }
                stmt.execute("create function public.read_credential_intervention(uuid) returns integer language sql as 'select 1'");
                var next = config.target("33").load();
                assertThrows(FlywayException.class, next::migrate);
                assertThrows(SQLException.class, () -> stmt.execute("select * from auth_password_retry"));
                assertThrows(SQLException.class, () -> stmt.execute("select * from auth_credential_intervention"));
                stmt.execute("drop function public.read_credential_intervention(uuid)");
                assertEquals(1, next.migrate().migrationsExecuted);
                next.validate();

                try (var rs = stmt.executeQuery("""
                        select password_hash, security_version from users where username='qa-credential-v32'
                        """)) {
                    assertTrue(rs.next());
                    assertTrue(existing.equals(rs.getString(1)));
                    assertEquals(0, rs.getLong(2));
                    assertFalse(rs.next());
                }
                try (var rs = stmt.executeQuery("""
                        select count(*) from flyway_schema_history where version::int between 1 and 33 and success
                        """)) {
                    assertTrue(rs.next());
                    assertEquals(33, rs.getInt(1));
                }
                assertThrows(SQLException.class, () -> stmt.execute(
                        "insert into auth_password_retry(user_id, failures) values ('" + user + "',100)"));
                stmt.execute("insert into auth_password_retry(user_id) values ('" + user + "')");
                assertThrows(SQLException.class, () -> stmt.execute("""
                        insert into auth_password_attempt(user_id,slot,attempt_id,security_version,reserved_at,expires_at)
                        select user_id,9,gen_random_uuid(),0,now(),now()+interval '10 seconds' from auth_password_retry
                        """));
            }
        }
    }
}
