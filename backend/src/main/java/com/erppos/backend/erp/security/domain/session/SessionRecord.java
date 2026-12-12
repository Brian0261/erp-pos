package com.erppos.backend.erp.security.domain.session;

import java.time.Instant;
import java.util.Set;
import java.util.UUID;

import com.erppos.backend.erp.security.domain.RoleName;

/**
 * Representacion coherente (un unico snapshot) de sesion, usuario, version y roles vivos. {@code credentialHash} es el
 * verificador SHA-256 (nunca el secreto); {@code replacedBy} solo registra la sustitucion y no confiere autoridad.
 */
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
        Set<RoleName> roles,
        byte[] credentialHash,
        UUID bindingId,
        UUID replacedBy
) {
}
