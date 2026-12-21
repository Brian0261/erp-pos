#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Verificaciones operativas del host (sin Prometheus ni Grafana). Pensado para un temporizador de systemd cada minuto.
# Salida: una linea por comprobacion `OK|WARN|CRIT nombre valor [detalle]`. Codigo de salida: 0 todo OK/WARN, 1 hay CRIT.
# Latido EXTERNO (dead-man switch): solo si NO hay CRIT se llama a --heartbeat-url; la ausencia de latidos avisa aunque el VPS este caido
# (un servicio externo de latidos con aviso por correo). Una alarma que depende solo del VPS no cubre la caida del VPS.
#
# WAL protegido FUERA del VPS: no se confia solo en `pg_stat_archiver` (lo que PostgreSQL CREE haber archivado). `repo_wal_gap` compara el
# segmento WAL actual con el ULTIMO segmento que el REPOSITORIO externo contiene (`pgbackrest info`); `repo_newest_wal_age_s` es la
# antiguedad del objeto WAL mas reciente en el repositorio. Con archive_timeout=60 s y actividad, el hueco sano es 0-1 segmento.
# Uso: monitor.sh --env-file F --profile-file F [--state-dir DIR] [--heartbeat-url URL | --heartbeat-url-file FILE] [--tls-cert FILE]
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; envf=""; proff=""; state="/var/lib/inktoy-monitor"; hb=""; cert=""
while [ $# -gt 0 ]; do case "$1" in --env-file) envf="$2"; shift 2 ;; --profile-file) proff="$2"; shift 2 ;; --state-dir) state="$2"; shift 2 ;;
  --heartbeat-url) hb="$2"; shift 2 ;; --heartbeat-url-file) hb="$(tr -d '\r\n' < "$2")"; shift 2 ;; --tls-cert) cert="$2"; shift 2 ;; *) echo "MONITOR_ERROR: argumento" >&2; exit 2 ;; esac; done
. "$here/lib.sh"
envval() { grep -E "^$1=" "$envf" | tail -1 | cut -d= -f2-; }
mkdir -p "$state"; crit=0
emit() { echo "$1 $2 $3 ${4:-}"; [ "$1" = CRIT ] && crit=1; return 0; }
level() { # valor warn crit sentido(high|low)
  awk -v v="$1" -v w="$2" -v c="$3" -v d="$4" 'BEGIN{ if(d=="high"){ print (v>=c)?"CRIT":((v>=w)?"WARN":"OK") } else { print (v<=c)?"CRIT":((v<=w)?"WARN":"OK") } }'
}
data="$(envval INKTOY_DATA_DIR)"
for mount in "$data" /; do
  pct="$(df -P "$mount" | awk 'NR==2{gsub("%","",$5); print $5}')"; emit "$(level "$pct" 70 85 high)" "disk_used_pct:$mount" "$pct"
done
avail="$(awk '/MemAvailable/{a=$2} /MemTotal/{t=$2} END{printf "%d", a*100/t}' /proc/meminfo)"; emit "$(level "$avail" 15 8 low)" mem_available_pct "$avail"
swap_mb="$(awk '/SwapTotal/{t=$2} /SwapFree/{f=$2} END{printf "%d", (t-f)/1024}' /proc/meminfo)"; emit "$(level "$swap_mb" 128 512 high)" swap_used_mb "$swap_mb" "(el swap es colchon, no RAM)"
# H-17: las cadenas del firewall deben seguir enganchadas (INPUT, DOCKER-USER, IPv6). Misma definicion que usa Docker como puerta de arranque
# (inktoy-firewall.sh check). Si la unidad fallo, alguien vacio o reordeno las reglas, el filtrado se pierde sin ningun otro sintoma.
fw_out="$("$here/../firewall/inktoy-firewall.sh" check 2>&1)" && emit OK firewall_hooked yes || emit CRIT firewall_hooked no "$(tr '\n' ' ' <<< "$fw_out" | cut -c1-240)"
for svc in postgres backend frontend; do
  st="$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$(dc ps -q "$svc" 2>/dev/null | head -1)" 2>/dev/null || echo missing)"
  [ "$st" = healthy ] && emit OK "container:$svc" "$st" || emit CRIT "container:$svc" "$st"
