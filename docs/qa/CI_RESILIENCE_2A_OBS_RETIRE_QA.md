# CI-RESILIENCE-2A-OBS-RETIRE · QA del candidato

Base `016539dee00cdb085b37487599b418d29f4a681b` (`master`), rama local `fix/ci-resilience-2a-obs-retire`. Candidato sin
staging, commit, push ni PR. **No es CLOSED ni READY_FOR_MERGE**: exige las operaciones Git autorizadas, la CI oficial con
los cuatro required checks y la verificación posmerge. Respaldo y manifiesto:
`C:/Users/USUARIO/InkToyBackups/CI-RESILIENCE-2A-OBS-RETIRE-BUILD-016539de`.

## L1 · Bootstrap de Maven (opción A)

`backend/.mvn/wrapper/download-ci.sh` y `backend/mvnw` conservan Wrapper 3.3.4, Maven 3.9.14, los SHA-256 vigentes (ZIP y
TAR.GZ), HTTPS, el origen autorizado, ausencia de redirecciones, rechazo de espejos y credenciales, límite de tamaño y
verificación **antes** de extraer. Cambia solo la política de reintentos:

| Elemento | Valor |
| --- | --- |
| Presupuesto del helper | 80 s (reloj monotónico; incluye transferencias, esperas y procesamiento) |
| Supervisor externo | `timeout -k 2s 85s` (antes 55 s); el paso del CI conserva `timeout-minutes: 2`. Tras terminar el supervisor por fallo, límite o cancelación, el Wrapper envía además KILL al grupo de procesos de `timeout` (`sweep_download`), de modo que no sobreviva ningún descendiente aunque ignore TERM, con GNU o con uutils (véase «Compatibilidad del supervisor `timeout`») |
| Intentos | hasta 6, no garantizados; uno nuevo exige al menos 10 s disponibles |
| `--max-time` | `min(15, tiempo restante)` |
| Espera local | 2/4/8/16/16 s más un jitter entero acotado `[0, base/2]`; sin espera tras el último intento |
| `Retry-After` | segundos o fecha HTTP válida; ausente o pasada: solo espera local; malformado: falla de forma conservadora (`retry_after_invalid`); válido pero fuera de presupuesto: falla (`retry_after_budget`), nunca reintenta antes; espera efectiva = máximo entre la local y la del servidor |
| Diagnóstico | contrato `MAVEN_BOOTSTRAP` con solo `delaySeconds` nuevo y los resultados `deadline` y `retry_after_*`; no imprime cabeceras, URL sensibles, cuerpos ni credenciales |

Las esperas acumuladas de un 429 persistente suman 46–69 s (según el jitter) más las transferencias: es una referencia, no una
garantía exacta; el presupuesto de 80 s es el límite. **Criterio de revisión de la caché verificada (opción C, no incorporada):**
reevaluarla si hay 2 o más agotamientos del bootstrap en las 30 siguientes ejecuciones `full`.

`.github/scripts/maven-bootstrap.test.mjs` (31 pruebas, transportes y archivos sintéticos, sin red ni limitación real):
200, 429 y éxito, 429 persistente (seis intentos, esperas 2/4/8/16/16 s, sin espera tras el último), jitter entero acotado
(incluida la fuente aleatoria real), `Retry-After` en segundos y fecha (futura, pasada, fuera de presupuesto, el mayor valor
aceptado, malformado), errores transitorios y permanentes, descarga parcial descartada, timeouts que se detienen por presupuesto,
ningún intento sin 10 s restantes, reloj monotónico (y respaldo si falta `/proc/uptime`), contrato de eventos sin URL, cabeceras ni
cuerpos, vocabulario cerrado de resultados, curl solo HTTPS sin redirecciones y con tamaño acotado, nombre de archivo inválido,
ZIP, TAR.GZ, SHA-256 incorrecto sin extracción, descarga truncada o limitada, rechazo de espejos y credenciales en modo CI,
cancelación del Wrapper (con una transferencia que responde a TERM y con otra que lo ignora) y supervisor **reales** (el `mvnw`, el
helper y el `timeout` del sistema, sin procesos remanentes; solo el literal de 85 s se acorta a 3 s en la prueba de expiración), más
el contrato estático (85 s, 2 s de gracia, paso de 2 minutos).

