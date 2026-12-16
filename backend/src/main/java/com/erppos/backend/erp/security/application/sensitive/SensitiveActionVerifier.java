package com.erppos.backend.erp.security.application.sensitive;

import com.erppos.backend.erp.security.application.AuthResult;
import com.erppos.backend.erp.security.application.login.LoginBusyException;
import com.erppos.backend.erp.security.application.login.LoginPermitGate;
import com.erppos.backend.erp.security.application.password.PasswordPolicy;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore.Outcome;
import com.erppos.backend.erp.security.infrastructure.credential.MixedPasswordEncoder;
import com.erppos.backend.erp.security.application.login.LoginThrottleService;
import com.erppos.backend.erp.security.application.port.*;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import com.erppos.backend.erp.security.domain.RoleName;
import com.erppos.backend.erp.security.domain.SecurityUser;
import com.erppos.backend.erp.security.domain.session.*;
import com.erppos.backend.erp.security.infrastructure.credential.SessionCredentialCodec;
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
    private final PasswordAttemptStore attempts;
    private final MixedPasswordEncoder passwords;
    private final PasswordPolicy passwordPolicy;
    private final SessionCredentialCodec credentials;
    private final TransactionTemplate tx;

    public SensitiveActionVerifier(SensitiveRequest request, SensitiveActionStore store, AuthSessionStore sessions,
            SessionSecurityPolicy policy, Clock clock, LoginThrottleService throttle, LoginPermitGate permits,
            PasswordAttemptStore attempts, MixedPasswordEncoder passwords, PasswordPolicy passwordPolicy,
            SessionCredentialCodec credentials,
            PlatformTransactionManager manager) {
        this.request = request;
        this.store = store;
        this.sessions = sessions;
        this.policy = policy;
        this.clock = clock;
        this.throttle = throttle;
        this.permits = permits;
        this.attempts = attempts;
        this.passwords = passwords;
        this.passwordPolicy = passwordPolicy;
        this.credentials = credentials;
        tx = new TransactionTemplate(manager);
        tx.setIsolationLevel(TransactionTemplate.ISOLATION_READ_COMMITTED);
        tx.setTimeout(15);
    }

    public interface Check {
        Actor actor();
        /** Call after the last resource lock, immediately before writing. */
        Instant beforeWrite();
    }

    public record FormalResult<T>(T value, AuthResult successor) {}

    public <T> T execute(SensitiveAction action, String password, Function<Check, Effect<T>> command) {
        return execute(action, password, command, false).value();
    }

    public <T> FormalResult<T> revokeAndRotate(SensitiveAction action, String password, Function<Check, Effect<T>> command) {
        if (action.operation() != Operation.SESSION_REVOKED && action.operation() != Operation.SESSIONS_REVOKED) {
            throw new IllegalArgumentException("Only own-session revocation can use this rotation");
        }
        return execute(action, password, command, true);
    }

    private <T> FormalResult<T> execute(SensitiveAction action, String password, Function<Check, Effect<T>> command,
                                         boolean rotate) {
        Actor actor = request.actor();
        boolean admin = action.operation().admin();
        if (admin && !actor.admin()) throw reject(403, "ADMIN_REQUIRED");
        boolean[] committing = {false};
        try {
            verify(actor, password);
            ProofTime proof = new ProofTime(System.nanoTime(), clock.instant());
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
                        requireFresh(proof, now);
                        return now;
                    }
                };
                check.validate();
                if (rotate) requirePresented(admitted(actor, false).record());
                if (store.receipt(actor.user(), action.id()).isPresent()) throw reject(409, "ACTION_ID_CONFLICT");
                Effect<T> effect = command.apply(check);
                if (!check.used || effect.count() < 0) throw new IllegalStateException("Missing final action check");
                AuthResult successor = null;
                if (effect.count() == 0) {
                    // A no-op must never commit incidental writes either.
                    status.setRollbackOnly();
                } else {
                    store.record(actor.user(), action, trace, effect);
                    check.validate();
                    if (rotate) {
                        successor = rotate(admitted(actor, false).record(), actor.version(), proof);
                    }
                    committing[0] = true;
                }
                return new FormalResult<>(effect.value(), successor);
            });
        } catch (LoginBusyException | DataAccessException | TransactionException | SessionStoreUnavailableException ex) {
            LoggerFactory.getLogger("security.sensitive").warn("Sensitive store unavailable operation={} uncertain={}",
                    action.operation(), committing[0]);
            throw SensitiveFailure.unavailable(committing[0]);
        }
    }

    public AuthResult changePassword(String current, String replacement) {
        Actor actor = request.actor();
        SessionRecord initial = admitted(actor, false).record();
        boolean[] committing = {false};
        try {
            ProofTime proof;
            String hash;
            try (var ignored = permits.acquireSensitive()) {
                verifyWithPermit(actor, current);
                proof = new ProofTime(System.nanoTime(), clock.instant());
                passwordPolicy.requireNew(replacement, initial.username(), initial.email());
                if (current.equals(replacement)) throw reject(422, "PASSWORD_UNCHANGED");
                hash = passwords.encode(replacement);
            }
            return tx.execute(status -> {
                store.lockAccount(actor, false);
                attempts.lockForReplacement(actor.user());
                store.lockSessions(actor, Set.of());
                Live admitted = admitted(actor, false);
                SessionRecord prior = admitted.record();
                requireFresh(proof, admitted.checkedAt());
                requirePresented(prior);
                if (!prior.username().equals(initial.username()) || !prior.email().equals(initial.email())) {
                    throw reject(409, "AUTH_SESSION_MISMATCH");
                }
                long successorVersion = store.replacePassword(actor, hash, request.traceId(), admitted.checkedAt());
                attempts.clear(actor.user());
                AuthResult result = rotate(prior, successorVersion, proof);
                committing[0] = true;
                return result;
            });
        } catch (PasswordPolicy.Rejected ex) {
            throw reject(422, "PASSWORD_POLICY_" + ex.reason().name());
        } catch (LoginBusyException | DataAccessException | TransactionException | SessionStoreUnavailableException | IllegalStateException ex) {
            LoggerFactory.getLogger("security.sensitive").warn("Password change unavailable uncertain={}", committing[0]);
            throw SensitiveFailure.unavailable(committing[0]);
        }
    }

    private AuthResult rotate(SessionRecord prior, long version, ProofTime proof) {
        requireFresh(proof, clock.instant());
        var issued = credentials.issue();
        var result = sessions.rotate(new AuthSessionStore.RotationCommand(prior, version, requirePresented(prior),
                issued.sessionId(), issued.bindingId(), issued.credentialHash()));
        if (result.outcome() == AuthSessionStore.SessionCreation.Outcome.QUOTA_EXCEEDED) {
            throw SensitiveFailure.sessionQuota(result.retryAfter().toSeconds());
        }
        if (result.outcome() != AuthSessionStore.SessionCreation.Outcome.CREATED) throw reject(401, "SESSION_INVALID");

        var retired = sessions.find(prior.sessionId()).orElseThrow();
        var successor = sessions.find(issued.sessionId()).orElseThrow();
        Instant now = clock.instant();
        requireFresh(proof, now);
        if (SessionAdmissionPolicy.evaluate(prior, now, policy) != AdmissionDecision.ADMITTED
                || SessionAdmissionPolicy.evaluate(successor, now, policy) != AdmissionDecision.ADMITTED
                || !issued.sessionId().equals(retired.replacedBy()) || retired.revokedAt() == null
                || !prior.userId().equals(successor.userId()) || !prior.userId().equals(retired.userId())
                || !prior.bindingId().equals(retired.bindingId()) || !issued.bindingId().equals(successor.bindingId())
                || successor.sessionVersion() != version || retired.sessionVersion() != prior.sessionVersion()
                || !java.security.MessageDigest.isEqual(issued.credentialHash(), successor.credentialHash())) {
            throw new IllegalStateException("Formal authentication transition not established");
        }
        return new AuthResult(issued.cookieValue(), issued.bindingId(), issued.csrfToken(), result.expiresAt(),
                new SecurityUser(successor.userId(), successor.username(), successor.email(), true, successor.roles()));
    }

    private AuthSessionStore.PresentedCredential requirePresented(SessionRecord prior) {
        var presented = request.presentedCredential();
        if (presented == null || !prior.sessionId().equals(presented.sessionId()) || prior.credentialHash() == null
                || !java.security.MessageDigest.isEqual(prior.credentialHash(), presented.secretHash())) {
            throw reject(401, "SESSION_INVALID");
        }
        return presented;
    }

    private record ProofTime(long monotonic, Instant instant) {}

    private static void requireFresh(ProofTime proof, Instant now) {
        if (System.nanoTime() - proof.monotonic() >= TimeUnit.SECONDS.toNanos(30)
                || !now.isBefore(proof.instant().plusSeconds(30))) throw reject(409, "VERIFICATION_EXPIRED");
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
            verifyWithPermit(actor, password);
        }
    }

    void verifyWithPermit(Actor actor, String password) {
        var decision = throttle.admitSensitive(actor.user(), request.source());
        if (!decision.allowed()) throw SensitiveFailure.throttled(decision.retryAfter().toSeconds());
        if (!PasswordPolicy.validVerificationInput(password)) throw reject(422, "SENSITIVE_VERIFICATION_FAILED");

        String hash = store.passwordHash(actor);
        if (!passwords.canVerify(password, hash)) throw reject(422, "SENSITIVE_VERIFICATION_FAILED");
        var admitted = attempts.reserve(new PasswordAttemptStore.Owner(
                actor.user(), actor.version(), actor.session(), actor.binding()));
        switch (admitted.state()) {
            case WAIT, BUSY -> throw SensitiveFailure.throttled(Math.max(1, admitted.retryAfter().toSeconds()));
            case SUSPENDED -> throw reject(422, "PASSWORD_FACTOR_SUSPENDED");
            case STALE -> throw reject(401, "SESSION_INVALID");
            case RESERVED -> { }
        }
        boolean correct;
        try {
            correct = passwords.matches(password, hash);
        } catch (RuntimeException ex) {
            attempts.finish(admitted.attempt(), Outcome.NOT_EVALUATED);
            throw new SessionStoreUnavailableException("Password verification unavailable", ex);
        }
        if (!attempts.finish(admitted.attempt(), correct ? Outcome.MATCH : Outcome.WRONG)) {
            live(actor, false);
            throw reject(409, "VERIFICATION_EXPIRED");
        }
        if (!correct) throw reject(422, "SENSITIVE_VERIFICATION_FAILED");
    }

    private Instant live(Actor actor, boolean admin) {
        return admitted(actor, admin).checkedAt();
    }

    private record Live(SessionRecord record, Instant checkedAt) {}

    private Live admitted(Actor actor, boolean admin) {
        var current = sessions.find(actor.session()).orElse(null);
        var now = clock.instant();
        if (SessionAdmissionPolicy.evaluate(current, now, policy) != AdmissionDecision.ADMITTED
                || !actor.user().equals(current.userId()) || !actor.binding().equals(current.bindingId())
                || current.replacedBy() != null || actor.version() != current.userVersion()
                || !actor.equals(request.actor())) throw reject(401, "SESSION_INVALID");
        if (admin && !current.roles().contains(RoleName.ADMIN)) throw reject(403, "ADMIN_REQUIRED");
        return new Live(current, now);
    }
}
