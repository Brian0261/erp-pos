# SEC-HEADERS-1 T4 · Caché verificada de Maven (alternativa B) — QA del candidato

Base `82ca83f1a840cdd04cdb28744f9040fe84cc7e98` (`master`, PR #99 integrado), rama `fix/sec-headers-1-t4-maven-cache`.
**Integrado el 2026-12-14 en el PR #100** (head `c47bdab1d03209d623225a52c8d3ce07d9877d49`, SHA técnico `fef3e7fe8c8f620548298f11583fdc314a5e4a09`); CI posmerge 49380089626 en success: **T4 PASS** y SEC-HEADERS-1 `CLOSED_WITH_ACCEPTED_RESIDUAL`. Las secciones 1 a 13 describen el candidato local previo al commit; los resultados reales de CI están en la sección 14. SEC-SESSION-2 no se inició.
Respaldos: `C:/Users/USUARIO/InkToyBackups/SEC-HEADERS-1-T4-MAVEN-CACHE` (candidato) y `SEC-HEADERS-1-COMPLETE-CLOSEOUT` (cierre).

## 1. Origen y diagnóstico

La CI posmerge del PR #99 (run `49224292027`, SHA `82ca83f`) falló **dos veces, en los intentos 1 y 2 del mismo run**, solo en
`e2e-commercial`, paso `Bootstrap verified Maven`: caché de distribución `miss`, seis respuestas HTTP 429 por intento (24–28 ms
con esperas 2/5/11/20/19 s en el intento 1; 16–28 ms con esperas 2/6/11/23/21 s en el intento 2) y presupuesto de 80 s agotado.
Las pruebas comerciales no se ejecutaron nunca sobre `82ca83f`.

- **Causa inmediata (confirmada):** el bootstrap de `e2e-commercial` recibió 429 en las seis peticiones. **El origen del 429 no
  es determinable** (límite por IP compartida del runner, CDN u origen, ráfaga de terceros: hipótesis sin evidencia).
- **Dos agotamientos en un solo run y un solo SHA**, en dos intentos; no son dos runs independientes. El criterio de
  reevaluación de CI-RESILIENCE-2A-OBS-RETIRE (2 o más agotamientos en las 30 siguientes ejecuciones `full`) se cumple por
  recuento y el usuario autorizó la reevaluación; no se presenta como evidencia estadística independiente.
- **Factores arquitectónicos confirmados:** cada job Maven (`backend`, `e2e-auth`, `e2e-commercial`) usa un `MAVEN_USER_HOME`
  privado creado con `mktemp`, de modo que el primer arranque es siempre `miss` y cada workflow hace tres descargas
  independientes del mismo ZIP; la caché de `setup-java` (`cache: maven`) guarda dependencias, no la distribución del
  Wrapper; el marcador `.inktoy-verified` contiene solo el SHA-256 público fijado en el repositorio, de modo que cachear la
  distribución **extraída** permitiría ejecutar un directorio restaurado sin verificarlo (`valid_install` no recalcula hashes).
- En los cinco runs `ci` limpios anteriores hubo 15 bootstraps con 15 respuestas 200; en los dos intentos del incidente, 12
  respuestas 429 y 2 agotamientos. `backend` llegó primero al bootstrap en 6 de 6 runs (con `e2e-auth` y `e2e-commercial` 11–20 s
  después): inferencia sustentada, no garantía.

## 2. Alternativas

| Opción | Descargas en frío | Con copia válida | Decisión |
| --- | --- | --- | --- |
| A Mantener descargas independientes y reintentos | 3 | 3 | Insuficiente: el incidente ocurrió con ella |
| **B** Caché del ZIP original, verificado por cada consumidor | 1 a 3 | **0** | **Implementada** |
| C Job `prepare` que sube un artefacto | 1 | 1 | Descartada: añade job, reordena `needs` y crea punto único de fallo |
| C+B | 1 | 0 | Descartada por complejidad; solo si B no basta |
| D Maven preinstalado en el runner | n/a | n/a | No garantiza versión ni procedencia fijadas (CI-MAVEN-1 ya la descartó) |
| E Espejo o repositorio de artefactos | n/a | n/a | Raíz de confianza nueva; el Wrapper en CI rechaza `MVNW_REPOURL` y credenciales |
| F Versionar el ZIP en el repositorio | 0 | 0 | ≈9 MB binarios permanentes en la historia; no recomendada |

## 3. Arquitectura implementada

**Workflow (`.github/workflows/ci.yml`, solo `backend`, `e2e-auth` y `e2e-commercial`, solo con `mode == 'full'`).** Cinco pasos
consecutivos por job:

1. `Prepare Maven archive cache`: lee nombre y SHA-256 de `maven-wrapper.properties`, exige `^apache-maven-N(.N)*-bin.zip$` y 64
   hexadecimales en minúscula, y crea `$RUNNER_TEMP/inktoy-maven-archive` con modo 700.
2. `Restore Maven archive from cache` (`actions/cache/restore`, `continue-on-error`, 2 min): clave
   `inktoy-maven-archive-v1-${{ runner.os }}-${{ hashFiles('backend/.mvn/wrapper/maven-wrapper.properties') }}`, **sin
   `restore-keys`**, `path` = el archivo exacto (no el directorio).
3. `Bootstrap verified Maven` (existente, sin cambios en su script ni en `timeout-minutes: 2`): solo recibe como variable del
   paso `INKTOY_MAVEN_ARCHIVE_DIR`; no se exporta a `GITHUB_ENV`, por lo que las invocaciones posteriores de `./mvnw`
   (pruebas, runners) nunca tocan la caché.
4. `Verify Maven archive before caching` (solo si no hubo `cache-hit` exacto; nunca falla el job): comprobación independiente en
   bash de directorio y archivo regulares sin enlaces, **una única entrada** en el directorio, tamaño 1–16 777 216 B y SHA-256 igual
   al fijado; si algo no cuadra emite un `::warning::` y no marca `ready`.
5. `Save verified Maven archive to cache` (`actions/cache/save`, `continue-on-error`, 2 min): solo si `ready == 'true'`; mismo
   `path` y misma clave que el restore. Se guarda **inmediatamente tras un bootstrap verificado**, no al final del job.

Acción oficial `actions/cache` v6.1.0, fijada por SHA completo `55cc8345863c7cc4c66a329aec7e433d2d1c52a9` (etiqueta ligera
`v6.1.0` → commit verificado por GitHub, versión no preliminar, Node 24, existen las subacciones `restore` y `save`). Sin
nuevos jobs, dependencias, permisos, mirrors, servidores ni credenciales; `permissions: contents: read` intacto.

**Wrapper (`backend/mvnw`, solo con `INKTOY_MAVEN_CI=1`; `INKTOY_MAVEN_ARCHIVE_DIR` se ignora fuera de CI).**

- *Directorio:* solo se acepta exactamente `$RUNNER_TEMP/inktoy-maven-archive`, con `RUNNER_TEMP` absoluto y físico, sin enlaces
  simbólicos en la ruta, propiedad del usuario actual y sin escritura de grupo ni de otros; cualquier otra cosa →
  `archive rejected directory` y descarga autorizada.
- *Entrada:* solo el archivo regular, no enlace, con el nombre exacto de la distribución y tamaño 1–16 MiB; se copia a un
  staging privado (con tope `head -c 16 MiB + 1`), se **vuelve a medir la copia** y se calcula el SHA-256 **de la copia**. Si
  coincide con el fijado, se omite la descarga (cero peticiones) y sigue el flujo existente de verificación, extracción en el
  directorio privado del job y comprobaciones de la instalación.
- *Sin copia válida* (ausente, alterada, truncada, tipo inesperado, comprobación fallida): se rechaza **sin extraer ni
  ejecutar** y se usa la descarga autorizada de siempre (presupuestos y reintentos intactos), con verificación del SHA-256
  antes de extraer. Sin distribución válida, el bootstrap falla en cerrado.
- *Tras extraer (solo CI):* se exige que el directorio esperado exista, no sea enlace y tenga un lanzador regular, y que no haya
  ningún otro contenido de primer nivel en el staging.
- *Publicación:* tras una instalación verificada y solo si no se reutilizó, copia con tope a `mktemp` **dentro del mismo
  directorio**, vuelve a medir y verificar el SHA-256 de esa copia y la publica con `mv -T` (renombrado atómico). Un fallo
  emite `store_failed` y **nunca** falla el bootstrap; el temporal se borra también al cancelar (`clean`).
- *Observabilidad:* eventos `MAVEN_BOOTSTRAP` con `phase: "archive"` y resultados `absent`, `reused`, `rejected`, `stored`,
  `store_failed`, más `reason` (`directory`, `entry`, `size`, `copy`, `digest`, `publish`) solo con `rejected` y `store_failed`.
  Vocabulario cerrado: sin rutas, nombres, URL, cabeceras, tokens ni contenido. Se conservan los eventos históricos
  (`cache hit|miss`, `integrity`, `extraction`, `availability`); `cache` = instalación privada del Wrapper, `archive` = ZIP
  restaurado de la caché de GitHub: son hechos distintos y no se confunden.

### Flujo con caché fría y caliente

| Situación | Descargas | Qué ocurre |
| --- | --- | --- |
| Caché de GitHub fría (primer run, nueva clave, 7 días sin uso, PR sin entrada de `master`) | 1 a 3 | Ningún job restaura nada: `archive absent`, descarga y verifica como hoy; publica el ZIP; el primero en guardar fija la entrada y los demás avisan o la encuentran |
| Caché caliente (`cache-hit` exacto) | **0** | `archive reused`, extracción en el directorio privado del job, sin tocar la red |
| Copia corrupta en una entrada exacta | 1 a 3 | `archive rejected`, descarga autorizada; **sin autocuración** de la entrada remota (inmutable) |
| Rerun focal de un job (mismo ref) | 0 si un hermano guardó | Restaura lo que guardaron `backend` o `e2e-auth` |
| `docs_only` | n/a | Ningún paso nuevo se ejecuta |

No se afirma una sola descarga fría: son 1 a 3 mientras no exista entrada; con copia válida, 0.

## 4. Modelo de confianza y garantías criptográficas

**Única autoridad:** el SHA-256 fijado en `backend/.mvn/wrapper/maven-wrapper.properties`, calculado sobre la copia privada y
comparado antes de extraer. **No se confía** en el nombre de la clave, en `cache-hit`, en los metadatos de GitHub, en un
`.inktoy-verified` restaurado, en `mvn --version` ni en ninguna distribución extraída restaurada: la caché solo puede contener
el ZIP original y cualquier otra cosa se ignora (no se usa, no se ejecuta, no se vuelve a publicar). La verificación original
del flujo sigue ocurriendo después, de modo que un ZIP reutilizado se comprueba **dos veces** (sobre la copia privada y en el
punto de verificación existente) y uno descargado se comprueba en ese punto y otra vez sobre la copia que se publica.

## 5. Seguridad de rutas y publicación

Directorio dedicado bajo `RUNNER_TEMP`; permisos restrictivos (700, `-O`, sin escritura de grupo/otros); sin enlaces simbólicos
en la ruta; rutas que escapan (`..`) rechazadas por la igualdad exacta con `$RUNNER_TEMP/inktoy-maven-archive`; archivos no
regulares (enlace, directorio, FIFO) rechazados; nombre exacto; límite de 16 MiB medido en el archivo y de nuevo en la copia
privada; ningún archivo restaurado adicional se ejecuta; publicación por copia temporal en el mismo directorio y renombrado
atómico; el contenido de la caché es **solo** el ZIP original verificado.

## 6. Comportamiento con caché corrupta

Un ZIP corrupto, truncado, de otra distribución o de tamaño inesperado se rechaza sin extraer; si además la descarga falla
(429 persistente simulado) el bootstrap falla en cerrado con cero extracciones y sin modificar ni reemplazar la entrada. Una
entrada remota corrupta **no se autocura** (las entradas de `actions/cache` son inmutables): cada job la rechaza y descarga,
con el mismo riesgo previo al cambio. Recuperación posterior: invalidar la clave (subir `v1` a `v2`, cambio de workflow
autorizado) o eliminar la entrada con una acción autorizada. No se eliminaron cachés remotas ni se cambió `v1`.

## 7. Fallos de restore y save (disponibilidad frente a integridad)

`continue-on-error` y `timeout-minutes: 2` se limitan a las **dos** operaciones opcionales de la caché; un fallo del servicio
de caché solo implica descargar como hoy. El bootstrap, la verificación previa al guardado, `Build and test backend`,
`Ephemeral authenticated no-write gate` y `Complete isolated commercial and UX gate` no toleran fallos (contrato estático que
enumera todos los pasos con `continue-on-error` del workflow: los seis de caché más el `Archive focal evidence` preexistente del
job `frontend`). Una falla de integridad nunca permite ejecución sin verificar.

## 8. Concurrencia y límites reales

- **Local y determinista (verificado):** ocho publicadores simultáneos con `MAVEN_USER_HOME` distintos dejan **un** ZIP válido,
  sin temporales y sin fallos; ocho consumidores simultáneos con copia válida reutilizan todos, con cero peticiones y la entrada
  intacta; la cancelación durante la publicación no deja temporal ni archivo parcial; fallos de renombrado y de copia truncada
  no dejan nada y no fallan el bootstrap; el aislamiento privado por job se conserva.
- **Servicio remoto de GitHub (no verificado, sin ejecuciones remotas autorizadas):** qué ocurre cuando dos jobs reservan la
  misma clave, la visibilidad entre ámbitos de PR y de `master`, la expiración a los 7 días y los warnings del servicio. Lo que
  se sabe por lectura de la v6.1.0: un error de guardado se registra como warning (`saveImpl` captura y no llama a `setFailed`)
  y un error de restauración se registra como fallo del paso, que aquí tolera `continue-on-error`.
- La primera ejecución en `master` tras integrar estará **fría** (lo que guarda un PR queda en `refs/pull/N/merge` y `master`
  no lo ve); si allí volviera el 429, el rerun focal del job fallido sí podría restaurar lo guardado por un hermano.

## 9. Cambios exactos del workflow

Solo inserciones: cuatro pasos nuevos por job (`Prepare`, `Restore`, `Verify`, `Save`) y un `env` en el paso `Bootstrap
verified Maven`; 181 líneas añadidas, 0 eliminadas, en `backend`, `e2e-auth` y `e2e-commercial`. Comparación estructural con
`PyYAML` contra el `ci.yml` del baseline `82ca83f`: 25 comprobaciones, todas correctas (mismas claves de primer nivel, mismos
cinco jobs y orden, `changes` y `frontend` idénticos, cada paso preexistente de los tres jobs idéntico y en orden salvo el `env`
del bootstrap, cuatro pasos nuevos exactos, orden `Prepare → Restore → Bootstrap → Verify → Save` contiguo, todos con
`needs.changes.outputs.mode == 'full'`). Los cuatro required checks (`backend`, `frontend`, `e2e-auth`, `e2e-commercial`) y
`needs: changes` + `if: ${{ !cancelled() }}` se conservan; no hay dependencia nueva entre jobs; el clasificador `changes`
no se tocó.

## 10. QA

**Entornos Linux reales** (herramientas del sistema, transportes sintéticos, sin red ni limitación real): Ubuntu 24.04.4
(GNU coreutils 9.4, `unzip` mediante shim) y Ubuntu 26.04.1 (uutils coreutils 0.10.0 y `unzip` 6.00 real), ambos con `dash` como
`/bin/sh` y Node 22.23.4. No son la imagen `ubuntu-latest` de GitHub: **la QA local no sustituye a la CI oficial**.

**Pruebas previas preservadas.** Las 31 autopruebas del bootstrap se conservan por identidad: el diff del archivo elimina
solo tres líneas históricas de arnés (importaciones de `node:fs`, `-o` además de `--output` en el `curl` simulado y las
herramientas `wc` y `find` en el `PATH` mínimo, sustituidas por versiones ampliadas); las demás líneas y los 29 bloques `test(`
más las iteraciones históricas están **verbatim**.

**Resultado integral (candidato congelado):** 72 pruebas, 72 aprobadas, 0 fallidas, 0 omitidas en cada
entorno (31 históricas + 41 nuevas). La prueba de propietario ajeno (`chown`) se ejecuta como root, como en el contenedor de QA, y
se omite explícitamente cuando el proceso no es root (el runner de CI).

### Controles nuevos

**Positivos:** ZIP válido reutilizado con 0 peticiones aun con 429 persistente; ausencia → descarga → publicación atómica (solo
el ZIP, modo privado) → reutilización por la misma instalación privada (`cache hit`) y por un job nuevo (`archive reused`, 0
peticiones adicionales); cambio legítimo de versión aislado (la entrada previa ni se usa ni se modifica); ocho publicadores y
ocho consumidores concurrentes; comportamiento fuera de CI sin cambios (la variable se ignora, sin eventos, directorio intacto);
CI sin `MAVEN_USER_HOME` sigue fallando; el paso `Prepare` real extraído de `ci.yml` (nombre y digest, CRLF, modo 700, rechazo
de nombres y digests inválidos sin crear directorio); el paso `Verify` real (`ready` solo para
un único archivo regular de tamaño válido con el digest fijado y nunca un fallo del job; diez casos de archivo más directorio
enlazado e inexistente).

**Negativos (cada uno alcanza realmente la condición y comprueba el motivo del rechazo, la ausencia de extracción —`unzip`
espiado— y que el directorio de caché no se altera):** digest distinto; archivo truncado; otra distribución bien formada bajo
el nombre esperado; vacío; 16 MiB + 1; enlace simbólico a un ZIP válido (el destino queda intacto); enlace colgante; directorio
con el nombre; FIFO; ZIP corrupto, sobredimensionado o de otra distribución **con descarga fallida** (falla en cerrado, cero
extracciones, instantánea de la caché idéntica); archivos de otro nombre/versión, temporales `.inktoy-store.*` ajenos,
árbol extraído con lanzador y `.inktoy-verified` falsificados (el centinela nunca se ejecuta y solo se añade el ZIP); marcador
falsificado junto a un ZIP alterado; ZIP descargado con digest incorrecto y bien formado nunca se extrae; diez directorios
inseguros (enlace simbólico, escritura de grupo, escritura de todos, fuera de `RUNNER_TEMP`, componente `..`, `RUNNER_TEMP` ausente,
relativo o enlazado, archivo regular, inexistente) y propietario ajeno; fallo de renombrado y copia truncada (sin parcial ni
temporal, bootstrap exitoso); cancelación durante la publicación (sin temporal, sin parcial, sin procesos vivos); contenido
inesperado de primer nivel y lanzador simbólico tras extraer; diagnósticos sin rutas, URL, nombres ni tokens y con vocabulario
cerrado (`assertSafeDiagnostics` en cada caso).

**Contrato estático del workflow (siete pruebas, cualquier plataforma):** cinco pasos consecutivos solo en `full`, sin jobs ni
dependencias nuevas; acciones fijadas por SHA completo, `path` exacto, una clave, sin `restore-keys`; tolerancia a errores
limitada a restore y save; guardado condicionado a la verificación y verificación sin `cache-hit`; script de bootstrap idéntico
en los tres jobs y variable solo en el paso; permisos sin ampliar; `mvnw` lee `INKTOY_MAVEN_ARCHIVE_DIR` solo bajo CI, con
`archive_max=16777216` y comprobación de propietario. Se conserva el contrato histórico (tres pasos de bootstrap con
`timeout-minutes: 2`).

### QA reutilizada y alcance no repetido

El diff solo toca `backend/mvnw`, `ci.yml`, la autoprueba y documentación: el código productivo (Angular, Spring, PostgreSQL y
Flyway, Auth, CSP/Nginx, PDF, Storefront) es idéntico al de `82ca83f`. Por eso **no** se repiten las suites completas de
backend, Auth, Commercial, Vitest, PDF ni Nginx; se reutiliza la evidencia de las fases cerradas sobre ese mismo SHA sin
atribuirle resultados nuevos. Se reejecutan íntegras las 31 autopruebas históricas del bootstrap (sin modificar) junto con las
nuevas, y se verifican los blobs del candidato antes y después de la validación integral y de las mutaciones (idénticos).
La CI oficial con los cuatro required checks sigue siendo obligatoria antes de integrar.

### Mutaciones

Cada mutante se aplica **exactamente una vez** a una copia del árbol, se ejecutan las autopruebas en Linux (26.04) y solo
cuenta como muerto si la ejecución falla. Resultado sobre el candidato congelado: **54 mutantes, 48
muertos, 6 supervivientes, 0 errores de ejecución.**

| Id | Mutación | Resultado | Pruebas fallidas |
| --- | --- | --- | --- |
| M01 | Confiar en la copia privada sin su SHA-256 (se quita la verificación del reuso) | muerto | 5 de 72 |
| M02 | Eliminar toda verificación SHA-256 (reuso y descarga) | muerto | 7 de 72 |
| M03 | Extraer antes de verificar | muerto | 2 de 72 |
| M04 | Confiar en un `.inktoy-verified` restaurado en lugar del digest | muerto | 1 de 72 |
| M05 | Aceptar un enlace simbólico como archivo cacheado | muerto | 2 de 72 |
| M06 | Aceptar cualquier directorio, no solo `RUNNER_TEMP/inktoy-maven-archive` | muerto | 1 de 72 |
| M07 | Aceptar un `RUNNER_TEMP` alcanzado por enlace simbólico (solo se quita su comprobación física) | **superviviente** | 0 de 72 |
| M08 | Aceptar un directorio con escritura de grupo u otros | muerto | 2 de 72 |
| M09 | Aceptar un directorio de otro propietario | muerto | 2 de 72 |
| M10 | Quitar la prueba explícita `-L` del directorio (queda la igualdad de ruta física) | **superviviente** | 0 de 72 |
| M11 | Quitar la igualdad de ruta física del directorio (queda la prueba `-L`) | **superviviente** | 0 de 72 |
| M12 | Quitar los dos límites de 16 MiB (archivo cacheado y copia privada) | muerto | 3 de 72 |
| M13 | Quitar solo el límite previo a la copia (queda el de la copia privada) | **superviviente** | 0 de 72 |
| M14 | Quitar solo el límite de la copia privada (queda el previo a la copia) | **superviviente** | 0 de 72 |
| M15 | Descargar aunque se reutilizó una copia válida | muerto | 3 de 72 |
| M16 | Reutilizar cualquier archivo regular del directorio en lugar del nombre exacto | muerto | 3 de 72 |
| M17 | Publicar copiando en lugar de renombrar de forma atómica | muerto | 12 de 72 |
| M18 | Publicar sin volver a verificar la copia preparada | muerto | 1 de 72 |
| M19 | Publicar directamente al nombre final (sin archivo de staging) | muerto | 8 de 72 |
| M20 | Publicar un árbol extraído y un marcador junto al ZIP | muerto | 11 de 72 |
| M21 | Tolerar un fallo de la verificación final de integridad | muerto | 2 de 72 |
| M22 | Leer el directorio de caché fuera del modo CI | muerto | 2 de 72 |
| M23 | Sin validación de contenido inesperado tras extraer | muerto | 1 de 72 |
| M24 | Aceptar un lanzador simbólico tras extraer | muerto | 1 de 72 |
| M25 | Un fallo de publicación hace fallar el bootstrap | muerto | 1 de 72 |
| M26 | Dejar el archivo de staging al cancelar | muerto | 1 de 72 |
| M27 | Los diagnósticos incluyen la ruta de la caché | muerto | 30 de 72 |
| M28 | Publicar de nuevo tras una reutilización | muerto | 3 de 72 |
| M29 | Sin aislamiento privado: CI sin `MAVEN_USER_HOME` cae al home compartido | muerto | 1 de 72 |
| M30 | Usar la ruta de la caché in situ en lugar de una copia privada | muerto | 8 de 72 |
| M31 | Aceptar `RUNNER_TEMP` y directorio de caché enlazados (se quitan juntas las dos comprobaciones físicas) | muerto | 1 de 72 |
| M32 | Aceptar un directorio de caché simbólico (se quitan juntas la prueba `-L` y la igualdad física) | **superviviente** | 0 de 72 |
| M33 | Aceptar un directorio de caché simbólico (se quitan juntas la prueba `-L`, la igualdad física y la comprobación de permisos) | muerto | 3 de 72 |
| W01 | El paso de guardado también se ejecuta en `docs_only` | muerto | 2 de 7 |
| W02 | Se añade `restore-keys` | muerto | 1 de 7 |
| W03 | La acción de restore fijada por etiqueta en lugar de SHA | muerto | 1 de 7 |
| W04 | El guardado cachea el directorio completo en lugar del ZIP exacto | muerto | 1 de 7 |
| W05 | Guardado sin la condición de archivo verificado | muerto | 1 de 7 |
| W06 | El paso de bootstrap tolera fallos | muerto | 2 de 7 |
| W07 | La verificación previa al guardado también corre tras un restore exacto | muerto | 1 de 7 |
| W08 | La verificación previa al guardado ignora el límite de 16 MiB | muerto | 1 de 7 |
| W09 | La verificación previa al guardado acepta un enlace simbólico | muerto | 1 de 7 |
| W10 | La verificación previa al guardado acepta archivos adicionales en el directorio | muerto | 1 de 7 |
| W11 | La verificación previa al guardado no compara el digest | muerto | 1 de 7 |
| W12 | La preparación acepta cualquier nombre de archivo | muerto | 1 de 7 |
| W13 | El directorio de caché se crea con escritura de grupo (modo 775) | muerto | 1 de 7 |
| W14 | `e2e-commercial` pasa a depender de `backend` | muerto | 1 de 7 |
| W15 | El workflow obtiene permiso de escritura sobre Actions | muerto | 1 de 7 |
| W16 | Restore y save usan claves distintas | muerto | 1 de 7 |
| W17 | El bootstrap no recibe el directorio de archivos | muerto | 1 de 7 |
| W18 | El restore también se ejecuta en `docs_only` | muerto | 1 de 7 |
| W19 | La verificación previa al guardado tolera fallos | muerto | 2 de 7 |
| W20 | El restore sin límite de tiempo | muerto | 1 de 7 |
| W21 | Un guardado antes de la verificación (pasos permutados) | muerto | 4 de 7 |

### Supervivientes justificados

- **M07** — Aceptar un `RUNNER_TEMP` alcanzado por enlace simbólico (solo se quita su comprobación física). Redundante con la igualdad de ruta física del propio directorio de caché: un `RUNNER_TEMP` enlazado hace que `cd -P` del directorio difiera de la ruta lógica y se rechace igual. Con ambas comprobaciones quitadas, M31 **muere**.
- **M10** — Quitar la prueba explícita `-L` del directorio (queda la igualdad de ruta física). Redundante con la igualdad de ruta física: un directorio de caché que es un enlace simbólico no coincide con su ruta física (y además lo rechaza la comprobación de permisos sobre el propio enlace). Con las tres comprobaciones solapadas quitadas, M33 **muere**.
- **M11** — Quitar la igualdad de ruta física del directorio (queda la prueba `-L`). Redundante con la prueba explícita `-L`: el enlace simbólico del directorio se rechaza igual (y además lo rechaza la comprobación de permisos). Con las tres comprobaciones solapadas quitadas, M33 **muere**.
- **M13** — Quitar solo el límite previo a la copia (queda el de la copia privada). Los dos límites de 16 MiB emiten el mismo evento `rejected size`; el segundo mide la copia privada (autoritativo) y el primero evita copiar un archivo obviamente excesivo. Observablemente equivalentes por separado; con ambos quitados, M12 **muere**. Una carrera entre ambas mediciones no es determinista de probar.
- **M14** — Quitar solo el límite de la copia privada (queda el previo a la copia). Ver M13: el límite previo a la copia produce el mismo resultado observable y `head -c 16 MiB + 1` acota la copia en cualquier caso.
- **M32** — Aceptar un directorio de caché simbólico (se quitan juntas la prueba `-L` y la igualdad física). Un enlace simbólico se rechaza además por la comprobación de permisos: `find -maxdepth 0` examina el propio enlace, que en Linux mide 777. Son tres controles solapados (`-L`, igualdad física, permisos); con los tres quitados, M33 **muere**.

## 11. Compatibilidad, recuperación y reversión

- **Compatibilidad:** `download-ci.sh`, `maven-wrapper.properties` (Maven 3.9.14, Wrapper 3.3.4, mismos SHA-256), `mvnw.cmd`,
  los runners comerciales y de Auth y todo el código productivo no se tocaron; fuera de CI el wrapper se comporta como antes.
- **Invalidación de la clave:** subir `v1` a `v2` (cambio de workflow autorizado) o eliminar la entrada con una acción
  autorizada. Un cambio de versión o de checksum cambia solo la clave, y el nombre y el digest se comprueban además de la clave.
- **Reversión:** revertir el PR; las entradas huérfanas caducan a los 7 días sin uso. No hay migración, configuración ni datos
  que deshacer.

## 12. Rectificaciones documentales

El respaldo `SEC-HEADERS-1-T4-RECOVERY-FAIL-82ca83f` afirmó que el rerun focal `gh run rerun 49224292027 --failed --job
151432910324` había ejecutado de nuevo otros jobs. **Está retirado:** en el intento 2 `changes`, `backend`, `frontend` y
`e2e-auth` figuran con identificadores nuevos pero con el mismo runner y las mismas marcas `started_at`/`completed_at` del intento
1 (06:05–06:10), sus registros solo contienen marcas de ese intervalo y únicamente `e2e-commercial` se ejecutó (13:57:14–13:58:39).
Mecanismo recomendado para reruns focales: `gh run rerun <run> --job <databaseId>` **sin** `--failed`, verificando después
dependientes y marcas de ejecución. También se precisa que el bootstrap de `e2e-commercial` del run premerge tuvo `cache miss` y
HTTP 200 (el único `hit` fue una invocación posterior dentro de `backend`). El respaldo anterior no se modifica; la rectificación
vive en el adendo del respaldo nuevo.

## 13. Riesgos residuales y pendientes remotos

1. Con caché fría la distribución sigue dependiendo de Maven Central (1 a 3 descargas): **la caché no elimina el 429**, reduce
   la exposición y lo evita por completo con copia válida.
2. Una entrada remota corrupta e inmutable no se autocura (ver §6).
3. La extracción del tar de caché la hace la acción oficial; se confía en ella como en `setup-java`. Las cachés no están
   firmadas: por eso el digest del repositorio decide siempre.
4. La primera ejecución de `master` tras integrar es fría; la CI del propio PR también (ámbito de PR). El comportamiento real del
   servicio (reserva de la misma clave por dos jobs, warnings, ámbitos, expiración) solo se acredita con la CI oficial.
5. Un temporal ajeno en el directorio hace que el paso `Verify` no guarde (decisión conservadora: no se publica nada inesperado).
6. La prueba de propietario ajeno solo se ejercita como root (no en el runner de CI).
7. La validación estricta del contenido extraído rechazaría una futura distribución con entradas adicionales de primer nivel:
   falla en cerrado y de forma visible, solo en CI.
8. Un PR desde un fork puede carecer de permiso de escritura de caché: warning y descarga como hoy.

Pendientes tras el candidato (**resueltos el 2026-12-14**, véase la sección 14): publicación, CI oficial con los cuatro checks, revisión, merge autorizado y CI posmerge sobre el SHA nuevo. El run `49224292027` conserva sus dos intentos fallidos. Las obligaciones de PREPROD-GATE-1 (TLS real, HSTS, redirección HTTP→HTTPS, responsabilidad del perímetro, cabeceras reenviadas confiables, ausencia de duplicados, Firefox y Safari, impresoras físicas, humo combinado navegador/Nginx/backend real, C3-A concluyente, regímenes de rollback B y C y separación efectiva de hosts con Storefront) no cambian.

## 14. Resultados de CI oficial (premerge y posmerge, 2026-12-14)

**PR #100**: head `c47bdab1d03209d623225a52c8d3ce07d9877d49`, base `82ca83f`, CI premerge 49378008107 (success, intento 1), Qodana en success, Codex completado sin hallazgos sobre ese SHA (no es una auditoría de seguridad independiente), cero conversaciones, `CLEAN`/`MERGEABLE`, protecciones intactas; squash merge con `--match-head-commit`, SHA técnico `fef3e7fe8c8f620548298f11583fdc314a5e4a09` (árbol idéntico al candidato). **Posmerge**: run 49380089626 (push a `master`, `full`, intento 1) en success. No se usó el rerun focal excepcional.

Gates efectivos (idénticos en la CI del PR #100 y en la posmerge sobre `fef3e7f`): `backend`, `frontend`, `e2e-auth` y `e2e-commercial` en success; paso «Verify security headers on real Nginx» en success; Auth `5 PASS / 0 FAIL / 0 SKIPPED; setup 1 PASS; safety 36 PASS; hypotheses 19 PASS` (H-1 y H-2, con la regresión permanente de H-2 dentro del inventario del gate; el log oficial agrega el total y no la nombra por separado); Commercial `10/10 tests PASS`; limpieza de los entornos aislados PASS en ambos gates. `qa:selftest` (frontend): **263 pruebas, 262 aprobadas, 1 omitida, 0 fallidas** en cada ejecución; la única omisión es el control de propietario ajeno de las autopruebas de Maven, que exige root y fue acreditado localmente (72/72 en Ubuntu 24.04 y 26.04 como root); **no se presenta como ejecutado en CI**.

### Evidencia real de la caché por job

| Ejecución | Job | Restore (servicio de GitHub) | Eventos `archive` | Descargas de la distribución | Guardado |
| --- | --- | --- | --- | --- | --- |
| PR #100 (`refs/pull/100/merge`) | `backend` | `Cache not found` (sin entrada) | `absent` → `stored` | 1 (HTTP 200, intento 1) | `Cache saved` con la clave exacta |
| PR #100 | `e2e-auth` | restaurada con la clave exacta | `reused` | 0 | omitido (`cache-hit` exacto) |
| PR #100 | `e2e-commercial` | restaurada con la clave exacta | `reused` | 0 | omitido (`cache-hit` exacto) |
| Posmerge `master` (`fef3e7f`) | `backend` | `Cache not found` (el ámbito de PR no es visible) | `absent` → `stored` | 1 (HTTP 200, intento 1) | `Cache saved` (`refs/heads/master`) |
| Posmerge `master` | `e2e-auth` | restaurada con la clave exacta | `reused` | 0 | omitido |
| Posmerge `master` | `e2e-commercial` | restaurada con la clave exacta | `reused` | 0 | omitido |

En los seis jobs: `integrity verified`, `extraction complete`, `availability ready`, bootstrap correcto y pruebas posteriores ejecutadas y aprobadas; ningún evento `rejected` ni `store_failed`. El `cache hit` posterior de `backend` en cada ejecución es la **instalación privada del Wrapper** (evento `cache hit`), distinto del `cache-hit` del servicio de GitHub y de la reutilización del ZIP (`archive reused`); aquí se observaron los tres hechos por separado. Existen dos entradas de caché de ≈ 9,3 MB (`refs/heads/master` y `refs/pull/100/merge`) con la misma clave. Reutilización remota efectiva observada en las dos ejecuciones; la caché fría de `master` costó una sola descarga, como se había previsto.

### Lectura y límites

- Se acreditó guardado satisfactorio de una entrada válida **y** reutilización efectiva del ZIP en CI, en el PR y en `master`. La entrada del PR no fue visible desde `master` (ámbitos distintos), como se había previsto; `master` quedó con su propia entrada.
- Las autopruebas de Maven de CI: 71 aprobadas y 1 omitida (propietario ajeno) de las 72; las 72 pasaron como root en Ubuntu 24.04 y 26.04 en local.
- No observado: comportamiento ante una entrada remota corrupta, evicción real, fallo del servicio de caché ni dos guardados simultáneos de la misma clave. Siguen siendo riesgos aceptados y, por tanto, **no** se presentan como validados. La caché fría no elimina el HTTP 429: solo lo evita cuando existe una copia válida.
- Los runs 49158178557, 49191277823 y 49224292027 se conservan como históricamente fallidos.
