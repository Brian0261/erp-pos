package com.erppos.backend.erp.security.infrastructure.session;

import java.security.MessageDigest;
import java.sql.Array;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.time.temporal.ChronoUnit;
import java.util.EnumSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;

import javax.sql.DataSource;

import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.support.TransactionTemplate;

import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionAdmissionPolicy;
import com.erppos.backend.erp.security.domain.session.SessionRecord;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;

/**
 * Adaptador JDBC de sesiones sobre PostgreSQL primario (sin cache positiva). Orden de locks:
 * users -> auth_sessions -> auth_security_events. Logout, touch y limpieza solo tocan auth_sessions.
 * Todas las transacciones son cortas, READ COMMITTED, con lock_timeout acotado y sin reintentos automaticos.
 */
@Component
public class JdbcAuthSessionStore implements AuthSessionStore {

    private static final String FIND_SQL = """
            SELECT s.id, s.user_id, s.security_version AS session_version, s.created_at, s.last_seen_at,
                   s.expires_at, s.revoked_at, u.username, u.email, u.active, u.security_version AS user_version,
                   s.credential_hash, s.binding_id, s.replaced_by,
                   COALESCE((SELECT array_agg(r.name ORDER BY r.name)
                               FROM user_roles ur JOIN roles r ON r.id = ur.role_id
                              WHERE ur.user_id = u.id), '{}'::varchar[]) AS roles
              FROM auth_sessions s
              JOIN users u ON u.id = s.user_id
             WHERE s.id = :id
            """;

    private static final String LOCK_USER_SQL =
            "SELECT active, security_version FROM users WHERE id = :id FOR NO KEY UPDATE";

    /**
     * Predecesora presentada por el navegador: lock de SU fila (FOR UPDATE OF s) tras el lock del usuario. Une su usuario
     * sin bloquearlo (orden de locks: users del nuevo login -> auth_sessions). Un unico ganador por predecesora: quien
     * la encuentra ya enlazada ({@code replaced_by}) pierde.
     */
    private static final String LOCK_PREDECESSOR_SQL = """
            SELECT s.id, s.user_id, s.security_version AS session_version, s.created_at, s.last_seen_at, s.expires_at,
                   s.revoked_at, s.credential_hash, s.binding_id, s.replaced_by,
                   u.active, u.security_version AS user_version
              FROM auth_sessions s
              JOIN users u ON u.id = s.user_id
             WHERE s.id = :id
               FOR UPDATE OF s
            """;

    /** Enlaza la predecesora (fila ya bloqueada): revoca si procede y registra la sucesora. Debe afectar exactamente 1 fila. */
    private static final String LINK_PREDECESSOR_SQL = """
            UPDATE auth_sessions
               SET revoked_at = COALESCE(revoked_at, :now), replaced_by = :successor
             WHERE id = :id AND replaced_by IS NULL
            """;

    private static final String COUNT_WINDOW_SQL =
            "SELECT count(*) FROM auth_sessions WHERE user_id = :userId AND created_at > :windowStart";

    private static final String QUOTA_BOUNDARY_SQL = """
            SELECT created_at FROM auth_sessions
             WHERE user_id = :userId AND created_at > :windowStart
             ORDER BY created_at ASC OFFSET :skip LIMIT 1
            """;

    /**
     * Cuota e insercion en UNA sentencia: se ejecuta con el lock del usuario ya tomado, de modo que su instantanea
     * (nueva sentencia, READ COMMITTED) ya ve cualquier login confirmado antes del lock. 0 filas = cuota agotada.
     */
    private static final String INSERT_IF_UNDER_QUOTA_SQL = """
            INSERT INTO auth_sessions (id, user_id, security_version, created_at, last_seen_at, expires_at,
                                       credential_hash, binding_id)
            SELECT :id, :userId, :version, :createdAt, :createdAt, :expiresAt, :credentialHash, :bindingId
             WHERE (SELECT count(*) FROM auth_sessions WHERE user_id = :userId AND created_at > :windowStart) < :max
            """;

    private static final String REVOKE_SQL =
            "UPDATE auth_sessions SET revoked_at = :now WHERE id = :id AND user_id = :userId AND revoked_at IS NULL";

