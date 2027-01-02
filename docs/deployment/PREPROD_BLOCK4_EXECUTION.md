# Bloque 4 — orden ejecutable en el VPS (PREPROD-GATE-1)

Estado (2026-12-25): **grupo A en PASS; lo demás, preparado y sin ejecutar.** El propietario confirmó la huella por la consola KVM y ejecutó el inventario. PASS significa que el servidor es el contratado y que los accesos registrados son los suyos, no que sea seguro: SSH sigue aceptando contraseñas desde internet hasta la fase 5. No se ha cambiado nada en el VPS ni se ha creado ningún recurso en AWS. El propietario ha autorizado el grupo A y, con las condiciones de cada puerta, las fases 2 y 3. Este documento no autoriza nada: cada grupo de fases exige la autorización expresa del propietario. El porqué de cada decisión está en el [runbook](PREPROD_VPS_RUNBOOK.md); aquí están el orden, las órdenes, la puerta de salida y la vuelta atrás. Antes de la fase 1, el propietario sigue la [guía del primer acceso](PREPROD_OVH_FIRST_ACCESS.md).

Las órdenes de las fases 3 a 6, 9 y 12 (parte del servidor) se ejecutaron tal como están escritas en un Ubuntu 24.04 desechable con systemd, WireGuard, sshd, iptables y Docker reales ([QA §5.24](../qa/PREPROD_GATE_1_QA.md)). Las de AWS solo se comprobaron en su sintaxis, sin conexión. Eso no sustituye al VPS: allí cambian la red, la interfaz, el núcleo y la imagen del proveedor.

**P** propietario · **O** operador · **T1/T2** titulares del doble control · **E** ejecutor técnico.

Reglas para todo el bloque:

- Solo datos sintéticos. Ninguna contraseña, clave privada, frase, código o credencial de AWS sale del equipo o del servidor donde nace; tampoco por el chat.
- No se pasa de fase si la puerta no se cumple. Ante algo inesperado se para y se anota; no se improvisa sobre el servidor.
- Hasta terminar la fase 5 se mantiene **siempre** abierta la sesión inicial y se prueba cada cambio con otra nueva.
- La salida de las órdenes (direcciones, nombres, claves públicas) se guarda en privado, no en este repositorio.

## Grupos que se autorizan por separado

Cada grupo se autoriza con una frase del propietario, por ejemplo: «Autorizo el grupo A en el VPS-1». Los criterios completos son las puertas de cada fase; aquí están los que deciden si se sigue.

| Grupo | Fases | Hace falta antes | PASS | Parar si | Vuelta atrás |
| --- | --- | --- | --- | --- | --- |
| **A** · Inventario, solo lectura | 1 | Datos del panel y primer acceso hechos | Lo instalado es lo contratado; sin servicios ajenos | Otro sistema, menos recursos o escuchas desconocidas | No cambia nada |
| **B** · Emergencia, WireGuard y SSH | 2, 3 y 4 | A; verificación en dos pasos. Para la 4, las llaves FIDO2 y los dos titulares | Consola y rescate probados; dos dispositivos por el túnel; los cuatro intentos de SSH dan lo esperado | La consola no admite la cuenta nominal, o falla una de las llaves | Programada a los 10 min; consola; rescate |
| **C** · Endurecimiento, firewall y Docker | 5 y 6 | B | `FIREWALL_CHECK_OK` y exposición PASS, dentro y fuera, también tras reiniciar | Algún puerto responde desde fuera, o el túnel no vuelve | Programada; `inktoy-firewall.sh remove`; `apt purge` |
| **D** · Instantánea y recuperación | 7 | C; ningún secreto de InkToy en el servidor | Instantánea fechada, restaurada una vez y vuelta a crear | El panel no la ofrece o el servidor no vuelve | La propia instantánea |
| **E** · Despliegue privado sintético | 8 y 9, con el arranque de prueba | D; permiso para ensayar sin A-14, con fecha de fin | Identificadores iguales al manifiesto; configuración PASS; 34 migraciones; ERP sano solo por el túnel | Falta el permiso, un identificador no coincide o la configuración falla | Borrar datos y secretos; instantánea |
| **F** · AWS y avisos | 10 y 12 | E; cuenta con MFA y presupuesto; autorización de los recursos y de la retención | `PERMISSIONS_OK` en las tres identidades; `verify` en 0; cada aviso llega a dos personas | Una identidad puede de más, la retención no está puesta antes de la primera copia o el gasto supera 5 USD | Desactivar las claves; el ERP sigue |
| **G** · R1–R8, seguridad y rendimiento | 11 y 13 (sesiones 1 a 5) | Fase 10; T1, T2 y cajero. Para la 13, la fase 12 | R1–R8 superados; RPO ≤ 5 min tres veces; umbrales de P3 | Diferencia sin explicar en caja, stock o permisos; disco al 85 %; RPO fuera | Destruir la base sintética y repetir |
| **H** · R9 y evaluación final | 13 (sesión 6) | G; segundo VPS autorizado; el principal apagado | Operativo en ≤ 4 h solo con lo custodiado fuera | Hace falta algo que solo estaba en el servidor perdido | Volver a encender el principal; nunca los dos con ventas |

**Qué puede empezar sin esperar a nadie:** A, y de B las fases 2 y 3, en cuanto estén los datos del panel. C y D no dependen de AWS, del dominio ni del contador. E tampoco: usa un certificado de la CA privada y un nombre en el archivo `hosts` de cada equipo de prueba.