- Linux (imagen QA, Ubuntu 24.04, `timeout` GNU 9.4): 31/31, 0 omitidas; ZIP con un sustituto de `unzip` en Node (integridad,
  SHA-256, presupuesto y cancelación se ejercitan de verdad). Tres mutantes del helper detectados (helper anterior: 11 fallos; sin
  mínimo `Retry-After`: 4; sin guarda de presupuesto: 2).
- ZIP con `unzip` real (imagen local existente `inktoy-e2e-auth-diagnostic:d17aee3`, Ubuntu 26.04.1, Info-ZIP UnZip 6.00, sin red,
  sin descargas ni instalaciones): «ZIP is downloaded, verified before extraction…» y «an incorrect SHA-256 stops before
  extraction…» pasan con `unzip: real`; TAR.GZ y las 31 pruebas pasan (véase abajo).

### Compatibilidad del supervisor `timeout` (Ubuntu 26.04)

**Hallazgo.** Con el `timeout` de uutils 0.10.0 la prueba «a helper whose transfer ignores TERM is killed after the 2 s grace…»
tardaba 30,1 s (límite esperado: 12 s) y dejaba un proceso. Causa confirmada con un muestreo de la tabla de procesos durante la
prueba: `timeout` envía TERM a todo el grupo (un descendiente que responde a TERM muere), pero su **KILL final solo alcanza al hijo
directo**, no al grupo; GNU coreutils 9.4 y 9.7 envían el KILL final al grupo (y `timeout` termina con estado 137). Con uutils el
supervisor y el helper desaparecen a los ≈5,4 s (como se diseñó), pero un descendiente que ignora TERM (`sleep 31415`) queda
huérfano en el grupo y mantiene abiertas las tuberías de captura: los 30 s eran el límite `spawnSync` del harness, no el tiempo del
supervisor. No fue solo del harness: sin la corrección, el `mvnw` real incumple, en uutils, la garantía de no dejar procesos ante
cancelación y expiración con un descendiente que ignora TERM (control negativo: las dos pruebas fallan). Con `curl` real el efecto
práctico es menor (`curl` responde a TERM), pero la garantía obligatoria («ausencia de procesos hijos remanentes») no dependía de eso.

| Entorno | `timeout` | Proveedor / ruta |
| --- | --- | --- |
| Imagen QA (Ubuntu 24.04.4) | GNU coreutils 9.4 | `/usr/bin/timeout`, paquete `coreutils 9.4-3ubuntu6.2` |
| Imagen local Ubuntu 26.04.1 | uutils coreutils 0.10.0 | `/usr/bin/timeout` → `/usr/lib/cargo/bin/coreutils/timeout` (`rust-coreutils 0.10.0-1ubuntu2~26.04.1`) |
| Misma imagen | GNU coreutils 9.7 | `/usr/bin/gnutimeout` (`gnu-coreutils 9.7-3ubuntu2.1`, prioridad `required`, dependencia de `coreutils-from-uutils`) |

**Runner.** La última CI de `master` ya se ejecutó en Ubuntu 26.04 (imagen 20261129.15) y el rótulo `ubuntu-latest` migra a 26.04 en
noviembre de 2026. El README de esa imagen lista `coreutils 9.5-1ubuntu2+0.0.0~ubuntu25`, la
misma versión del metapaquete que la imagen local (uutils por defecto), pero no lista `timeout` ni el paquete proveedor y el
repositorio `runner-images` no aporta más pruebas: **qué binario `timeout` usa el runner no está demostrado** y tampoco que
exista `/usr/bin/gnutimeout` allí. Que la CI vigente haya pasado no discrimina, porque `curl` y `sleep` responden a TERM.

**Corrección** (`backend/mvnw`, una función y dos llamadas): función `sweep_download`, que envía KILL al grupo de procesos de `timeout` (su pid es el
identificador del grupo; con GNU y uutils `timeout` lidera su grupo), invocada tras `wait` cuando el estado no es 0 y en la ruta de
cancelación. Se descartó seleccionar `/usr/bin/gnutimeout`: su presencia en el runner no está acreditada y exigirlo rompería la CI
o degradaría a un fallback inseguro; el barrido no depende del proveedor, no usa `PATH` nuevo, no cambia plataforma ni instala nada.
Si el grupo ya está vacío el KILL es inocuo (ESRCH). No cambian el presupuesto de 80 s, el supervisor de 85 s, la gracia de 2 s, el
paso de 2 minutos, los seis intentos, el backoff, el jitter, `Retry-After`, SHA-256, HTTPS, el origen, los límites ni el helper.

