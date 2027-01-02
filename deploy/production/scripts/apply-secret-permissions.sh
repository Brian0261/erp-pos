#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Aplica la MATRIZ de propietario/modo de los secretos (minimo privilegio: cada archivo lo lee solo la identidad que
# lo necesita). Se ejecuta como root en el VPS despues de crear los secretos y la PKI, y antes de validate-config.sh. Idempotente.
# Los contenedores corren sin root: postgres = uid/gid 999; backend/migrate = uid/gid 10001; nginx = uid/gid 101 (B4: maestro y workers,
# sin ninguna capacidad; antes el maestro era root). Nginx lee su clave TLS en el arranque como UID 101: es el unico propietario (0400).
#
#   archivo                          propietario  modo   lo leen
#   pg_bootstrap_password            999:999      0400   postgres (initdb)
#   web_db_password                  10001:999    0440   backend (rol web) + postgres (aprovisionar el rol)
#   migrator_db_password             10001:999    0440   migrate (migrador) + postgres (aprovisionar el rol)
#   auth_throttle_key                10001:10001  0400   backend / migrate
#   pgbackrest-secrets.conf          999:999      0600   postgres (pgBackRest)
#   pg-tls/server.key                999:999      0600   postgres (PostgreSQL exige 0600/0640 y propietario)
#   pg-tls/{ca,server}.crt           root:root    0644   postgres, backend (ca.crt)
#   nginx-tls/privkey.pem            101:101      0400   nginx (UID 101, propietario del archivo; nadie mas)
#   nginx-tls/fullchain.pem          root:root    0644   nginx (certificado + cadena: material publico)
# Uso: apply-secret-permissions.sh --secrets DIR [--pg-uid 999] [--app-uid 10001] [--nginx-uid 101]
set -Eeuo pipefail
secrets=""; pg=999; app=10001; nginx=101
while [ $# -gt 0 ]; do
  case "$1" in --secrets) secrets="$2"; shift 2 ;; --pg-uid) pg="$2"; shift 2 ;; --app-uid) app="$2"; shift 2 ;; --nginx-uid) nginx="$2"; shift 2 ;;
    *) echo "PERMS_ERROR: argumento desconocido" >&2; exit 2 ;; esac
done
[ -d "$secrets" ] || { echo "PERMS_ERROR: --secrets no es un directorio" >&2; exit 2; }
[ "$(id -u)" -eq 0 ] || { echo "PERMS_ERROR: ejecute como root (asigna propietarios)" >&2; exit 2; }
set_perm() { # archivo propietario modo
  [ -f "$secrets/$1" ] || { echo "PERMS_ERROR: falta $1" >&2; exit 1; }
  chown "$2" "$secrets/$1"; chmod "$3" "$secrets/$1"
}
chown root:root "$secrets"; chmod 0750 "$secrets"
chown root:root "$secrets/pg-tls" "$secrets/nginx-tls"; chmod 0755 "$secrets/pg-tls" "$secrets/nginx-tls"
set_perm pg_bootstrap_password "$pg:$pg" 0400
set_perm web_db_password "$app:$pg" 0440
set_perm migrator_db_password "$app:$pg" 0440
set_perm auth_throttle_key "$app:$app" 0400
set_perm pgbackrest-secrets.conf "$pg:$pg" 0600
set_perm pg-tls/server.key "$pg:$pg" 0600
set_perm pg-tls/server.crt root:root 0644
set_perm pg-tls/ca.crt root:root 0644
set_perm nginx-tls/privkey.pem "$nginx:$nginx" 0400
set_perm nginx-tls/fullchain.pem root:root 0644
[ ! -e "$secrets/pg-tls/ca.key" ] || { echo "PERMS_ERROR: ca.key no debe estar en el servidor" >&2; exit 1; }
echo "PERMS_OK secrets=$secrets"
