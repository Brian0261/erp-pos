package com.erppos.backend.integration;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.testcontainers.containers.PostgreSQLContainer;
import com.erppos.backend.testcontainers.TestImages;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

/**
 * V34 (COMM-RECOVERY-2): cash close attribution. Historical rows keep unknown authorship, the new constraints and the
 * immutability trigger hold on a real PostgreSQL 16, the previous application version still works against V34 and the
 * documented rollback can be rehearsed and re-applied.
 */
@Timeout(120)
class CashCloseAttributionMigrationTest {
    private static final Map<String, String> PLACEHOLDERS = Map.of(
            "harden_default_seed_users", "false", "harden_default_seed_users_include_admin", "false");
    private static final String OLD_COLUMNS = "id,opened_by_user_id,opened_at,closed_at,opening_amount,counted_amount,expected_cash_amount,difference_amount,status,notes,created_at,updated_at";
    private static final String REASON = "Cajero ausente; cierre excepcional sintetico";

    @Test void v34KeepsHistoricalRowsUnattributedAndEnforcesAttributionAndImmutability() throws Exception {
        try (var postgres = new PostgreSQLContainer<>(TestImages.POSTGRES)) {
            postgres.start(); migrate(postgres, "33");
            try (Connection connection = connect(postgres); Statement s = connection.createStatement()) {
                UUID owner = user(s, "mig_owner"), admin = user(s, "mig_admin"), third = user(s, "mig_third");
                long historicalOpen = cash(s, owner, "OPEN");
                long historicalClosed = cash(s, third, "CLOSED");
                long warehouse = id(s, "insert into warehouses(code,name,type) values('V34-MIGRATION','Synthetic migration','MAIN_WAREHOUSE') returning id");
                long sale = id(s, """
                        insert into sales(cash_register_session_id,warehouse_id,sale_number,status,subtotal_amount,discount_amount,total_amount,paid_amount,change_amount,sold_at,created_by)
                        values(%d,%d,'SYNTHETIC-V34','COMPLETED',10,0,10,10,0,now(),'synthetic') returning id
                        """.formatted(historicalClosed, warehouse));
                var before = rows(s, "select " + OLD_COLUMNS + " from cash_register_sessions order by id");

                assertEquals(1, migrate(postgres, "34").migrationsExecuted, "V1-V33 checksums validate and only V34 runs");
                assertEquals(before, rows(s, "select " + OLD_COLUMNS + " from cash_register_sessions order by id"), "no existing column changes");
                try (ResultSet r = s.executeQuery("select count(*) from cash_register_sessions where closed_by_user_id is not null or close_mode is not null or close_reason is not null")) {
                    assertTrue(r.next()); assertEquals(0, r.getInt(1), "authorship is never invented for historical rows");
                }
                assertEquals(1, count(s, "select count(*) from sales where id=" + sale));

                // The previous application version (no attribution columns) keeps working against V34.
                assertEquals(1, s.executeUpdate("update cash_register_sessions set status='CLOSED', closed_at=now(), counted_amount=1, expected_cash_amount=1, difference_amount=0 where id=" + historicalOpen));
                assertEquals(1, count(s, "select count(*) from cash_register_sessions where id=" + historicalOpen + " and close_mode is null and closed_by_user_id is null"));
                assertEquals(1, s.executeUpdate("update cash_register_sessions set notes='historical note touched' where id=" + historicalClosed), "non-attribution updates of historical rows stay possible");

                // --- constraints: new sessions ---
                long open = cash(s, owner, "OPEN");
                expect(s, "23514", "update cash_register_sessions set closed_by_user_id='%s' where id=%d".formatted(owner, open)); // OPEN carries nothing
                expect(s, "23514", "update cash_register_sessions set status='CLOSED', closed_at=now(), close_mode='OWNER', closed_by_user_id='%s' where id=%d".formatted(admin, open)); // OWNER by another user
                expect(s, "23514", "update cash_register_sessions set status='CLOSED', closed_at=now(), close_mode='OWNER', closed_by_user_id='%s', close_reason='%s' where id=%d".formatted(owner, REASON, open)); // OWNER with reason
                expect(s, "23514", administrative(open, owner, "'" + REASON + "'")); // administrative by the owner
                expect(s, "23514", administrative(open, admin, "'corto'")); // 5 chars
                expect(s, "23514", administrative(open, admin, "'123456789'")); // 9 chars
                expect(s, "23514", administrative(open, admin, "null"));
                expect(s, "22001", administrative(open, admin, "'" + "x".repeat(401) + "'")); // varchar(400) bounds the column itself
                expect(s, "23514", administrative(open, admin, "'  " + REASON + "  '")); // untrimmed
                expect(s, "23514", "update cash_register_sessions set status='CLOSED', closed_at=now(), close_mode='BOGUS', closed_by_user_id='%s' where id=%d".formatted(admin, open));
                expect(s, "23514", "update cash_register_sessions set status='CLOSED', closed_at=now(), close_mode='ADMINISTRATIVE', close_reason='%s' where id=%d".formatted(REASON, open)); // no actor
                expect(s, "23503", administrative(open, UUID.randomUUID(), "'" + REASON + "'")); // unknown user (FK)
                assertEquals("OPEN", text(s, "select status from cash_register_sessions where id=" + open), "rejected updates leave the session OPEN");
                assertEquals(1, s.executeUpdate(administrative(open, admin, "'" + REASON + "'")));
                long ownerClosed = cash(s, owner, "OPEN");
                assertEquals(1, s.executeUpdate("update cash_register_sessions set status='CLOSED', closed_at=now(), close_mode='OWNER', closed_by_user_id='%s' where id=%d".formatted(owner, ownerClosed)));
                assertEquals(1, s.executeUpdate("update cash_register_sessions set notes='note after close' where id=" + open), "notes may still be edited, attribution may not");

                // --- immutability ---
                expectImmutable(s, "update cash_register_sessions set close_reason='Otro motivo sintetico distinto' where id=" + open);
                expectImmutable(s, "update cash_register_sessions set closed_by_user_id='%s' where id=%d".formatted(third, open));
                expectImmutable(s, "update cash_register_sessions set closed_by_user_id=null, close_mode=null, close_reason=null where id=" + open); // erasing authorship
                expectImmutable(s, "update cash_register_sessions set close_mode=null, closed_by_user_id=null where id=" + ownerClosed);
                expectImmutable(s, "update cash_register_sessions set close_mode='OWNER', closed_by_user_id=opened_by_user_id where id=" + historicalClosed); // inventing authorship
                expect(s, "23514", "update cash_register_sessions set status='OPEN' where id=" + open); // reopening an attributed close
                // Inserts are constrained as well.
                expect(s, "23514", "insert into cash_register_sessions(opened_by_user_id,opened_at,opening_amount,status,close_mode,closed_by_user_id) values('%s',now(),0,'OPEN','OWNER','%s')".formatted(admin, admin));
                assertEquals(1, count(s, "select count(*) from cash_register_sessions where id=" + historicalClosed + " and close_mode is null"));
            }
        }
    }

