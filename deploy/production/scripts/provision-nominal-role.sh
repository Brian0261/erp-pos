#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Cuentas NOMINALES de PostgreSQL para el flujo de doble control V33 (una persona = un rol; nunca compartido).
#
#   --action create            --role R --group approver|operator [--group emergency] --valid-until AAAA-MM-DD
#   --action add-emergency     --role R --group approver|operator     (--group = grupo funcional ACTUAL: se comprueba, no se cambia)
#   --action remove-emergency  --role R --group approver|operator
#   --action disable           --role R
# Todas exigen --env-file F --profile-file F. Sin --action se entiende `create`.
#
# Reglas (H-29):
# - `emergency` se SUMA a un grupo funcional (V33 lo exige en ambas partes para intervenir cuentas ADMIN); nunca va solo. `approver` y `operator`
#   son incompatibles en la misma cuenta: el aprobador no puede ser el operador.
# - Las cuentas heredan CONNECT de su grupo funcional (10-provision-identities.sh, harden-after-migration.sql). Aqui no se concede sobre la base.
# - `create` no modifica una cuenta activa. La cuenta nace NOLOGIN y solo se activa, en una transaccion que verifica el estado final, cuando su
#   contrasena ya existe como SCRAM; si algo falla antes, queda retirada. Un corte abrupto deja una cuenta sin LOGIN: se repite `create`.
# - La contrasena la teclea el titular (\password: el cliente envia solo el verificador SCRAM). No pasa por argumentos, archivos, registros ni historial.
#   Sin terminal se lee de la entrada estandar (dos lineas).
# - VALID UNTIL lo aplica PostgreSQL al AUTENTICAR con contrasena: la cuenta deja de entrar al INICIO de ese dia (UTC) y una sesion ya abierta no se
#   corta. Para cortar el acceso de inmediato: `disable` (tambien cierra sus sesiones). Un nombre retirado no se asigna a otra persona.
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
fail() { echo "NOMINAL_ERROR: $1" >&2; exit 2; }
envf=""; proff=""; role=""; action=create; functional=""; emergency=false; until_date=""
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] || fail "falta el valor de $1"
  case "$1" in
    --env-file) envf="$2" ;; --profile-file) proff="$2" ;; --role) role="$2" ;; --action) action="$2" ;; --valid-until) until_date="$2" ;;
    --group)
      case "$2" in
        approver|operator) [ -z "$functional" ] || fail "una cuenta tiene un solo grupo funcional (approver y operator son incompatibles)"; functional="$2" ;;
        emergency) [ "$emergency" = false ] || fail "--group emergency repetido"; emergency=true ;;
        *) fail "--group invalido" ;;
      esac ;;
    *) fail "argumento desconocido" ;;
  esac
  shift 2
done
[[ "$role" =~ ^[a-z][a-z0-9_]{2,31}$ ]] || fail "--role invalido"
[[ "$role" != inktoy_* && "$role" != pg_* && "$role" != postgres ]] || fail "nombre de cuenta reservado"
case "$action" in
  create)
    [ -n "$functional" ] || fail "falta el grupo funcional (approver u operator); emergency no lo sustituye"
    [[ "$until_date" =~ ^20[0-9]{2}-[01][0-9]-[0-3][0-9]$ ]] || fail "--valid-until debe ser AAAA-MM-DD (todo acceso nominal caduca)" ;;
  add-emergency|remove-emergency)
    [ -n "$functional" ] && [ "$emergency" = false ] && [ -z "$until_date" ] || fail "$action exige solo el grupo funcional actual de la cuenta" ;;
  disable) [ -z "$functional$until_date" ] && [ "$emergency" = false ] || fail "disable solo admite --role" ;;
  *) fail "--action invalida" ;;
esac
. "$here/lib.sh"

