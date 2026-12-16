package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.UUID;

import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.TestInstance;

@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class CredentialMaintenanceIntegrationTest extends AbstractSessionIntegrationTest {
    private static final String APPROVER = "credential_qa_approver";
    private static final String OPERATOR = "credential_qa_operator";
    private static final String EMERGENCY = "credential_qa_emergency";
    private static final String WEB = "credential_qa_web";

    @BeforeAll
    void nominalRoles() throws SQLException {
        try (var db = admin(); var stmt = db.createStatement()) {
            stmt.execute("""
                    CREATE ROLE credential_qa_approver LOGIN;
                    CREATE ROLE credential_qa_operator LOGIN;
                    CREATE ROLE credential_qa_emergency LOGIN;
                    CREATE ROLE credential_qa_web LOGIN;
                    GRANT inktoy_credential_approver, inktoy_credential_emergency TO credential_qa_approver;
                    GRANT inktoy_credential_operator TO credential_qa_operator, credential_qa_emergency;
                    GRANT inktoy_credential_emergency TO credential_qa_emergency
                    """);
        }
    }

    @Test
    void provisionedAccountHasNewIdentityAndAuditedOneTimeAuthorization() throws SQLException {
        UUID user = UUID.randomUUID();
        UUID intervention = UUID.randomUUID();
        String username = "credential-qa-" + user;
        String email = username + "@synthetic.invalid";
        approve(intervention, "CREATE", user, OPERATOR, username, email, "CAJERO", false);
        String hash = encoder.encode("Clave de alta sintética " + user);
        assertDenied("42501", () -> apply(WEB, intervention, user, "CREATE", hash));
        assertDenied("42501", () -> apply(OPERATOR, intervention, UUID.randomUUID(), "CREATE", hash));
        assertDenied("42501", () -> apply(OPERATOR, intervention, user, "RESET", hash));
        assertEquals(0L, apply(OPERATOR, intervention, user, "CREATE", hash));
        assertDenied("42501", () -> apply(OPERATOR, intervention, user, "CREATE", hash));
        assertEquals(OPERATOR, jdbc.queryForObject("""
                select db_role from auth_security_events where user_id=? and event_type='ACCOUNT_CREATED' and actor_ref=?
                """, String.class, user, intervention.toString()));
        assertTrue(jdbc.queryForObject("""
                select consumed_at is not null and approved_operator=? and approved_by=?
                from auth_credential_intervention where intervention_id=?
                """, Boolean.class, OPERATOR, APPROVER, intervention));
        try (var db = as(OPERATOR); var statement = db.prepareStatement("update public.users set active=false where id=?")) {
            statement.setObject(1, user);
            assertDenied("42501", statement::executeUpdate);
        }
    }

    @Test
    void resetDeniesExpiredOrElevatedTargetThenEmergencyRevokesAndClearsFactor() throws Exception {
        UUID user = UUID.randomUUID();
        String username = "credential-qa-" + user;
        String previous = "Primera frase sintética " + user;
        jdbc.update("insert into users(id,username,email,password_hash) values(?,?,?,?)",
                user, username, username + "@synthetic.invalid", encoder.encode(previous));
        UUID expired = UUID.randomUUID();
        approve(expired, "RESET", user, OPERATOR, null, null, null, false);
        jdbc.update("""
                update auth_credential_intervention set approved_at=clock_timestamp()-interval '2 minutes',
                       expires_at=clock_timestamp()-interval '1 minute' where intervention_id=?
                """, expired);
        assertDenied("42501", () -> apply(OPERATOR, expired, user, "RESET", encoder.encode("Otra frase sintética " + user)));

        UUID ordinary = UUID.randomUUID();
        approve(ordinary, "RESET", user, OPERATOR, null, null, null, false);
        jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='ADMIN'", user);
        String next = "Frase nueva para emergencia " + user;
        String hash = encoder.encode(next);
        assertDenied("42501", () -> apply(OPERATOR, ordinary, user, "RESET", hash));
        assertEquals(0L, jdbc.queryForObject("select security_version from users where id=?", Long.class, user));
        jdbc.update("insert into auth_password_retry(user_id,failures,suspended_at) values (?,100,clock_timestamp())", user);

        UUID emergency = UUID.randomUUID();
        approve(emergency, "RESET", user, EMERGENCY, null, null, null, true);
        assertEquals(1L, apply(EMERGENCY, emergency, user, "RESET", hash));
        assertFalse(jdbc.queryForObject("select exists(select 1 from auth_password_retry where user_id=?)",
                Boolean.class, user));
        assertTrue(encoder.matches(next, jdbc.queryForObject("select password_hash from users where id=?", String.class, user)));
        assertEquals(1L, jdbc.queryForObject("""
                select count(*) from auth_security_events where user_id=? and event_type='PASSWORD_CHANGED'
                and previous_version=0 and new_version=1 and actor_ref=?
                """, Long.class, user, emergency.toString()));
    }

    @Test
    void emergencyRestoresEveryAdministratorInTheSyntheticRecoverySet() throws Exception {
        var administrators = java.util.List.of(newUser(true), newUser(true));
        for (UUID user : administrators) {
            jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='ADMIN'", user);
            jdbc.update("insert into auth_password_retry(user_id,failures,suspended_at) values (?,100,clock_timestamp())", user);
        }
        assertEquals(2, jdbc.queryForObject(
                "select count(*) from auth_password_retry where user_id in (?,?) and suspended_at is not null",
                Integer.class, administrators.get(0), administrators.get(1)));

        for (UUID user : administrators) {
            UUID intervention = UUID.randomUUID();
            String replacement = "Frase nueva de recuperación " + user;
            approve(intervention, "RESET", user, EMERGENCY, null, null, null, true);
            assertEquals(1L, apply(EMERGENCY, intervention, user, "RESET", encoder.encode(replacement)));
            assertTrue(encoder.matches(replacement,
                    jdbc.queryForObject("select password_hash from users where id=?", String.class, user)));
            assertEquals(1, jdbc.queryForObject("""
                    select count(*) from auth_security_events
                        where user_id=? and event_type='PASSWORD_CHANGED' and actor_ref=?
                    """, Integer.class, user, intervention.toString()));
        }
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_password_retry where user_id in (?,?)",
                Integer.class, administrators.get(0), administrators.get(1)));
    }

    private static Connection admin() throws SQLException {
        return DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
    }

    private static Connection as(String role) throws SQLException {
        // Only constants belonging to the disposable test database reach this entry point.
        Connection db = admin();
        try (var stmt = db.createStatement()) {
            stmt.execute("set log_parameter_max_length=0; set log_parameter_max_length_on_error=0");
            stmt.execute("set session authorization " + role);
            return db;
        } catch (SQLException ex) {
            db.close();
            throw ex;
        }
    }

    private static void approve(UUID intervention, String operation, UUID user, String operator, String username,
                                String email, String role, boolean privileged) throws SQLException {
        try (var db = as(APPROVER); var stmt = db.prepareStatement(
                "select public.approve_credential_intervention(?,?,?,?::name,?,?,?,?,?)")) {
            stmt.setObject(1, intervention);
            stmt.setString(2, operation);
            stmt.setObject(3, user);
            stmt.setString(4, operator);
            stmt.setInt(5, 10);
            stmt.setString(6, username);
            stmt.setString(7, email);
            stmt.setString(8, role);
            stmt.setBoolean(9, privileged);
            stmt.executeQuery().close();
        }
    }

    private static long apply(String operator, UUID id, UUID user, String operation, String hash) throws SQLException {
        try (var db = as(operator); var stmt = db.prepareStatement(
                "select public.apply_credential_intervention(?,?,?,?)")) {
            stmt.setObject(1, id);
            stmt.setObject(2, user);
            stmt.setString(3, operation);
            stmt.setString(4, hash);
            try (var result = stmt.executeQuery()) {
                if (!result.next()) throw new SQLException();
                return result.getLong(1);
            }
        }
    }

    private static void assertDenied(String state, org.junit.jupiter.api.function.Executable operation) {
        assertEquals(state, assertThrows(SQLException.class, operation).getSQLState());
    }
}
