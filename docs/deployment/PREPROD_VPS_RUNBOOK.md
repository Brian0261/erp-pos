# Runbook de preproducción en VPS — arquitectura portable (PREPROD-GATE-1)

Estado (2026-12-24): **VPS contratado; nada configurado ni validado en él.** Ningún paso de este documento se ha ejecutado contra un entorno real. El orden de instalación, con sus órdenes y puertas, está en [PREPROD_BLOCK4_EXECUTION.md](PREPROD_BLOCK4_EXECUTION.md). Complementa [deploy/production/README.md](../../deploy/production/README.md), [PREPROD_GATE_1_OBLIGATIONS.md](PREPROD_GATE_1_OBLIGATIONS.md) y [SESSION_CUTOVER_RUNBOOK.md](SESSION_CUTOVER_RUNBOOK.md). No declara producción lista.

| Elemento | Contratado | Configurado | Validado |
| --- | --- | --- | --- |
| OVHcloud VPS-1 (2 vCores, 4 GB, 40 GB NVMe, copia Standard e instantánea) | **Sí** (2026-12-24) | No | No |
| Cuenta y recursos de AWS (S3, CloudWatch, SNS, IAM, Budgets, CloudTrail) | No consta | No | Solo en local, con datos sintéticos |
| Dominio y certificado | No | No | No |
| Dispositivos, llaves FIDO2 y titulares | No consta | No | No |

## 1. Alcance y candidatos

- Dos locales, 3–4 usuarios simultáneos, hasta 14 h/día. Un solo escritor comercial.
- Contratado: **OVHcloud VPS-1** (2 vCores, 4 GB, 40 GB NVMe); alternativa **VPS-2** (4 vCores, 8 GB, 75 GB NVMe). VPS-2 **no** se asume que elimine los riesgos de rendimiento: se mide con el mismo protocolo (P3). La PC física del propietario solo sirve como entorno de **ensayo aislado**.
- **Decisión del propietario (2026-12-23):** OVHcloud es el servidor principal y AWS aporta solo servicios complementarios: S3 (copias), CloudWatch, SNS, IAM, Budgets y CloudTrail. La aplicación sigue en OVHcloud. **2026-12-24:** el propietario contrató el VPS-1; el servidor está disponible y sin tocar. Que su capacidad baste lo decide P3, no la compra. En AWS no se ha creado nada. No son requisitos del lanzamiento EC2, RDS, ECS, EKS, Lambda, EventBridge, Systems Manager ni Terraform; Route 53 queda como opción de DNS sin decidir.
- **Por confirmar en el panel** (propietario): sistema instalado, región efectiva, acceso inicial y opciones de rescate. **Copias incluidas,** según la documentación del proveedor: la Standard es semanal, guarda un solo punto y el cliente puede montarla o restaurarla; la instantánea es una sola, restaurarla borra el estado actual **y elimina la propia instantánea** (hay que volver a crearla). Ambas quedan en el proveedor: complementan a S3, no lo sustituyen. Si una ampliación implica migrar, aplica la sección 7.
- Portabilidad: Ubuntu Server LTS x86_64, Docker Engine + Compose, PostgreSQL 16 autogestionado; configuración y datos independientes del proveedor, sin SDK ni servicios exclusivos. Servicios de copias externos solo por protocolo S3 estándar.

## 2. Instalación limpia (orden)

Ver el resumen del [README](../../deploy/production/README.md). Puntos que no se pueden omitir:

1. La compilación se hace **fuera** del VPS (`build-release.sh`). Se fija cada imagen por su id `sha256:…` del manifiesto; el SHA-256 del JAR acredita que el código es el mismo entre compilaciones.
2. Los secretos se generan en el propio VPS o en el gestor del propietario; se aplican con `apply-secret-permissions.sh`. Nunca en el repositorio, en tickets ni en registros. Los archivos de `configtree` se llaman como la **propiedad de Spring**.
3. `pgbackrest stanza-create` y `check` **antes** de migrar, para que el WAL de las migraciones ya esté protegido.
4. La instalación productiva es **limpia** (V1→V34 sobre una base vacía) con catálogo y stock inicial controlados por el propietario. **No** se importa la base de desarrollo ni se inventan datos comerciales.
5. Usuarios semilla inactivos y cuentas nominales con doble control y titulares independientes (`provision-nominal-role.sh`, V33). Pérdida de todos los ADMIN: ensayar R6 antes del piloto.

### 2.1 Cuentas nominales y doble control

Una persona, una cuenta; el aprobador nunca es el operador. Cada titular teclea su contraseña en el terminal. `F` y `P` son los archivos de entorno y de perfil.

| Acción | Orden |
| --- | --- |
| Alta | `provision-nominal-role.sh --env-file F --profile-file P --role NOMBRE --group approver --valid-until AAAA-MM-DD` (o `--group operator`) |
| Emergencia (solo para intervenir cuentas `ADMIN`; la necesitan **ambas** partes) | `… --role NOMBRE --action add-emergency --group approver` |
| Fin de la emergencia | `… --role NOMBRE --action remove-emergency --group approver` |
| Baja, pérdida o sospecha | `… --role NOMBRE --action disable` (también cierra sus sesiones) |

