# PREPROD-GATE-1 — QA de P0–P1 (infraestructura como código, local)

Fecha: 2026-12-17 (remediación P1 local: 2026-12-18) · Baseline: `master` `4704981e9bf9423aca681ee88ea3719b34e9ced8` (árbol `836a549db4ad503049e00a742e440d311e05dd96`) · Rama: `feat/preprod-gate-1` · Sin staging ni commit hasta 2026-12-20; publicación controlada el 2026-12-21 (§5.14).

## Veredicto

| Alcance | Estado |
| --- | --- |
| P0 — matriz de obligaciones ([PREPROD_GATE_1_OBLIGATIONS.md](../deployment/PREPROD_GATE_1_OBLIGATIONS.md)) | **PASS** |
| P1 local — contenedores, Nginx, PostgreSQL, copias, firewall, scripts | **PARTIAL** (2026-12-18): la infraestructura como código sigue lista y se re-ensayó con las imágenes remediadas, pero el candidato **no cumple A-14** (§5.7). Sin commit |
| P1 en el entorno real (VPS, dominio, dispositivos, destino de copias) | **P1_ENTORNO_REAL_PENDIENTE** |
| Mecanismo de *security scan* persistente (Trivy fijado por digest, política, workflow, puerta previa al despliegue, pruebas) | **P1_LOCAL_READY_FOR_INDEPENDENT_REVIEW** (solo el mecanismo; sin ejecución efectiva en GitHub Actions; `actionlint` 1.7.12 sin errores; la procedencia criptográfica de la evidencia es una propuesta no implementada; [SECURITY_SCAN](../deployment/SECURITY_SCAN.md)) |
| Escaneo del candidato local (backend, imágenes, lockfile, Dockerfile) | **FAIL (política)**: 222 → **116** hallazgos HIGH/CRITICAL sin excepción tras la remediación (107 corregidos; 111 persistentes; 4 nuevos por un aviso publicado entre escaneos); cobertura, bases e identidad PASS (§5.6–§5.7) |
| B3 — imagen PostgreSQL 16 sobre Debian 13 «Trixie» (variante T2) | **PASS (local)** (2026-12-18, sin staging ni commit): garantías de B2 conservadas, 133 paquetes, `gnupg` y `snakeoil` retirados del sistema de archivos final; filas HIGH/CRITICAL de la imagen 92 → 65 y CVE únicos 38 → 21, **ninguna con corrección publicada**; **A-14 sigue FAIL** y P1 PARTIAL (§5.8) |
| B4 — Nginx sin privilegios root (puertos internos 8080/8443) y su cierre focal | **PASS (local)** (2026-12-20, sin staging ni commit): DS-0002 eliminado; el validador exige el contrato exacto de la clave TLS (`101:101`, `0400`), el inicio de sesión real atraviesa la imagen final de Nginx, el rechazo de SNI desconocido y la recarga con un certificado renovado **sintético** están acreditados (§5.9–§5.10). **Pendiente de validación real:** renovación de certificados con la reaplicación de permisos, clave y certificado finales, exposición y firewall, y mecanismos de despliegue en el VPS; **A-14 sigue FAIL** |
| B1 — clasificación por CVE de los hallazgos HIGH/CRITICAL pendientes | **PASS documental** (2026-12-20, solo documentación; sin staging ni commit): 88 filas / 44 identificadores clasificados con evidencia (C2 2 filas, C4 46, C5 40, sin C6/C7; ninguna con corrección compatible hoy). **No es un escaneo integral** y **no cambia A-14 (FAIL)**; sin excepciones ni cambios de política. Ver §5.11 (el dossier por CVE es interno y no se publica) |
| B5a — caracterización y preparación de la migración a Spring Boot 4 | **PASS (local)** (2026-12-20, sin staging ni commit): 18 pruebas de caracterización nuevas (protocolo de operación y `intent_hash`, JSON y `Page`, 51 rutas públicas, matriz de roles, 34 checksums de Flyway, límite multipart) con 10 controles negativos detectados; línea base 1355/1355 y candidato 1373/1373 por identidad con **el mismo artefacto de producción**; gates Auth (5/36/19) y Commercial (12/12) PASS. **No migra** ni cambia código, dependencias o configuración. CI oficial y hipótesis de Boot 4 sin ejecutar. **No cambia A-14 (FAIL), P1 (PARTIAL) ni PREPROD-GATE-1.** Ver [informe](PREPROD_GATE_1_B5A_SPRING_BOOT_4.md) y §5.12 |
| B5b-0 — preparación compatible previa a Spring Boot 4 (en 3.5.16) | **PASS (local)** (2026-12-20, sin staging ni commit): orden explícito de `ReceiptIntent`/`Payload` (`@JsonPropertyOrder`, texto y `intent_hash` idénticos, 4 fixtures heredados y replay de filas heredadas), `PathPatternRequestMatcher` en `SecurityConfig` (mismas reglas; 51 sondas, 60 decisiones y A/B por el Nginx productivo sin diferencias), 0 usos de API deprecada y todas las imágenes de prueba por digest (B-23). Verificación completa **1389/1389** por identidad (1373 de B5a + 16), gates Auth (5/36/19) y Commercial (12/12) PASS; controles negativos detectados. **Sin** actualizar Spring Boot ni dependencias; CI pendiente. **No cambia A-14 (FAIL), P1 (PARTIAL) ni PREPROD-GATE-1.** Ver [informe](PREPROD_GATE_1_B5B0_PREPARATION.md) y §5.13 |
| P1 — publicación controlada (commit único en la rama y PR en borrador) y CI oficial de referencia previa a B5b-1 | **CI OBSERVADA** (2026-12-21, §5.14–§5.15): solo documentación y exclusión de información privada respecto de B5b-0; CI del PR #108 en verde salvo `security-scan` (90 bloqueantes, política); A-14 conserva su resultado real (FAIL) |
| B5b-1 — migración controlada a Spring Boot 4.2.1 | **PASS (local)** (2026-12-21, sin staging, commit, push ni PR; worktree y rama locales nuevos; antes PARTIAL por una prueba de caracterización pendiente de decisión): Spring Boot 3.5.16 → 4.2.1 con Jackson 3 nativo, Security 7 (bean de B5b-0 retirado con inventario idéntico), Hibernate 7, Flyway 12, Tomcat 11 y Testcontainers 2 con Ryuk 0.14.0 por digest. **Cierre focal:** por decisión del propietario se mantiene el rigor de Jackson 3 y los cuerpos de solicitud ilegibles (contenido sobrante, JSON malformado o truncado, anidamiento excesivo, fecha inválida) responden **400** saneado en lugar de 500 (solo esa familia; B-24 queda parcial). Verificación completa del candidato final: **1400 pruebas, 0 fallos** (las 1389 identidades previas intactas y en verde, 11 nuevas); gates Auth (5/36/19) y Commercial (12/12) PASS; **prueba bidireccional con los JAR reales 3.5.16 ↔ 4.2.1 sin diferencias** (132 comprobaciones, evidencia reutilizada: el cambio no toca texto, `intent_hash` ni JSONB); 51 sondas idénticas por el Nginx productivo; imagen productiva en verde con una sonda HTTP real de 17 comprobaciones; 26 controles negativos detectados. Escaneo de la imagen backend (mismo Trivy y base): 2 CRITICAL de Spring Framework → **0 bloqueantes**, idéntico en el candidato final. **A-14 sigue FAIL** (PostgreSQL y lockfile persisten), P1 PARTIAL; falta la CI oficial del candidato (B-27). Ver [informe](PREPROD_GATE_1_B5B1_SPRING_BOOT_4_MIGRATION.md) (§15) y §5.15 |
| PREPROD-GATE-1 | **No cerrada.** Producción no está lista. P2–P6 no se ejecutaron |

No se modificó `backend/src` (salvo los dos cambios compatibles de B5b-0 en `ReceiptIntent` y `SecurityConfig` y sus pruebas, §5.13), `frontend/src`, V1–V34 (ni sus checksums), Auth, guards, interceptores, criptografía, `ci.yml`, Qodana, protecciones, Storefront ni el `docker-compose.yml` de la raíz. No se contrató ni creó ningún recurso externo. Solo datos y secretos **sintéticos**, en un entorno desechable.

## Matriz de validaciones

| # | Validación | Resultado | Evidencia reproducible |
| --- | --- | --- | --- |
| 1 | Pruebas estáticas de Nginx y cabeceras y autoprueba de QA (`qa:selftest`) | **276 pruebas: 210 PASS, 0 FAIL, 66 omitidas** (las omisiones son las preexistentes del runner sin Docker/Linux); `nginx-production`: 13/13 con el validador del Dockerfile fortalecido y 7 mutaciones | `cd frontend && pnpm run qa:selftest` |
| 2 | Nginx productivo con proceso real | **36/36 PASS** también tras la remediación (2026-12-18); mutación (quitar HSTS de `/index.html`) → 6 FAIL | `node e2e/qa/verify-nginx-production.mjs` (requiere Docker) |
| 3 | Construcción de imágenes con digest | PASS (backend, frontend, postgres; linux/amd64) | `deploy/production/scripts/build-release.sh --out <dir fuera del repo>` |
| 4 | Identidad reproducible del artefacto | **PARTIAL**: SHA-256 del JAR idéntico en 2 compilaciones de la línea base (`cd12518a…98ee`); id de imagen distinto. El JAR remediado (`157aba3a…2fe2`) se construyó una vez | §Identidad |
| 5 | Ejecución sin root, FS de solo lectura, capacidades | PASS (backend 10001, PostgreSQL 999; Nginx: maestro root con 4 capacidades y *workers* sin privilegios; **superado por B4 (§5.9): Nginx entero como `101:101`, sin capacidades**) | §Contenedores |
| 6 | Rechazo de configuración incompleta o insegura | PASS: 15 fixtures negativas + detección de CR/espacios, cada una con su código | `scripts/validate-config.sh` |
| 7 | Instalación limpia V1→V34 con migrador sin superusuario ni CREATEROLE | PASS: 34 aplicadas, 0 fallidas, `HARDEN_OK`; **repetido con la imagen PostgreSQL remediada** (sin `gosu`, `USER postgres`) | `scripts/migrate.sh` |
| 8 | Matriz de privilegios del rol web | PASS (DML sí; DDL, roles de grupo, `approve_credential_intervention`, `flyway_schema_history` no) | §PostgreSQL |
| 9 | Copia completa cifrada y PITR a un instante | PASS en contenedor aislado (`--network none`); repetido con la imagen remediada: `stanza-create`, `check`, copia completa, `verify` y PITR (solo la fila previa al objetivo, 34 migraciones, recuperación detenida en el objetivo) | §Copias |
| 10 | Fallo de archivado provocado | PASS tras corregir el monitor (§Hallazgos H-8); repetido con la imagen remediada (repositorio de solo lectura: `failed_count` sube, el WAL queda pendiente, la base sigue escribiendo; al restaurar el permiso se pone al día, 0 pendientes y `check` OK) | §Archivado |
| 11 | Firewall: reglas estáticas, `check`, orden de arranque y monitor | PASS (39 aserciones; 13 de reglas con 4 mutaciones y 11+8+2 mutaciones de `check`, unidades y monitor detectadas) | `deploy/production/qa/firewall-static-check.sh` |
| 12 | Exposición mínima del stack local | PASS: 127.0.0.1 únicamente (18080, 18443, 15432); backend sin puertos publicados | `docker ps`, `Get-NetTCPConnection` |
| 13 | Dependencias del frontend | PASS: `pnpm audit --prod` = 0 de 50 | §5.5 |
| 14 | Dependencias del backend e imágenes (Trivy 0.77.0) | **FAIL (política)**: 222 → 116 hallazgos bloqueantes; evaluación completa (0 errores de cobertura/identidad) | §5.6–§5.7 |
| 15 | Pruebas del evaluador y del workflow (positivas y negativas) | **139/139 PASS** (Node 22.23.4): evaluador, puerta previa al despliegue, privacidad (secreto sintético) y estáticas del workflow | `node --test deploy/production/security/*.test.mjs` |
| 16 | Escaneo real de extremo a extremo y tres escenarios negativos reales | PASS: release adulterado → se rehúsa; bases vencidas → FAIL_INCOMPLETE; bases corruptas → pasos con rc=1 y FAIL_INCOMPLETE | §5.6 |
| 17 | Validación del workflow | PASS con PyYAML y pruebas estáticas; **`actionlint` 1.7.12: 0 errores** (descarga temporal con SHA-256 verificado, sin instalación; `shellcheck` y `pyflakes` no disponibles → esas reglas sin ejecutar); `bash -n` de los 9 bloques `run:`; 8/8 mutaciones detectadas | §5.6 |
| 18 | Regresión focal Nginx/cabeceras | PASS (incluida en las filas 1 y 2) | fila 1 |
| 19 | Backend completo tras el BOM de Spring Boot 3.5.16 y los overrides (Tomcat, Jackson, Netty, controlador JDBC) | **1355 pruebas, 0 fallos, BUILD SUCCESS** (`mvnw clean verify`, loopback) | `backend`: `mvnw.cmd -B clean verify` |
| 20 | Frontend: compilación de producción y pruebas unitarias con el lockfile remediado | **PASS**: `pnpm install --frozen-lockfile`, build de producción, 68 archivos / **1406 pruebas** | `cd frontend && pnpm run build && pnpm test` |
| 21 | Gate oficial **Auth** (runner aislado) | **PASS**: 5 PASS / 0 FAIL, preparación, red, base, arranque negativo, backend/proxy, 36 pruebas negativas de seguridad y 19 hipótesis de navegador con cookies reales; limpieza propia | `qa-toolchain.mjs launch auth` |
| 22 | Gate oficial **Commercial** (recuperación; runner aislado) | **PASS**: 12/12 pruebas (10 cajeros históricos + 1 sesión dedicada; envío fiscal denegado), aislamiento sin red, identidad efectiva del backend/proxy y limpieza propia; 183 s | `qa-toolchain.mjs launch recovery` |
| 23 | Imagen PostgreSQL remediada: ejecución y privilegios | PASS: uid 999, `gosu` ausente, PostgreSQL 16.16, `read_only`, `cap_drop ALL`, `no-new-privileges`; arranque como root **falla** (`gosu: not found`); 9 roles, 0 membresías, el rol web sin DDL ni rutinas administrativas, sin escritura en las tablas de intervención, `PUBLIC` sin EXECUTE, durabilidad intacta, TLS obligatorio | §5.7 |
| 24 | Puerta previa al despliegue sobre la evidencia **real** | PASS (rechaza): `check-evidence` rechaza el release local (árbol sucio, 116 bloqueantes, archivos de seguridad sin confirmar) sin acusar manipulación; el sello distinto se rechaza; encontró y corrigió dos defectos propios (H-23) | §5.7 |

## Dimensionamiento y límites de memoria (corrección a la evaluación anterior)

`LoginPermitGate` tiene **4 permisos generales** (`permits`) y un semáforo `sensitive` de 1. `acquireSensitive()` toma `sensitive` **y además** un permiso general (`tryFair`), y devuelve un `Permit(permits, sensitive)`: **no** es un quinto permiso independiente. Con Argon2id (`m=19456 KiB`, `t=2`, `p=1`, `MixedPasswordEncoder.java:18`) el máximo de logins simultáneos es 4, de modo que la memoria **algorítmica** es 4 × 19 456 KiB ≈ **76 MiB**. Es un orden de magnitud, no el consumo máximo absoluto de la JVM (heap, metaspace, pilas, búferes directos, caché de código y la propia sesión de las cuentas se suman).

Operaciones de credenciales que **no** entran en ese cálculo: el lector BCrypt de transición (verificación de hashes antiguos) y el ejecutor de mantenimiento V33, que calcula Argon2id en el **cliente** (`backend/credential-maintenance`) y no en el proceso web. Los perfiles `vps-1.env` / `vps-2.env` fijan `-Xmx768m` / `-Xmx1536m`, `MaxMetaspaceSize=256m`, `MaxDirectMemorySize` 64/128 MiB y `ExitOnOutOfMemoryError`; son **valores de partida a validar en P3** con RSS y NMT en el VPS. No se modificó código ni límites de autenticación.

## R-3 — pool, adquisición, timeouts y saturación (decisión documentada, **no resuelto**)

Valores efectivos (leídos del repositorio, no medidos):

| Elemento | Valor | Fuente |
| --- | --- | --- |
| Pool HikariCP 6.3.3 | 10 conexiones, 30 s de adquisición (por defecto; no hay `hikari` en `application.yaml` ni variables en el compose) | `application.yaml`; ADR-005 R-3 |
| Tomcat | Valores por defecto de Spring Boot (no configurados): hasta 200 hilos | hipótesis a medir |
| Nginx → backend | Sin `proxy_*_timeout` explícitos: 60 s por defecto | `frontend/nginx.production.conf` |
| Consultas y locks de sesión | `query-timeout` 5 s, `lock-timeout` 2 s | `application.yaml:82-83` |
| Operaciones comerciales | Transacción de 15 s; `lock_timeout` de 3 s / 5 s | `SaleOperationApplicationService`, adaptadores de persistencia |
| PostgreSQL | `max_connections` 30 (VPS-1) / 40 (VPS-2); **sin** `statement_timeout` ni `idle_in_transaction_session_timeout` | `profiles/*.env`, `postgresql.conf` |
| Admisión de login | 4 permisos, 8 en espera, 0,25 s de espera → rechazo rápido | `LoginPermitGate` |

Análisis: (1) **Cabida de conexiones**: 10 (backend) + 1 (migración, solo en su ventana) + 1–2 (pgBackRest local) + 3 reservadas de superusuario ≤ 30: hay margen. (2) **Orden de los plazos**: la adquisición del pool (30 s) vence antes que el `proxy_read_timeout` por defecto (60 s), por lo que el cliente recibiría el 503 del backend y no un 504; ADR-005 acreditó el 503 fail-closed y la recuperación con un pool de 2 y 1,5 s. (3) **Riesgo**: con hasta 200 hilos y 10 conexiones, una avería lenta puede dejar hasta 190 hilos esperando 30 s; solo el login tiene una cola acotada. (4) La ausencia de `statement_timeout` e `idle_in_transaction_session_timeout` deja a una transacción colgada reteniendo una conexión indefinidamente (los timeouts de la aplicación son por transacción, no del servidor).

Decisión para P3, **no aplicada**: mantener los valores en el primer ensayo y medir (a) la saturación del pool con 4 cajas en ráfaga, (b) el tiempo de recuperación al liberar, (c) los hilos en espera. Si la medición lo justifica, candidatos a evaluar: reducir la espera de adquisición a unos segundos, acotar los hilos y fijar `idle_in_transaction_session_timeout`. Cada cambio exige su propia autorización (toca configuración de la aplicación o de durabilidad/pool). **R-3 no se declara resuelto por conservar valores.**

## P1 — resultados por sección

### Contenedores y compose productivo (`deploy/production/docker-compose.yml`)

- Backend: usuario `10001:10001`, FS raíz de solo lectura, `cap_drop: ALL`, `no-new-privileges`, JAR `0444` propiedad de root, `init`, límite de memoria 1400 MiB / 400 PID, registros `json-file` 10 MB × 5, reinicio `unless-stopped`. PostgreSQL: `999:999`, mismas protecciones, 1200 MiB / 512 PID. Nginx (hasta B3): `cap_drop ALL` con solo `CHOWN`, `NET_BIND_SERVICE`, `SETGID`, `SETUID`; proceso maestro root y 4 *workers* sin privilegios — **superado por B4 (§5.9): `101:101`, sin capacidades, puertos internos 8080/8443**.
- Redes: `edge` (Nginx), `app` y `data` **internas**, `egress` solo para PostgreSQL (copias externas). El backend no publica puertos; Nginx escucha solo en la IP privada (`INKTOY_PRIVATE_BIND_IP`) y PostgreSQL solo en `127.0.0.1`.
- Escritura en la raíz verificada: «Read-only file system» en los tres servicios. Ningún secreto en el entorno de los procesos (solo `SPRING_CONFIG_IMPORT` y `POSTGRES_PASSWORD_FILE`, que son rutas).
- Sin Storefront. El backend arranca con `SPRING_FLYWAY_ENABLED=false`; las migraciones corren en el servicio `migrate` (perfil `migrate`).
- Variables obligatorias con `:?`: su ausencia aborta con «required variable … is missing».

### Secretos por `configtree` (hallazgo H-1)

