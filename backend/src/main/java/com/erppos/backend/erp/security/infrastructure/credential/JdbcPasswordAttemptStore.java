package com.erppos.backend.erp.security.infrastructure.credential;

import java.time.Clock;
import java.time.Duration;
import java.util.Map;
import java.util.UUID;

import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionException;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;

import com.erppos.backend.erp.security.application.port.AuthSessionStore;
import com.erppos.backend.erp.security.application.port.PasswordAttemptStore;
import com.erppos.backend.erp.security.application.port.SessionStoreUnavailableException;
import com.erppos.backend.erp.security.domain.session.AdmissionDecision;
import com.erppos.backend.erp.security.domain.session.SessionAdmissionPolicy;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;

@Repository
public class JdbcPasswordAttemptStore implements PasswordAttemptStore {
    private final NamedParameterJdbcTemplate jdbc;
    private final TransactionTemplate transactions;
    private final AuthSessionStore sessions;
    private final SessionSecurityPolicy sessionPolicy;
    private final Clock clock;

    public JdbcPasswordAttemptStore(NamedParameterJdbcTemplate jdbc, PlatformTransactionManager manager,
                                    AuthSessionStore sessions, SessionSecurityPolicy sessionPolicy, Clock clock) {
        this.jdbc = jdbc;
        this.transactions = new TransactionTemplate(manager);
        this.transactions.setTimeout(5);
        this.sessions = sessions;
        this.sessionPolicy = sessionPolicy;
        this.clock = clock;
    }

    @Override
    public Admission reserve(Owner owner) {
        UUID id = UUID.randomUUID();
        try {
            return transactions.execute(status -> {
                Admission admission = jdbc.queryForObject("""
                        select state,wait_millis from public.reserve_password_factor(:uid,:version,:session,:id)
                        """, parameters(owner, id), (rs, n) -> {
                    State state = State.valueOf(rs.getString(1));
                    long delay = rs.getLong(2);
                    return new Admission(state, state == State.RESERVED ? new Attempt(owner, id) : null,
                            delay > 0 ? Duration.ofMillis(delay) : null);
                });
                if (owner.session() != null && !sessionAdmitted(owner)) {
                    status.setRollbackOnly();
                    return new Admission(State.STALE, null, null);
                }
                return admission;
            });
        } catch (DataAccessException | TransactionException ex) {
            throw new SessionStoreUnavailableException("Password retry store unavailable", ex);
        }
    }

    @Override
    public boolean finish(Attempt attempt, Outcome outcome) {
        Owner owner = attempt.owner();
        try {
            return Boolean.TRUE.equals(transactions.execute(status -> {
                Boolean settled = jdbc.queryForObject("""
                        select public.finish_password_factor(:uid,:version,:session,:id,:outcome)
                        """, parameters(owner, attempt.id()).addValue("outcome", outcome.name()), Boolean.class);
                if (Boolean.TRUE.equals(settled) && owner.session() != null && !sessionAdmitted(owner)) {
                    status.setRollbackOnly();
                    return false;
                }
                return settled;
            }));
        } catch (DataAccessException | TransactionException ex) {
            throw new SessionStoreUnavailableException("Password retry store unavailable", ex);
        }
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void lockForReplacement(UUID user) {
        jdbc.queryForList("select user_id from auth_password_retry where user_id=:uid for update",
                Map.of("uid", user), UUID.class);
        jdbc.queryForList("select attempt_id from auth_password_attempt where user_id=:uid order by slot for update",
                Map.of("uid", user), UUID.class);
    }

    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public void clear(UUID user) {
        jdbc.update("delete from auth_password_retry where user_id=:uid", Map.of("uid", user));
    }

    private static MapSqlParameterSource parameters(Owner owner, UUID id) {
        return new MapSqlParameterSource("uid", owner.user()).addValue("version", owner.version())
                .addValue("session", owner.session()).addValue("id", id);
    }

    private boolean sessionAdmitted(Owner owner) {
        if (jdbc.queryForList("""
                select id from auth_sessions where id=:id and user_id=:uid and binding_id=:binding for update
                """, Map.of("id", owner.session(), "uid", owner.user(), "binding", owner.binding()), UUID.class).isEmpty()) {
            return false;
        }
        var session = sessions.find(owner.session()).orElse(null);
        return SessionAdmissionPolicy.evaluate(session, clock.instant(), sessionPolicy) == AdmissionDecision.ADMITTED;
    }
}
