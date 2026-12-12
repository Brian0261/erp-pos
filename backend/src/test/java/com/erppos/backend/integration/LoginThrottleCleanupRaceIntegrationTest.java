package com.erppos.backend.integration;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertTrue;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ThreadLocalRandom;
import java.util.concurrent.atomic.AtomicBoolean;

import javax.sql.DataSource;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;

import com.erppos.backend.erp.security.application.port.LoginThrottleStore;
import com.erppos.backend.erp.security.application.port.LoginThrottleStore.Decision;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.session.SessionSecurityProperties;
import com.erppos.backend.erp.security.infrastructure.throttle.JdbcLoginThrottleStore;
import com.erppos.backend.erp.security.infrastructure.throttle.LoginThrottleCleanupJob;

/**
 * SEC-SESSION-1D (R-2): el intento de login nunca se autoriza si no ha contabilizado y bloqueado EXACTAMENTE las tres filas
 * (cuenta, cuenta+origen, origen).
 *
 * <p>Carrera estudiada: {@code ENSURE_ROWS_SQL} es {@code INSERT ... ON CONFLICT DO NOTHING}; ante una fila preexistente no
 * la inserta ni la bloquea. Entre esa sentencia y {@code LOCK_ROWS_SQL} (otra sentencia, con su propia instantanea en
 * READ COMMITTED) la limpieza real ({@link LoginThrottleCleanupJob}) puede borrar y confirmar la fila vencida; el
 * {@code SELECT ... FOR UPDATE} ya no la devuelve y el intento se autorizaria sin contabilizarla (o sin contabilizar nada).
 *
 * <p>Determinista, sin esperas ni azar: un {@link DataSource} intermediario ejecuta, UNA vez y en el hilo del intento, la
 * limpieza real justo despues de que el intento ejecuta su {@code INSERT} y antes de su {@code SELECT ... FOR UPDATE}. El
 * mismo intermediario permite ademas inyectar un {@code UPDATE} que no afecta a una fila.
 */
class LoginThrottleCleanupRaceIntegrationTest extends AbstractSessionIntegrationTest {

    @Autowired
    private LoginThrottleStore throttle;
    @Autowired
    private DataSource dataSource;
    @Autowired
    private AuthSecuritySettings settings;
    @Autowired
    private SessionSecurityProperties sessionProperties;

    private interface Hook {
        void run(Connection attemptConnection) throws Exception;
    }

    private interface Handler {
        Object handle(Method method, Object[] args) throws Throwable;
    }

    private static final class Interceptor {
        /** Una vez, tras el INSERT del intento y antes de su SELECT ... FOR UPDATE. */
        Hook afterEnsure;
        /** Si es true, el UPDATE de contabilidad informa 0 filas afectadas. */
        boolean updatesAffectNothing;
        final AtomicBoolean fired = new AtomicBoolean();
    }

    // ---------------------------------------------------------------- intermediario JDBC (solo pruebas)

    @SuppressWarnings("unchecked")
    private static <T> T proxy(Class<T> type, Handler handler) {
        return (T) Proxy.newProxyInstance(type.getClassLoader(), new Class<?>[] {type}, (p, m, a) -> handler.handle(m, a));
    }

    private static Object invoke(Method method, Object target, Object[] args) throws Throwable {
        try {
            return method.invoke(target, args);
        } catch (InvocationTargetException ex) {
            throw ex.getCause();
        }
    }

    private LoginThrottleStore storeThrough(Interceptor interceptor) {
        DataSource intercepted = proxy(DataSource.class, (method, args) -> {
            Object result = invoke(method, dataSource, args);
            if (!"getConnection".equals(method.getName())) {
                return result;
            }
            Connection real = (Connection) result;
            return proxy(Connection.class, (m, a) -> {
                Object r = invoke(m, real, a);
                if ("prepareStatement".equals(m.getName()) && a != null && a.length > 0 && a[0] instanceof String sql) {
                    PreparedStatement statement = (PreparedStatement) r;
                    return proxy(PreparedStatement.class, (sm, sa) -> {
                        Object out = invoke(sm, statement, sa);
                        if (sm.getName().startsWith("execute")) {
                            String text = sql.stripLeading();
                            if (text.startsWith("INSERT INTO auth_login_throttle") && interceptor.afterEnsure != null
                                    && interceptor.fired.compareAndSet(false, true)) {
                                interceptor.afterEnsure.run(real);
                            }
                            if ("executeUpdate".equals(sm.getName()) && text.startsWith("UPDATE auth_login_throttle") && interceptor.updatesAffectNothing) {
                                return 0;
                            }
                        }
                        return out;
                    });
                }
                return r;
            });
        });
        return new JdbcLoginThrottleStore(intercepted, new DataSourceTransactionManager(intercepted), clock, settings,
                sessionProperties);
    }

