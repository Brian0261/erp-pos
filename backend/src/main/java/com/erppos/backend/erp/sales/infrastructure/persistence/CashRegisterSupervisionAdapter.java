package com.erppos.backend.erp.sales.infrastructure.persistence;

import com.erppos.backend.erp.sales.domain.model.CashCloseMode;
import com.erppos.backend.erp.sales.domain.model.CashRegisterStatus;
import com.erppos.backend.erp.sales.domain.port.CashRegisterSupervisionReadPort;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Parameterized JDBC reads with a stable order. Authorization is decided by the application service, never here. */
@Component
@Transactional(readOnly = true)
public class CashRegisterSupervisionAdapter implements CashRegisterSupervisionReadPort {
    private final JdbcTemplate jdbc;

    public CashRegisterSupervisionAdapter(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    private static final String SESSION_SELECT = """
            select c.id, c.opened_by_user_id, ou.username as opened_by_username, c.opened_at, c.closed_at, c.opening_amount,
                   c.counted_amount, c.expected_cash_amount, c.difference_amount, c.status, c.close_mode, c.closed_by_user_id,
                   cu.username as closed_by_username,
                   (select count(*) from sale_operations p
                     where p.actor_user_id = c.opened_by_user_id and p.state = 'PREPARED' and p.original_cash_session_id = c.id) as prepared_operations,
                   -- Informative only; mirrors the close calculation (cash received - change of COMPLETED sales). Never authoritative.
                   case when c.status = 'OPEN' then c.opening_amount
                        + coalesce((select sum(sp.amount) from sale_payments sp join sales s on s.id = sp.sale_id
                                     where s.cash_register_session_id = c.id and sp.payment_method = 'CASH' and s.status = 'COMPLETED'), 0)
                        - coalesce((select sum(s.change_amount) from sales s where s.cash_register_session_id = c.id and s.status = 'COMPLETED'), 0)
                   end as expected_cash_estimate
            from cash_register_sessions c
            join users ou on ou.id = c.opened_by_user_id
            left join users cu on cu.id = c.closed_by_user_id
            """;

    private static final RowMapper<Session> SESSION = (rs, n) -> new Session(
            rs.getLong("id"), rs.getObject("opened_by_user_id", UUID.class), rs.getString("opened_by_username"),
            rs.getTimestamp("opened_at").toInstant(), rs.getTimestamp("closed_at") == null ? null : rs.getTimestamp("closed_at").toInstant(),
            rs.getBigDecimal("opening_amount"), rs.getBigDecimal("counted_amount"), rs.getBigDecimal("expected_cash_amount"),
            rs.getBigDecimal("difference_amount"), CashRegisterStatus.valueOf(rs.getString("status")),
            rs.getString("close_mode") == null ? null : CashCloseMode.valueOf(rs.getString("close_mode")),
            rs.getObject("closed_by_user_id", UUID.class), rs.getString("closed_by_username"), rs.getLong("prepared_operations"),
            rs.getBigDecimal("expected_cash_estimate"));

    @Override
    public Page<Session> listSessions(CashRegisterStatus status, int page, int size) {
        List<Object> args = new ArrayList<>();
        String where = "";
        if (status != null) {
            where = " where c.status = ?";
            args.add(status.name());
        }
        long total = jdbc.queryForObject("select count(*) from cash_register_sessions c" + where, Long.class, args.toArray());
        args.add(size);
        args.add((long) page * size);
        List<Session> items = jdbc.query(SESSION_SELECT + where + " order by c.opened_at desc, c.id desc limit ? offset ?", SESSION, args.toArray());
        return Page.of(items, page, size, total);
    }

    // Operations of the session owner whose protocol-1 identity was captured against this session, plus legacy
    // completed operations whose sale belongs to it. A legacy operation without a stored sale (a purged tombstone)
    // carries no cash reference and therefore cannot be attributed: callers must not present the result as exhaustive
    // for legacy history.
    private static final String OPERATION_FROM = """
            from cash_register_sessions c
            join sale_operations o on o.actor_user_id = c.opened_by_user_id
            left join sales s on s.id = o.sale_id
            left join electronic_documents d on d.id = o.document_id
            where c.id = ? and (o.original_cash_session_id = c.id or s.cash_register_session_id = c.id)
            """;

    private static final RowMapper<Operation> OPERATION = (rs, n) -> new Operation(
            rs.getObject("operation_id", UUID.class), rs.getInt("protocol_version"), rs.getString("origin"), rs.getString("state"),
            rs.getObject("sale_id", Long.class), rs.getString("sale_number"), rs.getObject("quote_id", Long.class),
            rs.getString("receipt_type"), rs.getString("document_status"), rs.getBigDecimal("prepared_total"),
            rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("updated_at").toInstant());

    @Override
    public Page<Operation> listOperations(Long cashRegisterSessionId, String state, int page, int size) {
        List<Object> args = new ArrayList<>();
        args.add(cashRegisterSessionId);
        String filter = "";
        if (state != null) {
            filter = " and o.state = ?";
            args.add(state);
        }
        long total = jdbc.queryForObject("select count(*) " + OPERATION_FROM + filter, Long.class, args.toArray());
        args.add(size);
        args.add((long) page * size);
        List<Operation> items = jdbc.query("""
                select o.operation_id, o.protocol_version, o.origin, o.state, o.sale_id, s.sale_number, o.quote_id,
                       o.receipt_intent->>'receiptType' as receipt_type, d.status as document_status,
                       case when o.state = 'PREPARED' then (o.command_snapshot->>'confirmedTotal')::numeric end as prepared_total,
                       o.created_at, o.updated_at
                """ + OPERATION_FROM + filter + " order by o.created_at desc, o.operation_id limit ? offset ?", OPERATION, args.toArray());
        return Page.of(items, page, size, total);
    }

    @Override
    public boolean exists(Long cashRegisterSessionId) {
        return Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from cash_register_sessions where id = ?)", Boolean.class, cashRegisterSessionId));
    }
}