`SPRING_CONFIG_IMPORT=configtree:/run/secrets/` expone cada archivo como propiedad **con su nombre**. Un archivo llamado `DB_PASSWORD` **no** resuelve el placeholder `${DB_PASSWORD:...}` del YAML; los archivos deben llamarse como la propiedad (`spring.datasource.password`, `app.security.auth.throttle-key`). Si faltaran, la aplicación caería al valor por defecto `erp_password`, que PostgreSQL rechaza. El compose usa `target:` con esos nombres y `validate-config.sh` rechaza secretos con CR, espacios o repetidos.

### Nginx productivo

TLS 1.2/1.3 (1.0/1.1 rechazados), SNI exacto, HSTS único (`max-age=31536000`) también en 301/400/403/405/413/414/502/504, política SEC-HEADERS-1 intacta (CSP, `no-store` en `/api/`), `X-Forwarded-For` sobrescrito, `X-Forwarded-Proto` https, 308 en el puerto 80 al origen exacto, sondeo `/nginx-health` solo desde loopback. Se preservaron las garantías del Dockerfile frontend (la etapa `production` se añade **antes** de la etapa final local, que sigue siendo el destino por defecto). Los certificados fueron sintéticos y solo en ensayos aislados. **B4 (§5.9):** el contenedor corre sin root, de solo lectura y con puertos internos 8080/8443; el verificador oficial pasó a 46 comprobaciones.

### PostgreSQL

- Nueve roles independientes (provisión/bootstrap, migrador, web, backup, recuperación, y los 4 de grupo V33). El migrador es `NOLOGIN` fuera de la ventana de migración y **no** tiene `CREATEROLE`.
- V33 crea los roles de grupo solo si no existen y aborta si alguno preexistente es inseguro; hace `ALTER FUNCTION … OWNER TO inktoy_credential_owner`, lo que exige al migrador no superusuario ser miembro del propietario (`INHERIT`, `SET`) y que este tenga `CREATE` en `public`. Solución: el *init* pre-crea los roles seguros; `migrate.sh` abre una ventana (membresía + `CREATE`) y `harden-after-migration.sql` la cierra y **verifica** (`HARDEN_OK`). Resultado: 0 membresías y sin `CREATE` en `public`.
- El rol web recibe 42501 en DDL y en las rutinas administrativas; no es miembro de roles de grupo; sin SELECT en `flyway_schema_history` ni `auth_credential_intervention`.
- Acceso por red: `hostssl` con SCRAM; el bootstrap solo entra por socket local con `peer map=bootstrap`; TLS obligatorio (sin TLS desde la red `data`: rechazado); `sslmode=verify-full` soportado.
- Durabilidad intacta: `fsync`, `synchronous_commit`, `full_page_writes` en `on`; sumas de verificación; `log_statement=none`, `log_parameter_max_length=0`.

### Copias y PITR (pgBackRest 2.60.1)

- Repositorio cifrado `aes-256-cbc`, retención full×3 (semanales ≈ 21 días ≥ 14 d de PITR) + diff×7, `archive-async=n`, **sin** `archive-push-queue-max` (prohibido: descartaría WAL notificando éxito). Se distingue `archive_timeout` de PostgreSQL (60 s) del `archive-timeout` de pgBackRest.
- Copia completa real: 32,8 MB → 3,9 MB. **PITR** a un instante objetivo en un contenedor aislado: solo las filas anteriores al objetivo, 34 migraciones, 0 fallidas, 9 roles `inktoy*`, propiedad de las funciones V33, privilegios del rol web y hash SCRAM presentes. Orden operativo: `stanza-create` **antes** de migrar.

### Archivado fallido (H-8)

Con `archive_command='/bin/false'`: PostgreSQL **conserva** los segmentos (`.ready`) y no los descarta; `pg_wal` no pierde WAL; al reparar se pone al día sin huecos y `pgbackrest verify` termina en 0. El monitor reportó `CRIT repo_wal_gap` (segmentos sin proteger fuera del VPS y desde hace cuántos segundos) y, tras corregirse (H-8), también `CRIT pg_archiver_failing`. La métrica fiable es la **antigüedad del WAL protegido en el repositorio externo**, no `pg_stat_archiver`.

### Firewall

Un solo mecanismo: iptables sobre nf_tables, cadenas propias `INKTOY-INPUT`, `INKTOY-FORWARD` (enganchada en `DOCKER-USER`, con `--ctorigdst` para ver el destino previo al DNAT de Docker) e `INKTOY-INPUT6`. Prohibidos ufw, firewalld, `nft flush ruleset` y el *backend* nftables de Docker. Aserciones estáticas: solo UDP 51820 entra por la interfaz pública; SSH solo desde 10.77.2.0/24 por `wg0`; cajas (10.77.1.0/24) solo 80/443; sin tráfico entre pares; nada hacia 5432/2375/2376; IPv6 solo con ICMPv6 esencial. **Remediación H-16/H-17 (revisión de remediación):** `qa/firewall-static-check.sh` pasa de 13 a 39 aserciones: `check` contra un `iptables`/`ip6tables` **simulado** (estado sano + 11 mutaciones: sin enganchar, desplazada por otra regla o por el `RETURN` de Docker, cadena ausente o vacía, cierre distinto de `DROP`, IPv6, host sin reglas), 8 mutaciones de las unidades de systemd (cualquier `After`/`Requires`/`Wants` en el firewall, falta de `Before=docker.service`, falta o neutralización de `ExecStartPre`, `Requires=` del firewall desde Docker) y la presencia de `firewall_hooked` en `monitor.sh` y de `check` en `verify-exposure.sh` (con dos mutaciones). Además se ejecutó la línea real del monitor con el estado sano (OK), con la cadena desenganchada y sin `iptables` (CRIT, `crit=1`). **Límites:** el simulacro reproduce el formato esperado de `iptables -S`, no lo observa; no se probó systemd ni Docker con iptables. **La exposición efectiva y el orden real de arranque no se ejecutaron**: `firewall/verify-exposure.sh` y el ensayo de reinicio corren en el VPS (P1_ENTORNO_REAL_PENDIENTE). No se tocó el firewall de la PC del propietario.

### Identidad del artefacto

`build-release.sh` fija `SOURCE_DATE_EPOCH` desde la fecha del commit y escribe un manifiesto **fuera del repositorio** con el id de cada imagen (`sha256:…`), los digest de las bases y el SHA-256 del JAR. Dos compilaciones independientes del mismo árbol (`--no-cache`) dieron el **mismo JAR** (1420 entradas) y distinto id de imagen: difieren solo las marcas de tiempo de `/etc/{passwd,group,shadow,gshadow}`, `/opt` y `/opt/app` (capas 6–8 de 8). Una tercera construcción (con la nueva línea del manifiesto `app_jar_sha256`) volvió a dar el mismo SHA-256 del JAR y ids de imagen nuevos para backend, frontend y PostgreSQL. Conclusión: el código de la aplicación es reproducible; **las imágenes no lo son bit a bit**, de modo que la identidad que se despliega es el id del manifiesto y el SHA-256 del JAR acredita el código. No se normalizaron las marcas de tiempo (`touch -d @SOURCE_DATE_EPOCH` o `rewrite-timestamp`) porque no se pidió y cambiaría los Dockerfiles más allá de lo necesario; queda como mejora opcional.

### 5.5 Vulnerabilidades

| Objetivo | Herramienta | Resultado |
| --- | --- | --- |
| Frontend (producción, 50 dependencias) | `pnpm audit --prod` (pnpm 12.19.0, Node 22.23.4) · 2026-12-17 | 0 de cualquier severidad (se conserva) |
| Backend, tres imágenes, lockfile completo y Dockerfile | Trivy 0.77.0 por digest, firma cosign verificada, bases del 2026-12-18 · §5.6–§5.7 | **FAIL (política)**: 222 (línea base) → 116 (remediado) |

Estado anterior (2026-12-17): *no evaluado* por falta de herramienta autorizada. Desde 2026-12-18 hay escáner autorizado y fijado; el repositorio sigue con **Dependabot alerts deshabilitado** (H-11), de modo que la vigilancia continua pasa a ser el workflow semanal.

### 5.6 Security scan (Trivy) — línea base del candidato local

**Escáner.** `ghcr.io/aquasecurity/trivy@sha256:6c905f47…4a36` (v0.77.0, release inmutable). `cosign verify` con identidad `…/reusable-release.yaml@refs/tags/v0.77.0`: rc=0; con `@refs/tags/v0.69.4`: rc=1. cosign v3.1.4 por digest (commit del binario == commit del tag). Ejecución: `--network none`, FS de solo lectura, `--cap-drop ALL`, usuario no root, sin socket de Docker, telemetría y comprobación de versión desactivadas, solo insumos montados `:ro`. **Bases** (descargadas aparte, con red, desde `ghcr.io`): vulnerabilidades 2026-12-18 13:11 UTC (6,2 h), Java 2026-12-18 01:05 UTC (18,3 h), checks de configuración al momento de la descarga. Ningún dato del proyecto salió del equipo.

**Release escaneado** (compilación local con `--allow-dirty`, 18/12): revisión `4704981e…`, árbol `836a549d…`, JAR `cd12518a…98ee` (idéntico a las compilaciones anteriores), `.tar` por SHA-256 (`96c60876…`, `ab7e549d…`, `c2d8a877…`).

| Artefacto | Cobertura efectiva | CRIT | HIGH | Con parche / sin parche (bloqueantes) |
| --- | --- | ---: | ---: | --- |
| `backend-image` | Ubuntu 22.04: 143 paquetes; JAR: **121/121** bibliotecas (conjunto idéntico al del JAR extraído) | 11 | 31 | 42 / 0 |
| `frontend-image` | Alpine 3.24.4: 72 paquetes (no cubre Angular) | 0 | 10 | 9 / 1 (mala configuración) |
| `postgres-image` | Debian 12.15: 157 paquetes + `gosu` (Go): 4 | 4 | 127 | 38 / 93 (1 mala configuración) |
| `frontend-lockfile-prod` | 34 paquetes | 0 | 0 | — |
| `frontend-lockfile-all` | **1009/1009** entradas del lockfile | 2 | 36 | 38 / 0 |
| `dockerfiles` | 3/3 | 0 | 1 | 0 / 1 (mala configuración) |

Totales: 222 hallazgos bloqueantes distintos (id + componente + versión); 0 secretos; 0 suprimidos (no hay excepciones). `MEDIUM`/`LOW`/`UNKNOWN`: se reportan en la evidencia, no bloquean. SBOM CycloneDX 1.7 por imagen: 267, 73 y 163 componentes; el `ImageID` de cada SBOM coincide con el del informe.

**Identidad.** manifiesto ↔ `SHA256SUMS` ↔ `.tar` recalculado ↔ índices del `.tar` ↔ `ImageID` de Trivy ↔ SBOM ↔ etiquetas OCI (backend, PostgreSQL) ↔ JAR extraído de la imagen == `app_jar_sha256`: **PASS** en las tres imágenes. El id del manifiesto es el **digest del índice OCI** (almacén *containerd*); el evaluador acepta también el de la configuración (H-15).

**Tratamiento por grupo en la línea base** (estado previo a la remediación; lo aplicado y lo que persiste está en §5.7):

| Grupo | Observación | Camino |
| --- | --- | --- |
| Backend: Tomcat embebido (12), Spring MVC/Expression/Data Commons (7), Jackson (8), Netty (13), controlador JDBC de PostgreSQL (2) | Todos con versión corregida. Netty llega transitivamente (`netty-nio-client` del AWS SDK v2 aparece en el JAR): hipótesis, comprobar si se usa el cliente asíncrono | Actualizar el BOM de Spring Boot (parche) y/o dependencias: **toca `pom.xml`, JAR e identidad: requiere autorización** y repetir QA |
| PostgreSQL: Go `stdlib` de `gosu` (31) | Con parche; viene de la imagen base fijada | Nueva base `postgres:16-bookworm` por digest (cambia el digest del Dockerfile) |
| PostgreSQL: SO (≈ 99; libkrb5 ×4 paquetes, libxml2, libsqlite3, zlib…) | Mayoría `affected`/`fix_deferred` en Debian: **sin parche**; aplicabilidad no determinada en esa fase (clasificación posterior en §5.11) | Análisis por componente; solo entonces proponer excepciones individuales con vencimiento (decisión del propietario) |
| Frontend imagen: `busybox`/`ssl_client` (9) | Con parche | Nueva base `nginx:…-alpine` por digest |
| Frontend lockfile completo (36 HIGH + 2 CRIT; `tar`, `websocket-driver`, `cross-spawn`, `engine.io`, `http-proxy-middleware`, `ws`) | Cadena de compilación/servidor de desarrollo de Angular; **no** se publican en la imagen (hipótesis: no alcanzables en tiempo de ejecución). `pnpm audit --prod` = 0 | Actualizar Angular CLI/build, o excepciones con vencimiento. La política los **bloquea** hasta decidir |
| DS-0002 «no root» (frontend, PostgreSQL, Dockerfile PostgreSQL) | Nginx: maestro root con 4 capacidades y *workers* sin privilegios (diseño de la fila 5); PostgreSQL corre como `999:999` por el compose pero su Dockerfile no declara `USER` | Decidir: `USER` en el Dockerfile / imagen Nginx sin privilegios / excepción justificada — **Nginx resuelto en B4 (§5.9)** |

**Escenarios negativos reales** (misma tubería, sin simulación): (a) un byte añadido a un `.tar` → `trivy-scan.sh scan` se rehúsa (`SHA256SUMS … no es el aprobado`, exit 2, sin evidencia); (b) la misma evidencia evaluada 10 días después → `DB_STALE` y exit 2; (c) caché de bases corrupta → 8 pasos con rc=1, la fase `scan` falla y la evaluación da `SCAN_STEP_FAILED`, exit 2. Las 76 pruebas del evaluador cubren además: HIGH con/sin parche, CRITICAL sin parche, secretos, mala configuración, excepciones válidas/vencidas/inválidas (12 variantes), pasos ausentes, informes ilegibles, 7 casos de bases, 14 de cobertura (SO, canarios, JAR, lockfile, Dockerfile, EOSL, SBOM) y 12 de identidad.

**Validación del workflow.** PyYAML: 4 disparadores, `permissions: contents: read`, 2 jobs con `timeout-minutes`, referencias `steps.*`/`needs.*` resueltas, acciones por SHA. Pruebas estáticas: sin `pull_request_target`, secretos, `continue-on-error`, `trivy-action`, permisos de escritura, `docker.sock`; entradas del evento solo por `env`; orden de la frontera de red. **No se ejecutó en GitHub Actions** (diferido a la autorización Git) y **actionlint no se ejecutó**.

### 5.7 Remediación de vulnerabilidades y reescaneo del candidato (2026-12-18)

> **Nota (B3, 2026-12-18):** las filas y clasificaciones de la imagen PostgreSQL con Debian 12 de esta sección y de §5.5–§5.6 describen la imagen **anterior**; B3 la sustituyó por Debian 13 (§5.8).

Alcance: tratar los hallazgos del candidato local **antes** de cualquier integración, sin staging, commit, excepciones ni cambios de política. Solo parches compatibles dentro de la línea soportada; nada de migraciones mayores, cambios de distribución ni de lógica.

**Cambios aplicados** (locales):

| Área | Cambio | Compatibilidad / evidencia |
| --- | --- | --- |
| Backend (`pom.xml`) | Spring Boot 3.5.14 → **3.5.16** (última de la línea 3.5) y cuatro propiedades del BOM: Tomcat 10.1.63, Jackson BOM 2.21.10, Netty 4.1.142.Final, controlador JDBC 42.7.15 | `clean verify`: 1355 pruebas, 0 fallos. `netty-nio-client` llega transitivo por el AWS SDK v2 (`s3`); el código solo usa `S3Client` síncrono con `UrlConnectionHttpClient`: **no se eliminó** (sin autorización), se actualizó Netty |
| Frontend (`pnpm-workspace.yaml`, `pnpm-lock.yaml`) | Overrides en la misma línea mayor: `tar` 7.5.24, `cross-spawn` 7.1.2, `websocket-driver` 0.8.3 (transitiva nueva `websocket-extensions` 0.3.0), `engine.io` 6.6.13, `http-proxy-middleware` 2.0.12 y 3.0.11, `ws` 8.23.0; `minimumReleaseAge` respetada | `package.json`, Angular y toolchain sin cambios; compilación de producción y 1406 pruebas unitarias OK |
| Imagen PostgreSQL | Misma base `postgres:16-bookworm` por digest; paquetes de Debian con parche anclados a versión exacta; pgBackRest 2.60.1; `gosu` **retirado**; `USER postgres` | PostgreSQL 16.16; V1→V34, roles V33, TLS, SCRAM, durabilidad, PITR y fallo de archivado re-ensayados (filas 7, 9, 10, 23) |
| Imagen frontend | Misma base `nginx:1.31.11-alpine` por digest; `apk add --upgrade` de `busybox`, `busybox-binsh` y `ssl_client` a 1.37.0-r35 en la etapa `production` | Versiones exactas comprobadas en la imagen; el validador de Dockerfile ahora **exige** esa instrucción (7 mutaciones) |
| Mecanismo | Puerta previa al despliegue reescrita, política (JRE, vigencias), privacidad, `actionlint` | §5.6 y [SECURITY_SCAN](../deployment/SECURITY_SCAN.md) |

**Reescaneo** (mismo Trivy y misma política; release reconstruido con `--allow-dirty`; bases: vulnerabilidades 1,3 h, Java 19,5 h, checks 0,1 h): cobertura completa (JAR 121/121, lockfile 1009/1009, 143/72/157 paquetes del SO), identidad PASS, JRE 17.0.21.1 ≥ 17.0.21 y base de ejecución igual a la fijada (H-20). Comparación por artefacto + identificador + componente (sin versión):

| Artefacto | Línea base (CRIT/HIGH) | Remediado (CRIT/HIGH) | Corregidos | Persistentes | Nuevos |
| --- | --- | --- | ---: | ---: | ---: |
| `backend-image` | 11 / 31 | 2 / 0 | 40 | 2 | 0 |
| `frontend-image` (vulnerabilidades) | 0 / 9 | 0 / 0 | 9 | 0 | 0 |
| `postgres-image` (vulnerabilidades) | 4 / 126 | 3 / 89 | 42 | 88 | 4 |
| `frontend-lockfile-all` | 2 / 36 | 0 / 21 | 16 | 21 | 0 |
| Mala configuración HIGH (DS-0002) | 3 | 1 (Nginx maestro root, imagen frontend) | 2 | 1 | 0 |
| **Total bloqueante** | **222** | **116** (5 CRIT, 111 HIGH) | | | |

Reportados: 219 → 115 vulnerabilidades (153 → 61 identificadores únicos). La clave de comparación excluye la versión: la línea base del lockfile tenía 38 filas y 37 claves distintas. Los 4 «nuevos» son un único aviso de krb5 publicado **entre** los dos escaneos, no introducido por los cambios.

**Persistentes: qué son y qué se propone** (clasificación basada en el título del informe, el enlazado real de la imagen, la configuración y comprobaciones dentro de la imagen; **no** se revisó cada aviso oficial uno por uno, y debe confirmarlo la revisión independiente):

| Grupo | Hallazgos | Clasificación | Motivo resumido | Camino (requiere decisión) |
| --- | ---: | --- | --- | --- |
| Spring MVC 6.2.19 (2 CRITICAL) | 2 | No aplicable con evidencia | Backend REST puro: 0 usos de vistas XSLT, `ViewResolver`, plantillas, `SseEmitter` ni `FragmentsRendering`. Toda la línea 6.2 está afectada; solo Spring Framework 7 corrige | Migración mayor (Spring Boot 4) en fase propia, o excepción individual con vencimiento |
| `tar` 7.5.24 | 21 | Aplicable con mitigación | Solo en la cadena de compilación (`lock-prod` = 0, no va a la imagen); corrección únicamente en 8.x | Override mayor con regresión, esperar al consumidor aguas arriba o excepción |
| Debian 12 (PostgreSQL), servidor de Kerberos (KDC/kadmind) | 56 | No aplicable con evidencia | Motivos por componente en el análisis interno no publicado (§5.11) | Esperar a Debian; medir bases alternativas |
| Debian 12, otros paquetes sin superficie alcanzable (Perl, systemd, SQLite, cryptsetup, dpkg, gzip, LDAP, bindings de Python, zlib/minizip) | 21 | No aplicable con evidencia | Motivos por componente en el análisis interno no publicado (§5.11) | Podar `gpg`/`gnupg` (elimina SQLite y una librería de ncurses) con autorización |
| Debian 12, libxml2, ACL, ncurses | 11 | Aplicable con mitigación | Condiciones y controles compensatorios en el análisis interno no publicado (§5.11, B-20) | Esperar a Debian; excepción individual |
| Kerberos, aviso de indicadores de autenticación | 4 | **No determinada** | El título no permite acreditar si exige KDC | Consultar el aviso del proveedor |
| DS-0002 (Nginx maestro root) | 1 | Aplicable con mitigación | `cap_drop ALL` con 4 capacidades, FS de solo lectura, `no-new-privileges` | Imagen Nginx sin privilegios (rediseño de puertos) o excepción — **resuelto en B4 (§5.9): `USER 101:101` y puertos 8080/8443; DS-0002 ausente en el reescaneo** |

