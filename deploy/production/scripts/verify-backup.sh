#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Verificacion de los respaldos: (a) integridad del repositorio pgBackRest, (b) opcional: el volcado logico descifra y es legible.
# La RESTAURACION real en un entorno aislado es el ensayo de P2 (no se sustituye por esta comprobacion).
# Uso: verify-backup.sh --env-file F --profile-file F [--logical-dump FILE.age --identity-file F]
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; envf=""; proff=""; dump=""; ident=""
while [ $# -gt 0 ]; do case "$1" in --env-file) envf="$2"; shift 2 ;; --profile-file) proff="$2"; shift 2 ;; --logical-dump) dump="$2"; shift 2 ;;
  --identity-file) ident="$2"; shift 2 ;; *) echo "VERIFY_ERROR: argumento" >&2; exit 2 ;; esac; done
. "$here/lib.sh"
dc exec -T -u postgres postgres pgbackrest --stanza=inktoy check
dc exec -T -u postgres postgres pgbackrest --stanza=inktoy verify
if [ -n "$dump" ]; then
  [ -f "$ident" ] || { echo "VERIFY_ERROR: --identity-file obligatorio con --logical-dump" >&2; exit 2; }
  age -d -i "$ident" "$dump" | docker run --rm -i --entrypoint pg_restore "$(grep -E '^INKTOY_POSTGRES_IMAGE=' "$envf" | cut -d= -f2-)" -l >/dev/null
  echo "LOGICAL_DUMP_READABLE"
fi
echo "VERIFY_BACKUP_OK"
