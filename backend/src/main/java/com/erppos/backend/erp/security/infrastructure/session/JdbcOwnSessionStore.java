package com.erppos.backend.erp.security.infrastructure.session;

import com.erppos.backend.erp.security.application.port.OwnSessionStore;
import com.erppos.backend.erp.security.application.sensitive.SensitiveAction.Actor;
import com.erppos.backend.erp.security.domain.session.SessionSecurityPolicy;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;
import org.springframework.jdbc.core.namedparam.*;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.*;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@Component
@Transactional(propagation = Propagation.MANDATORY)
public class JdbcOwnSessionStore implements OwnSessionStore {
    private static final String OWN = " user_id=:uid and binding_id<>:binding ";
    private static final String LIVE = """
             and security_version=:version and revoked_at is null and replaced_by is null
             and expires_at>:now and last_seen_at>:floor
            """;
    private static final String COLUMNS = "binding_id,created_at,last_seen_at,expires_at";
    private final NamedParameterJdbcTemplate jdbc;
    private final SessionSecurityPolicy policy;
    private final Clock clock;

    public JdbcOwnSessionStore(NamedParameterJdbcTemplate jdbc, SessionSecurityPolicy policy, Clock clock) {
        this.jdbc = jdbc;
        this.policy = policy;
        this.clock = clock;
    }

    private MapSqlParameterSource params(Actor a, Instant now) {
        return new MapSqlParameterSource("uid", a.user()).addValue("binding", a.binding())
                .addValue("version", a.version()).addValue("now", now.atOffset(ZoneOffset.UTC))
                .addValue("floor", now.minus(policy.idleTimeout()).atOffset(ZoneOffset.UTC));
    }

    public Page list(Actor a, UUID cursor) {
        Instant now = clock.instant();
        var params = params(a, now);
        String seek = "";
        if (cursor != null) {
            params.addValue("cursor", cursor);
            var rows = jdbc.queryForList("select created_at from auth_sessions where " + OWN +
                    " and binding_id=:cursor", params, OffsetDateTime.class);
            if (rows.size() != 1) throw reject(409,"SESSION_SET_CHANGED");
            params.addValue("created", rows.get(0));
            seek = " and (created_at,binding_id)<(:created,:cursor)";
        }
        String sql = "select " + COLUMNS + " from auth_sessions where user_id=:uid and binding_id=:binding" + LIVE
                + " union all (select " + COLUMNS + " from auth_sessions where " + OWN + LIVE + seek
                + " order by created_at desc, binding_id desc limit 101)";
        var rows = jdbc.query(sql, params, (rs,n) -> new Entry(rs.getObject(1,UUID.class),
                rs.getObject(2,OffsetDateTime.class).toInstant(),rs.getObject(3,OffsetDateTime.class).toInstant(),
                rs.getObject(4,OffsetDateTime.class).toInstant()));
        Entry current = rows.stream().filter(r -> r.sessionRef().equals(a.binding())).findFirst()
                .orElseThrow(() -> reject(401,"SESSION_INVALID"));
        rows.remove(current);
        rows.sort(Comparator.comparing(Entry::createdAt).thenComparing(e -> e.sessionRef().toString()).reversed());
        boolean more = rows.size() > 100;
        var page = rows.stream().limit(100).toList();
        return new Page(now, current, page, cursor == null && !more, more, more ? page.get(99).sessionRef() : null);
    }

    public int revoke(Actor a, Set<UUID> refs, boolean all, Instant now) {
        if (refs.contains(a.binding())) throw reject(409,"CURRENT_SESSION_EXCLUDED");
        var p = params(a,now).addValue("refs",refs);
        String selected = OWN + " and binding_id in (:refs)";
        // Only the submitted rows were locked. The user's lock fences new issuances.
        var actual = jdbc.queryForList("select binding_id from auth_sessions where " + (all ? OWN : selected)
                + LIVE + " limit 101",p,UUID.class);
        if (actual.size() != refs.size() || !refs.equals(Set.copyOf(actual))) {
            if (!all && refs.size() == 1) {
                if (jdbc.queryForList("select binding_id from auth_sessions where "+selected,p,UUID.class).isEmpty())
                    throw reject(404,"SESSION_NOT_FOUND");
                return 0;
            }
            throw reject(409,"SESSION_SET_CHANGED");
        }
        var changed = jdbc.queryForList("update auth_sessions set revoked_at=:now where " + selected + LIVE
                + " returning binding_id",p,UUID.class);
        if (changed.size()!=refs.size() || !refs.equals(Set.copyOf(changed))) throw reject(409,"SESSION_SET_CHANGED");
        return changed.size();
    }
}
