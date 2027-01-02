#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Verificacion de la EXPOSICION EFECTIVA. Solo lectura. Dos modos; ambos son parte de la validacion del entorno real
# (P1_ENTORNO_REAL_PENDIENTE hasta ejecutarlos en el VPS y desde un equipo externo).
#   --local   en el VPS: escuchas, publicaciones de Docker, reglas IPv4/IPv6 y sshd efectivo.
#   --remote IP [IPV6]   DESDE UN EQUIPO EXTERNO a la VPN: los puertos de servicio deben estar cerrados/filtrados (timeout o rechazo).
set -Eeuo pipefail
mode="${1:-}"; fail=0
bad() { echo "FAIL $*"; fail=1; }
ok() { echo "OK   $*"; }
if [ "$mode" = "--local" ]; then
  wg_ip="${INKTOY_WG_SERVER_IP:-10.77.0.1}"
  # 1. Ninguna publicacion de Docker en todas las interfaces.
  if docker ps --format '{{.Names}} {{.Ports}}' | grep -E '(^|[ ,])(0\.0\.0\.0|\[::\]|:::)[:0-9]' ; then bad "puerto publicado en todas las interfaces"; else ok "sin publicaciones 0.0.0.0/[::]"; fi
  # 2. Escuchas del host: solo WireGuard (UDP), SSH en wg0, Nginx en wg0 y PostgreSQL en el bucle local.
  listeners="$(ss -H -ltnu | awk '{print $1" "$5}')"
  while read -r proto addr; do
    case "$proto $addr" in
      "udp 0.0.0.0:51820"*|"udp [::]:51820"*|"udp *:51820"*|"tcp $wg_ip:22"|"tcp $wg_ip:80"|"tcp $wg_ip:443"|"tcp 127.0.0.1:5432"|"tcp 127.0.0.53%lo:53"|"udp 127.0.0.53%lo:53"|"udp 127.0.0.54:53"|"tcp 127.0.0.54:53"|"udp "*":68"|"udp "*":123") ;;
      "") ;;
      *) bad "escucha inesperada: $proto $addr" ;;
    esac
  done <<< "$listeners"
  [ "$fail" -eq 0 ] && ok "escuchas del host dentro de lo previsto"
  # 3. Reglas propias presentes (IPv4 e IPv6).
  iptables -S INKTOY-INPUT >/dev/null 2>&1 && iptables -S DOCKER-USER | grep -q INKTOY-FORWARD && ok "reglas IPv4 aplicadas" || bad "faltan reglas IPv4"
  "$(dirname "${BASH_SOURCE[0]}")/inktoy-firewall.sh" check >/dev/null 2>&1 && ok "cadenas propias enganchadas en primera posicion y con cierre DROP (check)" || bad "check del firewall: cadenas no enganchadas en primera posicion o sin DROP"
  ip6tables -S INKTOY-INPUT6 >/dev/null 2>&1 && ok "reglas IPv6 aplicadas" || bad "faltan reglas IPv6"
  iptables -S INKTOY-INPUT | tail -1 | grep -q -- '-j DROP' && ok "INPUT termina en DROP" || bad "INPUT no termina en DROP"
  # 4. sshd efectivo: sin camino administrativo alternativo.
  eff="$(sshd -T 2>/dev/null || true)"
  for pair in "passwordauthentication no" "kbdinteractiveauthentication no" "permitrootlogin no" "authenticationmethods publickey" "pubkeyauthoptions verify-required" "permitemptypasswords no" "x11forwarding no" "allowagentforwarding no"; do
    grep -qi "^$pair" <<< "$eff" && ok "sshd: $pair" || bad "sshd: falta $pair"
  done
  grep -qi "^listenaddress $wg_ip" <<< "$eff" && ok "sshd escucha solo en $wg_ip" || bad "sshd no limitado a $wg_ip"
  [ "$(systemctl is-enabled ssh.socket 2>/dev/null || true)" = enabled ] && bad "ssh.socket activo (ignora ListenAddress en Ubuntu 24.04)" || ok "ssh.socket no activo"
  passwd -S root 2>/dev/null | awk '{print $2}' | grep -qE '^(L|LK)$' && ok "root sin contrasena utilizable" || bad "root con contrasena activa"
  if [ "$fail" -eq 0 ]; then echo "VERIFY_EXPOSURE_LOCAL: PASS"; else echo "VERIFY_EXPOSURE_LOCAL: FAIL"; exit 1; fi
elif [ "$mode" = "--remote" ]; then
  ip="${2:?IP publica del VPS}"
  for p in 22 80 443 2375 2376 5432 8080 8081 3000; do
    if timeout 4 bash -c "exec 3<>/dev/tcp/$ip/$p" 2>/dev/null; then bad "TCP/$p ACCESIBLE desde fuera"; else ok "TCP/$p no accesible"; fi
  done
  [ -n "${3:-}" ] && for p in 22 80 443 5432; do
    if timeout 4 bash -c "exec 3<>/dev/tcp/[$3]/$p" 2>/dev/null; then bad "IPv6 TCP/$p ACCESIBLE"; else ok "IPv6 TCP/$p no accesible"; fi
  done
  if [ "$fail" -eq 0 ]; then echo "VERIFY_EXPOSURE_REMOTE: PASS"; else echo "VERIFY_EXPOSURE_REMOTE: FAIL"; exit 1; fi
else echo "uso: $0 --local | --remote IP [IPV6]" >&2; exit 2; fi
