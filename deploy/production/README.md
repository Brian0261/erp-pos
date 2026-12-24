# deploy/production — infraestructura como código de preproducción/producción (PREPROD-GATE-1 P1)

**Estado: local, sin desplegar.** El VPS está contratado, pero nada de esto se ha ejecutado en él ni con certificados, dominios, dispositivos, copias o recursos de AWS reales. Orden de instalación: [PREPROD_BLOCK4_EXECUTION.md](../../docs/deployment/PREPROD_BLOCK4_EXECUTION.md). Evidencia y límites: [PREPROD_GATE_1_QA.md](../../docs/qa/PREPROD_GATE_1_QA.md). Obligaciones y estados: [PREPROD_GATE_1_OBLIGATIONS.md](../../docs/deployment/PREPROD_GATE_1_OBLIGATIONS.md). Operación: [PREPROD_VPS_RUNBOOK.md](../../docs/deployment/PREPROD_VPS_RUNBOOK.md).

Diseño portable: Ubuntu Server LTS x86_64 + Docker Engine/Compose + PostgreSQL 16 autogestionado. Sin SDK ni servicio exclusivo de un proveedor: sirve en un VPS (OVHcloud VPS-1 como candidato, VPS-2 como alternativa), en AWS EC2 o en un servidor propio. No incluye Storefront, Kubernetes, Grafana ni Prometheus.

## Mapa

| Ruta | Contenido |
| --- | --- |
| `docker-compose.yml` | Servicios `postgres`, `backend`, `frontend` y `migrate` (perfil `migrate`). Redes `edge`, `app` y `data` (internas) y `egress` (solo PostgreSQL). Sin puertos del backend; secretos por archivo; `cap_drop: ALL`, FS de solo lectura, límites y registros rotados; Nginx sin root (`101:101`, sin capacidades, puertos internos 8080/8443) |
| `profiles/vps-1.env`, `vps-2.env` | Mismas claves, valores iniciales **a validar** en P3 (no acreditados) |
| `inktoy.env.example` | Variables obligatorias (`:?`); sin valores por defecto inseguros |
| `postgres/` | Imagen (PostgreSQL 16 + pgBackRest por digest), `postgresql.conf`, `pg_hba.conf` (`hostssl`, SCRAM, `reject` final), `initdb/10-provision-identities.sh`, `harden-after-migration.sql`, plantilla de pgBackRest |
| `scripts/` | `build-release.sh`, `provision-config.sh`, `apply-secret-permissions.sh`, `make-internal-pki.sh`, `validate-config.sh`, `migrate.sh`, `backup-pgbackrest.sh`, `backup-logical.sh`, `verify-backup.sh`, `monitor.sh`, `publish-metrics.sh`, `provision-nominal-role.sh`, `lib.sh` |
| `aws/` | Alarmas de CloudWatch, políticas de IAM (copias, recuperación, monitorización) y protección del bucket, como plantillas; `render.sh` las rellena **sin** hablar con AWS; `verify-permissions.sh` comprueba con solicitudes reales qué puede y qué no puede cada identidad ([procedimiento](../../docs/deployment/PREPROD_AWS_PROCEDURE.md)) |
| `cloudwatch.env.example` | Región y espacio de nombres de las métricas (sin secretos) |
| `docker/` | `daemon.json` |
| `firewall/` | `inktoy-firewall.sh` (un solo mecanismo: iptables sobre nf_tables, `DOCKER-USER`) y `verify-exposure.sh` |
| `wireguard/`, `ssh/` | Planos de acceso por dispositivo, alta/baja (`wg-device.sh`) y SSH solo en `wg0` con FIDO2 |
| `systemd/` | Temporizadores de copias y monitor, firewall y publicación de métricas (`inktoy-metrics.service`, sin privilegios; la lanza el monitor); `docker.service.d` y `ssh.service.d` |
| `qa/` | Solo QA local: `qa-prepare.sh`, `docker-compose.qa.yml`, `firewall-static-check.sh` |
| `../../frontend/nginx.production.conf`, `nginx-hsts.conf` | Nginx productivo (etapa `production` del Dockerfile frontend) |

