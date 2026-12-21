package com.erppos.backend.integration;

import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.flywaydb.core.api.FlywayException;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.Timeout;
import org.testcontainers.containers.PostgreSQLContainer;
import com.erppos.backend.testcontainers.TestImages;

import static org.junit.jupiter.api.Assertions.*;

class SensitiveActionMigrationIntegrationTest {
    @Test @Timeout(150)
    void preservesHistoryAndRollsBackOnContentionAndLateFailure() throws Exception {
        try (var pg = new PostgreSQLContainer<>(TestImages.POSTGRES)) {
            pg.start();
            var config = Flyway.configure().dataSource(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword())
                    .placeholders(Map.of("harden_default_seed_users","false","harden_default_seed_users_include_admin","false"));
            config.target("31").load().migrate();
            try (var c = DriverManager.getConnection(pg.getJdbcUrl(), pg.getUsername(), pg.getPassword());
                 var s = c.createStatement()) {
                s.execute("insert into auth_login_throttle values(2,262143,now(),7)");
                s.execute("insert into company_billing_profile(ruc,legal_name,fiscal_address,environment,created_by,updated_by,active)"
                        + " values('10000000000','Synthetic','Test','BETA','qa','qa',false)");
                s.execute("insert into sale_operations(actor_user_id,operation_id,request_hash) select id,gen_random_uuid(),repeat('a',64) from users limit 1");
                // V31, a terminal sale, a complete POS snapshot, a mixed invalid array and a lost snapshot.
                s.execute("""
                    insert into cash_register_sessions(opened_by_user_id,opened_at,opening_amount,status)
                    select id,now(),0,'OPEN' from users limit 1
                    """);
                s.execute("""
                    insert into sale_operations(actor_user_id,operation_id,request_hash,protocol_version,origin,state,
                         command_snapshot,receipt_intent,intent_hash,original_cash_session_id)
                    select opened_by_user_id,k,repeat('a',64),1,'POS',state,
                        case when items is not null then jsonb_build_object('operationId',k,'items',items::jsonb) end,
                        '{}',repeat('b',64),id from cash_register_sessions cross join (values
                          (gen_random_uuid(),'PREPARED','[{"productId":21},{"productId":22}]'),
                          (gen_random_uuid(),'PREPARED','[{"productId":31},{"productId":null}]'),
                          (gen_random_uuid(),'CANCELLED',null)) as t(k,state,items)
                    """);
                s.execute("""
                    insert into products(sku,name,category_id,unit_id,sale_price,active)
                    values('QA-V31','QA',(select min(id) from categories),(select min(id) from units),1,true)
                    """);
                s.execute("""
                    insert into sales(cash_register_session_id,warehouse_id,sale_number,status,subtotal_amount,
                          discount_amount,total_amount,paid_amount,change_amount,sold_at,created_by)
                    select id,(select min(id) from warehouses),'QA-V31','COMPLETED',1,0,1,1,0,now(),'qa'
                    from cash_register_sessions limit 1
                    """);
                s.execute("""
                    insert into sale_items(sale_id,product_id,quantity,unit_price,discount_amount,line_total)
                    select s.id,p.id,1,1,0,1 from sales s,products p where s.sale_number='QA-V31' and p.sku='QA-V31'
                    """);
                s.execute("""
                    insert into sale_operations(actor_user_id,operation_id,request_hash,sale_id)
                    select c.opened_by_user_id,gen_random_uuid(),repeat('a',64),s.id from sales s
                    join cash_register_sessions c on c.id=s.cash_register_session_id where sale_number='QA-V31'
                    """);
                var next = config.target("32").load();
                c.setAutoCommit(false);
                s.execute("lock table company_billing_profile in access share mode");
                assertThrows(FlywayException.class, next::migrate);
                c.rollback();
                c.setAutoCommit(true);
                s.execute("create table sale_operation_products(dummy int)");
                assertThrows(FlywayException.class, next::migrate);
                assertThrows(SQLException.class, () -> s.execute("insert into auth_login_throttle values(4,0,now(),1)"));
                assertThrows(SQLException.class, () -> s.execute("select version from company_billing_profile"));
                assertThrows(SQLException.class, () -> s.execute("select * from sensitive_action_events"));
                s.execute("drop table sale_operation_products");
                assertEquals(1,next.migrate().migrationsExecuted);
                next.validate();
                try (var rs = s.executeQuery("select version, attempts from company_billing_profile cross join auth_login_throttle where legal_name='Synthetic'")) {
                    assertTrue(rs.next());
                    assertEquals(0,rs.getLong(1));
                    assertEquals(7,rs.getInt(2));
                }
                try (var rs = s.executeQuery("""
                        select count(*),count(*) filter(where o.state='PREPARED' and p.product_id in (21,22)),
                               count(*) filter(where o.state='COMPLETED' and p.product_id=(select id from products where sku='QA-V31'))
                        from sale_operation_products p join sale_operations o using(actor_user_id,operation_id)
                        """)) {
                    assertTrue(rs.next());
                    assertEquals(3,rs.getInt(1));
                    assertEquals(2,rs.getInt(2));
                    assertEquals(1,rs.getInt(3));
                }
                s.execute("insert into auth_login_throttle values(4,65535,now(),1),(5,262143,now(),1),(6,65535,now(),1)");
                for (String tuple : new String[]{"4,65536","5,262144","6,-1","7,1"})
                    assertThrows(SQLException.class, () -> s.execute("insert into auth_login_throttle values("+tuple+",now(),1)"));
            }
        }
    }
}
