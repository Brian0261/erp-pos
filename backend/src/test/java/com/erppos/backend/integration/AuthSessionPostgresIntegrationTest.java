package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.sql.Connection;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataIntegrityViolationException;

import com.erppos.backend.erp.security.application.port.AuthSessionStore.SessionCreation;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionAdmissionPolicy;
import com.erppos.backend.erp.security.domain.session.SessionRecord;
import com.erppos.backend.erp.security.infrastructure.session.AuthSessionCleanupJob;
import com.erppos.backend.erp.security.infrastructure.session.SessionMaintenancePolicy;

/** L1 — esquema V30, trigger, creacion, admision (snapshot), touch secuencial y limpieza sobre PostgreSQL 16 real. */
class AuthSessionPostgresIntegrationTest extends AbstractSessionIntegrationTest {

    @Autowired private org.springframework.transaction.PlatformTransactionManager transactionManager;

    @Autowired
    private AuthSessionCleanupJob cleanupJob;

    // ---------- restricciones ----------

    @Test
    void sessionConstraintsRejectInvalidRows() {
        UUID user = newUser(true);
        Instant now = clock.instant();
        assertEquals("23514", sqlState(() -> insertSession(UUID.randomUUID(), user, 0, now, now, now, null)), "expires_at must be after created_at");
        assertEquals("23514", sqlState(() -> insertSession(UUID.randomUUID(), user, 0, now, now.minusSeconds(1), now.plusSeconds(60), null)), "last_seen before created");
        assertEquals("23514", sqlState(() -> insertSession(UUID.randomUUID(), user, 0, now, now.plusSeconds(120), now.plusSeconds(60), null)), "last_seen after expires");
        assertEquals("23514", sqlState(() -> insertSession(UUID.randomUUID(), user, -1, now, now, now.plusSeconds(60), null)), "negative version");
        assertEquals("23503", sqlState(() -> insertSession(UUID.randomUUID(), UUID.randomUUID(), 0, now, now, now.plusSeconds(60), null)), "unknown user");
        UUID id = UUID.randomUUID();
        insertSession(id, user, 0, now, now, now.plusSeconds(60), null);
        assertEquals("23505", sqlState(() -> insertSession(id, user, 0, now, now, now.plusSeconds(60), null)), "duplicate id");
    }

    // ---------- trigger ----------

    @Test
    void triggerBumpsVersionAndRecordsOneEventPerCause() {
        UUID user = newUser(true);
        assertEquals(0, userVersion(user));

        jdbc.update("update users set password_hash=? where id=?", encoder.encode("another-synthetic"), user);
        assertEquals(1, userVersion(user));
        assertEquals(List.of("PASSWORD_CHANGED"), events(user));

        jdbc.update("update users set active=false where id=?", user);
        assertEquals(2, userVersion(user));
        jdbc.update("update users set active=true where id=?", user);
        assertEquals(3, userVersion(user));
        assertEquals(List.of("PASSWORD_CHANGED", "ACCOUNT_DISABLED", "ACCOUNT_REACTIVATED"), events(user));

        jdbc.update("update users set security_version = security_version + 1 where id=?", user);
        assertEquals(4, userVersion(user));
        assertEquals("ADMIN_REVOCATION", events(user).get(3));

        Map<String, Object> last = jdbc.queryForMap("select previous_version, new_version, db_role, actor_ref from auth_security_events where user_id=? order by id desc limit 1", user);
        assertEquals(3L, last.get("previous_version"));
        assertEquals(4L, last.get("new_version"));
        assertNotNull(last.get("db_role"));
        assertNull(last.get("actor_ref"));
    }

    @Test
    void irrelevantChangesDoNotRevoke() {
        UUID user = newUser(true);
        jdbc.update("update users set username=?, email=? where id=?", "renamed-" + user, "renamed-" + user + "@synthetic.invalid", user);
        jdbc.update("update users set updated_at=now() where id=?", user);
        jdbc.update("update users set active=true, password_hash=password_hash where id=?", user); // no-op
        assertEquals(0, userVersion(user));
        assertTrue(events(user).isEmpty());
    }

    @Test
    void passwordAndStatusInOneStatementBumpOnceButRecordBothCauses() {
        UUID user = newUser(true);
        jdbc.update("update users set password_hash=?, active=false where id=?", encoder.encode("x-synthetic-pw"), user);
        assertEquals(1, userVersion(user));
        assertEquals(List.of("PASSWORD_CHANGED", "ACCOUNT_DISABLED"), events(user));
    }

