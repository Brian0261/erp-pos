package com.erppos.backend.erp.security.application;

/**
 * Rechazos definitivos de autenticacion (rollback acreditado: sin efectos en el servidor). El codigo es el contrato
 * estable que consume el cliente; el mensaje HTTP es generico.
 */
public enum AuthRejection {
    INVALID_CREDENTIALS(401, "Invalid credentials"),
    INVALID_REQUEST(400, "Invalid request"),
    AMBIGUOUS_CREDENTIAL(400, "Ambiguous session credential"),
    LOGIN_THROTTLED(429, "Too many sign-in attempts"),
    SESSION_QUOTA_EXCEEDED(429, "Session creation quota exceeded"),
    LOGIN_BUSY(503, "Sign-in service busy"),
    LOGIN_CONTEXT_MISMATCH(409, "Sign-in context does not match"),
    LOGIN_SUPERSEDED(409, "Session already replaced"),
    LOGIN_SESSION_PRESENT(409, "A session is already active"),
    LOGIN_SESSION_CHANGED(409, "The active session changed"),
    CREDENTIAL_VALID(409, "The credential is valid and was not discarded");

    private final int httpStatus;
    private final String message;

    AuthRejection(int httpStatus, String message) {
        this.httpStatus = httpStatus;
        this.message = message;
    }

    public int httpStatus() {
        return httpStatus;
    }

    public String message() {
        return message;
    }
}
