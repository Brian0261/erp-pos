#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Verificaciones operativas del host (sin Prometheus ni Grafana). Pensado para un temporizador de systemd cada minuto.
# Salida: una linea por comprobacion `OK|WARN|CRIT nombre valor [detalle]`. Codigo de salida: 0 todo OK/WARN, 1 hay CRIT.
#
# Metricas (--metrics-file): al terminar deja un archivo con las DIEZ cifras que publica scripts/publish-metrics.sh. Este script no habla con AWS:
# que CloudWatch falle no lo retrasa ni lo cambia. Regla: una lectura imposible es CRIT y su metrica se OMITE; nunca se escribe un 0 inventado,
# que se leeria como sano. Si el script muere o se queda colgado el archivo no se actualiza y el publicador no envia nada: la ausencia de datos avisa.
# Latido EXTERNO alternativo (dead-man switch, sin AWS): solo si NO hay CRIT se llama a --heartbeat-url.
#
# WAL protegido FUERA del VPS: no se confia solo en `pg_stat_archiver` (lo que PostgreSQL CREE haber archivado). `repo_wal_gap` compara el
# segmento WAL actual con el ULTIMO que contiene el REPOSITORIO externo (`pgbackrest info`). Con actividad continua el hueco sano es SIEMPRE de 1
# segmento (el que se esta escribiendo), asi que el tiempo no se cuenta desde que hay hueco sino desde que se vio el segmento sin proteger mas antiguo.
# Uso: monitor.sh --env-file F --profile-file F [--state-dir DIR] [--metrics-file FILE] [--heartbeat-url URL | --heartbeat-url-file FILE]
#                 [--tls-cert FILE]... [--tls-served]
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; envf=""; proff=""; state="/var/lib/inktoy-monitor"; hb=""; certs=(); served=0; out=""
while [ $# -gt 0 ]; do case "$1" in --env-file) envf="$2"; shift 2 ;; --profile-file) proff="$2"; shift 2 ;; --state-dir) state="$2"; shift 2 ;;
  --heartbeat-url) hb="$2"; shift 2 ;; --heartbeat-url-file) hb="$(tr -d '\r\n' < "$2")"; shift 2 ;; --tls-cert) certs+=("$2"); shift 2 ;;
  --tls-served) served=1; shift ;; --metrics-file) out="$2"; shift 2 ;; *) echo "MONITOR_ERROR: argumento" >&2; exit 2 ;; esac; done
. "$here/lib.sh"
envval() { grep -E "^$1=" "$envf" | tail -1 | cut -d= -f2-; }
mkdir -p "$state"; crit=0; metrics=()
emit() { echo "$1 $2 $3 ${4:-}"; [ "$1" = CRIT ] && crit=$((crit + 1)); return 0; }
metric() { metrics+=("$1=$2"); }
num() { [[ "$1" =~ ^[0-9]+$ ]]; }
level() { # valor warn crit sentido(high|low)
  awk -v v="$1" -v w="$2" -v c="$3" -v d="$4" 'BEGIN{ if(d=="high"){ print (v>=c)?"CRIT":((v>=w)?"WARN":"OK") } else { print (v<=c)?"CRIT":((v<=w)?"WARN":"OK") } }'
}
measure() { # metrica comprobacion valor warn crit sentido [detalle]
  if num "$3"; then emit "$(level "$3" "$4" "$5" "$6")" "$2" "$3" "${7:-}"; metric "$1" "$3"; else emit CRIT "$2" unavailable "(no se pudo medir)"; fi
}

data="$(envval INKTOY_DATA_DIR)"; disk=0
for mount in "$data" /; do
  pct="$(df -P "$mount" 2>/dev/null | awk 'NR==2{gsub("%","",$5); print $5}')" || pct=""
  if num "$pct"; then emit "$(level "$pct" 70 85 high)" "disk_used_pct:$mount" "$pct"; [ "$disk" = none ] || [ "$pct" -le "$disk" ] || disk="$pct"
  else emit CRIT "disk_used_pct:$mount" unavailable; disk=none; fi