Pruebas (contenedores locales existentes, sin red; cada prueba termina sus procesos y el contenedor es desechable):

| Prueba | Entorno | Resultado |
| --- | --- | --- |
| Control negativo: `mvnw` sin `sweep_download` (copia externa; el archivo del candidato no se tocó) | uutils 0.10.0 | 2 de 4 focales fallan: cancelación y expiración con transferencia que ignora TERM (proceso superviviente) |
| Cuatro pruebas focales con la corrección | uutils 0.10.0, GNU 9.7 (`gnutimeout`) | 4/4 y 4/4, 0 supervivientes |
| Las 31 pruebas Maven con la corrección | uutils 0.10.0 con `unzip` real | 31/31, 0 omitidas, 0 supervivientes |
| Las 31 pruebas Maven con la corrección | GNU 9.4 (imagen QA, `unzip` sustituto) | 31/31, 0 omitidas, 0 supervivientes |
| `qa:selftest` sobre el candidato definitivo | imagen QA | 116/116, 7 suites |

La cancelación con una transferencia que ignora TERM es la única identidad nueva (31 en lugar de 30); 116 = 85 preservadas + 31.

**Pendiente de CI oficial (gate premerge):** los 4 required checks en `ubuntu-latest` (Ubuntu 26.04) ejecutan estas 31 pruebas con el
`timeout` y el `unzip` reales del runner; en particular «…ignores TERM is killed after the 2 s grace…» y «cancelling the wrapper …
even when the transfer ignores TERM» acreditan la garantía con el proveedor real del runner, sea uutils o GNU.

## L2 · Retirada del observador APT

Se sustituye la rama instrumentada por la instalación verificada
`run_verified_pnpm exec playwright install --with-deps chromium`; se eliminan `id: chromium_install`, `INKTOY_APT_OBSERVE`, el
paso «Archive APT observation», `.github/scripts/observe-apt.mjs` y `observe-apt.test.mjs` (16 identidades exclusivas del
observador, retiradas justificadamente; la documentación histórica se conserva). Se conservan `run_verified_pnpm`, la
comprobación de Playwright 1.61.1, el código de salida, las acciones fijadas por SHA, los permisos mínimos, la seguridad ante
forks, el clasificador `full`/`docs_only` y los cuatro checks requeridos. La comparación estructural del YAML (baseline contra
candidato) solo difiere en ese paso. El script real del paso, extraído del workflow, se ejercitó con una fixture en la imagen QA
(12/12: 6 casos en candidato y 6 en baseline, a saber pnpm no verificado rechazado, instalación con salida 0, salida 42
propagada, versión de Playwright incompatible, `PNPM_BIN` distinto del verificado y sombra en `node_modules/.bin`) y ambos
scripts emiten las mismas llamadas a pnpm (`exec playwright --version` y `exec playwright install --with-deps chromium`).
No quedan referencias activas (`git grep` fuera de `docs/`); las históricas se conservan.

## L3 · Presupuesto de conexiones PostgreSQL de las suites

`backend/src/test/resources/application.properties` agrega `spring.datasource.hikari.minimum-idle=2` e
`idle-timeout=10000`. **Máximo del pool: 10, sin cambios** (ni producción ni `max_connections`). El valor por defecto
(`minimum-idle` = máximo = 10) hacía que cada contexto Spring en caché retuviera 10 conexiones durante todo el proceso.

Modelo (no es una cota aritmética): `minimum-idle` no limita el total. Capacidad teórica por servidor = contextos vivos × 10;
conexiones en reposo estabilizadas = contextos × 2; HikariCP devuelve el excedente tras 10 s ociosas en su ciclo de
mantenimiento de 30 s (retiro entre 10 y 40 s); suman el observador, Flyway y JDBC directo. Los servidores efímeros tienen
`max_connections=100` y `superuser_reserved_connections=3` (actor `test`, superusuario; el criterio usa el límite
conservador 97).
Configuración efectiva verificada con el registro DEBUG de HikariCP, contexto por contexto: pools ordinarios y las instancias
manuales (3 pools en `AuthSessionTwoInstances`, 5 en `LoginThrottleInstances`) `10 / 2 / 10000`; pools especiales intactos (`AuthSessionPoolExhaustion` 2/2/10000, `FiscalSendTransactionBoundary`
2/0/10000, por la precedencia de `@TestPropertySource`); los pools por código del QA E2E no cambian.

