package com.erppos.backend.erp.security.adapter.rest;

import java.time.Instant;
import java.util.UUID;
import java.util.stream.Collectors;

import com.erppos.backend.erp.security.application.AuthResult;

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
    static SessionStateResponse from(AuthResult result) {
        var actor = result.user();
        return new SessionStateResponse(result.bindingId(), result.expiresAt(), result.csrfToken(),
                new UserMeResponse(actor.id(), actor.username(), actor.email(),
                        actor.roles().stream().map(Enum::name).collect(Collectors.toUnmodifiableSet())));
    }

    @Override
    public String toString() {
        return "SessionStateResponse[redacted]";
    }
}