- La caducidad impide entrar desde el inicio de ese día (UTC), pero no corta una sesión abierta: para eso, `disable`.
- Si el alta se interrumpe no queda ninguna cuenta activa: se repite. Para cambiar de grupo funcional: `disable` y alta nueva.
- Las cuentas creadas con una versión anterior del script se dan de baja y se crean de nuevo. En una base ya inicializada, ejecutar antes `migrate.sh` (reaplica el endurecimiento).
- La intervención la aprueba el aprobador y la ejecuta el operador con el ejecutor de `backend/credential-maintenance`, construido desde el JAR del release.

## 3. Acceso privado y MFA de infraestructura

**WireGuard autogestionado es el candidato preferente, condicionado. WireGuard no es MFA:** autentica un dispositivo con una clave; no demuestra quién lo usa.

| Plano | Red | Alcance |
| --- | --- | --- |
| Cajas | 10.77.1.0/24 | Solo HTTPS (y 80 para el 308) hacia 10.77.0.1. Sin SSH, PostgreSQL ni Docker |
| Administración | 10.77.2.0/24 | Lo anterior y SSH |
| Servidor | 10.77.0.1 | Único punto |

Diseño obligatorio:

- **Un par de claves por dispositivo** (más clave previa compartida), IP `/32` propia, sin tráfico entre pares y sin NAT hacia la red de contenedores. El servidor usa `10.77.0.1/22`, que abarca los dos planos: con `/24`, un dispositivo dado de alta en caliente no recibía respuesta (H-34). Alta/baja con `wireguard/wg-device.sh` (`add`, `revoke` en caliente con archivo del motivo, `list`).
- **MFA efectivo para la infraestructura:** SSH solo en `wg0`, con llave FIDO2 (`sk-ssh-ed25519`, `verify-required`) y `ssh.socket` desactivado en Ubuntu 24.04; MFA en la cuenta del proveedor. El archivo se instala como `10-inktoy.conf`: sshd conserva el primer valor que lee y un `50-cloud-init.conf` que permita contraseñas ganaría a un nombre posterior (H-35).
- **Camino administrativo alternativo:** según la documentación de OVHcloud hay dos, y **ninguno pasa por WireGuard ni por FIDO2**: la consola KVM, que pide usuario y contraseña del sistema, y el modo de rescate, que arranca otro sistema con el disco accesible y envía su credencial al contacto técnico. Los protege solo el MFA de la cuenta del proveedor: restringirla a su titular y registrar cada uso. Falta probarlos (bloque 4, fase 2).
- Los cajeros no tienen acceso directo a PostgreSQL, SSH ni Docker. El origen confiable para el *throttle* y la auditoría es la IP de Nginx (`TRUSTED_PROXIES` con su `/32` exacto) y `X-Forwarded-For` sobrescrito por Nginx; el cliente nunca lo fija.
- **SEC-MFA-1 (MFA de la aplicación), ASVS 7.2.4, R-15 y W1 no se asumen aprobados** y no se inicia SEC-MFA-1. El MFA de infraestructura no sustituye al MFA de los usuarios del ERP.
- **Alternativa evaluada, no elegida:** Cloudflare Zero Trust (identidad y MFA de proveedor externo, a cambio de dependencia y de enrutar tráfico por un tercero). Decisión del propietario. En ningún caso se publica el ERP directamente en internet.

### Pérdida o compromiso de un dispositivo

1. Registrar la hora y el titular. 2. `wg-device.sh revoke --id <ID> --reason <motivo>` (elimina el par **en caliente**). 3. Si era de administración: revocar su llave FIDO2 (`authorized_keys`) y, si la llave física se perdió, rotar la clave previa compartida del plano. 4. Revisar `auth_security_events` y los registros de SSH desde el último uso conocido. 5. Si hubo sesión de ERP en el equipo: revocación global o individual (SESSION_CUTOVER_RUNBOOK §5). 6. Entregar un dispositivo nuevo con **claves nuevas** (nunca reutilizar las del dispositivo comprometido). Objetivo propuesto: baja efectiva en ≤ 15 min.

## 4. Firewall (un solo mecanismo)

Docker publica puertos por iptables y **elude** reglas de INPUT/UFW. Decisión: **iptables sobre nf_tables (`iptables-nft`)**, con cadenas propias `INKTOY-INPUT`, `INKTOY-INPUT6` e `INKTOY-FORWARD` enganchada en `DOCKER-USER` (las reglas usan `--ctorigdst/--ctorigdstport`, el destino anterior al DNAT). `daemon.json` mantiene el mecanismo iptables de Docker (sin `ip6tables` ni IPv6) y desactiva `userland-proxy`; **no** se habilita el *backend* nftables de Docker. Prohibido: ufw, firewalld y `nft flush ruleset`.

