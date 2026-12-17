-- COMM-RECOVERY-2 (B2): attribution of the cash-session close. Additive and compatible with V1-V33.
--
-- * Existing rows are NOT backfilled: a CLOSED session closed before this migration keeps NULL attribution
--   ("historical, authorship unknown"). Authorship is never inferred from opened_by_user_id.
-- * The whole expression is wrapped in IS TRUE: a CHECK also accepts UNKNOWN, so a NULL in one of the three columns (for example
--   OWNER without closed_by_user_id) would otherwise slip through the owner and administrative branches. Only TRUE is accepted.
-- * closed_by_user_id / close_mode / close_reason are written in the same UPDATE that sets status = 'CLOSED',
--   i.e. inside the commercial close transaction, and can never change afterwards.
ALTER TABLE cash_register_sessions
    ADD COLUMN closed_by_user_id UUID,
    ADD COLUMN close_mode VARCHAR(20),
    ADD COLUMN close_reason VARCHAR(400);

ALTER TABLE cash_register_sessions
    ADD CONSTRAINT fk_cash_register_sessions_closed_by FOREIGN KEY (closed_by_user_id) REFERENCES users (id);

ALTER TABLE cash_register_sessions
    ADD CONSTRAINT chk_cash_register_close_attribution CHECK ((
        -- OPEN and historical CLOSED rows carry no attribution
        (closed_by_user_id IS NULL AND close_mode IS NULL AND close_reason IS NULL)
        -- ordinary close: the owner closes their own session, no reason
        OR (status = 'CLOSED' AND close_mode = 'OWNER' AND closed_by_user_id = opened_by_user_id AND close_reason IS NULL)
        -- administrative close: another nominal user, with a mandatory reason (10..400 chars after trimming)
        OR (status = 'CLOSED' AND close_mode = 'ADMINISTRATIVE' AND closed_by_user_id IS NOT NULL
            AND closed_by_user_id <> opened_by_user_id AND close_reason IS NOT NULL
            AND char_length(btrim(close_reason)) BETWEEN 10 AND 400 AND close_reason = btrim(close_reason))
    ) IS TRUE);

CREATE FUNCTION cash_register_close_attribution_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
    -- Once a session is CLOSED its attribution (or its documented absence for historical rows) is immutable.
    IF OLD.status = 'CLOSED' AND (
           NEW.closed_by_user_id IS DISTINCT FROM OLD.closed_by_user_id
        OR NEW.close_mode IS DISTINCT FROM OLD.close_mode
        OR NEW.close_reason IS DISTINCT FROM OLD.close_reason) THEN
        RAISE EXCEPTION 'cash session close attribution is immutable' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER trg_cash_register_close_attribution_guard
    BEFORE UPDATE ON cash_register_sessions
    FOR EACH ROW EXECUTE FUNCTION cash_register_close_attribution_guard();
