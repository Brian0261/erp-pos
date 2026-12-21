#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Crea una cuenta NOMINAL de PostgreSQL para el flujo de doble control V33 (una persona = un rol; nunca compartido).
# La contrasena la teclea la persona en el prompt de psql (\password): no pasa por argumentos, archivos ni historial.
# Uso: provision-nominal-role.sh --env-file F --profile-file F --role NOMBRE --group approver|operator|emergency --valid-until 'YYYY-MM-DD'
# `emergency` y `approver` son titulares DISTINTOS del operador (V33 lo exige: el aprobador no puede ser el operador).
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
envf=""; proff=""; role=""; group=""; until_date=""
while [ $# -gt 0 ]; do
  case "$1" in --env-file) envf="$2"; shift 2 ;; --profile-file) proff="$2"; shift 2 ;; --role) role="$2"; shift 2 ;;
    --group) group="$2"; shift 2 ;; --valid-until) until_date="$2"; shift 2 ;; *) echo "NOMINAL_ERROR: argumento" >&2; exit 2 ;; esac
done
[[ "$role" =~ ^[a-z][a-z0-9_]{2,31}$ ]] || { echo "NOMINAL_ERROR: --role invalido" >&2; exit 2; }
[[ "$role" != inktoy_* ]] || { echo "NOMINAL_ERROR: el prefijo inktoy_ esta reservado" >&2; exit 2; }
[[ "$group" =~ ^(approver|operator|emergency)$ ]] || { echo "NOMINAL_ERROR: --group invalido" >&2; exit 2; }
[[ "$until_date" =~ ^20[0-9]{2}-[01][0-9]-[0-3][0-9]$ ]] || { echo "NOMINAL_ERROR: --valid-until debe ser YYYY-MM-DD (todo acceso nominal caduca)" >&2; exit 2; }
. "$here/lib.sh"
dc exec -T postgres psql -v ON_ERROR_STOP=1 --no-psqlrc -U inktoy_bootstrap -d inktoy \
  -v role="$role" -v grp="inktoy_credential_$group" -v until="$until_date" <<'SQL'
SET log_statement = 'none';
SELECT format('CREATE ROLE %I LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2 VALID UNTIL %L', :'role', :'until') \gexec
SELECT format('GRANT %I TO %I', :'grp', :'role') \gexec
SQL
# La contrasena se fija en una segunda llamada CON terminal: la teclea el titular (psql la hashea con SCRAM en el cliente).
echo "Defina ahora la contrasena de la cuenta (la teclea el titular):"
dc exec postgres psql --no-psqlrc -U inktoy_bootstrap -d inktoy -c "\\password $role"
echo "NOMINAL_OK role=$role group=inktoy_credential_$group valid_until=$until_date"