done
[ "$disk" = none ] || metric DiskUsedPercent "$disk"
avail="$(awk '/MemAvailable/{a=$2} /MemTotal/{t=$2} END{printf "%d", a*100/t}' /proc/meminfo)"; measure MemoryAvailablePercent mem_available_pct "$avail" 15 8 low
swap_mb="$(awk '/SwapTotal/{t=$2} /SwapFree/{f=$2} END{printf "%d", (t-f)/1024}' /proc/meminfo)"; emit "$(level "$swap_mb" 128 512 high)" swap_used_mb "$swap_mb" "(el swap es colchon, no RAM)"
# CPU media desde la pasada anterior (sin esperas). Incluye `steal`: lo que retiene el hipervisor tampoco esta disponible. Aqui es como mucho WARN: un
# pico de un minuto (copia, arranque) es normal; la persistencia la juzga la alarma. Sin pasada previa util (arranque) no hay valor, y no es un fallo.
read -r _ c_user c_nice c_sys c_idle c_wait c_irq c_soft c_steal _ < /proc/stat
busy=$((c_user + c_nice + c_sys + c_irq + c_soft + c_steal)); total=$((busy + c_idle + c_wait)); p_busy=""; p_total=""; p_steal=""
[ ! -f "$state/cpu" ] || read -r p_busy p_total p_steal < "$state/cpu" || true
echo "$busy $total $c_steal" > "$state/cpu"
if num "$p_busy" && num "$p_total" && num "$p_steal" && [ "$total" -gt "$p_total" ] && [ "$busy" -ge "$p_busy" ]; then
  cpu=$((100 * (busy - p_busy) / (total - p_total))); metric CpuUsedPercent "$cpu"
  [ "$cpu" -ge 90 ] && lvl=WARN || lvl=OK; emit "$lvl" cpu_used_pct "$cpu" "(retenido por el hipervisor: $((100 * (c_steal - p_steal) / (total - p_total)))%)"
else emit OK cpu_used_pct pending "(primera pasada: hace falta una anterior)"; fi
# H-17: las cadenas del firewall deben seguir enganchadas (INPUT, DOCKER-USER, IPv6). Misma definicion que usa Docker como puerta de arranque
# (inktoy-firewall.sh check). Si la unidad fallo, alguien vacio o reordeno las reglas, el filtrado se pierde sin ningun otro sintoma.
fw_out="$("$here/../firewall/inktoy-firewall.sh" check 2>&1)" && emit OK firewall_hooked yes || emit CRIT firewall_hooked no "$(tr '\n' ' ' <<< "$fw_out" | cut -c1-240)"
sick=0
for svc in postgres backend frontend; do
  st="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$(dc ps -q "$svc" 2>/dev/null | head -1)" 2>/dev/null || echo missing)"
  [ "$st" = healthy ] && emit OK "container:$svc" "$st" || { emit CRIT "container:$svc" "$(tr -d '\n' <<< "$st")"; sick=$((sick + 1)); }
done
metric UnhealthyServices "$sick"
pgq() { dc exec -T postgres psql -qAt --no-psqlrc -U inktoy_bootstrap -d inktoy -c "$1" 2>/dev/null; }
wal_mb="$(dc exec -T postgres sh -c 'du -sm /var/lib/postgresql/data/pgdata/pg_wal | cut -f1' 2>/dev/null || true)"; measure PgWalMegabytes pg_wal_mb "$wal_mb" 1500 3000 high "(crece si falla el archivado)"
arch="$(pgq "SELECT failed_count || '|' || coalesce(extract(epoch FROM (now()-last_archived_time))::int, -1) || '|' || (last_failed_time IS NOT NULL AND (last_archived_time IS NULL OR last_failed_time > last_archived_time))::int FROM pg_stat_archiver" || true)"
IFS='|' read -r failed age failing <<< "${arch:-||}"
# (texto || booleano) daria 'true'/'false': se usa ::int y se compara con 1.
case "$failing" in
  0) emit OK pg_archiver_failing "$failed" "ultimo archivado hace ${age}s (referencia, no prueba de proteccion)" ;;
  1) emit CRIT pg_archiver_failing "$failed" ;;
  *) emit CRIT pg_archiver_failing unavailable "(PostgreSQL no respondio a la consulta)" ;;
esac
# Con limite: un destino de copias que no responde no debe dejar sin medir todo lo demas. La consulta al repositorio va ANTES que el segmento actual.
info="$(dc exec -T -u postgres postgres timeout 20 pgbackrest --stanza=inktoy --output=json info 2>/dev/null || true)"
cur="$(pgq "SELECT pg_walfile_name(pg_current_wal_lsn())" || true)"
walinfo="$(INFO="$info" CUR="$cur" STATE="$state/wal.json" python3 - <<'PY'
import json, os, re, time
def seg(n): return int(n[8:16], 16) * 256 + int(n[16:24], 16)
name = re.compile(r"[0-9A-F]{24}").fullmatch
now, path = int(time.time()), os.environ["STATE"]
try:
    # Sin conexion con el repositorio pgBackRest termina en 0 y responde listas vacias: solo lo dice el estado 99 (comprobado con 2.60.2).
    st = json.loads(os.environ["INFO"])[0]; repo = "unavailable" if (st.get("status") or {}).get("code") == 99 else "ok"
    top = (st.get("archive") or [{}])[-1].get("max") or ""
    ended = [(b["type"], b["timestamp"]["stop"]) for b in st.get("backup") or []]
except Exception:
    repo, top, ended = "unavailable", "", []
cur = os.environ["CUR"].strip()
try:
    saved = json.load(open(path)); known, seen = saved["max"], [(int(t), n) for t, n in saved["seen"] if name(n)]
except Exception:
    known, seen = "", []
