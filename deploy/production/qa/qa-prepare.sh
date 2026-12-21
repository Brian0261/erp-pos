#!/usr/bin/env bash
# SOLO QA LOCAL (PREPROD-GATE-1 P1). Prepara un entorno DESECHABLE y SINTETICO para ensayar el compose productivo en una estacion con
# Docker Desktop: genera secretos aleatorios y una PKI privada en --work (fuera del repositorio), y los carga en el volumen con nombre
# `inktoyqa` con la matriz real de propietarios/modos (apply-secret-permissions.sh), porque un bind sobre NTFS no conserva permisos.
# Nunca toca datos, secretos ni certificados reales. Se elimina con `docker compose -p inktoyqa ... down -v --remove-orphans` y `docker volume rm inktoyqa` (ver deploy/production/README.md, seccion QA local).
# Uso: qa-prepare.sh --work DIR --manifest release-manifest.json
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; prod="$here/.."
work=""; manifest=""
while [ $# -gt 0 ]; do case "$1" in --work) work="$2"; shift 2 ;; --manifest) manifest="$2"; shift 2 ;; *) echo "QA_ERROR: argumento" >&2; exit 2 ;; esac; done
[ -n "$work" ] && [ -f "$manifest" ] || { echo "QA_ERROR: --work y --manifest son obligatorios" >&2; exit 2; }
[ ! -e "$work/secrets" ] || { echo "QA_ERROR: $work/secrets ya existe (no se sobrescribe)" >&2; exit 2; }
export MSYS_NO_PATHCONV=1
VOL=inktoyqa; VMROOT="/var/lib/docker/volumes/$VOL/_data"
img() { sed -n "s/.*\"$1\": *{[^}]*\"id\": *\"\(sha256:[0-9a-f]\{64\}\)\".*/\1/p" "$manifest" | head -1; }
BACKEND="$(img backend)"; FRONTEND="$(img frontend)"; POSTGRES="$(img postgres)"
[ -n "$BACKEND" ] && [ -n "$FRONTEND" ] && [ -n "$POSTGRES" ] || { echo "QA_ERROR: manifiesto sin ids de imagen" >&2; exit 2; }
mkdir -p "$work/offline" "$work/secrets/pg-tls" "$work/secrets/nginx-tls"
umask 077
rnd() { openssl rand -base64 33 | tr -d '\r\n=' | tr '+/' '-_'; }   # el openssl de Windows emite CRLF
for s in pg_bootstrap_password web_db_password migrator_db_password; do printf '%s' "$(rnd)" > "$work/secrets/$s"; done
printf '%s' "$(openssl rand -base64 32 | tr -d '\r\n')" > "$work/secrets/auth_throttle_key"
printf '[global]\nrepo1-cipher-pass=%s\n' "$(rnd)" > "$work/secrets/pgbackrest-secrets.conf"
bash "$here/../scripts/make-internal-pki.sh" --out "$work/secrets" --ca-key-out "$work/offline/ca.key" --nginx-host erp-qa.localhost --days 30 >/dev/null
bash "$here/../scripts/provision-config.sh" --config "$work/config" --data "$work/data" --secrets "$work/secrets" --server-name erp-qa.localhost \
  --environment preprod --s3-endpoint qa.invalid --s3-region qa --s3-bucket qa --no-chown >/dev/null
# Repositorio pgBackRest LOCAL (solo QA): se sustituyen las lineas del almacenamiento S3 por un directorio.
sed -i -e '/^repo1-s3-/d' -e 's#^repo1-type=s3#repo1-type=posix#' -e 's#^repo1-path=.*#repo1-path=/qa-repo#' -e '/^repo1-storage-verify-tls/d' "$work/config/postgres/pgbackrest.conf"
cat > "$work/inktoy.env" <<ENV
INKTOY_DATA_DIR=$VMROOT/data
INKTOY_CONFIG_DIR=$VMROOT/config
INKTOY_SECRETS_DIR=$VMROOT/secrets
INKTOY_BACKEND_IMAGE=$BACKEND
INKTOY_FRONTEND_IMAGE=$FRONTEND
INKTOY_POSTGRES_IMAGE=$POSTGRES
APP_DEPLOYMENT_PROFILE=preprod
AUTH_ENVIRONMENT=preprod
ERP_PUBLIC_ORIGIN=https://erp-qa.localhost:18443
INKTOY_PRIVATE_BIND_IP=127.0.0.1
INKTOY_HTTP_PORT=18080
INKTOY_HTTPS_PORT=18443
PG_MAINTENANCE_PORT=15432
ENV
docker volume rm -f $VOL >/dev/null 2>&1 || true
docker volume create $VOL >/dev/null
# Carga en el volumen (como root) y aplicacion de la matriz de permisos reales. `--user root` es explicito: la imagen de PostgreSQL ya no arranca
# como root (USER postgres, sin gosu); solo este cargador de QA necesita root para chown/chmod.
docker run --rm --user root -v $VOL:/v -v "$work":/src:ro -v "$prod/scripts/apply-secret-permissions.sh":/apply.sh:ro --entrypoint bash "$POSTGRES" -c '
  set -e; cp -a /src/config /src/secrets /v/; mkdir -p /v/data/postgres /v/data/repo
  chown 999:999 /v/data/postgres /v/data/repo; chmod 0700 /v/data/postgres /v/data/repo
  chmod -R go-w /v/config; bash /apply.sh --secrets /v/secrets'
echo "QA_PREPARE_OK work=$work volume=$VOL"