Totales por clasificación sobre los 116: **79 no aplicables con evidencia, 33 aplicables con mitigación, 4 no determinadas, 0 aplicables sin mitigación suficiente.** El detalle por identificador y los expedientes de excepción **propuestos** (aprobador y número de aprobación vacíos; vencimiento ≤ 90 días) viven en el respaldo local fuera del repositorio; **ninguno se incorporó a `exceptions.json`** y la política no se modificó ni se usó `--ignore-unfixed`.

**Bases alternativas de PostgreSQL (solo medición, sin adoptar):** con el mismo Trivy y las mismas bases, la imagen base solo (sin pgBackRest ni nuestras capas) da: `16-bookworm` 130 hallazgos HIGH/CRITICAL (72 identificadores; 38 con corrección ya aplicada en nuestra imagen), `16-trixie` 105 (54), `16-alpine` 34 (32; **todos con corrección**). Ninguna llega a 0; Alpine cambia libc (musl), configuración regional y el empaquetado de pgBackRest, y Trixie cambia de distribución: **cualquier cambio exige autorización** y una fase propia de QA.

**Puerta previa al despliegue sobre la evidencia real:** `check-evidence` (con sello, copia de insumos, hash del escáner y `--repo`) rechaza este release por tres motivos reales —116 bloqueantes, árbol sucio y archivos de seguridad sin confirmar— y rechaza un sello distinto. Por diseño no puede aprobar una evidencia de QA hecha con `--allow-dirty`. Al probarla contra evidencia real aparecieron dos defectos propios (H-23), corregidos y con prueba de regresión.

### 5.8 B3 — Adopción controlada de PostgreSQL 16 sobre Debian 13 «Trixie», variante T2 (2026-12-18)

Alcance autorizado: incorporar al Dockerfile productivo la variante **T2** acreditada en B2 (Trixie sin GnuPG), con instalación productiva **limpia** y **sin** intercambio directo de directorios de datos entre Bookworm y Trixie con información real. Sin staging, commit, tags, cambios de política, workflows ni migraciones. Todo con datos y secretos **sintéticos** en un entorno desechable (Docker Desktop iniciado para el lote y detenido al terminar).

**Cambio** (único archivo de infraestructura): `deploy/production/postgres/Dockerfile` — base `postgres:16-trixie` por digest `sha256:a58e0deb…c811` (antes `16-bookworm` `sha256:8689d381…458a`), `pgbackrest=2.60.1-1.pgdg13+1`, `passwd`/`login.defs` 1:4.17.5-0+deb13u1 (revisión de `trixie-security`), purga de `gnupg`, `gpg*`, `dirmngr`, `gpgsm`, `gpgconf`, `pinentry-curses` y bibliotecas exclusivas (con `test -x /usr/bin/sqv`), `gosu` retirado como antes, material `snakeoil` retirado del sistema de archivos final y `USER postgres`. PostgreSQL sigue en 16.16. No hizo falta cambiar ningún script, prueba, compose, `policy.json` ni migración (V1–V34 y checksums intactos); las pruebas y scripts que mencionan el Dockerfile no codifican la distribución. Documentación actualizada: este archivo, [PREPROD_VPS_RUNBOOK §7.1](../deployment/PREPROD_VPS_RUNBOOK.md), [BACKUP_RESTORE](../deployment/BACKUP_RESTORE.md), [SECURITY_SCAN](../deployment/SECURITY_SCAN.md), [obligaciones](../deployment/PREPROD_GATE_1_OBLIGATIONS.md) y los registros de estado/decisiones.

**Correspondencia con T2.** Imagen final `sha256:5fede41d…efde7` construida con la orden de `build-release.sh` (`--platform linux/amd64 --pull=false`). Frente a la T2 de B2 reconstruida desde su Dockerfile: **133 paquetes dpkg idénticos (nombre y versión), 0 diferencias de metadatos de archivos y de hash** salvo lo que cambia por construcción (registros de apt/dpkg, caché de ldconfig, `/etc/hostname`) y los tres elementos `snakeoil` retirados. `base_digest()` de `build-release.sh` extrae el digest de Trixie del Dockerfile nuevo. Tras corregir solo comentarios del Dockerfile, la reconstrucción dio el **mismo id** de imagen; el Dockerfile final tiene SHA-256 normalizado `e5145e5e…ec05`.

**Garantías (imagen final con el compose productivo real, solo `postgres` + `migrate`)**: las 14 comprobaciones de B2 **PASS** y las mismas huellas de colación que T2 (tabla sintética de 200 020 filas): orden por índice == orden por ordenación en `C.UTF-8`, `C`, `en_US.utf8` e ICU; `amcheck` (`heapallindexed`) 161/0 (0 corruptos).

| Garantía | Resultado |
| --- | --- |
| Identidad: PostgreSQL 16.16 (pgdg13+1), pgBackRest 2.60.1, glibc 2.41, UID 999, sin `gosu`, solo-lectura, `cap_drop ALL`, `no-new-privileges`, `init`, `CapEff=0` | PASS |
| `initdb` (checksums, UTF8, `C.UTF-8`, SCRAM, TLS ≥ 1.2), V1→V34 con `migrate.sh` real y checksums V1 938196681 / V33 −1538103936 / V34 917849558, roles V33, matriz de privilegios y `harden` | PASS; matriz **idéntica** a la de la imagen anterior |
| SCRAM y TLS desde un cliente en la red `data`: sin TLS rechazado; TLS 1.3 y 1.2 con `verify-ca` contra la CA sintética (el servidor presenta `/run/inktoy/pg-tls`, no `snakeoil`); contraseña errónea y usuarios sin entrada TLS rechazados | PASS |
| Arranque como root: falla cerrado (`gosu: not found`, rc 127); procesos como UID 999 | PASS |
| pgBackRest: `check`, copia completa, `verify` rc 0, cifrado `aes-256-cbc`, `zst`; **PITR** (restaura a T, solo la marca 1, sale de recuperación, 34/0 y 200 020 filas); **fallo de archivado** y recuperación (`.ready` = 0, `check` OK); healthcheck del compose `healthy` | PASS |

**Recuperación y migración entre familias (B3; datos sintéticos, ambas direcciones, orden de líneas ignorado al comparar estados):**

| Ensayo | Resultado |
| --- | --- |
| Rollback antes de datos reales: reinstalación limpia con la imagen anterior por digest | PASS: identidad, V1→V34 y checksums idénticos, matriz de privilegios y roles **idénticos** a la imagen nueva |
| Restauración **lógica** C0 → F y F → C0 con ventana de mantenimiento (`REVOKE CONNECT`, `default_transaction_read_only = on`, sesiones del rol web terminadas; una escritura en la ventana falla) | PASS: `pg_dump -Fc` + `pg_restore --exit-on-error` rc 0 y sin salida; **firmas por tabla idénticas** (51 y 52 tablas, con 200 020 filas sintéticas); secuencias, restricciones, índices, rutinas V33 y ACL idénticos; `migrate.sh` responde «up to date» y `HARDEN_OK`; `amcheck` 162/0 y 163/0; operaciones confirmadas antes de la ventana presentes; el destino no hereda ajustes de base. Sin `harden`, solo difiere la materialización de la ACL de `flyway_schema_history` |
| Rollback antes de escrituras en el destino: reabrir el origen | PASS: estructura, privilegios y ACL idénticos al estado previo; escritura restablecida |
| **Canario de unicidad**: dos nombres que difieren solo por U+A7DC / U+019B en `categories` (índice `uq_categories_name` = `UNIQUE (lower(name))`), aceptados por Bookworm | `pg_restore --exit-on-error` en Trixie: **rc 1**, `could not create unique index "uq_categories_name" … Key (lower(name::text))=(ƛx) is duplicated`. **Sin** `--exit-on-error`: rc 1 y `errors ignored on restore: 1`, la restauración continúa y la base queda con 2 filas duplicadas **sin** el índice único. El *preflight* por secciones (pre-data + data, consulta de duplicados, post-data) los identifica sin tocar la base real |
| Remediación en el origen y repetición | PASS: tras renombrar la fila, la restauración lógica da rc 0, el índice existe, `amcheck` 162/0 y las firmas coinciden |
| Restauración **física** C0 → F (excepcional) sin canario | `amcheck`: 2 índices sintéticos malos (`w_icu`, `w_upper`), como en B2; `REINDEX DATABASE` + `REFRESH VERSION` → 162/0 |
| Restauración **física** C0 → F **con** el canario | `amcheck` además marca `uq_categories_name` (`heap tuple … lacks matching index tuple`); **`REINDEX` falla** por la clave duplicada; tras corregir los datos, `REINDEX DATABASE` y `amcheck` dan 162/0. Sin advertencias de PostgreSQL para `C.UTF-8` (solo para las colaciones sintéticas) |
| Restauración **física** F → C0 (rollback físico, excepcional) | Igual que B2: `amcheck` 2 malos en índices sintéticos; tras `REINDEX` 163/0. Una restauración física **hereda** los ajustes por base de datos del origen (observado: la ventana de solo lectura) |

El efecto de `glibc` 2.36 → 2.41 se **re-midió** con la imagen final: **10 346 puntos de código** con tablas ctype distintas y **27** con `lower()`/`upper()` distinto (todos pasan de «sin mapeo» a «con mapeo», Unicode 16; 0 donde Bookworm ya tenía mapeo); **0 diferencias** en ASCII, Latin-1, alfabeto español, dígitos y signos (71 caracteres). La reparación por `REINDEX` de B2/B3 se verificó sobre datos sintéticos y **no es una garantía universal para datos futuros**; por eso el procedimiento preferente entre familias es la restauración lógica con preflight (RUNBOOK §7.1).

**`snakeoil`.** `/etc/ssl/private/ssl-cert-snakeoil.key` (RSA 2048, root:`ssl-cert` 0640) y su certificado público (`CN=localhost`, autofirmado, vigente 2026-12-16 → 2036-12-13) **no** los entrega ningún paquete (`dpkg -S` sin resultado, `dpkg -L ssl-cert` sin archivos `snakeoil`): los **genera** el `postinst` de `ssl-cert` (`make-ssl-cert generate-default-snakeoil`) al construir la **imagen base**, y la clave privada viaja en una capa de la base pública `postgres` (corrige el texto de B2, que la describía como «clave de ejemplo del paquete»). Es el par de pruebas de Debian, único por imagen base pero público; no es una credencial de confianza. Ningún componente productivo lo usa: 0 referencias en el repositorio y `postgresql.conf` apunta a `/run/inktoy/pg-tls`; en la imagen solo lo nombran valores por defecto de `pg_createcluster` (`/etc/postgresql-common/createcluster.conf`, no usado: el clúster lo crea `initdb` desde el entrypoint) y su `postinst`. Se retiró del sistema de archivos **final** (clave, certificado y el enlace de confianza por hash `ce275665.0`, que quedaría colgante); el TLS con `verify-ca` y la matriz siguen en PASS. **Las capas heredadas de la base siguen conteniendo la clave** (capa de índice 8 de las 14, contando desde 0; la nuestra, la 13, solo añade los *whiteouts*): quitarla de las capas exige otra base o aplanar la imagen, fuera del alcance. **Causa de la ausencia del aviso de Trivy en imágenes derivadas, determinada:** Trivy v0.77.0 registra «Detected base layers» (13 de las 14 capas de C0) y no escanea secretos en ellas; sí lo reporta en las bases oficiales. No se tocó ninguna regla, severidad, exclusión ni la política.

**Seguridad (Trivy v0.77.0 fijado por digest, `verify-scanner` OK; **un único snapshot de bases** de 2026-12-18 para C0, T2 y la final; mismas banderas que B2; «fila» = par identificador + paquete HIGH/CRITICAL):**

| | C0 (Debian 12) | T2 (B2) | Final (B3) |
| --- | ---: | ---: | ---: |
| Paquetes del SO | 157 | 133 | 133 |
| Filas HIGH/CRITICAL (CRITICAL + HIGH) | 92 (3 + 89) | 65 (1 + 64) | 65 (1 + 64) |
| CVE únicos | 38 | 21 | 21 |
| Con versión corregida disponible | 0 | 0 | 0 |
| Secretos / mala configuración HIGH-CRITICAL | 0 / 0 | 0 / 0 | 0 / 0 |

Reproducibilidad: el rescan de C0 y de T2 con el mismo snapshot da **exactamente** las filas de B2 y la imagen final coincide fila a fila con T2. **C0 → final:** por filas, 26 persistentes, 66 corregidas o ya ausentes y 39 nuevas; por CVE únicos, 16 persistentes, 22 corregidos o ausentes y 5 nuevos. Las nuevas son `util-linux` (36 filas: CVE-2026-76642, -78408, -78409 y -78410 en 9 paquetes), `perl` 5.40 (CVE-2026-9538, ya presente en Perl 5.36) y `libsqlite3-0` (CVE-2026-119374). **Quedan 1 CRITICAL (libxml2 CVE-2026-6653) y 64 HIGH, ninguno con versión corregida publicada**; GnuPG ya no está. DS-0026 (LOW, sin `HEALTHCHECK` en el Dockerfile) es idéntico al anterior en la imagen y en el Dockerfile. Los canarios de cobertura (`pgbackrest`, `postgresql-16`) siguen presentes. **A-14 conserva su resultado real: FAIL.** Estimación derivada (no un reescaneo integral): sustituir las 92 filas de PostgreSQL de §5.7 por las 65 deja ≈ 89 bloqueantes (3 CRITICAL, 86 HIGH); el reescaneo integral con el candidato congelado corresponde a B7.

**Pruebas afectadas y alcance de la QA.** `node --test deploy/production/security/*.test.mjs`: 139/139 (Node 22.16.0 del host; la QA previa usó 22.23.4); `docker compose config` del compose productivo con la imagen final OK. **No se repitieron** las suites de backend, frontend, Nginx (36), `qa:selftest` ni los gates de Auth/Commercial porque ni el código ni sus imágenes cambiaron (evidencia reutilizable de §5.7). No se ejecutó el `trivy-scan.sh scan` integral ni `evaluate-scan.mjs` (requieren las tres imágenes y el candidato congelado: B7).

**Limitaciones:** datos sintéticos de pocos megabytes (no hay medición de RTO, RPO ni de tiempos de restauración del VPS: **siguen pendientes**, A-12/C-01); Docker Desktop local, no el VPS; `docker build` no se declara reproducible bit a bit (apt registra marcas de tiempo): la identidad es el id/digest de la imagen. Los ensayos físicos entre familias son excepcionales y no sustituyen el procedimiento lógico. El enlace de fecha entre bases de Trivy (snapshot) afecta a cualquier recuento absoluto: **no se usan recuentos como condición de ningún gate**.

### 5.9 B4 — Nginx sin privilegios root, puertos internos 8080/8443 (2026-12-20)

Alcance autorizado: eliminar DS-0002 (proceso maestro de Nginx como root en la imagen productiva frontend) con mínimo privilegio, conservando los contratos externos. Sin staging, commit, tags, cambios de política, workflows, PostgreSQL ni backend. Todo con datos, PKI y secretos **sintéticos** en un entorno desechable (Docker Desktop iniciado para el lote y detenido al terminar). Antes de modificar nada se comprobó el estado posterior a B3 (respaldo final 311/311 OK, ACL restringida, sin procesos residuales, Git y Docker sin cambios) y se creó un respaldo previo verificable de los archivos a tocar.

**Cambio.** `frontend/Dockerfile` (etapa `production`: `COPY nginx.production.main.conf`, `EXPOSE 8080 8443`, `USER 101:101` como **última** instrucción), `frontend/nginx.production.main.conf` (**nuevo**: configuración principal sin `user`, PID/bloqueo/cinco temporales bajo `/tmp`, registros a stdout/stderr), `frontend/nginx.production.conf` (`listen 8080`/`8443`, `port_in_redirect off`), `deploy/production/docker-compose.yml` (servicio `frontend`: `user: "101:101"`, **sin `cap_add`**, un único `tmpfs` `/tmp:size=48m,uid=101,gid=101,mode=0700`, puertos publicados `…:80:8080` y `…:443:8443` con el mismo bind a wg0), `apply-secret-permissions.sh` (clave de Nginx `101:101` `0400`, opción `--nginx-uid`) y `validate-config.sh` (`NGINX_KEY_OWNER`), más las pruebas `nginx-production.mjs`/`.test.mjs`/`verify-nginx-production.mjs` y la documentación. Misma base (`nginx:1.31.11-alpine@sha256:05bbdd39…ec96e`), mismo `busybox` fijado, mismo contenido estático; el firewall no cambia (filtra por el destino **original** previo al DNAT).

| | Antes (B3) | Después (B4) |
| --- | --- | --- |
| `Config.User` de la imagen / servicio | vacío (root) / sin `user` | `101:101` / `user: "101:101"` |
| Procesos del contenedor (con `init`) | 15: **3 como root** (init, maestro de Nginx, proceso auxiliar) con `CapEff=0x4c1`; 12 *workers* 101 | 15: **todos 101:101**, `CapEff = CapBnd = 0`, `no_new_privs` = 1 |
| Capacidades configuradas | `cap_drop ALL` + `CHOWN`, `SETGID`, `SETUID`, `NET_BIND_SERVICE` | `cap_drop ALL`, **ninguna** añadida |
| Puertos del contenedor / publicados | 80, 443 / 80, 443 (variables `INKTOY_HTTP(S)_PORT`) | **8080, 8443** / 80, 443 (sin cambio) |
| Directorios escribibles | `/tmp` 16 MiB, `/var/cache/nginx` 32 MiB, `/run` 4 MiB (`tmpfs`) | solo `/tmp` 48 MiB (`101:101`, `0700`) |
| Clave TLS de Nginx | `root:root 0640` | `101:101 0400` (ninguna otra identidad del stack puede leerla) |
| Directiva `user` / PID | `user nginx;` / `/run/nginx.pid` | sin `user` / `/tmp/nginx.pid` |

**Contratos externos (comparados antes y después con el mismo SPA, backend y peticiones).** (1) Contenedor aislado con backend sintético: **29/29 respuestas idénticas** (estado, cabeceras sin `Date` y hash del cuerpo): SPA y rutas profundas, 301/308, 400/405/413/414/421, TLS 1.2 forzado, SNI desconocido, eco de proxy (XFF/XFP/Host/cookie/CSRF), API 200/401/404/500. (2) Pila real (compose productivo + override QA, `migrate.sh` real V1→V34 `MIGRATE_OK`, backend y PostgreSQL): reemplazo **solo** del contenedor frontend por el anterior con su especificación previa (clave `root:root 0640`): **20/20 respuestas idénticas**, incluidos `/api/v1/health` 200, `auth/session` 401, login con origen propio 400 y ajeno 403, `X-Forwarded-*` falsificados y Host ajeno 421; se restauró el candidato nuevo. La única diferencia observable es interna (identidad de procesos y puertos del contenedor). **Ninguna cabecera de respuesta contiene `8080` ni `8443`**: `port_in_redirect off` impide que `Location` de `/assets`→`/assets/` y `/api`→`/api/` la exponga (con `Host` con o sin puerto), y el 308 sigue usando `$server_name`. Diferencia a nivel de archivos de las dos imágenes (3399 entradas): **solo** `/etc/nginx/nginx.conf` y `/etc/nginx/conf.d/default.conf` (más `/etc/hostname`, propio del contenedor).

**Garantías (candidato final construido con `build-release.sh --allow-dirty`; frontend `sha256:c001d2ad…b764`, `dirty=true` por no existir aún commit):**