    @Test
    void versionCanNeverDecreaseOrBecomeNull() {
        UUID user = newUser(true);
        jdbc.update("update users set security_version = 5 where id=?", user);
        assertEquals(5, userVersion(user));
        assertEquals("23514", sqlState(() -> jdbc.update("update users set security_version = 4 where id=?", user)));
        assertEquals("23502", sqlState(() -> jdbc.update("update users set security_version = null where id=?", user)));
        assertEquals(5, userVersion(user));
    }

    @Test
    void rolledBackAccountChangeLeavesNeitherVersionNorEvent() throws Exception {
        UUID user = newUser(true);
        try (Connection connection = rawConnection(); Statement statement = connection.createStatement()) {
            statement.executeUpdate("update users set active=false where id='" + user + "'");
            connection.rollback();
        }
        assertEquals(0, userVersion(user));
        assertTrue(events(user).isEmpty());
    }

    @Test
    void auditActorIsDeclaredAndValidatedNotAnAuthenticatedIdentity() throws Exception {
        UUID user = newUser(true);
        try (Connection connection = rawConnection(); Statement statement = connection.createStatement()) {
            statement.execute("set local inktoy.audit_actor = 'TICKET-123'");
            statement.executeUpdate("update users set security_version = security_version + 1 where id='" + user + "'");
            statement.execute("set local inktoy.audit_actor = 'bad actor; drop table users'");
            statement.executeUpdate("update users set security_version = security_version + 1 where id='" + user + "'");
            connection.commit();
        }
        List<String> actors = jdbc.queryForList("select coalesce(actor_ref,'<null>') from auth_security_events where user_id=? order by id", String.class, user);
        assertEquals(List.of("TICKET-123", "<null>"), actors);
    }

    @Test
    void deletingAnAccountCascadesSessionsAndKeepsTheEventButCommercialHistoryStillBlocksDeletion() {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        jdbc.execute("create table if not exists s1c_commercial_history_probe(user_id uuid not null references users(id))");
        try {
            jdbc.update("insert into s1c_commercial_history_probe(user_id) values(?)", user);
            // Restriccion comercial existente (FK sin cascada): la eliminacion falla y se revierte TAMBIEN el evento.
            assertEquals("23503", sqlState(() -> jdbc.update("delete from users where id=?", user)));
            assertEquals(1, jdbc.queryForObject("select count(*) from users where id=?", Integer.class, user));
            assertTrue(events(user).isEmpty());
            assertEquals(1, jdbc.queryForObject("select count(*) from auth_sessions where id=?", Integer.class, session));

            jdbc.update("delete from s1c_commercial_history_probe where user_id=?", user);
            assertEquals(1, jdbc.update("delete from users where id=?", user));
            assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where id=?", Integer.class, session));
            assertEquals(List.of("ACCOUNT_DELETED"), events(user));
        } finally {
            jdbc.execute("drop table if exists s1c_commercial_history_probe");
        }
    }

    // ---------- creacion de sesion ----------

    @Test
    void createRequiresAnActiveAccountAndTheVersionCapturedDuringAuthentication() {
        UUID active = newUser(true);
        assertEquals(SessionCreation.Outcome.CREATED, SessionTestSupport.create(store, active, 0).outcome());
        assertEquals(SessionCreation.Outcome.ACCOUNT_STALE, SessionTestSupport.create(store, active, 1).outcome(), "newer/other version is never adopted");
        jdbc.update("update users set password_hash=? where id=?", encoder.encode("rotated-synthetic"), active);
        assertEquals(SessionCreation.Outcome.ACCOUNT_STALE, SessionTestSupport.create(store, active, 0).outcome(), "password changed after authentication");
        assertEquals(SessionCreation.Outcome.CREATED, SessionTestSupport.create(store, active, 1).outcome());
        UUID inactive = newUser(false);
        assertEquals(SessionCreation.Outcome.ACCOUNT_STALE, SessionTestSupport.create(store, inactive, 0).outcome());
        assertEquals(SessionCreation.Outcome.ACCOUNT_STALE, SessionTestSupport.create(store, UUID.randomUUID(), 0).outcome());
    }

