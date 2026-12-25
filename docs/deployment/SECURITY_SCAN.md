# Security scan persistente de los artefactos productivos (PREPROD-GATE-1 P1)

Estado (2026-12-25): **el workflow se ejecuta en la rama candidata con resultado `FAIL_POLICY` y todavía no existe en `master`**, por lo que la corrida semanal programada no se activa y no es un check requerido (los requeridos son `backend`, `frontend`, `e2e-auth` y `e2e-commercial`). Última corrida oficial registrada: PR #109, commit `551c53ef`, run 51416636977 (2026-12-23): **79 filas bloqueantes (1 CRITICAL, 78 HIGH; 26 CVE), todas en la imagen PostgreSQL**, sin excepciones y sin relajar la política. Las 4 nuevas proceden de un solo aviso publicado después; la imagen conserva los mismos 133 paquetes (anteriores: `f201c5ab`, run 51136856934, 75; `698f3c59`, run 51119075097, 96; `d63e077f`, run 50975430261, 88; `fdb25001`, run 50956563752, 90). B6c (Angular 22) retiró las 21 filas del lockfile; su propia corrida (`f9c2184d`, run 51134028007) falló al descargar Maven y no llegó a escanear. Los resultados locales no son CI. Límites: el resumen público es agregado (sin identidades) y Trivy no asocia avisos a bibliotecas sombreadas (por eso no avisó de la copia de Jackson del AWS SDK 2.61.3; 2.61.7 la corrige). **Con el SDK 2.61.7 la evaluación da `FAIL_INCOMPLETE` por `COVERAGE_JAVA` hasta que el índice Java de Trivy conozca esa versión:** 122 de 123 bibliotecas; las filas bloqueantes son las mismas 79. Se resuelve repitiendo el escaneo, sin tocar el evaluador. Código: [`.github/workflows/security-scan.yml`](../../.github/workflows/security-scan.yml) y [`deploy/production/security/`](../../deploy/production/security/). Resultados: [QA §5.6–§5.26](../qa/PREPROD_GATE_1_QA.md).

## 1. Qué hace

Sobre el **mismo release que se desplegaría** (`build-release.sh`: tres imágenes `.tar`, `release-manifest.json`, `SHA256SUMS`) escanea con Trivy, sin red y sin enviar nada fuera:

| Artefacto | Qué se analiza | Cobertura que se exige (si falta, falla) |
| --- | --- | --- |
| `backend-image` | Paquetes del SO (Ubuntu 22.04, 143) y **cada JAR anidado de `BOOT-INF/lib`** | Las bibliotecas del JAR extraído de la imagen == las analizadas (conjuntos iguales; 123 en la última corrida oficial); paquetes canario (`libssl3`, `ca-certificates`) |
| `frontend-image` | Alpine/Nginx (SO, 72 paquetes) | Paquete canario `nginx`. **No cubre Angular**: la imagen contiene solo estáticos compilados. Desde B4 la imagen declara `USER 101:101` (Nginx sin root): `--image-config-scanners misconfig` ya no reporta DS-0002 (quedan DS-0013 MEDIUM y DS-0026 LOW, de la base y de la ausencia de `HEALTHCHECK`; no bloquean) |
| `postgres-image` | Debian 13 «Trixie» (133 paquetes, B3), PostgreSQL 16 de PGDG y pgBackRest. `gosu` y GnuPG se retiraron de la imagen (ya no hay binario Go, escalada de root ni `gpg`/`dirmngr`; `apt` verifica con `sqv`) | Canarios `pgbackrest`, `postgresql-16` |
| `frontend-lockfile-prod` / `-all` | `pnpm-lock.yaml` (desde B6c, producción: 35 paquetes / con dependencias de desarrollo: 667) | Todas las entradas del lockfile == las analizadas |
| `dockerfiles` | Misconfiguración de los 3 Dockerfile y de la configuración de cada imagen | Los 3 archivos esperados |
| Todos | Secretos en las capas de las imágenes | — |

Además genera un **SBOM CycloneDX por imagen**, convertido del *mismo* informe que se evalúa (lo escaneado y lo inventariado no pueden divergir). **JRE de Temurin (H-20):** Trivy no lo analiza (no figura en `dpkg`). Se añade un **control complementario a nivel de versión, no de CVE**: la evaluación exige que la versión efectiva del JRE de la imagen (`release` extraído de la imagen, hoy 17.0.21.1) sea ≥ `runtime.jre.minimumVersion` (17.0.21, parche trimestral de Oracle), que la base de ejecución sea la fijada por digest y que la revisión de la política (`reviewedAt`) no supere 100 días; vencido, falla solo. **No equivale a análisis de vulnerabilidades del JRE** y no se declara cobertura completa de él. No cubre: `pom.xml` (sin red no resuelve el árbol: el JAR es la fuente de verdad), compose, Nginx, systemd ni scripts (los cubren las pruebas propias del repositorio) ni código fuente (SAST).

