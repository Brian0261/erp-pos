#!/usr/bin/env bash
# SOLO QA LOCAL (PREPROD-GATE-1 P1). Comprobacion ESTATICA del conjunto de reglas que genera firewall/inktoy-firewall.sh (`print`): no toca el
# firewall de la maquina. La exposicion EFECTIVA (IPv4/IPv6, puertos publicados de Docker, acceso por interfaz privada, rechazo de lo no
# autorizado) se valida en el VPS con firewall/verify-exposure.sh (P1_ENTORNO_REAL_PENDIENTE).
# H-16/H-17: ademas prueba `check`, el orden de arranque de las unidades y la vigilancia del monitor, con mutaciones (secciones 10-12).
# Uso: firewall-static-check.sh
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
rules="$(INKTOY_EXT_IF=ens3 bash "$here/../firewall/inktoy-firewall.sh" print)"
fail=0; ok() { echo "PASS $1"; }; bad() { echo "FAIL $1"; fail=1; }
has() { grep -qE -- "$1" <<< "$rules"; }
chain() { grep -E -- "^(ip6tables|iptables) -w -A $1 " <<< "$rules"; }

# 1) Cada cadena propia termina en DROP (politica de rechazo por omision).
for c in INKTOY-INPUT INKTOY-INPUT6; do [ "$(chain "$c" | tail -1 | awk '{print $NF}')" = DROP ] && ok "$c termina en DROP" || bad "$c no termina en DROP"; done
chain INKTOY-FORWARD | tail -1 | grep -q -- '-i wg0 -j DROP' && ok "INKTOY-FORWARD termina rechazando todo lo de wg0" || bad "INKTOY-FORWARD sin cierre para wg0"
# 2) Unico puerto publico: UDP 51820 de WireGuard por la interfaz externa. Nada mas entra por ens3 (INPUT).
[ "$(chain INKTOY-INPUT | grep -c -- '-i ens3 .*-j ACCEPT')" = 1 ] && chain INKTOY-INPUT | grep -q -- '-i ens3 -p udp --dport 51820 -j ACCEPT' && ok "solo UDP 51820 entra por la interfaz externa" || bad "puerto publico inesperado en INPUT"
# 3) Ningun ACCEPT hacia PostgreSQL (5432), Docker (2375/2376) ni DNS/otros desde fuera de loopback.
! grep -qE -- '--dport (5432|2375|2376|53|3306|6379)\b' <<< "$rules" && ok "sin reglas para 5432/2375/2376/53" || bad "regla hacia un puerto de datos/administracion de Docker"
# 4) SSH solo desde el plano administrativo (10.77.2.0/24), nunca desde el plano de cajas.
[ "$(chain INKTOY-INPUT | grep -c -- '--dport 22 ')" = 1 ] && chain INKTOY-INPUT | grep -q -- '-i wg0 -s 10.77.2.0/24 -d 10.77.0.1 -p tcp --dport 22 -j ACCEPT' && ok "SSH solo desde 10.77.2.0/24 por wg0" || bad "SSH mal acotado"
# 5) Cajas (10.77.1.0/24): solo 80/443 del ERP via DOCKER-USER (ctorigdst: el destino ANTES del DNAT) y nada mas.
for p in 80 443; do chain INKTOY-FORWARD | grep -q -- "-i wg0 -s 10.77.1.0/24 -p tcp -m conntrack --ctstate NEW --ctorigdst 10.77.0.1 --ctorigdstport $p -j RETURN" && ok "cajas -> $p/tcp" || bad "falta caja -> $p"; done
[ "$(chain INKTOY-FORWARD | grep -c -- '-s 10.77.1.0/24')" = 2 ] && ok "cajas: exactamente 2 reglas (80 y 443)" || bad "cajas con reglas de mas"
# 6) Sin trafico entre dispositivos (peer-to-peer) y el DROP va ANTES de cualquier RETURN de wg0.
l_p2p="$(chain INKTOY-FORWARD | grep -n -- '-i wg0 -o wg0 -j DROP' | cut -d: -f1)"; l_first="$(chain INKTOY-FORWARD | grep -n -- 'RETURN' | sed -n '2p' | cut -d: -f1)"
[ -n "$l_p2p" ] && [ "$l_p2p" -lt "$l_first" ] && ok "bloqueo peer-to-peer antes de las excepciones" || bad "peer-to-peer no bloqueado primero"
# 7) Lo que viene de la interfaz externa hacia contenedores se descarta (nunca llega a los puertos publicados por Docker).
chain INKTOY-FORWARD | grep -q -- '-i ens3 -j DROP' && ok "FORWARD desde ens3 descartado" || bad "FORWARD desde ens3 sin descartar"
# 8) INVALID descartado y ESTABLISHED permitido primero; IPv6 sin entradas de servicio (solo ICMPv6 esencial).
[ "$(chain INKTOY-INPUT6 | grep -c ACCEPT)" -ge 1 ] && ! chain INKTOY-INPUT6 | grep -qE -- '-p (tcp|udp)' && ok "IPv6: solo loopback, establecidas e ICMPv6 esencial" || bad "IPv6 con servicios"
# 9) Un unico mecanismo: no se usan nft/ufw/firewalld ni se vacia el conjunto de reglas.
! grep -vE '^[[:space:]]*#' "$here/../firewall/inktoy-firewall.sh" | grep -qE -- '(^|[[:space:];])(nft|ufw|firewall-cmd)[[:space:]]|flush ruleset' && ok "sin nft/ufw/firewalld ni flush ruleset" || bad "mecanismo adicional o flush ruleset"
# ---------------------------------------------------------------------------------------------------------------------------------
# H-16 / H-17 (revision de remediacion). Todo lo siguiente es LOCAL y NO toca el firewall de la maquina:
#   10) `inktoy-firewall.sh check` contra un iptables/ip6tables SIMULADO (un stub que lee la salida de `-S` de ficheros).
#   11) Invariantes de orden de arranque de las unidades de systemd (sobre el texto de los archivos).
#   12) monitor.sh y verify-exposure.sh usan el mismo `check`.
# LIMITE: el stub reproduce el formato esperado de `iptables-nft -S`, no lo observa. Que Docker conserve DOCKER-USER al arrancar/reiniciar y que
# el orden real se cumpla en un arranque en frio son hipotesis hasta probarlas en el VPS (P3): ni la documentacion oficial de Docker consultada
# ni esta prueba lo acreditan.
# ---------------------------------------------------------------------------------------------------------------------------------
fwsh="$here/../firewall/inktoy-firewall.sh"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT
mkdir -p "$tmp/bin"
cat > "$tmp/bin/iptables" <<'STUB'
#!/usr/bin/env bash
args=("$@"); [ "${args[0]:-}" = -w ] && args=("${args[@]:1}")
[ "${args[0]:-}" = -S ] || exit 2
f="$STUB_DIR/$(basename "$0").${args[1]}"
[ -f "$f" ] || { echo "iptables: No chain/target/match by that name." >&2; exit 1; }
cat "$f"
STUB
cp "$tmp/bin/iptables" "$tmp/bin/ip6tables"; chmod +x "$tmp/bin/iptables" "$tmp/bin/ip6tables"
mkdir -p "$tmp/good"
printf '%s\n' '-P INPUT ACCEPT' '-A INPUT -j INKTOY-INPUT' '-A INPUT -p tcp -m tcp --dport 8080 -j ACCEPT' > "$tmp/good/iptables.INPUT"
printf '%s\n' '-N INKTOY-INPUT' '-A INKTOY-INPUT -i lo -j ACCEPT' '-A INKTOY-INPUT -j DROP' > "$tmp/good/iptables.INKTOY-INPUT"
printf '%s\n' '-N DOCKER-USER' '-A DOCKER-USER -j INKTOY-FORWARD' '-A DOCKER-USER -j RETURN' > "$tmp/good/iptables.DOCKER-USER"
printf '%s\n' '-N INKTOY-FORWARD' '-A INKTOY-FORWARD -m conntrack --ctstate RELATED,ESTABLISHED -j RETURN' '-A INKTOY-FORWARD -i wg0 -j DROP' > "$tmp/good/iptables.INKTOY-FORWARD"
printf '%s\n' '-P INPUT ACCEPT' '-A INPUT -j INKTOY-INPUT6' > "$tmp/good/ip6tables.INPUT"
printf '%s\n' '-N INKTOY-INPUT6' '-A INKTOY-INPUT6 -i lo -j ACCEPT' '-A INKTOY-INPUT6 -j DROP' > "$tmp/good/ip6tables.INKTOY-INPUT6"