# Ejecuta el paso $1 como inktoy_bootstrap (socket local, peer) en UNA transaccion. Sin sentencias en el registro; RAISE LOG deja la traza.
step() {
  dc exec -T postgres psql -v ON_ERROR_STOP=1 --no-psqlrc -qAt -U inktoy_bootstrap -d inktoy \
    -v step="$1" -v role="$role" -v functional="$functional" -v emergency="$emergency" -v until="$until_date" <<'SQL'
SET log_statement = 'none';
SET log_min_error_statement = 'panic';
BEGIN;
SELECT set_config('nominal.step', :'step', true), set_config('nominal.role', :'role', true), set_config('nominal.functional', :'functional', true),
       set_config('nominal.emergency', :'emergency', true), set_config('nominal.until', :'until', true), set_config('nominal.result', 'ok', true) \g /dev/null
DO $nominal$
DECLARE
    v_step text := current_setting('nominal.step');
    v_role text := current_setting('nominal.role');
    v_functional text := 'inktoy_credential_' || current_setting('nominal.functional');
    v_emergency boolean := current_setting('nominal.emergency')::boolean;
    v_until text := current_setting('nominal.until');
    c_groups constant text[] := ARRAY['inktoy_credential_approver', 'inktoy_credential_emergency', 'inktoy_credential_operator'];
    c_emergency constant text := 'inktoy_credential_emergency';
    v_expected text[];
    v_current text[];
    v_account pg_catalog.pg_authid%ROWTYPE;
    v_group text;
BEGIN
    SELECT * INTO v_account FROM pg_catalog.pg_authid WHERE rolname = v_role;
    IF v_account.oid IS NULL THEN
        IF v_step <> 'prepare' THEN RAISE EXCEPTION 'NOMINAL_DENIED: la cuenta % no existe', v_role; END IF;
    ELSE
        SELECT coalesce(array_agg(g.rolname::text ORDER BY g.rolname::text), '{}') INTO v_current
          FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid WHERE m.member = v_account.oid;
        IF v_account.rolsuper OR v_account.rolcreaterole OR v_account.rolcreatedb OR v_account.rolreplication OR v_account.rolbypassrls
           OR NOT v_current <@ c_groups
           OR EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = v_account.oid AND m.admin_option) THEN
            RAISE EXCEPTION 'NOMINAL_DENIED: % no es una cuenta nominal valida (atributos o pertenencias inesperadas)', v_role;
        END IF;
    END IF;

    IF v_step = 'prepare' THEN
        IF v_until::date <= current_date THEN RAISE EXCEPTION 'NOMINAL_DENIED: --valid-until debe ser futuro'; END IF;
        IF NOT has_database_privilege(v_functional, current_database(), 'CONNECT') THEN
            RAISE EXCEPTION 'NOMINAL_DENIED: % no tiene CONNECT sobre la base; aplique migrate.sh (harden-after-migration.sql)', v_functional;
        END IF;
        IF v_account.oid IS NULL THEN
            EXECUTE format('CREATE ROLE %I NOLOGIN', v_role);
            PERFORM set_config('nominal.result', 'created', true);
        ELSIF v_account.rolcanlogin THEN
            RAISE EXCEPTION 'NOMINAL_DENIED: la cuenta % ya existe y esta activa; create no modifica sus permisos', v_role;
        ELSE
            FOREACH v_group IN ARRAY v_current LOOP EXECUTE format('REVOKE %I FROM %I', v_group, v_role); END LOOP;
        END IF;
        EXECUTE format('ALTER ROLE %I NOLOGIN INHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2 PASSWORD NULL VALID UNTIL %L', v_role, v_until);
        EXECUTE format('GRANT %I TO %I WITH ADMIN FALSE, INHERIT TRUE, SET FALSE', v_functional, v_role);
        IF v_emergency THEN EXECUTE format('GRANT %I TO %I WITH ADMIN FALSE, INHERIT TRUE, SET FALSE', c_emergency, v_role); END IF;

    ELSIF v_step = 'activate' THEN
        IF v_account.rolpassword IS NULL OR v_account.rolpassword NOT LIKE 'SCRAM-SHA-256$%' THEN
            RAISE EXCEPTION 'NOMINAL_DENIED: la contrasena de % no quedo establecida', v_role;
        END IF;
        EXECUTE format('ALTER ROLE %I LOGIN', v_role);

    ELSIF v_step IN ('add-emergency', 'remove-emergency') THEN
        IF NOT v_account.rolcanlogin THEN RAISE EXCEPTION 'NOMINAL_DENIED: la cuenta % no esta activa', v_role; END IF;
        IF array_remove(v_current, c_emergency) <> ARRAY[v_functional] THEN
            RAISE EXCEPTION 'NOMINAL_DENIED: el grupo funcional de % no es el indicado', v_role;
        END IF;
        v_emergency := v_step = 'add-emergency';
        IF v_emergency = (c_emergency = ANY (v_current)) THEN
            PERFORM set_config('nominal.result', 'sin-cambios', true);
        ELSIF v_emergency THEN
            IF v_account.rolvaliduntil IS NULL OR v_account.rolvaliduntil <= clock_timestamp() THEN
                RAISE EXCEPTION 'NOMINAL_DENIED: la cuenta % esta caducada o no caduca', v_role;
            END IF;
            EXECUTE format('GRANT %I TO %I WITH ADMIN FALSE, INHERIT TRUE, SET FALSE', c_emergency, v_role);
        ELSE
            EXECUTE format('REVOKE %I FROM %I', c_emergency, v_role);
        END IF;

    ELSIF v_step IN ('disable', 'withdraw') THEN
        IF v_account.rolcanlogin AND v_current = '{}' THEN RAISE EXCEPTION 'NOMINAL_DENIED: % no pertenece a ningun grupo nominal', v_role; END IF;
        EXECUTE format('ALTER ROLE %I NOLOGIN PASSWORD NULL', v_role);
        FOREACH v_group IN ARRAY v_current LOOP EXECUTE format('REVOKE %I FROM %I', v_group, v_role); END LOOP;
        PERFORM pg_terminate_backend(pid) FROM pg_catalog.pg_stat_activity WHERE usesysid = v_account.oid;
    ELSE
        RAISE EXCEPTION 'NOMINAL_DENIED: paso desconocido';
    END IF;

    -- Estado final exacto: grupos, atributos y ausencia de ADMIN/SET sobre los grupos. Si no coincide, la transaccion se deshace.
    v_expected := CASE WHEN v_step IN ('disable', 'withdraw') THEN '{}'
                       WHEN v_emergency THEN (SELECT array_agg(g ORDER BY g) FROM unnest(ARRAY[c_emergency, v_functional]) g)
                       ELSE ARRAY[v_functional] END;
    IF NOT EXISTS (
        SELECT 1 FROM pg_catalog.pg_authid a
         WHERE a.rolname = v_role AND a.rolcanlogin = (v_step IN ('activate', 'add-emergency', 'remove-emergency'))
           AND a.rolconnlimit = 2 AND a.rolvaliduntil IS NOT NULL
           AND v_expected = (SELECT coalesce(array_agg(g.rolname::text ORDER BY g.rolname::text), '{}')
                               FROM pg_catalog.pg_auth_members m JOIN pg_catalog.pg_roles g ON g.oid = m.roleid WHERE m.member = a.oid)
           AND NOT EXISTS (SELECT 1 FROM pg_catalog.pg_auth_members m WHERE m.member = a.oid AND (m.admin_option OR m.set_option))
    ) THEN
        RAISE EXCEPTION 'NOMINAL_DENIED: el estado final de % no es el previsto', v_role;
    END IF;
    RAISE LOG 'INKTOY_NOMINAL step=% role=% groups=% result=%', v_step, v_role, v_expected, current_setting('nominal.result');