    /**
     * P2 review of PR #106: a CHECK is also satisfied when its expression is UNKNOWN, so NULL in one of the three attribution columns
     * could slip through the owner and administrative branches. Every combination of the three columns is exercised here, as an INSERT and as
     * an OPEN to CLOSED UPDATE (never as an update of an already CLOSED row, where the immutability trigger would answer first), and only the
     * three legitimate shapes may be stored. A rejection must come from the CHECK itself and leave the previous row untouched.
     */
    @Test void onlyTheThreeLegitimateAttributionShapesSatisfyTheCheckForEveryNullCombination() throws Exception {
        try (var postgres = new PostgreSQLContainer<>(TestImages.POSTGRES)) {
            postgres.start(); migrate(postgres, "34");
            try (Connection connection = connect(postgres); Statement s = connection.createStatement()) {
                UUID other = user(s, "mx_other");

                // The three combinations reported by the review, spelled out.
                UUID owner = user(s, "mx_owner");
                UUID ownerB = user(s, "mx_ob"), ownerC = user(s, "mx_oc");
                long openA = cash(s, owner, "OPEN"), openB = cash(s, ownerB, "OPEN"), openC = cash(s, ownerC, "OPEN");
                assertAll("the three combinations reported by the review (one fresh OPEN session each)",
                        () -> expectCheck(s, closeUpdate(openA, "OWNER", null, null)),                  // OWNER without who closed
                        () -> expectCheck(s, closeUpdate(openB, null, ownerB, null)),                   // closer informed, no mode, no reason
                        () -> expectCheck(s, closeUpdate(openC, null, other, "'" + REASON + "'")));     // closer and reason informed, no mode
                for (long untouched : new long[] {openA, openB, openC}) {
                    assertEquals(1, count(s, "select count(*) from cash_register_sessions where id=" + untouched + " and status='OPEN' and closed_at is null and close_mode is null and closed_by_user_id is null and close_reason is null"),
                            "rejected updates leave the previous row intact");
                }
                assertAll("the same combinations as INSERT",
                        () -> expectCheck(s, insertClosed(owner, "OWNER", null, null)),
                        () -> expectCheck(s, insertClosed(owner, null, owner, null)),
                        () -> expectCheck(s, insertClosed(owner, null, other, "'" + REASON + "'")));
                assertEquals(1, count(s, "select count(*) from cash_register_sessions where opened_by_user_id='" + owner + "'"), "rejected inserts store nothing");

                // Exhaustive lattice: mode x closer x reason, for OPEN to CLOSED updates, CLOSED inserts and OPEN inserts.
                String[] modes = {null, "OWNER", "ADMINISTRATIVE"};
                String[] closers = {"none", "opener", "other"};
                String[] reasons = {null, "'" + REASON + "'"};
                int accepted = 0;
                for (String mode : modes) for (String closer : closers) for (String reason : reasons) {
                    boolean legitimate = (mode == null && closer.equals("none") && reason == null)
                            || ("OWNER".equals(mode) && closer.equals("opener") && reason == null)
                            || ("ADMINISTRATIVE".equals(mode) && closer.equals("other") && reason != null);
                    String label = mode + "/" + closer + "/" + reason;
                    UUID opener = user(s, "mx_op");
                    UUID by = closer.equals("none") ? null : closer.equals("opener") ? opener : other;
                    long cash = cash(s, opener, "OPEN");
                    String update = closeUpdate(cash, mode, by, reason);
                    if (legitimate) {
                        accepted++;
                        assertEquals(1, s.executeUpdate(update), label);
                        assertEquals("CLOSED", text(s, "select status from cash_register_sessions where id=" + cash), label);
                    } else {
                        expectCheck(s, update);
                        assertEquals(1, count(s, "select count(*) from cash_register_sessions where id=" + cash + " and status='OPEN' and close_mode is null and closed_by_user_id is null and close_reason is null"), label);
                    }
                    UUID inserter = user(s, "mx_in");
                    UUID insertBy = closer.equals("none") ? null : closer.equals("opener") ? inserter : other;
                    String insert = insertClosed(inserter, mode, insertBy, reason);
                    if (legitimate) {
                        assertEquals(1, s.executeUpdate(insert), label);
                    } else {
                        expectCheck(s, insert);
                        assertEquals(0, count(s, "select count(*) from cash_register_sessions where opened_by_user_id='" + inserter + "'"), label);
                    }
                    // An OPEN session carries no attribution at all.
                    boolean allNull = mode == null && closer.equals("none") && reason == null;
                    UUID openInserter = user(s, "mx_oi");
                    String openInsert = "insert into cash_register_sessions(opened_by_user_id,opened_at,opening_amount,status,close_mode,closed_by_user_id,close_reason) values('%s',now(),0,'OPEN',%s,%s,%s)"
                            .formatted(openInserter, literal(mode), closer.equals("none") ? "null" : "'" + (closer.equals("opener") ? openInserter : other) + "'", reason == null ? "null" : reason);
                    if (allNull) assertEquals(1, s.executeUpdate(openInsert), label); else expectCheck(s, openInsert);
                }
                assertEquals(3, accepted, "exactly the historical, the owner and the administrative shapes");
            }
        }
    }