| Garantía | Resultado |
| --- | --- |
| Verificador oficial `verify-nginx-production.mjs` en contenedor real **sin root, de solo lectura, `--cap-drop ALL`, `no-new-privileges`, `init`, `/tmp` único escribible** y backend sintético en su propio contenedor | PASS: **46 comprobaciones** (las 36 previas más 10 nuevas: procesos 101 sin ninguno root y `CapEff=0`, configuración efectiva del contenedor, FS de solo lectura, sockets exactos 8080/8443/127.0.0.1:8081, `Location` sin puerto interno, arranque limpio sin `emerg/alert/crit/permission denied`, **recarga** `nginx -s reload` como 101, reinicio y apagado ordenado `docker stop` con código 0 en ~1 s) |
| Pila real: el compose productivo con el frontend nuevo | PASS 12/12: imagen del manifiesto, `healthy`, `user 101:101`, `cap_drop ALL`/sin `cap_add`, sin `sysctls`, memoria 96 MiB y `pids` 128, FS RO, solo `/tmp` escribible, sockets y puertos (`127.0.0.1:18080→8080`, `127.0.0.1:18443→8443` en QA), clave `101:101 0400` legible por Nginx y **denegada** a `10001`, `999` y `65534`, redes `edge`+`app` (IP `172.30.20.10`), `backend` resuelve y `postgres` **no**, backend y PostgreSQL sin puertos al host (salvo el loopback de mantenimiento), HTTPS TLS 1.3 + HSTS, 308 y redirecciones sin puerto, reinicio y apagado ordenado |
| `validate-config.sh` con los permisos reales del volumen | PASS salvo `BIND_IP_LOOPBACK_ONLY_FOR_QA` (esperado en QA, bind 127.0.0.1); controles negativos: clave propiedad de root → `NGINX_KEY_OWNER`; clave `0644` → `NGINX_KEY_MODE` |
| Firewall: `firewall-static-check.sh` y pruebas de seguridad (`node --test deploy/production/security/*.test.mjs`) | PASS; 139/139 |
| Pruebas estáticas de Nginx (`nginx-production.test.mjs`: 18, con 5 nuevas y mutaciones negativas: `USER` ausente/root/nombre/no último, `EXPOSE`, `listen` privilegiado, `port_in_redirect`, configuración principal con `user`/PID o temporales fuera de `/tmp`, compose con `cap_add`/`privileged`/`sysctls`/puertos/`tmpfs`) y `qa:selftest` completo | PASS: 281/281 en la imagen Linux de QA con **Node v22.23.4** (la toolchain aprobada). En el host (Node 22.16.0): 213 PASS, 66 omitidas y 2 fallos en `qa-toolchain.test.mjs` (`QA_NODE_VERSION_REQUIRED_22_23_4`: causa de entorno, el Node del host; B4 no modificó esa prueba ni su código, y pasan en la toolchain aprobada) |

**Seguridad (Trivy v0.77.0 fijado por digest, `verify-scanner` OK con firma cosign; **mismo snapshot de bases de 2026-12-18**, `--network none`, mismas banderas que `trivy-scan.sh`; imagen anterior reconstruida desde el árbol sin modificar frente a la imagen candidata):**

| | Anterior (C0) | B4 |
| --- | ---: | ---: |
| `Config.User` de la imagen | vacío | `101:101` |
| Paquetes del SO | 72 | 72 |
| Vulnerabilidades HIGH/CRITICAL | 0 | 0 |
| Mala configuración HIGH/CRITICAL (**DS-0002**) | **1** | **0** |
| Otras (DS-0013 MEDIUM, DS-0026 LOW, 1 vulnerabilidad MEDIUM) y secretos | 3 y 0 | 3 y 0 (las mismas) |
| `trivy config` de `frontend/Dockerfile` | DS-0026 LOW | DS-0026 LOW |

La **única** diferencia entre ambos escaneos es la desaparición de DS-0002, por corrección real (no por excepción ni cambio de política, reglas, umbrales ni severidades). El escaneo integral del candidato congelado (`trivy-scan.sh scan` + `evaluate-scan.mjs`) **no** se ejecutó: corresponde a B7. Estimación derivada de bloqueantes de A-14: ≈ 88 (≈ 89 tras B3, menos DS-0002); **A-14 sigue FAIL**.

**Pruebas no repetidas y por qué.** Los gates oficiales Auth y Commercial y las suites de backend/frontend funcional **no** se repitieron: B4 no toca código de la aplicación, backend, migraciones ni `frontend/nginx.conf` (la variante local de SEC-HEADERS-1, cubierta por `security-headers.test.mjs`, que sigue PASS); el JAR del backend de la imagen reconstruida tiene el **mismo SHA-256** (`157aba3a…b2fe2`) que el evaluado en el reescaneo de la remediación, y la comparación 20/20 contra el backend real cubre lo que Nginx puede alterar (cabeceras de proxy, `Origin`, cookies y rutas).

**Limitaciones y riesgos residuales.** Datos y PKI sintéticos; Docker Desktop local, no el VPS (la propiedad real de los certificados y la renovación se ensayan en el VPS: la clave debe quedar `101:101 0400` tras cada emisión, `apply-secret-permissions.sh`); la comparación sobre la pila real usó llamadas sin sesión y el rechazo de login, no un inicio de sesión real (no se aprovisionaron usuarios; superado por el cierre focal, §5.10); `/etc/nginx/nginx.conf` y `default.conf` conservan modo `0755` por el contexto de compilación en Windows (legibles; sin efecto); el *entrypoint* oficial de la imagen base se mantiene y solo informa que no puede modificar `default.conf` (FS de solo lectura); DS-0013 y DS-0026 son de la base y de la ausencia de `HEALTHCHECK` en la imagen (el compose define el suyo) y no bloquean. Queda abierto, fuera de B4: B1, B5, B6, B7 y los 88 bloqueantes estimados.

### 5.10 B4 — cierre focal de las observaciones (2026-12-20)

Alcance autorizado: corregir y validar tres observaciones de B4 sin ampliarlo (contrato de la clave TLS en `validate-config.sh`, inicio de sesión real a través de la imagen final de Nginx, comprobación de SNI desconocido y prueba de recarga) y registrar el primer fallo de `migrate.sh`. Misma base `4704981e…`; sin staging, commit, tags ni push; solo datos, PKI, cuentas y secretos **sintéticos** en un entorno desechable (Docker Desktop iniciado para la tarea; recursos creados retirados por identificador). Precondiciones: HEAD = `origin/master`, índice y *stash* vacíos, sin tags; candidato B4-FINAL idéntico al árbol de trabajo (16/16 archivos); los nueve manifiestos de respaldo previos verificados (0 no-OK); respaldo previo independiente de los archivos a corregir. Las imágenes se reconstruyeron con `build-release.sh --allow-dirty` (ids nuevos; el JAR conserva el SHA-256 `157aba3a…b2fe2` de B4).

**1. Contrato exacto de la clave TLS.** Defecto reproducido (rojo): `apply-secret-permissions.sh` deja `nginx-tls/privkey.pem` en `101:101` `0400`, pero `validate-config.sh` la aceptaba con `^[0-7][0-4]0$` y solo comprobaba el UID. Una barrida de los 4096 modos con `101:101` aceptaba **35** (entre ellos `0440`, `0640` y `0740`, con lectura de grupo) y los 8 GID probados (0, 1, 100, 101, 102, 999, 10001 y 65534) con modo `0400`. Corrección mínima ([validate-config.sh:73-79](../../deploy/production/scripts/validate-config.sh)): igualdad exacta de UID `101`, GID `101` y modo `400` (`NGINX_KEY_OWNER`, `NGINX_KEY_GROUP`, `NGINX_KEY_MODE`) y clave no vacía (`NGINX_KEY_EMPTY`); la ausencia sigue rechazándola `FILE_MISSING:nginx-tls/privkey.pem`. Con el validador corregido la misma barrida acepta **1 de 4096 modos (`0400`)** y **1 de 64 combinaciones UID:GID (`101:101`)**. Se mantiene la separación entre el certificado público (`root:root 0644`) y la clave privada. Pruebas: estáticas en `nginx-production.test.mjs` (+8 con mutaciones: patrón permisivo, UID/GID sin comprobar, clave vacía, desacople entre el aplicador y el validador, clasificador de SNI y analizador del cable) y la prueba conductual `tls-key-contract.test.mjs` (**nueva**, 8 pruebas, Linux y root; se omite en otro entorno con motivo explícito) que ejecuta los scripts oficiales `make-internal-pki.sh`, `provision-config.sh` y `apply-secret-permissions.sh` sobre una PKI sintética: el aprovisionamiento oficial deja la clave `101:101 0400` y el certificado `root:root 0644` con validador PASS; se rechazan 22 modos distintos de `0400` (solo `NGINX_KEY_MODE`), 11 combinaciones de propietario y grupo, la clave ausente, vacía, un directorio y un *symlink*; una renovación sintética (clave `0640` del emisor) falla con los tres códigos y vuelve a PASS al repetir `apply-secret-permissions.sh`; `--nginx-uid 5000` lo rechaza el validador. La salida de las pruebas contiene solo códigos, nunca material de claves. Sobre el volumen real de la pila desechable: `101:101 0400` sin fallos de clave y, sobre ese mismo volumen, `0440`, `101:0`, `0:101` y `0640` rechazados con `NGINX_KEY_MODE`, `NGINX_KEY_GROUP`, `NGINX_KEY_OWNER` y `NGINX_KEY_MODE` (volumen restaurado y retirado al terminar); el único otro fallo del validador es `BIND_IP_LOOPBACK_ONLY_FOR_QA` (esperado en QA, bind `127.0.0.1`).

**2. Inicio de sesión real a través de Nginx productivo.** Pila real: compose productivo + override QA (`qa-prepare.sh`, proyecto `inktoyqa`, imágenes del manifiesto reconstruido), PostgreSQL `healthy`, `migrate.sh` real (`MIGRATE_OK`, V1→V34), backend y frontend `healthy`. Cuentas sintéticas con el mecanismo del fixture QA oficial (`E2eQaConfiguration.qaFixtures`: filas en `users` y `user_roles`; contraseñas aleatorias que no se imprimen; *hash* Argon2id `m=19456,t=2,p=1` generado con el `MixedPasswordEncoder` del JAR de la imagen final, porque el perfil productivo desactiva los usuarios semilla y exige solo Argon2id): una `CAJERO` y una `ALMACENERO`. **Todo el tráfico entra por `127.0.0.1:18443` → Nginx `8443` de la imagen final** (SNI `erp-qa.localhost`, CA sintética verificada, TLS 1.3); no se usó la variante local de Nginx ni se contactó al backend (no publica puertos). **15/15 comprobaciones PASS:**

| Comprobación | Resultado |
| --- | --- |
| Ruta | La imagen del contenedor es la del manifiesto; 15 procesos, todos `101:101` con `CapEff=0`; puertos publicados `127.0.0.1:18080→8080` y `127.0.0.1:18443→8443`; backend sin puertos publicados |
| Anónimo | `GET /api/v1/auth/me` 401 `no-store` sin cookie; `/api/v1/health` 200; política de borde en cada respuesta (HSTS una sola vez, `Server: nginx` sin versión, sin `X-Powered-By`) |
| Credenciales inválidas | Contraseña errónea y usuario inexistente: 401 con el mismo cuerpo (`INVALID_CREDENTIALS`, salvo `timestamp` y `traceId`) y sin cookie |
| Origen | `Origin` ajeno y `Sec-Fetch-Site: cross-site`: 403 sin cookie, aun con credenciales válidas |
| Login | 200 para `CAJERO` con `bindingId`, `csrfToken`, `expiresAt` y `user`; `Cache-Control: no-store`; sin contraseña ni *hash* en el cuerpo |
| Cookie | `__Host-inktoy-preprod-session` con `HttpOnly; Secure; SameSite=Strict; Path=/`, sin `Domain`, `Max-Age` ni `Expires` (de sesión); valor opaco de 69 caracteres que no aparece en el cuerpo ni en otra cabecera |
| Ruta protegida y sesión | `auth/me` 200 con la identidad correcta y `X-Inktoy-Csrf` igual al token del login, sin cookie nueva; `GET /api/v1/billing/series` (autorizada a `CAJERO`) 200; `auth/session` 200 con la misma vinculación y token; `auth/sessions` 200 |
| Vinculación | Sin `X-Inktoy-Session`: 428 `BINDING_REQUIRED`; vinculación distinta: 409; cookie alterada: 401; sin datos ni cookie (`SessionCookieAuthenticationFilter:152-158`) |
| RBAC y aislamiento | La cuenta `ALMACENERO` inicia sesión con cookie y vinculación propias y recibe **403** en `billing/series`; combinar la cookie de una cuenta con la vinculación de otra: 409; la primera sesión sigue válida |
| CSRF | POST con sesión válida sin token, con token errado y con `Sec-Fetch-Site: cross-site`: 403 sin cookie; la sesión sobrevive |
| Cierre de sesión | Con el token válido: 204 y cookie expirada (`Max-Age=0`, mismos atributos); la misma cookie, vinculación y token reciben 401 en `auth/me` y en la ruta de negocio; el segundo cierre recibe 401; la otra cuenta no se ve afectada; un nuevo inicio emite cookie, vinculación y token distintos y, al final, ninguna sesión sigue válida |
| Contratos externos | HTTP (`18080→8080`): 308 a `https://<host>/…` sin puerto interno; SPA 200; **ninguna** respuesta de toda la corrida contiene `8080` ni `8443` |
| Higiene | Ni el registro de Nginx ni el del backend contienen las contraseñas sintéticas; el registro de acceso de Nginx contiene las peticiones de inicio y cierre de sesión (el flujo pasó por Nginx) y ningún material de sesión |

Las primeras ejecuciones del arnés fallaron por errores del propio arnés (el campo real es `csrfToken`, el contrato de vinculación responde 428/409 y no 401, y el cuerpo del 401 incluye `timestamp` y `traceId` distintos por solicitud); se corrigieron contra el código vigente (`AuthController`, `SessionCookieAuthenticationFilter`) y las aserciones quedaron más precisas, no más débiles. No se encontró ningún defecto de producto. La evidencia está saneada: sin valores de cookie, vinculación, token ni contraseña.

**3. SNI desconocido y recarga.** Defecto reproducido: la comprobación de SNI desconocido de `verify-nginx-production.mjs` terminaba en `|| true`, de modo que cualquier error la daba por PASS. Control negativo: con un Nginx **sin** `ssl_reject_handshake` el cliente recibía el certificado (error de nombre `ERR_TLS_CERT_ALTNAME_INVALID`, mensajes de *handshake* 2, 11, 12 y 14 en el cable) y la lógica anterior seguía en PASS (falso negativo demostrado). Nginx productivo ya rechazaba correctamente (`ssl_reject_handshake on` en el servidor por defecto), por lo que **no se modificó**. La comprobación nueva exige, con un control positivo para el nombre exacto, que cuatro nombres ajenos (sufijo, prefijo, subdominio y otro dominio) y la ausencia de SNI terminen con la alerta TLS fatal `unrecognized_name` (`ERR_SSL_TLSV1_UNRECOGNIZED_NAME`), y en el cable (ClientHello TLS 1.2 crudo) que la respuesta sea **un único registro de alerta** (tipo 21, nivel 2, descripción 112) sin mensajes de *handshake* ni `Certificate`; un error genérico, de certificado o de conexión no cuenta como rechazo. Los controles de TLS 1.1/1.0 se clasifican ahora por código TLS (`ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION`). La prueba de recarga ya no se limita a `nginx -s reload`: se emite un segundo par sintético de la misma CA; un par incoherente lo rechaza `nginx -t` (`[emerg]`, sin imprimir clave); el certificado servido **no cambia** sin recarga y **cambia** (otro número de serie) tras `nginx -t` + `nginx -s reload` como 101, con el maestro intacto y los *workers* en 101. **Alcance declarado:** acredita el mecanismo de recarga con material sintético; **no** acredita una renovación real por una CA, la propiedad `101:101 0400` de la clave renovada ni el procedimiento en el VPS. Resultado: verificador oficial **46/46 PASS** (mismo número de comprobaciones; las de SNI, TLS 1.1/1.0 y recarga, reescritas), sin contenedores ni redes residuales.

**4. Primer fallo de `migrate.sh` (registro; el script no se modificó).** En B4 el primer `migrate.sh` de la pila real falló y el segundo pasó. Reproducción controlada (pila QA nueva con PostgreSQL detenido): invocado en frío, `migrate.sh` termina en `[2/5]` con `psql: … connection to server on socket "/var/run/postgresql/.s.PGSQL.5432" failed: No such file or directory` (`rc=2`, PostgreSQL aún `starting`); tras esperar `healthy`, el segundo intento aplica V1→V34 y termina en `MIGRATE_OK`. Causa en el código: `migrate.sh:22` ejecuta `dc up -d postgres` sin `--wait` y el paso `[2/5]` abre `psql` de inmediato. **Clasificación:** (a) fue una carrera del arnés de B4, que no esperó a `healthy` (el orden documentado del README, pasos 6 y 7, levanta y verifica PostgreSQL antes de migrar); (b) pero el requisito de disponibilidad es **del procedimiento**, no solo del arnés: invocado en frío, el script falla por sí mismo. En el cierre focal la pila se levantó con `up -d postgres` + espera de `healthy` + `migrate.sh` y pasó a la primera. **Pendiente (B-18):** comprobar en P1 real o P2 el orden documentado y decidir si `migrate.sh` debe esperar a PostgreSQL.

**5. Regresión proporcional.** Verificador oficial re-ejecutado tras el último cambio, con el SPA extraído de la imagen final: 46/46. `qa:selftest` completo en la imagen Linux de QA (Node v22.23.4, 0 omitidas): **297/297** (los 281 anteriores + 16 nuevos); en `nginx-production.test.mjs` no se perdió ningún título histórico (21 → 31 por identidad). En el host Windows (Node 22.16.0): 215/217; los 2 fallos son los de `qa-toolchain.test.mjs` (`QA_NODE_VERSION_REQUIRED_22_23_4`, causa de entorno; archivo sin cambios) y la prueba conductual de la clave se omite fuera de Linux. **No repetido:** los gates Auth y Commercial, las suites de backend y frontend funcional, el escaneo Trivy y la comparación de contratos de B4 (no cambió Nginx productivo, `docker-compose.yml`, los Dockerfiles, `migrate.sh`, el backend ni la aplicación; el JAR conserva su SHA-256) y B3.

**Limitaciones y riesgos operativos pendientes de validación real** (obligación B-17): (1) renovación **real** de certificados y reaplicación segura de permisos (`apply-secret-permissions.sh` tras cada emisión; el gancho de renovación no se ha ejecutado con una CA real); (2) verificación de la clave y el certificado **finales** en el VPS (propietario, grupo, modo, par coherente, cadena y vigencia); (3) exposición efectiva y firewall en el VPS (`verify-exposure.sh --remote` desde un equipo externo); (4) validación en el VPS de los mecanismos de despliegue (carga de imágenes por id, orden documentado, `migrate.sh`, recarga). Docker Desktop local y datos sintéticos no los sustituyen. **Clasificación del cierre: B4 conserva PASS (local)**; A-14 sigue FAIL, P1 PARTIAL y PREPROD-GATE-1 abierta.

### 5.11 B1 — clasificación por CVE de los hallazgos HIGH/CRITICAL pendientes (2026-12-20)

Alcance autorizado: investigación y documentación, **sin** cambios de dependencias, Dockerfiles, compose, aplicación, políticas, severidades, reglas ni exclusiones de Trivy, sin excepciones ni aprobaciones, y sin operaciones Git. Base `4704981e…`. Docker Desktop se usó solo para inspeccionar imágenes ya construidas en contenedores desechables **sin red** y para una sonda de carga de módulos sobre la etapa `build` del frontend (imagen temporal eliminada); no se cambió ningún artefacto.

**Inventario (no integral).** Reconstruido desde los JSON crudos de cada etapa: **88 filas** HIGH/CRITICAL (backend 2, `lock-all` 21, PostgreSQL 65; 3 CRITICAL y 85 HIGH) con **44 identificadores únicos**; 175 de las 220 claves de la línea base están corregidas o ausentes, 45 persisten y 43 son nuevas (paquetes de Debian 13). El «88» suma escaneos del 2026-12-18 al 2026-12-20 con la base de Trivy del 2026-12-18: **no** es un reescaneo integral (lo hará B7).

**Clasificación con evidencia** (detalle por CVE y 14 puntos en el dossier interno no publicado):

