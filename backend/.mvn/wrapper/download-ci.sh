#!/bin/sh
# Invoked by mvnw only during the GitHub Actions download stage.
set -eu
# Keep the supervised shell alive until timeout can terminate the whole group.
trap ':' TERM
url=$1 archive=$2
headers="$archive.headers"
case "$archive" in *.zip) format=zip ;; *.tar.gz) format=tar.gz ;; *) exit 2 ;; esac

# Time budget in centiseconds. mvnw supervises this helper with a hard limit of 85 s (kill-after 2 s), so the helper
# stops starting work after 80 s and never relies on its own accounting to end. A new attempt needs at least 10 s.
budget=8000 min_attempt=1000 max_attempts=6
# Monotonic clock: /proc/uptime does not move with wall-clock adjustments. The path is only overridden by the tests.
uptime_file=${INKTOY_MAVEN_UPTIME_FILE:-/proc/uptime}
now_cs() {
  up=
  if [ -r "$uptime_file" ]; then read -r up _ < "$uptime_file" || up=; fi
  case $up in [0-9]*.[0-9][0-9]) ;; *) up= ;; esac
  if [ -n "$up" ]; then
    now=${up%.*}${up#*.}
    case $now in *[!0-9]*) up= ;; esac
  fi
  if [ -z "$up" ]; then now=$(($(date +%s) * 100)); fi
  # Leading zeros would be read as octal by the arithmetic expansion.
  now=${now#"${now%%[!0]*}"}
  now=${now:-0}
}

log() {
  printf 'MAVEN_BOOTSTRAP {"format":"%s","phase":"download","attempt":%s,"durationMs":%s,"result":"%s","http":%s,"curlExit":%s,"delaySeconds":%s}\n' \
    "$format" "$attempt" "$elapsed" "$1" "$http" "$rc" "$delay" >&2
}

http_date='^(Mon|Tue|Wed|Thu|Fri|Sat|Sun), [0-9]{2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$'
now_cs
deadline=$((now + budget))
attempt=1 elapsed=0 http=0 rc=0 delay=0
while :; do
  rm -f -- "$archive" "$headers"
  elapsed=0 http=0 rc=0 delay=0
  now_cs
  remaining=$((deadline - now))
  if [ "$attempt" -gt 1 ] && [ "$remaining" -lt "$min_attempt" ]; then log deadline; exit 1; fi
  max_time=$((remaining / 100))
  if [ "$max_time" -gt 15 ]; then max_time=15; fi
  log start
  # Do not follow redirects or load curlrc. Suppress raw headers and curl errors.
  transfer=$(curl -q -s --proto '=https' --connect-timeout 5 --max-time "$max_time" \
    --max-filesize 16777216 --dump-header "$headers" --output "$archive" \
    --write-out '%{http_code} %{time_total}' "$url") || rc=$?
  http=${transfer%% *}
  elapsed=$(LC_ALL=C awk -v t="${transfer#* }" 'BEGIN {if (t ~ /^[0-9]+[.][0-9]+$/) printf "%d", t*1000; else print 0}')
  case "$http" in [1-5][0-9][0-9]) ;; *) http=0 ;; esac
  if [ "$rc" -eq 0 ] && [ "$http" -eq 200 ]; then log received; exit 0; fi
  case "$http:$rc" in
    408:*|429:*|500:*|502:*|503:*|504:*|0:28|200:28|200:18) ;;
    *) log permanent; exit 1 ;;
  esac
  case "$rc" in 0|18|28) ;; *) log permanent; exit 1 ;; esac
  if [ "$attempt" -ge "$max_attempts" ]; then log exhausted; exit 1; fi

  # Local backoff: 2, 4, 8, 16 and 16 s plus an integer jitter in [0, base/2].
  case $attempt in 1) base=2 ;; 2) base=4 ;; 3) base=8 ;; *) base=16 ;; esac
  rnd=$(LC_ALL=C od -An -N2 -tu2 /dev/urandom 2>/dev/null | tr -d ' \n') || rnd=
  case $rnd in ''|*[!0-9]*) rnd=0 ;; esac
  rnd=${rnd#"${rnd%%[!0]*}"}
  jitter=$((${rnd:-0} % (base / 2 + 1)))

  # Server minimum. Absent or past: only the local backoff applies. Malformed: fail without retrying.
  ra=
  retry_after=$(awk 'tolower($0) ~ /^http\// {v=""}
    tolower($0) ~ /^retry-after:[ \t]*/ {sub(/^[^:]*:[ \t]*/, ""); sub(/[ \t\r]+$/, ""); v=$0}
    END {print v}' "$headers" 2>/dev/null || :)
  if [ -n "$retry_after" ]; then
    case "$retry_after" in
      *[!0-9]*)
        if ! printf '%s\n' "$retry_after" | LC_ALL=C grep -Eq "$http_date"; then
          log retry_after_invalid
          exit 1
        fi
        stamp=$(LC_ALL=C date -u -d "$retry_after" +%s 2>/dev/null) || { log retry_after_invalid; exit 1; }
        wall=$(date +%s) || { log retry_after_invalid; exit 1; }
        ra=$((stamp - wall))
        if [ "$ra" -le 0 ]; then ra=; fi
        ;;
      *)
        ra=${retry_after#"${retry_after%%[!0]*}"}
        # More than six digits is far beyond the budget; avoid arithmetic on arbitrary-length input.
        if [ "${#ra}" -gt 6 ]; then ra=999999; fi
        ra=${ra:-0}
        ;;
    esac
  fi

  now_cs
  remaining=$((deadline - now))
  max_wait=$(((remaining - min_attempt) / 100))
  # A wait is only taken if the next attempt still has its minimum time afterwards.
  if [ -n "$ra" ] && [ "$ra" -gt "$max_wait" ]; then log retry_after_budget; exit 1; fi
  if [ "$remaining" -lt "$min_attempt" ] || [ "$base" -gt "$max_wait" ]; then log deadline; exit 1; fi
  delay=$((base + jitter))
  if [ "$delay" -gt "$max_wait" ]; then delay=$max_wait; fi
  if [ -n "$ra" ] && [ "$ra" -gt "$delay" ]; then delay=$ra; fi
  log retry
  sleep "$delay"
  attempt=$((attempt + 1))
done