run_check() { env -u INKTOY_EXT_IF STUB_DIR="$1" PATH="$tmp/bin:$PATH" bash "$fwsh" check > "$tmp/out" 2>&1; }
if run_check "$tmp/good" && grep -q '^FIREWALL_CHECK_OK$' "$tmp/out"; then ok "check: estado sano (3 cadenas enganchadas en primera posicion y con DROP), sin exigir INKTOY_EXT_IF"; else bad "check rechaza el estado sano: $(tr '\n' ' ' < "$tmp/out")"; fi
mutate() { # descripcion comando...  (la mutacion se aplica en una copia del estado sano)
  local name="$1"; shift
  rm -rf "$tmp/m"; cp -r "$tmp/good" "$tmp/m"
  ( cd "$tmp/m" && "$@" )
  if run_check "$tmp/m"; then bad "check NO detecta: $name"; elif grep -q '^FIREWALL_CHECK_FAIL' "$tmp/out"; then ok "check detecta: $name"; else bad "check fallo sin mensaje: $name"; fi
}
mutate "INKTOY-FORWARD sin enganchar en DOCKER-USER" sed -i '/-j INKTOY-FORWARD$/d' iptables.DOCKER-USER
mutate "RETURN de Docker antes del salto a INKTOY-FORWARD" sh -c "printf '%s\n' '-N DOCKER-USER' '-A DOCKER-USER -j RETURN' '-A DOCKER-USER -j INKTOY-FORWARD' > iptables.DOCKER-USER"
mutate "DOCKER-USER inexistente (Docker/firewall nunca arrancaron)" rm iptables.DOCKER-USER
mutate "INKTOY-INPUT desplazada por otra regla en INPUT" sh -c "printf '%s\n' '-P INPUT ACCEPT' '-A INPUT -p tcp -m tcp --dport 8080 -j ACCEPT' '-A INPUT -j INKTOY-INPUT' > iptables.INPUT"
mutate "INKTOY-INPUT sin enganchar en INPUT" sh -c "printf '%s\n' '-P INPUT ACCEPT' > iptables.INPUT"
mutate "INKTOY-INPUT inexistente" rm iptables.INKTOY-INPUT
mutate "INKTOY-INPUT vaciada (sin DROP final)" sh -c "printf '%s\n' '-N INKTOY-INPUT' > iptables.INKTOY-INPUT"
mutate "INKTOY-FORWARD cierra con RETURN en lugar de DROP" sh -c "sed -i '\$d' iptables.INKTOY-FORWARD && echo '-A INKTOY-FORWARD -j RETURN' >> iptables.INKTOY-FORWARD"
mutate "INKTOY-INPUT6 sin enganchar (IPv6)" sh -c "printf '%s\n' '-P INPUT ACCEPT' > ip6tables.INPUT"
mutate "INKTOY-INPUT6 sin DROP final (IPv6)" sh -c "sed -i '\$d' ip6tables.INKTOY-INPUT6"
mutate "host sin ninguna regla (arranque en frio sin firewall)" sh -c "rm -f ./*"
# `check` es de solo lectura: su bloque solo puede consultar (-S), nunca modificar reglas.
check_block="$(sed -n '/^if \[ "\$cmd" = check \]/,/^fi$/p' "$fwsh")"
[ -n "$check_block" ] && ! grep -qE -- '"\$ipt" -w -[AIDFNXPRZE]( |$)' <<< "$check_block" && grep -q -- '"\$ipt" -w -S ' <<< "$check_block" && ok "check solo consulta (-S); no modifica reglas" || bad "el bloque check modifica reglas o no se encontro"