    @Test
    void createdSessionUsesTheClockAndMicrosecondPrecisionAndIsAdmittedWithLiveRoles() {
        UUID user = newUser(true);
        clock.set(Instant.parse("2031-03-04T05:06:07.987654Z"));
        SessionCreation created = SessionTestSupport.create(store, user, 0);
        // SEC-SESSION-1D: sin claims JWT que coincidir, la sesion ya no se trunca a segundos (precision de PostgreSQL: microsegundos).
        assertEquals(Instant.parse("2031-03-04T05:06:07.987654Z"), created.createdAt());
        assertEquals(created.createdAt().plus(policy.absoluteTtl()), created.expiresAt());

        SessionRecord record = store.find(created.sessionId()).orElseThrow();
        assertEquals(user, record.userId());
        assertEquals(java.util.Set.of(RoleName.CAJERO), record.roles());
        assertEquals(AdmissionDecision.ADMITTED, SessionAdmissionPolicy.evaluate(record, clock.instant(), policy));

        jdbc.update("delete from user_roles where user_id=?", user);
        jdbc.update("insert into user_roles(user_id,role_id) select ?,id from roles where name='ADMIN'", user);
        assertEquals(java.util.Set.of(RoleName.ADMIN), store.find(created.sessionId()).orElseThrow().roles(), "roles are live");
    }

    // ---------- touch secuencial ----------

    @Test
    void touchIsEligibleOnlyAfterTheIntervalAndNeverDecreasesLastSeen() {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        Instant start = lastSeen(session);

        clock.set(start.plusSeconds(30));
        assertFalse(store.touch(session), "inside the touch interval");
        assertEquals(start, lastSeen(session));

        clock.set(start.plusSeconds(120));
        assertTrue(store.touch(session));
        assertEquals(start.plusSeconds(120), lastSeen(session));

        clock.set(start.plusSeconds(70)); // reloj atrasado / actualizacion fuera de orden
        assertFalse(store.touch(session));
        assertEquals(start.plusSeconds(120), lastSeen(session), "last_seen_at is monotonic");
    }

    @Test
    void touchAllAppliesTheSameRulesPerRowInOneStatementAndPersistsTheRealActivityNotTheProcessingTime() {
        UUID user = newUser(true);
        Instant base = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        UUID eligibleA = liveSession(user, 0);
        UUID eligibleB = liveSession(user, 0);
        UUID revoked = liveSession(user, 0);
        assertTrue(store.revoke(revoked, user));
        UUID tooRecent = liveSession(user, 0);
        UUID stale = liveSession(user, 0);
        UUID inactiveUser = newUser(true);
        UUID inactiveOwner = liveSession(inactiveUser, 0);
        jdbc.update("update users set active=false where id=?", inactiveUser);
        jdbc.update("update auth_sessions set security_version = security_version + 7 where id=?", stale); // not the user's current version

        Instant activity = base.plusSeconds(100); // the requests were really admitted at +100 s...
        clock.set(base.plusSeconds(130));          // ...and the batch is processed 30 s later
        jdbc.update("update auth_sessions set last_seen_at=? where id=?", odt(base.plusSeconds(90)), tooRecent); // touched 10 s before the activity
        Map<UUID, Instant> batch = new java.util.HashMap<>();
        for (UUID id : List.of(eligibleA, eligibleB, revoked, tooRecent, stale, inactiveOwner)) {
            batch.put(id, activity);
        }
        batch.put(UUID.randomUUID(), activity); // unknown / deleted session id
        int updated = store.touchAll(batch);
        assertEquals(2, updated, "only the two eligible sessions change; ineligible and unknown ids are ignored");
        assertEquals(activity, lastSeen(eligibleA), "the persisted instant is the real activity, never the later processing time");
        assertEquals(activity, lastSeen(eligibleB));
        assertEquals(base, lastSeen(revoked));
        assertEquals(base.plusSeconds(90), lastSeen(tooRecent));
        assertEquals(base, lastSeen(stale));
        assertEquals(base, lastSeen(inactiveOwner));
        assertEquals(0, store.touchAll(Map.of()));
    }

