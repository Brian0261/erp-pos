package com.erppos.backend.erp.security.domain.session;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

import com.erppos.backend.erp.security.domain.RoleName;

/** Representacion coherente (un unico snapshot) de sesion, usuario, version y roles vivos. */
public record SessionRecord(
        UUID sessionId,
        UUID userId,
        long sessionVersion,
        Instant createdAt,
        Instant lastSeenAt,
        Instant expiresAt,
        Instant revokedAt,
        String username,
        String email,
        boolean active,
        long userVersion,
        Set<RoleName> roles
) {
}