| Clase | Filas | CVE | Resumen |
| --- | ---: | ---: | --- |
| C2 corregible por actualización mayor | 2 | 2 | Spring Framework 6.2.19: solo corrige Framework ≥ 7.0.9 (Boot 4.x, B5); 0 referencias en las 962 clases propias, sin declararlas no aplicables |
| C4 no aplicable con evidencia suficiente | 46 | 16 | Componente o precondición ausente en el artefacto (detalle por CVE en el dossier interno no publicado) |
| C5 aplicable con controles compensatorios | 40 | 26 | 21 `tar` 7.5.24 (cadena de compilación) y 5 de Debian 13 (incluye libxml2 CVE-2026-6653); dependen de controles de ejecución y de red que se conservan (B-20) |
| C1/C3/C6/C7 | 0 | 0 | Ninguna corrección compatible disponible hoy; sin «aplicable sin mitigación»; sin «no determinado» |

**Evidencia.** Los dictámenes se apoyan en la inspección de las imágenes finales, la lectura de las fuentes del fabricante y una sonda de carga del `build` del frontend; el detalle por CVE y por componente (14 puntos) se conserva en el dossier interno no publicado. La no aplicabilidad no se apoya solo en búsquedas de texto, ausencia de `import`, usuario no-root o aislamiento de red: lo que depende de controles de ejecución se clasificó C5.

**Qué no cambió.** A-14 sigue **FAIL**, P1 **PARTIAL**, PREPROD-GATE-1 abierta; no hay excepciones activas ni aprobaciones (ningún borrador de excepción está aprobado); `policy.json`, `exceptions.json`, el workflow y Trivy no se tocaron. **Pendiente (decisiones del propietario):** cómo reflejar C4/C5 en la puerta (B-19), autorizar B5, enfoque de B6, y reescaneo integral en B7. Evidencia detallada: dossier interno en un respaldo privado fuera del repositorio.

### 5.12 B5a — caracterización y preparación de la migración a Spring Boot 4 (2026-12-20)

Alcance autorizado: pruebas de caracterización, fixtures sintéticos, documentación y evidencia sobre Spring Boot **3.5.16**; **sin** migrar y sin tocar código funcional, contratos, dependencias, BOM, imágenes, configuración de ejecución, políticas, workflows ni secretos; sin operaciones Git. Base `4704981e…`. Informe completo: [PREPROD_GATE_1_B5A_SPRING_BOOT_4.md](PREPROD_GATE_1_B5A_SPRING_BOOT_4.md).

**Precondiciones.** HEAD, rama, índice (0), stash (0) y 27 entradas de `git status` iguales a las del candidato REMEDIATION/B4; `backend/pom.xml` y `backend/Dockerfile` idénticos (SHA-256) al respaldo previo; `backend/src/main` sin diferencias con HEAD; respaldos PREPROD-GATE-1 verificados (0 fallos). Respaldo previo de los 7 archivos afectados y del inventario del árbol (11 entradas, sin sobrescribir).

**Investigación (fuentes oficiales y BOM de Maven Central).** Destino 4.2.1 (Framework 7.1.1, Security 7.2.1, Hibernate 7.4.18, Flyway 12.11.0, Tomcat 11.0.30, Jackson 3.1.9, Testcontainers 2.0.5); matriz de compatibilidad en 14 áreas con efecto comprobado/hipótesis; riesgo principal **R1**: `intent_hash` se calcula sobre el **texto** JSON y Jackson 3 ordena las propiedades alfabéticamente por defecto. Ninguna dependencia se actualizó.

**Pruebas nuevas (18, 6 clases).** `OperationProtocolContract…` (5), `HttpJsonContractCharacterization…` (5), `PublicRouteParity…` (2; 51 sondas sobre servidor real), `RoleAuthorizationMatrix…` (1; 60 decisiones), `FlywayHistoryContract…` (3; 34 checksums y control de checksum alterado), `MultipartLimitContract…` (2). **Controles negativos** M1–M10 en una copia temporal: las 10 mutaciones (orden alfabético de la intención, renombre y tipo de campos del `command_snapshot`, `fail-on-trailing-tokens`, ruta pública, rol de un endpoint, checksum de V10, límite multipart, fechas como marcas de tiempo, omisión de nulos) fueron detectadas por fallo de aserción.

**QA oficial.** L0 (copia prístina, 0 diferencias con el repositorio) `./mvnw -o clean verify "-DargLine=-Dserver.address=127.0.0.1"`: `BUILD SUCCESS`, **1355** pruebas, 0/0/0, 371 s. L1 (candidato): **1373**, 0/0/0, 382 s; las 1355 identidades siguen en PASS y se añaden 18; el agregado SHA-256 de las clases y recursos de la aplicación y los 121 JAR de `BOOT-INF/lib` son **idénticos**. Gate Auth **PASS** (5 PASS, 36 de seguridad, 19 hipótesis; 295 s) y gate Commercial **PASS** (12/12; 168 s) desde la copia de ruta corta verificada byte a byte (1723 archivos). PostgreSQL de las pruebas: `postgres:16-alpine` (índice `sha256:e7642ac3…`, PG 16.16), descargado explícitamente por la etiqueta que usan las pruebas, sin sustituirla.

**Hallazgos (fuera de alcance, no corregidos).** H-B5a-1…H-B5a-5 (tabla de «Hallazgos de la QA»). **Obligaciones nuevas:** B-23…B-27.

**Qué no cambió.** A-14 **FAIL**, P1 **PARTIAL**, PREPROD-GATE-1 abierta; B1 PASS documental con sus pendientes (B-19…B-22, CVE-2026-6653), B3/B4 PASS (local), H25/H26/H28 (+H27), verificaciones reales de renovación TLS y coordinación del arranque (B-17, B-18) y mediciones reales de RPO/RTO. Sin excepciones, VEX, reclasificaciones ni cambios de política. **B5b no está autorizado.**

### 5.13 B5b-0 — preparación compatible previa a Spring Boot 4 (2026-12-20)

Alcance autorizado: cambios preparatorios compatibles con Spring Boot **3.5.16**, sin actualizar la plataforma ni añadir dependencias, sin tocar contratos HTTP, lógica comercial, migraciones, Auth/sesión, Nginx, imágenes productivas, políticas ni workflows; sin operaciones Git. Informe completo: [PREPROD_GATE_1_B5B0_PREPARATION.md](PREPROD_GATE_1_B5B0_PREPARATION.md).

**Precondiciones.** HEAD, rama, índice (0), stash (0), las 34 entradas de `git status` y los 1723 archivos del árbol idénticos al final de B5a; respaldos de B5a verificados (69/0 y 11/0); respaldo privado exclusivo.

**Cambios.** (1) `@JsonPropertyOrder` en `ReceiptIntent` y `Payload` con el orden que ya emitía 3.5.16: el texto hasheado no depende del valor por defecto del serializador (Jackson 3 ordena alfabéticamente); sin canonicalización global ni cambios de configuración de Jackson. (2) Bean `PathPatternRequestMatcherBuilderFactoryBean` en `SecurityConfig`: los 6 matchers de ruta pasan de `DeferredRequestMatcher [Mvc/Ant]` (deprecados) a `PathPatternRequestMatcher`, con las mismas reglas; `AuthHttp` sin cambios. (3) B-23: `postgres` (17 contenedores en 15 clases + `TestcontainersConfiguration`, antes `latest`) y Ryuk fijados por digest en `TestImages`/`testcontainers.properties`, y `postgres`/`eclipse-temurin` por digest en los runners de los gates; mismas identidades que B5a.

**QA.** Verificación oficial completa del candidato congelado: `BUILD SUCCESS`, **1389** pruebas, 0/0/0, 368 s; frente a B5a L1, 0 identidades perdidas o cambiadas y 16 nuevas en PASS. Fixtures heredados (texto, bytes, hash y JSONB) generados por la línea base, también bajo orden alfabético; replay de filas heredadas por servidor real; inventario de matchers congelado; 51 sondas y 60 decisiones sin cambios; A/B a través del Nginx productivo con los jars de línea base y candidato: 0 diferencias y 0 violaciones. JAR candidato frente a línea base: 121 JAR de `BOOT-INF/lib` idénticos, solo cambian `ReceiptIntent`, `ReceiptIntent$Payload` y `SecurityConfig`. V1–V34 sin cambios (34 checksums). gates Auth (5/36/19) y Commercial (12/12) PASS. Controles negativos: N1–N8 (orden de la intención, bean, permisos, imágenes) y M1–M10 de B5a repetidos sobre el candidato, **todos detectados** por fallo de aserción. Deprecaciones: 0 usos de API deprecada de terceros en main y test.

**Hallazgos.** H-B5a-4 diagnosticado (parámetro obligatorio ausente o inválido → 500 genérico, familia H-B5a-1; con parámetros válidos, 200); H-B5a-5 corregido en local; H-B5a-1/2/3 persistentes; ninguno nuevo.

**Qué no cambió.** A-14 **FAIL**, P1 **PARTIAL**, PREPROD-GATE-1 abierta; B-26 y B-27 abiertos; hipótesis de Boot 4 sin acreditar. **B5b-1 no está autorizado.**

### 5.14 Publicación controlada del candidato P1 y CI de referencia previa a B5b-1 (2026-12-21)

**Alcance autorizado.** Preparación documental, un único commit en `feat/preprod-gate-1`, push sin force y PR en borrador contra `master`. Sin merge, tags, despliegues ni publicación de imágenes; sin cambios de workflows, políticas, protecciones, secretos, código funcional, dependencias, pruebas ni migraciones; B5b-1, B5b-2, B5c, B6, B7 y P2–P6 no se inician.

**Estado de partida verificado.** HEAD `4704981e…` = `origin/master` (sin cambios en el remoto); la rama no tenía upstream ni existía en el remoto; índice 0, sin stash ni tags; los 1730 archivos del árbol coincidían (SHA-256) con el inventario final de B5b-0; los respaldos privados de las fases previas verificados al 100 %; protecciones de `master` (checks `backend`, `frontend`, `e2e-auth` y `e2e-commercial`, PR obligatorio, historial lineal, conversaciones resueltas), secret scanning y push protection vigentes, sin secretos, entornos ni webhooks del repositorio.

**Diferencias intencionales respecto del candidato B5b-0** (solo documentación y exclusión de información privada): (1) el dossier por CVE de B1 no se publica (queda sin seguimiento y con copia privada verificada; se publican 110 de los 111 archivos del candidato); (2) las siete referencias al dossier se sustituyeron por resúmenes, y el contenido derivado de él (condiciones de B-20, resultados C4/C5, evidencia) se generalizó sin alterar resultados, cifras ni severidades; (3) se retiraron rutas personales y nombres de respaldos privados; (4) B-25 verificada documentalmente (fuentes oficiales y fechas de soporte) y B-28 nueva (CVE-2026-142547); (5) D-036, esta sección y los bloques de estado. Código, dependencias, configuración, pruebas y migraciones: idénticos al candidato acreditado (SHA-256 e identificador de blob de Git).

**Conciliación de identificadores.** Las 88 filas HIGH/CRITICAL contienen 44 CVE únicos; el identificador 45 que menciona el dossier (CVE-2026-4738, zlib, MEDIUM, imagen frontend) está fuera del inventario bloqueante.

**Verificaciones previas a publicar.** Escaneo local de secretos con Trivy 0.77.0 fijado por digest y firma verificada con cosign, sin red y sin enviar archivos a terceros; permisos efectivos de cada workflow y job (`ci.yml` y `security-scan.yml` con `contents: read`; Qodana conserva sus permisos propios y no hay `QODANA_TOKEN`); ninguna publicación de imágenes, despliegue ni migración productiva en los workflows; las salidas públicas del escaneo son solo agregadas.

**CI oficial.** Pendiente de observación sobre el SHA publicado (backend, frontend, e2e-auth, e2e-commercial, security-scan y Qodana). Los resultados no se usan para modificar A-14 (FAIL), políticas ni excepciones; B-23 y B-27 solo avanzan con evidencia oficial.

### 5.15 B5b-1 — migración controlada a Spring Boot 4.2.1 y CI oficial de referencia del PR #108 (2026-12-21)

