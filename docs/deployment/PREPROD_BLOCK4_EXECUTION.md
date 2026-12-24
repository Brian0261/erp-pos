# Bloque 4 — orden ejecutable en el VPS (PREPROD-GATE-1)

Estado (2026-12-24): **preparado, sin ejecutar.** El VPS está contratado; no se ha accedido a él ni se ha creado ningún recurso en AWS. Este documento no autoriza nada: cada grupo de fases exige la autorización expresa del propietario. El porqué de cada decisión está en el [runbook](PREPROD_VPS_RUNBOOK.md); aquí están el orden, las órdenes, la puerta de salida y la vuelta atrás.

Las órdenes de las fases 3 a 6, 9 y 13 (parte del servidor) se ejecutaron tal como están escritas en un Ubuntu 24.04 desechable con systemd, WireGuard, sshd, iptables y Docker reales ([QA §5.24](../qa/PREPROD_GATE_1_QA.md)). Las de AWS solo se comprobaron en su sintaxis, sin conexión. Eso no sustituye al VPS: allí cambian la red, la interfaz, el núcleo y la imagen del proveedor.

**P** propietario · **O** operador · **T1/T2** titulares del doble control · **E** ejecutor técnico.

Reglas para todo el bloque:

- Solo datos sintéticos. Ninguna contraseña, clave privada, frase, código o credencial de AWS sale del equipo o del servidor donde nace; tampoco por el chat.
- No se pasa de fase si la puerta no se cumple. Ante algo inesperado se para y se anota; no se improvisa sobre el servidor.
- Hasta terminar la fase 5 se mantiene **siempre** abierta la sesión inicial y se prueba cada cambio con otra nueva.
- La salida de las órdenes (direcciones, nombres, claves públicas) se guarda en privado, no en este repositorio.

## Fase 0 · Datos y decisiones antes de entrar (P)

| Hace falta | Para qué fase |
| --- | --- |
| Sistema, región, IPv4 e IPv6 del VPS y nombre del usuario inicial | 1 |
| Verificación en dos pasos activa en la cuenta del proveedor y códigos de respaldo guardados fuera | 2 |
| Dos titulares distintos, cada uno con dos llaves FIDO2 (uso y reserva) | 4 |
| Lista de equipos: nombre, local y tipo (caja o administración) | 3 |
| **Decisión sobre la puerta A-14.** Hoy el release no la supera (79 filas) y el runbook §9 bis impide cargarlo. Para ensayar con datos sintéticos en un entorno cerrado hace falta un permiso expreso y limitado a eso; no es una excepción ni cambia la política | 8 |
| Nombre del ERP en el DNS y tipo de certificado | 9 |
| Cuenta de AWS en plan de pago, raíz protegida, región y nombre del bucket | 10 |
| Decisión sobre H-32 (primer archivado tras reiniciar PostgreSQL) | 12 |

## Fase 1 · Inventario, solo lectura (O)

```bash
. /etc/os-release; echo "$PRETTY_NAME"; uname -rm; systemd-detect-virt; nproc; free -m; lsblk -o NAME,SIZE,TYPE,MOUNTPOINT; df -h /
ip -br addr; ip -4 route; ip -6 route; ip -o route get 1.1.1.1     # el nombre tras `dev` es la interfaz pública
sudo ss -Hltnup; sudo iptables -S; sudo ip6tables -S; iptables --version
for u in ssh.service ssh.socket ufw nftables docker; do echo "$u $(systemctl is-enabled $u 2>/dev/null)"; done; ls /etc/ssh/sshd_config.d; sudo sshd -T | grep -Ei '^(port|listenaddress|passwordauthentication|permitrootlogin)'
timedatectl; systemctl --failed; apt list --upgradable 2>/dev/null | wc -l
```

**Puerta:** Ubuntu Server 24.04 LTS x86_64, 2 vCPU, unos 4 GB y unos 40 GB, `iptables` con `nf_tables`, sin servicios ajenos. **Parar si** el sistema es otro: se reinstala desde el panel ahora, que está vacío.

## Fase 2 · Entradas de recuperación, antes de tocar SSH (P y O)

1. Primer acceso con el usuario inicial y la contraseña temporal del proveedor; el sistema obliga a cambiarla y cierra la sesión.
2. Actualizar y reiniciar: `sudo apt update && sudo apt full-upgrade -y && sudo reboot`. Comprobar `systemctl is-enabled unattended-upgrades` y que la hora esté sincronizada.
3. Crear la cuenta nominal del operador (la contraseña la teclea su titular):

   ```bash
   sudo groupadd -f inktoy-admin && sudo adduser NOMBRE && sudo usermod -aG sudo,inktoy-admin NOMBRE
   ```

