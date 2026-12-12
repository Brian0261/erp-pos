package com.erppos.backend.erp.security.infrastructure.throttle;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.List;

import javax.sql.DataSource;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;

import com.erppos.backend.erp.security.application.port.LoginThrottleStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.infrastructure.config.AuthSecuritySettings;
import com.erppos.backend.erp.security.infrastructure.session.PersistenceFailureClassifier;
import com.erppos.backend.erp.security.infrastructure.session.SessionSecurityProperties;

/**
 * Contabilidad durable de intentos de login (SEC-SESSION-1D, R-2). Ventanas fijas, sin reembolsos ni reinicios por
 * exito; un rechazo no incrementa nada. Filas siempre bloqueadas en orden (ambito, cubeta) en UNA transaccion corta con
 * lock_timeout; el instante se captura despues de los locks (las filas nuevas nacen con ventana vencida para no
 * reutilizar un instante anterior a la espera). No mantiene conexion durante BCrypt: esta transaccion termina antes.
 * El espacio de cubetas es cerrado (maximo de filas: 65 536 + 262 144 + 65 536).
 */
@Component
public class JdbcLoginThrottleStore implements LoginThrottleStore {

    private static final String ENSURE_ROWS_SQL = """
            INSERT INTO auth_login_throttle (scope, bucket, window_start, attempts)
            VALUES (1, :a, to_timestamp(0), 0), (2, :as, to_timestamp(0), 0), (3, :s, to_timestamp(0), 0)
            ON CONFLICT (scope, bucket) DO NOTHING
            """;

    private static final String LOCK_ROWS_SQL = """
            SELECT scope, window_start, attempts
              FROM auth_login_throttle
             WHERE (scope = 1 AND bucket = :a) OR (scope = 2 AND bucket = :as) OR (scope = 3 AND bucket = :s)
             ORDER BY scope, bucket
               FOR UPDATE
            """;

    private static final String UPDATE_SQL =
            "UPDATE auth_login_throttle SET window_start = :ws, attempts = :attempts WHERE scope = :scope AND bucket = :bucket";

    private static final String DELETE_STALE_SQL = """
            DELETE FROM auth_login_throttle
             WHERE (scope, bucket) IN (SELECT scope, bucket FROM auth_login_throttle
                                        WHERE window_start < :cutoff
                                        ORDER BY window_start
                                        LIMIT :batch
                                          FOR UPDATE SKIP LOCKED)
            """;

    private record Row(int scope, Instant windowStart, int attempts) {
    }

    private final NamedParameterJdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final Duration window;
    private final int[] limits;
    private final long lockTimeoutMillis;

    public JdbcLoginThrottleStore(DataSource dataSource, PlatformTransactionManager transactionManager, Clock clock,
                                  AuthSecuritySettings settings, SessionSecurityProperties sessionProperties) {
        JdbcTemplate template = new JdbcTemplate(dataSource);
        template.setQueryTimeout((int) Math.max(1, sessionProperties.getQueryTimeout().toSeconds()));
        this.jdbc = new NamedParameterJdbcTemplate(template);
        this.tx = new TransactionTemplate(transactionManager);
        this.clock = clock;
        this.window = settings.window();
        this.limits = new int[] {settings.accountLimit(), settings.accountSourceLimit(), settings.sourceLimit()};
        this.lockTimeoutMillis = Math.max(100, sessionProperties.getLockTimeout().toMillis());
    }

    @Override
    public Decision attempt(int accountBucket, int accountSourceBucket, int sourceBucket) {
        try {
            return tx.execute(status -> {
                jdbc.getJdbcOperations().execute("SET LOCAL lock_timeout = " + lockTimeoutMillis);
                MapSqlParameterSource keys = new MapSqlParameterSource("a", accountBucket)
                        .addValue("as", accountSourceBucket).addValue("s", sourceBucket);
                jdbc.update(ENSURE_ROWS_SQL, keys);
                List<Row> rows = jdbc.query(LOCK_ROWS_SQL, keys, (rs, i) -> new Row(rs.getInt("scope"),
                        rs.getObject("window_start", OffsetDateTime.class).toInstant(), rs.getInt("attempts")));
                requireExactlyTheThreeScopes(rows);
                // Instante DESPUES de adquirir los locks (nunca antes de la espera por ellos).
                Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
                Duration retryAfter = null;
                Scope blocked = null;
                for (Row row : rows) {
                    boolean expired = !row.windowStart().plus(window).isAfter(now);
                    int effective = expired ? 0 : row.attempts();
                    if (effective >= limits[row.scope() - 1]) {
                        Duration remaining = Duration.between(now, row.windowStart().plus(window));
                        if (retryAfter == null || remaining.compareTo(retryAfter) > 0) {
                            retryAfter = remaining;
                            blocked = Scope.values()[row.scope() - 1];
                        }
                    }
                }
                if (blocked != null) {
                    long seconds = Math.max(1, (retryAfter.toMillis() + 999) / 1000);
                    return Decision.deny(Duration.ofSeconds(seconds), blocked);
                }
                int[] buckets = {accountBucket, accountSourceBucket, sourceBucket};
                for (Row row : rows) {
                    boolean expired = !row.windowStart().plus(window).isAfter(now);
                    int updated = jdbc.update(UPDATE_SQL, new MapSqlParameterSource("scope", row.scope())
                            .addValue("bucket", buckets[row.scope() - 1])
                            .addValue("ws", OffsetDateTime.ofInstant(expired ? now : row.windowStart(), ZoneOffset.UTC))
                            .addValue("attempts", expired ? 1 : row.attempts() + 1));
                    if (updated != 1) {
                        throw incompleteAccounting("a count update did not affect exactly one locked row");
                    }
                }
                return Decision.allow();
            });
        } catch (RuntimeException ex) {
            if (PersistenceFailureClassifier.isTransient(ex) || ex instanceof TransactionException) {
                throw new SessionStoreUnavailableException("Login throttle unavailable", ex, false);
            }
            throw ex;
        }
    }

    /**
     * ENSURE_ROWS_SQL no bloquea una fila preexistente (ON CONFLICT DO NOTHING) y LOCK_ROWS_SQL es otra sentencia con su propia
     * instantanea (READ COMMITTED): la limpieza puede borrar y confirmar una fila vencida entre ambas. Un intento solo se
     * autoriza si tiene bloqueadas y contabilizara exactamente las tres filas (cuenta, cuenta+origen, origen); si falta una
     * falla cerrado (503, sin BCrypt ni sesion) y la transaccion se revierte entera. No hay reintento: el cliente reintenta.
     */
    private static void requireExactlyTheThreeScopes(List<Row> rows) {
        if (rows.size() != 3 || rows.get(0).scope() != 1 || rows.get(1).scope() != 2 || rows.get(2).scope() != 3) {
            throw incompleteAccounting("a bucket row disappeared before it was locked");
        }
    }

    private static SessionStoreUnavailableException incompleteAccounting(String reason) {
        return new SessionStoreUnavailableException("Login throttle accounting incomplete: " + reason, null, false);
    }

    @Override
    public int deleteStale(Instant cutoff, int batchSize) {
        Integer deleted = tx.execute(status -> {
            jdbc.getJdbcOperations().execute("SET LOCAL lock_timeout = " + lockTimeoutMillis);
            return jdbc.update(DELETE_STALE_SQL, new MapSqlParameterSource("cutoff",
                    OffsetDateTime.ofInstant(cutoff, ZoneOffset.UTC)).addValue("batch", batchSize));
        });
        return deleted == null ? 0 : deleted;
    }
}