Mediciones por servidor (`pg_stat_activity`, sesiones cliente, muestreo de 250 ms con una conexión observadora incluida; son
**picos observados, no un máximo garantizado**):

| Servidor | Baseline `016539de` | Candidato, orden por defecto | Candidato, orden inverso |
| --- | --- | --- | --- |
| HTTP (45 clases) | 93 (583 muestras sobre 60) | 22 | 23 |
| Sesiones (16 clases) | 73 (206 muestras sobre 60) | 19 | 21 |
| Margen frente a 97 utilizables | 4 / 24 | 75 / 78 | 74 / 76 |
| SQLSTATE 53300 | no observado en local | 0 | 0 |

Objetivo de ingeniería (≤ 60 observadas) cumplido; margen mínimo exigido (20) cumplido con holgura. Los servidores exclusivos
(migraciones y `SalesListV2`) picaron en 1–4 conexiones. Las dos ordenaciones ejecutan las 1235 pruebas con las mismas
identidades, Flyway operativo en cada contexto y la concurrencia original intacta (autorización 6/6, coordinación 11/11,
recuperación 37/37, MONEY-QA-0 12/12). No se subió `max_connections`, no se redujo el máximo del pool ni la concurrencia y no
se agregó `@DirtiesContext`.

Guardias (`HttpSuiteConnectionBudgetIntegrationTest`, `SessionSuiteConnectionBudgetIntegrationTest`, ayudante
`HikariConnectionBudget`; 3 pruebas cada una): configuración efectiva del pool, margen real del servidor con todos los pools
vivos contados y reutilización del contexto de su base (sin anotaciones que creen un contexto exclusivo). Controles negativos
sobre una **copia externa** (`iq/mut-l3l4`; los archivos del candidato no se modificaron; cada control se restauró desde el
candidato y el SHA-256 final coincide con el inicial): quitar `minimum-idle` → falla `theSharedPoolKeepsTheProductiveMaximumAndAReducedIdleBudget`;
quitar `idle-timeout` → falla la misma prueba; añadir `maximum-pool-size=20` → falla la misma prueba; añadir `@TestPropertySource`
al guardia HTTP (contexto exclusivo) → fallan esa prueba y `theGuardReusesTheSharedContextOfItsBase`. Solo se ejecutaron los
dos guardias, con sus servidores PostgreSQL efímeros habituales: no se agotó ningún servidor ni se cambió `max_connections`.

## L4 · Aislamiento permanente de los servicios efímeros

`com.erppos.backend.testcontainers.LoopbackOnlyPortBindings` (SPI de Testcontainers 1.21.4 `CreateContainerCmdModifier`,
descriptor `META-INF/services/…` en recursos de **prueba**) re-liga a `127.0.0.1` todo puerto publicado, antes de iniciar el
contenedor (PostgreSQL, Ryuk y cualquier otro). Conserva puertos internos, puerto dinámico o fijo/rango pedido, varios enlaces,
identidad, etiquetas, red y limpieza; no altera contenedores sin puertos publicados. Falla cerrado (sin DNS ni eco de la
dirección) ante publish-all, red `host` o un enlace explícito no loopback o que no sea un literal IP; `""`, `null`, `0.0.0.0` y
`::` se resuelven a loopback; `127.0.0.x` y `::1` se conservan. Las pruebas con instancias manuales usan
`--server.address=127.0.0.1` y URI `127.0.0.1`.

- Pruebas: `LoopbackOnlyPortBindingsTest` (54, objetos de configuración, sin servicios reales) y
  `LoopbackOnlyContainerBindingIntegrationTest` (1: PostgreSQL desechable + Ryuk + los demás contenedores de la sesión, enlaces
  efectivos en loopback y puerto dinámico, conexión por `127.0.0.1` con identidad sintética, sin respuesta en ninguna otra
  interfaz del anfitrión).
- Controles negativos sobre la copia externa, solo unitarios (nunca un servicio real): constante de enlace `0.0.0.0`, publish-all
  aceptado, no loopback aceptado, descriptor ausente: todos detectados con el fallo esperado.
