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
     * Crea (y, si procede, sustituye a la predecesora) una sesion en UNA transaccion corta: FOR NO KEY UPDATE sobre el
     * usuario, FOR UPDATE sobre la fila de la sesion predecesora presentada, y solo DESPUES de ambos locks se captura el
     * instante con el que se reevaluan vigencia, binding esperado, linaje, cuenta, version y cuota. Una unica sentencia
     * de INSERT valida la cuota; la revocacion y el enlace {@code replaced_by} de la predecesora ocurren en la misma
     * transaccion. Si cualquier paso falla, la predecesora permanece intacta.
     *
     * @throws SessionStoreUnavailableException con {@code outcomeUnknown=true} si la escritura pudo confirmarse sin que
     *         el commit se acreditara; con {@code false} cuando el rollback esta acreditado.
     */
    SessionCreation create(CreateSessionCommand command);

    /** Only inside the transaction that authorizes and records the formal action. */
    SessionCreation rotate(RotationCommand command);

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

    /** Credencial presentada por el navegador: selector y SHA-256 del secreto (el secreto en claro no llega al almacen). */
    record PresentedCredential(UUID sessionId, byte[] secretHash) {
    }

    record RotationCommand(SessionRecord prior, long successorVersion, PresentedCredential presented,
                           UUID successorId, UUID successorBinding, byte[] successorHash) {}

    /** Datos de la nueva sesion y del contexto declarado ({@code presented} y {@code expectedBinding} pueden ser nulos). */
    record CreateSessionCommand(UUID userId, long expectedSecurityVersion, UUID newSessionId, UUID newBindingId,
                                byte[] newCredentialHash, PresentedCredential presented, UUID expectedBinding,
                                PasswordAttemptStore.Attempt passwordAttempt) {
        public CreateSessionCommand(UUID userId, long expectedSecurityVersion, UUID newSessionId, UUID newBindingId,
                                    byte[] newCredentialHash, PresentedCredential presented, UUID expectedBinding) {
            this(userId, expectedSecurityVersion, newSessionId, newBindingId, newCredentialHash, presented,
                    expectedBinding, null);
        }
    }

    record SessionCreation(Outcome outcome, UUID sessionId, Instant createdAt, Instant expiresAt, Duration retryAfter) {
        /**
         * CREATED: sesion nueva confirmada. ACCOUNT_STALE / QUOTA_EXCEEDED: sin efectos. CONTEXT_MISMATCH: el contexto
         * declarado no corresponde (cookie ausente o no verificable con binding esperado). SUPERSEDED: la predecesora ya
         * tiene sucesora (perdedor del unico ganador). SESSION_PRESENT / SESSION_CHANGED: sesion vigente que no
         * corresponde al contexto esperado. Todos los resultados distintos de CREATED dejan la base sin cambios.
         */
        public enum Outcome { CREATED, ACCOUNT_STALE, QUOTA_EXCEEDED, CONTEXT_MISMATCH, SUPERSEDED, SESSION_PRESENT, SESSION_CHANGED }

        public static SessionCreation created(UUID id, Instant createdAt, Instant expiresAt) {
            return new SessionCreation(Outcome.CREATED, id, createdAt, expiresAt, null);
        }

        public static SessionCreation stale() {
            return of(Outcome.ACCOUNT_STALE);
        }

        public static SessionCreation quotaExceeded(Duration retryAfter) {
            return new SessionCreation(Outcome.QUOTA_EXCEEDED, null, null, null, retryAfter);
        }

        public static SessionCreation of(Outcome outcome) {
            return new SessionCreation(outcome, null, null, null, null);
        }
    }

    /** Registros elegibles pendientes (acotado por {@code cap}) y atraso del mas antiguo. */
    record CleanupBacklog(long eligibleSessions, long eligibleEvents, Duration oldestSessionLag) {
    }
}