# 11) Orden de arranque: el firewall se aplica ANTES de Docker, sin atarse a el, y Docker no arranca sin firewall (fail-closed).
units_dir="$here/../systemd"
units_ok() { # directorio-systemd -> 0 si cumple; si no, imprime la causa
  local fw="$1/inktoy-firewall.service" dk="$1/docker.service.d/10-inktoy.conf"
  grep -qE '^Before=(.* )?docker\.service( .*)?$' "$fw" || { echo "firewall sin Before=docker.service"; return 1; }
  ! grep -qE '^(After|Requires|Requisite|BindsTo|PartOf|Wants|Upholds)=' "$fw" || { echo "firewall con dependencias que lo atan a otras unidades (ciclo o ventana)"; return 1; }
  grep -qE '^After=(.* )?inktoy-firewall\.service( .*)?$' "$dk" || { echo "drop-in de Docker sin After=inktoy-firewall.service"; return 1; }
  grep -qE '^Wants=(.* )?inktoy-firewall\.service( .*)?$' "$dk" || { echo "drop-in de Docker sin Wants=inktoy-firewall.service"; return 1; }
  ! grep -qE '^(Requires|Requisite|BindsTo)=.*inktoy-firewall' "$dk" || { echo "Docker ligado al firewall con Requires: reiniciar el firewall reiniciaria Docker"; return 1; }
  [ "$(grep -cE '^ExecStartPre=/opt/inktoy/firewall/inktoy-firewall\.sh check$' "$dk")" = 1 ] || { echo "drop-in de Docker sin ExecStartPre=... check"; return 1; }
  ! grep -qE '^ExecStartPre=-' "$dk" || { echo "ExecStartPre ignora fallos (prefijo -)"; return 1; }
  return 0
}
if cause="$(units_ok "$units_dir")"; then ok "unidades: firewall Before=docker, sin ataduras a Docker; Docker exige 'check' antes de arrancar"; else bad "unidades: $cause"; fi
umut() { # descripcion comando... (mutacion sobre una copia del directorio systemd)
  local name="$1"; shift
  rm -rf "$tmp/u"; cp -r "$units_dir" "$tmp/u"
  ( cd "$tmp/u" && "$@" )
  if units_ok "$tmp/u" > "$tmp/uout"; then bad "unidades: NO se detecta: $name"; else ok "unidades: se detecta: $name"; fi
}
umut "firewall con After=docker.service" sh -c "sed -i 's/^Before=docker.service\$/Before=docker.service\nAfter=docker.service/' inktoy-firewall.service"
umut "firewall con Requires=docker.service (cada reinicio de Docker reabre la ventana)" sh -c "sed -i 's/^Before=docker.service\$/Before=docker.service\nRequires=docker.service/' inktoy-firewall.service"
umut "firewall con Wants=network-online.target (retrasa el firewall)" sh -c "sed -i 's/^Before=docker.service\$/Before=docker.service\nWants=network-online.target/' inktoy-firewall.service"
umut "firewall sin Before=docker.service" sed -i '/^Before=docker.service$/d' inktoy-firewall.service
umut "drop-in de Docker sin la puerta ExecStartPre" sed -i '/^ExecStartPre=/d' docker.service.d/10-inktoy.conf
umut "ExecStartPre con prefijo - (ignora el fallo)" sed -i 's/^ExecStartPre=/ExecStartPre=-/' docker.service.d/10-inktoy.conf
umut "Docker con Requires=inktoy-firewall.service" sh -c "sed -i 's/^Wants=wg-quick@wg0.service inktoy-firewall.service\$/Wants=wg-quick@wg0.service\nRequires=inktoy-firewall.service/' docker.service.d/10-inktoy.conf"
umut "drop-in de Docker sin After=inktoy-firewall.service" sed -i 's/^After=wg-quick@wg0.service inktoy-firewall.service$/After=wg-quick@wg0.service/' docker.service.d/10-inktoy.conf