- Corrida integral en Windows: 11 contenedores propios (10 PostgreSQL + Ryuk), 22/22 enlaces `HostIp 127.0.0.1`; escuchas de
  `com.docker.backend` (11) y `java` (4) solo en `127.0.0.1`; ninguna en `0.0.0.0` ni `::`. El JAR productivo no contiene el SPI
  ni el descriptor (`src/main` intacto).
- Plataformas: Windows local acreditado; Linux por la CI oficial (pendiente). WSL no se configuró (limitación documentada: no se
  habilita de forma persistente); un entorno no compatible falla de forma conservadora.
- Limpieza: tras la terminación normal, Ryuk retira todos los contenedores propios. Terminación abrupta controlada: se lanzó solo
  `LoopbackOnlyContainerBindingIntegrationTest`, se esperó a que existieran el PostgreSQL y Ryuk propios y se terminó únicamente
  el árbol de procesos lanzado por esta sesión (`taskkill /F /T` sobre su PID); Ryuk retiró ambos contenedores en 12 s, sin
  procesos supervivientes del árbol. El único contenedor restante es un PostgreSQL ajeno detenido hace semanas, que no se tocó.

## Resultados de QA consolidada

Candidato congelado y verificado por blobs antes y después (manifiesto en el respaldo).

| Gate | Resultado |
| --- | --- |
| Backend `clean verify`, orden por defecto | 1235/1235, 0 fallos, 0 errores, 0 omitidas, 0 SQLSTATE 53300, 5:41 min |
| Backend, orden inverso (`-Dsurefire.runOrder=reversealphabetical`) | 1235/1235, mismas identidades, 5:42 min |
| Identidades | 1174 históricas preservadas (0 perdidas) + 61 nuevas (3 + 3 guardias, 54 SPI unitarias, 1 integración SPI) |
| `qa:selftest` | 116/116 con el candidato definitivo (101 − 16 del observador + 31 de Maven; 85 preservadas); 115/115 antes de la corrección del supervisor |
| Frontend (imagen QA Linux, Node 22.23.4, pnpm 12.19.0, Playwright 1.61.1) | Vitest 59 archivos / 1310 de 1310; `tsc` app y spec: salida 0; `build`: correcto; `qa:selftest` 115/115 (antes de la corrección del supervisor); focal crítico 44/44; focal completo 251/251; billing-series 6/6; internal-note 6/6; 0 omitidas no autorizadas |
| Runner oficial Auth | setup 1/1, gate 5/5, safety 19/19, hypotheses 18/18; aislamiento y limpieza PASS; sesiones solo en tmpfs privado |
| Runner oficial Commercial | 10/10, un intento por escenario (`attempts: 1`, `retry: 0`), envío fiscal denegado como se esperaba, aislamiento y limpieza PASS |
| Limpieza tras terminación abrupta de la JVM | PASS (Ryuk retiró los contenedores propios en 12 s) |

Procedencia de los runners: se ejecutaron desde una copia de ruta corta byte-idéntica al candidato (4684 archivos; mismo hash de
árbol excluyendo `.git`, `node_modules`, `target`, `dist`, `.angular`, `test-results`, `playwright-report` y `.auth`), con la ruta de Git
apuntando al repositorio. El sello de revisión del runner Commercial es `016539dee00cdb085b37487599b418d29f4a681b` con `dirty: true`:
es la base, no un commit del candidato (no existe commit). Los runners no se modificaron.

Rendimiento: 5:41 y 5:42 locales (Windows, Docker Desktop) no son comparables con los 4:12 de la CI; la referencia de 4:50 no es un
bloqueo. No se repitió Maven para mejorar tiempos ni se redujo cobertura o concurrencia. Comparación pendiente con la CI oficial.

## Riesgos residuales y gates remotos

- CI oficial con los cuatro required checks en `ubuntu-latest` (incluye el `unzip` real y el aislamiento en Linux); verificación posmerge.
- El pico PostgreSQL es una observación muestreada; los guardias exigen el margen real, pero un contexto exclusivo nuevo debe medirse de nuevo.
- Reintentos de bootstrap no garantizan éxito ante un 429 prolongado de Sonatype; la caché (opción C) queda diferida con su criterio de revisión.
- El proveedor de `timeout` del runner Ubuntu 26.04 no está demostrado (uutils o GNU); el barrido del grupo cubre ambos y la CI oficial lo acreditará. La función depende de que `timeout` lidere su propio grupo de procesos, lo que las pruebas verifican.
- WSL sin acreditar; el Wrapper `mvnw.cmd` no se tocó.
