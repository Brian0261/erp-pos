-- SEC-SESSION-2. Drain incompatible writers before upgrade. Flyway owns the transaction.
SET LOCAL lock_timeout = '2s';
SET LOCAL statement_timeout = '30s';

-- 1..3 login, 4..6 contextual verification. The existing PK and window index cover both.
ALTER TABLE auth_login_throttle
    DROP CONSTRAINT ck_auth_login_throttle_scope,
    DROP CONSTRAINT ck_auth_login_throttle_bucket,
    ADD CONSTRAINT ck_auth_login_throttle_scope CHECK (scope IN (1,2,3,4,5,6)),
    ADD CONSTRAINT ck_auth_login_throttle_bucket CHECK (
        bucket >= 0 AND bucket < CASE WHEN scope IN (2,5) THEN 262144 ELSE 65536 END
    );

ALTER TABLE company_billing_profile
    ADD COLUMN version BIGINT NOT NULL DEFAULT 0,
    ADD CONSTRAINT ck_company_billing_profile_version CHECK (version >= 0);

-- Historical identities must survive removal of users and products.
CREATE TABLE sensitive_action_events (
    actor_user_id UUID NOT NULL,
    action_id UUID NOT NULL,
    operation VARCHAR(32) NOT NULL,
    occurred_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    result VARCHAR(12) NOT NULL DEFAULT 'APPLIED',
    trace_id UUID NOT NULL,
    target_digest BYTEA NOT NULL,
    affected_count INTEGER NOT NULL,
    profile_id BIGINT,
    billing_environment VARCHAR(20),
    resource_version BIGINT,
    qa_run_id UUID,
    product_id BIGINT,
    PRIMARY KEY (actor_user_id, action_id),
    CONSTRAINT ck_sensitive_action_operation CHECK (operation IN (
        'SESSION_REVOKED','SESSIONS_REVOKED','BILLING_PROFILE_CREATED',
        'BILLING_PROFILE_UPDATED','TEST_DATA_PURGED','PRODUCT_DELETED')),
    CONSTRAINT ck_sensitive_action_result CHECK (result = 'APPLIED'),
    CONSTRAINT ck_sensitive_action_digest CHECK (octet_length(target_digest) = 32),
    CONSTRAINT ck_sensitive_action_count CHECK (affected_count > 0),
    CONSTRAINT ck_sensitive_action_context CHECK (
        (operation IN ('BILLING_PROFILE_CREATED','BILLING_PROFILE_UPDATED')
            AND profile_id IS NOT NULL AND profile_id > 0 AND billing_environment IS NOT NULL
            AND billing_environment IN ('LOCAL','BETA','PROD')
            AND resource_version IS NOT NULL AND resource_version >= 0 AND affected_count = 1
            AND qa_run_id IS NULL AND product_id IS NULL)
        OR (profile_id IS NULL AND billing_environment IS NULL AND resource_version IS NULL AND (
            (operation IN ('SESSION_REVOKED','SESSIONS_REVOKED') AND qa_run_id IS NULL
                AND product_id IS NULL AND affected_count <= 100
                AND (operation <> 'SESSION_REVOKED' OR affected_count = 1))
            OR (operation = 'TEST_DATA_PURGED' AND qa_run_id IS NOT NULL AND product_id IS NULL)
            OR (operation = 'PRODUCT_DELETED' AND product_id IS NOT NULL AND product_id > 0
                AND affected_count = 1 AND qa_run_id IS NULL)
        ))
    )
);
CREATE INDEX idx_sensitive_action_events_occurred ON sensitive_action_events (occurred_at);

-- Serialize cutover with durable preparation. No product FK: the historical identity must
-- also survive a test-only purge. New preparations lock the product before inserting.
LOCK TABLE sale_operations IN SHARE ROW EXCLUSIVE MODE;
CREATE TABLE sale_operation_products (
    actor_user_id UUID NOT NULL,
    operation_id UUID NOT NULL,
    product_id BIGINT NOT NULL CHECK (product_id > 0),
    PRIMARY KEY (actor_user_id, operation_id, product_id),
    FOREIGN KEY (actor_user_id, operation_id) REFERENCES sale_operations(actor_user_id, operation_id)
);
CREATE INDEX ix_sale_operation_products_product ON sale_operation_products(product_id);

-- No row for unauthenticated evidence. A missing set blocks permanent deletion.
INSERT INTO sale_operation_products
SELECT DISTINCT o.actor_user_id, o.operation_id, i.product_id
FROM sale_operations o JOIN sale_items i ON i.sale_id = o.sale_id
WHERE o.state = 'COMPLETED';

-- A partially parseable snapshot must never masquerade as a complete set.
WITH pending AS (
    SELECT actor_user_id, operation_id,
           CASE WHEN jsonb_typeof(command_snapshot->'items') = 'array'
                THEN command_snapshot->'items' ELSE '[]'::jsonb END AS items
    FROM sale_operations
    WHERE protocol_version = 1 AND state = 'PREPARED'
      AND command_snapshot->>'operationId' = operation_id::text
), parsed AS (
    SELECT actor_user_id, operation_id,
           CASE WHEN jsonb_typeof(line->'productId') = 'number'
                 AND line->>'productId' ~ '^[1-9][0-9]{0,18}$'
                THEN (line->>'productId')::numeric END AS pid
    FROM pending CROSS JOIN LATERAL jsonb_array_elements(items) AS line
), complete AS (
    SELECT actor_user_id, operation_id FROM parsed
    GROUP BY actor_user_id, operation_id
    HAVING count(*) BETWEEN 1 AND 200 AND count(*) = count(DISTINCT pid)
       AND max(pid) <= 9223372036854775807
)
INSERT INTO sale_operation_products
SELECT actor_user_id, operation_id, pid::bigint
FROM parsed JOIN complete USING(actor_user_id, operation_id);
