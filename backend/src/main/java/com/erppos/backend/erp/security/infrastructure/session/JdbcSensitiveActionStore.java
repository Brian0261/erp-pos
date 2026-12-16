package com.erppos.backend.erp.security.infrastructure.session;

import java.time.Clock;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.HashSet;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;

import com.erppos.backend.erp.security.application.port.SensitiveActionStore;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.*;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@Component
public class JdbcSensitiveActionStore implements SensitiveActionStore {
    private final JdbcTemplate jdbc;
    private final Clock clock;
    private final SessionMaintenancePolicy maintenance;
    private final SessionSecurityProperties properties;
    private final boolean cleanup;

    public JdbcSensitiveActionStore(JdbcTemplate jdbc, Clock clock,
            SessionMaintenancePolicy maintenance, SessionSecurityProperties properties,
            @Value("${app.security.session.cleanup.enabled:true}") boolean cleanup) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.maintenance = maintenance;
        this.properties = properties;
        this.cleanup = cleanup;
    }

    @Override @Transactional(propagation = Propagation.NEVER)
    public String passwordHash(Actor a) {
        var rows = jdbc.queryForList("select password_hash from users where id=? and active and security_version=?",
                String.class, a.user(), a.version());
        if (rows.size() != 1) throw reject(401, "SESSION_INVALID");
        return rows.get(0);
    }

    @Override @Transactional(propagation = Propagation.MANDATORY)
    public void lock(Actor a, boolean admin, Set<UUID> targets) {
        lockAccount(a, admin);
        lockSessions(a, targets);
    }

    @Override @Transactional(propagation = Propagation.MANDATORY)
    public void lockAccount(Actor a, boolean admin) {
        jdbc.queryForList("select set_config('lock_timeout', ?, true), set_config('statement_timeout', ?, true)",
                properties.getLockTimeout().toMillis() + "ms", properties.getQueryTimeout().toMillis() + "ms");
        if (jdbc.queryForList("select id from users where id=? and active and security_version=? for no key update",
                UUID.class, a.user(), a.version()).isEmpty()) throw reject(401, "SESSION_INVALID");
        if (admin) {
            var roles = jdbc.queryForList("select id from roles where name='ADMIN' for share", Long.class);
            if (roles.size() != 1 || jdbc.queryForList(
                    "select role_id from user_roles where user_id=? and role_id=? for share",
                    Long.class, a.user(), roles.get(0)).isEmpty()) throw reject(403, "ADMIN_REQUIRED");
        }
    }

    @Override @Transactional(propagation = Propagation.MANDATORY)
    public void lockSessions(Actor a, Set<UUID> targets) {
        Set<UUID> refs = new HashSet<>(targets);
        refs.add(a.binding());
        new NamedParameterJdbcTemplate(jdbc).queryForList("""
                select id from auth_sessions where user_id=:owner and binding_id in (:refs)
                order by id for update
                """, Map.of("owner", a.user(), "refs", refs), UUID.class);
    }

    @Override @Transactional(propagation = Propagation.MANDATORY)
    public long replacePassword(Actor a, String hash, UUID trace, java.time.Instant changedAt) {
        Boolean parametersProtected = jdbc.queryForObject("""
                select current_setting('log_parameter_max_length_on_error') = '0'
                   and (current_setting('log_parameter_max_length') = '0'
                     or (current_setting('log_statement') = 'none'
                     and current_setting('log_min_duration_statement') = '-1'
                     and current_setting('log_min_duration_sample') = '-1'
                     and current_setting('log_transaction_sample_rate') = '0'))
                """, Boolean.class);
        if (!Boolean.TRUE.equals(parametersProtected)) throw new IllegalStateException("Credential parameter logging is unsafe");
        jdbc.queryForObject("select set_config('inktoy.audit_actor', ?, true)", String.class, trace.toString());
        var updated = jdbc.queryForList("""
                update users set password_hash=?, updated_at=? where id=? and active and security_version=?
                returning security_version
                """, Long.class, hash, OffsetDateTime.ofInstant(changedAt, ZoneOffset.UTC), a.user(), a.version());
        if (updated.size() != 1 || updated.get(0) != Math.addExact(a.version(), 1)) {
            throw new IllegalStateException("Password security version did not advance exactly once");
        }
        Integer events = jdbc.queryForObject("""
                select count(*) from auth_security_events where user_id=? and event_type='PASSWORD_CHANGED'
                and previous_version=? and new_version=? and actor_ref=?
                """, Integer.class, a.user(), a.version(), updated.get(0), trace.toString());
        if (events == null || events != 1) throw new IllegalStateException("Password change event not recorded");
        return updated.get(0);
    }

    @Override @Transactional(propagation = Propagation.MANDATORY)
    public Optional<Receipt> receipt(UUID user, UUID actionId) {
        return jdbc.query("""
                select operation, target_digest, occurred_at, affected_count, profile_id, resource_version, product_id
                from sensitive_action_events where actor_user_id=? and action_id=?
                """, (rs, i) -> new Receipt(Operation.valueOf(rs.getString(1)), Receipt.hex(rs.getBytes(2)),
                rs.getObject(3, OffsetDateTime.class).toInstant(), rs.getInt(4), rs.getObject(5, Long.class),
                rs.getObject(6, Long.class), rs.getObject(7, Long.class)), user, actionId).stream().findFirst();
    }

    @Override @Transactional(propagation = Propagation.MANDATORY)
    public void record(UUID user, SensitiveAction action, UUID trace, Effect<?> e) {
        int inserted = jdbc.update("""
                insert into sensitive_action_events(actor_user_id,action_id,operation,trace_id,target_digest,
                    affected_count,profile_id,billing_environment,resource_version,qa_run_id,product_id)
                values(?,?,?,?,?,?,?,?,?,?,?) on conflict (actor_user_id,action_id) do nothing
                """, user, action.id(), action.operation().name(), trace, action.digest(), e.count(),
                e.profileId(), e.environment(), e.version(), e.runId(), e.productId());
        if (inserted != 1) throw reject(409, "ACTION_ID_CONFLICT");
    }

    @Scheduled(fixedDelayString = "${app.security.session.cleanup.interval:PT1H}",
               initialDelayString = "${app.security.session.cleanup.interval:PT1H}")
    public void cleanup() {
        if (!cleanup) return;
        var cutoff = OffsetDateTime.ofInstant(clock.instant().minus(maintenance.eventRetention()), ZoneOffset.UTC);
        try {
            for (int i = 0; i < maintenance.maxBatches(); i++) {
                int count = jdbc.update("""
                        delete from sensitive_action_events where (actor_user_id,action_id) in (
                            select actor_user_id,action_id from sensitive_action_events where occurred_at < ?
                            order by occurred_at limit ? for update skip locked)
                        """, cutoff, maintenance.batchSize());
                if (count < maintenance.batchSize()) break;
            }
        } catch (org.springframework.dao.DataAccessException ex) {
            LoggerFactory.getLogger("security.maintenance").warn("Sensitive event cleanup unavailable");
        }
    }
}
