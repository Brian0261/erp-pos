-- Credential accounting is independent of the fixed windows introduced in V31.
CREATE TABLE public.auth_password_retry (
    user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
    failures smallint NOT NULL DEFAULT 0 CHECK (failures BETWEEN 0 AND 100),
    wait_until timestamptz,
    suspended_at timestamptz,
    CHECK ((failures = 100) = (suspended_at IS NOT NULL)),
    CHECK (failures >= 5 OR wait_until IS NULL),
    CHECK (suspended_at IS NULL OR wait_until IS NULL)
);

CREATE TABLE public.auth_password_attempt (
    user_id uuid NOT NULL REFERENCES public.auth_password_retry(user_id) ON DELETE CASCADE,
    slot smallint NOT NULL CHECK (slot BETWEEN 1 AND 8),
    attempt_id uuid NOT NULL UNIQUE,
    security_version bigint NOT NULL CHECK (security_version >= 0),
    actor_session_id uuid,
    reserved_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK (expires_at > reserved_at),
    PRIMARY KEY (user_id, slot)
);

-- Invoker rights only. Locks and writes for each admission are kept in one database round trip.
CREATE FUNCTION public.count_password_factor_failures(p_user uuid, p_failures integer, p_at timestamptz)
RETURNS void LANGUAGE sql SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $failures$
    UPDATE public.auth_password_retry
       SET failures = least(100, failures + p_failures),
           suspended_at = CASE WHEN failures + p_failures >= 100 THEN p_at END,
           wait_until = CASE
               WHEN failures + p_failures >= 100 THEN NULL
               WHEN failures + p_failures >= 50 THEN p_at + interval '15 minutes'
               WHEN failures + p_failures >= 20 THEN p_at + interval '5 minutes'
               WHEN failures + p_failures >= 10 THEN p_at + interval '2 minutes'
               WHEN failures + p_failures >= 5 THEN p_at + interval '30 seconds'
           END
     WHERE user_id = p_user
$failures$;

CREATE FUNCTION public.reserve_password_factor(p_user uuid, p_version bigint, p_session uuid, p_id uuid)
RETURNS TABLE(state text, wait_millis bigint)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp SET lock_timeout = '2s'
AS $reserve$
DECLARE
    locked_retry public.auth_password_retry%ROWTYPE;
    checked_at timestamptz;
    abandoned integer;
    open_slots integer;
    free_slot smallint;
BEGIN
    PERFORM 1 FROM public.users WHERE id = p_user AND active AND security_version = p_version FOR NO KEY UPDATE;
    IF NOT FOUND THEN RETURN QUERY SELECT 'STALE'::text, 0::bigint; RETURN; END IF;
    INSERT INTO public.auth_password_retry(user_id) VALUES (p_user) ON CONFLICT DO NOTHING;
    SELECT * INTO STRICT locked_retry FROM public.auth_password_retry WHERE user_id = p_user FOR UPDATE;
    PERFORM 1 FROM public.auth_password_attempt WHERE user_id = p_user ORDER BY slot FOR UPDATE;
    checked_at := clock_timestamp();
    DELETE FROM public.auth_password_attempt WHERE user_id = p_user AND security_version <> p_version;
    DELETE FROM public.auth_password_attempt WHERE user_id = p_user AND expires_at <= checked_at;
    GET DIAGNOSTICS abandoned = ROW_COUNT;
    IF abandoned > 0 THEN
        PERFORM public.count_password_factor_failures(p_user, abandoned, checked_at);
        SELECT * INTO STRICT locked_retry FROM public.auth_password_retry WHERE user_id = p_user;
    END IF;
    IF locked_retry.suspended_at IS NOT NULL THEN RETURN QUERY SELECT 'SUSPENDED'::text, 0::bigint; RETURN; END IF;
    IF locked_retry.wait_until > checked_at THEN
        RETURN QUERY SELECT 'WAIT'::text, ceil(extract(epoch FROM locked_retry.wait_until - checked_at) * 1000)::bigint;
        RETURN;
    END IF;
    SELECT count(*) INTO open_slots FROM public.auth_password_attempt WHERE user_id = p_user;
    IF open_slots >= 8 OR locked_retry.failures + open_slots >= 100 THEN
        RETURN QUERY SELECT 'BUSY'::text, 1000::bigint; RETURN;
    END IF;
    SELECT n INTO STRICT free_slot FROM generate_series(1, 8) n
        WHERE NOT EXISTS (SELECT 1 FROM public.auth_password_attempt a WHERE a.user_id = p_user AND a.slot = n)
        ORDER BY n LIMIT 1;
    INSERT INTO public.auth_password_attempt(user_id,slot,attempt_id,security_version,actor_session_id,reserved_at,expires_at)
        VALUES (p_user,free_slot,p_id,p_version,p_session,checked_at,checked_at + interval '10 seconds');
    RETURN QUERY SELECT 'RESERVED'::text, 0::bigint;
