#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Cortafuegos del VPS con UN SOLO mecanismo: iptables sobre el backend nf_tables (`iptables-nft`, el predeterminado de
# Ubuntu 24.04), el MISMO que usa Docker Engine (`"iptables": true`). Decision (no se combinan mecanismos):
#   - Docker gestiona sus reglas con iptables: sus puertos publicados atraviesan PREROUTING(DNAT) -> FORWARD, NUNCA INPUT. Por eso
#     las reglas de INPUT NO protegen un puerto publicado: el filtrado de los contenedores va en DOCKER-USER (primera cadena de FORWARD).
#   - NO se usa ufw ni firewalld (no filtran los puertos publicados por Docker), NI `nft ... flush ruleset` (borraria las tablas de
#     Docker), NI el backend nativo nftables de Docker (experimental hasta Docker 29). Ningun archivo /etc/nftables.conf coexiste con esto.
#   - IPv4 e IPv6 se tratan por separado: Docker NO gestiona IPv6 (`ip6tables: false`), asi que ningun contenedor es alcanzable por v6.
# Reglas propias en cadenas propias (INKTOY-INPUT, INKTOY-FORWARD, INKTOY-INPUT6): se reconstruyen por completo en cada aplicacion
# (idempotente) y se enganchan una sola vez. Orden de aplicacion: ANTES de docker.service (ver mas abajo); no depende de wg-quick@wg0 porque
# las reglas identifican interfaces por NOMBRE.
#
# Orden de arranque (H-16): la unidad se aplica ANTES de docker.service (crea DOCKER-USER y engancha INKTOY-FORWARD antes de que exista un
# contenedor publicado) y NO esta ligada a Docker: reiniciar Docker no retira ni reaplica el firewall. Docker no arranca si `check` falla
# (ExecStartPre del drop-in: fail-closed) y monitor.sh vigila lo mismo cada minuto (H-17).
#
# Uso: INKTOY_EXT_IF=ens3 inktoy-firewall.sh apply|print|remove      |      inktoy-firewall.sh check   (solo lectura; ni check ni remove exigen INKTOY_EXT_IF)
set -Eeuo pipefail
cmd="${1:-print}"

# check: las tres cadenas propias deben estar enganchadas en PRIMERA posicion de su cadena padre y terminar en DROP. Una cadena propia
# ausente, no enganchada, desplazada por otra regla o sin cierre deja de filtrar en silencio (el padre cae a su politica ACCEPT).
if [ "$cmd" = check ]; then
  bad=0
  verify_hook() { # cmd cadena-padre cadena-propia
    local ipt="$1" parent="$2" chain="$3" first last
    first="$("$ipt" -w -S "$parent" 2>/dev/null | awk '/^-A /{print; exit}')" || first=""
    last="$("$ipt" -w -S "$chain" 2>/dev/null | awk '/^-A /{l=$0} END{print l}')" || last=""
    [ "$first" = "-A $parent -j $chain" ] || { echo "FIREWALL_CHECK_FAIL: $chain no es la primera regla de $parent ($ipt)" >&2; bad=1; }
    [[ "$last" == *" -j DROP" ]] || { echo "FIREWALL_CHECK_FAIL: $chain no termina en DROP ($ipt)" >&2; bad=1; }
  }
  verify_hook iptables INPUT INKTOY-INPUT
  verify_hook iptables DOCKER-USER INKTOY-FORWARD
  verify_hook ip6tables INPUT INKTOY-INPUT6
  [ "$bad" -eq 0 ] && echo "FIREWALL_CHECK_OK"
  exit "$bad"
fi

# `remove` no necesita la interfaz: es la vuelta atras de emergencia (systemd-run) y debe funcionar sin el entorno de la unidad.
[ "$cmd" = remove ] || : "${INKTOY_EXT_IF:?INKTOY_EXT_IF (interfaz publica, p. ej. ens3)}"
EXT_IF="${INKTOY_EXT_IF:-}"
WG_IF="${INKTOY_WG_IF:-wg0}"; WG_PORT="${INKTOY_WG_PORT:-51820}"; WG_SERVER_IP="${INKTOY_WG_SERVER_IP:-10.77.0.1}"
CASH_NET="${INKTOY_WG_CASH_NET:-10.77.1.0/24}"; ADMIN_NET="${INKTOY_WG_ADMIN_NET:-10.77.2.0/24}"
HTTP_PORT="${INKTOY_HTTP_PORT:-80}"; HTTPS_PORT="${INKTOY_HTTPS_PORT:-443}"; SSH_PORT="${INKTOY_SSH_PORT:-22}"
WG_V6="${INKTOY_WG_V6:-0}"

run() { if [ "$cmd" = print ]; then printf '%s\n' "$*"; else "$@"; fi; }
require_nft_backend() {
  local v; v="$(iptables --version 2>/dev/null || true)"
  [[ "$v" == *"nf_tables"* ]] || { echo "FIREWALL_ERROR: iptables no usa el backend nf_tables ($v). Use iptables-nft (update-alternatives)." >&2; exit 3; }
}
rebuild_chain() { # cmd chain
  local ipt="$1" chain="$2"
  run "$ipt" -w -N "$chain" 2>/dev/null || true
  run "$ipt" -w -F "$chain"
}
hook() { # cmd parent chain posicion
  local ipt="$1" parent="$2" chain="$3"
  if [ "$cmd" = print ]; then echo "$ipt -w -I $parent 1 -j $chain  # (si no existe)"; return; fi
  "$ipt" -w -C "$parent" -j "$chain" 2>/dev/null || "$ipt" -w -I "$parent" 1 -j "$chain"
}
unhook() { # cmd parent chain
  local ipt="$1" parent="$2" chain="$3"
  while "$ipt" -w -C "$parent" -j "$chain" 2>/dev/null; do "$ipt" -w -D "$parent" -j "$chain"; done
  "$ipt" -w -F "$chain" 2>/dev/null && "$ipt" -w -X "$chain" 2>/dev/null || true
}

