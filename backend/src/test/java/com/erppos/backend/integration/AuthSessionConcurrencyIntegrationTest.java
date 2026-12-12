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
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

import com.erppos.backend.erp.security.application.port.AuthSessionStore.SessionCreation;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionAdmissionPolicy;
import com.erppos.backend.erp.security.domain.session.SessionRecord;

/**
 * L1 — concurrencia DETERMINISTA en PostgreSQL real: los solapamientos se fuerzan sosteniendo locks desde conexiones
 * independientes y esperando (con plazo, por condicion) a que los hilos esten bloqueados; sin sleeps arbitrarios.
 */
class AuthSessionConcurrencyIntegrationTest extends AbstractSessionIntegrationTest {

    private ExecutorService pool;

    @BeforeEach
    void startPool() {
        pool = Executors.newFixedThreadPool(4);
    }

    @AfterEach
    void stopPool() {
        pool.shutdownNow();
    }

    // ---------- touch por lotes ----------

    @Test
    void concurrentBatchesOverSharedSessionsNeverWaitDeadlockOrMoveLastSeenBackwards() throws Exception {
        UUID user = newUser(true);
        Instant base = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        List<UUID> sessions = new ArrayList<>();
        for (int i = 0; i < 40; i++) {
            sessions.add(liveSession(user, 0));
        }
        clock.set(base.plusSeconds(300));
        // Two "instances" flush the SAME sessions with different (and crossed) real activity instants and in opposite orders.
        java.util.Map<UUID, Instant> forward = new java.util.LinkedHashMap<>();
        java.util.Map<UUID, Instant> backward = new java.util.LinkedHashMap<>();
        for (UUID id : sessions) {
            forward.put(id, base.plusSeconds(120));
        }
        for (int i = sessions.size() - 1; i >= 0; i--) {
            backward.put(sessions.get(i), base.plusSeconds(200));
        }
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch go = new CountDownLatch(1);
        List<Callable<Integer>> work = List.of(
                () -> { ready.countDown(); go.await(); int total = 0; for (int r = 0; r < 25; r++) { total += store.touchAll(forward); } return total; },
                () -> { ready.countDown(); go.await(); int total = 0; for (int r = 0; r < 25; r++) { total += store.touchAll(backward); } return total; });
        List<Future<Integer>> futures = new ArrayList<>();
        for (Callable<Integer> task : work) {
            futures.add(pool.submit(task));
        }
        assertTrue(ready.await(10, TimeUnit.SECONDS));
        go.countDown();
        for (Future<Integer> future : futures) {
            future.get(20, TimeUnit.SECONDS); // no exception (no deadlock, no lock timeout) within the deadline
        }
        for (UUID id : sessions) {
            // 200 s is the latest real activity of any batch; an older batch can never overwrite it.
            assertEquals(base.plusSeconds(200), lastSeen(id));
        }
        assertEquals(0, jdbc.queryForObject("select count(*) from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'", Integer.class));
    }

    @Test
    void aBatchSkipsRowsLockedByALogoutInsteadOfWaitingAndTheLogoutWins() throws Exception {
        UUID user = newUser(true);
        Instant base = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        UUID locked = liveSession(user, 0);
        UUID free = liveSession(user, 0);
        clock.set(base.plusSeconds(120));
        try (Connection logout = rawConnection(); Statement statement = logout.createStatement()) {
            statement.executeUpdate("update auth_sessions set revoked_at = now() where id = '" + locked + "'");
            long started = System.nanoTime();
            assertEquals(1, store.touchAll(java.util.Map.of(locked, base.plusSeconds(110), free, base.plusSeconds(110))),
                    "the free session is updated; the one held by the in-flight logout is skipped, not awaited");
            assertTrue(Duration.ofNanos(System.nanoTime() - started).compareTo(Duration.ofSeconds(1)) < 0, "SKIP LOCKED never waits");
            logout.commit();
        }
        assertEquals(base, lastSeen(locked), "the revocation stays in force; the skipped touch is not retried onto a revoked session");
        assertEquals(base.plusSeconds(110), lastSeen(free));
        assertEquals(0, store.touchAll(java.util.Map.of(locked, base.plusSeconds(115))));
    }

