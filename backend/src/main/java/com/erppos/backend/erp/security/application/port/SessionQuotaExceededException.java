package com.erppos.backend.erp.security.application.port;

import java.time.Duration;

/** Cuota de creacion de sesiones excedida tras autenticar correctamente (se traduce a 429). */
public class SessionQuotaExceededException extends RuntimeException {

    private final Duration retryAfter;

    public SessionQuotaExceededException(Duration retryAfter) {
        super("Session creation quota exceeded");
        this.retryAfter = retryAfter;
    }

    public Duration getRetryAfter() {
        return retryAfter;
    }
}
