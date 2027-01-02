#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Validacion ESTATICA de la configuracion de despliegue ANTES de levantar nada (rechazo de configuracion
# incompleta o insegura). No imprime valores de secretos: solo codigos y nombres de variable/archivo. Codigos de salida: 0 PASS, 1 FAIL.
#
# Uso: validate-config.sh --config DIR --secrets DIR --env FILE [--allow-placeholders]
set -Eeuo pipefail
config=""; secrets=""; envfile=""; allow_placeholders=0
while [ $# -gt 0 ]; do
  case "$1" in
    --config) config="$2"; shift 2 ;; --secrets) secrets="$2"; shift 2 ;; --env) envfile="$2"; shift 2 ;;
    --allow-placeholders) allow_placeholders=1; shift ;;
    *) echo "VALIDATE_ERROR: argumento desconocido" >&2; exit 2 ;;
  esac
done
failures=0
fail() { echo "FAIL $1"; failures=$((failures + 1)); }
need_file() { [ -f "$1" ] || fail "FILE_MISSING:$2"; }
envval() { grep -E "^$1=" "$envfile" | tail -1 | cut -d= -f2-; }
# H-31: el certificado y su clave deben ser PAREJA (misma clave publica); si no, el servicio no arranca o rechaza la recarga. Se comprueba el PRIMER
# certificado del archivo, que es el que presentan Nginx y PostgreSQL. La clave no se imprime ni se guarda: solo se compara su parte publica. Una clave
# cifrada es invalida aqui (el servicio no puede pedir la frase). Ausentes o vacios: los informan need_file y *_EMPTY.
tls_pair() { # certificado clave prefijo
  local cert_pub="" key_pub=""
  [ -f "$1" ] && [ -f "$2" ] || return 0
  cert_pub="$(openssl x509 -inform PEM -in "$1" -noout -pubkey 2>/dev/null)" || fail "$3_CERT_INVALID"
  key_pub="$(openssl pkey -inform PEM -in "$2" -passin pass: -pubout 2>/dev/null </dev/null)" || fail "$3_KEY_INVALID"
  [ -z "$cert_pub" ] || [ -z "$key_pub" ] || [ "$cert_pub" = "$key_pub" ] || fail "$3_KEY_CERT_MISMATCH"
}

[ -f "$envfile" ] || { echo "FAIL ENV_FILE_MISSING"; exit 1; }
for v in INKTOY_DATA_DIR INKTOY_CONFIG_DIR INKTOY_SECRETS_DIR INKTOY_BACKEND_IMAGE INKTOY_FRONTEND_IMAGE INKTOY_POSTGRES_IMAGE \
         APP_DEPLOYMENT_PROFILE AUTH_ENVIRONMENT ERP_PUBLIC_ORIGIN INKTOY_PRIVATE_BIND_IP; do
  [ -n "$(envval $v)" ] || fail "ENV_MISSING:$v"
done
# Variables retiradas o que nunca deben estar en el archivo de entorno.
for banned in JWT_SECRET JWT_EXPIRATION CORS_ALLOWED_ORIGINS DB_PASSWORD AUTH_THROTTLE_KEY POSTGRES_PASSWORD DB_USER; do
  grep -qE "^${banned}=" "$envfile" && fail "ENV_FORBIDDEN:$banned"
done
# Imagenes: SOLO por identificador/digest, nunca por etiqueta movil.
for v in INKTOY_BACKEND_IMAGE INKTOY_FRONTEND_IMAGE INKTOY_POSTGRES_IMAGE; do
  val="$(envval $v)"
  [[ "$val" =~ ^(sha256:[0-9a-f]{64}|[^[:space:]]+@sha256:[0-9a-f]{64})$ ]] || fail "IMAGE_NOT_PINNED:$v"
  [[ "$val" =~ ^(.*@)?sha256:0{64}$ ]] && [ "$allow_placeholders" -eq 0 ] && fail "IMAGE_PLACEHOLDER:$v"