**Orden de arranque y reinicios (H-16/H-17).** `inktoy-firewall.service` se aplica `Before=docker.service` y **no** está ligado a Docker (sin `Requires=`/`After=` sobre él): reiniciar Docker no retira ni reaplica el firewall. El *drop-in* de Docker lo pone en `After=`/`Wants=` y ejecuta `inktoy-firewall.sh check` como `ExecStartPre` **sin** prefijo `-`: si las tres cadenas propias no están enganchadas en primera posición y cerradas con `DROP`, Docker no arranca. `monitor.sh` repite la comprobación cada minuto (`firewall_hooked`, CRIT: suprime el latido externo). Consecuencias operativas: (a) el firewall debe estar instalado y habilitado **antes** del primer arranque de Docker; (b) un VPS cuyo firewall no se pueda aplicar (p. ej. `iptables` en modo *legacy*) queda **sin ERP** hasta corregirlo, con acceso administrativo intacto (sshd no depende de Docker): es la decisión conservadora deliberada; (c) cambiar `firewall.env` o reaplicar con `systemctl restart inktoy-firewall` ejecuta `remove` + `apply` y deja una ventana breve sin filtrado (H-21): hacerlo en mantenimiento.

**Docker conserva una `DOCKER-USER` preexistente:** comprobado en local el 2026-12-24 con Docker 29.10.2 e `iptables` 1.8.10 (`nf_tables`) al instalarlo, al reiniciarlo y en un arranque en frío; la documentación oficial no lo declara, así que una versión nueva podría cambiarlo. Sin el firewall aplicado, o con la cadena desenganchada, Docker se niega a arrancar y SSH sigue disponible (QA §5.24). **No acreditado en el VPS:** se repite allí (bloque 4, fase 6). Si fallara, la corrección es reaplicar tras el arranque de Docker (`ExecStartPost`), no revertir la puerta.

Validación en el VPS (P1_ENTORNO_REAL_PENDIENTE): `verify-exposure.sh --local` (escuchas, puertos publicados por Docker, reglas IPv4/IPv6 y `sshd -T`) y `--remote <IP> [IPv6]` **desde un equipo externo**: solo debe responder UDP 51820; el ERP solo por la interfaz privada. Comprobar por separado IPv4 e IPv6. La comprobación estática de las reglas (`qa/firewall-static-check.sh`) es local y no sustituye a la exposición efectiva.

## 5. Copias, PITR y recuperación

| Objetivo | Valor | Cómo se mide |
| --- | --- | --- |
| RPO | ≤ 5 min | Antigüedad del **WAL protegido fuera del VPS** (`repo_wal_gap` de `monitor.sh`), no `pg_stat_archiver` |
| RTO | ≤ 4 h | Restauración cronometrada (R8) |
| PITR | 14 días | Retención full×3 semanales (≈ 21 d) + diff×7 |

- **pgBackRest 2.60.2** (candidato) con repositorio cifrado `aes-256-cbc`, destino **Amazon S3** (§5.1; Backblaze B2 queda como alternativa; **no se ha creado ningún bucket**).
- **Primer archivado tras un arranque (H-32, corregido en local).** PostgreSQL ignora `archive_timeout` desde que arranca hasta que vence `checkpoint_timeout` (5 min): su *checkpointer* calcula la primera espera durante la recuperación y nada lo despierta después. La comprobación de salud del compose pide **una** recarga de configuración por arranque, y otra si PostgreSQL se recupera dentro del mismo contenedor. Medido con los tiempos reales: espera máxima de una escritura, de 300 s a 61 s. Sin permisos, procesos ni archivos nuevos. Depende de que Docker ejecute esa comprobación: PostgreSQL arrancado de otra forma conserva los 5 min; la alternativa sin esa dependencia es `checkpoint_timeout = 60s` ([QA §5.25](../qa/PREPROD_GATE_1_QA.md)). El RPO se acredita en R8, desde S3.
- **Dos temporizadores distintos:** `archive_timeout` de PostgreSQL (60 s: fuerza un segmento) y `archive-timeout` de pgBackRest (espera del archivado). `archive-async=n` y **sin** `archive-push-queue-max`: una cola con tope **descarta** WAL notificando éxito.
- **Fallos a contemplar** (probados con un fallo de archivado provocado): red caída, destino indisponible, WAL acumulado en `pg_wal` (puede llenar el disco: vigilar `df` y `max_wal_size`), segmentos perdidos, retraso. PostgreSQL conserva los segmentos hasta que se archivan; el monitor alarma por `repo_wal_gap`; tras reparar, `pgbackrest verify` debe terminar en 0.
- **Copia lógica independiente** cifrada (`backup-logical.sh`, `age` + `rclone`, dependencias aisladas del VPS; **no** se instalaron en la estación del propietario). `verify-backup.sh --logical-dump` la comprueba.
- La copia del proveedor (OVH) es **solo complementaria**.
- Una restauración acreditada exige: PITR a un instante, roles `inktoy*` y propiedad de funciones V33 intactos, privilegios del rol web y `auth_sessions` coherente. Tras restaurar, **revocación global** (SESSION_CUTOVER_RUNBOOK §5).

