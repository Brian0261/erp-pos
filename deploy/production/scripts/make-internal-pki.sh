#!/usr/bin/env bash
# PREPROD-GATE-1 P1. PKI PRIVADA del despliegue: una CA propia y el certificado de servidor de PostgreSQL (verify-full). Opcionalmente
# emite el certificado de Nginx con la misma CA (opcion de CA privada, o certificados SINTETICOS para ensayos aislados).
#
# La CLAVE DE LA CA se escribe en --ca-key-out (fuera de INKTOY_SECRETS_DIR) y debe guardarse OFFLINE: el servidor solo conserva el
# certificado publico de la CA. validate-config.sh rechaza una ca.key en el servidor.
# Uso: make-internal-pki.sh --out SECRETS_DIR --ca-key-out FILE [--nginx-host HOST] [--days 825] [--pg-owner-uid 999]
set -Eeuo pipefail
out=""; cakey_out=""; nginx_host=""; days=825; owner_uid=""
while [ $# -gt 0 ]; do
  case "$1" in
    --out) out="$2"; shift 2 ;; --ca-key-out) cakey_out="$2"; shift 2 ;; --nginx-host) nginx_host="$2"; shift 2 ;;
    --days) days="$2"; shift 2 ;; --pg-owner-uid) owner_uid="$2"; shift 2 ;;
    *) echo "PKI_ERROR: argumento desconocido" >&2; exit 2 ;;
  esac
done
[ -n "$out" ] && [ -n "$cakey_out" ] || { echo "PKI_ERROR: --out y --ca-key-out son obligatorios" >&2; exit 2; }
[ ! -e "$cakey_out" ] || { echo "PKI_ERROR: --ca-key-out ya existe (no se sobrescribe)" >&2; exit 2; }
umask 077
mkdir -p "$out/pg-tls" "$out/nginx-tls"
work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
# Solo estaciones Windows (Git Bash): el openssl nativo no entiende rutas /tmp de MSYS. En Linux no hace nada.
if command -v cygpath >/dev/null 2>&1; then work_native="$(cygpath -m "$work")"; else work_native="$work"; fi
MSYS_NO_PATHCONV=1 openssl ecparam -name prime256v1 -genkey -noout -out "$cakey_out" 2>/dev/null
MSYS_NO_PATHCONV=1 openssl req -x509 -new -key "$cakey_out" -sha256 -days 3650 -subj "/CN=InkToy private CA ($(date -u +%Y%m%d))" \
  -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" -out "$out/pg-tls/ca.crt"
issue() { # nombre cn sans destino-crt destino-key
  local name="$1" cn="$2" sans="$3" crt="$4" key="$5"
  MSYS_NO_PATHCONV=1 openssl ecparam -name prime256v1 -genkey -noout -out "$key" 2>/dev/null
  MSYS_NO_PATHCONV=1 openssl req -new -key "$key" -subj "/CN=$cn" -out "$work_native/$name.csr"
  printf 'basicConstraints=CA:FALSE\nkeyUsage=critical,digitalSignature\nextendedKeyUsage=serverAuth\nsubjectAltName=%s\n' "$sans" > "$work_native/$name.ext"
  MSYS_NO_PATHCONV=1 openssl x509 -req -in "$work_native/$name.csr" -CA "$out/pg-tls/ca.crt" -CAkey "$cakey_out" -CAcreateserial -CAserial "$work_native/ca.srl" \
    -days "$days" -sha256 -extfile "$work_native/$name.ext" -out "$crt" 2>/dev/null
}
issue pg postgres "DNS:postgres,DNS:localhost,IP:127.0.0.1" "$out/pg-tls/server.crt" "$out/pg-tls/server.key"
if [ -n "$nginx_host" ]; then
  issue nginx "$nginx_host" "DNS:$nginx_host" "$out/nginx-tls/fullchain.pem" "$out/nginx-tls/privkey.pem"
  cat "$out/pg-tls/ca.crt" >> "$out/nginx-tls/fullchain.pem"
fi
chmod 0644 "$out/pg-tls/ca.crt" "$out/pg-tls/server.crt"; chmod 0600 "$out/pg-tls/server.key"
[ -f "$out/nginx-tls/privkey.pem" ] && chmod 0640 "$out/nginx-tls/privkey.pem"
if [ -n "$owner_uid" ]; then chown "$owner_uid:$owner_uid" "$out/pg-tls/server.key" 2>/dev/null || echo "PKI_WARN: no se pudo asignar el propietario de server.key (ejecute como root en el VPS)" >&2; fi
echo "PKI_OK ca=$out/pg-tls/ca.crt ca_key=$cakey_out (guardela OFFLINE)"
