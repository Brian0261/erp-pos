package com.erppos.backend.erp.security.application.port;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;

public interface SensitiveActionStore {
    String passwordHash(Actor actor);
    void lockAccount(Actor actor, boolean admin);
    void lockSessions(Actor actor, Set<UUID> targets);
    void lock(Actor actor, boolean admin, Set<UUID> targets);
    long replacePassword(Actor actor, String hash, UUID trace, java.time.Instant changedAt);
    Optional<Receipt> receipt(UUID userId, UUID actionId);
    void record(UUID userId, SensitiveAction action, UUID traceId, Effect<?> effect);
}