## Security scan

`security/` contiene el escáner fijado por digest (`scanner.env`), `trivy-scan.sh`, la política (`policy.json`), las excepciones (`exceptions.json`, vacío), el evaluador (`evaluate-scan.mjs`) y sus pruebas. Lo ejecuta `.github/workflows/security-scan.yml`, que **solo publica un resumen agregado** (el repositorio es público; el detalle queda en la máquina que escanea), y también se usa como puerta previa al despliegue (`check-evidence` reevalúa con la política vigente y exige un sello registrado por un canal independiente): [docs/deployment/SECURITY_SCAN.md](../../docs/deployment/SECURITY_SCAN.md).

## Orden operativo (resumen; detalle en el runbook)

1. `build-release.sh --out <directorio fuera del repositorio> --save` en una máquina de compilación (**no** en el VPS). Se transporta el manifiesto y los `.tar`; el despliegue fija cada imagen por **id** (`sha256:…`).
2. `provision-config.sh` (render de configuración), generación de secretos reales (nunca en el repositorio) y `apply-secret-permissions.sh` como root.
3. `make-internal-pki.sh` (PostgreSQL y, si se usa CA privada, Nginx). La clave de la CA queda **fuera** del servidor (`validate-config.sh` rechaza `ca.key`). **Tras emitir o renovar cualquier certificado de Nginx, repetir `apply-secret-permissions.sh`:** desde B4 la clave de Nginx es `101:101` modo `0400` y `make-internal-pki.sh` la deja `0640` del usuario que la generó (`validate-config.sh` falla con `NGINX_KEY_OWNER`/`NGINX_KEY_MODE`; fail-closed).
4. `validate-config.sh` **sin** `--allow-placeholders`.
5. Instalar y habilitar `inktoy-firewall.service` y el *drop-in* `docker.service.d` **antes** de levantar ningún contenedor: el firewall se aplica antes de Docker y Docker **no arranca** si `inktoy-firewall.sh check` falla (fail-closed, H-16).
6. Levantar `postgres` y **esperar a `healthy`**; ejecutar `pgbackrest stanza-create` y `check` **antes** de migrar, para que el WAL de las migraciones quede protegido. `migrate.sh` ya arranca PostgreSQL y espera por su cuenta (180 s como máximo) al servidor definitivo: en frío no falla, pero **no** crea la *stanza*.
7. `migrate.sh` (escritores detenidos; ventana de migración abierta y cerrada con `HARDEN_OK`). `MIGRATE_ERROR`: PostgreSQL no llegó a estar preparado y no se tocó nada. `MIGRATE_FAILED`: falló un paso y la ventana quedó cerrada. `MIGRATE_WINDOW_OPEN`: no se pudo cerrar; repetirlo en cuanto PostgreSQL responda.
8. Cuentas nominales de PostgreSQL, cada una con su titular presente: `provision-nominal-role.sh` ([runbook §2.1](../../docs/deployment/PREPROD_VPS_RUNBOOK.md)).
9. Levantar `backend` y `frontend`; `verify-exposure.sh --local` y `--remote` desde un equipo externo. `monitor.sh` vigila el enganche del firewall (`firewall_hooked`, CRIT si falla).

## Nginx sin root (B4)

El servicio `frontend` ejecuta Nginx como `101:101` (UID/GID del usuario `nginx` de la imagen base; la imagen declara `USER 101:101`, lo que retira DS-0002): maestro y *workers*, sin `cap_add` (solo `cap_drop: ALL`), FS de solo lectura y `no-new-privileges`. El proceso **nunca** arranca como root ni necesita preparación privilegiada del contenedor.