**CI oficial de referencia (PR #108, SHA publicado `78a193a`, Spring Boot 3.5.16; no es la CI del candidato B5b-1).** `backend`, `frontend`, `e2e-auth`, `e2e-commercial` y Qodana en verde; `security-scan` en rojo por la política (como se esperaba para A-14): **90 hallazgos bloqueantes** (backend 2 CRITICAL; PostgreSQL 67 = 1 CRITICAL + 66 HIGH; lockfile completo 21 HIGH; frontend y Dockerfiles 0), 0 secretos, 0 excepciones; bases de 4.2 h, 4.4 h y 0 h. Los valores locales anteriores (**88 filas / 65 de PostgreSQL**, B3/B4) se conservan como histórico: la diferencia con 90/67 (2 filas de PostgreSQL pasaron a HIGH/CRITICAL por reclasificación al usar una base de vulnerabilidades más reciente; conciliada en el informe privado de la evaluación de la CI) no se debe a un cambio de código. Esta CI **no** acredita el candidato B5b-1.

**B5b-1 (local).** Resumen en la fila de la tabla de veredicto y detalle en el [informe](PREPROD_GATE_1_B5B1_SPRING_BOOT_4_MIGRATION.md): versiones efectivas y pines retirados, Jackson 3 e `intent_hash`, prueba bidireccional con los JAR reales, Spring Security 7, Flyway y Testcontainers 2 (Ryuk 0.14.0 por digest, la versión por defecto de la librería), QA, escaneo y rollback. **Escaneo:** imagen backend 2 CRITICAL / 0 HIGH / 86 MEDIUM / 25 LOW → 0 / 0 / 84 / 25 con el mismo Trivy fijado por digest y la misma base; ningún hallazgo nuevo. Total derivado ≈ 88 (67 de PostgreSQL + 21 del lockfile): **estimación**, no un reescaneo integral ni una CI del candidato; los hallazgos de PostgreSQL y del lockfile persisten (B7). **A-14: FAIL.**

**Cierre focal de B5b-1.** Causa raíz del 500: el convertidor Jackson 3 de Spring MVC 7.1.1 envuelve los errores de lectura en `HttpMessageNotReadableException`, y `GlobalExceptionHandler` solo la mapeaba a 400 en las rutas de checkout y delegaba el resto en el manejador genérico (500 saneado). Contrato implementado: 400 con `message` fijo «Invalid request body» y la envoltura habitual; sin relajar Jackson; el resto de excepciones sigue en 500 saneado. Pruebas: `UnreadableRequestBodyContractIntegrationTest` (5), `GlobalExceptionHandlerTest` (+5) y la expectativa de caracterización actualizada de forma explícita; controles C1–C8 detectados; pasada completa 1400/1400 (377 s), Auth 259 s y Commercial 148 s PASS; imagen del Dockerfile con sonda HTTP real 17/17 y escaneo 0 CRITICAL / 0 HIGH (84 MEDIUM, 25 LOW, igual que antes del cambio). Ryuk 0.14.0 fijado por digest del índice `sha256:7c1a8a9a…` y verificado en ejecución. **H-B5a-2 y la familia de cuerpos ilegibles de H-B5a-1: resueltas; el resto de H-B5a-1 sigue abierto.**

### 5.16 B5b-2a y B5b-2b — publicación y CI oficial (2026-12-21)

Ambos se publicaron sin `force` en el PR #109 (en borrador, sin integrar); `master` intacta y PR #108 sin cambios. La CI evaluó la fusión de prueba con árbol idéntico al del commit.

| Commit | `ci` | Qodana | `security-scan` | Bloqueantes |
| --- | --- | --- | --- | --- |
| `9139101d` (B5b-2a) | 50922454782 success: backend 1412/0, Vitest 1406, Auth 5/5 y Commercial 12/12 | 50922454783 success | 50922455003 `FAIL_POLICY` | 88 (1 CRITICAL, 87 HIGH) |
| `fdb25001` (B5b-2b) | 50956563616 success: backend 1419/0, resto igual | 50956563732 success | 50956563752 `FAIL_POLICY` | 90 (1 CRITICAL, 89 HIGH) |

El paso de 88 a 90 ocurre con el mismo lockfile: son dos filas nuevas de dependencias de desarrollo al actualizarse la base de Trivy. La cifra 90 del PR #108 era otro conjunto (incluía 2 filas del backend, ya corregidas). La CI publica resultados agregados: no permite afirmar identidades individuales, y el verde de la cobertura Java no implica detección en la copia sombreada de Jackson del AWS SDK. Con esta evidencia y la ya registrada quedan acreditadas B-23, B-25, B-26 y B-27, cada una con el alcance que fija la matriz (B-26: ensayo bidireccional solo local; B-27: no es una auditoría independiente); B-28 no.

### 5.17 B6a — `parse5` y `probe-image-size` en el lockfile (2026-12-21, local)

Validado sobre `fdb25001` antes de publicar (en ese momento sin staging ni commit). **Resolución reproducible** (Node 22.23.4 y pnpm 12.19.0, en una copia aislada de `package.json`, lockfile y workspace): `pnpm update --lockfile-only --depth Infinity --no-save parse5 probe-image-size`. Repetir la resolución no produce cambios; no hicieron falta overrides.

| Verificación | Resultado |
| --- | --- |
| Delta del grafo | `parse5` 8.1.1, `probe-image-size` 7.5.0, `entities` 9.0.0 (la exige `parse5` 8.1.1); desaparece `stream-parser` (la retiró `probe-image-size` 7.5.0). `tar`, `pacote` y `node-gyp` sin cambios |
| Procedencia | Integridad SHA-512 recalculada y firma del registro npm válidas; sin scripts de instalación |
| Instalación congelada limpia (almacén vacío) y `build` | rc 0 en base y candidato; `dist` idéntico por ruta y contenido |
| Imagen productiva (Dockerfile sin cambios) | Sistema de archivos y configuración idénticos; HTTPS con TLS sintético igual en todas las rutas; verificador oficial de Nginx 46/46 PASS |
| Vitest | 68 archivos y 1406 pruebas en verde en base y candidato, mismas identidades |
| `qa:selftest` | Windows sin fallos (omitidas las que exigen Linux); imagen Linux de QA 297/297 en base y candidato |
| Suite focal crítica | 52/52 en base y candidato, mismas identidades |
| Controles de corrección | El defecto de cada paquete se reproduce en la versión anterior y no en la nueva; los casos normales y sus consumidores (`less`, reescritor HTML de Angular) dan la misma salida |
| Trivy fijado, misma base, sin red | lockfile completo 23 → 21 filas HIGH/CRITICAL, lockfile de producción 0 → 0, imagen del frontend 0 → 0; sin filas nuevas en ningún artefacto |

**Incidencia de control del entorno:** tras retirar los recursos propios de B6a faltan 11 registros de caché de construcción de Docker que existían antes; causa no determinada. No se reconstruyeron; imágenes, contenedores, volúmenes y redes coinciden con la línea base, pero no se afirma una restauración exacta.

**Límites:** resultados locales, no CI; el escaneo no incluye backend ni PostgreSQL (sin cambios) y no es el reescaneo integral de B7. **Rollback:** restaurar `frontend/pnpm-lock.yaml` del commit `fdb25001` (comprobado sobre una copia).

**CI oficial de B6a (2026-12-21, PR #109, `d63e077f`, registrada el 2026-12-22):** `ci` (run 50975430132) y Qodana (run 50975430102) en verde; backend 1419, Vitest 68 archivos y 1406 pruebas, suite focal crítica 52, Auth (5/36/19) y Commercial (12/12) sin pérdidas. `security-scan` (run 50975430261): `FAIL_POLICY` con **88 filas bloqueantes (1 CRITICAL, 87 HIGH)**: PostgreSQL 67, lockfile completo 21, resto 0. El resultado anterior (`fdb25001`) fue 90. La CI solo publica agregados; que las filas corregidas son dos HIGH y dos LOW de `parse5` y `probe-image-size` se comprobó en local con los dos lockfiles publicados y una misma base. La CI no publica el digest de su base de Trivy, así que no se afirma que ambas ejecuciones usaran exactamente la misma.

### 5.18 B6b — control de las condiciones de exposición de `tar` (2026-12-22, local)

Validado sobre `d63e077f` antes de publicar. Se refiere al **paquete npm `tar`** (7.5.24, solo por `@angular/cli` → `pacote` → `tar`, también vía `node-gyp`), no al comando `tar` del sistema con el que los Dockerfiles y la acción de CI preparan pnpm. Código: [`tar-exposure.mjs`](../../frontend/e2e/qa/tar-exposure.mjs) y sus pruebas, dentro de `qa:selftest`, que la CI ya ejecuta.

| Condición vigilada | Falla si |
| --- | --- |
| Dependencias | `tar` llega al árbol de producción (cualquier versión), aparece una arista no evaluada hacia un `tar` afectado, viene empaquetado dentro de otro paquete o algún paquete no trae la integridad del registro |
| Instalación | se relaja, retira o añade sin evaluar un ajuste de pnpm (también por línea de órdenes o variable de entorno), se permite un script de dependencia, hay un script de instalación propio o una instalación no congelada |
| Imagen productiva | sale de la compilación algo más que la salida del navegador, la imagen ejecuta un gestor de paquetes o la compilación deja de correr sin red |
| Herramientas | `package.json`, Dockerfiles, workflows, scripts de despliegue o runners de QA invocan una orden no evaluada (`ng update`, `ng add`, `npx`, `node-gyp`…) o importan `tar` o `pacote` |

Lee estructuras (grafo del lockfile, configuración, etapas de Docker, órdenes tokenizadas y AST de los runners), no busca cadenas, y falla ante una sintaxis que no entiende. Si `tar` desaparece o pasa a una versión corregida, las reglas de cadena y herramientas dejan de aplicarse y el resto se mantiene.

| Verificación | Resultado |
| --- | --- |
| Uso real medido (resolución de módulos con Angular CLI 21.2.29) | `build`, `serve` y `test` no cargan `tar`, `pacote` ni `node-gyp`; control positivo: `ng update` sí los carga |
| Pruebas del control | 15/15; las 297 autopruebas anteriores se conservan |
| `qa:selftest` | Windows: 238 en verde y 66 omitidas (exigen Linux), 0 fallos; imagen Linux de QA: 312/312 |
| Mutaciones en disco sobre una copia aislada | 9/9 fallan por la aserción esperada y con el código esperado; 2/2 controles positivos en verde; copia restaurada idéntica |
| Compatibilidad con la retirada de `tar` | en dos árboles de ensayo sin `tar` el control pasa sin cambios |

**Límites:** es una prueba estática y **no** declara ausencia de vulnerabilidad: los avisos de `tar` siguen abiertos y A-14 no cambia. No ve órdenes construidas dinámicamente ni lo que alguien ejecute a mano en su equipo (`ng update` y `ng add` siguen siendo operaciones no evaluadas).

**Identidad del JAR.** El JAR del gate Comercial cambia de SHA-256 entre ejecuciones con el mismo código. En local, dos compilaciones sin `project.build.outputTimestamp` dan las mismas 1427 entradas con el mismo contenido y orden, y solo difieren en fechas; con ese valor fijado son idénticas byte a byte. `backend/Dockerfile` ya lo fija, así que la identidad del JAR que se despliega no se ve afectada. Los JAR de la CI no se compararon entre sí.

**Evolución de la base de avisos.** Con la base de Trivy del 2026-12-22 (local, no es CI), la imagen PostgreSQL construida desde el Dockerfile sin cambios pasa de 67 a 75 filas HIGH/CRITICAL por dos avisos publicados después, sin corrección para Debian 13. Un aumento equivalente en la próxima CI no procedería de B6b. No es el reescaneo integral de B7.

**Rollback:** retirar los dos archivos `tar-exposure*` y revertir la documentación; no hay estado ni configuración que restaurar.

### 5.19 B6c — adopción de Angular 22 (2026-12-22, local)

Validado sobre `698f3c59` antes de publicar. Angular 21.2 → 22.3.4, Angular CLI 21.2 → 22.3.2 con `@angular/build`, TypeScript 6.0 y Vite 8.3.8; Node 22.23.4 y pnpm 12.19.0 no cambian. Las versiones adoptadas son las últimas de su línea, no están retiradas y llevan firma del registro.

| Tipo de cambio | Contenido |
| --- | --- |
| Migraciones oficiales | `ChangeDetectionStrategy.Eager` explícito en componentes y dobles de prueba (Angular 22 pasa a `OnPush` por defecto), `withXhr()` en `main.ts` (el transporte por defecto pasa a `fetch`) y ajustes de `tsconfig.app.json` y `tsconfig.spec.json` |
| Dependencias | `package.json` y lockfile: 1008 → 667 paquetes distintos; `tar`, `pacote` y `node-gyp` ya no están |
| Configuración | compiladores de `@angular/build` en `angular.json`; `baseUrl` retirado de `tsconfig.json` (TypeScript 6 lo rechaza); en `pnpm-workspace.yaml` solo queda la versión fijada de `ws` |
| Ajustes manuales | (1) `checkNoChanges` retirado de un doble de `ChangeDetectorRef`, porque la interfaz ya no lo declara; (2) estrategia `Eager` en la página de limpieza de productos, que la migración omitió por compilarse solo desde la entrada de QA; (3) `withXhr()` en esa entrada, para probar con el mismo transporte que producción |
| Controles | `tar-exposure` considera regresión cualquier `tar` afectado que vuelva y exige la versión corregida de `ws` (8.23.0) |
| Comportamiento | sin cambios intencionales: ningún componente pasa a `OnPush` y no hay funciones ni pantallas nuevas |

| Verificación | Resultado |
| --- | --- |
| Instalación congelada | PASS; dos dependencias opcionales `@emnapi/*` sin satisfacer, sin efecto en la compilación |
| Compilaciones de producción y desarrollo | PASS; la de producción es reproducible (13 archivos idénticos en dos pasadas) |
| Vitest | 68 archivos, 1406/1406; mismas identidades y resultados que con Angular 21 |
| `qa:selftest` | Linux 314/314; Windows 240 en verde y 66 omitidas (exigen Linux); las 312 anteriores se conservan y se añaden 2 |
| Foco crítico y foco completo (Playwright, imagen Linux de QA) | 52/52 y 264/264 |
| E2E de comprobantes y nota interna | 6/6 y 6/6 |
| Nginx: cabeceras y configuración productiva (CSP, TLS, sin root) | 38/38 y 46/46 |
| Gates Auth y Commercial | 5/36/19 y 12/12, con limpieza |
| Imagen productiva | se construye, `USER 101:101`; 0 HIGH/CRITICAL |
| Escaneo local (Trivy fijado, base del 2026-12-22) | lockfile completo: **21 → 0** HIGH/CRITICAL (todas de `tar`) con la misma base; lockfile de producción 0 → 0. Quedan 5 MEDIUM y 2 LOW, solo en herramientas de desarrollo |
| Secretos en los archivos modificados | 0 |

**Límites:** resultados locales, no CI. El navegador automatizado no sustituye la validación en las cajas, impresoras y lectores reales (P5). A-14 no cambia de estado: los hallazgos restantes son de la imagen PostgreSQL.

**CI oficial de B6b (`698f3c59`, 2026-12-22):** `ci` (run 51119075095) y Qodana (run 51119075183) en verde: backend 1419, Vitest 68 archivos y 1406 pruebas, foco crítico 52, Auth (5/36/19) y Commercial (12/12) sin pérdidas. `security-scan` (run 51119075097): `FAIL_POLICY` con **96 filas bloqueantes (1 CRITICAL, 95 HIGH)**: PostgreSQL 75, lockfile completo 21, resto 0. Las 8 filas añadidas están en la imagen PostgreSQL y coinciden por totales con los dos avisos previstos en §5.18; la CI solo publica agregados.

**Rollback:** revertir el commit de B6c y reinstalar con el lockfile congelado; no hay estado, datos ni migraciones implicados.

### 5.20 pgBackRest 2.60.2 (2026-12-22, local)

Ensayado sobre `f9c2184d` antes de publicar, primero en un laboratorio sin red y después con el compose productivo, con secretos y datos sintéticos y un repositorio local cifrado. Sustituye a 2.60.1; las menciones a 2.60.1 en secciones anteriores son históricas.

| Verificación | Resultado |
| --- | --- |
| Procedencia | paquete `2.60.2-1.pgdg13+1` del repositorio oficial de PostgreSQL para Debian 13, con índice firmado y SHA-256 coincidente |
| Diferencia entre imágenes | solo el paquete `pgbackrest`; PostgreSQL 16.16 y los otros 132 paquetes, iguales |
| Copias | `stanza-create`, `check`, completa, diferencial, incremental y `verify`; cifrado AES-256 y compresión zstd |
| Restauración | al final, por etiqueta y a un instante (PITR); `amcheck` sin errores |
| Líneas de tiempo | restauración a la 1, la 2, la actual y la última |
| Retención | conserva 3 completas y las diferenciales previstas, el historial de las copias vigentes y los archivos ajenos; la copia más antigua conservada se restaura |
| Interrupción de archivado | la base sigue escribiendo, conserva el WAL pendiente y se pone al día sin huecos |
| Compatibilidad y rollback | un repositorio de 2.60.1 se lee, verifica, restaura y amplía con 2.60.2, y después otra vez con 2.60.1 |
| V1–V34, checksums, roles, privilegios, SCRAM y TLS (compose productivo) | idénticos a los obtenidos con 2.60.1 |
| Sin root, raíz de solo lectura, sin capacidades | igual; el arranque como root falla |
| Escaneo local (misma base) | 75 filas HIGH/CRITICAL antes y después; ninguna con corrección publicada |

**Fallos de la versión anterior:** con nuestra configuración (un repositorio, archivado síncrono) **no se reprodujeron** en 2.60.1. La actualización es preventiva.

**Límites:** repositorio local, no un almacenamiento externo; los tiempos no acreditan el RTO; falta repetirlo en el VPS (R8).

**CI oficial de B6c (`f9c2184d`, 2026-12-22):** `ci` (run 51134027930) y Qodana (run 51134027734) en verde: backend 1419, Vitest 68 archivos y 1406 pruebas, foco crítico 52, comprobantes 6 y nota interna 6, Auth (5/36/19), Commercial (12/12) y autopruebas 306 (305 en verde y 1 omitida, como antes; 2 nuevas). `security-scan` (run 51134028007): **sin resultado**; falló la descarga de Maven al construir la imagen del backend y los pasos de escaneo y evaluación no se ejecutaron. No se relanzó.

**Rollback:** restaurar la versión `2.60.1-1.pgdg13+1` en el Dockerfile y reconstruir; el repositorio de copias no necesita conversión.

### 5.21 B7 (evaluación integral de seguridad) y ensayos locales de P2 (2026-12-22)

**CI oficial de `f201c5ab`:** Qodana (run 51136857066) en verde. `security-scan` (run 51136856934): construcción y escaneo completos; `FAIL_POLICY` con **75 filas**. `ci` (run 51136856989): **en rojo**; `backend` (1419), `e2e-auth` y `e2e-commercial` en verde; en `frontend`, Vitest (68 archivos, 1406) y comprobantes (6) en verde y la nota interna en rojo en su primer caso, por lo que las autopruebas y el foco crítico no se ejecutaron en esa corrida.

**Causa del fallo de `ci`:** la prueba contaba las lecturas de la venta en cuanto cambiaba la URL, antes de que el detalle pidiera la suya (esperaba 2, recibió 3). Con el planificador del navegador retrasado a propósito, el caso original falla 2 de 4 veces con ese mismo resultado y el corregido pasa 4 de 4; sin retraso el total es siempre 3. La corrección añade una espera a que la venta esté en pantalla y no relaja ninguna aserción. En Linux: comprobantes 6/6, nota interna 6/6 y autopruebas 314/314.

**Evolución oficial de las filas bloqueantes** (identidades comparadas en local; coinciden con cada total oficial):

| Commit | Total | PostgreSQL | Lockfile completo | Cambio |
| --- | ---: | ---: | ---: | --- |
| `fdb25001` (B5b-2b) | 90 | 67 | 23 | referencia |
| `d63e077f` (B6a) | 88 | 67 | 21 | 2 retiradas por actualizar dependencias |
| `698f3c59` (B6b) | 96 | 75 | 21 | 8 nuevas por la base de avisos; ninguna por el candidato |
| `f9c2184d` (B6c) | sin resultado | — | — | fallo de descarga del runner |
| `f201c5ab` (final) | **75** | 75 | 0 | 21 retiradas (`tar`) por Angular 22; 0 nuevas; 0 cambios de severidad |

Las 75 filas son 25 CVE distintos (1 CRITICAL y 24 HIGH), todos sin corrección publicada en Debian 13. El escaneo local del mismo commit, con el escáner verificado por firma y bases de menos de 18 h, da el mismo resultado; la imagen ya lleva las últimas revisiones de sus paquetes.

| Entorno | HIGH/CRITICAL | Observación |
| --- | ---: | --- |
| Imágenes de producción | 75 | solo PostgreSQL; backend y frontend 0 |
| Dependencias de desarrollo y construcción (lockfile) | 0 | 21 antes de Angular 22 |
| Etapa local del Dockerfile del frontend (no se despliega ni la cubre la puerta) | 9 y una mala configuración (root) | corrección disponible: la misma actualización de BusyBox que ya usa la etapa de producción; no aplicada |

**Límite conocido:** Trivy no ve la copia de `jackson-core` 2.21.8 incluida en el AWS SDK (R-1, B-28). Las versiones 2.61.4 y 2.61.5 del SDK llevan la misma copia: no hay actualización que proponer.

**Ensayos locales de P2** (compose productivo, datos y secretos sintéticos, repositorio de copias local; no acreditan tiempos ni el VPS):

| Ensayo | Resultado local |
| --- | --- |
| R1, R3 | roles, privilegios, SCRAM y TLS idénticos a la referencia |
| R2 | instalación limpia V1–V34; también V1–V33 y después V34 |
| R4 | las 4 cuentas semilla quedan inactivas (acceso rechazado en las 2 probadas); con una habilitada, el backend no arranca |
| R5 | altas nominales con doble control e inicio de sesión HTTPS; quien aprueba no puede operar; el operador no lee ni escribe usuarios. **Exigió dos permisos que el script oficial no concede (H-29)** |
| R6 | credenciales de los ADMIN perdidas: restablecimiento de emergencia; todos los ADMIN inactivos: se rechaza el restablecimiento y funciona el alta de un sustituto |
| R7 | V34 con una caja abierta: conserva su estado y admite cierre ordinario y W1; restauración de la copia previa y vuelta atrás manual sobre copias |
| R8 | restauración al último WAL con contenido idéntico (50 tablas), índices sin errores, revocación global y operación `PREPARED` identificada |
| R9 (preliminar) | segundo entorno con volumen propio, solo a partir de copias, configuración y secretos: contenido idéntico, sesiones antiguas rechazadas, conciliación y nueva actividad con el origen detenido |

### 5.22 Bloque 3 — cierre correctivo local de P1/P2 (2026-12-22, local)

Pila desechable con el compose productivo, scripts oficiales y datos, secretos y certificados sintéticos. No acredita el VPS, tiempos ni renovaciones reales.

**H-29 (cuentas nominales).** Causa: las bases revocan la conexión a `PUBLIC` y nadie la concedía a los grupos de credenciales; además, `provision-nominal-role.sh` solo sabía crear cuentas con un grupo. Corrección, sin tocar V1–V34:

- `CONNECT` sobre `inktoy` solo para los grupos `approver` y `operator` (en la inicialización y en el endurecimiento, para bases ya creadas). `emergency` no abre la conexión por sí solo. El endurecimiento falla si alguien más puede conectarse o si una cuenta reúne los dos grupos funcionales.
- El script admite `create`, `add-emergency`, `remove-emergency` y `disable`. Nunca modifica una cuenta activa al crear, no admite aprobador y operador en la misma cuenta, y una cuenta solo se activa cuando ya tiene contraseña y su estado final es exactamente el previsto.

| Comprobación | Resultado |
| --- | --- |
| R3 | misma matriz de privilegios que la referencia; `CONNECT` limitado a los roles previstos |
| R5 con scripts oficiales | altas ordinarias con doble control e inicio de sesión HTTPS; sin permisos manuales |
| R6 con scripts oficiales | `ADMIN` sin credencial: restablecimiento con emergencia en ambas partes; todos los `ADMIN` inactivos: restablecimiento rechazado y alta de un sustituto |
| Rechazos | autoaprobación, papeles cruzados, operador ajeno, emergencia en una sola parte, acceso directo a tablas, otra base, sin TLS, contraseña incorrecta, nombres y grupos inválidos |
| Estados parciales | contraseña distinta, cancelación o corte abrupto: nunca queda una cuenta activa y se puede repetir |
| Caducidad | impide entrar desde esa fecha; una sesión abierta continúa hasta `disable`, que la cierra |
| Registros | sin contraseñas ni verificadores SCRAM de las cuentas nominales |

`NominalRoleProvisioningIntegrationTest` ejecuta los tres archivos reales en la CI. Nueve mutaciones: ocho detectadas; la novena quita una comprobación redundante y se detecta al quitar también la verificación del estado final.

**H-30 (hallado al ensayar R5).** El ejecutor de mantenimiento de credenciales no se podía construir desde Spring Boot 4: su script exigía `spring-jcl`, que Spring 7 sustituyó por `commons-logging`. Corregido (una palabra) y protegido por `CredentialMaintenanceBundleTest`. R5 y R6 se repitieron con el ejecutor construido por el procedimiento oficial, en un terminal real.

**Descarga de Maven.** Los dos escaneos oficiales sin resultado fallaron en 0,2 s en la construcción de la imagen: `mvnw` usaba allí un único intento con `wget`, que oculta el código HTTP, mientras los demás trabajos usaban la descarga con reintentos ya acreditada. El Dockerfile usa ahora esa misma descarga, en una capa propia:

| Caso | Resultado |
| --- | --- |
| Caché vacía | descarga, SHA-256 verificado, Maven 3.9.14; JAR idéntico al de referencia (`40ece2fa…`) |
| Con caché | no vuelve a descargar |
| SHA-256 distinto | `mismatch`, la construcción falla |
| Origen caído, sin red o certificado no confiable | fallo explícito con su código |

Límite: los reintentos están acotados a 80 s; un rechazo prolongado del origen seguiría dejando el escaneo sin resultado, de forma visible.

**BusyBox, etapa local del frontend.** Misma actualización que producción: de 9 HIGH a 0 con la misma base de avisos; ninguno nuevo. Rutas, proxy y cabeceras correctos; la etapa productiva es idéntica (1 236 archivos y configuración). **No cambia A-14**: esa etapa no se despliega ni se escanea.

**Prueba fiscal intermitente.** Las series sintéticas se elegían al azar entre 4 096 nombres y podían repetir el de una serie inactiva. Ahora se asigna el primer nombre libre (`SyntheticBillingSeries`, tres clases). La prueba nueva ocupa todos los nombres menos uno: con el generador anterior reproduce el mismo `DuplicateKeyException`. Sin cambios en el código fiscal.

**B-17 (local).** 17 comprobaciones: con la clave renovada sin permisos, Nginx sigue sirviendo el certificado anterior y `validate-config.sh` la rechaza; tras `apply-secret-permissions.sh` y la recarga sirve el nuevo sin reiniciar; con una clave que no corresponde al certificado no arranca y no sirve sin TLS. PostgreSQL se comporta igual y el backend reconecta con `verify-full` contra la CA nueva. Las 8 pruebas del contrato de la clave que exigen root, superadas. `validate-config.sh` **no** detecta un par incoherente (H-31): lo hace `nginx -t`.

**B-18 (local).** En la primera inicialización en frío `migrate.sh` falla (`rc=2`) sin daño: el migrador queda sin acceso. Con el orden documentado termina a la primera. Esperar a PostgreSQL en el propio script (una línea) lo resuelve en ambos casos; probado en una copia, **pendiente de decisión**.

### 5.23 Cierre local previo al VPS: B-18 y H-31 (2026-12-23, local)

Base `2056c297`. Solo cambian dos scripts de operación y se añaden dos archivos de pruebas; imágenes, migraciones, compose y aplicación, intactos. Datos y certificados sintéticos.

**B-18.** La propuesta del Bloque 3 (`up --wait`) **no bastaba**: en la primera inicialización la imagen aplica `initdb/` sobre un servidor temporal que ya responde al *healthcheck* y luego se detiene. Con ese paso alargado 25 s, la propuesta falla. `migrate.sh` espera ahora, con un límite de 180 s, al servidor definitivo (el temporal arranca sin `listen_addresses`). Al reproducirlo apareció otro defecto: tras un fallo se retiraba `LOGIN`, pero el migrador conservaba la membresía del propietario V33 y este el `CREATE` sobre `public`. Ahora se cierra todo, también si falla la propia habilitación, y si no se puede cerrar se dice (`MIGRATE_WINDOW_OPEN`).

| Caso (PostgreSQL real, compose productivo) | Script anterior | Solo `--wait` | Script nuevo |
| --- | --- | --- | --- |
| Volumen vacío | falla (`rc=2`) | — | `MIGRATE_OK` |
| Volumen vacío, `initdb` 25 s más lento | — | falla; ventana a medio cerrar | `MIGRATE_OK` |
| En frío con datos; PostgreSQL ya iniciado | — | — | `MIGRATE_OK` (2 de 2) |
| PostgreSQL no arranca | — | — | `MIGRATE_ERROR`, sin habilitar nada |
| Límite agotado; reintento sin borrar nada | — | — | `MIGRATE_ERROR` a los 16 s (límite de prueba, 15 s); después `MIGRATE_OK` |
| Migración rechazada (*checksum* alterado) | — | — | `MIGRATE_FAILED`, ventana cerrada |
| PostgreSQL muere a media migración | — | — | `MIGRATE_FAILED`, ventana cerrada tras el reinicio; reintento `MIGRATE_OK` |

En todos los casos con éxito: 34 migraciones, 0 fallidas, la misma huella de *checksums* y el migrador sin acceso, membresías, sesiones ni `CREATE`.

**H-31.** `validate-config.sh` compara la clave pública del certificado con la de la clave privada, para Nginx y para PostgreSQL. No imprime material ni pide frases. Rechaza pareja ajena, media renovación, cadena en orden incorrecto, texto, archivo truncado, DER, clave pública o cifrada, y la falta de `openssl`. Las comprobaciones anteriores no cambian. La vigencia no la comprueba este script, sino `monitor.sh` (aviso a 21 días). Ensayo con la pila completa (B-17 repetido): la clave nueva con el certificado viejo se rechaza **antes** de recargar, igual que `nginx -t`; Nginx sigue con el anterior; con la segunda pareja completa se acepta y se sirve el certificado nuevo sin reinicios.

**Pruebas nuevas en la CI:** `migrate-window.test.mjs` (9; el script oficial con un `docker` simulado, incluidos los cortes por señal) y `tls-key-pair.test.mjs` (8; no exigen root). Controles negativos: 15 mutaciones, todas detectadas; una sobrevivió al principio y obligó a endurecer la prueba.

### 5.24 Observabilidad de P6 y ensayo local del bloque 4 (2026-12-24, local)

Base `551c53ef`. Datos, claves y certificados sintéticos; ninguna conexión con AWS ni con el VPS. La aplicación, las migraciones, el compose, las imágenes, los workflows y la política no cambian.

**CI oficial de `551c53ef`:** `ci` (run 51416636900) y Qodana (run 51416637107) en verde. `security-scan` (run 51416636977): escaneo completo, `FAIL_POLICY` con **79 filas** (1 CRITICAL, 78 HIGH; 26 CVE), frente a 75. Las 4 nuevas son un solo aviso publicado después; la imagen PostgreSQL conserva los mismos 133 paquetes. El expediente es privado y no hay excepciones.

**Publicador de métricas** (`publish-metrics.sh`, `inktoy-metrics.service`; diseño en el runbook §6.1):

| Caso | Resultado |
| --- | --- |
| Normal | Una solicitud con las diez métricas; un verificador independiente reproduce la firma, y antes la del ejemplo publicado por AWS |
| AWS responde 503, limita, redirige o acepta y calla | Un intento, motivo en el registro y sin reintentos |
| Red caída, DNS, conexión rechazada, certificado ajeno | `NETWORK` o `TLS`; nada enviado |
| Credencial errónea, desconocida, mal formada o ausente | Motivo sin clave, cuenta ni usuario |
| Métrica ausente, muestra vieja o archivo alterado | Se omite y se dice; una muestra de más de 90 s o con un nombre ajeno no se envía |
| Bajo systemd 255 real | Publica tras una pasada sana y tras un CRIT; con Docker colgado no repite la muestra anterior; con AWS caído el monitor sigue igual; sin configuración no hace nada; no puede leer `/srv/inktoy` ni la credencial original |

**`monitor.sh` corregido (H-33).** Al convertir sus lecturas en alarmas aparecieron tres defectos: (a) con actividad continua el reloj del WAL sin proteger no se reiniciaba nunca y habría dado un CRIT falso a los 4 min; ahora cuenta desde el segmento sin proteger más antiguo; (b) una consulta fallida se leía como `0` u `OK -1`; ahora es CRIT y la métrica se omite; (c) un certificado ausente se ignoraba, y faltar el archivo del latido impedía todo el monitor. **Con PostgreSQL 16.16 y pgBackRest 2.60.2 reales** (compose productivo, repositorio local): sano, actividad continua, repositorio que deja de aceptar, reparación, base detenida y arranque dan lo esperado; `verify` termina en 0. Contra un S3 inalcanzable `pgbackrest info` **termina en 0** y solo lo dice su estado 99: también se detecta. Las consultas que se agotan se cortan a los 20 s.

**H-32, medido con la configuración oficial:** primer cambio forzado de segmento a los 303 s del arranque; los siguientes, a los 361 y 422 s.

**Ensayo del orden de instalación** (Ubuntu 24.04 con systemd, WireGuard, sshd, `iptables` y Docker 29.10.2 reales en contenedores desechables; una máquina hace de servidor y otras tres de caja, administración y exterior). Las órdenes del [bloque 4](../deployment/PREPROD_BLOCK4_EXECUTION.md) se extrajeron del documento y se ejecutaron tal cual:

| Comprobación | Resultado |
| --- | --- |
| Desde fuera, IPv4 e IPv6; también forzando la ruta a la IP privada | Nada responde; un contenedor publicado por error en `0.0.0.0` tampoco |
| Caja / administración por el túnel | HTTPS y 80 / además SSH. PostgreSQL, nunca. Entre dispositivos, sin tráfico |
| Alta y baja de un dispositivo en caliente | Funciona tras corregir H-34; la baja corta el acceso en el acto |
| SSH con una llave sin FIDO2 | Rechazada; solo se ofrece `publickey`. **Una llave FIDO2 real no se probó** |
| Docker al instalarse, al reiniciarlo y en frío | Conserva `DOCKER-USER`; los túneles vuelven en unos 17 s |
| Sin firewall o con la cadena desenganchada | Docker no arranca; SSH sigue disponible |
| Vuelta atrás programada de SSH y del firewall | Se ejecuta sola si no se cancela (el firewall, tras corregir H-36) |
| `verify-exposure.sh --local` y `validate-config.sh` | PASS |

**Pruebas nuevas en la CI:** `metrics-publisher` (11), `monitor-metrics` (11), `cloudwatch-config` (9) y `host-access` (3). Controles negativos: 25 mutaciones, todas detectadas; dos sobrevivieron al principio y obligaron a endurecer las pruebas. `qa:selftest` completo en Linux: 358 pruebas, 357 correctas, 0 fallos y 1 omitida que exige root; como root, 366 de 366.

**No acreditado:** nada de lo que depende de AWS, OVHcloud, una llave FIDO2, un dominio o un dispositivo reales. El ensayo comparte el núcleo de Docker Desktop, no el del VPS.

### 5.25 H-32 corregido y transición a la infraestructura real (2026-12-24, local)

Base `14ed6b0e`. Datos sintéticos; sin conexión con AWS ni con el VPS. La aplicación, V1–V34, las imágenes, los workflows, la política y las excepciones no cambian. **El RPO no está acreditado:** falta restaurar desde S3 (R8).

**Causa.** El *checkpointer* de PostgreSQL nace durante la recuperación. En ese momento ignora `archive_timeout`, duerme `checkpoint_timeout` (300 s) y nada lo despierta al terminar. El código es el mismo en 16.16, en la rama 16 y en la de desarrollo: actualizar no lo evita.

**Corrección.** La comprobación de salud del compose consulta PostgreSQL en lugar de usar `pg_isready` y pide **una** recarga de configuración si la última es anterior al *checkpointer* actual. Usa la misma sesión local que ya abría: ningún rol, permiso, archivo ni proceso nuevo, y las mismas dos líneas de registro por comprobación.

| Alternativa (tiempos reducidos: 5 s y 30 s) | Primer cambio de segmento | Tras una caída interna |
| --- | --- | --- |
| Sin cambios | 30,5 s | — |
| Recarga única después de arrancar | 5,7 s | **31,9 s: el defecto vuelve** |
| `CHECKPOINT` único después de arrancar | 4,9 s | No lo cubre |
| **Recarga desde la comprobación de salud** | 6,0 s | 7,1 s |

También sirve `checkpoint_timeout = 60s`: con tiempos reales, primer cambio a los 60 s y a los 61 s tras una caída, y el mismo WAL que con 300 s a 5 transacciones por segundo (14 MB en 200 s). No se eligió porque cambia un ajuste de rendimiento de forma permanente antes de medir P3; queda como alternativa si un día PostgreSQL se arranca sin esta comprobación.

| Con los tiempos reales (60 s y 300 s), compose productivo y pgBackRest | Espera máxima de una escritura hasta archivarse |
| --- | --- |
| Antes: arranque en frío, con actividad | **294 s**; los siguientes segmentos, 61 s |
| Antes, con una recarga manual y caída interna | **300 s** |
| Primera inicialización | 61 s |
| Reinicio del contenedor | 60 s |
| Arranque en frío con dos escrituras aisladas | 59 s y 23 s |
| Caída interna (proceso servidor con SIGKILL) | 60 s |
| Contenedor terminado con SIGKILL | 61 s |
| Repositorio inaccesible desde antes de arrancar, reparado a los 100 s | 120 s; `verify` en 0 |

**Ensayo de pérdida:** reinicio, una marca por segundo, pérdida del servidor a los 200 s y restauración solo desde el repositorio local. Antes: 196 marcas escritas, **0 recuperadas, 201 s perdidos**. Ahora: **22 s**. En un servidor restaurado, la recarga espera a la promoción y el primer cambio llega 3 s después (con `archive_timeout` de 5 s).

**Límites.** Con el repositorio caído, la espera crece lo que dure el corte. La recarga depende de que Docker ejecute la comprobación (cada 10 s). Los tiempos son de un equipo de escritorio.

**H-38, hallado al medir.** `up --wait` daba por sano el servidor **temporal** de la primera inicialización. Reproducido con un `initdb/` lento: sano a los 7 s y `pgbackrest check` con código 87; en otra ejecución falló `stanza-create`. Es el orden de la fase 10. Ahora la comprobación exige el servidor definitivo: sano a los 31 s y todo a la primera. `migrate.sh` conserva su propia espera (B-18): 34 migraciones y `MIGRATE_OK` a la primera, y una segunda ejecución sin cambios.

**Prueba permanente:** `ArchiveTimeoutRearmIntegrationTest` lee la orden del compose y la ejecuta sobre PostgreSQL 16.16: defecto presente sin ella, rearme tras arrancar y tras una caída interna, una sola recarga por arranque y rechazo del servidor temporal. Cuatro mutaciones (volver a `pg_isready`, sin recarga, recarga en cada comprobación, sin exigir el servidor definitivo), todas detectadas.

**AWS.** `verify-permissions.sh` comprueba con solicitudes reales lo que cada identidad puede y no puede; un rechazo solo cuenta con `403 AccessDenied`. Contra un S3 falso con TLS y firma reales: 4 pruebas y 11 mutaciones detectadas; una sobrevivió al principio y obligó a añadir un caso. Procedimiento: [PREPROD_AWS_PROCEDURE](../deployment/PREPROD_AWS_PROCEDURE.md).

**A-14.** Los 26 CVE abiertos de PostgreSQL siguen sin corrección en Debian 13 y no hay paquetes actualizables (0 de 133). La imagen base tiene un digest nuevo que no retira ninguna fila: no se reconstruye. **R-1 y B-28:** AWS SDK 2.61.6 incorpora por primera vez la copia corregida de Jackson (2.21.10); no se aplica sin autorización.

### 5.26 AWS SDK 2.61.7, R-1 y B-28, y orden definitivo del bloque 4 (2026-12-25, local)

Base `1b4eaf42`. Datos y credenciales sintéticos; ninguna conexión con AWS ni con el VPS. Cambian `backend/pom.xml`, una prueba y la documentación. V1–V34, imágenes, compose, workflows, política y excepciones no cambian.

**Qué trae 2.61.7.** Es la última versión publicada. La copia interna de Jackson pasa de 2.21.8 a 2.21.10, la primera corregida de su línea para CVE-2026-142547. Cambian de versión los 30 módulos del SDK y ninguna otra dependencia; el JAR sigue en 123 bibliotecas. Sin exclusiones ni *overrides* nuevos.

| Comprobación | 2.61.3 | 2.61.7 |
| --- | --- | --- |
| Procedencia de los artefactos | — | SHA-1 de Maven Central y firma PGP válidos |
| Copia de Jackson frente a la 2.21.10 oficial | Otra versión (2.21.8) | 213 de 213 clases con el mismo código |
| 2000 nombres JSON preparados para colisionar | **1 solo valor de hash**; 46 veces más lento que el control | 2000 valores distintos; igual que el control |
| Peticiones que el cliente S3 envía | — | Idénticas |
| Errores | — | 500: 3 intentos; 403 y 404: 1; servidor mudo: corta en el límite, 3 intentos y error |

- **Escribir, leer y borrar** contra un servidor S3 local que recalcula la firma por su cuenta (cabecera, trozos, cierre y CRC32): contenido idéntico, y rechazo de una clave incorrecta. No es Amazon S3: eso se prueba en la fase 10, y con pgBackRest, no con este SDK. El almacenamiento de imágenes en S3 sigue apagado.
- **Pruebas:** 1428, 0 fallos (678 unitarias y 750 de integración con PostgreSQL). Ninguna identidad perdida. Las focales de S3 pasan también con una trampa que habría registrado cualquier salida de red: 0 conexiones.
- **Guarda de versiones.** La comprobación de la copia de Jackson no servía: `Version.compareTo` ordena antes por grupo y artefacto y siempre daba «mayor». Lo descubrió una mutación que sobrevivió. Corregida; las tres mutaciones (SDK anterior, solo Jackson anterior, sin exclusiones) se detectan.

**Escaneo local del release limpio `cc6fcf71`** (bases del mismo día): **79 filas bloqueantes (1 CRITICAL, 78 HIGH), 26 CVE, todas en PostgreSQL**, las mismas por componente y CVE que en `551c53ef`. Backend y frontend: 0. Hay avisos nuevos que no bloquean: 3 CVE MEDIUM en paquetes de Ubuntu de la imagen backend y 3 de SQLite sin severidad en la de PostgreSQL; si reciben HIGH, subirán las filas.

**El veredicto es «evaluación incompleta», no «política».** Trivy reconoce esa biblioteca por su SHA-1, y su índice Java solo llega al SDK 2.61.5: analiza 122 de 123. La que falta es justo `third-party-jackson-core-2.61.7.jar`, comprobada aparte en la tabla. No se toca el evaluador ni se crea una excepción. Con 2.61.3 el índice tardó unos días en ponerse al día.

| Estado | R-1 (copia de Jackson en el SDK) | B-28 (CVE-2026-142547) |
| --- | --- | --- |
| Vulnerabilidad | Corregida | Corregida en las tres copias: 3.1.10, 2.21.10 del BOM y 2.21.10 del SDK |
| Para cerrarla | CI oficial en verde y escaneo oficial con 123 de 123 | Lo mismo |

**Bloque 4.** Las fases 12 y 13 estaban al revés: las alarmas tienen que existir antes de medir el RPO. Ahora 12 = CloudWatch y SNS, 13 = RPO, RTO, B-20 y P3. Los grupos A a H se autorizan por separado.

**Arranque sin S3 (grupo E), ensayado con las imágenes del release:** con un repositorio inalcanzable y claves de ejemplo, `migrate.sh` termina en 55 s (34 migraciones, `HARDEN_OK`, 0 de 4 semillas activas), los tres servicios quedan sanos, la página responde 200 y la API 401. PostgreSQL no archiva y conserva el WAL. Después se borran los datos, se pone el repositorio válido y la instalación definitiva sale a la primera, con WAL archivado y 0 fallos.

### 5.27 Prueba de cajas dependiente del orden y ensayo del acceso con las llaves retrasadas (2026-12-25, local)

Base `cb9f0a8d`. Cambian una prueba del backend y la documentación. La aplicación, las migraciones, las dependencias, las imágenes, el compose, los workflows, la política y las excepciones no cambian. Ninguna conexión con el VPS ni con AWS.

**`ci` en rojo en `cb9f0a8d` (run 51730798947, 1427 de 1428).** `CashRegisterSupervisionIntegrationTest.historicalClosedCash…` crea una caja de hace dos días y la buscaba en la primera página de un listado que empieza por la más reciente. La base se comparte entre clases: con más de 100 cajas cerradas antes, no la encuentra. Ahora recorre todas las páginas del mismo filtro. Ninguna aserción se quita ni se relaja, y el listado del producto no cambia.

| Comprobación | Prueba anterior | Prueba corregida |
| --- | --- | --- |
| La clase, con 250 cajas cerradas más recientes | Falla en la misma aserción | 12 de 12 |
| Las 34 clases que comparten la base, en orden inverso | Falla (312 de 313) | 313 de 313 |
| Las mismas, en dos órdenes aleatorios (semillas 20261225 y 7) | — | 313 de 313 en las dos |
| `clean verify` completo en orden inverso | — | 1428 de 1428, con las mismas identidades |

**Fases 5 y 4 invertidas.** Es el orden que permite avanzar si las llaves FIDO2 tardan. Ubuntu 24.04 desechable con systemd, WireGuard, sshd, `iptables` y Docker reales, con las órdenes extraídas del [bloque 4](../deployment/PREPROD_BLOCK4_EXECUTION.md):

| Paso | Resultado |
| --- | --- |
| Antes de la fase 5 | SSH con contraseña abierto desde fuera, en IPv4 y en IPv6 |
| Fase 5 | Cerrado desde fuera en las dos; por el túnel se entra con contraseña. La vuelta atrás programada lo reabre si no se cancela |
| Reinicio | Firewall y túnel vuelven solos; sin unidades fallidas; desde fuera, PASS |
| Fase 4 después | Entran las dos llaves (uso y reserva). Se rechazan una llave FIDO2 sin PIN, una clave normal, la contraseña y la IP pública. Si vence la vuelta atrás de SSH, sigue cerrado desde fuera |
| Fase 6 | Docker conserva el firewall; desde fuera, PASS. `verify-exposure.sh --local` solo señala el DNS interno del contenedor de ensayo |
| Fase 6 con la 4 pendiente | `--local` da FAIL por sshd, como debe: la fase 4 no se puede dar por hecha |

**Las llaves son simuladas:** el proveedor de pruebas de OpenSSH, que firma como una llave FIDO2, con y sin PIN. Acredita que `10-inktoy.conf` admite lo que debe y rechaza lo demás; **no** acredita una llave física, su PIN ni el toque.

**Documentación corregida.** (a) El bloque 4 pedía escribir la contraseña en un campo visible para comprobar el teclado de la consola: ahora se usan caracteres que no forman parte de ella. (b) La guía aceptaba la huella y escribía la contraseña antes de comprobarla: ahora la huella se obtiene primero por la consola. (c) El inventario no miraba *swap*, cuentas, `nft`, netplan ni paquetes ya instalados. (d) La IPv6 se configura después del firewall, con vuelta atrás automática. (e) Las llaves deben admitir Ed25519 y se usan desde Windows: WSL no ve el USB.

**Seguridad.** El índice Java de Trivy es el mismo del escaneo anterior (generado el 2026-12-25 a la 01:00 UTC): repetirlo daría otra vez 122 de 123, así que no se repite en local. R-1 y B-28 siguen corregidos y sin cerrar. Los 26 CVE de PostgreSQL siguen sin corrección en Debian 13: **A-14 FAIL**.

### 5.28 Cierre del grupo A y orden nuevo de la fase 2 (2026-12-25)

Base `d87b6c33`. Solo documentación: la aplicación, las pruebas, las dependencias, las imágenes, el compose, los workflows, la política y las excepciones no cambian. Nada modificado en el VPS ni creado en AWS. Los datos del servidor quedan en el informe privado.

**Grupo A: PASS.** El propietario ejecutó el inventario y su ampliación, ambos de solo lectura y sin fallos, y comparó la huella ED25519 completa con la que muestra la consola KVM. Las entradas aceptadas que constan en los registros son suyas. **Límites:** los registros no prueban que el servidor esté limpio, y SSH acepta contraseñas desde internet hasta la fase 5; por eso la fase 2 empieza con otra comprobación antes de cambiar nada.

**Fase 2 reordenada.** El modo de rescate y el menú de arranque se prueban antes de actualizar. Sin menú visible, la consola no permite elegir el núcleo anterior, que era la vuelta atrás prevista.

| Ensayo en Ubuntu 24.04 desechable (no acredita ninguna fase) | Resultado |
| --- | --- |
| Menú de arranque visible | Se aplica sobre ext4; si falla, se deshace |
| Comprobación previa con anomalías plantadas (binario alterado, clave SSH, sudoers, cron, unidad, setuid, proceso y ejecutables) | Las detecta todas |
| Regla temporal de SSH en el servidor | Corta a otra máquina, conserva la propia y caduca sola si no se confirma |
| WireGuard y firewall con la regla temporal puesta | Túnel y fase 5 correctos; la temporal se retira |

El arranque real, la consola y el rescate solo se pueden probar en el VPS.

**Catálogo.** Dos archivos sintéticos pasados por la validación real del ERP, sin base de datos: 60 de 60 filas válidas en uno y los 11 rechazos esperados en el otro. Aparece **H-42**.

**Seguridad.** Los 26 CVE de PostgreSQL siguen igual en el rastreador de Debian: **A-14 FAIL**. La imagen base `16-trixie` tiene una publicación más nueva con el mismo PostgreSQL 16.16; no corrige ninguno, así que no se cambia. El índice Java de Trivy se reconstruye a diario. R-1 y B-28 siguen sin cerrar hasta que un escaneo oficial identifique los 123 JAR.

## Hallazgos de la QA

| ID | Hallazgo | Severidad | Tratamiento |
| --- | --- | --- | --- |
| H-1 | `configtree` exige nombrar los archivos como la propiedad de Spring; el YAML conserva `erp_user`/`erp_password` por defecto | Media | Corregido en el compose; el YAML **no** se tocó (fuera de alcance): sugerido *fail-fast* en perfiles productivos |
| H-2 | V33 necesita roles de grupo pre-creados y una ventana de migración | Alta (bloqueaba la instalación) | Resuelto sin tocar V33; el migrador no tiene CREATEROLE |
| H-3 | El entrypoint de PostgreSQL usa `psql --no-password`; con `scram` local el *init* queda a medias | Media | `peer map=bootstrap` solo por socket |
| H-4 | Los `GRANT` sobre funciones de `pg_catalog` son por base de datos | Media | Concedidos conectado a `inktoy` |
| H-5 | El *healthcheck* con `-U inktoy_web` generaba un FATAL cada 10 s | Baja | `-d postgres -U inktoy_bootstrap` |
| H-6 | `openssl` de Windows emite CRLF: secretos con `\r` | Media | Generador corregido y `SECRET_HAS_CR_OR_WHITESPACE` en el validador |
| H-7 | Los propietarios y modos de los secretos deben ser distintos por servicio | Alta | `apply-secret-permissions.sh` con matriz (backend 10001, PostgreSQL 999, root para TLS público) |
| H-8 | El monitor comparaba un texto `true/false` con `t`: `pg_archiver_failing` **nunca** alertaba | Alta (alarma muerta) | Corregido (`::int`) y reprobado con un fallo provocado |
| H-9 | `inktoy-firewall.sh print` terminaba con código 1 por un `[ ] &&` final | Baja | `exit 0` explícito |
| H-10 | El `pnpm` instalado (9.15.9) no lee el lockfile de pnpm 12 | Baja | Se usó el pnpm 12.19.0 ya extraído; nada instalado |
| H-11 | Dependabot alerts deshabilitado en el repositorio | Media | Informado; no se modificó la configuración |
| H-12 | **Fuera de alcance:** un PostgreSQL de la PC del propietario escucha en `0.0.0.0:5432` y `:::5432` | Media (red local) | No se tocó. Recomendado acotarlo a `127.0.0.1` o cerrarlo |
| H-13 | Sin `statement_timeout` ni `idle_in_transaction_session_timeout` | Media | Documentado en R-3 para decidir en P3 |
| H-14 | El candidato tenía 222 hallazgos HIGH/CRITICAL bloqueantes (11 CRITICAL en Tomcat/Spring/Netty del backend); tras la remediación quedan **116** (5 CRITICAL, 111 HIGH) | **Alta** (bloquea A-14) | Parcialmente corregido (107). Los restantes dependen de una migración mayor, de parches de Debian que no existen o de excepciones individuales que decide el propietario (§5.7); ninguna excepción incorporada |
| H-15 | El id del manifiesto depende del almacén de imágenes de Docker (índice OCI con *containerd*, configuración con el clásico); `INKTOY_*_IMAGE=sha256:<id>` no resolvería en un almacén distinto | Media | El evaluador acepta ambos; comprobar `docker image inspect` tras `docker load` en el VPS (P3). Opcional: registrar también `config_digest` en el manifiesto |
| H-16 | Ventana de arranque: Docker inicia contenedores `unless-stopped` en paralelo a `inktoy-firewall.service`; hasta que `DOCKER-USER` se engancha, 80/443 (ligados a la IP de wg0) son alcanzables por cualquier par de la VPN, sin el filtrado por red de caja/administración | Baja (sin escuchas públicas: sshd y Docker ligados a wg0/127.0.0.1) | **Corregido en el repositorio; exposición efectiva NO acreditada.** La unidad se aplica `Before=docker.service`, ya no depende de Docker (antes `Requires=docker.service` ejecutaba `remove`+`apply` en cada reinicio de Docker) y Docker exige `inktoy-firewall.sh check` antes de arrancar (fail-closed). **Hipótesis sin acreditar:** que Docker conserve una `DOCKER-USER` preexistente (la documentación oficial no lo declara). Aceptación (Operador, VPS en P3): tras arranque en frío y tras `systemctl restart docker`, `check` OK y `verify-exposure.sh --local` PASS |
| H-17 | `monitor.sh` no comprueba que `INKTOY-FORWARD` siga enganchado a `DOCKER-USER`: si la unidad del firewall fallara al arrancar (`Type=oneshot`, sin *fail-closed*) nadie lo notaría | Media | **Corregido en el repositorio.** `monitor.sh` emite `firewall_hooked` (CRIT) con el mismo `check` (INPUT, `DOCKER-USER` e IPv6: primera posición y cierre `DROP`); además Docker no arranca si falla. Probado con `iptables` simulado (11 mutaciones) y ejecutando la línea real del monitor. Pendiente: alarma real en el VPS (P6) |
| H-21 | `inktoy-firewall.sh apply` reconstruye cada cadena propia con `-F` y reglas una a una: con el firewall ya enganchado (reaplicación o `systemctl restart inktoy-firewall`) hay una ventana de milisegundos con la cadena vacía y el padre cae a su política ACCEPT | Baja | No corregido: exigiría una carga atómica (`iptables-restore --noflush`), un cambio de mecanismo fuera de la corrección mínima. Reaplicar solo en mantenimiento. Responsable: Ejecutor (P3/P6) |
| H-22 | Con la puerta fail-closed, un VPS cuyo firewall no pueda aplicarse (`iptables` *legacy*, entorno sin `INKTOY_EXT_IF`) queda sin Docker y por tanto sin ERP | Informativa | Decisión conservadora deliberada, documentada en el runbook §4; el acceso administrativo no depende de Docker. Ensayar en P3 |
| H-18 | pgBackRest necesita permiso de borrado en su prefijo (retención): un VPS comprometido puede borrar el repositorio; la segunda copia es lógica diaria (RPO de ese escenario ≈ 24 h > 5 min) y la clave `cipher-pass` debe custodiarse **fuera** del VPS | Alta (pendiente B-06) | Sin cuenta ni bucket creados; decidir proveedor con versionado/*object lock* (B2; R2 no ofrece *object lock*) y custodia de la frase |
| H-19 | La imagen frontend no lleva etiquetas OCI de revisión (backend y PostgreSQL sí; PostgreSQL sin `source-tree`) | Baja | Identidad por id del manifiesto; añadir `LABEL`/`ARG VCS_REF` si se desea |
| H-20 | Trivy no cubre el JRE de Temurin (no está en `dpkg`) ni la configuración de compose/Nginx/systemd | Baja | **Control complementario a nivel de versión** (≥ 17.0.21, base igual a la fijada por digest, revisión que caduca a 100 días; hoy 17.0.21.1). No es análisis de CVE y no se declara cobertura completa del JRE; compose/Nginx/systemd los cubren las pruebas propias |
| H-23 | Al probar `check-evidence` contra la evidencia real: (a) `repoState` recortaba el primer carácter de la primera ruta modificada; (b) una evidencia de QA legítima hecha con `--allow-dirty` se acusaba de «manipulada» en lugar de «no desplegable» | Media (herramienta de seguridad) | Corregido: sin `trim()` del estado de Git y reevaluación con la misma opción con la que se generó el resultado (el veredicto de despliegue sigue siendo estricto). 2 pruebas de regresión; 139/139 |
| H-24 | `qa-prepare.sh` cargaba el volumen de QA con el usuario de la imagen; al ser ahora `USER postgres` fallaba con permiso denegado | Baja (solo QA) | `--user root` explícito en el cargador; la imagen productiva no cambia |
| H-25 | **Fuera de alcance (no corregido):** `validate-config.sh` valida los cuatro secretos de contraseña con `SECRET_MODE` (`^[0-7][0-4]0$`, línea 53), más permisivo que la matriz (`0400`/`0440`) y sin comprobar propietario ni grupo, y la clave de PostgreSQL con `PG_KEY_MODE` (`^[46]00$`, línea 69) sin comprobar propietario; el mismo patrón que se corrigió para la clave de Nginx | Baja–Media (los secretos los fija `apply-secret-permissions.sh`; el validador es la segunda barrera) | Propuesto como lote propio: igualdad exacta por archivo, con la matriz de `apply-secret-permissions.sh` y pruebas negativas |
| H-26 | **Fuera de alcance (no corregido):** la imagen frontend hereda de la base `EXPOSE 80` y declara además 8080 y 8443 (metadatos; la publicación real depende del compose, que publica 8080 y 8443) | Baja | Informado; sin efecto en la exposición |
| H-27 | **Fuera de alcance (no corregido):** la línea base del escaneo se documentó con 222 filas HIGH/CRITICAL; los JSON crudos contienen 221 filas (220 claves únicas). La diferencia de 1 no está explicada | Baja | Registrada; no cambia ninguna conclusión; B7 reescaneará |
| H-28 | **Fuera de alcance (no corregido):** el Debian Security Tracker lista CVE-2026-137717 como corregido en sid (1.22.1-2/1.22.3-1) y trixie `deb13u1` como vulnerable, lo que contradice a MIT (corrección en 1.22.4) y a la versión instalada (`deb13u2`) | Baja | Se usó la fuente del fabricante; revisar en B7 |
| H-29 | **Corregido en local (§5.22).** Antes: `provision-nominal-role.sh` crea cuentas nominales que no pueden conectarse a la base (los grupos de credenciales no tienen permiso de conexión) y no admite añadir el grupo de emergencia a una cuenta existente, imprescindible para intervenir cuentas ADMIN | **Alta** (bloquea R5 y R6 en el VPS; falla cerrado, sin exposición) | Con ambos permisos concedidos a mano en la base desechable, el flujo completo funciona. Corrección: conexión concedida solo a los grupos `approver` y `operator`, y emergencia añadida o retirada de forma explícita |
| H-30 | **Corregido en local (§5.22).** El ejecutor de mantenimiento de credenciales no se podía construir desde Spring Boot 4 (lista de bibliotecas desfasada) | **Alta** (impedía las altas y restablecimientos con doble control; falla cerrado) | `CredentialMaintenanceBundleTest` lo protege en la CI |
| H-31 | **Corregido en local (§5.23).** `validate-config.sh` no comprobaba que la clave y el certificado fueran pareja | Baja (Nginx no arranca con un par incoherente y conserva el anterior al recargar) | Comparación de claves públicas, también para PostgreSQL. `nginx -t` se mantiene tras cada renovación (runbook §8) |
| H-32 | **Corregido en local (§5.25).** Tras cada arranque de PostgreSQL, `archive_timeout` no actuaba hasta el primer despertar del *checkpointer*: el primer segmento forzado salía a los 5 min y no a los 60 s | Media (RPO en el límite de 5 min tras un reinicio) | Una recarga por arranque desde la comprobación de salud, con prueba de integración. Falta comprobarlo en R8, desde S3 |
| H-33 | **Corregido en local (§5.24).** `monitor.sh` daba un CRIT falso de WAL con actividad continua, leía como sanas consultas fallidas e ignoraba un certificado ausente | Media (avisos falsos o ausentes) | Corregido y probado también con PostgreSQL y pgBackRest reales |
| H-34 | **Corregido en local (§5.24).** Con `10.77.0.1/24` en `wg0`, un dispositivo dado de alta en caliente no recibía respuesta hasta reiniciar el túnel de todos | Media (falla cerrado) | `/22`, que abarca los dos planos |
| H-35 | **Corregido en local (§5.24).** `50-inktoy.conf` se lee después de `50-cloud-init.conf`, y sshd conserva el primer valor: la contraseña podía quedar permitida | Baja (`AuthenticationMethods publickey` la impide igualmente y `verify-exposure.sh` lo detecta) | Renombrado a `10-inktoy.conf` |
| H-36 | **Corregido en local (§5.24).** `inktoy-firewall.sh remove` exigía `INKTOY_EXT_IF`, que no usa: la vuelta atrás de emergencia fallaba | Media (una vuelta atrás programada habría fallado y podía dejar fuera del servidor durante la instalación) | `remove` ya no la exige; prueba propia |
| H-37 | **Corregido en local (§5.24).** Los scripts que arranca systemd estaban versionados sin permiso de ejecución: las unidades habrían fallado (`203/EXEC`) y Docker no habría arrancado | Media (falla cerrado) | Permiso versionado y prueba que lo exige; se transportan con `git archive` |
| H-38 | **Corregido en local (§5.25).** `up --wait` daba por sano el servidor temporal de la primera inicialización; `stanza-create` o `check` podían fallar justo después | Baja (solo en la instalación; falla de forma visible y sin daño) | La comprobación de salud exige el servidor definitivo |
| H-39 | **Fuera de alcance (no corregido).** Al migrar, el registro de PostgreSQL muestra `too many connections for role "inktoy_migrator"`: su límite es 3 y la aplicación intenta abrir más | Informativa (la migración termina bien) | Al revisar los registros de la fase 11, no confundirlo con un fallo |
| H-40 | **No corregido (mejora posterior).** `validate-config.sh` no mira si `pgbackrest-secrets.conf` conserva los valores de ejemplo | Baja (falla de forma visible: `stanza-create` no puede terminar) | Comprobación manual en la fase 10; `provision-config.sh` tampoco sobrescribe un `pgbackrest.conf` existente, y por eso el arranque de prueba lo borra |
| H-41 | **Corregido (§5.27).** `historicalClosedCash…` buscaba su caja solo en la primera página de un listado compartido entre clases: fallaba según el orden de ejecución (`ci` 51730798947 en rojo) | Baja (solo pruebas) | Recorre todas las páginas del mismo filtro; aserciones sin cambios |
| H-42 | **Fuera de alcance (no corregido).** La importación de productos valida la columna `active`, pero el alta la ignora: `ProductImportApplicationService` no la pasa y `ProductApplicationService.create` guarda siempre `true`. Un producto marcado como inactivo queda a la venta | Media (piloto) | No incluir productos inactivos en el archivo; corregirlo exige autorización propia |
| H-30 | La prueba de la nota interna contaba lecturas antes de que el detalle se cargara (carrera; `ci` 51136856989 en rojo) | Baja (solo pruebas) | Corregido: espera a que la venta esté en pantalla; aserciones sin cambios (§5.21) |
| H-B5a-1 | **Corregida solo la familia «cuerpo de solicitud ilegible» en el cierre de B5b-1 (400 saneado: JSON malformado/truncado, muy anidado, fecha inválida en un miembro, contenido sobrante, cuerpo ausente); el resto sigue fuera de alcance.** Errores de cliente que terminan en **500 genérico** (`Unexpected error`, sin filtrar datos): JSON malformado, `Content-Type` no soportado, id no numérico, fecha inválida, ruta autenticada inexistente, barra final, `Accept` inválido, archivo de importación inválido. Congelados en `HttpJsonContract…` y `MultipartLimitContract…` | Baja–media | Decidir **después** de B5b (B-24) |
| H-B5a-2 | **Resuelto en el cierre de B5b-1 por decisión del propietario:** el contenido sobrante tras el JSON se aceptaba (201); Jackson 3 lo rechaza por defecto y ahora responde **400** «Invalid request body» (no se relajó la configuración) | Baja | Cerrado; `HttpJsonContract…` y `UnreadableRequestBodyContract…` lo fijan |
| H-B5a-3 | **Fuera de alcance (no corregido):** `lombok` está configurado en `backend/pom.xml` y no hay ningún `import lombok` en el código | Baja | Retirar en B5b-2/B5c |
| H-B5a-4 | **Diagnosticado en B5b-0 (no corregido):** `GET /api/v1/pos/products/snapshot` respondió 500 en una sonda de B5a porque omitía el parámetro obligatorio `productIds`; sin `productIds`/`warehouseId` o con un tipo inválido se produce `MissingServletRequestParameterException`/`MethodArgumentTypeMismatchException` → 500 genérico (familia H-B5a-1). Con parámetros válidos, 200 (`CheckoutConfirmationIntegrationTest`) | Baja (como H-B5a-1) | Decidir con B-24 |
| H-B5a-5 | **Corregido en local en B5b-0 (B-23; CI pendiente):** imágenes de prueba con etiqueta móvil (`postgres:latest` en `TestcontainersConfiguration` y `postgres:16-alpine` en 14 clases); en este host `postgres:16-alpine` no existía y se resolvió a `sha256:e7642ac3…` | Media (reproducibilidad) | B-23 |

## Limitaciones del entorno de QA

**Remediación (2026-12-18):** los gates oficiales Auth y Commercial, el `qa:selftest` y los ensayos de PostgreSQL se ejecutaron en Docker Desktop sobre Windows desde una copia aislada de ruta corta del árbol de trabajo (no desde un runner de GitHub); el release remediado se construyó con árbol sucio. No se ejecutó el E2E focal en Linux (no ejercita las dependencias cambiadas más allá de lo cubierto por los gates). La clasificación de aplicabilidad de §5.7 no sustituye la revisión de cada aviso oficial. `shellcheck` no estaba disponible para `actionlint`. La exposición efectiva del firewall y el orden real de arranque siguen sin ejecutarse (VPS, P3).

**Security scan:** ejecutado en Docker Desktop 29.9.2 (almacén *containerd*) sobre Windows, no en un runner de GitHub; el comportamiento en `ubuntu-24.04` (disco, tiempos, versión de Node) es hipótesis hasta la primera corrida. Se compiló con árbol sucio (`--allow-dirty`), por lo que `check-evidence` rechazaría este release a propósito.

Docker Desktop 29.9.2 sobre Windows 11; los *bind mounts* de NTFS no conservan propietarios ni modos, por lo que se usó el volumen con nombre `inktoyqa` (rutas de la VM como origen). `monitor.sh` es un script Linux: en Windows se ejecutó el tramo de métricas WAL/copias extraído tal cual, con *stubs*. `curl` de Windows necesita `--ssl-no-revoke` con una CA privada. No se ejecutó nada en un VPS, ni WireGuard (`wg`), ni `nft`, ni `psql` nativo; el stack de QA se elimina al terminar (`down -v`, volumen y `docker desktop stop`).

## Preparación de P2–P6 (no ejecutados)

P2 (R1–R9), P3 (C3-A, C3-B, ráfaga y sostenida), P4 (fiscal DISABLED, SOL, conciliación), P5 (dispositivos y contingencia) y P6 (observabilidad y suspensión del piloto) están definidas en la [matriz D](../deployment/PREPROD_GATE_1_OBLIGATIONS.md#d-preparación-de-p2p6-no-ejecutados). Los criterios C3-A (p95 ≤ 1,10× baseline, CV < 10 %: no concluyente) y C3-B (p95 ≤ 200 ms, delta ≤ 30 ms: FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION) **no cambian** y VPS-2 no se asume que los supere.
