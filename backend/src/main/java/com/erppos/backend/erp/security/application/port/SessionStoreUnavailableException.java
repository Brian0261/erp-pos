package com.erppos.backend.erp.security.application.port;

/**
 * Indisponibilidad temporal del almacen de sesiones (se traduce a 503; nunca a 401). {@link #isOutcomeUnknown()}
 * es true solo cuando la escritura de una operacion de autenticacion pudo haber hecho commit sin que se confirmara
 * (p. ej. conexion perdida durante el COMMIT): el cliente debe reconciliar y no asumir ni rollback ni commit.
 */
public class SessionStoreUnavailableException extends RuntimeException {

    private final boolean outcomeUnknown;

    public SessionStoreUnavailableException(String message, Throwable cause) {
        this(message, cause, false);
    }

    public SessionStoreUnavailableException(String message, Throwable cause, boolean outcomeUnknown) {
        super(message, cause);
        this.outcomeUnknown = outcomeUnknown;
    }

    public boolean isOutcomeUnknown() {
        return outcomeUnknown;
    }
}
