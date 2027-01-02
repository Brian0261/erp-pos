#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Instala la configuracion de despliegue en INKTOY_CONFIG_DIR y deja el arbol de directorios con sus permisos.
# Idempotente: no sobrescribe archivos existentes salvo con --force. Sin secretos: crea los directorios de secretos vacios.
# Uso: provision-config.sh --config DIR --data DIR --secrets DIR --server-name HOST --environment preprod|production \
#        --s3-endpoint HOST --s3-region R --s3-bucket B [--s3-uri-style path|host] [--force] [--no-chown]
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; src="$here/../postgres"
config=""; data=""; secrets=""; host=""; envname=""; ep=""; region=""; bucket=""; style="path"; force=0; chown_ok=1
while [ $# -gt 0 ]; do
  case "$1" in --config) config="$2"; shift 2 ;; --data) data="$2"; shift 2 ;; --secrets) secrets="$2"; shift 2 ;;
    --server-name) host="$2"; shift 2 ;; --environment) envname="$2"; shift 2 ;; --s3-endpoint) ep="$2"; shift 2 ;;
    --s3-region) region="$2"; shift 2 ;; --s3-bucket) bucket="$2"; shift 2 ;; --s3-uri-style) style="$2"; shift 2 ;;
    --force) force=1; shift ;; --no-chown) chown_ok=0; shift ;; *) echo "PROVISION_ERROR: argumento" >&2; exit 2 ;; esac
done
for v in config data secrets host envname ep region bucket; do [ -n "${!v}" ] || { echo "PROVISION_ERROR: falta --$v" >&2; exit 2; }; done
[[ "$host" =~ ^[a-z0-9.-]+$ ]] || { echo "PROVISION_ERROR: --server-name invalido" >&2; exit 2; }
[[ "$envname" =~ ^(preprod|production)$ ]] || { echo "PROVISION_ERROR: --environment invalido" >&2; exit 2; }
[[ "$style" =~ ^(path|host)$ ]] || { echo "PROVISION_ERROR: --s3-uri-style invalido" >&2; exit 2; }
for v in ep region bucket; do [[ "${!v}" =~ ^[A-Za-z0-9._-]+$ ]] || { echo "PROVISION_ERROR: --s3-* invalido" >&2; exit 2; }; done
put() { # origen destino modo
  if [ -e "$2" ] && [ "$force" -ne 1 ]; then echo "SKIP $2 (existe)"; return; fi
  install -D -m "$3" "$1" "$2"
}
umask 077
mkdir -p "$config/postgres/initdb" "$config/nginx" "$data/postgres" "$secrets/pg-tls" "$secrets/nginx-tls"
put "$src/postgresql.conf" "$config/postgres/postgresql.conf" 0644
put "$src/pg_hba.conf" "$config/postgres/pg_hba.conf" 0644
put "$src/pg_ident.conf" "$config/postgres/pg_ident.conf" 0644
put "$src/initdb/10-provision-identities.sh" "$config/postgres/initdb/10-provision-identities.sh" 0755
tmp="$(mktemp)"; trap 'rm -f "$tmp"' EXIT
sed -e "s#@S3_ENDPOINT@#$ep#" -e "s#@S3_REGION@#$region#" -e "s#@S3_BUCKET@#$bucket#" -e "s#@S3_URI_STYLE@#$style#" -e "s#@ENVIRONMENT@#$envname#" \
  "$src/pgbackrest.conf.template" > "$tmp"
put "$tmp" "$config/postgres/pgbackrest.conf" 0644
printf 'server_name %s;\n' "$host" > "$tmp"
put "$tmp" "$config/nginx/server-name.conf" 0644
if [ "$chown_ok" -eq 1 ]; then
  chown -R 999:999 "$data/postgres" && chmod 0700 "$data/postgres"
  chown root:root "$secrets" && chmod 0750 "$secrets"
fi
echo "PROVISION_CONFIG_OK config=$config data=$data secrets=$secrets"
echo "Siguiente: secretos (README.md) -> make-internal-pki.sh -> validate-config.sh -> compose up."