## 2. Política

- **Falla** ante: cualquier vulnerabilidad `CRITICAL`/`HIGH` **con o sin parche** y sin excepción válida; cualquier secreto; cualquier mala configuración `HIGH`/`CRITICAL`; SO fuera de soporte (EOSL); JRE por debajo del mínimo, base de ejecución distinta de la fijada o revisión del control vencida.
- **Falla la evaluación** (`FAIL_INCOMPLETE`, exit 2, y prevalece sobre los hallazgos) ante: paso del escáner con rc ≠ 0 o ausente; informe ausente o ilegible; bases vencidas (vulnerabilidades 72 h, Java 120 h, checks 336 h) o con esquema inesperado; escáner sin verificar con cosign en las últimas 24 h; evidencia de más de 72 h al aprobar el despliegue; cobertura incompleta; identidad que no cuadra; excepciones inválidas; árbol sucio (salvo `--allow-dirty` en QA local).
- Se reportan sin bloquear: `MEDIUM`, `LOW`, `UNKNOWN`.
- **Sin** `--ignore-unfixed`, `.trivyignore`, `continue-on-error` ni umbrales relajados. El escáner nunca decide: corre con `--exit-code 0` y decide `evaluate-scan.mjs` con [`policy.json`](../../deploy/production/security/policy.json). Cambiar la política es una decisión de seguridad que exige revisión.

### Excepciones

[`exceptions.json`](../../deploy/production/security/exceptions.json) está **vacío por política**: ningún hallazgo se ignora sin decisión expresa del propietario. Una excepción exige `id`, `artifact`, `component` (y opcionalmente `version`) **exactos, sin comodines**, `justification` (≥ 30 caracteres), `owner`, `approvedBy`, `approvalRef`, `createdAt` y `expiresAt` (≤ 90 días). Una excepción vencida no suprime y el hallazgo vuelve a bloquear; una inválida falla toda la evaluación. Lo suprimido se conserva en `policy-result.json` (`suppressed`, con responsable y vencimiento) y los totales por severidad no lo ocultan.

## 3. Diseño del workflow

- Disparadores: `pull_request` a `master`, `push` a `master`, `workflow_dispatch` y programado semanal (lunes 05:23 UTC). Sin `pull_request_target`, sin secretos, `GITHUB_TOKEN` en `contents: read`, ningún permiso por job, `persist-credentials: false`, concurrencia (los PR cancelan la corrida anterior) y `timeout-minutes` en cada job.
- **Sin `paths-ignore`**: el job `changes` clasifica con la misma regla que `ci.yml` (solo ediciones de contenido de `README.md` y `docs/*.md`; ante cualquier duda, completo). En cambios solo documentales el job `scan` corre, informa «omitido» y termina en verde: nunca queda un check pendiente si algún día pasa a ser requerido. Una clasificación no válida escanea de todos modos.
- Acciones de terceros, solo dos y por SHA completo (verificado contra el historial upstream, firmado, `node24`, sin avisos): `actions/checkout` v6.1.0 (`d23441a4…`) y `actions/upload-artifact` v7.0.2 (`cf430e03…`). **No** se usan `aquasecurity/trivy-action` ni `setup-trivy`.
- Orden (frontera de red explícita): autoevaluación de la política → verificar el escáner (**red**) → descargar bases públicas (**red**) → construir el release → **escanear sin red** (`--network none`, FS de solo lectura, `--cap-drop ALL`, usuario no root, sin socket de Docker, solo insumos copiados y montados `:ro`) → evaluar → subir **solo el resumen público agregado** (`scan/public/`, 14 días). El workflow **no publica** imágenes, informes de Trivy, SBOM ni logs, y `workflow_dispatch` no tiene entradas: la subida opcional de las imágenes del release se **retiró** (el repositorio es público; ver §7).
- Las entradas del evento llegan a los scripts solo por variables de entorno. Las pruebas estáticas ([`workflow-static.test.mjs`](../../deploy/production/security/workflow-static.test.mjs)) impiden regresar estas propiedades y tienen contraparte negativa. Se ejecutan en cada corrida junto con las pruebas del evaluador.
- No se reutilizan artefactos de `ci.yml`: ese workflow no produce las imágenes de producción y modificarlo no estaba autorizado. Se construye de nuevo (coste en §8).

