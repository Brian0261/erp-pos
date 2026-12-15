package com.erppos.backend.erp.catalog.infrastructure.persistence;

import com.erppos.backend.erp.catalog.domain.port.ProductDeletionPort;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import static com.erppos.backend.erp.security.application.sensitive.SensitiveFailure.reject;

@Component
@Transactional(propagation = Propagation.MANDATORY)
public class JdbcProductDeletionAdapter implements ProductDeletionPort {
    private final NamedParameterJdbcTemplate jdbc;

    public JdbcProductDeletionAdapter(NamedParameterJdbcTemplate jdbc) { this.jdbc = jdbc; }

    // Every dependency is a blocker, including zero balances and terminal states.
    private static final String REASONS = """
        select 'SALES' where exists (select 1 from sale_items where product_id=:id)
        union all select 'PURCHASES' where exists (select 1 from purchase_order_items where product_id=:id)
        union all select 'RECEIPTS' where exists (select 1 from purchase_receipt_items where product_id=:id)
        union all select 'QUOTES' where exists (select 1 from quote_items where product_id=:id)
        union all select 'STOCK' where exists (select 1 from stock_balances where product_id=:id)
        union all select 'MOVEMENTS' where exists (select 1 from inventory_movements where product_id=:id)
        union all select 'TRANSFERS' where exists (select 1 from stock_transfer_items where product_id=:id)
        union all select 'DOCUMENTS' where exists (select 1 from electronic_document_items where product_id=:id)
        union all select 'ONLINE_PROFILE' where exists (select 1 from ecommerce_product_online_profiles where product_id=:id)
        union all select 'DURABLE_OPERATION' where exists (select 1 from sale_operation_products where product_id=:id)
            or exists (select 1 from sale_operations where command_snapshot @>
                jsonb_build_object('items',jsonb_build_array(jsonb_build_object('productId',cast(:id as bigint)))))
        union all select 'INCOMPLETE_HISTORY' where exists (
            select 1 from sale_operations o where not exists (
                select 1 from sale_operation_products p where p.actor_user_id=o.actor_user_id and p.operation_id=o.operation_id))
        union all select 'INTEGRATION' where exists (
            select 1 from outbox_events where aggregate_type <> 'PRODUCT' or aggregate_id !~ '^[1-9][0-9]*$'
                or aggregate_id=cast(:id as text) or btrim(payload_json) <> '{}')
        union all select 'UNVERIFIED_SCHEMA' where exists (
            select 1 from pg_constraint where confrelid='products'::regclass and contype='f'
                and (confdeltype not in ('a','r') or not convalidated))
        """;

    @Override public Review review(long id, boolean lock) {
        var key = Map.of("id", id);
        var row = jdbc.query("""
                select p.sku,p.name,p.active,
                       encode(digest(to_jsonb(p)::text || ':' || p.xmin::text,'sha256'),'hex') revision
                from products p where p.id=:id
                """ + (lock ? " for update" : ""), key, (rs,i) -> new Review(id,rs.getString(1),
                        rs.getString(2),rs.getBoolean(3),rs.getString(4),List.of()))
                .stream().findFirst().orElseThrow(() -> reject(404,"PRODUCT_NOT_FOUND"));
        // Outbox has no incoming product FK and no standardized payload. Refuse ambiguous history.
        if (lock) jdbc.getJdbcTemplate().execute("lock table outbox_events in share mode nowait");
        var reasons = jdbc.query(REASONS, key, (rs,i) -> Blocker.valueOf(rs.getString(1)));
        return new Review(id,row.sku(),row.name(),row.active(),row.revision(),reasons);
    }

    @Override public void remove(long id) {
        var removed = jdbc.queryForList("delete from products where id=:id returning id", Map.of("id",id),Long.class);
        if (!removed.equals(List.of(id))) throw reject(409,"PRODUCT_CHANGED");
    }
}