4. **Consola KVM del panel:** entrar con la cuenta nominal y su contraseña. El teclado puede ser otro: escribir antes la contraseña en un campo visible sin enviarla. Esa contraseña no sirve por SSH, pero es la única entrada por consola: guardarla en el gestor.
5. **Modo de rescate:** probarlo una vez, ahora. Panel → reiniciar en modo de rescate → la credencial temporal llega al contacto técnico → `lsblk`, montar el disco, comprobar que se lee, desmontar y volver al arranque normal. La huella SSH será distinta en ese modo: es lo esperado.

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

1. En el equipo del titular, una vez por llave: `ssh-keygen -t ed25519-sk -O verify-required`. Añadir las **dos** públicas a `~/.ssh/authorized_keys` de la cuenta nominal.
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

El firewall de red del proveedor es opcional y no sustituye a este: solo cubre IPv4 y no conserva el estado de las conexiones. Si se activa, debe dejar pasar UDP 51820.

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

Instantánea desde el panel, con nombre y fecha, **antes de cualquier secreto de InkToy**. Solo cabe una, el VPS no responde mientras se crea y restaurarla borra el estado actual sin vuelta atrás. Contiene la clave de WireGuard del servidor: si se restaura, los dispositivos siguen valiendo, incluidos los revocados después; repasar `wg-device.sh list`.

**Nunca se restaura cuando ya haya datos comerciales:** para eso está el PITR. La copia Standard del proveedor es semanal, conserva un solo punto y está en su mismo centro: es un complemento.

## Fase 8 · Release construido fuera del VPS (E)

```bash
bash deploy/production/scripts/build-release.sh --out <DIR_FUERA_DEL_REPO> --save        # commit aprobado, árbol limpio
bash deploy/production/security/trivy-scan.sh scan …                                      # SECURITY_SCAN; hoy: FAIL por A-14
```

Copiar por el túnel los `.tar`, `release-manifest.json` y `SHA256SUMS`; en el servidor, `sha256sum -c SHA256SUMS`, `docker load -i …` y comprobar que `docker image inspect <id del manifiesto>` resuelve cada imagen (H-15). **Puerta:** los tres identificadores coinciden y existe la decisión de la fase 0 sobre A-14. **Parar si** falta esa decisión.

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

## Fase 10 · Amazon S3, IAM y pgBackRest (P crea; O configura)

En el equipo de compilación se rellenan las plantillas, que no contienen secretos:

```bash
bash deploy/production/aws/render.sh --environment preprod --region <REGION> --account-id <CUENTA> --bucket <BUCKET> --vps-ipv4 <IPV4_PUBLICA> --out <DIR_FUERA_DEL_REPO>
```

El propietario sube los JSON a CloudShell, con su usuario administrador y MFA:

```bash
B=<BUCKET>; R=<REGION>
aws s3api create-bucket --bucket $B --region $R --create-bucket-configuration LocationConstraint=$R --object-lock-enabled-for-bucket
aws s3api put-public-access-block --bucket $B --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
aws s3api put-bucket-policy --bucket $B --policy file://bucket-policy.json
aws s3api put-object-lock-configuration --bucket $B --object-lock-configuration file://bucket-object-lock.json
aws s3api put-bucket-lifecycle-configuration --bucket $B --lifecycle-configuration file://bucket-lifecycle.json
for u in backup recovery monitor; do aws iam create-user --user-name inktoy-preprod-$u; aws iam put-user-policy --user-name inktoy-preprod-$u --policy-name inktoy --policy-document file://iam-$u-policy.json; done
```

Las claves de acceso se crean en la consola, una a una, y se escriben directamente donde van a vivir: la de `backup` en `pgbackrest-secrets.conf`, la de `monitor` en el archivo de la fase 13 y la de `recovery` **fuera del VPS**, en el gestor. Las dos primeras solo valen desde la IPv4 del VPS.

```bash
dc() { sudo docker compose --env-file /etc/inktoy/inktoy.env --env-file /etc/inktoy/profile.env -f /opt/inktoy/docker-compose.yml "$@"; }
dc up -d --wait postgres
dc exec -T -u postgres postgres pgbackrest --stanza=inktoy stanza-create
sudo /opt/inktoy/scripts/backup-pgbackrest.sh --env-file /etc/inktoy/inktoy.env --profile-file /etc/inktoy/profile.env --type full
sudo sh -c 'cp /opt/inktoy/systemd/inktoy-backup-full.* /opt/inktoy/systemd/inktoy-backup-diff.* /etc/systemd/system/ && systemctl daemon-reload && systemctl enable --now inktoy-backup-full.timer inktoy-backup-diff.timer'
```

