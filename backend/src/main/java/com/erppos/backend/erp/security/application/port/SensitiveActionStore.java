package com.erppos.backend.erp.security.application.port;

import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;

public interface SensitiveActionStore {
    boolean matches(Actor actor, String password);
    void lock(Actor actor, boolean admin, Set<UUID> targets);
    Optional<Receipt> receipt(UUID userId, UUID actionId);
    void record(UUID userId, SensitiveAction action, UUID traceId, Effect<?> effect);
}
