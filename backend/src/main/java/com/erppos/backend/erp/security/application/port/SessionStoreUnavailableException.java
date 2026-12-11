package com.erppos.backend.erp.security.application.port;

/** Indisponibilidad temporal del almacen de sesiones (se traduce a 503; nunca a 401). */
public class SessionStoreUnavailableException extends RuntimeException {

    public SessionStoreUnavailableException(String message, Throwable cause) {
        super(message, cause);
    }
}