    // ---------- cuota ----------

    @Test
    void exactlyOneOfTwoSimultaneousLoginsTakesTheSixtiethSession() throws Exception {
        UUID user = newUser(true);
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        for (int i = 0; i < 59; i++) {
            Instant created = now.minusSeconds(100 + i);
            insertSession(UUID.randomUUID(), user, 0, created, created, created.plus(policy.absoluteTtl()), null);
        }
        List<SessionCreation> results;
        try (Connection holder = rawConnection(); Statement statement = holder.createStatement()) {
            statement.execute("select 1 from users where id = '" + user + "' for no key update");
            Future<SessionCreation> first = pool.submit(() -> SessionTestSupport.create(store, user, 0));
            Future<SessionCreation> second = pool.submit(() -> SessionTestSupport.create(store, user, 0));
            awaitBlockedBackends(2);
            holder.commit();
            results = List.of(first.get(10, TimeUnit.SECONDS), second.get(10, TimeUnit.SECONDS));
        }
        assertEquals(1, results.stream().filter(r -> r.outcome() == SessionCreation.Outcome.CREATED).count());
        SessionCreation rejected = results.stream().filter(r -> r.outcome() == SessionCreation.Outcome.QUOTA_EXCEEDED).findFirst().orElseThrow();
        assertTrue(rejected.retryAfter().getSeconds() >= 1 && rejected.retryAfter().compareTo(policy.quotaWindow()) <= 0);
        assertEquals(60, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
    }

    @Test
    void differentUsersAreNotBlockedByAnotherUsersLock() throws Exception {
        UUID blocked = newUser(true);
        UUID other = newUser(true);
        try (Connection holder = rawConnection(); Statement statement = holder.createStatement()) {
            statement.execute("select 1 from users where id = '" + blocked + "' for no key update");
            SessionCreation created = pool.submit(() -> SessionTestSupport.create(store, other, 0)).get(5, TimeUnit.SECONDS);
            assertEquals(SessionCreation.Outcome.CREATED, created.outcome());
            holder.rollback();
        }
    }

    @Test
    void quotaDoesNotResetWithLogoutOrRevocationAndRecoversWhenTheWindowSlides() {
        UUID user = newUser(true);
        Instant now = clock.instant().truncatedTo(java.time.temporal.ChronoUnit.SECONDS);
        List<UUID> ids = new ArrayList<>();
        for (int i = 0; i < 60; i++) {
            Instant created = now.minusSeconds(60 - i); // la mas antigua hace 60 s
            UUID id = UUID.randomUUID();
            ids.add(id);
            insertSession(id, user, 0, created, created, created.plus(policy.absoluteTtl()), null);
        }
        SessionCreation exceeded = SessionTestSupport.create(store, user, 0);
        assertEquals(SessionCreation.Outcome.QUOTA_EXCEEDED, exceeded.outcome());
        assertEquals(Duration.ofSeconds(3540), exceeded.retryAfter(), "oldest session + window - now");

        ids.forEach(id -> store.revoke(id, user)); // revocar no reinicia el contador
        assertEquals(SessionCreation.Outcome.QUOTA_EXCEEDED, SessionTestSupport.create(store, user, 0).outcome());

        clock.advance(Duration.ofSeconds(3539));
        assertEquals(SessionCreation.Outcome.QUOTA_EXCEEDED, SessionTestSupport.create(store, user, 0).outcome(), "one second early");
        clock.advance(Duration.ofSeconds(1));
        assertEquals(SessionCreation.Outcome.CREATED, SessionTestSupport.create(store, user, 0).outcome(), "exactly when the oldest leaves the window");
    }

    // ---------- login vs revocacion global / desactivacion ----------

    @Test
    void loginRacingGlobalRevocationNeverReceivesAValidSession() throws Exception {
        UUID user = newUser(true);
        SessionCreation result;
        try (Connection revoker = rawConnection(); Statement statement = revoker.createStatement()) {
            statement.executeUpdate("update users set security_version = security_version + 1 where id = '" + user + "'");
            Future<SessionCreation> login = pool.submit(() -> SessionTestSupport.create(store, user, 0));
            awaitBlockedBackends(1);
            revoker.commit();
            result = login.get(10, TimeUnit.SECONDS);
        }
        assertEquals(SessionCreation.Outcome.ACCOUNT_STALE, result.outcome());
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
    }

    @Test
    void sessionCommittedBeforeTheRevocationIsRejectedByTheNextAdmission() throws Exception {
        UUID user = newUser(true);
        SessionCreation created = SessionTestSupport.create(store, user, 0);
        assertEquals(AdmissionDecision.ADMITTED, decision(created.sessionId()));
        jdbc.update("update users set security_version = security_version + 1 where id=?", user);
        assertEquals(AdmissionDecision.VERSION_STALE, decision(created.sessionId()));
    }

    @Test
    void loginRacingDeactivationNeverReceivesAValidSession() throws Exception {
        UUID user = newUser(true);
        SessionCreation result;
        try (Connection admin = rawConnection(); Statement statement = admin.createStatement()) {
            statement.executeUpdate("update users set active = false where id = '" + user + "'");
            Future<SessionCreation> login = pool.submit(() -> SessionTestSupport.create(store, user, 0));
            awaitBlockedBackends(1);
            admin.commit();
            result = login.get(10, TimeUnit.SECONDS);
        }
        assertEquals(SessionCreation.Outcome.ACCOUNT_STALE, result.outcome());
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where user_id=?", Integer.class, user));
    }

    // ---------- logout / revocacion ----------

    @Test
    void twoConcurrentLogoutsProduceOneRevocationAndNeitherFails() throws Exception {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        List<Boolean> results;
        try (Connection holder = rawConnection(); Statement statement = holder.createStatement()) {
            statement.execute("select 1 from auth_sessions where id = '" + session + "' for update");
            Future<Boolean> a = pool.submit(() -> store.revoke(session, user));
            Future<Boolean> b = pool.submit(() -> store.revoke(session, user));
            awaitBlockedBackends(2);
            holder.commit();
            results = List.of(a.get(10, TimeUnit.SECONDS), b.get(10, TimeUnit.SECONDS));
        }
        assertEquals(1, results.stream().filter(Boolean::booleanValue).count());
        assertNotNull(jdbc.queryForObject("select revoked_at from auth_sessions where id=?", java.sql.Timestamp.class, session));
        assertFalse(store.revoke(session, user), "idempotent");
    }

    @Test
    void revocationIsScopedToItsOwnSessionAndOwner() {
        UUID user = newUser(true);
        UUID other = newUser(true);
        UUID mine = liveSession(user, 0);
        UUID mineToo = liveSession(user, 0);
        assertFalse(store.revoke(mine, other), "a different user can never revoke it");
        assertTrue(store.revoke(mine, user));
        assertEquals(AdmissionDecision.REVOKED, decision(mine));
        assertEquals(AdmissionDecision.ADMITTED, decision(mineToo), "other sessions of the user are preserved");
    }

    @Test
    void uncommittedRevocationNeverHappenedAndCommittedRevocationIsVisibleToTheNextAdmission() throws Exception {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        try (Connection revoker = rawConnection(); Statement statement = revoker.createStatement()) {
            statement.executeUpdate("update auth_sessions set revoked_at = now() where id = '" + session + "'");
            assertEquals(AdmissionDecision.ADMITTED, decision(session), "G2: admitted before the commit of the revocation");
            revoker.rollback();
        }
        assertEquals(AdmissionDecision.ADMITTED, decision(session), "a rolled-back revocation never happened");
        try (Connection revoker = rawConnection(); Statement statement = revoker.createStatement()) {
            statement.executeUpdate("update auth_sessions set revoked_at = now() where id = '" + session + "'");
            revoker.commit();
        }
        assertEquals(AdmissionDecision.REVOKED, decision(session), "G1: visible after the commit");
    }

    @Test
    void lockTimeoutIsBoundedAndReportedAsUnavailableNotAsADefect() throws Exception {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        try (Connection holder = rawConnection(); Statement statement = holder.createStatement()) {
            statement.execute("select 1 from auth_sessions where id = '" + session + "' for update");
            SessionStoreUnavailableException error = assertThrows(SessionStoreUnavailableException.class, () -> store.revoke(session, user));
            Throwable root = error;
            while (root.getCause() != null) {
                root = root.getCause();
            }
            assertEquals("55P03", ((SQLException) root).getSQLState());
            holder.rollback();
        }
        assertTrue(store.revoke(session, user), "no state was changed by the timed-out attempt");
    }

    // ---------- touch ----------

    @Test
    void touchNeverWaitsForLockedRowsAndNeverRevivesAfterLogoutOrCleanup() throws Exception {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        Instant start = lastSeen(session);
        clock.set(start.plusSeconds(120));

        try (Connection logout = rawConnection(); Statement statement = logout.createStatement()) { // touch frente a logout
            statement.executeUpdate("update auth_sessions set revoked_at = now() where id = '" + session + "'");
            assertFalse(pool.submit(() -> store.touch(session)).get(5, TimeUnit.SECONDS), "locked row is skipped, not awaited");
            logout.commit();
        }
        assertFalse(store.touch(session));
        assertEquals(start, lastSeen(session));

        UUID doomed = liveSession(user, 0);
        clock.advance(Duration.ofSeconds(120));
        try (Connection cleanup = rawConnection(); Statement statement = cleanup.createStatement()) { // touch frente a limpieza
            statement.executeUpdate("delete from auth_sessions where id = '" + doomed + "'");
            assertFalse(pool.submit(() -> store.touch(doomed)).get(5, TimeUnit.SECONDS));
            cleanup.commit();
        }
        assertFalse(store.touch(doomed));
        assertEquals(0, jdbc.queryForObject("select count(*) from auth_sessions where id=?", Integer.class, doomed));
    }

    @Test
    void touchRacingGlobalRevocationIsNeverAdmittedAfterTheCommit() throws Exception {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        clock.set(lastSeen(session).plusSeconds(120));
        try (Connection revoker = rawConnection(); Statement statement = revoker.createStatement()) {
            statement.executeUpdate("update users set security_version = security_version + 1 where id = '" + user + "'");
            // Aun no confirmado: la revocacion no ocurrio (G2); un touch por una peticion admitida antes es legitimo.
            assertTrue(store.touch(session));
            revoker.commit();
        }
        assertEquals(AdmissionDecision.VERSION_STALE, decision(session), "G1: the next admission rejects it");
        clock.advance(Duration.ofSeconds(120));
        assertFalse(store.touch(session));
    }

    @Test
    void simultaneousTouchesFromTwoRequestsUpdateOnceAndStayMonotonic() throws Exception {
        UUID user = newUser(true);
        UUID session = liveSession(user, 0);
        Instant eligible = lastSeen(session).plusSeconds(120);
        clock.set(eligible);
        CountDownLatch start = new CountDownLatch(1);
        Callable<Boolean> touch = () -> {
            start.await();
            return store.touch(session);
        };
        Future<Boolean> a = pool.submit(touch);
        Future<Boolean> b = pool.submit(touch);
        start.countDown();
        List<Boolean> results = List.of(a.get(10, TimeUnit.SECONDS), b.get(10, TimeUnit.SECONDS));
        assertEquals(1, results.stream().filter(Boolean::booleanValue).count());
        assertEquals(eligible, lastSeen(session));
    }

    // ---------- utilidades ----------

    private AdmissionDecision decision(UUID sessionId) {
        SessionRecord record = store.find(sessionId).orElse(null);
        return SessionAdmissionPolicy.evaluate(record, clock.instant(), policy);
    }
}
