package com.erppos.backend.erp.security.domain.session;

import java.time.Instant;

/**
 * Regla unica de admision (pura y determinista). Limite estricto:
 * valida si y solo si {@code now < expiresAt} y {@code now < lastSeenAt + idle}.
 */
public final class SessionAdmissionPolicy {

    private SessionAdmissionPolicy() {
    }

    public static AdmissionDecision evaluate(SessionRecord record, Instant now, SessionSecurityPolicy policy) {
        if (record == null) {
            return AdmissionDecision.NOT_FOUND;
        }
        if (record.revokedAt() != null) {
            return AdmissionDecision.REVOKED;
        }
        if (!record.active()) {
            return AdmissionDecision.ACCOUNT_INACTIVE;
        }
        if (record.sessionVersion() != record.userVersion()) {
            return AdmissionDecision.VERSION_STALE;
        }
        if (!now.isBefore(record.expiresAt())) {
            return AdmissionDecision.EXPIRED_ABSOLUTE;
        }
        if (!now.isBefore(record.lastSeenAt().plus(policy.idleTimeout()))) {
            return AdmissionDecision.EXPIRED_IDLE;
        }
        return AdmissionDecision.ADMITTED;
    }

    /** Elegible para actualizar actividad: ya transcurrio al menos el intervalo desde la ultima marca. */
    public static boolean touchEligible(SessionRecord record, Instant now, SessionSecurityPolicy policy) {
        return !now.isBefore(record.lastSeenAt().plus(policy.touchInterval()));
    }
}
