-- SEC-SESSION-1C: sesiones revocables en servidor.
-- Aditiva: no modifica migraciones previas ni contratos comerciales.
-- Autoridad de invalidacion global = users.security_version (variante B): ningun UPDATE masivo de sesiones.

ALTER TABLE users
    ADD COLUMN security_version BIGINT NOT NULL DEFAULT 0;

ALTER TABLE users
    ADD CONSTRAINT ck_users_security_version CHECK (security_version >= 0);

CREATE TABLE auth_sessions (
    id               UUID        PRIMARY KEY,
    user_id          UUID        NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    security_version BIGINT      NOT NULL,
    created_at       TIMESTAMPTZ NOT NULL,
    last_seen_at     TIMESTAMPTZ NOT NULL,
    expires_at       TIMESTAMPTZ NOT NULL,
    revoked_at       TIMESTAMPTZ NULL,
    CONSTRAINT ck_auth_sessions_version CHECK (security_version >= 0),
    CONSTRAINT ck_auth_sessions_window CHECK (
        expires_at > created_at
        AND last_seen_at >= created_at
        AND last_seen_at <= expires_at
    )
);

-- Cuota de creacion (user_id, created_at) y soporte de la FK.
CREATE INDEX idx_auth_sessions_user_created ON auth_sessions (user_id, created_at);
-- Limpieza acotada por expiracion absoluta.
CREATE INDEX idx_auth_sessions_expires ON auth_sessions (expires_at);

-- Eventos de seguridad de cuenta. Sin FK a users: sobreviven a la eliminacion de la cuenta.
CREATE TABLE auth_security_events (
    id               BIGSERIAL    PRIMARY KEY,
    user_id          UUID         NOT NULL,
    event_type       VARCHAR(24)  NOT NULL,
    previous_version BIGINT       NULL,
    new_version      BIGINT       NULL,
    occurred_at      TIMESTAMPTZ  NOT NULL DEFAULT now(),
    db_role          TEXT         NOT NULL DEFAULT current_user,
    actor_ref        VARCHAR(64)  NULL,
    CONSTRAINT ck_auth_security_events_type CHECK (event_type IN (
        'PASSWORD_CHANGED', 'ACCOUNT_DISABLED', 'ACCOUNT_REACTIVATED', 'ADMIN_REVOCATION', 'ACCOUNT_DELETED'))
);

CREATE INDEX idx_auth_security_events_occurred ON auth_security_events (occurred_at);
CREATE INDEX idx_auth_security_events_user ON auth_security_events (user_id, occurred_at);

-- Referencia declarada (ticket/runbook), validada; NO identifica a una persona autenticada.
-- Uso previsto: SET LOCAL inktoy.audit_actor = 'TICKET-123';
CREATE FUNCTION auth_security_actor_ref() RETURNS VARCHAR(64)
LANGUAGE plpgsql STABLE AS $$
DECLARE
    v_actor TEXT := NULLIF(current_setting('inktoy.audit_actor', true), '');
BEGIN
    IF v_actor IS NOT NULL AND v_actor ~ '^[A-Za-z0-9._:@-]{1,64}$' THEN
        RETURN v_actor;
    END IF;
    RETURN NULL;
END;
$$;

-- Invalidacion global atomica con el cambio de cuenta (misma transaccion; rollback conjunto).
CREATE FUNCTION users_security_version_guard() RETURNS TRIGGER
LANGUAGE plpgsql AS $$
DECLARE
    v_changed BOOLEAN := FALSE;
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id, 'ACCOUNT_DELETED', OLD.security_version, NULL, current_user, auth_security_actor_ref());
        RETURN OLD;
    END IF;

    IF NEW.security_version IS NULL THEN
        RAISE EXCEPTION 'users.security_version cannot be null' USING ERRCODE = '23502';
    END IF;
    IF NEW.security_version < OLD.security_version THEN
        RAISE EXCEPTION 'users.security_version cannot decrease' USING ERRCODE = '23514';
    END IF;

    IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
        v_changed := TRUE;
        NEW.security_version := GREATEST(NEW.security_version, OLD.security_version + 1);
        INSERT INTO auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id, 'PASSWORD_CHANGED', OLD.security_version, NEW.security_version, current_user, auth_security_actor_ref());
    END IF;

    IF NEW.active IS DISTINCT FROM OLD.active THEN
        v_changed := TRUE;
        NEW.security_version := GREATEST(NEW.security_version, OLD.security_version + 1);
        INSERT INTO auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id,
                CASE WHEN NEW.active THEN 'ACCOUNT_REACTIVATED' ELSE 'ACCOUNT_DISABLED' END,
                OLD.security_version, NEW.security_version, current_user, auth_security_actor_ref());
    END IF;

    IF NOT v_changed AND NEW.security_version > OLD.security_version THEN
        INSERT INTO auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id, 'ADMIN_REVOCATION', OLD.security_version, NEW.security_version, current_user, auth_security_actor_ref());
    END IF;

    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_users_security_version_update
    BEFORE UPDATE ON users
    FOR EACH ROW
    EXECUTE FUNCTION users_security_version_guard();

CREATE TRIGGER trg_users_security_version_delete
    BEFORE DELETE ON users
    FOR EACH ROW
    EXECUTE FUNCTION users_security_version_guard();
