#!/usr/bin/env bash
# PREPROD-GATE-1. Comprueba con solicitudes REALES que una identidad de maquina puede lo que debe y NO puede lo demas (PREPROD_AWS_PROCEDURE.md).
#
# - DENEGADO solo vale si AWS responde 403 con el codigo AccessDenied. Una clave erronea, desactivada o mal copiada tambien da 403, con otro codigo: eso
#   no prueba nada y es FALLO. Igual que un 404, un 400 o un corte de red.
# - No cambia permisos ni configuracion. La identidad `backup` crea un objeto de prueba de pocos bytes en <prefijo>/permisos/ y lo borra: con retencion
#   activa queda una version protegida hasta que venza (es justo lo que se comprueba). `recovery` y `monitor` no dejan nada.
# - La credencial llega a curl por la entrada estandar, nunca en la linea de ordenes, y no se imprime. Admite los dos archivos que ya existen en el VPS:
#   cloudwatch-credentials (access_key_id= / secret_access_key=) y pgbackrest-secrets.conf (repo1-s3-key= / repo1-s3-key-secret=).
# Donde: `backup` y `monitor`, EN el VPS (su politica solo admite esa IPv4); `recovery`, fuera de el.
# Uso: verify-permissions.sh --identity backup|recovery|monitor --credentials-file F --region R --bucket B --environment preprod|production
set -Eeuo pipefail
who=""; cred=""; region=""; bucket=""; envname=""
while [ $# -gt 0 ]; do case "$1" in --identity) who="$2"; shift 2 ;; --credentials-file) cred="$2"; shift 2 ;; --region) region="$2"; shift 2 ;;
  --bucket) bucket="$2"; shift 2 ;; --environment) envname="$2"; shift 2 ;; *) echo "PERMISSIONS_ERROR: argumento" >&2; exit 2 ;; esac; done
[[ "$who" =~ ^(backup|recovery|monitor)$ && "$envname" =~ ^(preprod|production)$ && "$region" =~ ^[a-z]{2}(-[a-z]+)+-[0-9]$ && "$bucket" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] \
  || { echo "PERMISSIONS_ERROR: --identity, --environment, --region o --bucket invalidos" >&2; exit 2; }
key="$(sed -nE 's/^(access_key_id|repo1-s3-key)=//p' "$cred" 2>/dev/null | tr -d '\r')" || key=""
secret="$(sed -nE 's/^(secret_access_key|repo1-s3-key-secret)=//p' "$cred" 2>/dev/null | tr -d '\r')" || secret=""
[[ "$key" =~ ^AKIA[A-Z0-9]{16}$ && "$secret" =~ ^[A-Za-z0-9/+]{40}$ ]] || { echo "PERMISSIONS_ERROR: credencial ausente o con formato invalido" >&2; exit 2; }

tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT; fail=0
s3="https://$bucket.s3.$region.amazonaws.com"; prefix="inktoy/$envname"
call() { # servicio metodo url [opciones de curl]: deja http y code
  local service="$1" method="$2" url="$3" rc=0; shift 3; : > "$tmp/body"; : > "$tmp/head"
  http="$(printf 'user = "%s:%s"\n' "$key" "$secret" | curl -q --config - --silent --ipv4 --proto '=https' --tlsv1.2 --connect-timeout 5 --max-time 20 \
    --aws-sigv4 "aws:amz:$region:$service" --request "$method" --output "$tmp/body" --dump-header "$tmp/head" --write-out '%{http_code}' "$@" "$url")" || rc=$?
  [ "$rc" -eq 0 ] || http="curl=$rc"
  code="$(grep -oE -m1 '<Code>[A-Za-z.]{1,60}</Code>' "$tmp/body" 2>/dev/null | head -1 | sed -E 's#</?Code>##g' || true)"
}
allow() { local what="$1"; shift; call "$@"; if [[ "$http" =~ ^20[0-9]$ ]]; then echo "OK    PERMITIDO $what"; else echo "FALLO PERMITIDO $what (http=$http code=${code:-none})"; fail=1; fi; }
deny() { local what="$1"; shift; call "$@"; if [ "$http" = 403 ] && [ "$code" = AccessDenied ]; then echo "OK    DENEGADO  $what"; else echo "FALLO DENEGADO  $what (http=$http code=${code:-none})"; fail=1; fi; }
# Escritura minima. Con retencion por defecto S3 exige Content-MD5, como hace pgBackRest.
printf 'inktoy' > "$tmp/probe"
put=(--data-binary "@$tmp/probe" --header "Content-MD5: $(openssl dgst -md5 -binary "$tmp/probe" | base64)" --header "Content-Type: application/octet-stream")

case "$who" in
  backup)
    obj="$s3/$prefix/permisos/prueba-$(date -u +%Y%m%dT%H%M%SZ)"
    allow "listar su bucket" s3 GET "$s3/?list-type=2&max-keys=1&prefix=${prefix//\//%2F}%2F"
    allow "escribir en su prefijo" s3 PUT "$obj" "${put[@]}"
    version="$(tr -d '\r' < "$tmp/head" | sed -nE 's/^x-amz-version-id: *([A-Za-z0-9._-]+)$/\1/Ip' | head -1)"
    [ -n "$version" ] && echo "OK    el bucket guarda versiones" || { echo "FALLO el bucket no devuelve version: versionado sin activar"; fail=1; version=desconocida; }
    allow "leer en su prefijo" s3 GET "$obj"
    allow "borrar sin indicar version (solo anade un marcador)" s3 DELETE "$obj"
    deny "borrar una version concreta" s3 DELETE "$obj?versionId=$version"
    deny "borrar esa version saltando la retencion" s3 DELETE "$obj?versionId=$version" --header "x-amz-bypass-governance-retention: true"
    deny "escribir fuera de su prefijo" s3 PUT "$s3/inktoy/permisos-fuera-de-prefijo" "${put[@]}"
    deny "listar versiones" s3 GET "$s3/?versions="
    deny "leer la proteccion del bucket" s3 GET "$s3/?object-lock=" ;;
  recovery)
    allow "listar el bucket" s3 GET "$s3/?list-type=2&max-keys=1&prefix=${prefix//\//%2F}%2F"
    allow "listar versiones" s3 GET "$s3/?max-keys=1&prefix=${prefix//\//%2F}%2F&versions="
    allow "leer el indice de WAL de pgBackRest" s3 GET "$s3/$prefix/archive/inktoy/archive.info"
    deny "escribir" s3 PUT "$s3/$prefix/permisos/recuperacion-no-debe-escribir" "${put[@]}"
    deny "borrar" s3 DELETE "$s3/$prefix/permisos/no-existe" ;;
  monitor)
    deny "listar el bucket de copias" s3 GET "$s3/?list-type=2&max-keys=1"
    deny "publicar en otro espacio de nombres" monitoring POST "https://monitoring.$region.amazonaws.com/" \
      --data "Action=PutMetricData&Version=2010-08-01&Namespace=InkToy%2Fpermisos&MetricData.member.1.MetricName=Prueba&MetricData.member.1.Value=0" ;;
esac
if [ "$fail" -eq 0 ]; then echo "PERMISSIONS_OK identity=$who"; else echo "PERMISSIONS_FAILED identity=$who"; exit 1; fi