    @Test
    void pendingActivityNeverRevivesOrExtendsASessionThatExpiredWasRevokedOrWasInvalidatedBeforeTheBatchRuns() {
        UUID user = newUser(true);
        Instant base = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        UUID absolute = liveSession(user, 0);
        UUID idle = liveSession(user, 0);
        UUID loggedOut = liveSession(user, 0);
        UUID invalidated = liveSession(user, 0);
        UUID userBeingRevoked = newUser(true);
        UUID globallyInvalidated = liveSession(userBeingRevoked, 0);
        // The requests were admitted at +100 s (legitimately, before any of the following happened)...
        Instant activity = base.plusSeconds(100);
        Map<UUID, Instant> batch = Map.of(absolute, activity, idle, activity, loggedOut, activity, invalidated, activity,
                globallyInvalidated, activity);
        // ...and then, while the activity was still pending:
        jdbc.update("update auth_sessions set expires_at=? where id=?", odt(base.plusSeconds(110)), absolute); // absolute expiry at +110 s
        assertTrue(store.revoke(loggedOut, user));                                                           // logout
        jdbc.update("update users set password_hash=? where id=?", encoder.encode("synthetic-new"), user);   // password change: new version
        jdbc.update("update users set security_version = security_version + 1 where id=?", userBeingRevoked); // administrative revocation
        // The batch is processed after the absolute expiry and after the idle window of the untouched session.
        clock.set(base.plus(policy.idleTimeout()).plusSeconds(1));
        assertEquals(0, store.touchAll(batch), "no pending activity is applied to expired, revoked or invalidated sessions");
        assertEquals(base, lastSeen(absolute));
        assertEquals(base, lastSeen(idle));
        assertEquals(base, lastSeen(loggedOut));
        assertEquals(base, lastSeen(invalidated));
        assertEquals(base, lastSeen(globallyInvalidated));
        assertEquals(5, jdbc.queryForObject("select count(*) from auth_sessions where id in (?,?,?,?,?)", Integer.class,
                absolute, idle, loggedOut, invalidated, globallyInvalidated), "no row was resurrected, deleted or inserted");
    }

    @Test
    void lastSeenNeverDecreasesWhenTwoInstancesFlushTheSameSessionOutOfOrder() {
        UUID user = newUser(true);
        Instant base = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        UUID session = liveSession(user, 0);
        clock.set(base.plusSeconds(200));
        // Instance B flushes the newer activity first, instance A flushes its older one afterwards.
        assertEquals(1, store.touchAll(Map.of(session, base.plusSeconds(150))));
        assertEquals(base.plusSeconds(150), lastSeen(session));
        assertEquals(0, store.touchAll(Map.of(session, base.plusSeconds(100))), "older activity is not eligible after a newer touch");
        assertEquals(base.plusSeconds(150), lastSeen(session));
        // An activity instant in the future (clock skew) is clamped to the execution time, never beyond it.
        assertEquals(1, store.touchAll(Map.of(session, base.plusSeconds(100_000))));
        assertEquals(base.plusSeconds(200), lastSeen(session));
    }

    @Test
    void createCommitsBeforeReturningAndIsVisibleToAnIndependentConnection() throws Exception {
        UUID user = newUser(true);
        SessionCreation created = SessionTestSupport.create(store, user, 0);
        try (Connection other = rawConnection(); Statement statement = other.createStatement();
             java.sql.ResultSet rs = statement.executeQuery("select count(*) from auth_sessions where id='" + created.sessionId() + "'")) {
            assertTrue(rs.next());
            assertEquals(1, rs.getInt(1), "the credential can only be issued after the row is committed and visible to others");
        }
        assertTrue(store.revoke(created.sessionId(), user));
        try (Connection other = rawConnection(); Statement statement = other.createStatement();
             java.sql.ResultSet rs = statement.executeQuery("select revoked_at is not null from auth_sessions where id='" + created.sessionId() + "'")) {
            assertTrue(rs.next());
            assertTrue(rs.getBoolean(1), "logout answers only after the revocation is committed and visible to others");
        }
    }