**Si las llaves FIDO2 se retrasan,** la fase 5 va antes que la 4. Es además lo más seguro: hasta entonces SSH acepta la contraseña desde internet, y con la fase 5 solo responde por el túnel. Ensayado con las órdenes de este documento (1, 2, 3, 5, reinicio, 4 y 6; [QA §5.27](../qa/PREPROD_GATE_1_QA.md)). La fase 4 sigue siendo obligatoria y no se sustituye: sin ella `verify-exposure.sh --local` da FAIL, así que la fase 6 no tiene PASS y los grupos D y E no empiezan.

**El orden entre F y G es el de las fases:** 10 → 11 → 12 → 13. Varias alarmas solo se pueden provocar con la aplicación en marcha, y tienen que estar activas antes de medir.

## Quién puede hacer cada cosa

| Solo el propietario o los titulares | El agente, con autorización y acceso por el túnel | El agente, ya, sin acceso |
| --- | --- | --- |
| Panel de OVHcloud: verificación en dos pasos, consola, modo de rescate, instantánea | Fases 1, 3, 5 y 6: inventario, WireGuard, firewall y Docker, con la vuelta atrás programada | Rellenar plantillas, construir y escanear el release, preparar los datos sintéticos |
| Contraseñas, PIN y toque de las llaves, frase de cifrado, claves de AWS | Fase 4, con el titular delante de su llave; fase 9, salvo teclear secretos | Restaurar y medir fuera del VPS con datos sintéticos |
| Cuenta de AWS, bucket, usuarios, alarmas y confirmación de correos | Fases 10 a 13 en el servidor: copias, migraciones, ensayos, mediciones | Analizar los resultados y actualizar la matriz |
| DNS, compras y cada autorización | — | — |

El agente no recibe ni teclea ningún secreto: los pasos que los necesitan los ejecuta la persona en su propia sesión.

## Fase 0 · Datos y decisiones antes de entrar (P)