| Prueba con el bucket real | Esperado |
| --- | --- |
| `delete-object` con `--version-id`, con la identidad `backup` | `AccessDenied` |
| `backup` desde otra IP | `AccessDenied` |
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
| R8 | Fase 12 | Contenido idéntico, RPO y RTO **medidos** |
| R9 | Segundo servidor, solo con lo custodiado fuera | Operativo; repetido tras ocultar las copias con marcadores de borrado, con `--repo-target-time` |

**Tras restaurar, siempre en este orden:** servidor anterior apagado y sin red → restaurar → cuentas nominales → revocación global de sesiones → operaciones `PREPARED` conciliadas una a una → caja, ventas y stock contra el papel → `amcheck` → abrir el tráfico. Nunca dos servidores aceptando ventas.

## Fase 12 · Medir RPO y RTO, B-20 y P3 (E)

**RPO.** Un proceso inserta cada 10 s una marca con la hora. En un momento no anunciado se corta la salida de PostgreSQL y se da el servidor por perdido. Se restaura en otra máquina solo desde S3: RPO = hora del corte − última marca recuperada. Tres veces como mínimo, **una de ellas en los primeros 5 min tras reiniciar PostgreSQL** (H-32: ahí el primer cambio de segmento tarda 5 min y no 1). Aceptación: ≤ 5 min en todas.

**RTO.** El reloj empieza al declarar la pérdida y termina cuando un usuario sintético inicia sesión y ve su caja: incluye crear el servidor, las fases 3 a 9 y la restauración. Aceptación: ≤ 4 h.

**B-20.** Lista de procesos, capacidades efectivas y puertos de cada contenedor en el VPS, contra las condiciones de cada dictamen. La evidencia es privada.

**P3.** Umbrales sin cambios (A-01 a A-05): ráfaga de 3–4 cajas y carga sostenida, con memoria, disco y `steal` anotados. VPS-2 solo si falla por CPU o memoria con evidencia.

## Fase 13 · CloudWatch y SNS (P crea; O activa)

En CloudShell. El nombre del tema debe ser ese: es el que llevan las alarmas.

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
| CPU | Durante la carga sostenida de P3 | — |
| Memoria, disco, `pg_wal`, antigüedad de copias y certificado | `aws cloudwatch set-alarm-state --state-value ALARM --state-reason ensayo --alarm-name …`: acredita **solo** el aviso; el umbral se probó en local con datos sintéticos | Vuelve sola |
| Fallo de AWS | Credencial incorrecta durante 5 min: el ERP y `monitor.sh` siguen igual y salta el latido | Restaurar la credencial |

**Puerta:** cada aviso llega a los dos destinatarios, con la demora anotada, y el de «sin datos» funciona con el VPS apagado. **Vuelta atrás:** borrar `/etc/inktoy/cloudwatch-credentials`; InkToy no lo nota.

## Fase 14 · Pendientes de P4, P5 y P6

- **P4 (fiscal):** comprobar que la emisión está **DISABLED** en el VPS y que no hay salida hacia SUNAT; escribir y ensayar con T1 el registro manual en SOL y su conciliación diaria con las ventas.
- **P5 (dispositivos):** Chrome y Edge en cada caja, impresora y lector reales, corte de red a mitad de un cobro, impresora sin papel, y baja de un dispositivo en 15 min o menos.
- **P6 (operación):** criterios de suspensión del piloto firmados, quién recibe y atiende cada alarma, destino de los registros (A-11) y rotación de claves cada 90 días.

## Qué no acredita este bloque

Deja el entorno acreditado **para ensayos**. No cierra P1, A-14, R-1, B-28 ni PREPROD-GATE-1, y no autoriza datos reales, el piloto ni producción.

## Fuentes

OVHcloud: [primeros pasos](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/starting-with-a-vps), [consola KVM](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-kvm-for-vps), [modo de rescate](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/rescue), [IPv6](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/configure-ipv6), [instantáneas](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-snapshots-on-a-vps), [copias automáticas](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/virtual-private-servers/using-automated-backups-on-a-vps) y [firewall de red](https://docs.ovhcloud.com/en/guides/bare-metal-cloud/dedicated-servers/firewall-network). Docker: [instalación en Ubuntu](https://docs.docker.com/engine/install/ubuntu/). AWS y Let's Encrypt: runbook §6 y §8. Consultadas en diciembre de 2026.
