#!/bin/sh
# Invoked by mvnw only during the GitHub Actions download stage.
set -eu
# Keep the supervised shell alive until timeout can terminate the whole group.
trap ':' TERM
url=$1 archive=$2
headers="$archive.headers"
case "$archive" in *.zip) format=zip ;; *.tar.gz) format=tar.gz ;; *) exit 2 ;; esac
log() {
  printf 'MAVEN_BOOTSTRAP {"format":"%s","phase":"download","attempt":%s,"durationMs":%s,"result":"%s","http":%s,"curlExit":%s}\n' \
    "$format" "$attempt" "$elapsed" "$1" "$http" "$rc" >&2
}
attempt=1
while [ "$attempt" -le 3 ]; do
  rm -f -- "$archive" "$headers"
  elapsed=0 http=0 rc=0
  log start
  # Do not follow redirects or load curlrc. Suppress raw headers and curl errors.
  transfer=$(curl -q -s --proto '=https' --connect-timeout 5 --max-time 15 \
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
  if [ "$attempt" -eq 3 ]; then log exhausted; exit 1; fi
  delay=$attempt
  retry_after=$(awk 'tolower($0) ~ /^http\// {v=""}
    tolower($0) ~ /^retry-after:[ \t]*/ {sub(/^[^:]*:[ \t]*/, ""); sub(/\r$/, ""); v=$0}
    END {print v}' "$headers" 2>/dev/null || :)
  if [ -n "$retry_after" ]; then
    case "$retry_after" in
      *[!0-9]*)
        if ! printf '%s\n' "$retry_after" | LC_ALL=C grep -Eq '^[A-Z][a-z]{2}, [0-9]{2} [A-Z][a-z]{2} [0-9]{4} [0-9]{2}:[0-9]{2}:[0-9]{2} GMT$'; then
          log retry_after_invalid
          exit 1
        fi
        stamp=$(LC_ALL=C date -u -d "$retry_after" +%s 2>/dev/null) || { log retry_after_invalid; exit 1; }
        seconds=$((stamp - $(date +%s)))
        ;;
      *)
        seconds=${retry_after#"${retry_after%%[!0]*}"}
        seconds=${seconds:-0}
        if [ "${#seconds}" -gt 1 ]; then log retry_after_budget; exit 1; fi
        ;;
    esac
    if [ "$seconds" -gt 4 ]; then log retry_after_budget; exit 1; fi
    if [ "$seconds" -gt "$delay" ]; then delay=$seconds; fi
  fi
  log retry
  sleep "$delay"
  attempt=$((attempt + 1))
done
exit 1