    /**
     * Touch monotonico y acotado. SKIP LOCKED evita esperar un lock con un instante ya obsoleto: si otra
     * transaccion (logout, otro touch, limpieza) sostiene la fila, el touch simplemente se omite. Solo bloquea
     * la fila de la sesion (no users), por lo que no altera el orden de locks.
     */
    private static final String TOUCH_SQL = """
            WITH candidate AS (
                SELECT s.id
                  FROM auth_sessions s
                  JOIN users u ON u.id = s.user_id
                 WHERE s.id = :id
                   AND s.revoked_at IS NULL
                   AND s.expires_at > :now
                   AND s.last_seen_at > :idleFloor
                   AND s.last_seen_at <= :touchCeiling
                   AND u.active
                   AND u.security_version = s.security_version
                   FOR UPDATE OF s SKIP LOCKED
            )
            UPDATE auth_sessions t
               SET last_seen_at = GREATEST(t.last_seen_at, :now)
              FROM candidate c
             WHERE t.id = c.id
            """;

    /**
     * Lote de touch con el instante de actividad de cada sesion. La vigencia se evalua con el reloj de ejecucion
     * (:now); el valor escrito nunca supera la actividad real ni :now. Las filas se bloquean ordenadas por id y con
     * SKIP LOCKED (nunca espera), y solo se bloquea auth_sessions, por lo que no altera el orden users ->
     * auth_sessions -> auth_security_events. El texto SQL solo contiene indices generados; todo valor viaja como parametro.
     */
    private static final String TOUCH_ALL_HEAD = "WITH input(id, activity_at) AS (VALUES ";
    private static final String TOUCH_ALL_TAIL = """
            ),
            candidate AS (
                SELECT s.id, i.activity_at
                  FROM input i
                  JOIN auth_sessions s ON s.id = i.id
                  JOIN users u ON u.id = s.user_id
                 WHERE s.revoked_at IS NULL
                   AND s.expires_at > :now
                   AND s.last_seen_at > :idleFloor
                   AND s.last_seen_at <= i.activity_at - (:touchMicros * INTERVAL '1 microsecond')
                   AND u.active
                   AND u.security_version = s.security_version
                 ORDER BY s.id
                   FOR UPDATE OF s SKIP LOCKED
            )
            UPDATE auth_sessions t
               SET last_seen_at = GREATEST(t.last_seen_at, LEAST(c.activity_at, :now))
              FROM candidate c
             WHERE t.id = c.id
            """;

    /** Tope duro del lote: acota el texto SQL y el numero de parametros. */
    static final int MAX_TOUCH_BATCH = 1000;

    private static final String DELETE_SESSIONS_SQL = """
            DELETE FROM auth_sessions
             WHERE id IN (SELECT id FROM auth_sessions
                           WHERE expires_at < :cutoff
                           ORDER BY expires_at
                           LIMIT :batch
                           FOR UPDATE SKIP LOCKED)
            """;

    private static final String DELETE_EVENTS_SQL = """
            DELETE FROM auth_security_events
             WHERE id IN (SELECT id FROM auth_security_events
                           WHERE occurred_at < :cutoff
                           ORDER BY occurred_at
                           LIMIT :batch
                           FOR UPDATE SKIP LOCKED)
            """;

    private final NamedParameterJdbcTemplate jdbc;
    private final TransactionTemplate tx;
    private final Clock clock;
    private final SessionSecurityPolicy policy;
    private final long lockTimeoutMillis;

    /**
     * `transactionManager` is the application's manager, not a private one: if a caller already runs inside a managed
     * transaction (tests with a rolled-back fixture, a future composite use case) the store participates in it and
     * never commits or releases that transaction's connection. With no enclosing transaction (every production
     * call site) it opens and commits its own short transaction. Composition note: inside a caller's transaction the
     * {@code SET LOCAL lock_timeout} of {@code create}/{@code revoke} applies to the rest of that transaction.
     */
    public JdbcAuthSessionStore(DataSource dataSource, PlatformTransactionManager transactionManager, Clock clock,
                                SessionSecurityPolicy policy, SessionSecurityProperties properties) {
        JdbcTemplate template = new JdbcTemplate(dataSource);
        template.setQueryTimeout((int) Math.max(1, properties.getQueryTimeout().toSeconds()));
        this.jdbc = new NamedParameterJdbcTemplate(template);
        this.tx = new TransactionTemplate(transactionManager);
        this.clock = clock;
        this.policy = policy;
        this.lockTimeoutMillis = Math.max(100, properties.getLockTimeout().toMillis());
    }