| Hace falta | Para qué fase |
| --- | --- |
| Sistema, región, IPv4 e IPv6 del VPS y nombre del usuario inicial | 1 |
| Verificación en dos pasos activa en la cuenta del proveedor y códigos de respaldo guardados fuera | 2 |
| Dos titulares distintos, cada uno con dos llaves FIDO2 (uso y reserva) que admitan Ed25519 | 4 |
| Lista de equipos: nombre, local y tipo (caja o administración) | 3 |
| **Decisión sobre la puerta A-14.** Hoy el release no la supera (79 filas) y el runbook §9 bis impide cargarlo. Para ensayar con datos sintéticos en un entorno cerrado hace falta un permiso expreso y limitado a eso; no es una excepción ni cambia la política | 8 |
| Nombre del ERP en el DNS y tipo de certificado | 9 |
| Cuenta de AWS en plan de pago, raíz protegida, presupuesto, región y nombre del bucket ([procedimiento](PREPROD_AWS_PROCEDURE.md) §1 a §3) | 10 |
| Autorización de la retención de 28 días en S3 ([procedimiento](PREPROD_AWS_PROCEDURE.md#5--retención-de-28-días-propuesta-pendiente-de-autorización-expresa) §5) | 10 |

## Fase 1 · Inventario, solo lectura (O)

```bash
. /etc/os-release; echo "$PRETTY_NAME"; uname -rm; systemd-detect-virt; nproc; free -m; lsblk -o NAME,SIZE,TYPE,MOUNTPOINT; df -h /
ip -br addr; ip -4 route; ip -6 route; ip -o route get 1.1.1.1     # el nombre tras `dev` es la interfaz pública
sudo ss -Hltnup; sudo iptables -S; sudo ip6tables -S; iptables --version
swapon --show; awk -F: '$3==0 || ($3>=1000 && $3<65534) {print $1, $7}' /etc/passwd; getent group sudo; sudo ls /etc/sudoers.d; sudo nft list tables; systemctl list-units --type=service --state=running --no-legend --plain
sudo cat /etc/netplan/*.yaml; cat /proc/sys/net/ipv6/conf/all/disable_ipv6; dpkg -l docker-ce docker.io wireguard-tools qemu-guest-agent 2>/dev/null | grep ^ii
for u in ssh.service ssh.socket ufw nftables docker; do echo "$u $(systemctl is-enabled $u 2>/dev/null)"; done; ls /etc/ssh/sshd_config.d; sudo sshd -T | grep -Ei '^(port|listenaddress|passwordauthentication|permitrootlogin)'
timedatectl; systemctl --failed; apt list --upgradable 2>/dev/null | wc -l
ls -l /dev/virtio-ports/ 2>/dev/null; systemctl is-active qemu-guest-agent                          # agente para la instantánea
for r in us-east-2 ca-central-1 eu-west-1 eu-central-1; do echo "$r $(curl -so /dev/null -m 5 -w '%{time_connect}' https://s3.$r.amazonaws.com) s"; done      # latencia; sin cuenta
```

**Puerta:** Ubuntu Server 24.04 LTS x86_64, 2 vCPU, unos 4 GB y unos 40 GB, `iptables` con `nf_tables`, sin servicios ajenos. Que falte la IPv6 global no impide el PASS: el proveedor puede entregar el servidor solo con IPv4 activa; se anota y se configura tras la fase 5. **Parar si** el sistema es otro: se reinstala desde el panel ahora, que está vacío.

## Fase 2 · Entradas de recuperación, antes de tocar SSH (P y O)

1. Primer acceso, cambio de la contraseña temporal y comprobación de la huella: [guía del propietario](PREPROD_OVH_FIRST_ACCESS.md#4--primer-acceso-por-ssh-10-min).
2. **Antes de cambiar nada,** comprobar que no hay accesos ajenos, archivos de paquetes alterados (`sudo dpkg --verify`), claves autorizadas ni tareas desconocidas. **Parar si** aparece algo sin explicación.
3. **Menú de arranque visible.** Las imágenes de nube suelen ocultarlo (`GRUB_TIMEOUT=0`), y entonces la consola no deja elegir el núcleo anterior. Mirarlo con `grep 'set timeout' /boot/grub/grub.cfg`; si es 0:

   ```bash
   printf 'GRUB_TIMEOUT=10\nGRUB_TIMEOUT_STYLE=menu\nGRUB_RECORDFAIL_TIMEOUT=10\n' | sudo tee /etc/default/grub.d/99-inktoy-menu.cfg && sudo update-grub
   ```

4. **Modo de rescate,** probado una vez con el servidor vacío y **antes** de actualizar ([guía](PREPROD_OVH_FIRST_ACCESS.md#5--modo-de-rescate-20-min)). Al volver, comprobar en la consola que el menú de arranque se ve.
5. Actualizar y reiniciar: `sudo apt update && sudo apt full-upgrade -y && sudo reboot`. Comprobar `systemctl is-enabled unattended-upgrades`, que la hora esté sincronizada y que `uname -r` sea el núcleo nuevo. Vuelta atrás: *Advanced options* en el menú de arranque; si no, rescate.
6. Crear la cuenta nominal del operador (la contraseña la teclea su titular):

   ```bash
   sudo groupadd -f inktoy-admin && sudo adduser NOMBRE && sudo usermod -aG sudo,inktoy-admin NOMBRE
   ```

7. **Consola KVM del panel:** entrar con la cuenta nominal y su contraseña. El teclado puede ser otro: antes, escribir en `login:` caracteres de prueba que **no** sean la contraseña (por ejemplo `zy-_/:;@#1`), comprobar que salen iguales y borrarlos. La contraseña nunca se escribe donde se vea. Es la única entrada por consola y, **hasta la fase 5, también vale por SSH desde internet**: larga, al azar y guardada en el gestor.

**Puerta:** las dos entradas probadas y anotadas (quién, cuándo). Ninguna pasa por WireGuard ni por FIDO2: las protege la verificación en dos pasos del proveedor. **Parar si** la consola no admite la cuenta nominal.

## Fase 3 · Artefactos y WireGuard (O)

En el equipo de compilación, desde el commit aprobado y con el árbol limpio. `git archive` conserva los permisos de ejecución; copiar la carpeta desde Windows no:

```bash
git archive --format=tar.gz -o inktoy-deploy.tar.gz HEAD deploy/production && sha256sum inktoy-deploy.tar.gz
```

En el servidor, tras copiarlo y comprobar el SHA-256:

```bash
sudo mkdir -p /opt/inktoy /etc/inktoy && sudo tar -xzf inktoy-deploy.tar.gz -C /opt/inktoy --strip-components=2 --no-same-owner
grep -rhoE '/opt/inktoy/[^ ]+\.sh' /opt/inktoy/systemd | sort -u | while read -r f; do [ -x "$f" ] || echo "SIN PERMISO $f"; done   # no debe salir nada
sudo apt install -y wireguard-tools iptables
sudo sh -c 'umask 077; cd /etc/wireguard; wg genkey > server.key
  sed -n "/^\[Interface\]/,/^SaveConfig/p" /opt/inktoy/wireguard/wg0.conf.example | sed "s#<CLAVE_PRIVADA_DEL_SERVIDOR>#$(cat server.key)#" > interface.conf; echo >> interface.conf'
sudo sh -c 'wg pubkey < /etc/wireguard/server.key'                          # pública: va en cada dispositivo
sudo /opt/inktoy/wireguard/wg-device.sh add --id ADMIN-01 --type admin --pubkey <PUBLICA_DEL_DISPOSITIVO>
sudo systemctl enable --now wg-quick@wg0
```

La clave privada se genera en cada dispositivo (`client-device.conf.example`). La clave previa compartida se muestra una sola vez y la teclea el titular.

**Puerta:** desde el equipo de administración responde `ping 10.77.0.1`; `ip route` muestra `10.77.0.0/22 dev wg0`. Dar de alta un segundo dispositivo **con el túnel ya levantado** y comprobar que también responde. **Vuelta atrás:** `sudo systemctl disable --now wg-quick@wg0`; el acceso inicial no ha cambiado.

## Fase 4 · SSH con FIDO2 (O, con cada titular)

1. La llave debe admitir **Ed25519**: sshd solo acepta `sk-ssh-ed25519` (en YubiKey, firmware 5.2.3 o posterior). Se crea y se usa desde Windows, con su propio OpenSSH (`C:\Windows\System32\OpenSSH`, 8.9 o posterior). Ubuntu en WSL no ve la llave USB; Yubico documenta cómo pedírsela a Windows con `SSH_SK_HELPER` ([guía](https://developers.yubico.com/SSH/Securing_SSH_and_git_with_FIDO2_on_WSL2.html)), sin probar aquí. En el equipo del titular, una vez por llave y con otro nombre de archivo para cada una: `ssh-keygen -t ed25519-sk -O verify-required`. Añadir las **dos** públicas a `~/.ssh/authorized_keys` de la cuenta nominal.
2. Antes de cerrar nada, entrar **por el túnel** con cada llave: `ssh NOMBRE@10.77.0.1`. Debe pedir PIN y toque.
3. Programar la vuelta atrás, aplicar y comprobar:

   ```bash
   sudo systemd-run --quiet --collect --on-active=600 --timer-property=AccuracySec=1s --unit=ssh-vuelta sh -c 'mv /etc/ssh/sshd_config.d/10-inktoy.conf /root/ && systemctl restart ssh'
   sudo install -m 0644 /opt/inktoy/ssh/10-inktoy.conf /etc/ssh/sshd_config.d/10-inktoy.conf
   sudo install -D -m 0644 /opt/inktoy/systemd/ssh.service.d/10-inktoy.conf /etc/systemd/system/ssh.service.d/10-inktoy.conf
   sudo mkdir -p /run/sshd && sudo sshd -t && sudo sshd -T | grep -Ei '^(listenaddress|passwordauthentication|authenticationmethods|pubkeyauthoptions|allowgroups)'
   sudo systemctl daemon-reload && sudo systemctl disable --now ssh.socket && sudo systemctl enable ssh.service && sudo systemctl restart ssh.service
   ```

4. Desde otra ventana: entra por el túnel con llave; **no** entra por la IP pública, ni con contraseña, ni con una clave normal.
5. Solo entonces, cancelar la vuelta atrás: `sudo systemctl stop ssh-vuelta.timer`. Bloquear el usuario inicial: `sudo usermod -L -s /usr/sbin/nologin ubuntu`.

El nombre `10-inktoy.conf` importa: sshd conserva el primer valor que lee y un `50-cloud-init.conf` con la contraseña permitida ganaría a un `50-inktoy.conf`.

**Puerta:** los cuatro intentos del paso 4 dan lo esperado con ambas llaves. **Vuelta atrás:** la programada; si falla, consola KVM; si falla, modo de rescate.

## Fase 5 · Firewall IPv4 e IPv6, antes de instalar Docker (O)

```bash
IF=$(ip -o route get 1.1.1.1 | sed -E 's/.* dev ([^ ]+).*/\1/'); echo "INKTOY_EXT_IF=$IF" | sudo tee /etc/inktoy/firewall.env
INKTOY_EXT_IF=$IF /opt/inktoy/firewall/inktoy-firewall.sh print          # revisar: no cambia nada
sudo cp /opt/inktoy/systemd/inktoy-firewall.service /etc/systemd/system/ && sudo systemctl daemon-reload
sudo systemd-run --quiet --collect --on-active=600 --timer-property=AccuracySec=1s --unit=fw-vuelta /opt/inktoy/firewall/inktoy-firewall.sh remove
sudo systemctl start inktoy-firewall && sudo /opt/inktoy/firewall/inktoy-firewall.sh check
```

Con una sesión **nueva** por el túnel funcionando: `sudo systemctl stop fw-vuelta.timer && sudo systemctl enable inktoy-firewall`. No habilitarlo antes: mientras no lo esté, un reinicio también deshace el cambio.

Desde un equipo **externo** (sin túnel; por ejemplo, con los datos del teléfono): `verify-exposure.sh --remote <IPv4> <IPv6>`.

**Puerta:** `FIREWALL_CHECK_OK` y `VERIFY_EXPOSURE_REMOTE: PASS` en IPv4 y en IPv6. Reiniciar el servidor y repetir ambas: los túneles tardaron unos 17 s en volver en el ensayo. **Vuelta atrás:** la programada, o `inktoy-firewall.sh remove` desde la consola.

El firewall de red del proveedor es opcional y no sustituye a este: solo cubre IPv4 y no conserva el estado de las conexiones. Si se activa, debe dejar pasar UDP 51820. Sirve como **protección temporal** hasta esta fase, con autorización: permitir TCP 22 solo desde la dirección del propietario y denegarlo al resto; lo que no coincide con ninguna regla pasa. **Desactivarlo antes de comprobar la exposición:** si no, se estaría probando el del proveedor y no este.

**IPv6, solo después de la puerta anterior.** Si el inventario no mostró una IPv6 global, se añade la del panel en un archivo propio de netplan (`/128`, con la puerta de enlace `on-link`) y se prueba con `sudo netplan try`, que la deshace sola a los 2 min si no se confirma. Después, `verify-exposure.sh --remote` con las dos direcciones desde un equipo que tenga IPv6: sin ella, el resultado de IPv6 no prueba nada. Ningún servicio de InkToy la necesita; si no se activa, se anota y las reglas de IPv6 quedan puestas igualmente.

## Fase 6 · Docker Engine y Compose (O)

La puerta de arranque y la configuración van **antes** que el paquete, porque al instalarse Docker arranca solo:

```bash
sudo install -D -m 0644 /opt/inktoy/docker/daemon.json /etc/docker/daemon.json
sudo install -D -m 0644 /opt/inktoy/systemd/docker.service.d/10-inktoy.conf /etc/systemd/system/docker.service.d/10-inktoy.conf
sudo systemctl daemon-reload && sudo /opt/inktoy/firewall/inktoy-firewall.sh check
sudo install -d -m 0755 /etc/apt/keyrings && sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
echo "deb [arch=amd64 signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu noble stable" | sudo tee /etc/apt/sources.list.d/docker.list
sudo apt update && sudo apt install -y docker-ce docker-ce-cli containerd.io docker-compose-plugin
docker --version; docker compose version; sudo /opt/inktoy/firewall/inktoy-firewall.sh check
```

| Prueba | Resultado esperado |
| --- | --- |
| `sudo systemctl restart docker` y `check` | `FIREWALL_CHECK_OK` |
| `sudo iptables -D DOCKER-USER -j INKTOY-FORWARD` y reiniciar Docker | Docker **no** arranca. Reparar: `systemctl restart inktoy-firewall`, `systemctl reset-failed docker docker.socket`, `systemctl start docker` |
| Reiniciar el servidor | Todo vuelve solo; `check` correcto; `systemctl --failed` vacío |
| `verify-exposure.sh --local` y `--remote` | PASS. Una escucha UDP 546 sería el cliente DHCPv6 de la imagen: anotarla y decidir, no ocultarla |

**Puerta:** las cuatro. **Vuelta atrás:** `sudo apt purge docker-ce containerd.io`; aún no hay datos.

## Fase 7 · Punto de retorno de la infraestructura (P)

1. Preparar el agente que deja el disco coherente, si `systemctl is-active qemu-guest-agent` no responde ya `active`: `sudo apt install -y qemu-guest-agent && sudo reboot`, y después `systemctl is-active qemu-guest-agent`.
2. Crear la instantánea desde el panel, con nombre y fecha, **antes de cualquier secreto de InkToy**.
3. Probarla ahora, que no hay datos: `sudo touch /root/despues-de-la-instantanea`, restaurarla desde el panel y comprobar que el archivo no está, que se entra por el túnel, `inktoy-firewall.sh check` y `systemctl --failed`.
4. **Volver a crearla:** el proveedor la elimina al restaurarla.

**Puerta:** los cuatro pasos y la nueva instantánea con fecha en el panel.

Solo cabe una, el VPS no responde mientras se crea y restaurarla borra el estado actual sin vuelta atrás. Contiene la clave de WireGuard del servidor: si se restaura, los dispositivos siguen valiendo, incluidos los revocados después; repasar `wg-device.sh list`.

**Nunca se restaura cuando ya haya datos comerciales:** para eso está el PITR. La copia Standard del proveedor es semanal, conserva un solo punto y está en su mismo centro: es un complemento.

## Fase 8 · Release construido fuera del VPS (E)

```bash
bash deploy/production/scripts/build-release.sh --out <DIR_FUERA_DEL_REPO> --save        # commit aprobado, árbol limpio
bash deploy/production/security/trivy-scan.sh scan …                                      # SECURITY_SCAN; hoy: FAIL por A-14
```

Copiar por el túnel los `.tar`, `release-manifest.json` y `SHA256SUMS`; en el servidor, `sha256sum -c SHA256SUMS`, `docker load -i …` y comprobar que `docker image inspect <id del manifiesto>` resuelve cada imagen (H-15). **Puerta:** los tres identificadores coinciden, el escaneo del día está **completo** (sin `COVERAGE_JAVA`: el índice de Trivy tarda unos días en conocer una versión nueva, [QA §5.26](../qa/PREPROD_GATE_1_QA.md)) y existe la decisión de la fase 0 sobre A-14. **Parar si** falta esa decisión.

Qué se pide al propietario, con estas palabras: «Autorizo cargar en el VPS el release `<commit>` para los ensayos R1–R9 y P3, solo con datos sintéticos, sin acceso público y hasta `<fecha>`». No es una excepción de seguridad, no cambia la política ni el resultado de A-14 y no sirve para datos reales ni para el piloto.

## Fase 9 · Configuración y secretos (O; P la frase de cifrado)

```bash
sudo /opt/inktoy/scripts/provision-config.sh --config /srv/inktoy/config --data /srv/inktoy/data --secrets /srv/inktoy/secrets --server-name <HOST> \
  --environment preprod --s3-endpoint s3.<REGION>.amazonaws.com --s3-region <REGION> --s3-bucket <BUCKET> --s3-uri-style host
sudo install -m 0644 /opt/inktoy/inktoy.env.example /etc/inktoy/inktoy.env && sudoedit /etc/inktoy/inktoy.env      # imágenes por id, origen exacto
sudo install -m 0644 /opt/inktoy/profiles/vps-1.env /etc/inktoy/profile.env
sudo sh -c 'umask 077; cd /srv/inktoy/secrets; for s in pg_bootstrap_password web_db_password migrator_db_password; do openssl rand -base64 33 | tr -d "\n=" | tr "+/" "-_" > $s; done
  openssl rand -base64 32 | tr -d "\n" > auth_throttle_key'
sudo install -m 0600 /opt/inktoy/postgres/pgbackrest-secrets.conf.example /srv/inktoy/secrets/pgbackrest-secrets.conf && sudoedit /srv/inktoy/secrets/pgbackrest-secrets.conf
```

La frase de cifrado de las copias nace en el gestor del propietario y tiene una copia fuera antes de usarse: **sin ella las copias no se leen**. Los certificados salen de `make-internal-pki.sh`, ejecutado en un equipo que no sea el servidor, y la clave de la CA no viaja; el de Nginx, según el runbook §8. Después:

```bash
sudo /opt/inktoy/scripts/apply-secret-permissions.sh --secrets /srv/inktoy/secrets
sudo /opt/inktoy/scripts/validate-config.sh --config /srv/inktoy/config --secrets /srv/inktoy/secrets --env /etc/inktoy/inktoy.env
```

**Puerta:** `VALIDATE_CONFIG_RESULT: PASS` sin `--allow-placeholders`, y rechazo de una clave que no sea pareja. **Vuelta atrás:** borrar `/srv/inktoy`; todavía no hay datos.

### Arranque de prueba sin AWS (grupo E, solo si S3 aún no está listo)

Sirve para ver el ERP en marcha por el túnel antes de tener la cuenta de AWS. Ensayado en local: `migrate.sh` termina bien, los tres servicios quedan sanos y PostgreSQL acumula el WAL que no puede archivar ([QA §5.26](../qa/PREPROD_GATE_1_QA.md)).

1. En la orden de arriba, `--s3-endpoint s3.invalid --s3-region pendiente --s3-bucket pendiente`: nombres que no existen, para no llamar a AWS con claves de ejemplo. `pgbackrest-secrets.conf` se queda como viene.
2. Certificado de la CA privada: `make-internal-pki.sh --nginx-host <HOST>`. En cada equipo de prueba, instalar esa CA y añadir `10.77.0.1 <HOST>` al archivo `hosts`.
3. `sudo /opt/inktoy/scripts/migrate.sh --env-file /etc/inktoy/inktoy.env --profile-file /etc/inktoy/profile.env`, y `verify-exposure.sh` dentro y fuera.
4. Comprobar solo lo que no crea datos que haya que conservar: página, inicio de sesión rechazado, emisión `DISABLED`, memoria y disco.

**Límite: 4 horas.** Sin S3 no hay copias y `monitor.sh` da CRIT de WAL, como debe. Con actividad se acumula un archivo de 16 MB por minuto. **Parar antes** si `pg_wal` pasa de 2 GB.

**Al terminar, siempre,** aunque haya ido bien; la fase 10 empieza con la base vacía:

```bash
dc() { sudo docker compose --env-file /etc/inktoy/inktoy.env --env-file /etc/inktoy/profile.env -f /opt/inktoy/docker-compose.yml "$@"; }
dc --profile migrate down
sudo rm -rf /srv/inktoy/data/postgres/pgdata                      # solo datos sintéticos del arranque de prueba
sudo rm /srv/inktoy/config/postgres/pgbackrest.conf               # provision-config.sh no sobrescribe un archivo que ya existe
```

Después se repite `provision-config.sh` con la región y el bucket reales, y `sudo grep -c invalid /srv/inktoy/config/postgres/pgbackrest.conf` debe dar `0`.

## Fase 10 · Amazon S3, IAM y pgBackRest (P crea; O configura)

En el equipo de compilación se rellenan las plantillas, que no contienen secretos:

```bash
bash deploy/production/aws/render.sh --environment preprod --region <REGION> --account-id <CUENTA> --bucket <BUCKET> --vps-ipv4 <IPV4_PUBLICA> --out <DIR_FUERA_DEL_REPO>
```

El propietario crea el bucket y las identidades con el [procedimiento de AWS](PREPROD_AWS_PROCEDURE.md) (§4 a §6). Las claves se escriben directamente donde van a vivir: `backup` en `pgbackrest-secrets.conf`, `monitor` en el archivo de la fase 12 y `recovery` **fuera del VPS**. Antes de seguir, `sudo grep -c EXAMPLE /srv/inktoy/secrets/pgbackrest-secrets.conf` debe dar `0`: `validate-config.sh` no mira ese archivo por dentro.

```bash
dc() { sudo docker compose --env-file /etc/inktoy/inktoy.env --env-file /etc/inktoy/profile.env -f /opt/inktoy/docker-compose.yml "$@"; }
dc up -d --wait postgres          # vuelve cuando responde el servidor definitivo, también en la primera inicialización
dc exec -T -u postgres postgres pgbackrest --stanza=inktoy stanza-create
sudo /opt/inktoy/scripts/backup-pgbackrest.sh --env-file /etc/inktoy/inktoy.env --profile-file /etc/inktoy/profile.env --type full
sudo sh -c 'cp /opt/inktoy/systemd/inktoy-backup-full.* /opt/inktoy/systemd/inktoy-backup-diff.* /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now inktoy-backup-full.timer inktoy-backup-diff.timer'
```

| Prueba con el bucket real | Esperado |
| --- | --- |
| `verify-permissions.sh` con `backup` y `monitor` en el VPS y con `recovery` fuera ([§7](PREPROD_AWS_PROCEDURE.md#7--pruebas-negativas)) | `PERMISSIONS_OK` en las tres |
| Simulador de IAM: otra dirección y cambios de configuración | Nada permitido |
| `pgbackrest expire` | Termina bien y las versiones anteriores siguen existiendo |
| `pgbackrest verify` | Código 0 |

**Puerta:** las cuatro, y el WAL protegido **antes** de migrar. **Vuelta atrás:** desactivar la clave de `backup`. El bucket no se puede vaciar mientras dure la retención: es lo que se busca.

El temporizador de la copia lógica (`inktoy-backup-logical`) **no se habilita** todavía: falta decidir el segundo proveedor.

## Fase 11 · Aplicación y ensayos R1–R9 (E y O, con T1 y T2)

| Ensayo | Cómo | Aceptación |
| --- | --- | --- |
| R1–R2 | `migrate.sh --env-file … --profile-file …` | `MIGRATE_OK` a la primera, 34 migraciones, `HARDEN_OK` |
| R3–R4 | Matriz de privilegios; cuentas semilla | Matriz idéntica a la local; 4 semillas inactivas |
| R5 | T1 y T2, runbook §2.1 | Sin permisos manuales; la autoaprobación se rechaza |
| R6 | T1 y T2 | Los dos casos, con la emergencia añadida y retirada |
| R7 | Cajero y ADMIN sintéticos, caja abierta | Cierre cuadrado y W1 |
| R8 | Fase 13, restaurando fuera del VPS | Contenido idéntico y RPO **medido** |
| R9 | Segundo servidor, solo con lo custodiado fuera; RTO **medido** | Operativo; repetido tras ocultar las copias con marcadores de borrado, con `--repo-target-time` |

**Secuencia, para no repetir preparativos.** Las sesiones 1 a 3 son de esta fase; las 4 a 6, de la 13, con las alarmas de la 12 ya activas:

| Sesión | Qué se agrupa | Quién |
| --- | --- | --- |
| 1 | R1 a R4, B-18 (`migrate.sh` a la primera) y B-20 | O y E |
| 2 | R5, R6 y recuperación de administradores | T1, T2 y E |
| 3 | R7: turno sintético completo, cierre con diferencia, W1 y conciliación contra el papel | Cajero, ADMIN y E |
| 4 | Ráfaga y carga sostenida de P3, que también provocan la alarma de CPU y dan el volumen real de S3 | E |
| 5 | Tres cortes de RPO, que también provocan las alarmas de WAL y de «sin datos» | O y E |
| 6 | R9 y RTO, con el VPS principal apagado | O, T1, T2 y E |

Las sesiones 1 a 5 no necesitan otro servidor. **El segundo VPS se contrata solo cuando 1 a 5 estén superadas** y con autorización propia. En R9 el servidor nuevo tiene otra IPv4: antes de habilitar sus copias hay que renovar las políticas de `backup` y `monitor` ([§6](PREPROD_AWS_PROCEDURE.md#6--tres-identidades-independientes-p)); hasta entonces se restaura con `recovery`.

**Tras restaurar, siempre en este orden:** servidor anterior apagado y sin red → restaurar → cuentas nominales → revocación global de sesiones → operaciones `PREPARED` conciliadas una a una → caja, ventas y stock contra el papel → `amcheck` → abrir el tráfico. Nunca dos servidores aceptando ventas.

## Fase 12 · CloudWatch y SNS (P crea; O activa)

Va **antes** de medir: las cargas y los cortes de la fase 13 también tienen que hacer saltar estas alarmas.

En CloudShell. El nombre del tema debe ser ese: es el que llevan las alarmas. Antes de crearlas, probar el camino con `aws sns publish --topic-arn $T --subject InkToy --message prueba`.

```bash
T=$(aws sns create-topic --name inktoy-preprod-alertas --query TopicArn --output text)
aws sns subscribe --topic-arn $T --protocol email --notification-endpoint <CORREO>      # una vez por destinatario; cada uno confirma desde su correo
jq -c '.[]' alarms.json | while read -r a; do aws cloudwatch put-metric-alarm --cli-input-json "$a"; done
```

En el VPS:

```bash
sudo install -m 0644 /opt/inktoy/cloudwatch.env.example /etc/inktoy/cloudwatch.env && sudoedit /etc/inktoy/cloudwatch.env
sudo install -m 0600 /dev/null /etc/inktoy/cloudwatch-credentials && sudoedit /etc/inktoy/cloudwatch-credentials      # access_key_id=…  y  secret_access_key=…
sudo sh -c 'cp /opt/inktoy/systemd/inktoy-monitor.* /opt/inktoy/systemd/inktoy-metrics.service /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now inktoy-monitor.timer'
journalctl -u inktoy-monitor -u inktoy-metrics -n 60 --no-pager      # METRICS_PUBLISHED count=10
```

| Alarma | Cómo se provoca | Se deshace |
| --- | --- | --- |
| Sin datos (latido) | `systemctl stop inktoy-monitor.timer` | `start` |
| Comprobaciones en CRIT y servicios no sanos | Detener `frontend` 4 min | Arrancarlo |
| WAL sin proteger | `docker network disconnect inktoy_egress <contenedor de postgres>` durante 6 min, con escrituras | `docker network connect …` |
| CPU | Durante la carga sostenida de P3 (fase 13, sesión 4): es la única que se completa después | — |
| Memoria, disco, `pg_wal`, antigüedad de copias y certificado | `aws cloudwatch set-alarm-state --state-value ALARM --state-reason ensayo --alarm-name …`: acredita **solo** el aviso; el umbral se probó en local con datos sintéticos | Vuelve sola |
| Fallo de AWS | Credencial incorrecta durante 5 min: el ERP y `monitor.sh` siguen igual y salta el latido | Restaurar la credencial |

**Puerta:** cada aviso, salvo el de CPU, llega a los dos destinatarios, con la demora anotada, y el de «sin datos» funciona con el VPS apagado. Sin ella no empieza la fase 13. **Vuelta atrás:** borrar `/etc/inktoy/cloudwatch-credentials`; InkToy no lo nota.

## Fase 13 · Medir RPO y RTO, B-20 y P3 (E)

**Antes de empezar:** alarmas de la fase 12 activas y las diez en estado OK, copia completa del día y `pgbackrest verify` en 0.

**RPO.** En una base aparte (`create database rpo`, tabla `marca(at timestamptz default clock_timestamp())`) un proceso inserta una marca cada segundo. En un momento no anunciado se corta la salida de PostgreSQL y se da el servidor por perdido. Se restaura **solo desde S3**, fuera del VPS y con la identidad de recuperación ([§8](PREPROD_AWS_PROCEDURE.md#8--restaurar-fuera-del-vps-con-la-identidad-de-recuperación-o)): RPO = hora del corte − última marca recuperada. Tres veces como mínimo: con actividad normal, con actividad baja y **a los 3 o 4 min de reiniciar PostgreSQL** (H-32: corregido en local, falta comprobarlo aquí). Aceptación: ≤ 5 min en todas. Cada corte debe hacer llegar también los avisos de WAL y de «sin datos»: se anota la demora. Si S3 no responde, el RPO crece lo que dure el corte.

**RTO.** El reloj empieza al declarar la pérdida y termina cuando un usuario sintético inicia sesión y ve su caja: incluye crear el servidor, las fases 3 a 9 y la restauración. Aceptación: ≤ 4 h.

**B-20.** Procesos, capacidades efectivas y puertos de cada contenedor en el VPS, contra las condiciones de cada dictamen. La evidencia es privada.

```bash
for c in $(sudo docker ps -q); do
  sudo docker inspect -f '{{.Name}} usuario={{.Config.User}} solo_lectura={{.HostConfig.ReadonlyRootfs}} quitadas={{.HostConfig.CapDrop}} anadidas={{.HostConfig.CapAdd}} {{.HostConfig.SecurityOpt}} puertos={{json .NetworkSettings.Ports}}' $c
  sudo grep -E '^(CapEff|CapBnd|NoNewPrivs|Seccomp):' /proc/$(sudo docker inspect -f '{{.State.Pid}}' $c)/status; sudo docker top $c -eo pid,user,args
done
```

| Obligación | Comprobación en el VPS | Se cumple si |
| --- | --- | --- |
| B-20 | La orden anterior | Sin root; `CapEff` y `CapBnd` a cero; `NoNewPrivs: 1`; `Seccomp: 2`; solo lectura; PostgreSQL solo en `127.0.0.1`; ningún proceso ajeno al servicio |
| B-20 | Consumidores de XML y componentes ausentes, según el expediente privado | Igual que en la imagen escaneada: mismo identificador que el manifiesto |
| B-19 | Cruce de los resultados de B-20 con cada expediente | Cada condición marcada como cumplida o incumplida. La decisión por CVE sigue siendo del propietario |
| B-22 | El día de la fase 8: base de Trivy actualizada y rastreador de Debian para los CVE abiertos | Filas iguales o menos. Si hay corrección publicada, se reconstruye antes de cargar |

**P3.** Umbrales sin cambios (A-01 a A-05): ráfaga de 3–4 cajas y carga sostenida, con memoria, disco y `steal` anotados. VPS-2 solo si falla por CPU o memoria con evidencia.

## Fase 14 · Pendientes de P4, P5 y P6

Lo que se puede adelantar sin el VPS, las contingencias, la lista del piloto y los criterios GO/NO-GO están en [PREPROD_PILOT_PREPARATION.md](PREPROD_PILOT_PREPARATION.md). En el servidor quedan:

- **P4 (fiscal):** comprobar que la emisión está **DISABLED** en el VPS y que no hay salida hacia SUNAT; escribir y ensayar con T1 el registro manual en SOL y su conciliación diaria con las ventas.
- **P5 (dispositivos):** Chrome y Edge en cada caja, impresora y lector reales, corte de red a mitad de un cobro, impresora sin papel, y baja de un dispositivo en 15 min o menos.
- **P6 (operación):** criterios de suspensión del piloto firmados, quién recibe y atiende cada alarma, destino de los registros (A-11) y rotación de claves cada 90 días.

## Qué no acredita este bloque

Deja el entorno acreditado **para ensayos**. No cierra P1, A-14 ni PREPROD-GATE-1, y no autoriza datos reales, el piloto ni producción.

## Fuentes

OVHcloud: [primeros pasos](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/starting-with-a-vps), [consola KVM](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-kvm-for-vps), [modo de rescate](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/rescue), [IPv6](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/configure-ipv6), [instantáneas](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-snapshots-on-a-vps), [copias automáticas](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-automated-backups-on-a-vps) y [firewall de red](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/dedicated-servers/firewall-network). Docker: [instalación en Ubuntu](https://docs.docker.com/engine/install/ubuntu/). AWS y Let's Encrypt: runbook §6 y §8. Llaves FIDO2: [guía de SSH de Yubico](https://developers.yubico.com/SSH/Securing_SSH_with_FIDO2.html). Consultadas en diciembre de 2026.