# 12) Vigilancia (H-17): monitor.sh y verify-exposure.sh usan el mismo `check`; el monitor eleva CRIT (no WARN).
mon="$here/../scripts/monitor.sh"; vex="$here/../firewall/verify-exposure.sh"
mon_ok() { grep -qE '"\$here/\.\./firewall/inktoy-firewall\.sh" check' "$1" && grep -qE 'emit CRIT firewall_hooked' "$1" && grep -qE 'emit OK firewall_hooked' "$1"; }
mon_ok "$mon" && ok "monitor.sh: firewall_hooked via 'check' (CRIT si falla)" || bad "monitor.sh sin la comprobacion firewall_hooked"
grep -v 'firewall_hooked' "$mon" > "$tmp/monitor.mut"; ! mon_ok "$tmp/monitor.mut" && ok "monitor.sh: se detecta la comprobacion eliminada" || bad "monitor.sh: mutacion no detectada"
sed 's/emit CRIT firewall_hooked/emit WARN firewall_hooked/' "$mon" > "$tmp/monitor.mut"; ! mon_ok "$tmp/monitor.mut" && ok "monitor.sh: se detecta la degradacion CRIT -> WARN" || bad "monitor.sh: degradacion no detectada"
grep -qE 'inktoy-firewall\.sh" check' "$vex" && ok "verify-exposure.sh --local usa 'check'" || bad "verify-exposure.sh sin 'check'"

[ "$fail" -eq 0 ] && echo "FIREWALL_STATIC_RESULT: PASS" || { echo "FIREWALL_STATIC_RESULT: FAIL"; exit 1; }