END
$reserve$;

CREATE FUNCTION public.finish_password_factor(p_user uuid, p_version bigint, p_session uuid, p_id uuid, p_outcome text)
RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = pg_catalog, pg_temp SET lock_timeout = '2s'
AS $finish$
DECLARE
    reserved public.auth_password_attempt%ROWTYPE;
    checked_at timestamptz;
BEGIN
    IF p_outcome IS NULL OR p_outcome NOT IN ('MATCH', 'WRONG', 'NOT_EVALUATED') THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Unknown password attempt result';
    END IF;
    PERFORM 1 FROM public.users WHERE id = p_user AND active AND security_version = p_version FOR NO KEY UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    PERFORM 1 FROM public.auth_password_retry WHERE user_id = p_user FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    SELECT * INTO reserved FROM public.auth_password_attempt WHERE user_id = p_user AND attempt_id = p_id
        AND security_version = p_version AND actor_session_id IS NOT DISTINCT FROM p_session FOR UPDATE;
    IF NOT FOUND THEN RETURN false; END IF;
    checked_at := clock_timestamp();
    DELETE FROM public.auth_password_attempt WHERE user_id = p_user AND attempt_id = p_id;
    IF reserved.expires_at <= checked_at THEN
        PERFORM public.count_password_factor_failures(p_user, 1, checked_at);
        RETURN false;
    END IF;
    IF p_outcome = 'WRONG' THEN
        PERFORM public.count_password_factor_failures(p_user, 1, checked_at);
    ELSIF p_outcome = 'MATCH' THEN
        UPDATE public.auth_password_retry SET failures = 0, wait_until = NULL, suspended_at = NULL
            WHERE user_id = p_user AND failures > 0;
    END IF;
    RETURN true;
END
$finish$;

CREATE TABLE public.auth_credential_intervention (
    intervention_id uuid PRIMARY KEY,
    operation varchar(12) NOT NULL CHECK (operation IN ('CREATE', 'RESET')),
    target_user_id uuid NOT NULL,
    username varchar(120),
    email varchar(160),
    approved_role varchar(30) CHECK (approved_role IN ('ADMIN', 'CAJERO', 'ALMACENERO', 'SUPERVISOR')),
    privileged_target boolean NOT NULL,
    approved_by name NOT NULL,
    approved_operator name NOT NULL CHECK (approved_operator <> approved_by),
    approved_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL CHECK (expires_at > approved_at AND expires_at <= approved_at + interval '30 minutes'),
    consumed_at timestamptz CHECK (consumed_at >= approved_at AND consumed_at < expires_at),
    CHECK (
        (operation = 'CREATE' AND username IS NOT NULL AND email IS NOT NULL AND approved_role IS NOT NULL
          AND privileged_target = (approved_role = 'ADMIN'))
        OR (operation = 'RESET' AND username IS NULL AND email IS NULL AND approved_role IS NULL)
    )
);

ALTER TABLE public.auth_security_events DROP CONSTRAINT ck_auth_security_events_type;
ALTER TABLE public.auth_security_events ADD CONSTRAINT ck_auth_security_events_type CHECK (event_type IN (
    'PASSWORD_CHANGED', 'ACCOUNT_DISABLED', 'ACCOUNT_REACTIVATED', 'ADMIN_REVOCATION', 'ACCOUNT_DELETED', 'ACCOUNT_CREATED'
));

