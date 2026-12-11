package com.erppos.backend.erp.security.infrastructure.jwt;

import java.time.Instant;
import java.util.UUID;

/** Claims validados de un token de sesion: usuario estable, sesion e instantes (en segundos). */
public record SessionTokenClaims(UUID userId, UUID sessionId, Instant issuedAt, Instant expiresAt) {
}
