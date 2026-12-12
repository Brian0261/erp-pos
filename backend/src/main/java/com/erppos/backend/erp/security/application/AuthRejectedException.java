package com.erppos.backend.erp.security.application;

import java.time.Duration;

/** Rechazo definitivo (ver {@link AuthRejection}); {@code retryAfter} solo para 429/503. Sin traza util: no es un defecto. */
public class AuthRejectedException extends RuntimeException {

    private final AuthRejection rejection;
    private final Duration retryAfter;

    public AuthRejectedException(AuthRejection rejection) {
        this(rejection, null);
    }

    public AuthRejectedException(AuthRejection rejection, Duration retryAfter) {
        super(rejection.message(), null, false, false);
        this.rejection = rejection;
        this.retryAfter = retryAfter;
    }

    public AuthRejection getRejection() {
        return rejection;
    }

    public Duration getRetryAfter() {
        return retryAfter;
    }
}
