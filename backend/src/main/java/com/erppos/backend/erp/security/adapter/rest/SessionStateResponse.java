package com.erppos.backend.erp.security.adapter.rest;

import java.time.Instant;
import java.util.UUID;

/**
 * Estado de la sesion verificada (login 200 y bootstrap). {@code bindingId} es publico (no secreto); {@code csrfToken}
 * es el derivado HMAC del secreto (no el secreto) y vive en memoria de la pestana. Sin tokens de acceso ni bearer.
 */
public record SessionStateResponse(
        UUID bindingId,
        Instant expiresAt,
        String csrfToken,
        UserMeResponse user
) {
    @Override
    public String toString() {
        return "SessionStateResponse[redacted]";
    }
}