    @Test void rollbackScriptIsRehearsableAndTheMigrationCanBeAppliedAgain() throws Exception {
        try (var postgres = new PostgreSQLContainer<>(TestImages.POSTGRES)) {
            postgres.start(); migrate(postgres, "34");
            try (Connection connection = connect(postgres); Statement s = connection.createStatement()) {
                UUID owner = user(s, "mig_owner"), admin = user(s, "mig_admin");
                long attributed = cash(s, owner, "OPEN");
                assertEquals(1, s.executeUpdate(administrative(attributed, admin, "'" + REASON + "'")));
                var core = rows(s, "select " + OLD_COLUMNS + " from cash_register_sessions order by id");

                // Documented rollback (docs/deployment/SESSION_CUTOVER_RUNBOOK.md): only valid for a disposable rehearsal, it removes the attribution.
                s.execute("DROP TRIGGER trg_cash_register_close_attribution_guard ON cash_register_sessions");
                s.execute("DROP FUNCTION cash_register_close_attribution_guard()");
                s.execute("ALTER TABLE cash_register_sessions DROP CONSTRAINT chk_cash_register_close_attribution, DROP CONSTRAINT fk_cash_register_sessions_closed_by, DROP COLUMN close_reason, DROP COLUMN close_mode, DROP COLUMN closed_by_user_id");
                s.execute("DELETE FROM flyway_schema_history WHERE version = '34'");
                assertEquals(0, count(s, "select count(*) from information_schema.columns where table_name='cash_register_sessions' and column_name in ('closed_by_user_id','close_mode','close_reason')"));
                assertEquals(core, rows(s, "select " + OLD_COLUMNS + " from cash_register_sessions order by id"), "the commercial data of the session survives the rollback");

                assertEquals(1, migrate(postgres, "34").migrationsExecuted, "V34 can be applied again after the rehearsal");
                assertEquals(core, rows(s, "select " + OLD_COLUMNS + " from cash_register_sessions order by id"));
                assertEquals(1, count(s, "select count(*) from cash_register_sessions where close_mode is null and closed_by_user_id is null"), "re-applied V34 does not infer authorship");
            }
        }
    }