    @Override
    public Optional<SessionRecord> find(UUID sessionId) {
        return guarded(() -> jdbc.query(FIND_SQL, Map.of("id", sessionId), (rs, i) -> map(rs)).stream().findFirst());
    }

    @Override
    public SessionCreation create(CreateSessionCommand command) {
        // wrote=true solo cuando el cuerpo termino con TODAS las escrituras ejecutadas: a partir de ahi, un fallo al
        // terminar la transaccion deja el resultado DESCONOCIDO (no se asume ni rollback ni commit).
        boolean[] wrote = {false};
        try {
            return tx.execute(status -> createInTransaction(command, wrote));
        } catch (RuntimeException ex) {
            if (wrote[0]) {
                throw new SessionStoreUnavailableException("Session store outcome unknown", ex, true);
            }
            if (ex instanceof SessionStoreUnavailableException unavailable) {
                throw unavailable;
            }
            if (ex instanceof DuplicateKeyException || ex instanceof TransactionException
                    || PersistenceFailureClassifier.isTransient(ex)) {
                throw new SessionStoreUnavailableException("Session store unavailable", ex, false);
            }
            throw ex;
        }
    }

    private SessionCreation createInTransaction(CreateSessionCommand c, boolean[] wrote) {
        setLockTimeout();
        // A public login settles its verified attempt and creates the session in this same commit.
        // The factor routine already locks and checks the exact active user and security version.
        var attempt = c.passwordAttempt();
        if (attempt != null) {
            if (!c.userId().equals(attempt.owner().user()) || c.expectedSecurityVersion() != attempt.owner().version()
                    || attempt.owner().session() != null) return SessionCreation.stale();
            Boolean qualified = jdbc.queryForObject("""
                    select public.finish_password_factor(:id,:version,cast(null as uuid),:attempt,'MATCH')
                    """, Map.of("id", c.userId(), "version", c.expectedSecurityVersion(), "attempt", attempt.id()), Boolean.class);
            if (!Boolean.TRUE.equals(qualified)) return SessionCreation.stale();
        } else {
            List<UserState> users = jdbc.query(LOCK_USER_SQL, Map.of("id", c.userId()),
                    (rs, i) -> new UserState(rs.getBoolean("active"), rs.getLong("security_version")));
            if (users.isEmpty() || !users.get(0).active() || users.get(0).version() != c.expectedSecurityVersion()) {
                return SessionCreation.stale();
            }
        }
        SessionRecord predecessor = c.presented() == null ? null : jdbc.query(LOCK_PREDECESSOR_SQL,
                Map.of("id", c.presented().sessionId()), (rs, i) -> mapPredecessor(rs)).stream().findFirst().orElse(null);
        // Instante capturado DESPUES de adquirir los locks y de leer los estados que gobiernan la decision: nunca antes
        // de una espera. Con el se reevaluan vigencia, binding, linaje, cuenta, version y cuota.
        Instant now = micros(clock.instant());
        boolean verified = predecessor != null && predecessor.credentialHash() != null
                && MessageDigest.isEqual(predecessor.credentialHash(), c.presented().secretHash());
        UUID expected = c.expectedBinding();
        boolean replacePredecessor = false;
        if (!verified) {
            // Nada que proteger, pero un contexto declarado que no se puede acreditar NO se degrada a login fresco.
            if (expected != null) {
                return SessionCreation.of(SessionCreation.Outcome.CONTEXT_MISMATCH);
            }
        } else if (predecessor.replacedBy() != null) {
            return SessionCreation.of(SessionCreation.Outcome.SUPERSEDED);
        } else {
            boolean admissible = SessionAdmissionPolicy.evaluate(predecessor, now, policy) == AdmissionDecision.ADMITTED;
            if (admissible && expected == null) {
                return SessionCreation.of(SessionCreation.Outcome.SESSION_PRESENT);
            }
            if (expected != null && !expected.equals(predecessor.bindingId())) {
                return SessionCreation.of(SessionCreation.Outcome.SESSION_CHANGED);
            }
            replacePredecessor = true;
        }
        Instant windowStart = now.minus(policy.quotaWindow());
        Instant expiresAt = now.plus(policy.absoluteTtl());
        int inserted = insertSession(c.newSessionId(), c.userId(), c.expectedSecurityVersion(),
                c.newBindingId(), c.newCredentialHash(), now, expiresAt, windowStart);
        if (inserted == 0) {
            return quotaExceeded(c.userId(), now, windowStart);
        }
        if (replacePredecessor) {
            linkPredecessor(predecessor.sessionId(), c.newSessionId(), now);
        }
        wrote[0] = true;
        return SessionCreation.created(c.newSessionId(), now, expiresAt);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public SessionCreation rotate(RotationCommand c) {
        SessionRecord prior = c.prior();
        if (c.presented() == null || !prior.sessionId().equals(c.presented().sessionId())
                || (c.successorVersion() != prior.userVersion() && c.successorVersion() != prior.userVersion() + 1)) {
            return SessionCreation.stale();
        }
        var locked = jdbc.query(LOCK_PREDECESSOR_SQL, Map.of("id", prior.sessionId()),
                (rs, i) -> mapPredecessor(rs)).stream().findFirst().orElse(null);
        Instant now = micros(clock.instant());
        if (locked == null || !locked.active() || locked.revokedAt() != null || locked.replacedBy() != null
                || !prior.userId().equals(locked.userId()) || !prior.bindingId().equals(locked.bindingId())
                || prior.sessionVersion() != locked.sessionVersion() || c.successorVersion() != locked.userVersion()
                || locked.credentialHash() == null || !MessageDigest.isEqual(locked.credentialHash(), c.presented().secretHash())
                || SessionAdmissionPolicy.evaluate(prior, now, policy) != AdmissionDecision.ADMITTED
                || !now.isBefore(locked.expiresAt()) || !now.isBefore(locked.lastSeenAt().plus(policy.idleTimeout()))) {
            return SessionCreation.stale();
        }
        Instant windowStart = now.minus(policy.quotaWindow());
        Instant expires = now.plus(policy.absoluteTtl());
        if (insertSession(c.successorId(), prior.userId(), c.successorVersion(),
                c.successorBinding(), c.successorHash(), now, expires, windowStart) != 1) {
            return quotaExceeded(prior.userId(), now, windowStart);
        }
        linkPredecessor(prior.sessionId(), c.successorId(), now);
        return SessionCreation.created(c.successorId(), now, expires);
    }

    private int insertSession(UUID session, UUID user, long version, UUID binding, byte[] hash,
                              Instant created, Instant expires, Instant windowStart) {
        return jdbc.update(INSERT_IF_UNDER_QUOTA_SQL, new MapSqlParameterSource("id", session)
                .addValue("userId", user).addValue("version", version)
                .addValue("createdAt", odt(created)).addValue("expiresAt", odt(expires))
                .addValue("windowStart", odt(windowStart)).addValue("max", (long) policy.maxSessionsPerWindow())
                .addValue("credentialHash", hash).addValue("bindingId", binding));
    }

    private void linkPredecessor(UUID predecessor, UUID successor, Instant now) {
        int linked = jdbc.update(LINK_PREDECESSOR_SQL, new MapSqlParameterSource("id", predecessor)
                .addValue("successor", successor).addValue("now", odt(now)));
        if (linked != 1) throw new IllegalStateException("Session replacement must link exactly one predecessor");
    }

    private SessionCreation quotaExceeded(UUID userId, Instant now, Instant windowStart) {
        // Cuota agotada (el lock del usuario sigue tomado: el recuento no cambia entre la insercion y esta consulta).
        long inWindow = nullToZero(jdbc.queryForObject(COUNT_WINDOW_SQL,
                new MapSqlParameterSource("userId", userId).addValue("windowStart", odt(windowStart)), Long.class));
        long skip = Math.max(0, inWindow - policy.maxSessionsPerWindow());
        Instant boundary = jdbc.query(QUOTA_BOUNDARY_SQL,
                new MapSqlParameterSource("userId", userId).addValue("windowStart", odt(windowStart)).addValue("skip", skip),
                (rs, i) -> rs.getObject("created_at", OffsetDateTime.class).toInstant()).stream().findFirst().orElse(now);
        Duration retry = Duration.between(now, boundary.plus(policy.quotaWindow()));
        long seconds = Math.max(1, (retry.toMillis() + 999) / 1000);
        return SessionCreation.quotaExceeded(Duration.ofSeconds(seconds));
    }

    private static SessionRecord mapPredecessor(ResultSet rs) throws SQLException {
        OffsetDateTime revoked = rs.getObject("revoked_at", OffsetDateTime.class);
        return new SessionRecord(
                rs.getObject("id", UUID.class),
                rs.getObject("user_id", UUID.class),
                rs.getLong("session_version"),
                rs.getObject("created_at", OffsetDateTime.class).toInstant(),
                rs.getObject("last_seen_at", OffsetDateTime.class).toInstant(),
                rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
                revoked == null ? null : revoked.toInstant(),
                null, null,
                rs.getBoolean("active"),
                rs.getLong("user_version"),
                Set.of(),
                rs.getBytes("credential_hash"),
                rs.getObject("binding_id", UUID.class),
                rs.getObject("replaced_by", UUID.class));
    }

    @Override
    public boolean revoke(UUID sessionId, UUID userId) {
        boolean[] wrote = {false};
        try {
            Boolean effective = tx.execute(status -> {
                setLockTimeout();
                Instant now = micros(clock.instant());
                boolean changed = jdbc.update(REVOKE_SQL, new MapSqlParameterSource("id", sessionId).addValue("userId", userId)
                        .addValue("now", odt(now))) > 0;
                wrote[0] = changed;
                return changed;
            });
            return Boolean.TRUE.equals(effective);
        } catch (RuntimeException ex) {
            if (wrote[0]) {
                throw new SessionStoreUnavailableException("Session store outcome unknown", ex, true);
            }
            if (PersistenceFailureClassifier.isTransient(ex) || ex instanceof TransactionException) {
                throw new SessionStoreUnavailableException("Session store unavailable", ex, false);
            }
            throw ex;
        }
    }

    @Override
    public boolean touch(UUID sessionId) {
        // Instante actualizado al momento de ejecutar (no el de la admision): revalida con tiempo vigente.
        Instant now = micros(clock.instant());
        return guarded(() -> jdbc.update(TOUCH_SQL, new MapSqlParameterSource("id", sessionId)
                .addValue("now", odt(now))
                .addValue("idleFloor", odt(now.minus(policy.idleTimeout())))
                .addValue("touchCeiling", odt(now.minus(policy.touchInterval())))) > 0);
    }

    @Override
    public int touchAll(Map<UUID, Instant> activityBySession) {
        if (activityBySession.isEmpty()) {
            return 0;
        }
        if (activityBySession.size() > MAX_TOUCH_BATCH) {
            throw new IllegalArgumentException("touch batch too large");
        }
        Instant now = micros(clock.instant());
        MapSqlParameterSource params = new MapSqlParameterSource()
                .addValue("now", odt(now))
                .addValue("idleFloor", odt(now.minus(policy.idleTimeout())))
                .addValue("touchMicros", policy.touchInterval().toNanos() / 1_000L);
        StringBuilder sql = new StringBuilder(TOUCH_ALL_HEAD);
        int index = 0;
        for (Map.Entry<UUID, Instant> entry : new java.util.TreeMap<>(activityBySession).entrySet()) {
            if (index > 0) {
                sql.append(", ");
            }
            sql.append("(CAST(:i").append(index).append(" AS uuid), CAST(:a").append(index).append(" AS timestamptz))");
            params.addValue("i" + index, entry.getKey());
            params.addValue("a" + index, odt(micros(entry.getValue())));
            index++;
        }
        sql.append(TOUCH_ALL_TAIL);
        return guarded(() -> jdbc.update(sql.toString(), params));
    }

    @Override
    public int deleteExpiredSessions(Instant cutoff, int batchSize) {
        return deleteBatch(DELETE_SESSIONS_SQL, cutoff, batchSize);
    }

    @Override
    public int deleteOldSecurityEvents(Instant cutoff, int batchSize) {
        return deleteBatch(DELETE_EVENTS_SQL, cutoff, batchSize);
    }

    @Override
    public CleanupBacklog backlog(Instant sessionCutoff, Instant eventCutoff, int cap) {
        return guarded(() -> {
            long sessions = nullToZero(jdbc.queryForObject(
                    "SELECT count(*) FROM (SELECT 1 FROM auth_sessions WHERE expires_at < :cutoff LIMIT :cap) x",
                    new MapSqlParameterSource("cutoff", odt(sessionCutoff)).addValue("cap", cap), Long.class));
            long events = nullToZero(jdbc.queryForObject(
                    "SELECT count(*) FROM (SELECT 1 FROM auth_security_events WHERE occurred_at < :cutoff LIMIT :cap) x",
                    new MapSqlParameterSource("cutoff", odt(eventCutoff)).addValue("cap", cap), Long.class));
            OffsetDateTime oldestRow = jdbc.queryForObject(
                    "SELECT min(expires_at) FROM auth_sessions WHERE expires_at < :cutoff",
                    Map.of("cutoff", odt(sessionCutoff)), OffsetDateTime.class);
            Instant oldest = oldestRow == null ? null : oldestRow.toInstant();
            Duration lag = oldest == null ? Duration.ZERO : Duration.between(oldest, sessionCutoff);
            return new CleanupBacklog(sessions, events, lag.isNegative() ? Duration.ZERO : lag);
        });
    }

    private int deleteBatch(String sql, Instant cutoff, int batchSize) {
        Integer deleted = guarded(() -> tx.execute(status -> {
            setLockTimeout();
            return jdbc.update(sql, new MapSqlParameterSource("cutoff", odt(cutoff)).addValue("batch", batchSize));
        }));
        return deleted == null ? 0 : deleted;
    }

    private void setLockTimeout() {
        // Valor numerico propio (sin entrada externa): SET LOCAL solo vive hasta el fin de la transaccion.
        jdbc.getJdbcOperations().execute("SET LOCAL lock_timeout = " + lockTimeoutMillis);
    }

    private <T> T guarded(Supplier<T> action) {
        try {
            return action.get();
        } catch (RuntimeException ex) {
            if (PersistenceFailureClassifier.isTransient(ex)) {
                throw new SessionStoreUnavailableException("Session store unavailable", ex);
            }
            throw ex;
        }
    }

    private SessionRecord map(ResultSet rs) throws SQLException {
        Array array = rs.getArray("roles");
        Set<RoleName> roles = EnumSet.noneOf(RoleName.class);
        if (array != null) {
            for (Object name : (Object[]) array.getArray()) {
                roles.add(RoleName.valueOf(name.toString()));
            }
        }
        OffsetDateTime revoked = rs.getObject("revoked_at", OffsetDateTime.class);
        return new SessionRecord(
                rs.getObject("id", UUID.class),
                rs.getObject("user_id", UUID.class),
                rs.getLong("session_version"),
                rs.getObject("created_at", OffsetDateTime.class).toInstant(),
                rs.getObject("last_seen_at", OffsetDateTime.class).toInstant(),
                rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
                revoked == null ? null : revoked.toInstant(),
                rs.getString("username"),
                rs.getString("email"),
                rs.getBoolean("active"),
                rs.getLong("user_version"),
                roles,
                rs.getBytes("credential_hash"),
                rs.getObject("binding_id", UUID.class),
                rs.getObject("replaced_by", UUID.class));
    }

    private static Instant micros(Instant instant) {
        return instant.truncatedTo(ChronoUnit.MICROS);
    }

    private static OffsetDateTime odt(Instant instant) {
        return OffsetDateTime.ofInstant(micros(instant), ZoneOffset.UTC);
    }

    private static long nullToZero(Long value) {
        return value == null ? 0 : value;
    }

    private record UserState(boolean active, long version) {
    }
}