## 4. Fuentes y decisiones (consultadas el 2026-12-18)

| Fuente | Decisión derivada |
| --- | --- |
| [GHSA-69fq-xp46-6x23 / CVE-2026-33634](https://github.com/aquasecurity/trivy/security/advisories/GHSA-69fq-xp46-6x23) (crítica, CWE-506): binario v0.69.4 y imágenes Docker Hub 0.69.5/0.69.6 maliciosos; 76 de 77 etiquetas de `trivy-action` comprometidas | Trivy v0.77.0 por **digest**, no se usan `trivy-action`/`setup-trivy`, verificación cosign del release en cada corrida; los digest de los indicadores de compromiso del aviso no coinciden con los fijados |
| Avisos de Trivy GHSA-mcj4-mphf-j9ff (corregido en 0.71.1), GHSA-8rc5-4fr6-64pw (0.72.0), GHSA-q3fv-x8vg-qqm4 (0.71.0) | Ninguno afecta a v0.77.0 (verificado en `gh api advisories`) |
| [Secure use reference](https://docs.github.com/en/actions/reference/security/secure-use) de GitHub Actions | Mínimo privilegio, SHA completo, sin `pull_request_target`, entorno intermedio contra inyección, `persist-credentials: false` |
| Documentación de Trivy v0.77 (`docs/getting-started/signature-verification.md`, `docs/guide/advanced/air-gap.md`, `docs/guide/advanced/telemetry*.md`, `docs/guide/configuration/{db,filtering}.md`, `docs/guide/coverage/language/java.md`) | `cosign verify` con identidad exacta; `--offline-scan`, `--skip-*-update`, `--disable-telemetry` y `--skip-version-check` (ambos envían datos si se omiten); la base Java analiza JAR anidados |
| NIST SP 800-218 (SSDF) v1.1 vigente; Rev. 1 (v1.2) es borrador inicial (IPD, 2025-12-17) | Prácticas PO.3, PS.1–PS.3, PW.4, PW.7/PW.8 y RV.1–RV.2 (herramientas fijadas y verificadas, revisión y análisis automatizado, identificación continua de vulnerabilidades). No se cita el borrador como requisito |

Procedencia de lo fijado: Trivy `0.77.0` (release inmutable) `ghcr.io/aquasecurity/trivy@sha256:6c905f47…4a36`, firma verificada contra `…/reusable-release.yaml@refs/tags/v0.77.0`; con la misma identidad en `@refs/tags/v0.69.4` la verificación **falla**. No hay *attestations* de GitHub para Trivy (HTTP 404): el mecanismo es cosign. cosign `v3.1.4` por digest `sha256:0f061548…c2d` (commit del binario == commit del tag). Detalle en [`scanner.env`](../../deploy/production/security/scanner.env).

### Actualizar el escáner (manual, nunca automático)

1. Elegir una versión **inmutable** (`releases` con `immutable: true`) posterior a todos los avisos vigentes. 2. Obtener el digest del índice con `docker buildx imagetools inspect`. 3. Verificar con cosign contra la identidad exacta del **nuevo** tag y comprobar que con el tag anterior falla. 4. Comparar con los indicadores del aviso GHSA-69fq-xp46-6x23. 5. Actualizar `scanner.env`, repetir la línea base y las pruebas. Un PR que cambie `scanner.env` debe indicarlo; la verificación cosign de cada corrida impide fijar un digest que no pertenezca a Trivy.

## 5. Identidad de lo desplegado = lo aprobado = lo escaneado

Cadena verificada en cada evaluación: `release-manifest.json` (revisión, árbol, *dirty*, id de cada imagen, `app_jar_sha256`) ↔ `SHA256SUMS` ↔ SHA-256 recalculado de cada `.tar` ↔ índices del `.tar` (`index.json`, `manifest.json`) ↔ `Metadata.ImageID` del informe de Trivy ↔ `ImageID` del SBOM ↔ etiquetas OCI (revisión, árbol) ↔ SHA-256 del JAR **extraído de la imagen** (== el del manifiesto). Los digest de las bases quedan en el manifiesto.

- El id del manifiesto es el **digest del índice OCI** con el almacén *containerd* de Docker 29 y el **digest de la configuración** con el almacén clásico; el evaluador acepta ambos y registra los dos. En el VPS hay que comprobar que `docker image inspect` resuelve el id del manifiesto tras `docker load` (se prueba en P3).
- **Identidad de los insumos:** `build-release.sh` registra en el manifiesto los SHA-256 de `pnpm-lock.yaml`, `package.json` y los tres Dockerfile (`sources`) y la base de ejecución del backend (`bases.backend_runtime`); la evaluación los contrasta con las copias exactas que vio el escáner (`identity/sources/`).
- **Identidad verificable ≠ reproducibilidad bit a bit.** En la línea base previa el JAR resultó idéntico entre dos construcciones del mismo árbol (no se repitió con el árbol remediado); los ids de imagen difieren por marcas de tiempo de `/etc/*` y `/opt` (capas 6–8). No se normalizó: el riesgo material es nulo mientras se despliegue **el release escaneado** y no otra construcción del mismo commit. Por eso la puerta previa al despliegue compara archivos, no commits.
- La imagen frontend no lleva etiquetas OCI de revisión (su identidad es el id del manifiesto); residual de baja severidad documentado en `policy.json`.

## 6. Puerta previa al despliegue

```text
trivy-scan.sh verify-scanner --cache <cache>                                    # red; deja la verificación de la firma en la cache
trivy-scan.sh update-db --cache <cache>                                         # red
trivy-scan.sh scan --cache <cache> --release <release> --out <evidencia>        # sin red
node deploy/production/security/evaluate-scan.mjs evaluate --scan <evidencia>   # imprime el resumen PÚBLICO y EVIDENCE_SEAL=sha256:…
node deploy/production/security/evaluate-scan.mjs check-evidence --scan <evidencia> --release <release> --seal <sello> --repo <checkout>
```

`check-evidence` **no confía en el veredicto guardado**: reevalúa la evidencia cruda con la política, las excepciones y el escáner **vigentes** y con la hora de **aprobación** (las bases y las excepciones caducan solas entre el escaneo y el despliegue). Rechaza, entre otros:

| Intento | Cómo se detecta |
| --- | --- |
| `FAIL` editado a `PASS` en `policy-result.json`, o totales/violaciones «limpiados» | La reevaluación da otro veredicto y otros `violations`/`totals`; además falla el sello |
| `summary.md` o `public/public-summary.json` manipulados | Se regeneran desde la reevaluación y se comparan |
| Evaluación incompleta (informe ausente, paso del escáner fallido) editada a `PASS` | La reevaluación da `FAIL_INCOMPLETE` |
| Política más laxa o excepciones que ya no están autorizadas | Se reevalúa con las vigentes; `policy`/`violations` no coinciden |
| Excepción que vence después del escaneo; bases vencidas al aprobar | Se evalúa a la hora de aprobar (`DB_STALE`, excepción sin efecto) |
| `.tar` o manifiesto distintos de los escaneados; árbol sucio | Hashes contra `SHA256SUMS` y contra la evidencia |
| `pnpm-lock.yaml`, `package.json` o un Dockerfile que no corresponden al release | `identity/sources/*` (copias exactas que vio el escáner) contra los hashes que **`build-release.sh` registró en el manifiesto al construir** (`SOURCES_MISMATCH`) |
| Evidencia producida por otro `trivy-scan.sh` o `scanner.env` | `identity/inputs.json` contra los vigentes |
| Escáner sin verificar, verificado para otra imagen/identidad o hace > 24 h | `identity/scanner-verification.json` (`SCANNER_UNVERIFIED`) |
| Checkout que no es el commit del release o con archivos de seguridad modificados | `--repo` compara `HEAD` y `git status` de la política, el evaluador, el script y el escáner |

**Integridad no es autenticidad.** Los hashes internos viven en la misma evidencia: quien controle el directorio puede rehacerlo todo de forma coherente (hay una prueba que lo demuestra). Por eso el sello — SHA-256 de `policy-result.json` — debe registrarse por un **canal independiente** (el log público del CI lo imprime; el operador lo guarda al evaluar) y pasarse con `--seal`. Sin sello, solo `--integrity-only` lo acepta, dejando una advertencia `INTEGRITY_ONLY`; sin `--repo`, solo `--no-repo-check` (advertencia `CHECKOUT_NOT_VERIFIED`). **Limitación que no se resuelve aquí:** el sello prueba que es *esa* evidencia, no *quién* la produjo; la procedencia criptográfica (atestación firmada por el workflow de GitHub, que exigiría `id-token: write` y `attestations: write` y verificar con `gh attestation verify`) queda como **propuesta**, no implementada (no se amplían permisos del workflow sin autorización).

La corrida de GitHub Actions escanea una construcción del mismo commit, no los mismos bytes: como las imágenes ya no se publican, el despliegue exige **volver a escanear localmente el release real** y pasar `check-evidence`. Integrarlo en el despliegue del VPS es trabajo de P3.

## 7. Privacidad (repositorio público)

Los artefactos, el log y el *job summary* de Actions de un repositorio público son visibles para cualquiera, y un informe completo de Trivy es un **inventario de vulnerabilidades aún sin corregir** (CVE, componente, versión y ruta) más cualquier coincidencia de secretos. Decisiones:

- **Público (CI):** únicamente `scan/public/` → `public-summary.json|md`: estado, conteos por severidad y por artefacto, códigos de error de evaluación, resultado de cada paso y el sello. **Sin** CVE, componentes, versiones, rutas, títulos, mensajes, identificadores de configuración, inventario de dependencias, SBOM ni coincidencias de secretos (un secreto solo se cuenta). Retención de 14 días, `if-no-files-found: warn`.
- **`evaluate` imprime solo el resumen público**; el detalle (`summary.md`, `--detail`) queda en el directorio local de evidencia, igual que los informes de Trivy, los SBOM y los logs del escáner.
- **No** se publican imágenes ni `.tar` (subida opcional retirada), ni SARIF/*code scanning* (exigiría `security-events: write`).
- **Probado:** un secreto sintético en una capa **bloquea** el gate (exit 1) y su valor, su ruta y su regla no aparecen en stdout/stderr, `policy-result.json`, `summary.md` ni `public/*` (con y sin `--detail`); el resumen público de un hallazgo con componente, versión y título identificables no los contiene; el workflow solo puede publicar `scan/public/` (prueba con 6 fugas simuladas).
- Esta documentación y la QA publican **solo conteos agregados**; el detalle por CVE y los expedientes de excepción propuestos viven en el respaldo local fuera del repositorio.

## 8. Costes (estimación, sin contratar nada)

Hipótesis a confirmar con la primera corrida real: runner estándar `ubuntu-24.04` de un repositorio público (minutos de runners estándar sin coste según la documentación de GitHub), ~15–25 min por corrida (construcción en frío de backend y frontend + 2,9 GB de bases + escaneo; localmente: bases 2 min 43 s, escaneo 2 min 41 s). Frecuencia: cada `push` de un PR que no sea solo documental (las corridas superadas se cancelan), cada `push` a `master` y una vez por semana. Evidencia: ~9 MB por corrida × 14 días. Riesgo de espacio en disco del runner (bases 3,4 GB + imágenes + cachés de construcción): a confirmar. Si el plan pasara a privado, ~20 min × cada PR consumirían minutos facturables: reevaluar entonces. **Riesgo de fiabilidad:** la construcción en frío depende de Maven Central y del registro de npm (D-026 documenta HTTP 429 de Maven Central en runners); `ci.yml` lo mitiga con una caché verificada y este workflow no la reutiliza (no se modificó `ci.yml` ni se añadieron más acciones). Un 429 haría fallar la corrida en el paso de construcción, nunca la daría por buena.

## 9. Pendiente y fuera de alcance

Ejecutar el workflow en `master` (hoy solo ha corrido en los PR #108 y #109; antes se validó con `actionlint` 1.7.12 —descargado temporalmente y verificado por SHA-256, sin instalarlo—, `bash -n` de cada bloque `run:` y pruebas propias; `shellcheck` no estaba disponible, por lo que esas reglas quedaron sin ejecutar); decidir si pasa a check requerido (no antes de que exista una línea base verde o excepciones autorizadas con aprobador y vencimiento); hallazgos restantes del candidato (dependencias de compilación del frontend y PostgreSQL sin corrección publicada: B-19, B-22, B6c; el control B6b vigila las condiciones de `tar` pero no retira sus avisos; ver QA §5.16–§5.18); **procedencia criptográfica** de la evidencia (atestación firmada con `id-token: write`; hoy solo integridad y sello registrado aparte); integración en el despliegue (P3).

**B1 (2026-12-20).** Los hallazgos restantes se documentaron por CVE en un dossier interno que no se publica (respaldo privado fuera del repositorio; resumen en [QA §5.11](../qa/PREPROD_GATE_1_QA.md)): 88 filas HIGH/CRITICAL (backend 2, `lock-all` 21, PostgreSQL 65; 44 identificadores únicos) clasificadas con evidencia. Esa cifra suma escaneos del 2026-12-18 al 2026-12-20 con la misma base de Trivy y **no es un reescaneo integral** (lo hará B7 con la base refrescada). El dossier interno no cambia la política ni las excepciones: cómo reflejar los dictámenes en la puerta es una decisión pendiente del propietario (B-19).