END
$nominal$;
SELECT current_setting('nominal.result');
COMMIT;
SQL
}

if [ "$action" != create ]; then
  result="$(step "$action")"
  echo "NOMINAL_OK action=$action role=$role${functional:+ group=$functional} result=$result"
  exit 0
fi

prepared=""
# Retira lo preparado en ESTA ejecucion si no llego a activarse: sin LOGIN, sin contrasena y sin grupos; si la cuenta es nueva, se elimina.
withdraw() {
  local rc=$?
  trap - EXIT
  [ -n "$prepared" ] || exit "$rc"
  [ "$rc" -ne 0 ] || rc=1
  if step withdraw >/dev/null && { [ "$prepared" != created ] || dc exec -T postgres psql -v ON_ERROR_STOP=1 --no-psqlrc -q -U inktoy_bootstrap -d inktoy -c "DROP ROLE \"$role\""; }; then
    echo "NOMINAL_WITHDRAWN role=$role: el alta no se completo y la cuenta no quedo activa" >&2
  else
    echo "NOMINAL_ERROR: no se pudo retirar $role; no tiene LOGIN. Repita create o ejecute disable" >&2
  fi
  exit "$rc"
}
trap withdraw EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
prepared="$(step prepare)"
echo "Defina ahora la contrasena de la cuenta (la teclea el titular):"
tty=(); [ -t 0 ] || tty=(-T)
dc exec "${tty[@]}" postgres psql --no-psqlrc -q -v ON_ERROR_STOP=1 -U inktoy_bootstrap -d inktoy \
  -c "SET log_statement = 'none'" -c "SET log_min_error_statement = 'panic'" -c "\\password $role"
step activate >/dev/null
prepared=""
groups="$functional"; [ "$emergency" = false ] || groups="$functional,emergency"
echo "NOMINAL_OK action=create role=$role groups=$groups valid_until=$until_date"
