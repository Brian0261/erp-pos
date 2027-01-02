#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Respaldo LOGICO independiente: pg_dump -Fc + roles, cifrado con age, hacia un segundo proveedor (con Object Lock en el
# bucket). Es independiente de pgBackRest: distinto formato, distintas credenciales, distinto proveedor. La clave PRIVADA de age no esta en el
# VPS (solo la publica, --recipient-file). Requiere en el host: docker, age, rclone (remoto configurado con credenciales de solo escritura).
# Uso: backup-logical.sh --env-file F --profile-file F --recipient-file F --rclone-remote REMOTO:bucket/prefijo [--workdir DIR]
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
envf=""; proff=""; recipient=""; remote=""; work="${TMPDIR:-/var/tmp}"
while [ $# -gt 0 ]; do case "$1" in --env-file) envf="$2"; shift 2 ;; --profile-file) proff="$2"; shift 2 ;; --recipient-file) recipient="$2"; shift 2 ;;
  --rclone-remote) remote="$2"; shift 2 ;; --workdir) work="$2"; shift 2 ;; *) echo "LOGICAL_ERROR: argumento" >&2; exit 2 ;; esac; done
[ -f "$recipient" ] && [ -n "$remote" ] || { echo "LOGICAL_ERROR: --recipient-file y --rclone-remote son obligatorios" >&2; exit 2; }
for t in docker age rclone sha256sum; do command -v "$t" >/dev/null || { echo "LOGICAL_ERROR: falta $t" >&2; exit 2; }; done
. "$here/lib.sh"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"; dir="$(mktemp -d -p "$work" inktoy-logical.XXXXXX)"; umask 077
trap 'shred -u "$dir"/* 2>/dev/null || true; rm -rf "$dir"' EXIT
# El volcado se transmite cifrado: el texto plano nunca toca el disco del VPS.
dc exec -T -u postgres postgres pg_dump -Fc --no-password -U inktoy_bootstrap -d inktoy | age -R "$recipient" -o "$dir/inktoy-$stamp.dump.age"
dc exec -T -u postgres postgres pg_dumpall --roles-only --no-role-passwords -U inktoy_bootstrap | age -R "$recipient" -o "$dir/inktoy-roles-$stamp.sql.age"
[ -s "$dir/inktoy-$stamp.dump.age" ] || { echo "LOGICAL_ERROR: volcado vacio" >&2; exit 1; }
( cd "$dir" && sha256sum ./*.age > "SHA256SUMS-$stamp" )
rclone copy "$dir" "$remote/$stamp" --checksum
rclone check "$dir" "$remote/$stamp" --one-way --checksum
echo "BACKUP_LOGICAL_OK stamp=$stamp"