    private String closeUpdate(long cash, String mode, UUID by, String reasonLiteral) {
        return "update cash_register_sessions set status='CLOSED', closed_at=now(), close_mode=%s, closed_by_user_id=%s, close_reason=%s where id=%d"
                .formatted(literal(mode), by == null ? "null" : "'" + by + "'", reasonLiteral == null ? "null" : reasonLiteral, cash);
    }

    private String insertClosed(UUID opener, String mode, UUID by, String reasonLiteral) {
        return "insert into cash_register_sessions(opened_by_user_id,opened_at,closed_at,opening_amount,counted_amount,expected_cash_amount,difference_amount,status,close_mode,closed_by_user_id,close_reason) values('%s',now()-interval '2 days',now(),10,10,10,0,'CLOSED',%s,%s,%s)"
                .formatted(opener, literal(mode), by == null ? "null" : "'" + by + "'", reasonLiteral == null ? "null" : reasonLiteral);
    }

    private String literal(String value) { return value == null ? "null" : "'" + value + "'"; }

    /** The CHECK itself must answer: SQLSTATE 23514 naming the constraint, and not the immutability trigger. */
    private void expectCheck(Statement s, String sql) {
        SQLException ex = assertThrows(SQLException.class, () -> s.executeUpdate(sql), sql);
        assertEquals("23514", ex.getSQLState(), sql + " -> " + ex.getMessage());
        assertTrue(ex.getMessage().contains("chk_cash_register_close_attribution"), "rejected by the CHECK: " + ex.getMessage());
        assertFalse(ex.getMessage().contains("immutable"), "not by the immutability trigger: " + ex.getMessage());
    }