done
pgq() { dc exec -T postgres psql -qAt --no-psqlrc -U inktoy_bootstrap -d inktoy -c "$1" 2>/dev/null; }
wal_mb="$(dc exec -T postgres sh -c 'du -sm /var/lib/postgresql/data/pgdata/pg_wal | cut -f1' 2>/dev/null || echo 0)"; emit "$(level "$wal_mb" 1500 3000 high)" pg_wal_mb "$wal_mb" "(crece si falla el archivado)"
arch="$(pgq "SELECT failed_count || '|' || coalesce(extract(epoch FROM (now()-last_archived_time))::int, -1) || '|' || (last_failed_time IS NOT NULL AND (last_archived_time IS NULL OR last_failed_time > last_archived_time))::int FROM pg_stat_archiver" || true)"
IFS='|' read -r failed age failing <<< "${arch:-0|-1|0}"
# (texto || booleano) daria 'true'/'false': se usa ::int y se compara con 1.
[ "$failing" = 1 ] && emit CRIT pg_archiver_failing "$failed" || emit OK pg_archiver_failing "$failed" "ultimo archivado hace ${age}s (referencia, no prueba de proteccion)"
info="$(dc exec -T -u postgres postgres pgbackrest --stanza=inktoy --output=json info 2>/dev/null || true)"
cur="$(pgq "SELECT pg_walfile_name(pg_current_wal_lsn())" || true)"
metrics="$(INFO="$info" CUR="$cur" STATE="$state/gap" python3 - <<'PY'
import json, os, time
def seq(n): return int(n[8:16], 16) * 256 + int(n[16:24], 16)
try:
    info = json.loads(os.environ["INFO"]); st = info[0]
    amax = st["archive"][0]["max"]; cur = os.environ["CUR"].strip()
    gap = seq(cur) - seq(amax) if cur and amax else -1
    last = st["backup"][-1]["timestamp"]["stop"] if st["backup"] else 0
    full = [b for b in st["backup"] if b["type"] == "full"]
    full_age = int(time.time() - full[-1]["timestamp"]["stop"]) if full else -1
    back_age = int(time.time() - last) if last else -1
except Exception:
    gap, full_age, back_age = -2, -1, -1
# El hueco de 1 segmento es sano solo un tiempo (archive_timeout=60 s): se mide cuanto lleva asi.
path = os.environ["STATE"]; now = int(time.time())
since = now
try:
    since = int(open(path).read().strip())
except Exception:
    pass
if gap < 1: since = now
open(path, "w").write(str(since))
print(gap, now - since if gap >= 1 else 0, back_age, full_age)
PY
)"
read -r gap gap_s back_age full_age <<< "$metrics"
if [ "$gap" = "-2" ]; then emit CRIT repo_wal_gap unavailable "(no se pudo consultar el repositorio externo)"
elif [ "$gap" -ge 2 ] || { [ "$gap" -ge 1 ] && [ "$gap_s" -gt 240 ]; }; then emit CRIT repo_wal_gap "$gap" "segmentos sin proteger fuera del VPS desde hace ${gap_s}s"
else emit OK repo_wal_gap "$gap" "(${gap_s}s)"; fi
[ "$back_age" -ge 0 ] && emit "$(level "$back_age" 93600 176400 high)" last_backup_age_s "$back_age" || emit CRIT last_backup_age_s none
[ "$full_age" -ge 0 ] && emit "$(level "$full_age" 691200 1209600 high)" last_full_backup_age_s "$full_age" || emit CRIT last_full_backup_age_s none
if [ -n "$cert" ] && [ -f "$cert" ]; then
  days="$(( ( $(date -d "$(openssl x509 -in "$cert" -noout -enddate | cut -d= -f2)" +%s) - $(date +%s) ) / 86400 ))"
  emit "$(level "$days" 21 7 low)" tls_cert_days_left "$days"
fi
ntp="$(timedatectl show -p NTPSynchronized --value 2>/dev/null || echo unknown)"; [ "$ntp" = yes ] && emit OK ntp_synchronized yes || emit WARN ntp_synchronized "$ntp"
if [ "$crit" -eq 0 ] && [ -n "$hb" ]; then curl -fsS -m 10 --retry 2 -o /dev/null "$hb" || echo "WARN heartbeat_failed"; fi
exit "$crit"
