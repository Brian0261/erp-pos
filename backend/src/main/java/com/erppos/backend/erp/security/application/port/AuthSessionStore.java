package com.erppos.backend.erp.security.application.port;

import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

import com.erppos.backend.erp.security.domain.session.SessionRecord;

/** Puerto de persistencia de sesiones (PostgreSQL primario es la autoridad; sin cache positiva). */
public interface AuthSessionStore {

    /** Un unico SELECT (snapshot READ COMMITTED) con sesion, usuario, version, activo y roles. */
    Optional<SessionRecord> find(UUID sessionId);

    /**
     * Crea una sesion en una transaccion corta: FOR NO KEY UPDATE sobre el usuario, verificacion de cuenta activa y
     * version capturada al autenticar, cuota y INSERT. El instante se captura despues de adquirir el lock.
     */
    SessionCreation create(UUID userId, long expectedSecurityVersion);

    /** Revocacion individual idempotente. Devuelve true solo si esta llamada produjo la revocacion. */
    boolean revoke(UUID sessionId, UUID userId);

    /** Actualiza actividad si sigue siendo elegible; nunca revive. No espera locks. */
    boolean touch(UUID sessionId);

    /**
     * Igual que {@link #touch} para varias sesiones en UNA sentencia, con el instante de actividad real de cada una.
     * Vigencia (revocada, expirada, inactiva, version, cuenta activa) se evalua con el reloj en el momento de ejecutar;
     * el valor persistido es {@code GREATEST(last_seen_at, LEAST(actividad, ahora))}: nunca disminuye, nunca supera
     * la actividad realmente admitida ni el instante de ejecucion. Filas bloqueadas se omiten (SKIP LOCKED) y se
     * bloquean en orden de id. Devuelve las filas actualizadas.
     */
    int touchAll(java.util.Map<UUID, Instant> activityBySession);

    int deleteExpiredSessions(Instant cutoff, int batchSize);

    int deleteOldSecurityEvents(Instant cutoff, int batchSize);

    CleanupBacklog backlog(Instant sessionCutoff, Instant eventCutoff, int cap);

    record SessionCreation(Outcome outcome, UUID sessionId, Instant createdAt, Instant expiresAt, Duration retryAfter) {
        public enum Outcome { CREATED, ACCOUNT_STALE, QUOTA_EXCEEDED }

        public static SessionCreation created(UUID id, Instant createdAt, Instant expiresAt) {
            return new SessionCreation(Outcome.CREATED, id, createdAt, expiresAt, null);
        }

        public static SessionCreation stale() {
            return new SessionCreation(Outcome.ACCOUNT_STALE, null, null, null, null);
        }

        public static SessionCreation quotaExceeded(Duration retryAfter) {
            return new SessionCreation(Outcome.QUOTA_EXCEEDED, null, null, null, retryAfter);
        }
    }

    /** Registros elegibles pendientes (acotado por {@code cap}) y atraso del mas antiguo. */
    record CleanupBacklog(long eligibleSessions, long eligibleEvents, Duration oldestSessionLag) {
    }
}
