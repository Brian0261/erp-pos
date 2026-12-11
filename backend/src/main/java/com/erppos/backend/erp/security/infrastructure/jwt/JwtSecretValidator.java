package com.erppos.backend.erp.security.infrastructure.jwt;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Set;

/**
 * Validacion fail-fast del secreto HMAC. Comprueba presencia, longitud (>= 256 bits) y placeholders conocidos.
 * La longitud NO acredita entropia: el secreto debe generarse con un CSPRNG (>= 32 bytes aleatorios).
 * Nunca incluye el valor del secreto en mensajes ni logs.
 */
public final class JwtSecretValidator {

    public static final int MIN_SECRET_BYTES = 32;

    /** SHA-256 de valores publicados en el repositorio historico (defaults inseguros); no se guardan en claro. */
    private static final Set<String> KNOWN_PLACEHOLDER_SHA256 = Set.of(
            "7bee872c65653ee78f1da33645447f260b6761b5a6634756a593579512c1380b");

    private static final Set<String> PLACEHOLDER_MARKERS = Set.of(
            "changeme", "change-me", "change_me", "replace-me", "replace_me", "placeholder", "your-secret", "dev-only");

    private JwtSecretValidator() {
    }

    public static void validate(String secret) {
        if (secret == null || secret.isBlank()) {
            throw new IllegalStateException(
                    "app.security.jwt.secret (JWT_SECRET) is required: generate at least 32 random bytes with a CSPRNG");
        }
        if (secret.getBytes(StandardCharsets.UTF_8).length < MIN_SECRET_BYTES) {
            throw new IllegalStateException(
                    "app.security.jwt.secret (JWT_SECRET) must be at least 32 bytes (256 bits) generated with a CSPRNG");
        }
        if (KNOWN_PLACEHOLDER_SHA256.contains(sha256(secret))) {
            throw new IllegalStateException("app.security.jwt.secret (JWT_SECRET) is a known placeholder and must be replaced");
        }
        String lower = secret.toLowerCase(Locale.ROOT);
        for (String marker : PLACEHOLDER_MARKERS) {
            if (lower.contains(marker)) {
                throw new IllegalStateException("app.security.jwt.secret (JWT_SECRET) looks like a placeholder and must be replaced");
            }
        }
    }

    static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException ex) {
            throw new IllegalStateException("SHA-256 unavailable", ex);
        }
    }
}
