package com.erppos.backend.erp.security.application.sensitive;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.Set;
import java.util.UUID;

import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

/** Immutable intent. Target is a canonical public identity, never a request body. */
public record SensitiveAction(UUID id, Operation operation, String target, Set<UUID> sessionRefs) {
    public enum Operation {
        SESSION_REVOKED, SESSIONS_REVOKED, BILLING_PROFILE_CREATED, BILLING_PROFILE_UPDATED,
        TEST_DATA_PURGED, PRODUCT_DELETED;

        public boolean admin() { return this != SESSION_REVOKED && this != SESSIONS_REVOKED; }
    }

    public SensitiveAction {
        if (id == null || operation == null || target == null || target.isBlank()
                || sessionRefs == null || sessionRefs.size() > 100) throw reject(400, "INVALID_ACTION");
        sessionRefs = Set.copyOf(sessionRefs);
    }

    public SensitiveAction(UUID id, Operation operation, String target) {
        this(id, operation, target, Set.of());
    }

    public byte[] digest() {
        try {
            return MessageDigest.getInstance("SHA-256")
                    .digest((operation.name() + ":" + target).getBytes(StandardCharsets.UTF_8));
        } catch (NoSuchAlgorithmException ex) { throw new IllegalStateException(ex); }
    }

    public record Actor(UUID user, UUID session, UUID binding, long version, boolean admin) {}

    public record Effect<T>(T value, int count, Long profileId, String environment, Long version,
                            UUID runId, Long productId) {
        public Effect(T value, int count) { this(value, count, null, null, null, null, null); }
    }

    public record Receipt(Operation operation, String targetDigest, Instant occurredAt, int affectedCount,
                          Long profileId, Long resourceVersion, Long productId) {
        public boolean matches(Operation expected, String digest) {
            return operation == expected && targetDigest.equals(digest);
        }
        public static String hex(byte[] digest) { return HexFormat.of().formatHex(digest); }
    }
}
