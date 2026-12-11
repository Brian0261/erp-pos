package com.erppos.backend.erp.security.domain.session;

/** Resultado de la admision. Solo ADMITTED permite continuar; las demas causas no se exponen al cliente. */
public enum AdmissionDecision {
    ADMITTED,
    NOT_FOUND,
    REVOKED,
    ACCOUNT_INACTIVE,
    VERSION_STALE,
    EXPIRED_ABSOLUTE,
    EXPIRED_IDLE,
    TOKEN_MISMATCH
}