# `seen`: cuando se vio por primera vez cada segmento que aun no consta en el repositorio. Si el repositorio no responde vale el ultimo maximo conocido:
# el tiempo sigue corriendo, porque lo no verificado no esta acreditado. Los nombres (linea de tiempo + posicion) se ordenan como texto.
if name(top): known = top
if name(cur) and (not seen or seen[-1][1] != cur): seen.append((now, cur))
seen = [s for s in seen if s[1] > known]
if len(seen) > 2000: seen = seen[:1] + seen[-1999:]
with open(path + ".new", "w") as f: json.dump({"max": known, "seen": seen}, f)
os.replace(path + ".new", path)
age = max(0, now - seen[0][0]) if seen else (0 if name(cur) else "none")
gap = "none" if repo != "ok" or not name(cur) or not name(top) else seg(cur) - seg(top) if cur[:8] == top[:8] else len(seen)
full = [s for k, s in ended if k == "full"]
print(repo, gap, age, max(0, now - ended[-1][1]) if ended else "none", max(0, now - full[-1]) if full else "none")
PY
)"
read -r repo gap gap_s back_age full_age <<< "$walinfo"
if [ "$repo" != ok ]; then emit CRIT repo_wal_gap unavailable "(no se pudo consultar el repositorio externo; sin verificar desde hace ${gap_s}s)"
elif [ "$gap" = none ]; then emit CRIT repo_wal_gap unknown "(sin segmento actual o repositorio sin WAL)"
elif [ "$gap" -lt 0 ]; then emit CRIT repo_wal_gap "$gap" "(el repositorio va por delante de la base: servidor restaurado de una copia antigua?)"
elif [ "$gap" -ge 2 ] || [ "$gap_s" -gt 240 ]; then emit CRIT repo_wal_gap "$gap" "segmentos sin proteger fuera del VPS desde hace ${gap_s}s"
else emit OK repo_wal_gap "$gap" "(${gap_s}s)"; fi
if num "$gap_s"; then metric UnprotectedWalSeconds "$gap_s"; fi
measure BackupAgeSeconds last_backup_age_s "$back_age" 93600 176400 high
measure FullBackupAgeSeconds last_full_backup_age_s "$full_age" 691200 1209600 high
# Certificados: cuenta el que caduque ANTES. Con --tls-served se mira tambien el que Nginx SIRVE: una renovacion sin recarga deja el archivo nuevo y el
# servicio con el viejo. Umbrales (runbook 8): se renueva con un tercio de vida por delante: 30, 21 o 15 dias con certificados de 90, 64 y 45.
days_left() { # lee un certificado PEM por la entrada
  local end; end="$(openssl x509 -noout -enddate 2>/dev/null | cut -d= -f2)" || return 1
  [ -n "$end" ] && end="$(date -d "$end" +%s 2>/dev/null)" || return 1
  end=$(((end - $(date +%s)) / 86400)); echo "$((end > 0 ? end : 0))"
}
served_cert() {
  local host; host="$(envval ERP_PUBLIC_ORIGIN | sed -E 's#^https://##; s#:[0-9]+$##')"
  timeout 5 openssl s_client -connect "$(envval INKTOY_PRIVATE_BIND_IP):$(envval INKTOY_HTTPS_PORT || echo 443)" -servername "$host" < /dev/null 2>/dev/null
}
if [ "${#certs[@]}" -gt 0 ] || [ "$served" -eq 1 ]; then
  tls=none; tls_bad=""; tls_from=""
  note_cert() { if num "$2"; then { [ "$tls" = none ] || [ "$2" -lt "$tls" ]; } && { tls="$2"; tls_from="$1"; } || true; else tls_bad="$tls_bad $1"; fi; }
  for cert in ${certs[@]+"${certs[@]}"}; do note_cert "$cert" "$(days_left < "$cert" 2>/dev/null || true)"; done 2>/dev/null
  [ "$served" -eq 0 ] || note_cert servido "$(served_cert | days_left || true)"
  [ -z "$tls_bad" ] || emit CRIT tls_cert_unreadable "$(wc -w <<< "$tls_bad")" "(${tls_bad# })"
  if [ "$tls" != none ]; then measure TlsCertDaysLeft tls_cert_days_left "$tls" 14 10 low "($tls_from)"; fi
fi
ntp="$(timedatectl show -p NTPSynchronized --value 2>/dev/null || echo unknown)"; [ "$ntp" = yes ] && emit OK ntp_synchronized yes || emit WARN ntp_synchronized "$ntp"
if [ -n "$out" ]; then # al final y de una vez: nunca un archivo a medias
  { echo "collected_at=$(date +%s)"; echo "ChecksInCrit=$crit"; printf '%s\n' "${metrics[@]}"; } > "$out.new"; chmod 0644 "$out.new"; mv -f "$out.new" "$out"
fi
if [ "$crit" -eq 0 ] && [ -n "$hb" ]; then curl -fsS -m 10 --retry 2 -o /dev/null "$hb" || echo "WARN heartbeat_failed"; fi
[ "$crit" -eq 0 ]
