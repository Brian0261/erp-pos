package com.erppos.backend.erp.security.application;

import java.time.Instant;
import java.util.UUID;

import com.erppos.backend.erp.security.domain.SecurityUser;

/** Login confirmado (commit acreditado). {@code cookieValue} y {@code csrfToken} no deben registrarse. */
public record AuthResult(
        String cookieValue,
        UUID bindingId,
        String csrfToken,
        Instant expiresAt,
        SecurityUser user
) {
    @Override
    public String toString() {
        return "AuthResult[redacted]";
    }
}