-- Same V30 trigger semantics with qualified references for calls from the restricted search_path.
CREATE OR REPLACE FUNCTION public.users_security_version_guard() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, pg_temp AS $version$
DECLARE
    v_changed boolean := false;
BEGIN
    IF TG_OP = 'DELETE' THEN
        INSERT INTO public.auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id, 'ACCOUNT_DELETED', OLD.security_version, NULL, current_user, public.auth_security_actor_ref());
        RETURN OLD;
    END IF;
    IF NEW.security_version IS NULL THEN
        RAISE EXCEPTION 'users.security_version cannot be null' USING ERRCODE = '23502';
    END IF;
    IF NEW.security_version < OLD.security_version THEN
        RAISE EXCEPTION 'users.security_version cannot decrease' USING ERRCODE = '23514';
    END IF;
    IF NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
        v_changed := true;
        NEW.security_version := GREATEST(NEW.security_version, OLD.security_version + 1);
        INSERT INTO public.auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id, 'PASSWORD_CHANGED', OLD.security_version, NEW.security_version, current_user, public.auth_security_actor_ref());
    END IF;
    IF NEW.active IS DISTINCT FROM OLD.active THEN
        v_changed := true;
        NEW.security_version := GREATEST(NEW.security_version, OLD.security_version + 1);
        INSERT INTO public.auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id, CASE WHEN NEW.active THEN 'ACCOUNT_REACTIVATED' ELSE 'ACCOUNT_DISABLED' END,
            OLD.security_version, NEW.security_version, current_user, public.auth_security_actor_ref());
    END IF;
    IF NOT v_changed AND NEW.security_version > OLD.security_version THEN
        INSERT INTO public.auth_security_events (user_id, event_type, previous_version, new_version, db_role, actor_ref)
        VALUES (OLD.id, 'ADMIN_REVOCATION', OLD.security_version, NEW.security_version, current_user, public.auth_security_actor_ref());
    END IF;
    RETURN NEW;
END
$version$;

-- Non-login roles are provisioned without members. PREPROD assigns audited, nominal login roles.
DO $roles$
DECLARE
    role_name name;
BEGIN
    FOREACH role_name IN ARRAY ARRAY[
        'inktoy_credential_owner', 'inktoy_credential_approver',
        'inktoy_credential_operator', 'inktoy_credential_emergency'
    ]::name[] LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name) THEN
            EXECUTE pg_catalog.format('CREATE ROLE %I NOLOGIN NOINHERIT', role_name);
        ELSIF EXISTS (
            SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = role_name
               AND (rolcanlogin OR rolinherit OR rolsuper OR rolreplication OR rolbypassrls OR rolcreaterole OR rolcreatedb)
        ) THEN
            RAISE EXCEPTION 'Unsafe pre-existing credential maintenance role';
        END IF;
    END LOOP;
END
$roles$;

GRANT USAGE ON SCHEMA public TO inktoy_credential_owner, inktoy_credential_operator,
    inktoy_credential_approver, inktoy_credential_emergency;
GRANT SELECT, INSERT ON public.auth_credential_intervention TO inktoy_credential_owner;
GRANT UPDATE (consumed_at) ON public.auth_credential_intervention TO inktoy_credential_owner;
GRANT SELECT, UPDATE (name) ON public.roles TO inktoy_credential_owner;
GRANT SELECT (id, username, email, active, security_version) ON public.users TO inktoy_credential_owner;
GRANT INSERT (id, username, email, password_hash), UPDATE (password_hash, updated_at) ON public.users TO inktoy_credential_owner;
GRANT SELECT, INSERT, UPDATE ON public.user_roles TO inktoy_credential_owner;
GRANT SELECT, DELETE ON public.auth_password_retry, public.auth_password_attempt TO inktoy_credential_owner;
GRANT UPDATE (failures) ON public.auth_password_retry TO inktoy_credential_owner;
GRANT UPDATE (slot) ON public.auth_password_attempt TO inktoy_credential_owner;
GRANT INSERT ON public.auth_security_events TO inktoy_credential_owner;
GRANT USAGE ON SEQUENCE public.auth_security_events_id_seq TO inktoy_credential_owner;

