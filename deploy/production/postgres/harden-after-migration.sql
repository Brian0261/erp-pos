-- PREPROD-GATE-1 P1. Endurecimiento POSTERIOR a cada migracion. Lo ejecuta `scripts/migrate.sh` como `inktoy_bootstrap` en la base
-- `inktoy`. Idempotente. Falla (ON_ERROR_STOP) si el estado final no es el previsto.
\set ON_ERROR_STOP on
SET log_statement = 'none';

-- 1) El migrador vuelve a no tener login ni CREATEROLE: sus permisos eran TEMPORALES.
ALTER ROLE inktoy_migrator NOLOGIN NOCREATEROLE;

-- 2) El migrador no conserva membresia ni ADMIN OPTION sobre los roles de grupo de V33 (si no, podria auto-asignarse el rol
--    aprobador y anular el doble control). El propietario restringido queda sin miembros y sin login.
DO $harden$
DECLARE
    group_role name;
BEGIN
    FOREACH group_role IN ARRAY ARRAY[
        'inktoy_credential_owner', 'inktoy_credential_approver',
        'inktoy_credential_operator', 'inktoy_credential_emergency'
    ]::name[] LOOP
        IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m
                    WHERE m.member = 'inktoy_migrator'::regrole AND m.roleid = pg_catalog.to_regrole(group_role::text)) THEN
            EXECUTE pg_catalog.format('REVOKE %I FROM inktoy_migrator', group_role);
        END IF;
    END LOOP;
END
$harden$;

-- 2b) Se cierra la ventana de V33: el propietario restringido no conserva CREATE sobre el esquema (solo la tenia para recibir rutinas).
REVOKE CREATE ON SCHEMA public FROM inktoy_credential_owner;

-- 2c) CONNECT de las cuentas nominales, por su grupo funcional (H-29; igual que 10-provision-identities.sh, para bases ya inicializadas).
GRANT CONNECT ON DATABASE inktoy TO inktoy_credential_approver, inktoy_credential_operator;

-- 3) Privilegios EXPLICITOS del rol web (DML; sin DDL). Se otorgan sobre lo existente tras cada migracion.
GRANT USAGE ON SCHEMA public TO inktoy_web;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO inktoy_web;
GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO inktoy_web;
-- Excepciones: el historial de Flyway y el registro de aprobaciones de V33 (el rol web no los escribe ni los lee).
REVOKE ALL ON TABLE public.flyway_schema_history FROM inktoy_web;
DO $harden$
BEGIN
    IF to_regclass('public.auth_credential_intervention') IS NOT NULL THEN
        REVOKE ALL ON TABLE public.auth_credential_intervention FROM inktoy_web;
    END IF;
END
$harden$;

-- 4) Verificacion del estado final (falla si algo no coincide).
DO $verify$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members WHERE member = 'inktoy_migrator'::regrole) THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el migrador conserva membresias de rol';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles r ON r.oid = m.roleid WHERE r.rolname = 'inktoy_credential_owner') THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el propietario restringido tiene miembros';
    END IF;
    IF has_schema_privilege('inktoy_credential_owner', 'public', 'CREATE') THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el propietario restringido conserva CREATE en public';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname LIKE 'inktoy\_credential\_%' AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) THEN
        RAISE EXCEPTION 'HARDEN_FAILED: un rol de grupo de mantenimiento tiene login o atributos administrativos';
    END IF;
    IF NOT has_database_privilege('inktoy_credential_approver', 'inktoy', 'CONNECT') OR NOT has_database_privilege('inktoy_credential_operator', 'inktoy', 'CONNECT') THEN
        RAISE EXCEPTION 'HARDEN_FAILED: un grupo funcional de mantenimiento no puede conectarse';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_database d CROSS JOIN LATERAL aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) a
                WHERE d.datname = 'inktoy' AND a.privilege_type = 'CONNECT' AND a.grantee <> d.datdba
                  AND a.grantee NOT IN ('inktoy_web'::regrole, 'inktoy_backup'::regrole, 'inktoy_credential_approver'::regrole, 'inktoy_credential_operator'::regrole)) THEN
        RAISE EXCEPTION 'HARDEN_FAILED: CONNECT concedido fuera de los roles previstos';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.roleid IN ('inktoy_credential_approver'::regrole, 'inktoy_credential_operator'::regrole)
                GROUP BY m.member HAVING count(DISTINCT m.roleid) > 1) THEN
        RAISE EXCEPTION 'HARDEN_FAILED: una cuenta nominal es aprobadora y operadora a la vez';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'inktoy_web' AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)) THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el rol web tiene atributos administrativos';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname = 'inktoy_migrator' AND (rolcanlogin OR rolcreaterole OR rolsuper)) THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el migrador conserva login o CREATEROLE';
    END IF;
    IF has_table_privilege('inktoy_web', 'public.flyway_schema_history', 'SELECT') THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el rol web lee el historial de Flyway';
    END IF;
    IF to_regclass('public.auth_credential_intervention') IS NOT NULL
       AND (has_table_privilege('inktoy_web', 'public.auth_credential_intervention', 'SELECT')
            OR has_table_privilege('inktoy_web', 'public.auth_credential_intervention', 'INSERT')
            OR has_table_privilege('inktoy_web', 'public.auth_credential_intervention', 'UPDATE')
            OR has_table_privilege('inktoy_web', 'public.auth_credential_intervention', 'DELETE')) THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el rol web accede al registro de aprobaciones';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_roles o ON o.oid = p.proowner
                WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND o.rolname = 'inktoy_web') THEN
        RAISE EXCEPTION 'HARDEN_FAILED: el rol web es propietario de rutinas SECURITY DEFINER';
    END IF;
END
$verify$;
\echo HARDEN_OK