    @Test
    void theStoreParticipatesInACallersTransactionAndNeverCommitsOrReleasesIt() {
        UUID user = UUID.randomUUID();
        org.springframework.transaction.support.TransactionTemplate callerTx =
                new org.springframework.transaction.support.TransactionTemplate(transactionManager);
        assertThrows(IllegalStateException.class, () -> callerTx.executeWithoutResult(status -> {
            // The caller's own uncommitted work...
            jdbc.update("insert into users(id,username,email,password_hash,active) values(?,?,?,?,true)",
                    user, "s1c-" + user, "s1c-" + user + "@synthetic.invalid", encoder.encode("synthetic-" + user));
            // ...is visible to the store (same transaction): it must neither see a stale user nor open a private connection.
            SessionCreation created = SessionTestSupport.create(store, user, 0);
            assertNotNull(created.sessionId());
            assertEquals(1, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
            throw new IllegalStateException("caller decides to roll back");
        }));
        assertEquals(0, jdbc.queryForObject("select count(*) from users where id=?", Integer.class, user),
                "the store did not commit the caller's work");
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
    }

    @Test
    void theLoginLockDoesNotBlockTheKeyShareLocksTakenByForeignKeyChecksOfCommercialInserts() throws Exception {
        UUID user = newUser(true);
        try (Connection commercial = rawConnection(); Statement statement = commercial.createStatement()) {
            // An insert into any table referencing users(id) takes FOR KEY SHARE on the user row for the whole transaction.
            statement.execute("select 1 from users where id='" + user + "' for key share");
            SessionCreation created = SessionTestSupport.create(store, user, 0); // FOR NO KEY UPDATE is compatible: completes without waiting
            assertNotNull(created.sessionId());
            commercial.rollback();
        }
    }

    @Test
    void touchNeverRevivesExpiredIdleRevokedInvalidatedOrDeletedSessions() {
        UUID user = newUser(true);
        Instant base = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);

        UUID absolute = liveSession(user, 0);
        clock.set(base.plus(policy.absoluteTtl())); // limite exacto: ya no es valida
        assertFalse(store.touch(absolute));
        assertEquals(base, lastSeen(absolute));

        clock.set(base);
        UUID idle = liveSession(user, 0);
        clock.set(base.plus(policy.idleTimeout())); // limite exacto de inactividad
        assertFalse(store.touch(idle));
        assertEquals(base, lastSeen(idle));

        clock.set(base);
        UUID revoked = liveSession(user, 0);
        assertTrue(store.revoke(revoked, user));
        clock.set(base.plusSeconds(120));
        assertFalse(store.touch(revoked));

        clock.set(base);
        UUID stale = liveSession(user, 0);
        jdbc.update("update users set security_version = security_version + 1 where id=?", user);
        clock.set(base.plusSeconds(120));
        assertFalse(store.touch(stale), "global revocation");

        UUID other = newUser(true);
        clock.set(base);
        UUID inactiveOwner = liveSession(other, 0);
        jdbc.update("update users set active=false where id=?", other);
        clock.set(base.plusSeconds(120));
        assertFalse(store.touch(inactiveOwner));

        assertFalse(store.touch(UUID.randomUUID()), "deleted/unknown session");
    }

    @Test
    void delayedTouchAfterExpiryUsesTheCurrentInstantNotTheAdmissionInstant() {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        Instant start = lastSeen(session);
        clock.set(start.plusSeconds(90));
        SessionRecord admitted = store.find(session).orElseThrow();
        assertEquals(AdmissionDecision.ADMITTED, SessionAdmissionPolicy.evaluate(admitted, clock.instant(), policy));
        assertTrue(SessionAdmissionPolicy.touchEligible(admitted, clock.instant(), policy));

        clock.set(start.plus(policy.absoluteTtl()).plusSeconds(1)); // el touch se retrasa hasta despues de expirar
        assertFalse(store.touch(session));
        assertEquals(start, lastSeen(session), "an expired session is never extended");
    }

    // ---------- admision: limites ----------

    @Test
    void admissionBoundariesAreStrict() {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        SessionRecord record = store.find(session).orElseThrow();
        Instant idleLimit = record.lastSeenAt().plus(policy.idleTimeout());
        assertEquals(AdmissionDecision.ADMITTED, SessionAdmissionPolicy.evaluate(record, idleLimit.minusNanos(1_000), policy));
        assertEquals(AdmissionDecision.EXPIRED_IDLE, SessionAdmissionPolicy.evaluate(record, idleLimit, policy));
        assertEquals(AdmissionDecision.EXPIRED_IDLE, SessionAdmissionPolicy.evaluate(record, idleLimit.plusNanos(1_000), policy));
        // Con actividad continua la sesion igualmente muere en la expiracion absoluta.
        SessionRecord active = new SessionRecord(record.sessionId(), record.userId(), 0, record.createdAt(),
                record.expiresAt().minusSeconds(1), record.expiresAt(), null, record.username(), record.email(), true, 0, record.roles(),
                record.credentialHash(), record.bindingId(), null);
        assertEquals(AdmissionDecision.ADMITTED, SessionAdmissionPolicy.evaluate(active, record.expiresAt().minusNanos(1_000), policy));
        assertEquals(AdmissionDecision.EXPIRED_ABSOLUTE, SessionAdmissionPolicy.evaluate(active, record.expiresAt(), policy));
    }