if [ "$cmd" = remove ]; then
  unhook iptables INPUT INKTOY-INPUT; unhook iptables DOCKER-USER INKTOY-FORWARD; unhook ip6tables INPUT INKTOY-INPUT6
  echo "FIREWALL_REMOVED"; exit 0
fi
[ "$cmd" = apply ] || [ "$cmd" = print ] || { echo "uso: $0 apply|print|remove|check" >&2; exit 2; }
[ "$cmd" = apply ] && require_nft_backend

# ---------- IPv4: INPUT (trafico dirigido al propio host) ----------
rebuild_chain iptables INKTOY-INPUT
run iptables -w -A INKTOY-INPUT -i lo -j ACCEPT
run iptables -w -A INKTOY-INPUT -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
run iptables -w -A INKTOY-INPUT -m conntrack --ctstate INVALID -j DROP
# WireGuard: unico servicio alcanzable desde internet (UDP; sin respuesta a paquetes no autenticados).
run iptables -w -A INKTOY-INPUT -i "$EXT_IF" -p udp --dport "$WG_PORT" -j ACCEPT
# Plano administrativo: SSH solo desde la subred de administracion dentro del tunel. Los cajeros no alcanzan SSH ni nada del host.
run iptables -w -A INKTOY-INPUT -i "$WG_IF" -s "$ADMIN_NET" -d "$WG_SERVER_IP" -p tcp --dport "$SSH_PORT" -j ACCEPT
run iptables -w -A INKTOY-INPUT -i "$WG_IF" -s "$CASH_NET" -d "$WG_SERVER_IP" -p icmp --icmp-type echo-request -j ACCEPT
run iptables -w -A INKTOY-INPUT -i "$WG_IF" -s "$ADMIN_NET" -d "$WG_SERVER_IP" -p icmp --icmp-type echo-request -j ACCEPT
run iptables -w -A INKTOY-INPUT -j DROP
hook iptables INPUT INKTOY-INPUT

# ---------- IPv4: DOCKER-USER (trafico REENVIADO hacia/desde contenedores, incluidos los puertos publicados) ----------
run iptables -w -N DOCKER-USER 2>/dev/null || true
rebuild_chain iptables INKTOY-FORWARD
run iptables -w -A INKTOY-FORWARD -m conntrack --ctstate ESTABLISHED,RELATED -j RETURN
run iptables -w -A INKTOY-FORWARD -m conntrack --ctstate INVALID -j DROP
# Los dispositivos no se alcanzan entre si a traves del servidor.
run iptables -w -A INKTOY-FORWARD -i "$WG_IF" -o "$WG_IF" -j DROP
# Cajeros y administradores: SOLO el HTTPS (y la redireccion del 80) del ERP, identificados por el destino ORIGINAL (previo al DNAT).
for net in "$CASH_NET" "$ADMIN_NET"; do
  for port in "$HTTPS_PORT" "$HTTP_PORT"; do
    run iptables -w -A INKTOY-FORWARD -i "$WG_IF" -s "$net" -p tcp -m conntrack --ctstate NEW --ctorigdst "$WG_SERVER_IP" --ctorigdstport "$port" -j RETURN
  done
done
# Todo lo demas que entre por internet o por el tunel hacia un contenedor (PostgreSQL, Docker, backend...) se descarta.
run iptables -w -A INKTOY-FORWARD -i "$EXT_IF" -j DROP
run iptables -w -A INKTOY-FORWARD -i "$WG_IF" -j DROP
hook iptables DOCKER-USER INKTOY-FORWARD

# ---------- IPv6 (sin servicios; Docker no lo gestiona) ----------
rebuild_chain ip6tables INKTOY-INPUT6
run ip6tables -w -A INKTOY-INPUT6 -i lo -j ACCEPT
run ip6tables -w -A INKTOY-INPUT6 -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
run ip6tables -w -A INKTOY-INPUT6 -m conntrack --ctstate INVALID -j DROP
# ICMPv6 imprescindible (descubrimiento de vecinos, anuncios de router, PMTU); sin ellos se pierde la conectividad v6.
for t in 1 2 3 4 133 134 135 136; do run ip6tables -w -A INKTOY-INPUT6 -p ipv6-icmp --icmpv6-type "$t" -j ACCEPT; done
[ "$WG_V6" = 1 ] && run ip6tables -w -A INKTOY-INPUT6 -i "$EXT_IF" -p udp --dport "$WG_PORT" -j ACCEPT
run ip6tables -w -A INKTOY-INPUT6 -j DROP
hook ip6tables INPUT INKTOY-INPUT6
# FORWARD v6: nada se reenvia (Docker sin IPv6). Sin reglas propias; la politica y net.ipv6.conf.all.forwarding=0 lo garantizan.
# Un `[ ... ] && ...` como ultima orden devolveria 1 en print/remove (ExecStop de systemd lo veria como fallo).
if [ "$cmd" = apply ]; then echo "FIREWALL_APPLIED"; fi
exit 0