    // ---------------------------------------------------------------- utilidades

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

    private void insertStale(int scope, int bucket) {
        Instant longAgo = clock.instant().minus(settings.window().multipliedBy(3));
        jdbc.update("insert into auth_login_throttle(scope, bucket, window_start, attempts) values (?, ?, ?, 7)", scope, bucket,
                odt(longAgo));
    }

    private String rows(int account, int accountSource, int source) {
        List<String> found = jdbc.query("select scope, attempts from auth_login_throttle where (scope = 1 and bucket = ?) "
                + "or (scope = 2 and bucket = ?) or (scope = 3 and bucket = ?) order by scope",
                (rs, i) -> "scope" + rs.getInt(1) + "=" + rs.getInt(2), account, accountSource, source);
        return found.toString();
    }

    private int countRows(int account, int accountSource, int source) {
        Integer count = jdbc.queryForObject("select count(*) from auth_login_throttle where (scope = 1 and bucket = ?) "
                + "or (scope = 2 and bucket = ?) or (scope = 3 and bucket = ?)", Integer.class, account, accountSource, source);
        return count == null ? -1 : count;
    }

    /** What the attempt observed about its own transaction and about the rows it had NOT locked when the cleanup ran. */
    private record Observed(String isolation, int staleRowsLockableByAnotherConnection, int staleRowsGoneAfterCleanup) {
    }

    private Hook realCleanup(int[][] staleKeys, List<Observed> sink) {
        return attemptConnection -> {
            String isolation;
            try (Statement s = attemptConnection.createStatement(); ResultSet rs = s.executeQuery("show transaction_isolation")) {
                rs.next();
                isolation = rs.getString(1);
            }
            // Evidencia de locks: ON CONFLICT DO NOTHING no bloqueo las filas preexistentes; otra conexion puede bloquearlas.
            int lockable = 0;
            try (Connection other = rawConnection()) {
                for (int[] key : staleKeys) {
                    try (PreparedStatement p = other.prepareStatement(
                            "select 1 from auth_login_throttle where scope = ? and bucket = ? for update skip locked")) {
                        p.setInt(1, key[0]);
                        p.setInt(2, key[1]);
                        try (ResultSet rs = p.executeQuery()) {
                            if (rs.next()) {
                                lockable++;
                            }
                        }
                    }
                }
                other.rollback();
            }
            // La limpieza real (misma clase y mismo calculo del corte que el trabajo programado) en OTRA conexion.
            new LoginThrottleCleanupJob(throttle, settings, clock).runOnce();
            int gone = 0;
            try (Connection after = rawConnection()) {
                for (int[] key : staleKeys) {
                    try (PreparedStatement p = after.prepareStatement(
                            "select 1 from auth_login_throttle where scope = ? and bucket = ?")) {
                        p.setInt(1, key[0]);
                        p.setInt(2, key[1]);
                        try (ResultSet rs = p.executeQuery()) {
                            if (!rs.next()) {
                                gone++;
                            }
                        }
                    }
                }
                after.rollback();
            }
            sink.add(new Observed(isolation, lockable, gone));
        };
    }

