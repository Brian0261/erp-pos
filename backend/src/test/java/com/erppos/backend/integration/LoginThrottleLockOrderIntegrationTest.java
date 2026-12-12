package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;

import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

import com.erppos.backend.erp.security.application.port.LoginThrottleStore;

/**
 * SEC-SESSION-1D (R-2, mutante M08): las tres filas de un intento se bloquean SIEMPRE en el orden (ambito, cubeta), con
 * independencia del orden fisico de las tuplas. Sin ese orden, dos intentos que comparten dos filas pueden bloquearlas en
 * orden inverso (el orden fisico cambia cuando una fila se actualiza entre dos lecturas) y caer en interbloqueo.
 *
 * <p>El orden se observa sin esperas arbitrarias: las filas se guardan en orden fisico OPUESTO al de bloqueo, otra conexion
 * sostiene la tercera fila, y se espera (con plazo) a que el intento quede bloqueado en ella; en ese instante las dos
 * primeras ya deben estar bloqueadas por el intento. Una consulta sin {@code ORDER BY} bloquearia primero la tercera fila
 * (orden fisico) y no habria tomado ninguna de las otras dos.
 */
@TestPropertySource(properties = "app.security.session.lock-timeout=PT30S")
class LoginThrottleLockOrderIntegrationTest extends AbstractSessionIntegrationTest {

    @Autowired
    private LoginThrottleStore throttle;

    private int freshBucket(int scope, int bound) {
        while (true) {
            int bucket = ThreadLocalRandom.current().nextInt(bound);
            Integer rows = jdbc.queryForObject("select count(*) from auth_login_throttle where scope=? and bucket=?",
                    Integer.class, scope, bucket);
            if (rows != null && rows == 0) {
                return bucket;
            }
        }
    }

    private void awaitAttemptBlockedOnARowLock() throws Exception {
        long deadline = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (System.nanoTime() < deadline) {
            Integer blocked = jdbc.queryForObject("select count(*) from pg_stat_activity where datname = current_database() "
                    + "and wait_event_type = 'Lock' and query ilike '%auth_login_throttle%'", Integer.class);
            if (blocked != null && blocked >= 1) {
                return;
            }
            LockSupport.parkNanos(Duration.ofMillis(10).toNanos());
        }
        throw new AssertionError("the throttle attempt never blocked on the held row lock");
    }

    @Test
    void theRowsOfAnAttemptAreLockedInScopeOrderWhateverTheirPhysicalOrderIs() throws Exception {
        int account = freshBucket(1, 65536);
        int accountSource = freshBucket(2, 262144);
        int source = freshBucket(3, 65536);
        // Orden fisico OPUESTO al orden de bloqueo: origen, cuenta+origen, cuenta.
        jdbc.update("insert into auth_login_throttle(scope, bucket, window_start, attempts) "
                + "values (3, ?, now(), 1), (2, ?, now(), 1), (1, ?, now(), 1)", source, accountSource, account);
        List<Integer> physical = jdbc.queryForList("select scope from auth_login_throttle where (scope = 1 and bucket = ?) "
                + "or (scope = 2 and bucket = ?) or (scope = 3 and bucket = ?) order by ctid", Integer.class,
                account, accountSource, source);
        assertEquals(List.of(3, 2, 1), physical, "precondition: the physical order is the opposite of the lock order");

        ExecutorService pool = Executors.newSingleThreadExecutor();
        try (Connection holder = rawConnection(); Connection observer = rawConnection()) {
            try (PreparedStatement hold = holder.prepareStatement(
                    "select 1 from auth_login_throttle where scope = 3 and bucket = ? for update")) {
                hold.setInt(1, source);
                hold.executeQuery().close();
            }
            Future<?> attempt = pool.submit(() -> throttle.attempt(account, accountSource, source));
            awaitAttemptBlockedOnARowLock();

            List<Integer> notHeldByTheAttempt = new ArrayList<>();
            try (PreparedStatement probe = observer.prepareStatement("select scope from auth_login_throttle "
                    + "where (scope = 1 and bucket = ?) or (scope = 2 and bucket = ?) order by scope for update skip locked")) {
                probe.setInt(1, account);
                probe.setInt(2, accountSource);
                try (ResultSet rs = probe.executeQuery()) {
                    while (rs.next()) {
                        notHeldByTheAttempt.add(rs.getInt(1));
                    }
                }
            }
            observer.rollback();
            assertEquals(List.of(), notHeldByTheAttempt, "while waiting for the third row the attempt must already hold the first "
                    + "two: the lock order is (scope, bucket) and never the physical order of the tuples");

            holder.rollback();
            attempt.get(10, TimeUnit.SECONDS);
        } finally {
            pool.shutdownNow();
        }
        assertEquals(List.of(2, 2, 2), jdbc.queryForList("select attempts from auth_login_throttle where (scope = 1 and bucket = ?) "
                + "or (scope = 2 and bucket = ?) or (scope = 3 and bucket = ?) order by scope", Integer.class,
                account, accountSource, source), "the released attempt completed and counted exactly once on every row");
    }
}
