#!/usr/bin/env bash
# PREPROD-GATE-1 P6. Rellena las plantillas de este directorio con los datos del despliegue. NO habla con AWS ni crea nada: deja en --out los JSON que
# usa quien administra la cuenta (runbook 6.2 y PREPROD_BLOCK4_EXECUTION.md). Ningun dato es secreto, pero --out queda FUERA del repositorio.
# Uso: render.sh --environment preprod|production --region R --account-id 123456789012 --bucket NOMBRE --vps-ipv4 IP --out DIR
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; envname=""; region=""; account=""; bucket=""; ip=""; out=""
while [ $# -gt 0 ]; do case "$1" in --environment) envname="$2"; shift 2 ;; --region) region="$2"; shift 2 ;; --account-id) account="$2"; shift 2 ;;
  --bucket) bucket="$2"; shift 2 ;; --vps-ipv4) ip="$2"; shift 2 ;; --out) out="$2"; shift 2 ;; *) echo "RENDER_ERROR: argumento" >&2; exit 2 ;; esac; done
bad() { echo "RENDER_ERROR: $1" >&2; exit 2; }
[[ "$envname" =~ ^(preprod|production)$ ]] || bad "--environment invalido"
[[ "$region" =~ ^[a-z]{2}(-[a-z]+)+-[0-9]$ ]] || bad "--region invalida"
[[ "$account" =~ ^[0-9]{12}$ ]] || bad "--account-id invalido"
# Sin puntos: con ellos falla el certificado TLS del bucket en modo host.
[[ "$bucket" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || bad "--bucket invalido"
octet='(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])'
[[ "$ip" =~ ^$octet\.$octet\.$octet\.$octet$ ]] || bad "--vps-ipv4 invalida"
# Una direccion privada (la del tunel, por ejemplo) dejaria fuera al propio VPS: AWS ve la publica.
[[ ! "$ip" =~ ^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2[0-9]|3[01]))\. ]] || bad "--vps-ipv4 debe ser la direccion publica"
[ -n "$out" ] && { [ ! -e "$out" ] || [ -z "$(ls -A "$out")" ]; } || bad "--out es obligatorio y debe estar vacio"
root="$(cd "$here/../../.." && pwd)"
mkdir -p "$out"; case "$(cd "$out" && pwd)/" in "$root"/*) rmdir "$out"; bad "--out debe quedar fuera del repositorio" ;; esac
for f in "$here"/*.json; do
  sed -e "s#@ENVIRONMENT@#$envname#g" -e "s#@REGION@#$region#g" -e "s#@ACCOUNT_ID@#$account#g" -e "s#@BUCKET@#$bucket#g" -e "s#@VPS_IPV4@#$ip#g" "$f" > "$out/$(basename "$f")"
done
! grep -lE '@[A-Z0-9_]+@' "$out"/*.json || bad "quedan marcadores sin rellenar"
echo "RENDER_OK out=$out"
