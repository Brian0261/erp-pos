#!/usr/bin/env bash
# PREPROD-GATE-1 P6. Publica en Amazon CloudWatch las cifras que monitor.sh dejo en --metrics-file. UNA solicitud por pasada, saliente y por HTTPS.
#
# - No mide nada ni toca InkToy: si AWS, la red o la credencial fallan, termina con un motivo y la siguiente pasada es el reintento. Sin cola ni bucles.
# - Solo salen diez nombres fijos y numeros (lista cerrada `units`): un archivo con cualquier otra cosa no se envia. Sin dimensiones: el entorno va en
#   el espacio de nombres (InkToy/preprod), que es lo que limita la identidad de IAM (aws/iam-monitor-policy.json).
# - LATIDO: ChecksInCrit se envia siempre que monitor.sh termino. Una muestra vieja NO se envia: repetirla ocultaria un monitor parado. La alarma de
#   esa metrica trata los datos ausentes como fallo (aws/alarms.json) y cubre VPS caido, monitor parado, red, credencial y este script.
# - Firma SigV4 de curl (ya lo usa monitor.sh): sin SDK, AWS CLI ni agente. La credencial llega a curl por la entrada estandar, nunca en la linea de
#   ordenes, y no se imprime; de los errores de AWS solo se muestra el codigo (el mensaje lleva cuenta y usuario).
# Uso: publish-metrics.sh --metrics-file F --credentials-file F --region R --namespace InkToy/ENTORNO --state-dir DIR
# Salida: METRICS_PUBLISHED (0), METRICS_SKIPPED (0, limite de frecuencia) o METRICS_NOT_PUBLISHED reason=... (1). Argumentos: 2.
set -Eeuo pipefail
file=""; cred=""; region=""; ns=""; state=""
while [ $# -gt 0 ]; do case "$1" in --metrics-file) file="$2"; shift 2 ;; --credentials-file) cred="$2"; shift 2 ;; --region) region="$2"; shift 2 ;;
  --namespace) ns="$2"; shift 2 ;; --state-dir) state="$2"; shift 2 ;; *) echo "METRICS_ERROR: argumento" >&2; exit 2 ;; esac; done
[[ "$region" =~ ^[a-z]{2}(-[a-z]+)+-[0-9]$ ]] || { echo "METRICS_ERROR: --region invalida" >&2; exit 2; }
[[ "$ns" =~ ^InkToy/(preprod|production)$ ]] || { echo "METRICS_ERROR: --namespace invalido" >&2; exit 2; }
[ -n "$file" ] && [ -n "$cred" ] && [ -d "$state" ] || { echo "METRICS_ERROR: faltan --metrics-file, --credentials-file o --state-dir" >&2; exit 2; }
max_age=90       # segundos: monitor.sh corre cada minuto
min_interval=30  # segundos entre envios: como mucho ~89 000 solicitudes al mes, lejos del millon incluido
declare -A units=([ChecksInCrit]=Count [CpuUsedPercent]=Percent [MemoryAvailablePercent]=Percent [DiskUsedPercent]=Percent [UnhealthyServices]=Count
  [UnprotectedWalSeconds]=Seconds [PgWalMegabytes]=Megabytes [BackupAgeSeconds]=Seconds [FullBackupAgeSeconds]=Seconds [TlsCertDaysLeft]=Count)
stop() { echo "METRICS_NOT_PUBLISHED reason=$1" >&2; exit 1; }

[ -r "$file" ] || stop NO_METRICS
declare -A sample=(); collected=""
while IFS='=' read -r name value || [ -n "$name" ]; do
  [[ "$value" =~ ^[0-9]{1,12}$ ]] || stop INVALID_METRICS
  if [ "$name" = collected_at ] && [ -z "$collected" ]; then collected="$value"
  elif [ -n "$name" ] && [ -n "${units[$name]:-}" ] && [ -z "${sample[$name]:-}" ]; then sample[$name]="$value"
  else stop INVALID_METRICS; fi
done < "$file"
[ -n "$collected" ] && [ -n "${sample[ChecksInCrit]:-}" ] || stop INVALID_METRICS
now="$(date +%s)"; age=$((now - collected))
[ "$age" -ge -5 ] && [ "$age" -le "$max_age" ] || stop "STALE age=${age}s"

last="$(cat "$state/last" 2>/dev/null || true)"
if [[ "$last" =~ ^[0-9]{1,12}$ ]] && [ "$now" -ge "$last" ] && [ $((now - last)) -lt "$min_interval" ]; then echo "METRICS_SKIPPED reason=RATE_LIMIT"; exit 0; fi

# Dos lineas: access_key_id=... y secret_access_key=...
key="$(sed -n 's/^access_key_id=//p' "$cred" 2>/dev/null | tr -d '\r')" || stop CREDENTIALS_UNREADABLE
secret="$(sed -n 's/^secret_access_key=//p' "$cred" 2>/dev/null | tr -d '\r')" || stop CREDENTIALS_UNREADABLE
[[ "$key" =~ ^AKIA[A-Z0-9]{16}$ && "$secret" =~ ^[A-Za-z0-9/+]{40}$ ]] || stop CREDENTIALS_FORMAT

stamp="$(date -u -d "@$collected" +%Y-%m-%dT%H%%3A%M%%3A%SZ)"; body="Action=PutMetricData&Version=2010-08-01&Namespace=${ns/\//%2F}"; n=0; absent=""
for name in $(printf '%s\n' "${!units[@]}" | sort); do
  if [ -z "${sample[$name]:-}" ]; then absent="$absent,$name"; continue; fi
  n=$((n + 1)); m="MetricData.member.$n"
  body="$body&$m.MetricName=$name&$m.Value=${sample[$name]}&$m.Unit=${units[$name]}&$m.Timestamp=$stamp"
done

reply="$(mktemp)"; trap 'rm -f "$reply"' EXIT
echo "$now" > "$state/last"
rc=0
# --ipv4: la politica de IAM solo admite la IPv4 fija del VPS. -q: sin .curlrc. Sin reintentos ni redirecciones.
http="$(printf 'user = "%s:%s"\n' "$key" "$secret" | curl -q --config - --silent --ipv4 --proto '=https' --tlsv1.2 --connect-timeout 5 --max-time 10 \
  --max-filesize 65536 --aws-sigv4 "aws:amz:$region:monitoring" --data "$body" --output "$reply" --write-out '%{http_code}' \
  "https://monitoring.$region.amazonaws.com/")" || rc=$?
case "$rc" in
  0) ;;
  28) stop TIMEOUT ;;
  5|6|7) stop "NETWORK curl=$rc" ;;
  35|60) stop "TLS curl=$rc" ;;
  *) stop "CURL curl=$rc" ;;
esac
if [ "$http" != 200 ]; then
  code="$(grep -oE -m1 '<Code>[A-Za-z.]{1,60}</Code>' "$reply" | head -1 | sed -E 's#</?Code>##g' || true)"; stop "HTTP_$http code=${code:-none}"
fi
echo "METRICS_PUBLISHED count=$n absent=${absent#,}"