- **Puertos.** El contenedor escucha en `8080` (redirección 308) y `8443` (TLS); la sonda de salud sigue en `127.0.0.1:8081`. Los puertos **publicados** no cambian (`${INKTOY_HTTP_PORT:-80}:8080`, `${INKTOY_HTTPS_PORT:-443}:8443`, solo en `INKTOY_PRIVATE_BIND_IP`) y el firewall filtra por el destino original (`--ctorigdst`/`--ctorigdstport`, previo al DNAT), de modo que no cambia. `port_in_redirect off` impide que los `Location` generados por Nginx (`/api` → `/api/`) expongan el puerto interno.
- **Configuración principal propia** (`frontend/nginx.production.main.conf`, sin directiva `user`): PID, bloqueo y los cinco directorios temporales viven en `/tmp`, el **único** directorio escribible (`tmpfs` `size=48m,uid=101,gid=101,mode=0700`; sustituye a `/tmp`, `/var/cache/nginx` y `/run`). Los registros van a stdout/stderr.
- **Clave TLS de Nginx:** `nginx-tls/privkey.pem` es `101:101` `0400` (antes `root:root 0640`; Nginx ya no es root y no tiene `CAP_DAC_OVERRIDE`); `fullchain.pem` sigue `root:root 0644` y el directorio `root:root 0755`. Ninguna otra identidad del stack (backend `10001`, PostgreSQL `999`) puede leerla. `apply-secret-permissions.sh --nginx-uid` (por defecto `101`) la aplica y `validate-config.sh` la exige con el contrato **exacto**: UID `101`, GID `101` y modo `0400` (`NGINX_KEY_OWNER`, `NGINX_KEY_GROUP`, `NGINX_KEY_MODE`; ausente o vacía también falla). Tras una emisión o renovación hay que repetir `apply-secret-permissions.sh`: `make-internal-pki.sh` deja la clave `0640` del usuario que la generó y `nginx -s reload` por sí solo no cambia propietarios ni acredita una renovación real.
- **Un solo `docker compose` a la vez** (subredes fijas), como antes.
- Verificación: `frontend/e2e/qa/verify-nginx-production.mjs` (contenedor real sin root y de solo lectura; procesos 101, `CapEff=0`, sockets, `Location` sin puerto interno, reinicio y apagado) y `nginx-production.test.mjs` (estático).

## Reglas que este directorio garantiza

- Los programas que arranca systemd están versionados como ejecutables. Para llevarlos al servidor se usa `git archive` (conserva el permiso), no una copia desde Windows.
- Un fallo de CloudWatch no detiene ni retrasa `monitor.sh` ni a InkToy, y una lectura imposible nunca se publica como un cero.
- No se modifican V1–V34 ni sus checksums; el migrador no es superusuario ni tiene `CREATEROLE`; el rol web no tiene privilegios administrativos.
- Los secretos se montan como archivos y se leen por `configtree` **con el nombre de la propiedad de Spring** (`spring.datasource.password`, `app.security.auth.throttle-key`); un archivo con otro nombre no se aplica.
- Archivado síncrono (`archive-async=n`) y sin `archive-push-queue-max`: PostgreSQL conserva el WAL si el destino falla. La alarma fiable es `repo_wal_gap` de `monitor.sh`.
- Un único mecanismo de firewall. No usar ufw, firewalld ni `nft flush ruleset`.
- Nunca dos escritores comerciales sobre dos bases a la vez.

## QA local (entorno desechable y sintético)

```powershell
# 1) construir (--allow-dirty solo en QA) 2) preparar el volumen `inktoyqa` con secretos sintéticos 3) levantar con el override de QA
bash deploy/production/qa/qa-prepare.sh --work <dir fuera del repo> --manifest <release-manifest.json>
bash deploy/production/qa/firewall-static-check.sh
```

Limpieza: `docker compose -p inktoyqa ... down -v --remove-orphans`, `docker volume rm inktoyqa` y, si Docker Desktop se inició para la prueba, `docker desktop stop`. En Windows los *bind mounts* de NTFS no conservan propietarios ni modos: por eso la QA usa el volumen con nombre.