done
profile="$(envval APP_DEPLOYMENT_PROFILE)"
[[ "$profile" == "preprod" || "$profile" == "production" ]] || fail "PROFILE_NOT_PRODUCTIVE"
origin="$(envval ERP_PUBLIC_ORIGIN)"
[[ "$origin" =~ ^https://[a-z0-9.-]+(:[0-9]{1,5})?$ ]] || fail "ORIGIN_NOT_EXACT_HTTPS"
[[ "$origin" == *"*"* ]] && fail "ORIGIN_WILDCARD"
[ "$allow_placeholders" -eq 0 ] && [[ "$origin" == *".invalid"* || "$origin" == *"example"* ]] && fail "ORIGIN_PLACEHOLDER"
[[ "$(envval AUTH_ENVIRONMENT)" =~ ^[a-z0-9]{2,8}$ ]] || fail "AUTH_ENVIRONMENT_FORMAT"
bind="$(envval INKTOY_PRIVATE_BIND_IP)"
[[ "$bind" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]] || fail "BIND_IP_FORMAT"
[[ "$bind" == "0.0.0.0" ]] && fail "BIND_IP_ALL_INTERFACES"
[ "$allow_placeholders" -eq 0 ] && [[ "$bind" == 127.* ]] && fail "BIND_IP_LOOPBACK_ONLY_FOR_QA"

# Secretos: existen, no vacios, no legibles por otros, distintos entre si y sin marcadores de ejemplo.
declare -A seen=()
for s in pg_bootstrap_password web_db_password migrator_db_password auth_throttle_key; do
  f="$secrets/$s"
  if [ ! -s "$f" ]; then fail "SECRET_MISSING:$s"; continue; fi
  mode="$(stat -c '%a' "$f" 2>/dev/null || echo 000)"
  [[ "$mode" =~ ^[0-7][0-4]0$ ]] || fail "SECRET_MODE:$s"
  [ "$(wc -c < "$f")" -ge 32 ] || fail "SECRET_TOO_SHORT:$s"
  # Un CR o espacios dentro del secreto hacen que PostgreSQL (aprovisionado con tr -d '\r\n') y el backend (configtree solo recorta UN \n final)
  # vean contrasenas distintas: la autenticacion falla en el primer arranque. Un unico salto de linea final si se tolera.
  if LC_ALL=C grep -q $'\r' "$f" || [[ "$(cat "$f")" =~ [[:space:]] ]]; then fail "SECRET_HAS_CR_OR_WHITESPACE:$s"; fi
  grep -qiE 'example|changeme|password|erp_password|admin' "$f" && fail "SECRET_PLACEHOLDER:$s"
  h="$(sha256sum "$f" | cut -d' ' -f1)"
  [ -z "${seen[$h]:-}" ] || fail "SECRET_REUSED:$s=${seen[$h]}"
  seen[$h]="$s"
done
if [ -s "$secrets/auth_throttle_key" ]; then
  decoded="$(tr -d '\r\n' < "$secrets/auth_throttle_key" | tr '_-' '/+' | base64 -d 2>/dev/null | wc -c)"
  [ "$decoded" -ge 32 ] || fail "THROTTLE_KEY_LT_32_BYTES"
fi
need_file "$secrets/pgbackrest-secrets.conf" pgbackrest-secrets.conf
for t in pg-tls/ca.crt pg-tls/server.crt pg-tls/server.key nginx-tls/fullchain.pem nginx-tls/privkey.pem; do need_file "$secrets/$t" "$t"; done
[ -f "$secrets/pg-tls/server.key" ] && [[ "$(stat -c '%a' "$secrets/pg-tls/server.key")" =~ ^[46]00$ ]] || fail "PG_KEY_MODE"
# B4: Nginx corre como UID/GID 101 (sin root ni CAP_DAC_OVERRIDE): solo el propietario puede leer su clave. El contrato es EXACTO y es el que fija
# apply-secret-permissions.sh: propietario 101, grupo 101, modo 0400 (no un patron de modos: 0440/0640 darian lectura al grupo). La ausencia de la
# clave ya la rechaza need_file (FILE_MISSING); aqui se comprueba el resto solo si es un archivo regular (un enlace simbolico no pasa: su modo es 0777).
nginx_key="$secrets/nginx-tls/privkey.pem"
if [ -f "$nginx_key" ]; then
  [ -s "$nginx_key" ] || fail "NGINX_KEY_EMPTY"
  [ "$(stat -c '%u' "$nginx_key")" = 101 ] || fail "NGINX_KEY_OWNER"
  [ "$(stat -c '%g' "$nginx_key")" = 101 ] || fail "NGINX_KEY_GROUP"
  [ "$(stat -c '%a' "$nginx_key")" = 400 ] || fail "NGINX_KEY_MODE"
fi
if command -v openssl >/dev/null 2>&1; then
  [ -f "$nginx_key" ] && [ ! -s "$nginx_key" ] || tls_pair "$secrets/nginx-tls/fullchain.pem" "$nginx_key" NGINX
  tls_pair "$secrets/pg-tls/server.crt" "$secrets/pg-tls/server.key" PG
else fail "OPENSSL_MISSING"; fi
[ -f "$secrets/pg-tls/ca.key" ] && fail "CA_KEY_ON_SERVER"   # la clave de la CA privada se guarda OFFLINE, nunca en el servidor

# Configuracion de PostgreSQL y pgBackRest (politicas que no deben regresar).
for f in postgresql.conf pg_hba.conf pg_ident.conf pgbackrest.conf; do need_file "$config/postgres/$f" "postgres/$f"; done
need_file "$config/nginx/server-name.conf" nginx/server-name.conf
if [ -f "$config/postgres/pgbackrest.conf" ]; then
  grep -qE '^\s*archive-push-queue-max' "$config/postgres/pgbackrest.conf" && fail "PGBACKREST_QUEUE_MAX_DROPS_WAL"
  grep -qE '^\s*archive-async\s*=\s*y' "$config/postgres/pgbackrest.conf" && fail "PGBACKREST_ASYNC_NOT_APPROVED"
  grep -qE '^\s*repo1-cipher-type\s*=\s*aes-256-cbc' "$config/postgres/pgbackrest.conf" || fail "PGBACKREST_NOT_ENCRYPTED"
  grep -qE '^\s*repo1-storage-verify-tls\s*=\s*n' "$config/postgres/pgbackrest.conf" && fail "PGBACKREST_TLS_NOT_VERIFIED"
  grep -v '^[[:space:]]*#' "$config/postgres/pgbackrest.conf" | grep -q '@[A-Z0-9_]*@' && fail "PGBACKREST_UNRENDERED_PLACEHOLDER"
fi
if [ -f "$config/postgres/postgresql.conf" ]; then
  for k in "fsync = on" "synchronous_commit = on" "full_page_writes = on" "log_parameter_max_length = 0" "log_statement = 'none'" "ssl = on" "archive_mode = on"; do
    grep -qF "$k" "$config/postgres/postgresql.conf" || fail "POSTGRESQL_CONF_MISSING:${k%% *}"
  done
fi
if [ -f "$config/postgres/pg_hba.conf" ]; then
  grep -E '^host(nossl)?\s' "$config/postgres/pg_hba.conf" | grep -vq reject && fail "PG_HBA_PLAIN_HOST_ENTRY"
  grep -qE '\strust\s*$' "$config/postgres/pg_hba.conf" && fail "PG_HBA_TRUST"
fi
[ -f "$config/nginx/server-name.conf" ] && ! grep -qE '^server_name [a-z0-9.-]+;$' "$config/nginx/server-name.conf" && fail "SERVER_NAME_FORMAT"

if [ "$failures" -eq 0 ]; then echo "VALIDATE_CONFIG_RESULT: PASS"; exit 0; fi
echo "VALIDATE_CONFIG_RESULT: FAIL failures=$failures"; exit 1