### 5.1 Amazon S3 como destino de pgBackRest (sin crear)

Órdenes exactas, pruebas negativas y medición del costo: [PREPROD_AWS_PROCEDURE.md](PREPROD_AWS_PROCEDURE.md).

La arquitectura no cambia: S3 es un destino más del protocolo que ya usa la plantilla. `provision-config.sh --s3-endpoint s3.<región>.amazonaws.com --s3-region <región> --s3-bucket <nombre sin puntos> --s3-uri-style host`. Esto **no** activa el almacenamiento S3 de imágenes del backend (sigue deshabilitado). Son tres programas distintos: la aplicación usa el SDK de AWS, pgBackRest su propio cliente de S3 y el publicador de métricas `curl`; R-1 y B-28 solo atañen al primero.

| Tema | Propuesta |
| --- | --- |
| Región | La más cercana al VPS que **no** comparta zona metropolitana con él. Con el VPS en Norteamérica, `us-east-2` (Ohio) |
| Bucket | Exclusivo, privado, con los cuatro bloqueos de acceso público, sin ACL y con política que deniega todo lo que no sea TLS |
| Cifrado | El de pgBackRest (`aes-256-cbc`, clave fuera de AWS) más el SSE-S3 por defecto. Sin KMS: añade costo y otra clave que se puede perder |
| Versionado | Activado (lo exige Object Lock) |
| Object Lock | Retención por defecto de 28 días, modo *governance* durante los ensayos. Un PITR de 14 días puede necesitar una copia completa de hasta 21 días; el resto es margen. *Compliance* no lo puede retirar nadie, ni la cuenta raíz: decidirlo solo tras R9 |
| Ciclo de vida | Borrar versiones no vigentes a los 30 días, marcadores de borrado huérfanos y cargas incompletas a los 7 días |

Las políticas del bucket y de cada identidad están escritas en `deploy/production/aws/`; `render.sh` las rellena sin hablar con AWS.

**Compatibilidad con la expiración** (código de pgBackRest 2.60.2 y documentación de S3; **sin probar contra S3**): toda subida lleva `Content-MD5`, que S3 exige cuando hay retención; `expire` borra sin indicar versión, y eso en S3 solo añade un marcador aunque el objeto esté bloqueado. La copia expira para pgBackRest y la versión protegida permanece hasta que la retira el ciclo de vida. Una restauración puede leer el repositorio como estaba en una fecha con `--repo-target-time`.

| Identidad | Permisos | Dónde vive |
| --- | --- | --- |
| Copias | `ListBucket`, `GetObject`, `PutObject`, `DeleteObject`, solo en su prefijo y **solo desde la IPv4 del VPS**. **Sin** `DeleteObjectVersion`, `BypassGovernanceRetention` ni cambios de configuración del bucket | Solo en el VPS (`pgbackrest-secrets.conf`, `0600`) |
| Recuperación | `ListBucket`, `ListBucketVersions`, `GetObject`, `GetObjectVersion`. Solo lectura; sin límite de IP, porque se usa cuando el VPS ya no existe | Fuera del VPS, con el propietario |
| Monitorización | `PutMetricData`, solo en `InkToy/<entorno>` y solo desde la IPv4 del VPS. No puede leer nada | Solo en el VPS (`/etc/inktoy/cloudwatch-credentials`, `0600`) |

**Si desaparece el VPS** hacen falta, y ninguno puede estar solo en él: la identidad de recuperación, la frase de cifrado de pgBackRest (H-18), la imagen PostgreSQL del release y su manifiesto, y la configuración sin secretos. Sin la frase, las copias no se pueden leer.

**Pruebas en R8:** (1) `stanza-create`, `check`, copia completa y diferencial; (2) con la identidad de copias, borrar una versión concreta debe fallar; (3) `expire` termina bien y la versión anterior sigue existiendo; (4) RPO y RTO cronometrados; (5) corte de red y alarma de WAL sin proteger; (6) solicitudes y volumen reales de un día. La restauración de R8 se hace fuera del VPS con la identidad de recuperación. **En R9:** en otra máquina, restaurar solo con lo custodiado fuera; repetirlo tras ocultar las copias con marcadores de borrado, usando `--repo-target-time`.

**Costo** (tarifas oficiales de `us-east-2`, diciembre de 2026): 0,023 USD por GB y mes, 0,005 USD por 1 000 escrituras o listados y 0,0004 USD por 1 000 lecturas; la entrada es gratis y la salida también hasta 100 GB al mes. Con un segmento de WAL por minuto y la consulta del monitor cada minuto, la estimación es de **1 a 3 USD al mes**, casi todo solicitudes. Se corrige con la medición (6).

## 6. Observabilidad mínima (P6)