CREATE FUNCTION public.approve_credential_intervention(
    p_id uuid, p_operation text, p_user uuid, p_operator name, p_minutes integer,
    p_username text, p_email text, p_role text, p_privileged boolean
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $approve$
DECLARE
    approved_at timestamptz := clock_timestamp();
BEGIN
    IF NOT pg_has_role(session_user, 'inktoy_credential_approver', 'MEMBER')
        OR p_operator IS NULL OR p_operator = session_user
        OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = p_operator AND rolcanlogin AND NOT rolsuper)
        OR NOT pg_has_role(p_operator, 'inktoy_credential_operator', 'MEMBER')
        OR (p_privileged AND (NOT pg_has_role(session_user, 'inktoy_credential_emergency', 'MEMBER')
            OR NOT pg_has_role(p_operator, 'inktoy_credential_emergency', 'MEMBER')))
        OR p_minutes IS NULL OR p_minutes NOT BETWEEN 1 AND 30
    THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Credential intervention approval denied';
    END IF;
    INSERT INTO public.auth_credential_intervention (
        intervention_id, operation, target_user_id, username, email, approved_role, privileged_target,
        approved_by, approved_operator, approved_at, expires_at
    ) VALUES (
        p_id, p_operation, p_user, p_username, p_email, p_role, p_privileged, session_user,
        p_operator, approved_at, approved_at + make_interval(mins => p_minutes)
    );
END
$approve$;