    // ---------- limpieza ----------

    @Test
    void cleanupDeletesOnlyExpiredBeyondRetentionAndKeepsRecentAndActiveRows() {
        UUID user = newUser(true);
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        UUID old = UUID.randomUUID();
        UUID orphan = UUID.randomUUID();
        UUID recentExpired = UUID.randomUUID();
        UUID active = UUID.randomUUID();
        UUID revokedNotExpired = UUID.randomUUID();
        Instant oldCreated = now.minus(Duration.ofDays(40));
        insertSession(old, user, 0, oldCreated, oldCreated, oldCreated.plusSeconds(3600), oldCreated.plusSeconds(60)); // revocada y vencida
        insertSession(orphan, user, 0, oldCreated, oldCreated, oldCreated.plusSeconds(3600), null); // huerfana (nunca usada)
        Instant justInside = now.minus(Duration.ofDays(29));
        insertSession(recentExpired, user, 0, justInside, justInside, justInside.plusSeconds(3600), null);
        insertSession(active, user, 0, now, now, now.plusSeconds(3600), null);
        insertSession(revokedNotExpired, user, 0, now, now, now.plusSeconds(3600), now);

        AuthSessionCleanupJob.CleanupReport report = cleanupJob.runOnce();
        assertTrue(report.deletedSessions() >= 2);
        assertEquals(0, count("auth_sessions", old, orphan));
        assertEquals(3, count("auth_sessions", recentExpired, active, revokedNotExpired));
        assertEquals(0, report.pendingSessions());
    }