`monitor.sh` (temporizador) emite OK/WARN/CRIT para: `repo_wal_gap` (CRIT con ≥ 2 segmentos, o 1 durante más de 240 s, sin proteger fuera del VPS), `pg_archiver_failing` (solo referencia), tamaño de `pg_wal`, antigüedad de la última copia y de la última completa, disco, memoria disponible y *swap* (colchón, no RAM), salud de cada contenedor, CPU, días de vigencia del certificado (el del archivo **y** el que Nginx sirve) y sincronización NTP. **Una lectura imposible es CRIT y su métrica se omite:** nunca se sustituye por un cero. El latido externo lo da CloudWatch (§6.1); `--heartbeat-url` queda como alternativa sin AWS. Sin Prometheus ni Grafana. Las líneas `security.audit` en stdout rotan (10 MB × 5): el registro **durable** es `auth_security_events` en PostgreSQL (copiado por PITR); el envío de registros fuera del VPS queda `DIFERIR_CON_CONDICIONES` (A-11).

### 6.1 CloudWatch y SNS (escrito y probado en local; sin crear en AWS)

**Publicación focal, no el agente.** `monitor.sh` ya mide todo cada minuto; el agente oficial seguiría sin conocer el WAL ni las copias y dejaría otro proceso permanente en un VPS de 4 GB. `publish-metrics.sh` envía las diez cifras en una sola solicitud por minuto, saliente y por HTTPS, con la firma SigV4 de `curl`: sin SDK, CLI ni agente.

- **No puede afectar a InkToy.** Es otra unidad (`inktoy-metrics.service`), sin privilegios, sin acceso a Docker ni a los secretos, con límites de CPU, memoria y 20 s. `monitor.sh` no habla con AWS. Si AWS, la red o la credencial fallan, deja un motivo en el registro y la pasada siguiente es el reintento.
- **Solo salen diez nombres fijos y números.** Sin dimensiones, direcciones, usuarios ni importes. Un archivo con cualquier otra cosa no se envía.
- **El latido es la llegada de datos.** Una muestra de más de 90 s no se envía, para que un monitor parado no parezca sano.

| Métrica | Alarma |
| --- | --- |
| Comprobaciones en CRIT | ≥ 1 durante 3 min, o **sin datos** (los ausentes cuentan como fallo: cubre la caída del VPS, el monitor parado, la red y la credencial). También avisa al recuperarse |
| CPU usada | ≥ 90 % durante 15 min |
| Memoria disponible | ≤ 8 % durante 5 min |
| Disco usado (el mayor) | ≥ 85 % |
| Servicios que no están sanos | ≥ 1 durante 3 min |
| Antigüedad del WAL sin proteger fuera | > 240 s |
| Tamaño de `pg_wal` | ≥ 3 000 MB |
| Antigüedad de la última copia | ≥ 49 h |
| Antigüedad de la última completa | ≥ 14 días |
| Días de vigencia del certificado | ≤ 10 (aviso local a 14; §8) |

Las otras nueve tratan los datos ausentes como «sin dato»: la caída ya la avisa la primera y no hacen falta diez correos por el mismo corte.

Son 10 métricas y 10 alarmas, justo el nivel gratuito permanente (también 1 millón de solicitudes y 5 GB de registros; SNS, 1 000 correos al mes); la publicación usa unas 44 000 solicitudes al mes. Un segundo entorno a la vez lo superaría: 0,30 USD por métrica y 0,10 USD por alarma al mes. Un tema de SNS con dos destinatarios, que deben confirmar la suscripción. **Registros:** no se envía ninguno. Los de contenedores, SSH y WireGuard contienen usuarios, direcciones o datos comerciales; el destino de la auditoría sigue pendiente (A-11). No se abre ningún puerto ni cambia WireGuard, SSH, FIDO2 o el firewall.

### 6.2 Cuenta de AWS (sin crear)

- **Plan de pago desde el alta.** Una cuenta nueva en el plan gratuito se cierra a los 6 meses o al agotar los créditos, y con ella las copias.
- **Raíz:** dos llaves FIDO2, sin claves de acceso y sin uso diario. **Administrador:** usuario nominal de consola con MFA y sin claves de acceso.
- **Máquinas:** tres identidades independientes. Copias, recuperación y monitorización, con los permisos de §5.1. Ninguna puede cambiar la protección del bucket ni usarse en lugar de otra. Rotación cada 90 días y ante cualquier sospecha.
- **CloudTrail:** el historial de eventos (90 días, por región) ya viene activo y sin costo. Para conservar más, un registro de eventos de administración hacia un bucket propio, distinto del de copias; la primera copia no se cobra, el almacenamiento sí.
- **Budgets:** 5 USD al mes con avisos al 50 %, 80 % y 100 % real y al 100 % previsto. **No es un límite:** avisa con horas de retraso y no detiene el gasto.

## 7. Migración a otro host y rollback

Principio: **nunca dos escritores comerciales**. El origen se *aísla* (contenedores detenidos y par WireGuard/firewall cerrado) antes de que el destino reciba una sola escritura.