-- Returns the exact approved target for confirmation without granting access to credential rows.
CREATE FUNCTION public.read_credential_intervention(p_id uuid)
RETURNS TABLE (operation text, target_user_id uuid, username text, email text, privileged_target boolean, applied boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $read$
    SELECT i.operation::text, i.target_user_id, coalesce(i.username, u.username)::text,
           coalesce(i.email, u.email)::text, i.privileged_target, i.consumed_at IS NOT NULL
      FROM public.auth_credential_intervention i
      LEFT JOIN public.users u ON u.id = i.target_user_id
     WHERE i.intervention_id = p_id AND i.approved_operator = session_user
       AND pg_has_role(session_user, 'inktoy_credential_operator', 'MEMBER')
       AND (i.consumed_at IS NOT NULL OR i.expires_at > clock_timestamp())
$read$;

CREATE FUNCTION public.apply_credential_intervention(p_id uuid, p_user uuid, p_operation text, p_hash text)
RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
SET lock_timeout = '2s'
AS $apply$
DECLARE
    approved public.auth_credential_intervention%ROWTYPE;
    previous_version bigint;
    next_version bigint;
    authorized_role bigint;
    target_is_admin boolean;
    checked_at timestamptz;
BEGIN
    IF NOT pg_has_role(session_user, 'inktoy_credential_operator', 'MEMBER')
        OR current_setting('log_parameter_max_length') <> '0'
        OR current_setting('log_parameter_max_length_on_error') <> '0'
    THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Credential maintenance unavailable';
    END IF;
    IF p_hash IS NULL OR length(p_hash) <> 97
        OR p_hash !~ '^\$argon2id\$v=19\$m=19456,t=2,p=1\$[A-Za-z0-9+/]{21}[AQgw]\$[A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]$'
    THEN
        RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Credential format rejected';
    END IF;

    -- Short global lock for exceptional operations only. Never held during a KDF.
    PERFORM pg_advisory_xact_lock(605193, 33);
    SELECT i.* INTO approved FROM public.auth_credential_intervention i
        WHERE i.intervention_id = p_id AND i.approved_operator = session_user
          AND i.target_user_id = p_user AND i.operation = p_operation AND i.consumed_at IS NULL
        FOR UPDATE;
    IF NOT FOUND OR (approved.privileged_target
                     AND NOT pg_has_role(session_user, 'inktoy_credential_emergency', 'MEMBER')) THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Credential intervention denied';
    END IF;

    IF approved.operation = 'CREATE' THEN
        -- All compatible writers use the advisory lock above. Exclude other provisioning writers at cutover.
        SELECT id INTO STRICT authorized_role FROM public.roles WHERE name = approved.approved_role FOR SHARE;
        IF btrim(approved.username) <> approved.username OR approved.username = ''
            OR btrim(approved.email) <> approved.email OR approved.email = ''
            OR upper(approved.username) = upper(approved.email)
            OR EXISTS (SELECT 1 FROM public.users WHERE id = p_user
                OR upper(username) IN (upper(approved.username), upper(approved.email))
                OR upper(email) IN (upper(approved.username), upper(approved.email))) THEN
            RAISE EXCEPTION USING ERRCODE = '23505', MESSAGE = 'Account identifiers unavailable';
        END IF;
    ELSE
        SELECT security_version INTO previous_version FROM public.users WHERE id = p_user AND active FOR UPDATE;
        IF NOT FOUND THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Credential intervention denied';
        END IF;
        PERFORM 1 FROM public.auth_password_retry WHERE user_id = p_user FOR UPDATE;
        PERFORM 1 FROM public.auth_password_attempt WHERE user_id = p_user ORDER BY slot FOR UPDATE;
        -- Lock role rows and prevent insertions or changes to the role set before committing authorization.
        LOCK TABLE public.user_roles IN SHARE MODE;
        PERFORM 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
            WHERE ur.user_id = p_user ORDER BY r.id FOR SHARE OF r;
        SELECT EXISTS (
            SELECT 1 FROM public.user_roles ur JOIN public.roles r ON r.id = ur.role_id
            WHERE ur.user_id = p_user AND r.name = 'ADMIN'
        ) INTO target_is_admin;
        IF target_is_admin IS DISTINCT FROM approved.privileged_target THEN
            RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Credential intervention denied';
        END IF;
    END IF;

    checked_at := clock_timestamp();
    IF checked_at >= approved.expires_at THEN
        RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Credential intervention denied';
    END IF;
    PERFORM set_config('inktoy.audit_actor', p_id::text, true);
    IF approved.operation = 'CREATE' THEN
        INSERT INTO public.users (id, username, email, password_hash)
            VALUES (p_user, approved.username, approved.email, p_hash)
            RETURNING security_version INTO next_version;
        INSERT INTO public.user_roles (user_id, role_id) VALUES (p_user, authorized_role);
        INSERT INTO public.auth_security_events (user_id, event_type, new_version, db_role, actor_ref)
            VALUES (p_user, 'ACCOUNT_CREATED', next_version, session_user, p_id::text);
    ELSE
        UPDATE public.users SET password_hash = p_hash, updated_at = checked_at WHERE id = p_user
            RETURNING security_version INTO next_version;
        IF next_version IS DISTINCT FROM previous_version + 1 THEN
            RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Credential version did not advance';
        END IF;
        DELETE FROM public.auth_password_retry WHERE user_id = p_user;
    END IF;
    UPDATE public.auth_credential_intervention SET consumed_at = checked_at WHERE intervention_id = p_id;
    RETURN next_version;
END
$apply$;

ALTER FUNCTION public.approve_credential_intervention(uuid, text, uuid, name, integer, text, text, text, boolean)
    OWNER TO inktoy_credential_owner;
ALTER FUNCTION public.read_credential_intervention(uuid) OWNER TO inktoy_credential_owner;
ALTER FUNCTION public.apply_credential_intervention(uuid, uuid, text, text) OWNER TO inktoy_credential_owner;

REVOKE ALL ON FUNCTION public.approve_credential_intervention(uuid, text, uuid, name, integer, text, text, text, boolean)
    FROM PUBLIC;
REVOKE ALL ON FUNCTION public.read_credential_intervention(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.apply_credential_intervention(uuid, uuid, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.approve_credential_intervention(uuid, text, uuid, name, integer, text, text, text, boolean)
    TO inktoy_credential_approver;
GRANT EXECUTE ON FUNCTION public.read_credential_intervention(uuid),
    public.apply_credential_intervention(uuid, uuid, text, text) TO inktoy_credential_operator;
