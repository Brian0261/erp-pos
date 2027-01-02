#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Aplica las migraciones Flyway con la identidad del MIGRADOR y endurece despues. Orden (cada paso falla en seco):
#   1. Escritores detenidos: frontend y backend (sin despliegues mixtos, runbook SEC-SESSION-2). El tráfico esta cerrado. PostgreSQL se arranca si
#      hace falta y se ESPERA, con limite, a que el servidor definitivo este preparado (B-18). Si no llega, termina aqui sin habilitar nada.
#   2. Se habilita el migrador de forma TEMPORAL (LOGIN + membresia del propietario V33 + CREATE en public de ese propietario), como inktoy_bootstrap.
#   3. Arranca el servicio `migrate` (misma imagen, credenciales del migrador); es "healthy" solo cuando Flyway termino.
#   4. Se detiene el migrador, y se aplica harden-after-migration.sql (sin login, sin CREATEROLE, sin membresias, grants explicitos del rol web).
#   5. Se arranca la pila normal.
# Requisito previo (GO/NO-GO): copia verificada y restaurable (backup-pgbackrest.sh + verify-backup.sh), `validate-config.sh` PASS.
# Uso: migrate.sh --env-file FILE --profile-file FILE [--no-start]
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
hardening="$here/../postgres/harden-after-migration.sql"
envf=""; proff=""; start=1
while [ $# -gt 0 ]; do
  case "$1" in --env-file) envf="$2"; shift 2 ;; --profile-file) proff="$2"; shift 2 ;; --no-start) start=0; shift ;; *) echo "MIGRATE_ERROR: argumento" >&2; exit 2 ;; esac
done
[ -f "$envf" ] && [ -f "$proff" ] || { echo "MIGRATE_ERROR: --env-file y --profile-file son obligatorios" >&2; exit 2; }
. "$here/lib.sh"
pg_wait=180   # segundos
psql_boot() { dc exec -T postgres psql -v ON_ERROR_STOP=1 --no-psqlrc -U inktoy_bootstrap -d "$1" -c "$2"; }
# Preparado = responde el servidor DEFINITIVO. `healthy` no basta en la primera inicializacion: el entrypoint de la imagen ejecuta initdb/ contra un
# servidor TEMPORAL que ya contesta por el socket local (el que mira el healthcheck) y luego lo detiene. Ese servidor arranca con listen_addresses=''.
pg_ready() { [ "$(dc exec -T postgres psql --no-psqlrc -U inktoy_bootstrap -d postgres -Atc "SELECT current_setting('listen_addresses') <> ''" 2>/dev/null)" = t ]; }
wait_pg() { # segundos (al menos un intento)
  local deadline=$((SECONDS + $1))
  until pg_ready; do [ "$SECONDS" -lt "$deadline" ] || return 1; sleep 1; done
}
# Cierra la ventana de migracion completa: LOGIN, sesiones, membresia y CREATE. Idempotente. Tras un exito, harden-after-migration.sql ya la cerro y verifico.
close_window() {
  local failed=0
  psql_boot postgres "ALTER ROLE inktoy_migrator NOLOGIN NOCREATEROLE;" >/dev/null 2>&1 || failed=1
  dc --profile migrate rm -sf migrate >/dev/null 2>&1 || true
  psql_boot inktoy "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE usename = 'inktoy_migrator'; REVOKE inktoy_credential_owner FROM inktoy_migrator; REVOKE CREATE ON SCHEMA public FROM inktoy_credential_owner;" >/dev/null 2>&1 || failed=1
  return "$failed"
}
cleanup() {
  local rc=$?
  # Si fallo, la evidencia (log del migrador) se muestra ANTES de eliminar el contenedor. Solo lineas de error: sin credenciales.
  if [ "$rc" -ne 0 ]; then
    echo "MIGRATE_FAILED rc=$rc; ultimas lineas relevantes del migrador:" >&2
    dc --profile migrate logs --no-log-prefix --tail 400 migrate 2>&1 | grep -E "ERROR|FATAL|SQL State|Message|Caused by|Migration .* failed|Detail|Location" | tail -15 | cut -c1-300 >&2 || true
  fi
  # Segundo intento por si PostgreSQL se estaba reiniciando. Si tampoco se puede, se dice: nunca queda abierta en silencio.
  if ! close_window && ! { wait_pg 60 && close_window; }; then
    echo "MIGRATE_WINDOW_OPEN: no se pudo retirar el acceso temporal del migrador; repita migrate.sh en cuanto PostgreSQL responda" >&2
    return 1
  fi
}

echo "[1/5] deteniendo escritores y esperando a PostgreSQL (maximo ${pg_wait}s)"; dc stop frontend backend >/dev/null 2>&1 || true
began=$SECONDS
if ! dc up -d --wait --wait-timeout "$pg_wait" postgres >/dev/null || ! wait_pg "$((pg_wait - (SECONDS - began)))"; then
  echo "MIGRATE_ERROR: PostgreSQL no quedo preparado (limite ${pg_wait}s). No se habilito el migrador ni se aplico ninguna migracion; revise el registro del servicio postgres" >&2; exit 1
fi
echo "[2/5] habilitando el migrador (temporal)"
# La limpieza se registra ANTES de abrir la ventana: LOGIN, membresia del propietario restringido de V33 (para transferirle rutinas y otorgar sobre
# ellas) y CREATE en `public` PARA ESE PROPIETARIO (requisito de PostgreSQL para ALTER ... OWNER TO por un no superusuario).
trap cleanup EXIT
psql_boot inktoy "ALTER ROLE inktoy_migrator LOGIN; GRANT inktoy_credential_owner TO inktoy_migrator WITH INHERIT TRUE, SET TRUE; GRANT CREATE ON SCHEMA public TO inktoy_credential_owner;" >/dev/null
echo "[3/5] aplicando migraciones"
dc --profile migrate up -d --wait --wait-timeout 300 migrate
dc --profile migrate logs --no-log-prefix migrate 2>&1 | grep -E "Successfully applied|Schema .* is up to date|Migrating schema" | tail -3 || true
dc --profile migrate stop migrate >/dev/null
echo "[4/5] endureciendo"
dc exec -T postgres psql -v ON_ERROR_STOP=1 --no-psqlrc -U inktoy_bootstrap -d inktoy < "$hardening" | tail -1
trap - EXIT; cleanup
if [ "$start" -eq 1 ]; then echo "[5/5] iniciando la pila"; dc up -d --wait --wait-timeout 300; fi
echo "MIGRATE_OK"
