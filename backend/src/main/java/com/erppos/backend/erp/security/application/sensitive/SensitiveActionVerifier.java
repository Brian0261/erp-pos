package com.erppos.backend.erp.security.application.sensitive;

import com.erppos.backend.erp.security.application.login.LoginBusyException;
import com.erppos.backend.erp.security.application.login.LoginPermitGate;
import com.erppos.backend.erp.security.application.login.LoginThrottleService;
import com.erppos.backend.erp.security.application.port.*;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.session.*;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Instant;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.Function;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

/** The callback closes over one immutable command. No verification handle escapes this call. */
@Service
@Transactional(propagation = Propagation.NEVER)
public class SensitiveActionVerifier {
    private final SensitiveRequest request;
    private final SensitiveActionStore store;
    private final AuthSessionStore sessions;
    private final SessionSecurityPolicy policy;
    private final Clock clock;
    private final LoginThrottleService throttle;
    private final LoginPermitGate permits;
    private final TransactionTemplate tx;

    public SensitiveActionVerifier(SensitiveRequest request, SensitiveActionStore store, AuthSessionStore sessions,
            SessionSecurityPolicy policy, Clock clock, LoginThrottleService throttle, LoginPermitGate permits,
            PlatformTransactionManager manager) {
        this.request = request;
        this.store = store;
        this.sessions = sessions;
        this.policy = policy;
        this.clock = clock;
        this.throttle = throttle;
        this.permits = permits;
        tx = new TransactionTemplate(manager);
        tx.setIsolationLevel(TransactionTemplate.ISOLATION_READ_COMMITTED);
        tx.setTimeout(15);
    }

    public interface Check {
        Actor actor();
        /** Call after the last resource lock, immediately before writing. */
        Instant beforeWrite();
    }

    public <T> T execute(SensitiveAction action, String password, Function<Check, Effect<T>> command) {
        Actor actor = request.actor();
        boolean admin = action.operation().admin();
        if (admin && !actor.admin()) throw reject(403, "ADMIN_REQUIRED");
        boolean[] committing = {false};
        try {
            verify(actor, password);
            long verified = System.nanoTime();
            Instant checkedAt = clock.instant();
            UUID trace = request.traceId();
            return tx.execute(status -> {
                store.lock(actor, admin, action.sessionRefs());
                var check = new Check() {
                    private boolean used;
                    public Actor actor() { return actor; }
                    public Instant beforeWrite() {
                        if (used) throw reject(409, "VERIFICATION_CONSUMED");
                        used = true;
                        return validate();
                    }
                    private Instant validate() {
                        Instant now = live(actor, admin);
                        if (System.nanoTime() - verified >= TimeUnit.SECONDS.toNanos(30)
                                || !now.isBefore(checkedAt.plusSeconds(30))) throw reject(409, "VERIFICATION_EXPIRED");
                        return now;
                    }
                };
                check.validate();
                if (store.receipt(actor.user(), action.id()).isPresent()) throw reject(409, "ACTION_ID_CONFLICT");
                Effect<T> effect = command.apply(check);
                if (!check.used || effect.count() < 0) throw new IllegalStateException("Missing final action check");
                if (effect.count() == 0) {
                    // A no-op must never commit incidental writes either.
                    status.setRollbackOnly();
                } else {
                    store.record(actor.user(), action, trace, effect);
                    check.validate();
                    committing[0] = true;
                }
                return effect.value();
            });
        } catch (LoginBusyException | DataAccessException | TransactionException | SessionStoreUnavailableException ex) {
            LoggerFactory.getLogger("security.sensitive").warn("Sensitive store unavailable operation={} uncertain={}",
                    action.operation(), committing[0]);
            throw SensitiveFailure.unavailable(committing[0]);
        }
    }

    public <T> T read(boolean admin, Function<Actor,T> query) {
        Actor actor = request.actor();
        if (admin && !actor.admin()) throw reject(403, "ADMIN_REQUIRED");
        try {
            return tx.execute(status -> {
                store.lock(actor, admin, Set.of());
                live(actor, admin);
                return query.apply(actor);
            });
        } catch (DataAccessException | TransactionException | SessionStoreUnavailableException ex) {
            throw SensitiveFailure.unavailable(false);
        }
    }

    public Receipt receipt(UUID id, Operation operation, String digest) {
        if (operation == Operation.TEST_DATA_PURGED) throw reject(404, "RECEIPT_NOT_FOUND");
        return read(operation.admin(), actor -> {
            var receipt = store.receipt(actor.user(), id).orElseThrow(() -> reject(404, "RECEIPT_NOT_FOUND"));
            if (!receipt.matches(operation, digest)) throw reject(409, "ACTION_ID_CONFLICT");
            return receipt;
        });
    }

    private void verify(Actor actor, String password) {
        try (var ignored = permits.acquireSensitive()) {
            var decision = throttle.admitSensitive(actor.user(), request.source());
            if (!decision.allowed()) throw SensitiveFailure.throttled(decision.retryAfter().toSeconds());
            if (password == null || password.isEmpty() || password.length() > 72
                    || password.getBytes(StandardCharsets.UTF_8).length > 72 || !store.matches(actor, password))
                throw reject(422, "SENSITIVE_VERIFICATION_FAILED");
        }
    }

    private Instant live(Actor actor, boolean admin) {
        var current = sessions.find(actor.session()).orElse(null);
        var now = clock.instant();
        if (SessionAdmissionPolicy.evaluate(current, now, policy) != AdmissionDecision.ADMITTED
                || !actor.user().equals(current.userId()) || !actor.binding().equals(current.bindingId())
                || current.replacedBy() != null || actor.version() != current.userVersion()
                || !actor.equals(request.actor())) throw reject(401, "SESSION_INVALID");
        if (admin && !current.roles().contains(RoleName.ADMIN)) throw reject(403, "ADMIN_REQUIRED");
        return now;
    }
}