    @Test
    void cleanupIsBoundedPerRunAndReportsBacklog() {
        UUID user = newUser(true);
        Instant old = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS).minus(Duration.ofDays(60));
        for (int i = 0; i < 25; i++) {
            insertSession(UUID.randomUUID(), user, 0, old.plusSeconds(i), old.plusSeconds(i), old.plusSeconds(i + 3600), null);
        }
        long before = jdbc.queryForObject("select count(*) from auth_sessions where expires_at < ?", Long.class, odt(clock.instant().minus(Duration.ofDays(30))));
        AuthSessionCleanupJob bounded = new AuthSessionCleanupJob(store,
                new SessionMaintenancePolicy(Duration.ofHours(1), 10, 2, Duration.ofDays(30), Duration.ofDays(365)), clock);
        AuthSessionCleanupJob.CleanupReport first = bounded.runOnce();
        assertEquals(20, first.deletedSessions(), "batchSize * maxBatches per run");
        assertEquals(before - 20, first.pendingSessions());
        assertTrue(first.oldestPendingLag().compareTo(Duration.ZERO) > 0);
        long total = first.deletedSessions();
        while (bounded.runOnce().pendingSessions() > 0) {
            total += 20;
        }
        assertTrue(total >= 20);
        assertEquals(0, bounded.runOnce().pendingSessions());
    }

    @Test
    void cleanupDeletesOldSecurityEventsOnly() {
        UUID user = newUser(true);
        Instant now = clock.instant();
        jdbc.update("insert into auth_security_events(user_id,event_type,previous_version,new_version,occurred_at) values(?,?,?,?,?)",
                user, "ADMIN_REVOCATION", 0, 1, odt(now.minus(Duration.ofDays(400))));
        jdbc.update("insert into auth_security_events(user_id,event_type,previous_version,new_version,occurred_at) values(?,?,?,?,?)",
                user, "ADMIN_REVOCATION", 1, 2, odt(now.minus(Duration.ofDays(100))));
        cleanupJob.runOnce();
        assertEquals(1, jdbc.queryForObject("select count(*) from auth_security_events where user_id=?", Integer.class, user));
    }

    @Test
    void cleanupRecoversAfterAFailedRun() {
        UUID user = newUser(true);
        Instant old = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS).minus(Duration.ofDays(60));
        UUID stale = UUID.randomUUID();
        insertSession(stale, user, 0, old, old, old.plusSeconds(3600), null);
        int[] calls = {0};
        com.erppos.backend.erp.security.application.port.AuthSessionStore flaky = new FailingOnceStore(store, calls);
        AuthSessionCleanupJob job = new AuthSessionCleanupJob(flaky,
                new SessionMaintenancePolicy(Duration.ofHours(1), 500, 20, Duration.ofDays(30), Duration.ofDays(365)), clock);
        job.scheduledRun(); // primera ejecucion: falla y se traga (se reintenta despues)
        assertEquals(1, count("auth_sessions", stale));
        job.scheduledRun();
        assertEquals(0, count("auth_sessions", stale));
    }

    @Test
    void invalidMaintenanceConfigurationIsRejected() {
        Duration hour = Duration.ofHours(1);
        Duration d30 = Duration.ofDays(30);
        assertThrows(IllegalStateException.class, () -> new SessionMaintenancePolicy(Duration.ofMinutes(1), 500, 20, d30, d30));
        assertThrows(IllegalStateException.class, () -> new SessionMaintenancePolicy(hour, 0, 20, d30, d30));
        assertThrows(IllegalStateException.class, () -> new SessionMaintenancePolicy(hour, 500, 0, d30, d30));
        assertThrows(IllegalStateException.class, () -> new SessionMaintenancePolicy(hour, 500, 20, Duration.ofDays(1), d30));
        assertThrows(IllegalStateException.class, () -> new SessionMaintenancePolicy(hour, 500, 20, d30, Duration.ofDays(1)));
    }

    // ---------- reinicio ----------

    @Test
    void sessionsSurviveAStoreRestart() {
        UUID user = newUser(true);
        SessionCreation created = SessionTestSupport.create(store, user, 0);
        var restarted = new com.erppos.backend.erp.security.infrastructure.session.JdbcAuthSessionStore(
                jdbc.getDataSource(), new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource()), clock, policy,
                new com.erppos.backend.erp.security.infrastructure.session.SessionSecurityProperties());
        assertTrue(restarted.find(created.sessionId()).isPresent());
    }

    // ---------- utilidades ----------

    private List<String> events(UUID user) {
        return jdbc.queryForList("select event_type from auth_security_events where user_id=? order by id", String.class, user);
    }

    private int count(String table, UUID... ids) {
        int total = 0;
        for (UUID id : ids) {
            total += jdbc.queryForObject("select count(*) from " + table + " where id=?", Integer.class, id);
        }
        return total;
    }

    private static String sqlState(Runnable action) {
        DataAccessException error = assertThrows(DataAccessException.class, action::run);
        Throwable cause = error;
        while (cause != null && !(cause instanceof SQLException)) {
            cause = cause.getCause();
        }
        assertNotNull(cause, "expected SQLException cause in " + error);
        return ((SQLException) cause).getSQLState();
    }

    private static final class FailingOnceStore implements com.erppos.backend.erp.security.application.port.AuthSessionStore {
        private final com.erppos.backend.erp.security.application.port.AuthSessionStore delegate;
        private final int[] calls;

        FailingOnceStore(com.erppos.backend.erp.security.application.port.AuthSessionStore delegate, int[] calls) {
            this.delegate = delegate;
            this.calls = calls;
        }

        public java.util.Optional<SessionRecord> find(UUID id) { return delegate.find(id); }
        public SessionCreation create(CreateSessionCommand command) { return delegate.create(command); }
        public SessionCreation rotate(RotationCommand command) { return delegate.rotate(command); }
        public boolean revoke(UUID sessionId, UUID userId) { return delegate.revoke(sessionId, userId); }
        public boolean touch(UUID sessionId) { return delegate.touch(sessionId); }
        @Override
        public int touchAll(java.util.Map<UUID, Instant> activityBySession) { return delegate.touchAll(activityBySession); }

        public int deleteExpiredSessions(Instant cutoff, int batchSize) {
            if (calls[0]++ == 0) {
                throw new org.springframework.dao.DataAccessResourceFailureException("synthetic failure");
            }
            return delegate.deleteExpiredSessions(cutoff, batchSize);
        }

        public int deleteOldSecurityEvents(Instant cutoff, int batchSize) { return delegate.deleteOldSecurityEvents(cutoff, batchSize); }

        public CleanupBacklog backlog(Instant sessionCutoff, Instant eventCutoff, int cap) { return delegate.backlog(sessionCutoff, eventCutoff, cap); }
    }
}