    private String administrative(long cash, UUID by, String reasonLiteral) {
        return "update cash_register_sessions set status='CLOSED', closed_at=now(), close_mode='ADMINISTRATIVE', closed_by_user_id='%s', close_reason=%s where id=%d".formatted(by, reasonLiteral, cash);
    }

    private void expect(Statement s, String sqlState, String sql) {
        SQLException ex = assertThrows(SQLException.class, () -> s.executeUpdate(sql), sql);
        assertEquals(sqlState, ex.getSQLState(), sql + " -> " + ex.getMessage());
    }

    private void expectImmutable(Statement s, String sql) {
        SQLException ex = assertThrows(SQLException.class, () -> s.executeUpdate(sql), sql);
        assertEquals("23514", ex.getSQLState(), sql);
        assertTrue(ex.getMessage().contains("immutable"), "the immutability trigger, not only a constraint, rejects: " + ex.getMessage());
    }

    private UUID user(Statement s, String name) throws SQLException {
        UUID id = UUID.randomUUID();
        s.executeUpdate("insert into users(id,username,email,password_hash,active) values('%s','%s','%s','synthetic-not-a-real-hash',true)"
                .formatted(id, name + id.toString().substring(0, 8), name + id.toString().substring(0, 8) + "@example.invalid"));
        return id;
    }

    private long cash(Statement s, UUID owner, String status) throws SQLException {
        return id(s, status.equals("OPEN")
                ? "insert into cash_register_sessions(opened_by_user_id,opened_at,opening_amount,status) values('%s',now(),0,'OPEN') returning id".formatted(owner)
                : "insert into cash_register_sessions(opened_by_user_id,opened_at,closed_at,opening_amount,counted_amount,expected_cash_amount,difference_amount,status) values('%s',now()-interval '2 days',now()-interval '1 day',10,10,10,0,'CLOSED') returning id".formatted(owner));
    }

    private long id(Statement s, String sql) throws SQLException {
        try (ResultSet r = s.executeQuery(sql)) { assertTrue(r.next()); return r.getLong(1); }
    }

    private long count(Statement s, String sql) throws SQLException { return id(s, sql); }

    private String text(Statement s, String sql) throws SQLException {
        try (ResultSet r = s.executeQuery(sql)) { assertTrue(r.next()); return r.getString(1); }
    }

    private List<List<Object>> rows(Statement s, String sql) throws SQLException {
        List<List<Object>> all = new ArrayList<>();
        try (ResultSet r = s.executeQuery(sql)) {
            int columns = r.getMetaData().getColumnCount();
            while (r.next()) { List<Object> row = new ArrayList<>(); for (int i = 1; i <= columns; i++) row.add(r.getObject(i)); all.add(row); }
        }
        return all;
    }

    private org.flywaydb.core.api.output.MigrateResult migrate(PostgreSQLContainer<?> postgres, String target) {
        return Flyway.configure().dataSource(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword())
                .placeholders(PLACEHOLDERS).target(target).load().migrate();
    }

    private Connection connect(PostgreSQLContainer<?> postgres) throws SQLException {
        return DriverManager.getConnection(postgres.getJdbcUrl(), postgres.getUsername(), postgres.getPassword());
    }
}
