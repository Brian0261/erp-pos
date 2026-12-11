package com.erppos.backend.erp.security.infrastructure.jwt;

/** Credencial rechazada. El motivo es un codigo controlado: nunca incluye el token ni sus claims. */
public class InvalidSessionTokenException extends RuntimeException {

    public enum Reason {
        MALFORMED, TOO_LONG, SIGNATURE, ALGORITHM, TYPE, HEADER, ISSUER, AUDIENCE, CLAIMS, SUBJECT, SESSION_ID,
        ISSUED_AT, EXPIRATION, EXPIRED
    }

    private final Reason reason;

    public InvalidSessionTokenException(Reason reason) {
        super("Invalid session credential: " + reason);
        this.reason = reason;
    }

    public InvalidSessionTokenException(Reason reason, Throwable cause) {
        super("Invalid session credential: " + reason, cause);
        this.reason = reason;
    }

    public Reason getReason() {
        return reason;
    }
}