    private void attemptThroughTheRace(int[][] staleKeys, int account, int accountSource, int source) {
        List<Observed> observed = new ArrayList<>();
        Interceptor interceptor = new Interceptor();
        interceptor.afterEnsure = realCleanup(staleKeys, observed);
        LoginThrottleStore racing = storeThrough(interceptor);

        Decision decision = null;
        SessionStoreUnavailableException failure = null;
        try {
            decision = racing.attempt(account, accountSource, source);
        } catch (SessionStoreUnavailableException ex) {
            failure = ex;
        }

        assertEquals(1, observed.size(), "the cleanup ran exactly once, between the INSERT and the SELECT ... FOR UPDATE");
        Observed seen = observed.get(0);
        assertEquals("read committed", seen.isolation(), "the attempt runs in READ COMMITTED: every statement has its own snapshot");
        assertEquals(staleKeys.length, seen.staleRowsLockableByAnotherConnection(),
                "ON CONFLICT DO NOTHING takes no lock on a pre-existing row: another connection can lock it");
        assertEquals(staleKeys.length, seen.staleRowsGoneAfterCleanup(), "the real cleanup removed the stale rows and committed");

        assertNull(decision, "an attempt whose rows disappeared before it locked them was ALLOWED (decision=" + decision
                + ") and the table holds " + rows(account, accountSource, source) + " instead of one count per scope");
        assertNotNull(failure, "the attempt must fail closed");
        assertTrue(!failure.isOutcomeUnknown(), "it is a clean rollback, not an unknown commit");
        assertEquals(0, countRows(account, accountSource, source), "the failed attempt rolled back and left nothing: "
                + rows(account, accountSource, source));
    }

    private void aFreshAttemptAfterwardsCountsOnEveryScope(int account, int accountSource, int source) {
        Decision again = throttle.attempt(account, accountSource, source);
        assertTrue(again.allowed(), "the client's next attempt is admitted normally");
        assertEquals("[scope1=1, scope2=1, scope3=1]", rows(account, accountSource, source),
                "and it is counted exactly once on every scope");
    }

    // ---------------------------------------------------------------- pruebas

    @Test
    void anAttemptWhoseThreeStaleRowsAreCleanedBetweenEnsureAndLockIsNeverAllowedUncounted() {
        int account = freshBucket(1, 65536);
        int accountSource = freshBucket(2, 262144);
        int source = freshBucket(3, 65536);
        insertStale(1, account);
        insertStale(2, accountSource);
        insertStale(3, source);

        attemptThroughTheRace(new int[][] {{1, account}, {2, accountSource}, {3, source}}, account, accountSource, source);
        aFreshAttemptAfterwardsCountsOnEveryScope(account, accountSource, source);
    }

    @Test
    void anAttemptWhoseOneStaleRowIsCleanedBetweenEnsureAndLockIsNeverAllowedPartiallyCounted() {
        int account = freshBucket(1, 65536);
        int accountSource = freshBucket(2, 262144);
        int source = freshBucket(3, 65536);
        insertStale(1, account);   // only the account row pre-exists: the other two are inserted by the attempt itself

        attemptThroughTheRace(new int[][] {{1, account}}, account, accountSource, source);
        aFreshAttemptAfterwardsCountsOnEveryScope(account, accountSource, source);
    }

    @Test
    void anUpdateThatDoesNotAffectExactlyOneRowFailsClosedAndRollsBackEveryCount() {
        int account = freshBucket(1, 65536);
        int accountSource = freshBucket(2, 262144);
        int source = freshBucket(3, 65536);
        jdbc.update("insert into auth_login_throttle(scope, bucket, window_start, attempts) "
                + "values (1, ?, now(), 3), (2, ?, now(), 3), (3, ?, now(), 3)", account, accountSource, source);
        Interceptor interceptor = new Interceptor();
        interceptor.updatesAffectNothing = true;
        LoginThrottleStore faulty = storeThrough(interceptor);

        Decision decision = null;
        SessionStoreUnavailableException failure = null;
        try {
            decision = faulty.attempt(account, accountSource, source);
        } catch (SessionStoreUnavailableException ex) {
            failure = ex;
        }
        assertNull(decision, "an attempt whose accounting UPDATE did not hit exactly one row was ALLOWED (decision=" + decision + ")");
        assertNotNull(failure, "the attempt must fail closed");
        assertEquals("[scope1=3, scope2=3, scope3=3]", rows(account, accountSource, source),
                "nothing was counted: the transaction rolled back");
    }
}
