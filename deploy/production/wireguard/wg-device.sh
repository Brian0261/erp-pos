#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Gestion de dispositivos WireGuard en el SERVIDOR: alta, baja (revocacion) y listado. Inventario en devices.csv.
#   add    --id CAJA-L1-01 --type cashier|admin --pubkey <clave publica> [--owner TEXTO]   -> asigna IP /32 del plano, genera PSK
#   revoke --id CAJA-L1-01 --reason TEXTO                                                    -> elimina el par EN CALIENTE y archiva
#   list
# Variables: WG_DIR (/etc/wireguard), WG_IF (wg0). Requiere root y wireguard-tools. Sin secretos en la salida salvo la PSK recien creada
# (se muestra UNA vez, para entregarla por un canal seguro al dispositivo).
set -Eeuo pipefail
WG_DIR="${WG_DIR:-/etc/wireguard}"; WG_IF="${WG_IF:-wg0}"
peers="$WG_DIR/peers.d"; revoked="$WG_DIR/revoked.d"; inv="$WG_DIR/devices.csv"
umask 077; mkdir -p "$peers" "$revoked"; [ -f "$inv" ] || echo "id,type,ip,owner,pubkey_fp,created_utc,status,revoked_utc,reason" > "$inv"
cmd="${1:-}"; shift || true
id=""; type=""; pub=""; owner=""; reason=""
while [ $# -gt 0 ]; do case "$1" in --id) id="$2"; shift 2 ;; --type) type="$2"; shift 2 ;; --pubkey) pub="$2"; shift 2 ;; --owner) owner="$2"; shift 2 ;;
  --reason) reason="$2"; shift 2 ;; *) echo "WG_ERROR: argumento" >&2; exit 2 ;; esac; done
[[ -z "$id" || "$id" =~ ^[A-Z0-9-]{3,32}$ ]] || { echo "WG_ERROR: --id debe ser [A-Z0-9-]{3,32}" >&2; exit 2; }
fp() { printf '%s' "$1" | sha256sum | cut -c1-12; }
regen() { # interface.conf + peers -> wg0.conf y recarga en caliente
  cat "$WG_DIR/interface.conf" "$peers"/*.conf 2>/dev/null > "$WG_DIR/$WG_IF.conf.new" || cat "$WG_DIR/interface.conf" > "$WG_DIR/$WG_IF.conf.new"
  mv "$WG_DIR/$WG_IF.conf.new" "$WG_DIR/$WG_IF.conf"; chmod 0600 "$WG_DIR/$WG_IF.conf"
  if ip link show "$WG_IF" >/dev/null 2>&1; then wg syncconf "$WG_IF" <(wg-quick strip "$WG_IF"); fi
}
next_ip() { # subred base
  local base="$1" used n
  used="$(grep -h '^AllowedIPs' "$peers"/*.conf 2>/dev/null | sed -E 's#.*= *([0-9.]+)/32#\1#' || true)"
  for n in $(seq 10 250); do grep -qx "$base.$n" <<< "$used" || { echo "$base.$n"; return; }; done
  echo "WG_ERROR: plano sin direcciones libres" >&2; exit 3
}
case "$cmd" in
  add)
    [ -f "$WG_DIR/interface.conf" ] || { echo "WG_ERROR: falta $WG_DIR/interface.conf (parte [Interface], ver wg0.conf.example)" >&2; exit 2; }
    [[ "$type" =~ ^(cashier|admin)$ && -n "$id" && -n "$pub" ]] || { echo "WG_ERROR: --id, --type y --pubkey son obligatorios" >&2; exit 2; }
    [[ "$pub" =~ ^[A-Za-z0-9+/]{43}=$ ]] || { echo "WG_ERROR: clave publica invalida" >&2; exit 2; }
    [ ! -e "$peers/$id.conf" ] || { echo "WG_ERROR: el dispositivo ya existe (no se reutiliza un id; use otro tras una baja)" >&2; exit 2; }
    grep -qF "$pub" "$peers"/*.conf 2>/dev/null && { echo "WG_ERROR: esa clave publica ya esta registrada" >&2; exit 2; }
    plane="10.77.1"; [ "$type" = admin ] && plane="10.77.2"
    ip="$(next_ip "$plane")"; psk="$(wg genpsk)"
    printf '# device=%s type=%s\n[Peer]\nPublicKey = %s\nPresharedKey = %s\nAllowedIPs = %s/32\n\n' "$id" "$type" "$pub" "$psk" "$ip" > "$peers/$id.conf"
    echo "$id,$type,$ip,${owner//,/ },$(fp "$pub"),$(date -u +%FT%TZ),active,," >> "$inv"
    regen
    echo "WG_DEVICE_ADDED id=$id ip=$ip plane=$type"
    echo "PSK (entregar UNA vez por un canal seguro; no se vuelve a mostrar): $psk"
    ;;
  revoke)
    [ -n "$id" ] && [ -n "$reason" ] || { echo "WG_ERROR: --id y --reason son obligatorios" >&2; exit 2; }
    [ -e "$peers/$id.conf" ] || { echo "WG_ERROR: dispositivo desconocido o ya dado de baja" >&2; exit 2; }
    key="$(grep -m1 '^PublicKey' "$peers/$id.conf" | sed 's/.*= *//')"
    mv "$peers/$id.conf" "$revoked/$id.$(date -u +%Y%m%dT%H%M%SZ).conf"
    regen
    # Corte inmediato aunque syncconf tarde: se elimina el par del interfaz vivo.
    ip link show "$WG_IF" >/dev/null 2>&1 && wg set "$WG_IF" peer "$key" remove 2>/dev/null || true
    sed -i -E "s#^($id,[^,]*,[^,]*,[^,]*,[^,]*,[^,]*,)active,,#\1revoked,$(date -u +%FT%TZ),${reason//,/ }#" "$inv"
    echo "WG_DEVICE_REVOKED id=$id"
    echo "Siguiente (perdida o compromiso): ver runbook; revocar sesiones del cajero afectado (security_version) y revisar auth_security_events."
    ;;
  list) column -s, -t < "$inv" 2>/dev/null || cat "$inv"; command -v wg >/dev/null && wg show "$WG_IF" latest-handshakes 2>/dev/null || true ;;
  *) echo "uso: $0 add|revoke|list ..." >&2; exit 2 ;;
esac