**GO** (todas): origen en mantenimiento y drenado; último WAL archivado y `pgbackrest verify` rc 0; destino restaurado y `validate-config.sh` PASS; historial Flyway idéntico (34 aplicadas, 0 fallidas) y matriz de roles/privilegios idéntica; revocación global ejecutada en el destino; sin operaciones `PREPARED` ni comerciales pendientes de conciliar (SESSION_CUTOVER_RUNBOOK §7.2); plan de DNS y de reconexión de cajas; responsable y ventana del rollback definidos. **NO-GO**: cualquier hueco de WAL, hallazgo HIGH/CRITICAL sin aceptar, secretos reutilizados del origen o dos escritores posibles.

- **Restauración física** (PITR/pgBackRest, misma versión mayor de PostgreSQL) y **lógica** (`pg_dump -Fc` + `pg_restore`; recrear roles, propiedad y privilegios con `10-provision-identities.sh`, `migrate.sh` y `harden-after-migration.sql`). La lógica no arrastra roles ni configuración: hay que recrearlos y verificarlos.
- **DNS y WireGuard:** el cambio de DNS **no** llega a los clientes con túnel activo porque el `Endpoint` se resuelve solo al levantar el túnel. Reiniciar el túnel en cada dispositivo (o publicar la IP nueva) y medir la reconexión (umbral propuesto: ≤ 5 min). Bajar el TTL del DNS con antelación.
- **Rollback antes de que el destino reciba escrituras:** reabrir el origen **solo** tras comprobar que no cambió desde el corte y volver a abrir el DNS/túnel. **Rollback después de escrituras en el destino:** no se vuelve al origen (perdería ventas, pagos, caja y stock); se hace **recuperación hacia adelante**, o bien se preserva primero un volcado verificado del destino y se reconcilia según §7.2.C del runbook de sesiones. Sin reconciliación verificable, el tráfico permanece cerrado y la operación queda BLOCKED.
- **No se declara la portabilidad acreditada** hasta ensayar la restauración en otra máquina (R9).

### 7.1 Cambio de familia de imagen de PostgreSQL (Debian 12 ↔ Debian 13)

La imagen productiva es `postgres:16-trixie` fijada por digest (Debian 13, glibc 2.41); la anterior era `postgres:16-bookworm` (Debian 12, glibc 2.36). La base se crea con `--locale=C.UTF-8` (proveedor libc). **Medido en B2/B3 (datos sintéticos):** el *orden* por punto de código es estable entre ambas, pero `lower()`, `upper()` y las clases de caracteres salen de las tablas de glibc: 10 346 puntos de código con tablas distintas y 27 cuyo `lower()`/`upper()` cambia (Unicode 16; p. ej. U+A7DC pasa a tener minúscula U+019B), con **0 diferencias** en ASCII, Latin-1, alfabeto español, dígitos y signos. Los 12 índices `LOWER(...)` del esquema (V3, V8, V10, V17) quedan expuestos solo a caracteres fuera de ese conjunto. PostgreSQL **no avisa** de este cambio para `C.UTF-8` (no tiene `collversion`): ni la ausencia de advertencias ni `ALTER COLLATION … REFRESH VERSION` prueban integridad.

| Situación | Procedimiento | Estado |
| --- | --- | --- |
| Instalación limpia (sin datos reales) | Destruir la pila y volver a instalar con la imagen anterior **por digest** (`initdb`, `10-provision-identities.sh`, `migrate.sh`) | Ensayado (B3): identidad, V1→V34 con checksums y matriz de privilegios idéntica a la imagen nueva |
| Recuperación ordinaria (PITR, `pgbackrest restore`) | **Misma familia de imagen** (mismo digest o su sucesora de Debian 13 con glibc 2.41) | Ensayado (B3, sobre la imagen final): PITR y recuperación tras fallo de archivado PASS |
| Migración o rollback **entre** familias (con datos reales) | **Restauración lógica** (preferente), con ventana de mantenimiento y escrituras bloqueadas | Ensayada en ambos sentidos (B3, datos sintéticos) |
| Restauración **física** entre familias | **Solo excepcional**, bajo las condiciones de abajo | Ensayada en ambos sentidos (B3): requiere `REINDEX` y verificación; no es el camino previsto |
| Copiar el directorio de datos de una imagen a la otra con datos reales | **No autorizado** | En B2 dejó índices inconsistentes según `amcheck` |

**Restauración lógica entre familias** (orden obligatorio; cada paso falla en seco):

