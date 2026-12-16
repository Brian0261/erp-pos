package com.erppos.backend.erp.security.application.port;

import java.time.Duration;
import java.util.UUID;

/** Durable retry accounting for the same password factor wherever it is verified. */
public interface PasswordAttemptStore {
    record Owner(UUID user, long version, UUID session, UUID binding) {
        public static Owner login(UUID user, long version) {
            return new Owner(user, version, null, null);
        }
    }

    record Attempt(Owner owner, UUID id) {}

    enum State { RESERVED, WAIT, SUSPENDED, BUSY, STALE }

    record Admission(State state, Attempt attempt, Duration retryAfter) {}

    enum Outcome { MATCH, WRONG, NOT_EVALUATED }

    Admission reserve(Owner owner);

    /** False means the evidence lost authority, even if the supplied password matched. */
    boolean finish(Attempt attempt, Outcome outcome);

    void lockForReplacement(UUID user);

    /** Caller holds the user lock and changes the password factor in the same transaction. */
    void clear(UUID user);
}
