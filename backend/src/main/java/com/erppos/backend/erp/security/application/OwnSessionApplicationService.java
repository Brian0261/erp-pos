package com.erppos.backend.erp.security.application;

import com.erppos.backend.erp.security.application.port.OwnSessionStore;
import com.erppos.backend.erp.security.application.sensitive.*;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@Service
public class OwnSessionApplicationService {
    private final OwnSessionStore store;
    private final SensitiveActionVerifier verifier;
    public OwnSessionApplicationService(OwnSessionStore store, SensitiveActionVerifier verifier) {
        this.store = store;
        this.verifier = verifier;
    }
    public record Result(String result, int affectedCount) {}
    public OwnSessionStore.Page list(UUID cursor) { return verifier.read(false, a -> store.list(a, cursor)); }

    public SensitiveActionVerifier.FormalResult<Result> revoke(UUID id, List<UUID> requested, boolean all, String password) {
        if (requested == null || requested.isEmpty() || requested.size()>100 || requested.stream().anyMatch(Objects::isNull))
            throw reject(400,"INVALID_SESSION_SET");
        var refs = Set.copyOf(requested);
        if (refs.size()!=requested.size()) throw reject(400,"INVALID_SESSION_SET");
        var op = !all && refs.size()==1 ? Operation.SESSION_REVOKED : Operation.SESSIONS_REVOKED;
        String target = (all ? "others:" : "selected:")
                + refs.stream().map(UUID::toString).sorted().collect(Collectors.joining(","));
        return verifier.revokeAndRotate(new SensitiveAction(id,op,target,refs), password, check -> {
            int count = store.revoke(check.actor(), refs, all, check.beforeWrite());
            return new Effect<>(new Result(count == 0 ? "ALREADY_ENDED" : "APPLIED", count),count);
        });
    }
}