1. **Preflight, antes de la ventana.** Con la imagen de *destino* y una base desechable: `pg_restore --exit-on-error --section=pre-data --section=data`, luego `--section=post-data` **sin** abortar. Cada índice único que no pueda crearse nombra la clave duplicada (p. ej. `Key (lower(name::text))=(ƛx) is duplicated`); eso se corrige **en el origen**, con decisión del propietario (qué fila se renombra o se fusiona). Una base que pasa el preflight puede igualmente fallar si cambian los datos después: el paso 4 vuelve a comprobarlo.
2. **Ventana de mantenimiento.** Detener `frontend` y `backend`; `REVOKE CONNECT ON DATABASE inktoy FROM inktoy_web`; `ALTER DATABASE inktoy SET default_transaction_read_only = on`; terminar las sesiones del rol web; comprobar que el rol web ya no tiene `CONNECT` y que un `INSERT` en una sesión nueva falla (`cannot execute INSERT in a read-only transaction`). **La barrera real es detener los escritores y retirar `CONNECT`**: `default_transaction_read_only` es un valor por defecto que un rol privilegiado puede desactivar en su sesión. Registrar las firmas por tabla (recuento + hash del contenido) antes y después: deben coincidir.
3. **Volcado** con el `pg_dump` de la imagen de origen: `pg_dump -Fc -U inktoy_bootstrap -d inktoy` (socket local); guardar el SHA-256 del volcado y cifrarlo como la copia lógica (`backup-logical.sh`). Es material sensible (hashes de contraseña y sesiones).
4. **Destino recién aprovisionado** (`initdb` + `10-provision-identities.sh`; base `inktoy` vacía): `pg_restore --exit-on-error -U inktoy_bootstrap -d inktoy`. **Nunca sin `--exit-on-error`**: sin él, un índice único que no se pueda crear solo emite `errors ignored on restore: 1`, el resto de la restauración continúa y la base queda con filas duplicadas y **sin** esa garantía de unicidad (comprobado en B3). Con éxito la salida está vacía y el código es 0.
5. `scripts/migrate.sh --no-start`: Flyway valida los checksums y responde `Schema "public" is up to date. No migration necessary.`; `harden-after-migration.sql` termina en `HARDEN_OK` (fija los privilegios del rol web y cierra la ventana del migrador).
6. **Verificación** (todas deben cumplirse): firmas por tabla idénticas a las del origen; secuencias, restricciones (todas validadas), índices (todos válidos) y rutinas V33 con su propietario y ACL idénticos; matriz de privilegios idéntica; historial Flyway 34 aplicadas / 0 fallidas con checksums V1, V33 y V34; `amcheck` (`bt_index_check` con `heapallindexed`) sobre todos los btree sin errores; las operaciones confirmadas antes de la ventana están presentes; el destino no hereda ajustes por base de datos (`pg_db_role_setting`) del origen.
7. **Sesiones y cuentas.** Revocación global (SESSION_CUTOVER_RUNBOOK §5). Las cuentas nominales de mantenimiento/aprobación (`provision-nominal-role.sh`) son roles **globales** que el volcado de una base no arrastra: se vuelven a crear en el destino (no se ejercitó en el ensayo sintético) y se reasigna la titularidad según C-04.
8. **Rollback antes de escrituras en el destino:** reabrir el origen (`ALTER DATABASE inktoy RESET default_transaction_read_only`; `GRANT CONNECT ON DATABASE inktoy TO inktoy_web`) y comprobar que su estado coincide con el previo a la ventana (ensayado: privilegios y estructura idénticos, escritura restablecida). Después de escrituras en el destino se aplica lo de §7: recuperación hacia adelante o volcado verificado del destino.

**Restauración física entre familias (excepcional).** Solo si no es posible la lógica, y **sin** abrir el servicio al tráfico hasta cumplir todo: (a) abrir el clúster aislado (sin `listen_addresses`, sin archivado); (b) `REINDEX DATABASE` (y `REFRESH VERSION` solo para colaciones con versión registrada: la base productiva usa `C.UTF-8`, que no la tiene); (c) comprobar unicidad: `REINDEX` **falla** si dos filas colisionan con las reglas de la libc nueva (ensayado con un canario: `could not create unique index "uq_categories_name"`), y eso exige corregir los datos como en el paso 1; (d) `amcheck` sin errores en todos los btree, restricciones validadas y firmas por tabla; (e) validación comercial (recuentos y conciliación de caja, stock y comprobantes) por el propietario. Una restauración física **hereda** los ajustes por base de datos del origen (p. ej. la ventana de solo lectura): restablecerlos. **El `REINDEX` de B2/B3 reparó los índices de datos sintéticos; no es una garantía universal para datos futuros.**

**Objetivos y mediciones.** RPO ≤ 5 min, RTO ≤ 4 h y PITR 14 días se conservan como objetivos; **siguen pendientes de medición real** (A-12, C-01). Los ensayos de B3 usan datos sintéticos de unos pocos megabytes y no miden tiempos de recuperación del VPS.

### Amazon RDS (alternativa futura, no evaluada en el entorno real)

No es un reemplazo directo. `rds_superuser` **no** es superusuario. V33 exige crear roles (`CREATEROLE`, y en PostgreSQL 16 `createrole_self_grant`), conceder membresías y cambiar la propiedad de funciones; el TLS debe ser `verify-full` con el certificado del servicio; el doble control debe seguir funcionando. **No se adaptan migraciones para RDS.** Antes de usarlo: ensayo propio de V1→V34, de la matriz de privilegios y de la recuperación.

## 8. TLS público

