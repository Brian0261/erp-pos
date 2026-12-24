#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Copia fisica pgBackRest hacia el almacenamiento EXTERNO (completa semanal, diferencial diaria).
# Uso: backup-pgbackrest.sh --env-file F --profile-file F --type full|diff|incr
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; envf=""; proff=""; type="diff"
while [ $# -gt 0 ]; do case "$1" in --env-file) envf="$2"; shift 2 ;; --profile-file) proff="$2"; shift 2 ;; --type) type="$2"; shift 2 ;; *) echo "BACKUP_ERROR: argumento" >&2; exit 2 ;; esac; done
[[ "$type" =~ ^(full|diff|incr)$ ]] || { echo "BACKUP_ERROR: --type invalido" >&2; exit 2; }
. "$here/lib.sh"
dc exec -T -u postgres postgres pgbackrest --stanza=inktoy check
dc exec -T -u postgres postgres pgbackrest --stanza=inktoy --type="$type" backup
dc exec -T -u postgres postgres pgbackrest --stanza=inktoy info
echo "BACKUP_PGBACKREST_OK type=$type"
