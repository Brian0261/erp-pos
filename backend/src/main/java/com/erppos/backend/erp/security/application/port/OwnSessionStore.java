package com.erppos.backend.erp.security.application.port;

import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.Actor;
import java.time.Instant;
import java.util.List;
import java.util.Set;
import java.util.UUID;

public interface OwnSessionStore {
    record Entry(UUID sessionRef, Instant createdAt, Instant lastSeenAt, Instant expiresAt) {}
    record Page(Instant asOf, Entry currentSession, List<Entry> otherSessions, boolean complete,
                boolean hasMore, UUID nextCursor) {}
    Page list(Actor actor, UUID cursor);
    int revoke(Actor actor, Set<UUID> refs, boolean all, Instant now);
}