**Umbrales de vigencia.** Let's Encrypt pasa sus certificados de 90 a **64 días el 2027-02-10** y a 45 el 2028-02-16. Lo recomendado es renovar cuando queda un tercio de la vida (30, 21 o 15 días) o cuando lo indique la autoridad (ARI). Con el umbral anterior de 21 días, la alarma habría saltado en **cada** renovación normal desde febrero. Ahora: aviso a 14 días y crítico a 10, válidos para los tres plazos. El cliente de renovación debe comprobar dos veces al día y no usar una fecha fija de 60 días; Certbot renueva con un tercio de vida desde la versión 4.0.0.

El certificado de Nginx depende del dominio (pendiente de decisión): Let's Encrypt con **DNS-01** (no requiere abrir el puerto 80 a internet) o CA privada (`make-internal-pki.sh`; la clave de la CA fuera del servidor, y la CA instalada en cada dispositivo). Ni el nombre del dominio ni el certificado están decididos. Los certificados sintéticos solo se usan en ensayos aislados. **Desde B4 Nginx corre como `101:101`, sin capacidades y con puertos internos 8080/8443** (los publicados siguen siendo 80/443): tras cada emisión o renovación, `nginx-tls/privkey.pem` debe quedar `101:101` modo `0400` y `fullchain.pem` `root:root 0644` (`apply-secret-permissions.sh`; `validate-config.sh` exige el contrato exacto, UID `101`, GID `101` y modo `0400`, y falla con `NGINX_KEY_OWNER`/`NGINX_KEY_GROUP`/`NGINX_KEY_MODE` si no). El gancho de renovación instala los archivos con esa propiedad y recarga con `docker compose exec frontend nginx -s reload` (se ejecuta como 101; `nginx -t` antes). Un certificado renovado con otro propietario impide que Nginx lea la clave: no relajar el modo (`0640`/`0644`) ni añadir capacidades para «arreglarlo». **Alcance de la evidencia local (B4, cierre focal):** se probó la recarga con un segundo par sintético (el certificado servido cambia solo tras `nginx -t` + `nginx -s reload`; un par incoherente lo rechaza `nginx -t`) y el rechazo de SNI desconocido sin entregar certificado; **no** se probó una renovación real por una CA ni el gancho de renovación en el VPS: sigue pendiente (obligación B-17).

**Tras cada renovación, en este orden:** copiar clave y certificado **sobre** los archivos existentes (no sustituirlos por otros con `mv`: un contenedor que monta el archivo seguiría viendo el antiguo) → `apply-secret-permissions.sh` → `validate-config.sh` (rechaza con `NGINX_KEY_CERT_MISMATCH` o `PG_KEY_CERT_MISMATCH` una clave que no corresponde al certificado, y con `*_CERT_INVALID` o `*_KEY_INVALID` un archivo inservible) → `nginx -t` dentro del contenedor → `nginx -s reload` → comprobar el certificado servido. Si algo falla, Nginx sigue sirviendo el anterior: no reiniciar hasta corregirlo. Para el certificado de PostgreSQL, `pg_reload_conf()` en lugar de los pasos de Nginx.

## 9. Sesiones, restauración y regímenes

El régimen vigente es la **cookie opaca** (SEC-SESSION-1D/SEC-CREDENTIAL-1): no hay `JWT_SECRET` que rotar. Tras restaurar o migrar se aplica la **revocación global** (`users.security_version`) y, para el régimen C, la reconciliación o neutralización de los cambios de seguridad posteriores a la copia (SESSION_CUTOVER_RUNBOOK §4, §5 y §7.2).

## 9 bis. Puerta de seguridad previa al despliegue

Antes de cargar un release en el VPS: escanear **ese** release (`deploy/production/security/trivy-scan.sh scan`, sin red), evaluarlo y ejecutar `evaluate-scan.mjs check-evidence --scan … --release …`; solo con `EVIDENCE_VALID_FOR_DEPLOY` (PASS vigente, mismo `.tar` y manifiesto, árbol limpio) se aprueba el despliegue. Detalle, política y excepciones: [SECURITY_SCAN](SECURITY_SCAN.md). Tras `docker load`, comprobar que `docker image inspect` resuelve el id del manifiesto (QA H-15). Hoy el candidato **no** pasa esta puerta (A-14).

## 10. Pendientes que bloquean la habilitación real (no el trabajo local)

Acceso, inventario y configuración del VPS ya contratado y alta en AWS (§6.2) · permiso para ensayar un release que hoy no supera A-14 (§9 bis) · medición real del RPO (R8) · dominio y certificado · dispositivos, titulares y llaves FIDO2 · creación y prueba del destino de copias (§5.1) · métricas y alertas con recursos reales (§6.1) · segundo proveedor de la copia lógica · herramienta de escaneo de vulnerabilidades · renovación real de certificados con reaplicación de permisos, clave y certificado finales, exposición efectiva y mecanismos de despliegue en el VPS (B-17) · medición P3 (VPS-1 frente a VPS-2) · decisión nominal de cada riesgo residual. Ver la matriz.
