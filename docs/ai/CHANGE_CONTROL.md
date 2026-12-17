# Change Control - InkToy ERP/POS

## COMM-RECOVERY-2 · CLOSED_WITH_ACCEPTED_RESIDUAL · 2026-12-17 · Build, revisión focal L0, correcciones previas a la integración y cierre

- B1 aislamiento fiscal fail-closed, B2 supervisión R0/R1, cierre administrativo W1 y V34, B3 UX/UI y nota interna DP-3, B4 QA integral. Decisiones DP-1 B, DP-2 A y DP-3 A del propietario en [Decisiones](DECISIONS_LOG.md).
- Base `d2297bf043b07d8e62bf72e74f082d727f1c883c`. Rama `feat/comm-recovery-2`, publicada con un único commit técnico y un PR a `master`; sin tag y sin eliminación de ramas ni worktrees. Integrada en `master` mediante [PR #106](https://github.com/Brian0261/erp-pos/pull/106) (squash `cca3b09e4cb2062ce55ed69dba19187806bc0d59`, árbol `d03f5020894aef00eabc85e623e5186c284586fc`); CI premerge [49989860166](https://github.com/Brian0261/erp-pos/actions/runs/49989860166) y posmerge [49991219520](https://github.com/Brian0261/erp-pos/actions/runs/49991219520) con los cuatro required checks PASS. El PR terminó con cuatro commits (`38fd89f`, `09ebc02`, `a58e463`, `e04092b`) que el squash integra; los tres incidentes (CHECK parcial de V34, prueba de auditoría no determinista, helper de coordinación de layout) y sus correcciones se detallan en las entradas siguientes y en el [QA](../qa/COMM_RECOVERY_2_QA.md). Cierre documental por un PR solo de documentación.
- Contrato y compatibilidad: endpoints nuevos `GET /api/v1/billing/issuance-status`, `GET /api/v1/cash-registers`, `GET /api/v1/cash-registers/{id}/operations` y `POST /api/v1/cash-registers/{id}/administrative-close`; el cierre ordinario y `NOT_STORED` conservan su contrato; la respuesta de caja añade `closedByUserId`, `closeMode` y `closeReason` (aditivo). Migración única V34, aditiva. Detalle en la [adenda de la API](../api/SALE_OPERATION_RECOVERY_API.md) y la [matriz de endpoints](../qa/MATRIX_API_ENDPOINTS.md).
- Pruebas históricas modificadas, por identidad y sin debilitar aserciones: `note-presentation.spec.ts` (la leyenda deja de ser texto prohibido y pasa a obligatoria), `layout.component.spec.ts` (acusa la lectura GET de capacidad de la ruta real `/pos`), `qa-toolchain.test.mjs` (los escenarios Commercial requeridos pasan de 11 a 12 y el gate rechaza una ejecución sin el escenario W1), y las listas cerradas de Auth y Commercial, que admiten únicamente las rutas nuevas exactas. Las especificaciones mockeadas de POS, ventas y facturación añaden la lectura de capacidad.
- Revisión focal L0 (autorizada): corrección frontend de accesos fiscales visibles (`layout.component.ts` y su especificación, `app.routes.ts`, `billing-series-page.component.ts`, `billing-config-page.component.ts`, `dashboard.component.ts`, `fiscal-issuance.service.ts`), dos escenarios focales nuevos (accesos fiscales y fallo de capacidad en el POS) en el inventario escrito a mano, lectura de capacidad simulada en `billing-series-concurrency.spec.ts` y en el guardado de configuración fiscal de `zoneless-mutation-notifications`, y ampliación documental del runbook de arqueo y devoluciones. Sin cambios de backend, base de datos ni Auth.
- Corrección P2 de V34 (revisión de Codex del PR #106, autorizada): `chk_cash_register_close_attribution` pasa a evaluarse con `IS TRUE` en la propia V34 aún no integrada (sin V35) y `CashCloseAttributionMigrationTest` añade la prueba rojo/verde de las atribuciones parciales; el runbook deja obligatoria la exclusión de escritores antiguos antes del piloto. Detalle en [COMM_RECOVERY_2_QA](../qa/COMM_RECOVERY_2_QA.md).
- Prueba intermitente de auditoría (CI de `09ebc02`, autorizada, solo prueba): `AuthAuditLoggingIntegrationTest` altera el secreto de forma determinista (bit significativo del primer byte, forma canónica, mismo selector) y exige el evento `TOKEN_MISMATCH` de esa petición; fallaba en 1 de cada 16 secretos que terminan en `A` por una alteración no canónica. Sin cambios productivos.
- Fallo de coordinación del layout (CI de `a58e463`, autorizado, solo QA): `coordinatedRequest` dejaba de esperar tras 2.000 turnos nativos (~20–25 ms) aunque el Web Lock real siguiera ocupado, lo que hacía fallar `layout.component.spec.ts` en cascada. Ahora, agotado el margen de planificación, espera mientras el gestor de locks informe de locks activos y falla solo si no hay ninguno; nueva `coordinated-request.spec.ts` (4 pruebas, rojo/verde). Sin cambios productivos.
- Resultado: ver [COMM_RECOVERY_2_QA](../qa/COMM_RECOVERY_2_QA.md). Sin cambios en Auth, guards, Storefront, workflows, protecciones ni proveedores fiscales; sin nuevas dependencias.
- Pendiente fuera de esta fase: H16 (BAJA) y el reporte de caja por snapshot (MAINT-QUALITY-1); contraseña contextual de W1, diagnóstico de datos fiscales simulados históricos, validación de la leyenda y ensayo del arqueo con salidas de dinero y de las devoluciones (PREPROD-GATE-1); FISCAL-RECOVERY-1 antes de habilitar emisión integrada.

## SEC-CREDENTIAL-1 · Build local autorizado el 2026-12-15 · cierre técnico el 2026-12-16

- B1 añade V33 y el ejecutor de mantenimiento separado. B2 incorpora reservas acotadas y racha durable compartida con los desafíos de contraseña de cuentas activas. B3 aplica la alternativa A para F2, con sucesora única en las rotaciones formales y conciliación del cierre remoto por el mismo UUID verificado.
- Base `9595cefdad97fcc72bdb423c43adab81c2ac17ef`. Integrado en `master` mediante PR #104 (squash `d98b4204742f07a02ca75699940f6b31691aaac3`, desde el commit técnico `703e8bb8580bca4c0bd50a44726625e302bd9b9d`). La rama `feat/sec-credential-1` se conserva sin eliminar.
- La política, los permisos, el corte V33 y la recuperación se detallan en el [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md). Los umbrales de C3-B y comandos se registran en [Validación](VALIDATION_COMMANDS.md). La decisión y el roadmap están en [Decisiones](DECISIONS_LOG.md).
- Resultado al 2026-12-16. Backend 1.299 pruebas, Vitest 1.313, focal crítico 52, focal completo 262, autopruebas Linux 263, Nginx 38 y tres mutaciones nuevas detectadas. D6 acreditó sus 27 pruebas. Se comprobó H-01 en su suite PostgreSQL y en el JAR ordinario. C3-B del candidato retenido quedó fuera del presupuesto absoluto. Auth y el escenario dedicado de Commercial siguen pendientes. El respaldo externo `SEC-CREDENTIAL-1-BUILD-9595cef` conserva el inventario y las evidencias.
- Continuidad del 2026-12-16. Solo cambiaron las especificaciones `session-h2.no-write.spec.ts` y `session-h2-logout.no-write.spec.ts`, que son arnés y no comportamiento. Auth y Commercial pasan. C3-B sigue sin cumplirse y no se tocó código de producción ni criterio. El respaldo independiente `SEC-CREDENTIAL-1-UNBLOCK-9595cef` conserva diagnóstico, mediciones y parche, y el respaldo `SEC-CREDENTIAL-1-BUILD-9595cef` permanece intacto.
- Decisión del propietario y cierre focal del 2026-12-16. C3-B queda `FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION` solo para la integración técnica. La resolución definitiva pasa a PREPROD-GATE-1 y no se abre una fase de optimización. Se añade la prueba focal `SessionRotationCsrfIntegrationTest` sin código productivo nuevo, y las especificaciones H-2 conservan sus aserciones materiales. El respaldo `SEC-CREDENTIAL-1-PRECOMMIT-9595cef` referencia por hash los respaldos BUILD y UNBLOCK.

## SEC-SESSION-2 · cierre técnico del 2026-12-15

- Estado CLOSED_WITH_ACCEPTED_RESIDUAL para integración y cierre técnico. [PR #102](https://github.com/Brian0261/erp-pos/pull/102), candidato 99e80c86d5a3bdc67335abe7e696cc5be97e2669, squash cff0e44238ce424c9bd97dc446e59ed981ed885f. Árbol c0c6d95d45d528193a1540039ba6d07a62d9d166 conservado.
- B1–B3 incorporaron D1–D6, sesiones propias, verificación por acción, capacidad reservada y auditoría durable, perfil tributario versionado, V32 y referencias de operaciones. H-01 se retiró del artefacto ordinario y quedó limitado al arnés sintético.
- [CI premerge](https://github.com/Brian0261/erp-pos/actions/runs/49562599420) y [CI posmerge](https://github.com/Brian0261/erp-pos/actions/runs/49601996116) full en éxito. [Qodana](https://github.com/Brian0261/erp-pos/actions/runs/49562599422) y revisión Codex del candidato satisfactorias. La revisión automática tiene alcance limitado.
- Riesgos y obligaciones conservados en [ADR-007](../adr/core/CORE-ADR-007-acciones-sensibles.md), [QA](../qa/SEC_SESSION_2_QA.md), [D6](../qa/SEC_SESSION_2_PRODUCTS.md) y [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md). PREPROD-GATE-1 sigue obligatorio. SEC-MFA-1 permanece sin iniciar.

## SEC-HEADERS-1 — cierre T4 y regularización documental (2026-12-14)

Registro histórico al cierre de SEC-HEADERS-1. Las fases posteriores se reflejan en el estado vigente.

- Estado: **CLOSED_WITH_ACCEPTED_RESIDUAL**, autorizado expresamente por el usuario. SHA técnico integrado `fef3e7fe8c8f620548298f11583fdc314a5e4a09` (PR #100, base `82ca83f`). Cambio solo documental en esta entrada; sin cambios funcionales. No habilita producción ni declara conformidad ASVS/NIST.
- Fase completa: CSP y cabeceras de seguridad (PR #97 `fe29719`); regresión determinista H-2 y arnés (PR #98 `7f423c3`); sincronización causal del logout y juicios asíncronos de la ventana (PR #99 `82ca83f`); caché verificada de Maven (PR #100 `fef3e7f`). Las tres CI posmerge de #97–#99 fallaron (Auth en #97 y #98, causa histórica sin atribuir en el primero; bootstrap Maven con HTTP 429 en #99, dos intentos del mismo run) y se conservan; el incidente HTTP 429 (origen no determinado) motivó la reevaluación de la caché diferida en CI-RESILIENCE-2A-OBS-RETIRE.
- Evidencia real de la caché: guardado satisfactorio y reutilización efectiva del ZIP verificado en el PR #100 y en la posmerge de `master` (una descarga en frío por ejecución; `e2e-auth` y `e2e-commercial` con 0 descargas). T4 PASS con la CI posmerge 49380089626 (success, intento 1): Safety 36, hipótesis H-1/H-2 19, Auth 5 + setup 1, Commercial 10/10, Nginx real, `qa:selftest` 263 pruebas (262 aprobadas, 1 omitida: control de propietario ajeno, solo ejercitable como root). Sin rerun excepcional.
- Aceptación residual solo para integración y cierre de SEC-HEADERS-1 (detalle en [CURRENT_STATUS](CURRENT_STATUS.md)); PREPROD-GATE-1 conserva todas sus obligaciones. Siguiente fase, SEC-SESSION-2, pendiente de autorización.
- Detalle: [QA de SEC-HEADERS-1](../qa/SEC_HEADERS_1_QA.md) y [QA de la caché verificada](../qa/SEC_HEADERS_1_T4_MAVEN_CACHE_QA.md). Respaldo externo `SEC-HEADERS-1-COMPLETE-CLOSEOUT`.

## SEC-HEADERS-1 — T4: caché verificada de Maven en el CI (2026-12-14)

- Base `82ca83f1a840cdd04cdb28744f9040fe84cc7e98` (PR #99 integrado), rama `fix/sec-headers-1-t4-maven-cache` (creada localmente; única operación Git de la tarea). Sin staging, commit, push, PR, merge, reruns ni ejecuciones remotas. Sin cambios en código productivo Angular/Spring, PostgreSQL/Flyway, Auth, CSP/Nginx, PDF, Storefront, dependencias del proyecto, versiones ni checksums de Maven (3.9.14, Wrapper 3.3.4), presupuestos de descarga, permisos, required checks ni protecciones de `master`.
- Origen: la CI posmerge del PR #99 (run `49224292027`, SHA `82ca83f`) falló dos veces, en los intentos 1 y 2 del mismo run, solo en `e2e-commercial`, paso `Bootstrap verified Maven` (caché `miss`, seis HTTP 429 por intento, presupuesto de 80 s agotado). Las pruebas comerciales no se ejecutaron sobre `82ca83f`. El origen del 429 **no es determinable**. Son dos agotamientos de un solo run y un solo SHA, no dos runs independientes.
- Reevaluación: CI-RESILIENCE-2A-OBS-RETIRE difirió la caché verificada (allí «opción C»; aquí alternativa B) hasta 2 o más agotamientos en las 30 siguientes ejecuciones `full`; el recuento se cumple y el usuario autorizó implementarla. La entrada histórica no se reescribe. Factores confirmados: un `MAVEN_USER_HOME` privado por job Maven (tres descargas independientes por workflow), la caché de `setup-java` es de dependencias y el marcador `.inktoy-verified` solo contiene el SHA-256 público, por lo que no se cachea la distribución extraída.
- Cambios (3 archivos de código y 3 de documentación): `backend/mvnw` (+93/−3; solo con `INKTOY_MAVEN_CI=1`, la variable `INKTOY_MAVEN_ARCHIVE_DIR` se ignora fuera de CI: directorio dedicado `$RUNNER_TEMP/inktoy-maven-archive` validado, copia privada con tope de 16 MiB, SHA-256 fijado verificado sobre la copia **antes** de extraer, rechazo sin ejecutar de cualquier otra cosa, descarga autorizada como respaldo, publicación atómica del ZIP verificado y eventos `MAVEN_BOOTSTRAP` `archive` de vocabulario cerrado); `.github/workflows/ci.yml` (+181, solo en los jobs `backend`, `e2e-auth` y `e2e-commercial` y solo en modo `full`: `Prepare`, `Restore` (`actions/cache/restore`), bootstrap con la variable como `env` del paso, `Verify` y `Save` (`actions/cache/save`) inmediatamente tras un bootstrap verificado; `actions/cache` v6.1.0 fijada por SHA `55cc8345863c7cc4c66a329aec7e433d2d1c52a9`; clave `inktoy-maven-archive-v1-${{ runner.os }}-${{ hashFiles('backend/.mvn/wrapper/maven-wrapper.properties') }}`, sin `restore-keys`, `path` igual al ZIP exacto; `continue-on-error` solo en restore y save); `.github/scripts/maven-bootstrap.test.mjs` (+754/−3; 41 pruebas nuevas, 72 en total, conservando las 31 anteriores).
- Garantías: el SHA-256 del repositorio es la única autoridad; la caché es una optimización de disponibilidad. Con copia válida no hay peticiones; sin ella rige el mecanismo seguro existente (1 a 3 descargas en frío; no se afirma una sola). Una copia corrupta se rechaza sin ejecutarla y no se autocura (entradas inmutables): se recupera subiendo `v1` a `v2` o eliminando la entrada con una acción autorizada. No se eliminó ni precalentó ninguna caché remota.
- Rectificaciones documentales: el respaldo `SEC-HEADERS-1-T4-RECOVERY-FAIL-82ca83f` afirmó que el rerun focal ejecutó de nuevo otros jobs; está retirado (los jobs `changes`, `backend`, `frontend` y `e2e-auth` del intento 2 conservan runner y marcas del intento 1; solo `e2e-commercial` se ejecutó). Mecanismo recomendado: `gh run rerun <run> --job <databaseId>` sin `--failed`, verificando dependientes y marcas de ejecución. El bootstrap de `e2e-commercial` previo al merge tuvo `cache miss` y HTTP 200. La rectificación vive en el adendo del respaldo `SEC-HEADERS-1-T4-MAVEN-CACHE`, que no modifica el anterior.
- Validación: 72 pruebas en Ubuntu 24.04 y 26.04 reales; mutaciones, comparación estructural del workflow y evidencia en [QA de la caché verificada](../qa/SEC_HEADERS_1_T4_MAVEN_CACHE_QA.md). La QA local no sustituye a la CI oficial. Gates remotos pendientes (PR, CI de los cuatro required checks, merge y CI posmerge que demuestre que `e2e-commercial` se ejecutó); SEC-HEADERS-1 T4 no es CLOSED y SEC-SESSION-2 no se inició.

## SEC-HEADERS-1 — T4: corrección focal de la sincronización del logout (2026-12-13)

- Base `7f423c37c74e0c9d1f3ae33ae2b44539eeaa16d3` (PR #98 integrado), rama `fix/sec-headers-1-t4-logout-sync` (creada localmente; única operación Git de la tarea). Sin staging, commit, push, PR, merge ni ejecución remota. Sin cambios en código productivo, backend, Auth, guards de la aplicación, CSP, Nginx, PDF ni Storefront.
- Origen: la CI posmerge del PR #98 (run `49191277823`, `e2e-auth`) falló con `QA_TRANSITION_NO_LOGOUT_ANSWER` en la regresión permanente de H-2 (fallo cerrado, sin fuga de seguridad). Deficiencia: `TransitionGuard.open()` exigía un contador global de respuestas de logout y la prueba abría la ventana en cuanto el cookie jar quedaba vacío, sin sincronizar ambas observaciones ni ligar la respuesta a la solicitud de logout del escenario.
- Cambios (solo `frontend/e2e`, 6 archivos): `TransitionGuard.expectLogout()` (evidencia causal ligada a la solicitud, armada antes de la operación, de un solo uso, ambigüedad explícita) y `open(escenario, página, logout)` que espera por eventos, falla cerrado con diagnósticos seguros y solo abre con respuesta registrada válida y cookie ausente; `dispose()` en el cierre del fixture; hechos nuevos en `h2-transition.ts`; la regresión arma la expectativa antes del logout y lee el orden observado; 5 pruebas de seguridad (SAFETY 31 → 36); sin archivos nuevos. Comprobación preventiva de los juicios asíncronos: `PageTraffic.settled()` no implica que los juicios del guardia hayan terminado; se añade `TransitionGuard.judged()` (reutiliza el conjunto de juicios pendientes que ya espera `finish()`, con plazo solo para fallar) y la regresión lo espera antes de cerrar la ventana y de leer la evidencia reconocida. Detectado por inspección estática, no reproducido ni atribuido a los incidentes históricos.
- Rectificaciones documentales (de afirmaciones retiradas en el PR #97): se elimina el desglose no acreditado «116 + 105 + 1» de `qa:selftest` (se conserva 222/222, 0 omitidas) y la afirmación de que los dos fallos de `qa-toolchain` con Node 22.16 se reprodujeron sobre un `git archive` del baseline (no se ejecutó); se conserva que fallan con Node 22.16 y aprueban con el toolchain acreditado (Node 22.23.4).
- Distinciones: incidente original (run `49158178557`, causa sin atribuir) ≠ incidente posterior (run `49191277823`) ≠ deficiencia de sincronización identificada ≠ mecanismo corregido y validado ≠ causa histórica de la CI, **no confirmada**. No se afirma haber reproducido el fallo de la CI: los órdenes de eventos se acreditan con controles sintéticos y con el navegador real.
- Detalle, controles, mutaciones y resultados en [QA de SEC-HEADERS-1](../qa/SEC_HEADERS_1_QA.md). Gates remotos (PR, CI, posmerge) pendientes; no es CLOSED.

## SEC-HEADERS-1 — T4: corrección del arnés H-2 y regresión de concurrencia (2026-12-13)

- Base `fe29719562f5d1bc4891a02f3e6375438d7c22b5` (PR #97 integrado), rama `fix/sec-headers-1-t4-diagnostics`. Sin staging, commit, push, PR, merge ni ejecución remota. Sin cambios en código productivo, backend, Auth, guards, `LayoutComponent`, `DashboardComponent`, CSP, Nginx ni PDF.
- Origen: la CI posmerge del PR #97 (run `49158178557`, `e2e-auth`) falló en la prueba 3 de `session-h2-logout.no-write.spec.ts`. Se instrumentó el guardia (diagnósticos acotados y sin material sensible) y una campaña diagnóstica determinista **reprodujo el mecanismo** 3/3: una respuesta de logout tardía borra la cookie compartida mientras la verificación `auth/me` del tablero de la sesión nueva está respondida pero sin entregar; sus lecturas salen sin credencial, reciben 401 o se cancelan, y la vista se retira. Veredicto aceptado: `MECHANISM_REPRODUCED — HISTORICAL_INCIDENT_UNATTRIBUTED`.
- Cambios (solo `frontend/e2e`): (1) instrumentación conservada; (2) la prueba 3 espera por eventos a que los tableros de A y B terminen sus lecturas antes de liberar el logout retenido (título y aserciones intactos); (3) regresión permanente del intercalado en el gate H-2; (4) `TransitionGuard`: tratamiento **contextual** del 401 (escenario, pestaña, GET, seis rutas, primera respuesta, solicitud creada en la ventana, cookie ausente en el cable, cabeceras válidas, precondición de logout entregado y cookie ausente), sin ampliar tolerancias ni modos generales; (5) 8 pruebas de seguridad nuevas (SAFETY 23 → 31) y la regresión (hypotheses 18 → 19); (6) archivo nuevo `frontend/e2e/helpers/h2-transition.ts`, compartido por el escenario y los controles negativos.
- Distinciones: mecanismo reproducido ≠ defecto de secuenciación del arnés ≠ corrección ≠ regresión permanente ≠ causa histórica de la CI, que **sigue sin atribuirse**. Que la nueva QA pase no explica el fallo del run `49158178557`.
- Riesgo residual identificado (sin corregir): la sesión nueva permanece viva en el servidor tras perder su cookie hasta caducar. No se tocó el contrato de SEC-SESSION-1D.
- Detalle, garantías y controles negativos en [QA de SEC-HEADERS-1](../qa/SEC_HEADERS_1_QA.md). Gates remotos (CI del PR y de master) pendientes; no es CLOSED.

## SEC-HEADERS-1 — CSP y cabeceras de seguridad (2026-12-13)

- Base `bcd80f5bf68e407032071eea3fddd95c238b4345`, rama local `feat/sec-headers-1`. Sin staging, commit, push ni PR. Sin cambios en `src/main` del backend, `SecurityConfig`, filtros de seguridad, Auth, comercial, DB/Flyway, contratos REST, Storefront, dependencias ni protecciones.
- L0: se regulariza el estado vigente en [CURRENT_STATUS](CURRENT_STATUS.md) (PR #92–#96 con SHA completo y CI posmerge; SEC-SESSION-1C, SEC-SESSION-1D, COMM-RECOVERY-1, SEC-CASH-AUTHZ-1 y CI-RESILIENCE-2A-OBS-RETIRE en estado `CLOSED_WITH_ACCEPTED_RESIDUAL` autorizado expresamente por el usuario; backend con sesiones opacas y JWT retirado; riesgos de 1C rotulados como históricos frente al estado efectivo tras 1D; gate preproductivo). Se quita únicamente la duplicación accidental de `L0 STATIC_CONFIRMED — BASELINE_HTTP_REPRODUCTION_NOT_EXECUTED` del registro histórico de SEC-CASH-AUTHZ-1. Sin limpieza documental general.
- L1 (Nginx): snippet canónico único `frontend/nginx-security-headers.conf` (CSP, nosniff, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`; todo con `always`), copiado fuera de `conf.d`; `nginx.conf` con herencia explícita, política propia de `/api/` y `server_tokens off`; imagen `nginx:1.31.11-alpine@sha256:05bbdd39…` fijada por versión y digest.
- L2 (build): `optimization.styles.inlineCritical: false` (producción). El HTML publicado ya no lleva `<style>` ni `onload` en línea.
- L3 (QA): oráculo y validadores estáticos `e2e/qa/security-headers.mjs` y el inspector de PDF `e2e/qa/pdf-inspect.cjs` (+ autopruebas con mutantes y fixtures sintéticos), servidor estático del gate focal con las mismas cabeceras (`static-serve.mjs`), spec no-write `security-headers.no-write.spec.ts` (controles negativos con señuelos de loopback, rutas, PDF de la nota interna en A4, ticket de 80 mm y ticket de 58 mm sin Workers e inspeccionado, anti-framing), runner efímero `verify-nginx-headers.mjs` sobre la imagen oficial de Nginx (modo `--base-url` restringido a literales de loopback, solo GET/HEAD, sin `--allow-host`) y test de backend `ApiSecurityHeadersIntegrationTest` (4 casos). El inventario focal pasa de 251 a 262 identidades (crítico 44 → 52).
- L4 (CI): un paso ligero «Verify security headers on real Nginx» dentro del job `frontend` existente (modo `full`, reutiliza el build; sin job nuevo, permisos, secretos ni reintentos; los cuatro required checks no cambian). No ejecutado en remoto: gate de CI oficial pendiente.
- L5 (PDF sin Workers, corrección focal precommit): `worker-src 'none'` restaurado. Un único activo derivado `frontend/src/assets/images/brand/logo-inktoy-pdf.png` (logo oficial sobre blanco, RGB sin alfa) que lee el A4 mediante `NOTE_CONFIG.pdfLogo` (`note-model.ts`, `note-pdf.ts`), y el recorte térmico exportado como JPEG; el logo original y el de login y layout no cambian y no se tocan contenido comercial, dependencias ni `node_modules`. Archivos añadidos al inventario y justificados en el QA: el activo, `note-model.ts`, `note-pdf.ts`, `internal-note.no-write.spec.ts` (la prueba de fallo de recurso aborta la ruta del nuevo activo) y `pdf-inspect.cjs`.
- Excepciones de la política (documentadas en el QA; son las del plan aprobado): `'unsafe-inline'` solo en `style-src`; `blob:` en `connect-src` y `frame-src`. Sin excepción para workers. HSTS no se emite: PREPROD-GATE-1. Nonces, hashes y Trusted Types: mejoras técnicas diferidas, sin fase propia.
- Archivo fuera del inventario original, ratificado expresamente por el usuario: `frontend/e2e/qa/verify-playwright-report.test.mjs` (un único literal: «7 files» → «8 files», porque el inventario focal gana un archivo de especificación; se conservan todas las verificaciones de identidad).
- Ver [QA del candidato, mediciones y límites](../qa/SEC_HEADERS_1_QA.md). Integración remota y verificación posmerge pendientes; no es CLOSED.

## CI-RESILIENCE-2A-OBS-RETIRE — resiliencia de CI y retirada del observador APT (2026-12-13)

- Base `016539dee00cdb085b37487599b418d29f4a681b`, rama local `fix/ci-resilience-2a-obs-retire`. Sin cambios en código productivo, Auth, reglas comerciales, DB/Flyway, contratos REST, Storefront, MONEY-QA-0, dependencias ni protecciones.
- L1: bootstrap de Maven del CI con presupuesto de 80 s (supervisor de 85 s), hasta 6 intentos con espera 2/4/8/16/16 s más jitter y `Retry-After` respetado (`backend/.mvn/wrapper/download-ci.sh`, `backend/mvnw`; autopruebas `.github/scripts/maven-bootstrap.test.mjs`). La caché verificada de Maven (opción C) no se incorporó; se reevalúa con 2 o más agotamientos en las 30 siguientes ejecuciones `full`.
- L2: retirado el observador APT (paso, entorno, archivo de artefacto y `.github/scripts/observe-apt*.mjs`); `ci.yml` instala Chromium con `run_verified_pnpm`. Se retiran 16 identidades del observador de `qa:selftest`.
- L3: `minimum-idle=2` e `idle-timeout=10000` solo en `backend/src/test/resources/application.properties` (máximo del pool 10; productivo intacto) y dos guardias de presupuesto. Picos observados por servidor: HTTP 93 → 22/23 y sesiones 73 → 19/21 (orden por defecto/inverso), 0 SQLSTATE 53300.
- L4: SPI de pruebas `LoopbackOnlyPortBindings` (todo puerto efímero en `127.0.0.1`; falla cerrado ante publish-all, red `host` o enlaces no loopback) y `--server.address=127.0.0.1` en las dos pruebas de instancias manuales.
- Ver [QA del candidato, mediciones y límites](../qa/CI_RESILIENCE_2A_OBS_RETIRE_QA.md). Integración remota (CI oficial, `unzip` real y Linux en `ubuntu-latest`) y verificación posmerge pendientes; no es CLOSED.

## SEC-CASH-AUTHZ-1 — autorización por sesión de caja (2026-12-12)

- Base `04c642aec2954f92efd5785d4973bc2b2d18af04`, rama local `fix/sec-cash-authz-1`.
- Cambio funcional en detalle, cierre y reporte de caja. Autorización en aplicación, predicado de propietario al adquirir el bloqueo de cierre, minimización de observaciones y ajuste focal de Caja y Reporte.
- V27/V28 y la recuperación de caja original conservan sus contratos. El cierre conserva bloqueo pesimista, refresco, timeout, orden transaccional y cálculos. El cierre delegado pasa a COMM-RECOVERY-2 para evaluación.
- Ver [QA del candidato y sus límites](../qa/SEC_CASH_AUTHZ_1_QA.md). Integración remota y verificación posmerge pendientes.

## Objetivo

Estandarizar cambios tecnicos para reducir regresiones y mantener trazabilidad en etapa pre-piloto.

## Control fiscal

### Cierre Fiscal production safety hardening

- Tipo: hardening backend de seguridad productiva fiscal.
- Alcance implementado: politica central `BillingRuntimeSafetyPolicy` para reglas runtime por ambiente; bloqueo de `PROD` antes de consumir correlativo cuando no hay provider fiscal real y firma XML real; bloqueo de firma productiva con signer no productivo; bloqueo de envio productivo con provider no productivo; defensa adicional para que `MockElectronicBillingProviderAdapter` no devuelva `ACCEPTED` en `PROD`.
- LOCAL/BETA siguen habilitados como simulacion controlada para desarrollo, sandbox y beta interna.
- Exclusiones confirmadas: no se implemento SUNAT directo, PSE/OSE, UBL SUNAT completo, firma digital real, CDR, PDF/ticket fiscal, QR, notas de credito/debito, comunicacion de baja ni migracion de credenciales a secret manager.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales ni configuracion productiva real.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 35 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 476 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal secrets DB/API foundation

- Tipo: hardening backend/frontend de configuracion fiscal y base DB/API para referencias de secretos.
- Alcance implementado: migracion Flyway V21 no destructiva con columnas `certificate_secret_ref`, `certificate_password_secret_ref`, `provider_secret_ref`, `certificate_alias` y `secret_provider`; DTOs/use cases/domain/entity/mapper actualizados para refs fiscales; `CompanyBillingProfileResponse` expone solo flags seguros (`certificateConfigured`, `providerConfigured`) y metadata (`certificateAlias`, `secretProvider`), sin `certificatePath` ni `certificatePassword`.
- Reglas backend: `certificatePassword` legado se acepta solo por compatibilidad de request pero no se persiste; el mapper limpia `certificate_password` al guardar perfiles; PROD rechaza `certificatePassword` plano y `certificatePath` directo; PROD activo exige `certificateSecretRef` o `certificateAlias`, `certificatePasswordSecretRef`, `providerSecretRef` y `secretProvider`; actualizaciones preservan refs write-only existentes cuando el request las omite.
- Frontend Angular: pantalla Configuracion tributaria reemplaza ruta/password por referencias write-only y metadata segura; resumen por ambiente muestra refs de firma/proveedor sin revelar valores; Local/Beta siguen como simulacion controlada y PROD continua bloqueado para emision real.
- Exclusiones confirmadas: no se implemento secret manager real, resolver de secretos, SUNAT directo, PSE/OSE real, UBL SUNAT completo, firma digital real, CDR, PDF/ticket fiscal, QR, notas, bajas ni produccion real.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 41 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 482 tests, 0 failures, BUILD SUCCESS; `npm run build` frontend, BUILD SUCCESS.

### Cierre Fiscal secret resolver mock/local

- Tipo: hardening backend arquitectonico para resolver referencias fiscales sin secretos reales.
- Alcance implementado: `FiscalSecretResolverPort` desacopla aplicacion/dominio de infraestructura; `LocalFiscalSecretResolverAdapter` resuelve solo placeholders seguros para LOCAL/BETA y declara `supportsProduction=false`.
- Placeholders permitidos: `LOCAL_NOOP_CERT`, `LOCAL_NOOP_CERT_PASSWORD`, `LOCAL_NOOP_PROVIDER`, `BETA_SANDBOX_REF`, `BETA_SANDBOX_CERT_PASSWORD`, `BETA_SANDBOX_PROVIDER`.
- Reglas defensivas: rechaza refs vacias, path traversal, rutas absolutas, rutas con drive Windows, `file:`, whitespace/control chars, extensiones de certificado/keystore y valores demasiado largos; los errores no incluyen el valor recibido.
- Integracion runtime: `BillingRuntimeSafetyPolicy` requiere provider, signer y resolver productivos para considerar PROD listo; con resolver local/mock, PROD sigue bloqueado con `Emision electronica productiva no configurada...` y el adapter falla en PROD con `Resolver de secretos productivo no configurado.`
- Exclusiones confirmadas: no se leyeron `.env`, archivos, certificados, passwords, keystores, claves privadas, backups ni dumps; no se implemento secret manager real, SUNAT directo, PSE/OSE real, UBL SUNAT completo, firma digital real, CDR, PDF/ticket fiscal, QR, notas ni bajas.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 49 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 490 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal PROD enforcement / secret manager readiness

- Tipo: hardening backend de configuracion fiscal productiva y readiness para secret manager futuro.
- Alcance implementado: propiedades no sensibles `billing.secrets.provider`, `billing.secrets.production-enabled`, `billing.electronic.provider` y `billing.signer.provider` con defaults seguros LOCAL/MOCK/NOOP; validador startup `BillingFiscalStartupValidator` para fail-fast cuando `production-enabled=true` no tiene configuracion y beans productivos; `BillingRuntimeSafetyPolicy` exige readiness completa para create/sign/send y para resultados ACCEPTED en PROD.
- Reglas de perfil fiscal: perfiles PROD activos rechazan placeholders `LOCAL_*`/`BETA_*` en refs/alias y rechazan `secretProvider` `LOCAL`, `MOCK` o `NOOP`; los errores no incluyen los valores recibidos.
- Readiness futura: `SECRET_MANAGER`/`EXTERNAL` quedan como nombres de configuracion permitidos para integraciones futuras, sin adapter real ni lectura de secretos.
- Exclusiones confirmadas: no se implemento secret manager real, AWS Secrets Manager, Vault, GCP Secret Manager, Azure Key Vault, SUNAT directo, PSE/OSE real, UBL SUNAT completo, firma digital real, CDR, PDF/ticket fiscal, QR, notas ni bajas.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps; no se leyeron archivos de certificados ni passwords reales.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 58 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 499 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal lifecycle state machine + idempotency base

- Tipo: hardening backend del ciclo fiscal interno previo a integraciones reales.
- Alcance implementado: `ElectronicDocumentLifecyclePolicy` centraliza transiciones validas e invalidas; `ElectronicDocumentRepositoryPort` agrega `findByIdForUpdate`; JPA aplica `PESSIMISTIC_WRITE` para bloquear operaciones concurrentes del mismo comprobante en `generateXml`, `sign` y `send`.
- Idempotencia base: `generateXml` sobre `GENERATED` retorna el estado actual sin sobrescribir XML ni duplicar historial; `sign` sobre `SIGNED` retorna el estado actual sin refirmar ni duplicar historial; `send` sobre `SENT` o estados finales bloquea el reenvio y no llama al provider.
- Proteccion documento/venta: `createFromSale` conserva el bloqueo previo antes de consumir correlativo; V22 agrega indice unico parcial `uq_electronic_documents_sale_active` por `sale_id` con `status <> 'CANCELLED'`, precedido por precheck no destructivo para detectar duplicados historicos antes de crear el indice.
- Transiciones permitidas: `DRAFT -> GENERATED`, `GENERATED -> SIGNED`, `SIGNED -> SENT`, `SENT -> ACCEPTED/REJECTED/ERROR`.
- Transiciones bloqueadas: `DRAFT -> SIGNED`, `ACCEPTED -> GENERATED/SIGNED/SENT`, `REJECTED -> SIGNED/SENT`, `ERROR -> SENT` y reenvios sin politica explicita de retry.
- Exclusiones confirmadas: no se implemento retry avanzado, tabla de attempts, provider response estructurada completa, secret manager real, SUNAT directo, PSE/OSE real, UBL SUNAT completo, firma digital real, CDR, PDF/ticket fiscal, QR, notas ni bajas.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps; no se leyeron archivos de certificados ni passwords reales.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 67 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 508 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal attempt model + send audit records

- Tipo: hardening backend de auditoria fiscal interna para intentos SEND, previo a retry controlado e integraciones reales.
- Alcance implementado: migracion Flyway V23 no destructiva con tabla `electronic_document_attempts`; modelo `ElectronicDocumentAttempt`; enums `FiscalOperation`, `FiscalAttemptResult`, `FiscalErrorCategory`; puerto `ElectronicDocumentAttemptRepositoryPort`; entidad JPA, repository, mapper y persistence adapter.
- Auditoria SEND: `ElectronicDocumentApplicationService.send()` registra attempt `STARTED` antes de llamar al provider, finaliza `SUCCESS` para `ACCEPTED`, `FAILED` para `REJECTED`/`ERROR` y `BLOCKED` para reenvios o bloqueos previos; `attemptNumber` es incremental por documento + operacion bajo lock del comprobante.
- Seguridad de auditoria: `FiscalAuditSanitizer` trunca y sanitiza provider message/ticket/code/correlation id, remueve saltos/control chars, tokens, passwords, refs tipo `vault://`, rutas locales, archivos de certificados y XML/payloads embebidos; attempts guardan hashes SHA-256, no payloads completos.
- Excepciones provider: `FiscalAttemptAuditService` usa transacciones `REQUIRES_NEW` para que el attempt fallido no se pierda si el provider lanza excepcion; la excepcion se relanza y no se habilita retry automatico.
- Politica: no hay scheduler, backoff, cooldown ni retry automatico; LOCAL/BETA quedan marcados como `simulated=true`; PROD sigue bloqueado si no existe readiness productiva de provider/signer/resolver.
- Exclusiones confirmadas: no se implemento PSE/OSE real, SUNAT directo, firma digital real, XML UBL SUNAT completo, CDR, PDF/ticket fiscal, QR, notas, comunicacion de baja, produccion real ni secret manager real.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps; no se leyeron archivos de certificados ni passwords reales.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 72 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 513 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal error taxonomy + provider response mapping

- Tipo: hardening backend de taxonomia fiscal interna y mapping de respuestas de provider.
- Alcance implementado: `ProviderSendResult` mantiene constructor legacy `status/ticket/message` y agrega modelo enriquecido con `ProviderSendStatus`, `providerCode`, `providerCorrelationId`, `FiscalErrorCategory`, `recoverable`, `observed`, `pending` y `simulated`; se agrego `FiscalProviderResultClassifier` y `FiscalProviderResultClassification` como mapping central.
- Mapping fiscal: `ACCEPTED` -> attempt `SUCCESS`, documento `ACCEPTED`; `OBSERVED` -> attempt `SUCCESS`, documento `ACCEPTED`, categoria `PROVIDER_OBSERVED`; `REJECTED` -> attempt `FAILED`, documento `REJECTED`, categoria `PROVIDER_REJECTED`; `PENDING` -> attempt `PENDING`, documento queda `SENT` sin transicion final ni reenvio; `TIMEOUT`, `UNAVAILABLE` y `COMMUNICATION_ERROR` -> attempt `FAILED`, documento `ERROR`, categorias recuperables; `CONFIGURATION_ERROR` -> attempt `FAILED`, documento `ERROR`, no recuperable.
- Integracion SEND: `ElectronicDocumentApplicationService` usa el clasificador para finalizar attempts, guardar provider status/code/message/ticket/correlation id sanitizados y preservar el bloqueo de reenvio; no usa providerMessage crudo para decisiones criticas cuando existe status/categoria explicita.
- Politica: no hay retry automatico, scheduler, backoff, polling ni consulta real de estado; `PENDING` queda modelado solo como preparacion interna y no activa reenvio.
- Exclusiones confirmadas: no se implemento PSE/OSE real, SUNAT directo, firma digital real, XML UBL SUNAT completo, CDR, PDF/ticket fiscal, QR, notas, comunicacion de baja, produccion real ni secret manager real.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps; no se leyeron archivos de certificados ni passwords reales.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 79 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 520 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal manual retry policy backend-only

- Tipo: hardening backend de retry manual/controlado para envio fiscal, sin endpoint REST en esta fase.
- Alcance implementado: contrato `ElectronicDocumentUseCase.retrySend(Long)` y metodo `ElectronicDocumentApplicationService.retrySend(Long)` separado de `send()`; consulta del ultimo attempt `SEND` via `ElectronicDocumentAttemptRepositoryPort.findLatestByElectronicDocumentIdAndOperation`; adapter JPA con finder por documento, operacion y `attemptNumber desc`.
- Politica de retry: solo desde documento `ERROR`, bajo lock `findByIdForUpdate`, con ultimo attempt `SEND` `FAILED`, `recoverable=true`, categoria clara y reintentable (`PROVIDER_TIMEOUT`, `PROVIDER_UNAVAILABLE`, `COMMUNICATION_ERROR`) y XML firmado disponible.
- Bloqueos: `DRAFT`, `GENERATED`, `SIGNED`, `SENT`, `ACCEPTED`, `REJECTED`, `CANCELLED`; categorias `PROVIDER_REJECTED`, `PROVIDER_OBSERVED`, `PROVIDER_PENDING`, `CONFIGURATION_ERROR`, `INTERNAL_ERROR`, `VALIDATION_ERROR`, categoria ausente y cualquier attempt `recoverable=false`.
- PENDING/OBSERVED: `PENDING` queda como documento `SENT` reservado para consulta/polling/reconciliacion futura; `OBSERVED` queda `ACCEPTED` con observaciones y no es reintentable.
- Auditoria: cada retry permitido crea nuevo attempt `SEND` incremental, registra `STARTED` antes del provider y finaliza con `SUCCESS`, `FAILED` o `PENDING` segun `FiscalProviderResultClassifier`; retry bloqueado registra `BLOCKED` usando el patron seguro existente; hashes SHA-256 y sanitizacion se mantienen.
- Idempotencia/prevention: no se consume correlativo, no se regenera XML, no se refirma, no se duplica evidencia firmada, no hay scheduler, no hay backoff, no hay retry automatico.
- Exclusiones confirmadas: no se creo endpoint REST, no se tocaron controllers, no se creo migracion Flyway, no se implemento PSE/OSE/SUNAT real, firma real, CDR, XML UBL completo, PDF/ticket fiscal, QR, notas, bajas, produccion real ni secret manager real.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps; no se leyeron archivos de certificados ni passwords reales.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 96 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 537 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal frontend-readiness contract documental

- Tipo: documentacion/readiness-only para futura UI/API fiscal.
- Alcance implementado: contrato `docs/billing/FISCAL_FRONTEND_READINESS_CONTRACT.md`, draft API `docs/api/BILLING_FISCAL_READINESS_API_DRAFT.md` y QA `docs/qa/FISCAL_FRONTEND_READINESS_CONTRACT_QA.md`; actualizacion de `docs/ai/CURRENT_STATUS.md` y referencias cruzadas en QA fiscal.
- Contenido: matriz de estados fiscales, acciones futuras, reglas de retry readiness, mensajes operativos, roles/permisos, auditoria visible, datos prohibidos, draft read-only de readiness y draft diferido `retry-send`.
- Exclusiones confirmadas: no se creo endpoint REST, no se toco controller, no se toco frontend, no se modificaron DTOs ni servicios, no se creo migracion, no se implemento retry automatico, scheduler, backoff, polling, PSE/OSE/SUNAT real, firma real, CDR, PDF/ticket fiscal, QR, notas ni produccion real.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps; no se leyeron archivos de certificados ni passwords reales.

### Cierre Fiscal evidence metadata DB foundation

- Tipo: foundation backend/DB metadata-only para evidencias fiscales.
- Alcance implementado: migracion V24 `electronic_document_evidence`; modelo `ElectronicDocumentEvidence`; enums de evidence type, storage provider y metadata status; puerto, entidad JPA, mapper y adapter de persistencia.
- Seguridad: validaciones rechazan XML/CDR/PDF/QR crudos, base64 embebido, tokens, passwords, secret refs, rutas absolutas, certificados, claves privadas y hashes SHA-256 invalidos; `storageKey` debe ser relativo u opaque.
- Trazabilidad: evidencia ligada siempre a documento y opcionalmente a attempt; adapter valida que el attempt pertenezca al mismo documento; modelo append-only sin sobrescritura.
- Exclusiones confirmadas: no se reemplazo `billing_xml_files`, no se modificaron `send`, `retrySend` ni `sign`, no se creo endpoint REST, no se toco frontend, no se implemento storage real, no se guardaron payloads completos, no se implemento PSE/OSE/SUNAT real.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 109 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 551 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal evidence write/read contract interno

- Tipo: implementacion backend interna metadata-only para evidencias fiscales, sin endpoint REST.
- Alcance implementado: `ElectronicDocumentApplicationService` registra `SIGNED_XML` al firmar o confirmar XML firmado, confirma esa metadata antes de `send()`/`retrySend()` si falta, registra `PROVIDER_RESPONSE_METADATA` despues de respuesta provider y finalizacion de attempt, y expone lectura interna via `ElectronicDocumentUseCase.evidence(Long id)`.
- Metadata `SIGNED_XML`: `storageProvider=DB_LEGACY`, `storageKey` relativo, `fileName`/`mimeType`/`sizeBytes`, SHA-256 del XML firmado legacy, `simulated=true` en LOCAL/BETA y sin copiar XML a evidence.
- Metadata provider: `storageProvider=NONE`, ligada al attempt `SEND`, status/ticket/correlation id sanitizados, checksum SHA-256 de metadata segura y sin request/response crudos.
- Idempotencia: no duplica `SIGNED_XML` activo; no duplica misma evidencia provider por attempt/tipo/checksum; permite evidencias provider de attempts distintos.
- Exclusiones confirmadas: no se creo endpoint REST, no se tocaron controllers ni frontend, no se implemento storage real filesystem/S3/GCS, descargas, XML/CDR/PDF/QR reales, PSE/OSE/SUNAT real, firma real, produccion real, scheduler, polling ni retry automatico.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps; no se guardaron payloads completos.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 111 tests, 0 failures, BUILD SUCCESS; `./mvnw test` backend completo con 553 tests, 0 failures, BUILD SUCCESS.

### Cierre Fiscal evidence readiness/API draft update

- Tipo: documentacion fiscal/API/QA only.
- Alcance implementado: cierre documental de contrato futuro `evidenceSummary` metadata-only en `docs/api/BILLING_FISCAL_READINESS_API_DRAFT.md`; alineacion de `docs/billing/FISCAL_FRONTEND_READINESS_CONTRACT.md` al resumen seguro de evidencias; ajuste de `docs/billing/FISCAL_EVIDENCE_METADATA_MODEL.md` para distinguir 3C-2 vs 3C-3; actualizacion de QA y estado global.
- Contrato futuro: `evidenceSummary` propone banderas/resumen seguros (`hasSignedXml`, `hasProviderMetadata`, `evidenceCount`, `lastEvidenceAt`, `evidenceTypes`, `lastProviderStatus`, `lastProviderTicketMasked`, `lastProviderCorrelationIdMasked`, `simulated`, `storageProviderSummary`, `availableActions`, `operatorSeverity`, `displayMessage`) sin XML/CDR/PDF/QR completos, sin storage keys sensibles, sin payloads, sin tokens, sin headers, sin certificados ni rutas locales.
- Exclusiones confirmadas: no se creo endpoint REST, no se toco backend funcional, no se tocaron tests, no se toco frontend, no se agrego storage real, no se implemento PSE/OSE/SUNAT real, no se habilito retry automatico, scheduler, backoff ni polling, no se inicio 3B-3B, no se hizo commit ni push.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, backups ni dumps.
- Validacion: revisiones read-only del backend de billing y de los documentos afectados; sin ejecucion de pruebas funcionales porque 3C-3 es documental-only.

### Cierre Fiscal evidence storage architecture 3C-4A

- Tipo: documentacion/arquitectura only para storage fiscal futuro.
- Alcance implementado: ADR `docs/billing/FISCAL_EVIDENCE_STORAGE_ADR.md`, threat model `docs/billing/FISCAL_EVIDENCE_STORAGE_THREAT_MODEL.md`, politica preliminar `docs/billing/FISCAL_EVIDENCE_RETENTION_ENCRYPTION_POLICY.md`, runbook preliminar `docs/billing/FISCAL_EVIDENCE_BACKUP_RESTORE_RUNBOOK.md` y QA `docs/qa/FISCAL_EVIDENCE_STORAGE_ARCHITECTURE_QA.md`.
- Decision: storage real sigue diferido; primero debe disenarse `FiscalEvidenceStoragePort` y resolver proveedor, retencion, legal hold, cifrado, auditoria, permisos y migracion desde `DB_LEGACY`.
- Subfases oficiales: 3C-4A Documental/arquitectura; 3C-4B Modelo/migracion avanzada; 3C-4C Puerto + adapters no productivos; 3C-4D Filesystem LOCAL/BETA opcional; 3C-4E S3/GCS PROD futuro; 3C-4F Descarga/API/auditoria.
- Exclusiones confirmadas: no se modifico codigo backend, no se modificaron tests, no se creo migracion, no se creo endpoint REST, no se tocaron controllers, no se toco frontend, no se creo storage real, no se crearon adapters filesystem/S3/GCS, no se guardaron XML/CDR/PDF/QR completos, no se implemento PSE/OSE/SUNAT real, no se habilito retry automatico, scheduler, backoff ni polling, no se inicio 3B-3B.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, buckets, IAM, KMS, backups reales ni dumps.
- Validacion: inspeccion read-only de modelo evidence, storage providers y migracion V24; cambios limitados a documentacion permitida.

### Cierre Fiscal evidence storage port and non-productive adapters 3C-4C

- Tipo: backend billing arquitectonico metadata-only, sin storage real.
- Alcance implementado: `FiscalEvidenceStoragePort` con `store`, `exists`, `verifyChecksum` y `metadataOnly`; value objects `FiscalEvidenceStoreCommand`, `FiscalEvidenceStorageRef`, `FiscalEvidenceStorageMetadata`, `FiscalEvidenceVerificationResult` y `StorageStoreResult`; guardia interna de metadata segura.
- Adapters: `NoopFiscalEvidenceStorageAdapter` para `NONE` sin DB/filesystem/red; `LegacyBillingXmlEvidenceStorageAdapter` para `DB_LEGACY` + `SIGNED_XML`, consultando `BillingXmlFileRepositoryPort` y verificando checksum internamente sin exponer XML.
- Seguridad: el contrato no incluye `openRead`; rechaza payloads completos, XML/CDR/PDF/QR, base64, headers, tokens, passwords, certificados, claves privadas, rutas absolutas, backslash, `..`, `vault://`, `file:` y referencias cloud sensibles.
- Exclusiones confirmadas: no se creo migracion V25, no se modifico V24, no se integro con `sign`, `send` ni `retrySend`, no se creo endpoint REST, no se toco frontend, no se creo storage real, no se crearon adapters filesystem/S3/GCS, no se implemento descarga/API/auditoria, no se guardaron XML/CDR/PDF/QR completos.
- Seguridad operativa: no se tocaron `.env`, secretos, tokens, claves, certificados reales, buckets, IAM, KMS, backups reales ni dumps.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 118 tests, 0 failures, BUILD SUCCESS; `./mvnw test` con 560 tests, 0 failures, BUILD SUCCESS.
- Siguientes fases: 3C-4D filesystem LOCAL/BETA opcional, 3C-4E S3/GCS PROD futuro y 3C-4F descarga/API/auditoria. 3B-3B endpoint retry protegido sigue diferida.

### Cierre Fiscal evidence filesystem synthetic adapter 3C-4D-1

- Tipo: backend billing no productivo para IO filesystem LOCAL/BETA con payload sintetico no fiscal.
- Alcance implementado: `FiscalEvidenceFilesystemStoreCommand` como contrato explicito de contenido controlado; `FilesystemFiscalEvidenceStorageAdapter` para provider `FILESYSTEM`, LOCAL/BETA only, deshabilitado por defecto y con base dir explicita.
- Seguridad: PROD bloqueado antes de escribir; storage keys relativas/opacas; path normalization bajo base dir; rechazo de `..`, backslash, rutas absolutas, drive Windows y `file:`; no overwrite/put-if-absent; checksum SHA-256; verificacion de size; escritura temporal y cleanup ante fallos.
- Exclusiones confirmadas: sin XML/CDR/PDF/QR fiscales reales, sin `openRead`, sin descarga, sin endpoint REST, sin frontend, sin access audit, sin V25, sin cambios a V24, sin S3/GCS, sin integracion con `sign`, `send` ni `retrySend`, sin SUNAT/PSE/OSE real y sin retry automatico/scheduler/backoff/polling.
- Seguridad operativa: no se tocaron `.env`, secretos, certificados reales, buckets, IAM, KMS, backups reales ni dumps.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 129 tests, 0 failures, BUILD SUCCESS; `./mvnw test` con 571 tests, 0 failures, BUILD SUCCESS.
- Siguientes fases: 3C-4E S3/GCS PROD futuro y 3C-4F descarga/API/auditoria siguen diferidas. 3B-3B endpoint retry protegido sigue diferida.

### Cierre Fiscal evidence readiness API contract 3D-A

- Tipo: backend billing read-only y provider-agnostic, sin frontend.
- Endpoint: `GET /api/v1/billing/documents/{documentId}/evidence-readiness` con roles `ADMIN`, `SUPERVISOR`, `CAJERO`; `ALMACENERO` denegado.
- Contrato seguro: `documentId`, `simulated`, `evidenceCount`, `lastUpdatedAt` e items con tipo, availability, integrity, `downloadAllowed=false`, reason code estable y `allowedActions=[]`.
- Mapping conservador: `REGISTERED -> NOT_READY` sin persistencia; `AVAILABLE` no implica integridad verificada; `MISSING`/`REVOKED` preservados; `CORRUPTED` no se emite sin fallo real.
- Arquitectura: caso de uso read-only separado sobre repositorios de documento/evidence; no se modifico `ElectronicDocumentApplicationService` ni se invocaron adapters de storage.
- Exclusiones confirmadas: sin XML/CDR/PDF/QR, checksum, storage key/path/provider/bucket/URL, V25, access audit, descarga, AWS, frontend, metadata detallada, cambios al endpoint XML legacy, `sign`, `send`, `retrySend`, retry automatico, scheduler, backoff o polling.
- Validacion: `./mvnw -Dtest=BillingApplicationServiceTest test` con 132 tests, 0 failures; `./mvnw -Dtest=BillingEvidenceReadinessIntegrationTest test` con 8 tests, 0 failures; `./mvnw test` con 582 tests, 0 failures.
- 3C-4E, 3C-4F Build y 3B-3B siguen diferidas.

### Cierre MiFact JSON baseline 4C

- Tipo: documentacion y fixtures de test-resources derivados, sin codigo funcional.
- Alcance: ADR `CORE-ADR-004`, baseline publico por repositorio/commit/archivo/hoja, contrato provider-neutral conceptual y fixtures JSON estrictos para solicitudes, respuestas `101`/`102`/`103`/`104` y metadata de evidencia.
- Seguridad: no se incluyen tokens, identificaciones, series, correlativos, clientes, URLs productivas, certificados ni Base64 real; token futuro se resuelve en memoria y solo entra en la frontera de transporte. HTTP 200 no significa aceptacion; timeout obliga query-before-retry y no asigna otro correlativo.
- Exclusiones: sin Java, DTOs, mapper, cliente HTTP, WireMock, llamadas MiFact, configuracion Spring, migraciones, V25, filesystem/S3/AWS, descarga, frontend, `send`, `retrySend` o skill. 4D debe preceder a cualquier cliente HTTP; 3B-3B sigue diferida.

### 4D-1A PostgreSQL locking reproduction

- Tipo: Build limitada a test de integracion PostgreSQL y evidencia QA.
- Test creado: `FiscalSendTransactionIntegrationTest`.
- Reproduccion: conexion A ejecuta `SELECT ... FOR UPDATE` sobre un documento sintetico; conexion B usa `SET LOCAL lock_timeout='1000ms'` e intenta insertar un attempt `SEND/STARTED`; una tercera conexion diagnostica el bloqueo.
- Evidencia: A aparece en `pg_blocking_pids(B)`; `wait_event_type=Lock`; `wait_event=transactionid`; `PSQLException`; SQLSTATE `55P03`; la FK se verifica estructuralmente desde los catálogos PostgreSQL, sin depender del mensaje textual de la excepción.
- Estabilidad: 9/9 repeticiones concluyentes, con duracion aproximada de 1 segundo y 0 attempts persistidos.
- QA: integraciones billing relacionadas PASS (12 tests) y `BillingApplicationServiceTest` PASS (132 tests). Suite backend completa no ejecutada por tratarse de un cambio aislado de tests.
- Documento: `docs/qa/FISCAL_SEND_LOCKING_REPRODUCTION_QA.md`.
- Exclusiones: no se modificaron `send`, `retrySend`, attempts/audit funcional, classifiers, lifecycle, repositories productivos, series, controllers, entities, migraciones, configuracion, frontend, `.env` ni infraestructura. Sin cliente/llamadas MiFact, token, credenciales, V25, S3, skill o 4D-1B.

### 4D-1B Fiscal submission transaction boundary hardening

- Tipo: hardening backend del limite transaccional de envio fiscal, sin cambios REST ni esquema.
- Base: rama `master`, HEAD/origin `a6eac47`; 4D-1A cerrada y publicada.
- Flujo anterior: `send()`/`retrySend()` mantenian `@Transactional`, lock del documento y conexion PostgreSQL durante la llamada provider; attempts `REQUIRES_NEW` podian solicitar una segunda conexion e insertar contra la FK del documento bloqueado.
- Flujo vigente: `ElectronicDocumentApplicationService.send()` es un orquestador sin transaccion exterior; `FiscalSendTransactionService.prepareSend()` confirma `SENT + STARTED`, libera lock/conexion, se invoca exactamente una vez al provider sin transaccion activa y `finalizeSend()` confirma atómicamente documento, attempt, historial y evidencia.
- Propagacion: `FiscalAttemptAuditService` cambia los writes de attempts de `REQUIRES_NEW` a `MANDATORY`; las fases locales usan transacciones `REQUIRED` cortas. Se agrega lock pesimista por ID del attempt para finalizacion idempotente.
- Concurrencia: el lock existente del documento serializa preparaciones; una segunda solicitud registra/reporta bloqueo sin una segunda llamada provider. No se agrego constraint ni migracion.
- Idempotencia: repetir la misma finalizacion no duplica historial ni evidencia; una finalizacion contradictoria falla de forma segura y conserva el resultado aplicado.
- Ambiguedad: `TIMEOUT`, `UNAVAILABLE`, `COMMUNICATION_ERROR` y excepciones potencialmente posteriores al despacho quedan como documento `SENT`, attempt `PENDING` y `recoverable=false`. Si la respuesta remota existio pero la finalizacion local revierte, se conserva `SENT + STARTED` para reconciliacion.
- Retry: `retrySend()` permanece como contrato interno fail-closed; no llama al provider, no consume correlativo y registra `BLOCKED` cuando se invoca fuera de una transaccion exterior. Query/reconcile remoto sigue diferido.
- QA:
  - `FiscalSendTransactionBoundaryIntegrationTest`: 16 tests, PASS.
  - Integraciones billing relacionadas: 28 tests, PASS.
  - `FiscalSendTransactionIntegrationTest` 4D-1A: 3 tests, PASS; SQLSTATE `55P03`.
  - `BillingApplicationServiceTest`: 132 tests, PASS.
  - Suite backend completa: 601 tests, 0 failures, 0 errors, PASS.
- Documento: `docs/qa/FISCAL_SEND_TRANSACTION_BOUNDARY_QA.md`.
- Exclusiones: sin controllers/REST, frontend, migraciones/V25, `.env`, infraestructura, storage, cliente/DTO/mapper/token MiFact, llamadas reales, query/reconcile, retry automatico, scheduler, polling, outbox, hardening de series, identidad por ambiente, snapshot tributario o skill.
- Git: 4D-1B fue publicada posteriormente en `cd9cd21 fix(billing): harden fiscal send transaction boundaries`; sin tag.

### 4D-2A Fiscal series administrative row-lock alignment

- Tipo: hardening backend code-only de concurrencia administrativa de series fiscales, sin cambios de esquema ni contratos publicos.
- Base: rama `master`, HEAD/origin `cd9cd21`; working tree inicial limpio; 4D-1B cerrada y publicada.
- Riesgo anterior: `update()` y `deactivate()` cargaban la serie mediante lectura ordinaria. Un snapshot administrativo podia guardarse despues de una emision concurrente y restaurar un `currentNumber` anterior.
- Flujo vigente: `update()`, reactivacion mediante `update(active=true)` y `deactivate()` cargan primero la fila con `BillingSeriesRepositoryPort.findByIdForUpdate()`. El adapter existente aplica `PESSIMISTIC_WRITE`; no se agregaron puertos ni queries.
- Estado fresco: existencia, formato/tipo/ambiente, identidad, unicidad de serie, serie activa, `maxIssuedNumber` y correlativo propuesto se validan despues de adquirir el lock. `deactivate()` conserva el contador confirmado que observa bajo lock.
- Orden de locks: `serie -> validaciones dependientes -> update serie -> escrituras dependientes -> commit/rollback`. No se introdujo ningun camino `documento -> serie` ni esperas externas bajo el lock.
- PostgreSQL: `FiscalSeriesConcurrencyIntegrationTest` usa Testcontainers/PostgreSQL 16, Flyway V1-V24, conexiones/threads independientes, locks reales, `pg_blocking_pids` recursivo para la cola de waiters, timeouts acotados y cleanup inverso por FK.
- Escenarios PASS:
  - emision confirmada frente a update obsoleto: update espera y luego falla seguro sin reducir el correlativo;
  - emision frente a deactivate: la desactivacion espera y conserva el incremento;
  - serie inactiva frente a emision/reactivacion: no se consume antes de activar y el orden es lineal;
  - dos emisiones concurrentes: numeros `N` y `N+1`, contador `N+2`, sin duplicados ni deadlock;
  - update frente a deactivate: resultado equivalente a un orden serial, sin campos mezclados;
  - rollback antes de escrituras y despues de incremento/documento: contador y documento revierten juntos, lock liberado;
  - incremento confirmado frente a deactivate/reactivate obsoleto: contador preservado;
  - consultas finales: cero numeros duplicados o confirmados reutilizados.
- QA:
  - `FiscalSeriesConcurrencyIntegrationTest`: 8 tests, PASS.
  - `BillingApplicationServiceTest`: 134 tests, PASS.
  - conjunto billing/4D (`BillingApplicationServiceTest`, 4D-1A, 4D-1B, metadata/readiness y 4D-2A): 170 tests, PASS.
  - suite backend completa: 611 tests, 0 failures, 0 errors, 0 skipped, PASS.
- Documento: `docs/qa/FISCAL_SERIES_CONCURRENCY_QA.md`.
- Riesgos diferidos: 4D-2B debe resolver dos formularios administrativos obsoletos mediante version/concurrency token y contrato condicional; 4D-2C debe resolver identidad fiscal/full number por ambiente mediante Plan y migracion independientes. No se exige numeracion gapless.
- Exclusiones: sin `@Version`, ETag, `If-Match`, migraciones/V25, constraints, indices, CAS SQL, REST/DTOs, frontend, identidad por ambiente, `fullNumber`, MiFact real, query/reconcile, retry, storage, infraestructura, `.env`, secretos, cambios 4D-1B o skill.
- Git: 4D-2A fue publicada posteriormente en `9976ec5 fix(billing): lock fiscal series administrative updates`; sin tag.

### 4D-2B-1 Additive optimistic-concurrency foundation

- Tipo: foundation backend aditiva de concurrencia optimista para series fiscales; 4D-2B no se declara cerrada.
- Base: rama `master`, HEAD/origin `9976ec5`; working tree inicial limpio; 4D-2A cerrada y publicada.
- Migracion: V25 agrega `billing_series.version BIGINT NOT NULL DEFAULT 0` y `chk_billing_series_version >= 0`. PostgreSQL/Testcontainers valida upgrade desde V24 con fila preexistente, default, NOT NULL, check, Flyway validation y migracion completa desde cero.
- JPA: `BillingSeriesEntity.version` usa `@Version`; no existe setter. El dominio y response propagan version read-only; `BillingSeriesRequest` no la acepta; el mapper no escribe version durante merge. `saveAndFlush()` entrega la version persistida antes de construir response/ETag.
- ETag: formato fuerte `"billing-series-{id}-v{version}"`, centralizado. Se rechazan weak tags, wildcard, listas, formato invalido e ID distinto al path.
- REST: POST, GET por ID, PUT y DELETE emiten ETag. El listado incluye `version` por item y no usa ETag de coleccion. PUT/DELETE aceptan `If-Match` opcional: ausente mantiene compatibilidad B1; vigente muta; stale devuelve `412`; formato invalido devuelve `400`; no existe `428`.
- Transacciones: update/reactivate/deactivate conservan `findByIdForUpdate()` antes de comparar version. Stale se detecta antes de modificar campos. `saveAndFlush()` confirma una sola version nueva. El overload legado `deactivate(id)` mantiene transaccion/lock y delega al flujo sin precondicion.
- Rollback/concurrencia: dos requests con el mismo token confirman una sola mutacion; update frente a deactivate/reactivate produce un orden serial. Una colision durante flush revierte la mutacion exterior. Stale no cambia campos, auditoria ni `currentNumber`.
- Emision: el incremento confirmado de `currentNumber` conserva la version observada en dominio, deja que JPA la incremente y vuelve stale cualquier token administrativo previo. El test sintetico 4D-2A incrementa `version` al simular esa escritura JPA.
- Errores: precondicion mal formada se mapea a `400`; stale explicito y `OptimisticLockingFailureException` residual se mapean a `412` con mensajes seguros, sin clases ORM ni stack trace.
- CORS: `If-Match` agregado a allowed headers y `ETag` a exposed headers; origins, JWT y RBAC permanecen iguales.
- QA focal confirmado:
  - `BillingSeriesEtagTest`: 4 PASS.
  - `BillingSeriesOptimisticConcurrencyMigrationIntegrationTest`: 1 PASS.
  - `BillingSeriesOptimisticConcurrencyIntegrationTest`: 14 PASS.
  - `GlobalExceptionHandlerTest`: 6 PASS.
  - `SecurityConfigTest`: 2 PASS.
  - `BillingApplicationServiceTest`: 135 PASS.
  - `FiscalSeriesConcurrencyIntegrationTest`: 9 PASS.
- Regresiones:
  - conjunto fiscal combinado, incluyendo 4D-1A y 4D-1B: 188 PASS;
  - integraciones `Billing*IntegrationTest`: 24 PASS;
  - suite backend completa: 634 PASS, 0 failures, 0 errors y 0 skipped.
- Ajuste de QA: la primera suite completa detecto que `SecurityConfigTest` esperaba la lista CORS anterior. Se actualizo exclusivamente esa asercion para exigir `If-Match` y `ETag`; el focal y la suite completa posterior pasaron.
- Documento: `docs/qa/FISCAL_SERIES_OPTIMISTIC_CONCURRENCY_QA.md`.
- Rollout: B1 mantiene `If-Match` opcional y un riesgo residual last-write-wins para clientes que no lo envian. B2 debe integrar ETag en Angular; B3 debe hacerlo obligatorio y reservar `428 Precondition Required`.
- Operacion: durante V25 no deben coexistir instancias backend anteriores y posteriores a `@Version`.
- Exclusiones: sin Angular/frontend, B2, B3, obligatoriedad/428, 4D-2C, identidad/full number por ambiente, MiFact, query/reconcile, retry, storage, infraestructura, `.env`, secretos o skills.
- Git: cambios 4D-2B-1 permanecen locales; sin commit, push ni tag.

## Control ecommerce SEO-first

### Cierre Fase 0 documental ecommerce

- ECOM-ADR-001 al ECOM-ADR-019 estan aprobados como base de arquitectura ecommerce SEO-first.
- `docs/ecommerce/PRELIMINARY_ECOMMERCE_CONTRACTS.md` queda aprobado como contrato preliminar ecommerce.
- `docs/qa/PHASE0_ECOMMERCE_VALIDATION_CHECKLIST.md` queda revisado/cerrado mediante evidencia documental.
- La proxima fase autorizada para preparar es Fase 1 - Catalogo online base en ERP/POS.

### Reglas para Fase 1A

- Fase 1A es documental/tecnica y no funcional.
- No tocar backend, frontend funcional, DB/Flyway, endpoints, Docker, `.env`, secretos, AWS/staging ni dependencias.
- No crear tienda Next.js, Storefront API publica, checkout, carrito real, Mercado Pago, facturacion automatica ecommerce, delivery real ni Merchant Center real.
- No modificar POS, inventario, ventas, caja ni facturacion durante Fase 1A.
- Cualquier Fase 1B que requiera persistencia, Flyway o endpoints administrativos internos exige aprobacion humana explicita antes de implementar.

### Cierre Fase 1A.2 documental

- Se aprobaron las decisiones humanas pendientes para Fase 1: producto sin marca, categoria online, assets, namespace administrativo, permisos iniciales, Flyway, categoria SEO separada y bloqueo de slug en productos publicados.
- Se reforzaron lineamientos UX/UI para la administracion ecommerce en Angular interno: tablas, filtros, badges/chips, formularios, confirmaciones, mensajes, estados vacios, errores y responsive.
- Se reforzo QA documental para evitar N+1 y para confirmar que Angular no duplica logica critica de negocio.
- No se toco codigo funcional, backend, frontend funcional, DB/Flyway, endpoints, AWS/staging, Docker, dependencias ni secretos.
- El siguiente paso es preparar commit documental; despues de ese cierre, abrir Fase 1B con aprobacion explicita si el negocio confirma el alcance.

### Cierre Fase 1C ecommerce admin interno

- Se completaron y pushearon las subfases Fase 1C.1, Fase 1C.2 y el polish visual final del modulo ecommerce admin interno.
- Alcance cerrado: perfiles online, detalle/editor de perfil, checklist backend, precio efectivo readonly, publish/unpublish solo ADMIN, marcas ecommerce y categorias online.
- RBAC ADMIN/SUPERVISOR validado; roles no autorizados sin acceso a navegacion ni rutas protegidas.
- Manejo de errores 400/401/403/404/409/422 validado en la interfaz.
- Build frontend exitoso y QA manual ligero sin bloqueantes conocidos.
- No se modificaron backend, Flyway/DB, endpoints ni modulos protegidos durante el cierre documental.

### Inicio Fase 2A Storefront SEO-first Discovery & Contracts

- Tipo: documentacion y planificacion.
- Alcance: roadmap ecommerce, backlog inicial, estrategia SEO-first, contratos publicos draft y checklist QA documental.
- Decisiones cerradas registradas: base path draft `/api/v1/storefront/...`, API publica inicial read-only, DTOs publicos separados de DTOs admin, no reutilizar `/api/v1/ecommerce-admin/...` como contrato publico, ERP/POS como fuente de verdad.
- Decisiones pendientes documentadas: marcas publicas en MVP o fase posterior, estrategia final SSR/SSG/ISR, politica de productos agotados, sitemap como endpoint JSON o generacion directa, estructura final Next.js, schema.org avanzado y Merchant Center.
- Restriccion operativa: sin codigo funcional, sin endpoints, sin frontend publico, sin backend, sin DB/Flyway, sin AWS/staging y sin commit/push en esta fase.

### Cierre Fase 2C implementacion backend read-only

- Tipo: implementacion backend funcional + cierre documental QA.
- Base: Fase 2B cerrada con diseno contractual de Public Catalog API.
- Commits incluidos:
  - `3236e02 feat(storefront): add public API security baseline`
  - `d247106 feat(storefront): add public products listing`
  - `65a2921 feat(storefront): add public product detail by slug`
  - `4c6e1c6 feat(storefront): add public categories listing`
  - `abc4809 feat(storefront): add public category detail by slug`
  - `d5ab5ea feat(storefront): add public sitemap JSON source`
- Alcance real implementado:
  - `GET /api/v1/storefront/catalog/products` — listado publico paginado de productos publicados.
  - `GET /api/v1/storefront/catalog/products/{slug}` — detalle publico de producto por slug.
  - `GET /api/v1/storefront/catalog/categories` — listado publico de categorias online activas.
  - `GET /api/v1/storefront/catalog/categories/{slug}` — detalle publico de categoria por slug.
  - `GET /api/v1/storefront/seo/sitemap` — fuente JSON para sitemap futuro (no es sitemap.xml real).
- Arquitectura: hexagonal estricta (controllers, DTOs publicos separados, use cases, ports, adapters, proyecciones de dominio).
- Tests focalizados: 52 tests, 0 failures, BUILD SUCCESS.
  - `StorefrontPublicProductsIntegrationTest`
  - `StorefrontPublicCategoriesIntegrationTest`
  - `StorefrontPublicSitemapIntegrationTest`
  - `AuthRbacCorsIntegrationTest`
  - `SecurityConfigTest`
- Exclusiones confirmadas:
  - No se implemento sitemap.xml real.
  - No se implemento Next.js ni Storefront publica.
  - No se implementaron filtros categorySlug.
  - No se implementaron marcas publicas.
  - No se implemento checkout, pagos, delivery, Merchant Center, pedidos online ni stock reservado.
  - No se toco frontend Angular, Flyway/DB, Docker, `.env`, secretos, dependencias, POS, ventas, caja, facturacion ni inventario.
- QA focalizada: tests de integracion focalizados aprobados (52/52, BUILD SUCCESS).
- Deuda QA conocida: `mvn test` completo falla por deuda preexistente no relacionada:
  - `ProductCleanupPreviewIntegrationTest.shouldBlockExecuteWhenElectronicDocumentExistsAndKeepDataUnchanged`
  - `DuplicateKey` en `billing_series / uq_billing_series_doc_type_environment_active`
  - No corregida en esta fase; pendiente prioritaria antes de avanzar a fases mayores.
- Separacion admin/public mantenida: `/api/v1/ecommerce-admin/...` protegido, `/api/v1/storefront/...` publico read-only.
- Archivos documentales actualizados en cierre 2C.5:
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`
  - `docs/qa/PHASE2_PUBLIC_CATALOG_API_DESIGN_QA_CHECKLIST.md`
  - `docs/qa/MATRIX_API_ENDPOINTS.md`
  - `docs/ecommerce/STOREFRONT_PUBLIC_CONTRACTS_DRAFT.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`

### Correccion deuda QA ProductCleanupPreviewIntegrationTest

- Tipo: correccion de fixture en test de integracion.
- Contexto: el helper privado `insertElectronicDocument` en `ProductCleanupPreviewIntegrationTest.insertElectronicDocument` intentaba insertar siempre una billing_series activa `RECEIPT`/`LOCAL`, violando el constraint `uq_billing_series_doc_type_environment_active` cuando dos tests del mismo suite lo invocaban.
- Commit: `eb56641 fix(test): make billing series fixture idempotent`.
- Cambio: se extrajo metodo `findOrCreateBillingSeries` que primero busca una billing_series activa existente; si existe, la reutiliza; si no, la crea.
- Impacto:
  - `mvn test` completo ahora pasa: 348 tests, 0 failures, 0 errors, BUILD SUCCESS.
  - `ProductCleanupPreviewIntegrationTest`: 22 tests, 0 failures, BUILD SUCCESS.
  - Tests Storefront focalizados: 52 tests, 0 failures, BUILD SUCCESS.
- Alcance: solo se modifico un test fixture. No se toco produccion, Storefront/ecommerce 2C, Flyway/DB, frontend, Docker, `.env`, secretos ni dependencias.

### Cierre Fase 2E.1 Storefront MVP Shell Implementation

- Tipo: implementacion funcional del shell publico minimo en `storefront/`.
- Commit: `c049e3e feat(storefront): add Next.js MVP shell`.
- Resultados de validacion:
  - `npm run build`: OK, Next.js 16.2.7 compilado correctamente.
  - `npm run lint`: OK, sin errores.
  - `npx tsc --noEmit`: OK, sin errores de tipo.
  - `npm audit`: 2 vulnerabilidades moderadas en `postcss` (dependencia transitiva). No corregidas. Deuda no bloqueante.
- Archivos creados (21):
  - `storefront/package.json`, `package-lock.json`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `.gitignore`, `README.md`
  - `storefront/app/layout.tsx`, `page.tsx`, `globals.css`, `favicon.ico`
  - `storefront/lib/api.ts`
  - `storefront/types/storefront.ts`
  - `storefront/public/robots.txt`, `file.svg`, `globe.svg`, `next.svg`, `vercel.svg`, `window.svg`
  - `storefront/.env.local.example`
- Confirmaciones:
  - Sin paginas reales /`productos/{slug}` ni /`categorias/{slug}`.
  - Sin consumo real de endpoints Storefront.
  - Sin `sitemap.xml` real.
  - Sin checkout, pagos, pedidos, delivery, Merchant Center ni stock reservado.
  - Sin cambios en backend, Angular, Flyway/DB, Docker, `.env` raiz, AWS/staging.
- Deudas no bloqueantes registradas:
  - 2 vulnerabilidades moderadas en `postcss`.
  - Warning Turbopack por multiples lockfiles.
  - README.md generico de `create-next-app`.
  - SVGs default en `storefront/public/`.
- Siguiente paso: Fase 2F Public SEO Catalog MVP en Plan Mode.

### Cierre Fase 2F.2 Componentes base Next.js + Tailwind

- Tipo: implementacion funcional de componentes visuales + cierre documental QA.
- Commits incluidos:
  - `dd8f1a3 feat(storefront): add layout components with InkToy branding` (2F.2A + 2F.2B)
  - `1a55ec0 feat(storefront): add catalog visual components` (2F.2C)
- Alcance real implementado:
  - 2F.2A: Foundations visuales + UI base (Button, Badge, Chip, Breadcrumbs, SectionHeading, ProductImageFrame, Accordion).
  - 2F.2B: Layout (StorefrontHeader, StorefrontFooter, BottomNavigation) con logo InkToy real.
  - 2F.2C: Catalogo visual (ProductCard, CategoryCard, EmptyState, StickyProductCTA) + preview tecnico en `/`.
- Validaciones:
  - `npm run build`: OK (compiled successfully, 0 errors).
  - `npm run lint`: OK (0 warnings).
  - `npx tsc --noEmit`: OK (0 errors).
- Exclusiones confirmadas:
  - No se implementaron paginas reales `/productos`, `/productos/[slug]`, `/categorias`, `/categorias/[slug]`.
  - No se consumio API real.
  - No se implemento `sitemap.xml` real.
  - No se implemento checkout, pagos, pedidos, delivery, Merchant Center, login, perfil ni admin.
  - No se toco backend, Angular, Flyway/DB, Docker, `.env` raiz, secretos, dependencias ni AWS/staging.
- Deudas no bloqueantes registradas:
  - Logo puede requerir ajuste fino en paginas reales.
  - Placeholders visuales no son assets finales.
  - Paginas reales con BottomNavigation deben reservar padding inferior.
  - Chips requieren scroll horizontal controlado.
  - Imagenes reales pendientes.
  - StickyProductCTA implementado pero no montado en preview.
  - Warning Turbopack por multiples lockfiles.
  - ProductImageFrame/next/image requerira configuracion de patrones remotos.
  - Preview en `/` debe ser reemplazado por Home real.
- Archivos documentales actualizados en cierre 2F.2D:
  - `docs/ecommerce/STOREFRONT_COMPONENTS_SYSTEM_2F2.md` (creado)
  - `docs/qa/PHASE2F2_STOREFRONT_COMPONENTS_QA_CHECKLIST.md` (creado)
  - `docs/ecommerce/ECOMMERCE_ROADMAP.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`
  - `docs/ecommerce/STOREFRONT_PUBLIC_SEO_CATALOG_MVP_PLAN.md`
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`

### Inicio Fase 2F.0 Public SEO Catalog MVP Planning

- Tipo: documentacion y planificacion.
- Alcance: definir subfases 2F.0 a 2F.5, limpiar deuda documental heredada y ubicar Google Stitch como herramienta de diseno visual.
- Archivos creados:
  - `docs/ecommerce/STOREFRONT_PUBLIC_SEO_CATALOG_MVP_PLAN.md`
  - `docs/qa/PHASE2F_PUBLIC_SEO_CATALOG_QA_CHECKLIST.md`
- Archivos actualizados:
  - `docs/ecommerce/ECOMMERCE_ROADMAP.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`
  - `docs/ecommerce/STOREFRONT_SEO_FIRST_STRATEGY.md`
  - `docs/qa/PHASE2E_STOREFRONT_MVP_SHELL_QA_CHECKLIST.md`
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`
- Decisiones documentales:
  - Fase 2F dividida en 6 subfases: 2F.0 planificacion, 2F.1 Google Stitch, 2F.2 componentes base, 2F.3 integracion API, 2F.4 SEO tecnico, 2F.5 QA cierre.
  - Google Stitch es herramienta de diseno visual en 2F.1, no generador de codigo final.
  - Entregables de Google Stitch: home, productos, categorias, layout, componentes, paleta, responsive, estados vacios/error.
  - Antes de codificar se deben convertir disenos en design tokens, componentes Tailwind, breakpoints, jerarquia semantica, reglas de imagenes, accesibilidad, Core Web Vitals, SEO metadata, canonical y noindex.
  - Rutas objetivo: `/productos`, `/productos/{slug}`, `/categorias`, `/categorias/{slug}`.
  - Estrategia server-side fetch por defecto.
  - Proteccion noindex en desarrollo mediante `robots.txt`, layout metadata y flag env.
- Restricciones vigentes:
  - No paginas reales, no consumo real de API, no checkout, no pagos, no pedidos.
  - No sitemap.xml real, no marcas publicas, no filtros avanzados.
  - No AWS/staging, no Docker raiz, no .env raiz.
  - No cambios backend, Angular, Flyway/DB.
- Deudas no bloqueantes persisten:
  - 2 vulnerabilidades moderadas en `postcss`.
  - Warning Turbopack por multiples lockfiles.
  - README.md generico.
  - SVGs default en `public/`.
- Siguiente paso esperado: aprobar Fase 2F.1 Diseno visual con Google Stitch antes de tocar componentes o paginas reales.

### Aprobacion Visual Fase 2F.1 - Catalogo Creativo Profesional

- Tipo: documentacion y aprobacion visual.
- Alcance: registrar decisiones de diseno aprobadas para el sistema "Catalogo Creativo Profesional" de la Storefront publica.
- Archivos creados:
  - `docs/ecommerce/STOREFRONT_VISUAL_APPROVAL_2F1.md`
  - `docs/qa/PHASE2F1_VISUAL_APPROVAL_QA_CHECKLIST.md`
- Archivos actualizados:
  - `docs/ecommerce/ECOMMERCE_ROADMAP.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`
  - `docs/ecommerce/STOREFRONT_PUBLIC_SEO_CATALOG_MVP_PLAN.md`
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`
- Decisiones visuales aprobadas:
  - Direccion visual: "Catalogo Creativo Profesional".
  - Logo: usar siempre logo real de InkToy.
  - Paleta: Azul `#0A2540`, Amarillo `#FFD166`, Rojo `#EF476F`, blanco y grises suaves.
  - Tipografias: Fraunces (titulos), DM Sans (cuerpo/UI).
  - Estilo: mobile-first, SEO-first, limpio, profesional, comercial, accesible. Bordes 8px, sombras suaves, sin efectos pesados.
  - Navegacion MVP: Inicio, Categorias, Buscar, Tiendas.
  - CTAs: "Ver detalle", "Ver categoria", "Consultar en tienda".
  - Badges: Disponible, Agotado, Disponible en tienda.
- Componentes visuales definidos: StorefrontHeader, StorefrontFooter, BottomNavigation, Button, Badge, Chip, ProductCard, CategoryCard, EmptyState, ProductImageFrame, Accordion, StickyProductCTA, Breadcrumbs, SectionHeading.
- Ajustes menores registrados: sticky CTA safe area, chips scroll horizontal, productos relacionados opcionales, noindex/robots durante desarrollo, next/image con proporciones estables, H1 unico, breadcrumbs semanticos.
- Restricciones vigentes: sin checkout, carrito, pagos, pedidos, login, perfil, admin, ERP interno, Merchant Center.
- Siguiente paso esperado: Fase 2F.2 Componentes base Next.js + Tailwind.

### Cierre Fase 2G.1 Publicacion de producto operativo a perfil ecommerce

- Tipo: implementacion backend funcional.
- Commit: `f766397 feat(ecommerce): add create online profile from product`.
- Alcance real implementado:
  - `POST /api/v1/ecommerce-admin/products/{id}/online-profile` — crea perfil online DRAFT desde producto ERP/POS existente.
  - Validacion de existencia del producto, estado DRAFT inicial, proteccion RBAC ADMIN.
- Tests: `EcommerceAdminProfilesIntegrationTest` 11 tests, 0 failures, BUILD SUCCESS.
- Exclusiones confirmadas:
  - No se toco frontend Angular, Flyway/DB, Docker, `.env` raiz, secretos, dependencias, POS, ventas, caja, facturacion ni inventario.
  - No se implemento checkout, pagos, pedidos, delivery, Merchant Center, login cliente, perfil cliente ni panel publico.
- QA: tests de integracion aprobados (11/11, BUILD SUCCESS).
- Siguiente paso: Fase 2G.2 Smoke Test Real de Producto Publicado → Storefront.

### Cierre Fase 2G.2 Smoke Test Real de Producto Publicado → Storefront

- Tipo: validacion end-to-end + cierre documental QA.
- Producto de prueba: ProductId 5839, Slug `producto-smoke-test-2g2-1780622524`, Precio S/ 25.90, Estado PUBLISHED.
- Flujo validado:
  1. Login `admin@erp.local` → token JWT.
  2. Creacion categoria/unidad/producto operativo.
  3. `POST /api/v1/ecommerce-admin/products/5839/online-profile` → 201 DRAFT.
  4. PUT perfil (slug, nombre, descripcion, categoria, marca) → 200.
  5. PUT SEO (title, description, canonical, INDEX_FOLLOW, indexable=true) → 200.
  6. PUT asset principal (URL externa) → 200.
  7. Validacion publicacion → publishable=true.
  8. `POST /api/v1/ecommerce-admin/products/5839/publish` → 200 PUBLISHED.
  9. Storefront `/productos/producto-smoke-test-2g2-1780622524` → 200 OK con contenido correcto.
- Storefront validado:
  - H1, precio PEN 25.90, descripcion, categoria/marca badges, breadcrumbs.
  - CTA "Consultar en tienda" presente.
  - Metadata SEO: noindex/nofollow, canonical, OG tags.
  - Header/Footer/BottomNavigation/StickyProductCTA renderizados.
  - Sin carrito, checkout, "Comprar", login, perfil cliente.
- Casos negativos validados: 404 slug inexistente, 404 DRAFT, 409 duplicado, 403 SUPERVISOR.
- Backend Docker requirio rebuild para incluir codigo 2G.1.
- Configuracion local: `storefront/.env.local` con `STOREFRONT_API_BASE_URL=http://localhost:8080`, `STOREFRONT_INDEXING_ENABLED=false` (ignorado por git).
- Deudas no bloqueantes:
  - Asset externo no renderiza (getSafeImageSrc solo acepta paths relativos).
  - Disponibilidad "No disponible temporalmente" por falta de stock operativo.
- Exclusiones confirmadas:
  - No se toco codigo funcional durante fase documental 2G.2D.
  - No se toco frontend Angular, Flyway/DB, Docker, `.env` raiz, AWS/staging.
  - No se implemento checkout, carrito, pagos, pedidos, login cliente, perfil cliente, Merchant Center.
- Archivos documentales actualizados en cierre 2G.2D:
  - `docs/qa/PHASE2G2_PUBLISHED_PRODUCT_SMOKE_TEST.md` (creado)
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`
  - `docs/qa/REGRESSION_CHECKLIST.md`
  - `docs/ecommerce/ECOMMERCE_ROADMAP.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`
- Siguiente paso esperado: Fase 2G.3A — Indicador de perfil online en Productos (Angular frontend).
- NOTA: `/productos/[slug]` ya fue implementada en 2F.3B y validada exitosamente en 2G.2. No requiere nueva implementacion.

### Cierre Fase 2H.5D QA Detalle de Perfil Online

- Tipo: cierre documental QA de UX administrativa Angular-only.
- Fase funcional base: 2H.5C-FIX.
- Commit funcional: `fcf6017 feat(ecommerce-admin): refine online profile detail workflow`.
- Pantalla: `Catalogo online > Perfiles online > Detalle de Perfil online`.
- Archivo funcional validado: `frontend/src/app/features/ecommerce-admin/online-profile-detail-page.component.ts`.
- Alcance cerrado:
  - Tabs operativos Contenido, SEO, Imagen y Precio.
  - Checklist lateral clicable.
  - Boton `Ir al primer pendiente`.
  - Panel `Requisitos para publicar` como guia operativa con resumen, pendientes primero y completados colapsados/discretos.
  - Ajustes de copy, paleta, tipografia y jerarquia visual.
- Validaciones:
  - `npm run build`: OK.
  - Smoke UI Docker/headless: OK.
  - Desktop/tablet/mobile: OK.
  - Caso con pendientes y caso sin pendientes: OK.
  - Sin errores JS capturados.
- Documentacion creada: `docs/qa/PHASE2_2H5D_ONLINE_PROFILE_DETAIL_QA.md`.
- Exclusiones confirmadas: sin backend, endpoints, DTOs, servicios, Storefront, Flyway/DB, Docker, `.env`, secretos, reglas de publicacion, payloads ni contratos.

### Cierre POS Search Feedback And E2E Runtime Polish

- Tipo: polish frontend POS + cierre QA/E2E.
- Commit objetivo: `fix(pos): improve search feedback and e2e runtime`.
- Alcance real documentado:
  - Búsqueda y resultados POS refinados.
  - Mensaje de sin stock con nombre principal y SKU/código como detalle.
  - Empty state de resultados compacto con helper desktop en una línea cuando hay ancho.
  - Carrito con `Carrito vacío` y helper E2E alineado.
  - Runtime E2E aislado en `127.0.0.1:4201` sin reutilización de servidor para evitar estado stale.
- Validaciones:
  - `npm run build`: PASS.
  - `E2E_BASE_URL=http://127.0.0.1:4201 npm run e2e:no-write`: PASS, 3 tests.
  - `E2E_BASE_URL=http://127.0.0.1:4201 npm run e2e:no-write:headed`: PASS, 3 tests.
  - `git diff --check`: sin errores, solo advertencias LF -> CRLF.
- Confirmaciones:
  - No se toco backend, DB, Auth/JWT, guards, rutas funcionales, caja real, ventas transaccionales, stock real, comprobantes ni Storefront.

### Cierre POS Cart Density And Hierarchy Polish

- Tipo: polish frontend POS + cierre QA/E2E.
- Commit objetivo: `style(pos): polish cart density and hierarchy`.
- Alcance real documentado:
  - Panel `Carrito` mas compacto y legible.
  - Fila operativa con `Cant.`, `Dscto.`, `SUBTOTAL` y `Quitar` alineada en panel y modal.
  - Modal `Carrito completo` alineado al patron visual del panel.
  - Microajuste final para corregir el desfase vertical entre `SUBTOTAL` y `Quitar` eliminando compensaciones manuales.
- Validaciones:
  - `npm run build`: PASS.
  - `E2E_BASE_URL=http://127.0.0.1:4201 npm run e2e:no-write`: PASS.
  - `E2E_BASE_URL=http://127.0.0.1:4201 npm run e2e:no-write:headed`: PASS.
  - `git diff --check`: sin errores, solo advertencias LF -> CRLF.
- Confirmaciones:
  - No se toco backend, DB, Auth/JWT, guards, rutas funcionales, caja real, ventas transaccionales, stock real, comprobantes, layout global, sidebar ni Storefront.
  - No se toco la logica funcional del carrito ni el flujo de cobro.

### Cierre POS Checkout Modal UX Polish

- Tipo: polish frontend POS + cierre QA/E2E.
- Commit objetivo: `style(pos): polish checkout modal UX`.
- Alcance real documentado:
  - Modal `Cobrar venta` mas ancho y en 2 columnas.
  - Header compacto con resumen de items/total y accion `Cerrar` discreta.
  - Eliminacion del texto decorativo `Checkout de cobro`.
  - Validacion progresiva para Factura sin errores prematuros ni duplicados.
  - Actualizacion del contrato E2E para validar elementos operativos reales.
- Validaciones:
  - `npm run build`: PASS.
  - `E2E_BASE_URL=http://127.0.0.1:4201 npm run e2e:no-write`: PASS.
  - `E2E_BASE_URL=http://127.0.0.1:4201 npm run e2e:no-write:headed`: PASS.
  - `git diff --check`: sin errores, solo advertencias LF -> CRLF.
- Confirmaciones:
  - No se toco backend, DB, Auth/JWT, guards, rutas funcionales, caja real, ventas transaccionales, stock real, comprobantes reales, sidebar, layout global ni Storefront.
  - No se toco la logica funcional critica del cobro.

### Cierre Fase 2S.2A Catalogo Publico Navegable Minimo

- Tipo: implementacion funcional Storefront Next.js + cierre documental QA.
- Alcance: primeras paginas publicas navegables del Storefront usando contratos publicos existentes y componentes Stitch ya implementados.
- Archivos creados:
  - `storefront/app/productos/page.tsx` — Listado publico de productos.
  - `storefront/app/categorias/page.tsx` — Listado publico de categorias.
- Microajustes aplicados (2S.2A-FIX):
  - Copy comercial/orientado al cliente en ambas paginas.
  - Eliminados textos tecnicos orientados al ERP/POS.
  - `/categorias` muestra "Detalle proximamente" en lugar de CTA enganoso con href="#".
- Componentes reutilizados: ProductCard, CategoryCard (adaptado), EmptyState, StorefrontHeader, StorefrontFooter, BottomNavigation, Breadcrumbs, SectionHeading.
- API client: `getStorefrontProducts()`, `getStorefrontCategories()` consumiendo `/api/v1/storefront/catalog/products` y `/api/v1/storefront/catalog/categories`.
- Validaciones:
  - `npm run build`: OK.
  - `npm run lint`: OK.
  - `npx tsc --noEmit`: OK.
  - `git diff --check`: OK.
- Smoke HTTP:
  - `/productos`: 200 OK.
  - `/categorias`: 200 OK.
  - `/productos/{slug}`: 200 OK (sin cambios).
  - `/categorias/[slug]`: 404 esperado.
  - `/buscar`: 404 esperado.
- Confirmaciones:
  - Sin llamadas a `/api/v1/ecommerce-admin`.
  - robots/noindex activos.
  - Server Components.
  - Consumo exclusivo de `/api/v1/storefront/**`.
  - Mobile-first responsive.
- Exclusiones confirmadas:
  - Sin Home real, buscador, filtros, ordenamiento, paginacion UI avanzada.
  - Sin `/categorias/[slug]`.
  - Sin carrito, checkout, pagos, pedidos, login cliente, Merchant Center.
  - Sin sitemap XML, imagenes externas, remotePatterns.
  - Sin cambios en backend, Angular, ecommerce-admin, contratos, DTOs, Flyway/DB, Docker, `.env`, secretos, seguridad, endpoints, `/productos/[slug]`.
- Documentacion creada: `docs/qa/PHASE2S2A_STOREFRONT_NAVIGABLE_CATALOG_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: fase visual de alineacion Storefront mobile-first basada en disenos Stitch.

### Cierre Fase 2S.2B-A Alineacion Visual Storefront Mobile-First de Listados

- Tipo: ajustes visuales Storefront Next.js + cierre documental QA.
- Alcance: alineacion visual de `/productos` y `/categorias` con disenos Stitch mobile-first, sin agregar funcionalidades nuevas.
- Archivos modificados:
  - `storefront/app/productos/page.tsx` — Grid mobile-first de 2 columnas.
  - `storefront/app/categorias/page.tsx` — Cards tipo fila comerciales.
  - `storefront/components/catalog/product-card.tsx` — Card mas compacta.
  - `storefront/components/ui/product-image-frame.tsx` — Fallback mas de marca.
- Cambios visuales:
  - `/productos`: grid `grid-cols-2 sm:grid-cols-3 lg:grid-cols-4`, espaciado compacto.
  - `ProductCard`: menos padding, textos mas pequenos en mobile, nombre limitado a 2 lineas, boton "Ver detalle" con `size="sm"`.
  - `ProductImageFrame`: fallback "Imagen InkToy proximamente" con gradiente y sombra.
  - `/categorias`: cards tipo fila con bloque visual lateral, nombre destacado, descripcion con limite visual, estado discreto "Detalle proximamente", sin CTA falsa.
- Validaciones:
  - `npm run build`: OK.
  - `npm run lint`: OK.
  - `npx tsc --noEmit`: OK.
  - `git diff --check`: OK.
- Smoke HTTP:
  - `/productos`: 200 OK (grid 2 columnas mobile).
  - `/categorias`: 200 OK (sin CTA falsa).
  - `/productos/{slug}`: 200 OK (sin cambios).
  - `/categorias/[slug]`: 404 esperado.
  - `/buscar`: 404 esperado.
- Confirmaciones:
  - Sin llamadas a `/api/v1/ecommerce-admin`.
  - robots/noindex activos.
  - Server Components.
  - Consumo exclusivo de `/api/v1/storefront/**`.
  - Mobile-first responsive.
- Exclusiones confirmadas:
  - Sin Home real, buscador, filtros, ordenamiento, paginacion UI avanzada.
  - Sin `/categorias/[slug]`.
  - Sin carrito, checkout, pagos, pedidos, login cliente, Merchant Center.
  - Sin sitemap XML, imagenes externas, remotePatterns, galeria real, productos relacionados.
  - Sin cambios en backend, Angular, ecommerce-admin, contratos, DTOs, Flyway/DB, Docker, `.env`, secretos, seguridad, endpoints, `/productos/[slug]`, `globals.css`.
- Documentacion creada: `docs/qa/PHASE2S2B_A_STOREFRONT_VISUAL_ALIGNMENT_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: discovery separado para categoria publica `/categorias/[slug]` y productos por categoria.

### Cierre Fase 2S.3A Categoria Publica /categorias/[slug] con Productos por Categoria

- Tipo: implementacion funcional backend + Storefront + cierre documental QA.
- Alcance: extender contrato publico con `categorySlug` opcional y crear pagina `/categorias/[slug]` con productos reales filtrados.
- Backend:
  - `GET /api/v1/storefront/catalog/products` acepta `categorySlug` opcional.
  - Filtro server-side por categoria online activa.
  - Sin cambios en DTOs publicos ni endpoint duplicado.
  - Tests nuevos: filtro por categoria, slug inexistente, categoria inactiva.
- Storefront:
  - `storefront/lib/api.ts`: `getStorefrontProducts()` acepta `categorySlug`.
  - `storefront/app/categorias/[slug]/page.tsx`: pagina dinamica con metadata SEO.
  - `storefront/app/categorias/page.tsx`: enlaces a `/categorias/{slug}`.
- Validaciones:
  - Tests backend focalizados: 43 tests, 0 failures, BUILD SUCCESS.
  - `npm run build`: OK.
  - `npm run lint`: OK.
  - `npx tsc --noEmit`: OK.
  - `git diff --check`: OK.
- Smoke HTTP:
  - `/categorias/{slug-con-productos}`: 200 OK.
  - `/categorias/{slug-inexistente}`: 404 OK.
  - `/productos`: 200 OK (sin cambios).
  - `/productos/{slug}`: 200 OK (sin cambios).
  - `/buscar`: 404 OK (esperado).
- Confirmaciones:
  - Sin llamadas a `/api/v1/ecommerce-admin`.
  - robots/noindex activos.
  - Server Components.
  - Consumo exclusivo de `/api/v1/storefront/**`.
- Exclusiones confirmadas:
  - Sin Home real, buscador, filtros UI, carrito, checkout, pagos, pedidos, login cliente, Merchant Center.
  - Sin sitemap XML, imagenes externas, remotePatterns, productos relacionados, marcas publicas.
  - Sin cambios en Angular, ecommerce-admin, Flyway/DB, Docker, `.env`, secretos, seguridad, `/productos/[slug]`, `globals.css`, DTOs publicos.
  - Sin client-side filtering ni endpoints duplicados.
- Riesgo de despliegue: Storefront nuevo debe desplegarse junto con backend nuevo.
- Documentacion creada: `docs/qa/PHASE2S3A_PUBLIC_CATEGORY_PRODUCTS_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: discovery de Home real SEO-first.

### Cierre Fase 2S.4A Home real SEO-first Storefront

- Tipo: implementacion funcional Storefront + cierre documental QA.
- Alcance: reemplazar el preview/mock de `storefront/app/page.tsx` por una Home real MVP SEO-first.
- Datos publicos consumidos:
  - categorias publicas con `getStorefrontCategories({ page: 0, size: 6 })`;
  - productos publicos con `getStorefrontProducts({ page: 0, size: 8 })`.
- Secciones implementadas:
  - hero comercial real;
  - categorias reales enlazadas a `/categorias/{slug}`;
  - productos reales enlazados a `/productos/{slug}`;
  - bloque simple de confianza/beneficios;
  - header/footer/bottom navigation existentes.
- Confirmaciones:
  - sin mocks funcionales;
  - sin textos de preview tecnico;
  - sin `href="#"`;
  - sin funciones falsas;
  - sin buscador, filtros, carrito, checkout, pagos, login, pedidos, promociones ni banners administrables.
- Validaciones:
  - `npm run build`: OK.
  - `npm run lint`: OK.
  - `npx tsc --noEmit`: OK.
  - `git diff --check`: OK.
- Smoke HTTP:
  - `/`: 200 OK.
  - `/productos`: 200 OK.
  - `/categorias`: 200 OK.
  - `/buscar`: 404 OK (esperado).
- Confirmaciones tecnicas:
  - no hay llamadas nuevas a `/api/v1/ecommerce-admin`;
  - robots/noindex activos;
  - Server Components;
  - consumo exclusivo de `/api/v1/storefront/**`.
- Exclusiones confirmadas:
  - sin backend nuevo;
  - sin contratos/DTOs/endpoints nuevos;
  - sin sitemap XML;
  - sin `remotePatterns`;
  - sin imagenes externas nuevas;
  - sin cambios en Angular/ecommerce-admin/Flyway/DB/Docker/seguridad.
- Riesgo SEO: Home real aun depende del volumen real del catalogo para no verse pobre o duplicada.
- Documentacion creada: `docs/qa/PHASE2S4A_STOREFRONT_HOME_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: discovery de SEO tecnico de publicacion.

### Inicio Fase 2E.0 Storefront MVP Shell Planning

- Tipo: documentacion tecnica de planificacion, sin implementacion funcional.
- Objetivo: cerrar el stack tecnico, la estructura y la configuracion base del futuro shell Next.js en `storefront/`.
- Archivos creados:
  - `docs/adr/ecommerce/ECOM-ADR-021-storefront-tech-stack.md`
  - `docs/ecommerce/STOREFRONT_MVP_SHELL_PLAN.md`
  - `docs/qa/PHASE2E_STOREFRONT_MVP_SHELL_QA_CHECKLIST.md`
- Archivos actualizados:
  - `docs/ecommerce/ECOMMERCE_ROADMAP.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`
- Decisiones tecnicas cerradas:
  - Next.js 16 como version objetivo estable/LTS.
  - App Router obligatorio.
  - TypeScript obligatorio.
  - npm como package manager.
  - Tailwind CSS como base visual inicial.
  - `storefront/` definida como carpeta raiz futura; `frontend/` Angular queda solo para ERP/POS interno.
  - `.env.local.example` como plantilla commiteable; `.env.local` real ignorado.
  - No usar `NEXT_PUBLIC_` para secretos ni URLs internas sensibles.
  - Wrapper API server-side por defecto.
  - `robots.txt` futuro bloquea crawlers durante desarrollo.
  - Paginas reales y `sitemap.xml` quedan para fase posterior.
- Restricciones: no crear `storefront/`, no instalar Next.js, no instalar dependencias, no crear paginas reales, no consumir endpoints reales, no `sitemap.xml` real, no robots productivo, no checkout/pagos/pedidos/stock reservado/delivery/Merchant Center, no AWS/staging, no Docker, no `.env` raiz, no backend funcional, no Angular, no Flyway/DB.
- No hacer commit ni push en esta fase sin instruccion explicita.

### Inicio Fase 2D Storefront Architecture Decision & SEO Delivery Plan

- Tipo: documentacion y arquitectura, sin implementacion funcional.
- Objetivo: cerrar la decision de arquitectura de entrega para la futura Storefront publica SEO-first con Next.js, SSG/ISR, rutas publicas, sitemap/robots/canonical y limites de alcance.
- Archivos creados:
  - `docs/adr/ecommerce/ECOM-ADR-020-storefront-nextjs-delivery-architecture.md`
  - `docs/ecommerce/STOREFRONT_NEXTJS_DELIVERY_PLAN.md`
  - `docs/qa/PHASE2D_STOREFRONT_ARCHITECTURE_QA_CHECKLIST.md`
- Archivos actualizados:
  - `docs/ecommerce/ECOMMERCE_ROADMAP.md`
  - `docs/ecommerce/ECOMMERCE_BACKLOG.md`
  - `docs/ecommerce/STOREFRONT_SEO_FIRST_STRATEGY.md`
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`
- Decisiones documentales cerradas:
  - Next.js sera la futura Storefront publica SEO-first.
  - Angular `frontend/` queda solo para ERP/POS interno.
  - `storefront/` queda como ubicacion futura recomendada, sin crearse en Fase 2D.
  - Storefront API sigue dentro del monolito Spring Boot por ahora y extraction-ready.
  - Rutas objetivo: `/productos/{slug}` y `/categorias/{slug}`.
  - `/marcas/{slug}` queda diferido.
  - SSG/ISR sera la estrategia principal para productos y categorias.
  - SSR queda reservado para casos realmente necesarios.
  - `sitemap.xml` futuro sera generado por Next.js usando `GET /api/v1/storefront/seo/sitemap`.
  - `robots.txt` futuro sera generado/controlado por Storefront.
  - Canonical debe derivar de `canonicalPath` o regla backend/contractual aprobada.
  - Staging sera no indexable por defecto.
- Restricciones: no crear Next.js, no crear `storefront/`, no instalar dependencias, no tocar Angular, backend funcional, Flyway/DB, Docker, `.env`, secretos, AWS/staging, POS, ventas, caja, facturacion, inventario, checkout, pagos, delivery, Merchant Center, pedidos online ni stock reservado.
- No hacer commit ni push en esta fase sin instruccion explicita.

### Decisiones aprobadas para Fase 1

- Producto sin marca: no usar texto libre; permitir solo marca formal o regla explicita auditada tipo `Sin marca`/`Generico`.
- Categoria online: obligatoria para publicar; no obligatoria para perfiles online en `DRAFT`.
- Asset formal: el perfil online puede existir en `DRAFT` sin asset, pero la publicacion debe bloquearse hasta tener imagen principal con alt text y derechos confirmados.
- Namespace administrativo: `/api/v1/ecommerce-admin/...` para administracion interna, separado de la Storefront API publica.
- Permisos iniciales: `ADMIN` crea, edita, publica y despublica; `SUPERVISOR` solo lectura/revision al inicio.
- Flyway: no tocar en Fase 1A; Fase 1B futura debe ser aditiva, de bajo riesgo y aprobada explicitamente.
- Categoria SEO: usar categoria online separada para ecommerce; no reutilizar directamente la categoria interna como categoria publica SEO.
- Slugs: bloquear cambios de slug en productos ya publicados mientras no exista historial de slugs/redirecciones.

## Reglas de control de cambios

1. Trabajar por cambios pequenos, verificables y reversibles.
2. No mezclar deudas tecnicas distintas en una sola intervencion.
3. No mezclar backend/frontend cuando el requerimiento no lo exige.
4. No mezclar cambios funcionales con cambios cosmeticos sin acuerdo previo.
5. Mantener foco en alcance explicitamente solicitado.
6. En fases documentales, no introducir cambios de codigo funcional, migraciones, endpoints ni configuracion de despliegue.
7. En POS, documentar cambios de persistencia frontend, validacion de almacén y ajustes visuales de búsqueda/botones como nota operativa breve cuando impacten la experiencia de caja.
8. En POS, registrar como mejora UX el reemplazo de confirm nativo por modal propio al cobrar, sin alterar la logica transaccional.
9. En Inventario, documentar mejoras UX de Ajustes de stock cuando incorporen autocomplete server-side, layout estable, confirmacion propia y reset limpio post-success sin tocar backend.
10. En Catalogo, documentar cambios de Productos cuando la busqueda multi-token, filtros reorganizados y tabla compacta mejoren la experiencia sin cambiar endpoints.
11. En Inventario, documentar la fase 1 del autocomplete compartido cuando se cree `ProductAutocompleteComponent` y se migre primero solo Transferencias, dejando Stock/Stock inicial/Ajustes para fases posteriores.
12. En Inventario/Kardex, documentar cambios de auditoria cuando el endpoint se enriquezca con nombres operativos, el frontend use paginacion server-side, un solo Limpiar y tabla alineada sin tocar el contrato base `/api/v1/inventory/kardex`.
13. En Inventario, documentar la consolidacion del autocomplete compartido cuando `Stock` use `filterMode=true`, `disabled` reactivo y limpieza visual final sin textos redundantes bajo Producto.
14. En Compras, documentar el rediseño UX/UI de Proveedores cuando la pantalla pase a tabla principal con drawer/modal local para crear/editar y confirmaciones del sistema para estados.
15. En Compras, documentar el rediseño completo de Órdenes de compra en 5 fases cuando el flujo pase de listado -> nueva -> edicion -> detalle -> recepcion con tablas operativas, ProductAutocompleteComponent, sanitizacion de cantidades/costos, ConfirmDialogService y formateo local Intl sin tocar backend, endpoints ni contratos.
16. En Cotizaciones, documentar el rediseño completo en 5 fases cuando el flujo pase de listado -> nueva -> edicion -> detalle -> conversion con tabla compacta, ProductAutocompleteComponent, `syncSelectedToInput` opt-in en edicion, sanitizacion de cantidades/descuentos, ConfirmDialogService y formateo local Intl sin tocar backend, endpoints ni contratos.
17. En Facturacion, documentar la mejora empresarial del Detalle de comprobante electronico cuando se muestren nombre real + SKU + codigo de barras en la tabla de items, historial descendente, XML colapsable y cards key-value, sin ProductService lookup frontend, sin DB/Flyway, sin cambios de endpoints ni POS.
18. En Facturacion, documentar el rediseño empresarial de Emitir comprobante pendiente cuando la pantalla pase a header operativo sin MVP, cards key-value compactas, Tipo/Serie alineados con helper persistente, copy contextual por tipo, tabla de items con nombre real + SKU, montos PEN y sin ID tecnico visible, sin alterar reglas tributarias ni contratos.
19. En Facturacion, documentar hardening por ambiente cuando LOCAL/BETA sigan como simulacion controlada y PROD quede bloqueado para firma/envio sin proveedor tributario real ni firma XML real, evitando aceptaciones mock en produccion.
20. En Facturacion, documentar configuracion tributaria como consola por ambiente cuando se muestre estado LOCAL/BETA/PROD (perfil/series/readiness), validaciones operativas (RUC 11, ubigeo 6), advertencias preventivas perfil-serie y CTA a Series sin cambiar contratos backend.
21. En Facturacion, documentar correccion de layout shift en Configuracion tributaria cuando se aplique field-help persistente con altura reservada en RUC/Razon social, Ubigeo/Departamento y Provincia/Distrito para evitar desalineacion visual entre campos hermanos de la misma fila.
22. En Facturacion, documentar loading gate + loader neutral con delay en Configuracion tributaria cuando se elimine skeleton estructural con cuadros vacios y se implemente estado de carga con retardo de 280 ms: si la carga termina antes no se muestra nada intermedio; si tarda aparece loader compacto con texto operativo; sin formulario vacio, cards incompletas ni flash visual al presionar F5.
23. En Facturacion, documentar hardening de series y correlativos cuando se aplique: unica serie activa por documentType+environment (409 si duplica); currentNumber como proximo correlativo (bloquea si <= maxIssuedNumber); validacion defensiva en createFromSale() antes de crear documento/incrementar; migracion Flyway V16 con indice unico parcial active=true; runbook operativo para correccion manual de series inconsistentes (currentNumber = maxIssuedNumber + 1); riesgo residual de datos historicos inconsistentes documentado; sin modificacion automatica de datos; sin cambios en frontend/POS/endpoints publicos.
24. En Facturacion, registrar correccion operativa manual de serie historica inconsistente B001/LOCAL: tenia current_number=1 y max_issued=2 (inconsistente porque currentNumber es proximo correlativo a emitir y debe ser > maxIssuedNumber); se corrigio manualmente desde pantalla Series y correlativos a currentNumber=3; serie quedo INACTIVA; trazabilidad historica de comprobantes antiguos preservada; antes de reactivar serie historica validar que proximo correlativo sea mayor al ultimo emitido; no se modificaron datos automaticamente por script.
25. En Facturacion, documentar rediseño frontend de Series y numeracion tributaria: consola operativa empresarial con formulario cerrado por defecto, boton Nueva serie, modo edicion con contexto, Cancelar, Proximo correlativo + helper persistente, field-help anti-layout shift, filtros Tipo/Ambiente/Estado, separacion vigentes/historicas colapsables, confirmaciones activar/desactivar, chips LOCAL/BETA/PROD dark-tinted, badges sobrios, mensajes 409 operativos; sin cambios de backend/endpoints/contratos.
26. En Ventas, documentar integracion con comprobantes electronicos en 4 fases + refinamiento visual:
    - Fase 1 UX: Intl.NumberFormat/DateTimeFormat es-PE, saleNumber como identificador principal, "Total linea" -> "Importe", ConfirmDialogService en anulacion.
    - Fase 2A detalle: listBySaleId() sin fallback a list() global, bloque Comprobante electronico con CTA contextual Emitir/Ver, navegacion a /facturacion/emitir/:saleId y /facturacion/comprobantes/:id.
    - Fase 2B listado: endpoint no rompiente GET /api/v1/sales/list-items con read-model dedicado; evita N+1 con consulta batch de comprobantes por saleIds; GET /api/v1/sales intacto; columna Comprobante con numero/estado/ambiente o Pendiente/Sin comprobante.
    - Fase 2C proteccion de anulacion: backend bloquea anulacion si comprobante en DRAFT/GENERATED/SIGNED/SENT/ACCEPTED; permite sin comprobante o REJECTED/ERROR/CANCELLED; validacion antes de revertir stock; HTTP 409 con mensaje operativo; frontend advertencia preventiva y manejo 409 claro.
    - Refinamiento visual: chips sobrios dark-tinted con borde tenue; Pendiente neutral; bloque detalle horizontal compacto 4 columnas con labels arriba/valores debajo; copy reducido; sin consultas nuevas ni N+1; sin cambios backend/endpoints.
    - Decision de politica: bloquear anulacion para DRAFT/GENERATED/SIGNED/SENT/ACCEPTED; permitir sin comprobante, REJECTED, ERROR, CANCELLED.
    - Caja UX.1 y UX.2A: caja reorganizada como consola operativa frontend-only; formatos Intl es-PE; OPEN/CLOSED traducidos; badge superior con visibilidad intermedia; resumen principal con Caja #id; ID interno y UUID tecnico movidos a Datos tecnicos colapsable; apertura solo cuando no hay caja abierta; cierre con ConfirmDialogService; consulta por ID como bloque secundario colapsable; sesion cerrada se conserva visible; no se toco backend ni contratos.
    - Riesgo mitigado: evitar revertir stock/caja/pagos con comprobante electronico activo; evitar inconsistencias entre venta y comprobante; evitar N+1 en listado.
    - Restricciones: no se toco DB/Flyway; no se cambio endpoint existente /api/v1/sales; se agrego endpoint no rompiente /api/v1/sales/list-items; no se implemento nota de credito/anulacion tributaria todavia.

## Runbook operativo - Series inconsistentes

1. Identificar series con current_number <= max_issued_number:
   `SELECT id, document_type, series, environment, current_number, max_issued_number FROM billing_series WHERE current_number <= max_issued_number AND active = TRUE;`
2. Para cada serie inconsistente, corregir manualmente a max_issued_number + 1:
   `UPDATE billing_series SET current_number = max_issued_number + 1, updated_at = NOW() WHERE id = <series_id>;`
3. Validar que current_number > max_issued_number tras la correccion.
4. No modificar datos automaticamente sin aprobacion explicita del responsable.
5. Validar antes de usar en POS o emision pendiente que la serie este consistente.
6. Riesgo residual: datos historicos inconsistentes deben sanearse controladamente; la emision bloquea hasta correccion.

## Tipos de commit sugeridos (cuando se autorice commit)

- fix:
- feat:
- style:
- docs:
- test:
- chore:

Nota: esta guia define tipos recomendados, pero ningun agente debe commitear automaticamente.

## Flujo obligatorio antes de implementar

1. Revisar estado git:
   - git status
2. Leer contexto vigente:
   - README
   - docs/ai/\*
   - docs/qa relevantes
   - docs/adr relevantes
3. Proponer plan breve con alcance y riesgos.
4. Implementar solo el alcance limitado acordado.
5. Validar segun matriz de comandos/documentacion.
6. Reportar resultado con evidencia y riesgos residuales.

## Reglas de rollback

1. Cada cambio debe poder revertirse de forma aislada.
2. Evitar cambios masivos no atomicos.
3. Si se detecta regresion, priorizar rollback del bloque recien introducido.
4. No aplicar rollback destructivo global sin autorizacion explicita.

## Criterios para actualizar documentacion QA

Actualizar docs/qa cuando ocurra al menos uno de estos casos:

1. Cambio funcional en modulo o flujo de usuario.
2. Correccion de bug CRITICAL/HIGH/MEDIUM.
3. Ajuste de seguridad, permisos o rutas protegidas.
4. Cambio de comportamiento observable en Docker/runtime.
5. Nuevo protocolo operativo de validacion (ejemplo: anti-cache).

Nota operativa: cambios ecommerce deben actualizar plan/checklist de fase, matrices QA cuando haya endpoints/rutas reales, y mantener separacion entre endpoints administrativos internos y Storefront API publica.

Nota operativa: cambios de catalogo que agregan endpoints nuevos o reglas de reserva deben reflejarse tambien en matrices y decisiones antes de cerrar la tarea.
Nota operativa: cambios en Stock que alteren el filtro de Producto deben reflejar lookup/autocomplete, criterio de seleccion por `productId` y smoke minimo en matrices/checklist.
Nota operativa: cambios en Stock que adopten `filterMode` deben reflejarse en matrices/checklist con comportamiento de filtro editable, `Buscar` manual y sin acciones redundantes bajo el autocomplete.
Nota operativa: cambios en Proveedores que reorganicen crear/editar deben reflejar tabla principal, drawer/modal local, validacion visual estable y smoke minimo en matrices/checklist.
Nota operativa: cuando Unidades cierre acciones de frontend, reflejarlo en matrices y checklist sin abrir nuevos documentos.
Nota operativa: en Almacenes, registrar `PATCH /api/v1/warehouses/{id}/status` y la semantica de `DELETE` como alias de desactivacion en matrices y decisiones.

## Criterios para crear tag estable

Solo crear tag cuando se cumpla todo:

1. Build backend y frontend exitosos.
2. Docker Compose operativo (servicios arriba y saludables).
3. Smoke QA minimo por roles completado.
4. Sin hallazgos CRITICAL/HIGH abiertos.
5. Documentacion tecnica y QA actualizada.
6. Aprobacion explicita del responsable tecnico.

## Politica de seguridad operativa

1. No cargar datos reales sin autorizacion explicita.
2. No exponer credenciales reales.
3. No ejecutar comandos destructivos sobre git o base de datos sin aprobacion.
4. No hacer commit/push/tag automatico desde agentes.

### Cierre Fase 2S.5A Base SEO tecnica del Storefront

- Tipo: implementacion funcional Storefront + cierre documental QA.
- Alcance: preparar la base SEO tecnica sin activar indexacion.
- Archivos creados:
  - `storefront/lib/seo.ts`
  - `storefront/app/sitemap.ts`
  - `storefront/app/robots.ts`
  - `docs/qa/PHASE2S5A_STOREFRONT_TECHNICAL_SEO_QA.md`
- Archivos modificados:
  - `storefront/.env.local.example`
  - `storefront/app/layout.tsx`
  - `storefront/app/page.tsx`
  - `storefront/app/productos/page.tsx`
  - `storefront/app/categorias/page.tsx`
- Archivo eliminado:
  - `storefront/public/robots.txt`
- Decisiones tecnicas:
  - `app/robots.ts` queda como unica fuente efectiva de `/robots.txt`.
  - `STOREFRONT_PUBLIC_BASE_URL` se usa para canonicals y sitemap con fallback seguro a `http://localhost:3000`.
  - `app/sitemap.ts` consume `GET /api/v1/storefront/seo/sitemap` y transforma solo las entradas entregadas por backend.
  - Indexacion sigue bloqueada por defecto con `STOREFRONT_INDEXING_ENABLED=false`.
  - `layout.tsx` mantiene `index: false` y `follow: false` por defecto.
- Validaciones:
  - `npm run build`: OK.
  - `npm run lint`: OK.
  - `npx tsc --noEmit`: OK.
  - `git diff --check`: OK.
- Smoke:
  - `/`: 200.
  - `/productos`: 200.
  - `/categorias`: 200.
  - `/sitemap.xml`: 200.
  - `/robots.txt`: 200.
  - `/buscar`: 404 esperado.
- Exclusiones confirmadas:
  - sin backend, sin contratos, sin structured data, sin buscador, sin filtros, sin carrito, sin checkout, sin pagos, sin Merchant Center, sin `remotePatterns`, sin imagenes externas.
- Riesgos pendientes:
  - configurar dominio real en `STOREFRONT_PUBLIC_BASE_URL` antes de publicar;
  - limpiar datos de prueba antes de indexar;
  - activar indexacion solo en una fase posterior separada y controlada.

### Cierre Fase 2S.5C Storefront indexing readiness guardrails

- Tipo: implementacion funcional Storefront + cierre documental QA.
- Alcance: endurecer la decision de indexacion para evitar activacion accidental en entornos no preparados.
- Archivos creados:
  - `docs/qa/PHASE2S5C_STOREFRONT_INDEXING_GUARDRAILS_QA.md`
- Archivos modificados:
  - `storefront/lib/seo.ts`
  - `storefront/app/robots.ts`
  - `storefront/app/layout.tsx`
  - `storefront/app/productos/[slug]/page.tsx`
  - `storefront/app/categorias/[slug]/page.tsx`
  - `storefront/.env.local.example`
- Decisiones tecnicas:
  - `canStorefrontAllowIndexing()` centraliza la politica de indexacion.
  - `STOREFRONT_INDEXING_ENABLED=true` no basta: la base URL debe ser publicable.
  - `localhost`, `127.0.0.1`, `0.0.0.0` y dominios `example/test` quedan bloqueados.
  - `robots.ts` y metadata comparten la misma decision para evitar inconsistencias.
  - `layout.tsx` y las paginas dinamicas respetan el helper compartido.
- Confirmaciones:
  - indexacion sigue bloqueada por defecto;
  - localhost no puede quedar indexable aunque el flag sea true;
  - no se toco backend, Angular, ecommerce-admin, contratos, DTOs, endpoints, Flyway, Docker ni seguridad.
- Validaciones:
  - `npm run build`: OK.
  - `npm run lint`: OK.
  - `npx tsc --noEmit`: OK.
  - `git diff --check`: OK.
- Smoke:
  - `/`: 200.
  - `/productos`: 200.
  - `/categorias`: 200.
  - `/sitemap.xml`: 200.
  - `/robots.txt`: 200.
  - `/buscar`: 404 esperado.
- Exclusiones confirmadas:
  - sin backend, sin contratos, sin structured data, sin buscador, sin filtros, sin carrito, sin checkout, sin pagos, sin Merchant Center, sin `remotePatterns`.
- Riesgos pendientes:
  - limpiar datos smoke/test antes de publicar;
  - configurar dominio real en `STOREFRONT_PUBLIC_BASE_URL`;
  - mejorar contenido comercial real;
  - activar indexacion solo en fase posterior separada y controlada.

### Cierre Fase 2S.7A Bulk ecommerce online profile import/export MVP

- Tipo: implementacion funcional backend + frontend Angular + cierre documental QA.
- Alcance: flujo separado de importacion/exportacion masiva de Perfiles online ecommerce usando SKU como clave humana.
- Endpoints creados (ADMIN):
  - `GET /api/v1/ecommerce-admin/products/online-profiles/import/template`
  - `POST /api/v1/ecommerce-admin/products/online-profiles/import/preview`
  - `POST /api/v1/ecommerce-admin/products/online-profiles/import/confirm-file`
- Backend:
  - Resolver batch de SKU a productId (`ProductRepositoryPort.findBySkusIgnoreCase`).
  - Use case, service, workbook adapter, DTOs y controller dedicados.
  - Plantilla prellenada con productos ERP activos y perfiles no publicados.
  - Hojas de referencia: `online_categories`, `brands`, `instructions`.
- Frontend Angular:
  - Pantalla `/ecommerce-admin/perfiles/importar`.
  - Modelos y servicio en `ecommerce-admin`.
  - Link desde Perfiles online y navegacion lateral.
  - Microajustes UX: texto superior mas corto, boton Quitar archivo con limpieza completa, tabla con anchos estables/truncado, confirmacion previa con conteos.
- Reglas de negocio:
  - SKU inexistente/duplicado/producto inactivo se rechaza.
  - Perfil publicado se protege/rechaza.
  - No se crean productos ERP.
  - No se modifica stock, inventario, unidad, costo, precio ERP ni categoria ERP.
  - No se crean marcas/categorias online automaticamente.
  - No se publica desde Excel.
  - Nuevos perfiles quedan DRAFT.
  - `onlineName` y `slug` se autogeneran cuando corresponde.
  - Slugs con `test`, `smoke`, `demo`, `prueba` o `example` se rechazan.
  - Categoria online y marca se validan contra referencias existentes y activas.
- Validaciones:
  - `mvn -DskipTests compile`: OK.
  - Tests backend focalizados: 57 tests, 0 failures, BUILD SUCCESS.
  - `npm run build`: OK.
  - `git diff --check`: OK.
- Smoke: no ejecutado porque no hay servidor local activo en esta sesion.
- Exclusiones confirmadas:
  - Sin publicar desde Excel.
  - Sin bulk SEO/imagenes/ZIP/storage/CDN.
  - Sin crear productos ERP.
  - Sin modificar stock/inventario/unidad/costo/precio ERP/categoria ERP.
  - Sin Storefront/POS/carrito/checkout/pagos/Merchant Center/structured data/remotePatterns/imagenes externas.
- Riesgos pendientes:
  - Filtro por categoria ERP para plantilla fuera del MVP.
  - Sin script lint separado en frontend.
  - Sin smoke headless/e2e para esta pantalla.
- Documentacion creada: `docs/qa/PHASE2S7A_ONLINE_PROFILE_BULK_IMPORT_QA.md`.
- Documentacion actualizada: `docs/ai/CURRENT_STATUS.md`, `docs/ai/CHANGE_CONTROL.md`.
- Pendiente recomendado: 2S.8 — Discovery de gestion profesional de imagenes ecommerce.

### Cierre Fase 2S.8A Public image URL policy

- Tipo: hardening backend ecommerce admin + readiness/publicacion + microajuste Angular + QA documental.
- Alcance: politica de URL publica para `ProductAsset.assetUrl` usando el modelo actual de assets ecommerce.
- Backend:
  - Nueva configuracion `app.ecommerce.public-images.allowed-domains` / `ECOMMERCE_PUBLIC_IMAGE_ALLOWED_DOMAINS`.
  - Nueva politica centralizada de URL publica de imagen.
  - `upsertPrimaryProductAsset` rechaza URLs no publicas o no permitidas.
  - `validatePublication` agrega error cuando la URL de imagen no es valida.
  - `ASSET_INVALID` se conserva como codigo de readiness para asset con URL invalida, alt faltante, derechos no confirmados o tipo incorrecto.
  - Readiness SQL de listado admin considera validos solo paths relativos publicos o dominios `https` permitidos.
- Angular:
  - Perfil online detalle ahora ofrece solo `PRODUCT_IMAGE` para producto.
  - Se agrego ayuda visible para URL publica/dominio permitido, alt text y derechos.
- Politica implementada:
  - Permitido: path relativo publico que empieza con `/`.
  - Permitido: `https://` en dominio allowlisted.
  - Bloqueado: allowlist externa vacia para dominios no configurados.
  - Bloqueado: `http`, `file`, `data`, `ftp`, credenciales, host ausente, whitespace/control chars, localhost, `127.0.0.1`, `0.0.0.0`, IPs privadas, `.test`, `.example`, `.example.com`, `.example.test`.
- Validaciones:
  - `mvn -DskipTests compile`: OK.
  - `mvn -Dtest=EcommerceCatalogApplicationServiceTest test`: 27 tests, 0 failures, BUILD SUCCESS.
  - Integracion ecommerce/storefront focalizada: 79 tests, 0 failures, BUILD SUCCESS.
  - `npm run build` en frontend: OK.
- Exclusiones confirmadas:
  - Sin upload binario.
  - Sin storage/CDN.
  - Sin Cloudflare R2/S3/Bunny/Supabase.
  - Sin ZIP.
  - Sin importacion masiva de imagenes ni columna imagen en Excel.
  - Sin galeria.
  - Sin Storefront, `next.config.ts` ni `remotePatterns`.
  - Sin structured data, Merchant Center ni activacion de indexacion.
  - Sin imagen interna en Producto ERP.
  - Sin buscador, filtros, carrito, checkout ni pagos.
- Riesgos pendientes:
  - Storefront aun requiere fase posterior para render seguro de dominios externos aprobados.
  - Sin validacion binaria de MIME, dimensiones o peso porque no hay upload/storage.
  - Datos historicos con URLs absolutas invalidas requieren limpieza antes de indexacion.
- Documentacion creada: `docs/qa/PHASE2S8A_PUBLIC_IMAGE_URL_POLICY_QA.md`.
- Pendiente recomendado: decision de storage/CDN o fase Storefront-safe para dominios de imagen aprobados, sin activar indexacion.

### Fase 2S.8B Storefront safe image render

- Tipo: implementacion Storefront Next.js + documentacion QA.
- Alcance: render seguro de `primaryImage.url` y OG image usando allowlist Storefront.
- Storefront:
  - Nueva variable `STOREFRONT_IMAGE_ALLOWED_DOMAINS` documentada en `.env.local.example`.
  - `next.config.ts` configura `images.remotePatterns` desde la allowlist.
  - Nuevo helper central `storefront/lib/images.ts`.
  - Home, Productos, Detalle producto y Detalle categoria usan helper central para render de imagenes.
  - Metadata/OG image usa helper seguro y omite imagen no permitida.
- Politica Storefront:
  - Permitido: path relativo publico que empieza con `/`.
  - Permitido: URL `https` en dominio allowlisted o subdominio.
  - Bloqueado: `http`, `file`, `data`, `ftp`, credenciales, strings vacios, whitespace/control chars, localhost, `127.0.0.1`, `0.0.0.0`, IPs privadas, `.test`, `.example`, `.example.com`, `.example.test`.
  - Default restrictivo: allowlist vacia no permite dominios externos.
- Exclusiones confirmadas:
  - Sin backend.
  - Sin Angular admin.
  - Sin Producto ERP/POS/stock/inventario/unidad/costo/precio ERP.
  - Sin base de datos, Flyway, Docker, auth/security ni indexacion.
  - Sin upload/storage/CDN/ZIP/importacion masiva de imagenes/galeria.
  - Sin structured data, Merchant Center, buscador, filtros, carrito, checkout ni pagos.
- Validaciones:
  - `npm run build` en Storefront: OK.
  - `npm run lint` en Storefront: OK.
  - `git diff --check`: OK.
- Documentacion creada: `docs/qa/PHASE2S8B_STOREFRONT_SAFE_IMAGE_RENDER_QA.md`.
- Pendiente recomendado: 2S.8C — Decision e implementacion controlada de storage/CDN o carga manual inicial de imagenes, sin activar indexacion.

### Fase 2S.8D AWS S3 + CloudFront image upload manual

- Tipo: implementacion backend Spring Boot + Angular admin + Flyway + documentacion QA.
- Alcance real implementado:
  - Upload manual de imagen principal ecommerce via backend.
  - `ProductAsset` sigue siendo la entidad de imagen publica del Perfil online.
  - Endpoint nuevo `POST /api/v1/ecommerce-admin/products/{productId}/primary-asset/upload` con `multipart/form-data`.
  - Endpoint URL manual existente `PUT /api/v1/ecommerce-admin/products/{productId}/primary-asset` se mantiene compatible.
- Backend:
  - Nuevo comando `UploadPrimaryProductAssetCommand`.
  - Nuevo port `EcommerceImageStoragePort`.
  - Adapter S3 con AWS SDK v2 y `cache-control` configurable.
  - Adapter deshabilitado por defecto con `ECOMMERCE_IMAGE_STORAGE_PROVIDER=none`.
  - Validacion binaria JPEG/PNG, firma, MIME declarado, peso, dimensiones, checksum SHA-256 y URL publica allowlisted.
  - Naming de storage key por producto/perfil/checksum.
- Flyway/DB:
  - `V18__ecommerce_product_asset_storage_metadata.sql` agrega metadata nullable a `ecommerce_product_assets`.
  - Assets historicos URL-only siguen soportados.
- Angular:
  - Perfil online detalle agrega selector de archivo JPEG/PNG.
  - Upload usa alt text, fuente, derechos y orden existentes.
  - Se muestra metadata tecnica devuelta cuando existe.
  - Guardado por URL manual se mantiene intacto.
- Configuracion/env:
  - `.env.example` documenta `ECOMMERCE_IMAGE_STORAGE_PROVIDER`, `AWS_REGION`, `ECOMMERCE_IMAGE_S3_BUCKET`, `ECOMMERCE_IMAGE_S3_PREFIX`, `ECOMMERCE_IMAGE_PUBLIC_BASE_URL`, cache-control y limites.
  - `storefront/.env.local.example` recuerda alinear `STOREFRONT_IMAGE_ALLOWED_DOMAINS` con el host CDN publico.
  - No se agregaron secretos ni access keys.
- Validaciones:
  - `mvn -DskipTests compile`: OK.
  - `mvn -Dtest=EcommerceCatalogApplicationServiceTest test`: 29 tests, 0 failures, BUILD SUCCESS.
  - `mvn "-Dtest=EcommerceCatalogPersistenceIntegrationTest,EcommerceAdminProfilesIntegrationTest" test`: 29 tests, 0 failures, BUILD SUCCESS.
  - `npm run build` en frontend: OK.
  - `git diff --check`: OK con warnings CRLF normales en Windows.
- Exclusiones confirmadas:
  - Sin recursos AWS reales.
  - Sin credenciales/access keys.
  - Sin presigned URL.
  - Sin ZIP ni importacion masiva de imagenes.
  - Sin columna imagen Excel 2S.7A.
  - Sin galeria, WebP obligatorio, AVIF ni antivirus avanzado.
  - Sin cambios en Producto ERP, POS, stock, inventario, unidad, costo, precio ERP, Storefront funcional, `next.config.ts`, Docker, auth/security ni indexacion.
  - Sin structured data, Merchant Center, buscador, filtros, carrito, checkout ni pagos.
- Riesgos pendientes:
  - No se hizo smoke manual porque no hay servidores locales activos.
  - Adapter S3 no probado contra AWS real por restriccion de no tocar/crear recursos AWS.
  - No hay cleanup automatico del objeto S3 si S3 sube correctamente pero DB falla despues.
- Documentacion creada: `docs/qa/PHASE2S8D_AWS_S3_CLOUDFRONT_IMAGE_UPLOAD_QA.md`.

### Cierre Fase 2S.8E AWS staging smoke validation

- Tipo: cierre documental con validacion manual reportada por el operador.
- Opencode NO ejecuto el smoke real ni verifico directamente AWS/Lightsail/S3/CloudFront/IAM.
- Alcance validado manualmente por el operador:
  - Lightsail staging actualizado desde `origin/master`.
  - Docker Compose con backend, Angular y PostgreSQL operativo.
  - Flyway aplicado hasta V18.
  - Login 200, health 200, puertos seguros.
  - Upload manual de imagen principal funciona end-to-end.
  - Imagen servida desde CloudFront `cdn-staging.inktoy.pe`.
- Infraestructura:
  - Lightsail staging, Docker Compose, Caddy.
  - S3 privado `inktoy-ecommerce-images-staging`, region `us-east-1`, prefix `staging/ecommerce`.
  - CloudFront con CNAME `cdn-staging.inktoy.pe`.
  - Swap 2 GB para builds Docker.
- Exclusiones confirmadas:
  - Sin cambios en codigo backend/frontend/Storefront.
  - Sin cambios en Flyway ni docker-compose.
  - Sin creacion de recursos AWS.
  - Sin credenciales en repo.
  - Sin commit ni push.
  - Sin activacion de indexacion.
- No validado en esta fase:
  - Storefront Next.js desplegado en Lightsail.
  - Render end-to-end Storefront -> CloudFront.
  - Acceso S3 directo anonimo 403.
  - Importacion masiva por URL publica.
  - Excel + ZIP de imagenes.
- Riesgos pendientes:
  - Confirmar evidencia de S3 directo 403.
  - Ruta duplicada `/staging/ecommerce/ecommerce/...` a revisar antes de produccion.
  - Mantener secretos solo en `.env` del servidor.
  - Formalizar overrides de staging para docker-compose/puertos/env_file.
  - Disenar consistencia DB/S3 para cargas masivas.
- Documentacion creada: `docs/qa/PHASE2S8E_AWS_STAGING_SMOKE_QA.md`.
- Pendiente recomendado: 2S.8F -- Importacion masiva de imagen principal por URL publica.

### Implementacion Fase 2S.8F primary image URL import

- Tipo: feature backend/frontend + QA documental.
- Objetivo: importacion masiva separada de imagen principal URL-only para perfiles online ecommerce existentes, usando SKU como clave humana principal.
- Backend:
  - Nuevo use case `EcommercePrimaryImageUrlImportUseCase`.
  - Nuevo enum `EcommercePrimaryImageUrlImportAction`.
  - Nuevo port `EcommercePrimaryImageUrlImportWorkbookPort`.
  - Nuevo service `EcommercePrimaryImageUrlImportApplicationService`.
  - Nuevo adapter POI `PoiEcommercePrimaryImageUrlImportWorkbookAdapter`.
  - Nuevo controller `EcommercePrimaryImageUrlImportController`.
  - Nuevos DTOs de preview/confirm.
- Endpoints nuevos:
  - `GET /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/template`.
  - `POST /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/preview`.
  - `POST /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/confirm-file`.
- Contrato XLSX:
  - Requeridas: `sku`, `imageUrl`, `altText`, `source`, `rightsConfirmed`.
  - Opcionales: `assetType`, `displayOrder`, `publishedUpdateConfirmed`, `productName`, `publicationStatus`, `currentImageUrl`.
  - `productName`, `publicationStatus` y `currentImageUrl` son informativas.
- Reglas:
  - Preview sin persistencia.
  - Confirm-file revalida todo antes de aplicar.
  - Aplica solo filas validas `CREATE`/`UPDATE`.
  - `NO_CHANGE` no modifica DB.
  - `REJECT` se reporta y permite importacion parcial.
  - `PublicImageUrlPolicy` valida `imageUrl` sin duplicar reglas.
  - No hay HEAD/GET ni descarga remota de imagenes.
  - `ProductAsset` queda URL-only con metadata storage nula.
  - Perfil `PUBLISHED` con cambio requiere `publishedUpdateConfirmed=true`.
- Angular:
  - Nueva pantalla standalone `primary-image-url-import-page.component.ts`.

### Cierre Fase 2S.8G staging smoke primary image URL import

- Tipo: cierre documental de smoke staging reportado por operador.
- Commit validado en staging: `ebb1726 feat(ecommerce-admin): add primary image URL import`.
- Evidencia manual reportada por el operador:
  - Lightsail actualizado desde `origin/master` hasta `ebb1726`.
  - `docker compose config`, `docker compose build backend`, `docker compose build frontend`, `docker compose up -d` y `docker compose ps` OK.
  - postgres healthy, backend up y frontend up en `127.0.0.1:4200`.
  - Backend inicio correctamente.
  - Flyway valido 18 migraciones y no hubo migraciones pendientes.
  - `https://staging.inktoy.pe/login` 200.
  - `https://staging.inktoy.pe/api/v1/health` 200.
  - Catalogo online -> Importar imagenes funciono en staging.
  - Plantilla `.xlsx` descargada correctamente.
  - Importacion con Excel correcta.
  - Preview contra `POST /api/v1/ecommerce-admin/products/online-profiles/primary-images/import/preview`.
  - Imagen importada correctamente.
  - Producto colocado en linea dentro del ERP.
  - Pantalla post-confirmacion correcta.
  - No quedo activo el boton para reimportar el mismo archivo.
  - `Nueva importacion` limpio correctamente el flujo.
  - Sin errores visuales o funcionales relevantes en el smoke staging.
- No validado en esta fase:
  - Storefront desplegado en Lightsail.
  - Storefront Docker.
  - Excel + ZIP.
  - Carga binaria masiva.
  - Presigned URLs.
  - Galeria.
  - Merchant Center.
  - Structured data.
  - Indexacion.
  - Carrito/checkout/pagos.
- Riesgo pendiente documentado: Storefront local muestra el producto, pero no la imagen; se tratara como fase posterior corta fuera de 2S.8G.
- Proximo paso recomendado: `2S.8H -- Storefront local image render smoke/diagnostic`.

### Cierre Fase 2S.8H Storefront local image render smoke/diagnostic

- Tipo: cierre documental de diagnostico/ajuste minimo de configuracion local.
- Causa confirmada: backend publico y Storefront usan el contrato `primaryImage.url`; la causa era configuracion local de Storefront.
- Validacion manual reportada por el operador:
  - Se agrego `STOREFRONT_IMAGE_ALLOWED_DOMAINS=cdn-staging.inktoy.pe` en `storefront/.env.local`.
  - Se reinicio `npm run dev`.
  - Se valido `http://localhost:3000/`.
  - El producto publicado ya muestra correctamente la imagen importada desde `cdn-staging.inktoy.pe`.
- No se requirio cambiar backend, contratos API ni logica del Storefront.
- Storefront sigue sin estar desplegado en Docker ni en Lightsail.
- `storefront/.env.local.example` documenta un ejemplo no sensible y la necesidad de reiniciar Next.js tras cambiar `STOREFRONT_IMAGE_ALLOWED_DOMAINS`.
- Recomendacion operativa: no iniciar 2S.9 sin validar el render basico de imagen en Storefront local.
- Proximo paso recomendado: revisar si hace falta un smoke documental corto para Storefront local antes de avanzar a 2S.9.

### Implementacion Fase 2S.8J Storefront Docker local support

- Tipo: soporte Docker local para Storefront Next.js, sin despliegue Lightsail.
- Archivos creados:
  - `storefront/Dockerfile`.
  - `storefront/.dockerignore`.
  - `docs/qa/PHASE2S8J_STOREFRONT_DOCKER_LOCAL_QA.md`.
- Archivo actualizado:
  - `docker-compose.yml`.
- Arquitectura:
  - Servicio Docker `storefront` separado de Angular Admin.
  - Profile `storefront` para levantarlo solo con `docker compose --profile storefront up -d storefront`.
  - Puerto interno Storefront 3000, publicado en `127.0.0.1:3000:3000`.
  - Angular Admin mantiene `127.0.0.1:4200:80`.
  - Backend queda ligado a loopback y PostgreSQL queda solo en la red interna Docker.
- Variables Storefront Docker:
  - `STOREFRONT_API_BASE_URL=http://backend:8080`.
  - `STOREFRONT_PUBLIC_BASE_URL=http://localhost:3000`.
  - `STOREFRONT_INDEXING_ENABLED=false`.
  - `STOREFRONT_IMAGE_ALLOWED_DOMAINS=cdn-staging.inktoy.pe`.
- Decision tecnica: variables pasadas como build args y runtime env para cubrir `next.config.ts`/`remotePatterns` en build y helper seguro en runtime.
- Validaciones CLI Docker locales OK: Compose config/build/up/ps/logs, Storefront HTTP 200 en `http://localhost:3000/` y Angular Admin HTTP 200 en `http://localhost:4200/`.
- Pendiente: validacion manual en navegador para producto e imagen renderizada antes de 2S.9.
- Sin cambios backend, contratos API, logica Storefront, `next.config.ts`, Caddy, Lightsail, AWS, S3, CloudFront, IAM ni `.env` reales.
- 2S.9 sigue bloqueado hasta validar smoke Docker local basico de Storefront con imagen renderizada.
  - Nueva ruta `/ecommerce-admin/perfiles/imagenes/importar`.
  - Nuevos modelos y metodos en `EcommerceAdminService`.
  - Navegacion agregada en Catalogo online y acceso desde Perfiles online.
  - Preview con filtros todas/validas/errores/warnings y confirm dialog.
- Tests:
  - Nuevo `EcommercePrimaryImageUrlImportIntegrationTest` con template, preview no persistente, confirm parcial, validaciones, perfiles publicados, `PUBLISHED + NO_CHANGE` y reemplazo URL-only de asset con metadata S3.
- Validaciones:
  - `./mvnw -DskipTests compile`: OK.
  - `./mvnw -Dtest=EcommercePrimaryImageUrlImportIntegrationTest test`: 8 tests, 0 failures, BUILD SUCCESS.
  - `./mvnw -Dtest=EcommerceCatalogApplicationServiceTest test`: 29 tests, 0 failures, BUILD SUCCESS.
  - `npm run build` en frontend: OK.
- Exclusiones confirmadas:
  - Sin CSV.
  - Sin ZIP ni carga binaria masiva.
  - Sin presigned URL.

### Cierre Fase 2S.8K Storefront Lightsail Docker tunnel smoke

- Tipo: cierre documental de smoke visual en Lightsail staging mediante tunel SSH, sin configuracion de host publico.
- Archivo creado:
  - `docs/qa/PHASE2S8K_STOREFRONT_LIGHTSAIL_DOCKER_TUNNEL_SMOKE_QA.md`.
- Evidencia resumida:
  - Docker Compose con backend, frontend, postgres y storefront en estado esperado.
  - HTTP 200 en `/`, `/productos` y `/productos/cuaderno-a4`.
  - Validacion visual en navegador via `http://localhost:3001/` con tunel SSH.
  - Producto `Cuaderno A4` e imagen principal importada visibles.
- Limitacion explicita:
  - No se configuro host publico ni Caddy para Storefront en esta fase.
- Recomendacion:
  - Tratar Caddy/host publico como fase separada si se decide exponer Storefront staging publicamente.
- Sin cambios funcionales en backend, frontend, Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.
- Restricciones confirmadas:
  - Sin secretos/access keys/tokens/passwords.
  - Sin Merchant Center, structured data, indexacion, carrito, checkout ni pagos.
  - Sin cambios en Producto ERP, POS, stock, inventario, unidades, costos ni precios ERP.
  - Sin cambios en Caddy, DNS ni exposicion publica del Storefront.

### Cierre Fase 2S.8L Storefront public Caddy staging

- Tipo: cierre documental de Storefront staging publico por HTTPS en host separado, sin tocar codigo funcional.
- Archivo creado:
  - `docs/qa/PHASE2S8L_STOREFRONT_PUBLIC_CADDY_STAGING_QA.md`.
- Evidencia resumida:
  - DNS resuelve correctamente a `52.205.169.234`.
  - Caddy validate/reload OK y servicio activo.
  - Storefront responde `200` en `/`, `/productos` y `/productos/cuaderno-a4` sobre HTTPS publico.
  - Admin Angular sigue respondiendo `200` en `https://staging.inktoy.pe/`.
  - `robots.txt` mantiene `Disallow: /`.
  - Smoke visual publico PASS con producto e imagen importada visibles.
- Confirmaciones:
  - Admin no fue afectado.
  - Indexacion desactivada.
- Limitaciones:
  - No es produccion.
  - No hay indexacion activa.
  - No se implemento checkout ni pagos.
- Sin cambios funcionales en backend, frontend, Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.

### Cierre Fase 2S.9C Binary Image Import Local QA

- Tipo: cierre documental de QA local para importacion masiva de imagen principal ecommerce mediante Excel + ZIP.
- Fases previas:
  - `e6edb50 feat(ecommerce): add binary primary image import backend` — 2S.9A backend/contracts.
  - `36156a2 feat(ecommerce-admin): add binary image import UI` — 2S.9B frontend Admin UX.
- Archivo creado:
  - `docs/qa/PHASE2S9C_BINARY_IMAGE_IMPORT_LOCAL_QA.md`.
- Validaciones automaticas:
  - Backend compile: OK.
  - Backend tests focalizados: 43/43 OK.
  - Frontend build: OK.
  - Navegacion y rutas: OK.
- Evidencia manual reportada por operador:
  - La pantalla Importar Excel + ZIP carga correctamente.
  - El Excel y el ZIP fueron leidos correctamente.
  - El preview mostro 3 filas validas con advertencias y 0 rechazadas.
  - Los filtros, detalle de fila, advertencias y resumen funcionan.
  - Al confirmar en local, las filas no se aplicaron porque el storage ecommerce no esta configurado.
  - Mensaje observado: `Ecommerce image storage is not configured.`
  - Resultado seguro: no se subieron imagenes ni se modificaron datos.
  - La pantalla Importar imagenes por URL sigue disponible.
  - La pantalla Importar perfiles sigue disponible.
- Resultado: PASS local con limitacion.
- Limitacion aceptada: la confirmacion real con subida a storage queda pendiente para 2S.9D staging smoke.
- Sin cambios funcionales en backend, frontend, Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.

### Cierre Fase 2S.9D Binary Image Import Staging Smoke

- Tipo: cierre documental de staging smoke para importacion masiva de imagen principal ecommerce mediante Excel + ZIP.
- Fases previas:
  - `e6edb50 feat(ecommerce): add binary primary image import backend` — 2S.9A backend/contracts.
  - `36156a2 feat(ecommerce-admin): add binary image import UI` — 2S.9B frontend Admin UX.
  - `8ebaa9f docs(ecommerce): close binary image import local QA` — 2S.9C QA local.
- Archivo creado:
  - `docs/qa/PHASE2S9D_BINARY_IMAGE_IMPORT_STAGING_SMOKE_QA.md`.
- Evidencia resumida:
  - HEAD staging: `8ebaa9f docs(ecommerce): close binary image import local QA`.
  - Admin staging responde 200.
  - Storefront staging responde 200.
  - `robots.txt` mantiene `Disallow: /`.
  - docker compose ps muestra backend, frontend, postgres y storefront arriba.
  - git status final limpio: `## master...origin/master`.
  - SKU controlado usado: `CUAD`.
  - Slug validado: `cuaderno-a4`.
  - URL validada: `https://storefront-staging.inktoy.pe/productos/cuaderno-a4`.
  - Excel + ZIP con una sola fila y una imagen PNG valida.
  - Preview valido 1 fila aplicable y 0 rechazadas.
  - Confirmacion real funciono en staging.
  - Se genero `assetUrl`/`storageKey`.
  - La imagen se actualizo correctamente.
  - La nueva imagen ya se visualiza en Storefront staging publico.
  - Logs recientes sin errores criticos.
- Observacion: se valido previamente que un archivo con formato real incorrecto fue rechazado con el mensaje "Solo se aceptan imagenes JPEG o PNG", validando control por formato real.
- Resultado: PASS.
- Riesgos pendientes: objeto S3 anterior puede quedar como orphan, cache CDN/Next/Image puede retrasar visibilidad, no se probo con multiples filas, no se valido WebP.
- Recomendacion: considerar fase futura para politica unificada de formatos de imagen y limpieza automatica de objetos orphan.
- Sin cambios funcionales en backend, frontend, Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.

### Cierre Fase 2S.10A Image Policy Plan

- Tipo: plan documental de politica unificada de imagenes ecommerce.
- Fase ejecutada en Plan Mode (solo lectura).
- Fases previas:
  - `e6edb50 feat(ecommerce): add binary primary image import backend` — 2S.9A backend/contracts.
  - `36156a2 feat(ecommerce-admin): add binary image import UI` — 2S.9B frontend Admin UX.
  - `8ebaa9f docs(ecommerce): close binary image import local QA` — 2S.9C QA local.
  - `153adda docs(ecommerce): close binary image import staging smoke` — 2S.9D staging smoke.
- Archivos creados:
  - `docs/ecommerce/ECOMMERCE_IMAGE_POLICY.md`
  - `docs/qa/PHASE2S10A_IMAGE_POLICY_PLAN_QA.md`
- Diagnostico actual:
  - Formatos soportados: JPEG, PNG.
  - WebP no soportado todavia.
  - URL import solo valida politica de URL, no descarga imagen remota.
  - Excel + ZIP valida binario completo antes de preview/confirm.
  - Storage S3 con metadata completa (mimeType, width, height, sizeBytes, checksumSha256).
  - Storefront renderiza con next/image y validacion de dominio.
- Decisiones aprobadas:
  - 2S.10B: aceptar WebP con validacion real, sin conversion.
  - 2S.10C: conservar original y generar derivados WebP.
  - 2S.10D: responsive images, AVIF y estrategia avanzada de cache.
  - No descargar imagenes remotas en URL import.
  - No convertir imagenes en 2S.10B.
- Riesgos identificados:
  - WebP requiere parser minimo o dependencia explicita (ImageIO estandar no confiable).
  - Objetos S3 anteriores pueden quedar orphan al reemplazar imagen.
  - Atomicidad S3/DB: si upload S3 exitoso pero guardado DB falla, cleanup best-effort.
- Orden de ejecucion recomendado:
  1. 2S.10B: WebP passthrough con validacion real y smoke staging.
  2. 2S.10C: derivados WebP conservando original, con decision DB previa.
  3. 2S.10D: responsive images, AVIF y cache avanzada.
  4. Fase posterior: limpieza segura de objetos orphan S3.
- Siguiente fase recomendada: 2S.10B Plan Mode antes de Build.
- Sin cambios funcionales en backend, frontend, Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.

### Cierre Fase 2S.10B WebP Support Build

- Tipo: implementación de soporte WebP en flujos ecommerce de imagen principal.
- Fase ejecutada en Build Mode tras auditoría APTO PARA COMMIT/PUSH.
- Fases previas:
  - `e6edb50 feat(ecommerce): add binary primary image import backend` — 2S.9A backend/contracts.
  - `36156a2 feat(ecommerce-admin): add binary image import UI` — 2S.9B frontend Admin UX.
  - `8ebaa9f docs(ecommerce): close binary image import local QA` — 2S.9C QA local.
  - `153adda docs(ecommerce): close binary image import staging smoke` — 2S.9D staging smoke.
  - `04a23fa docs(ecommerce): define unified image policy` — 2S.10A Plan Mode.
- Archivos funcionales modificados:
  - `backend/src/main/java/com/erppos/backend/erp/ecommerce/application/service/EcommerceProductImageBinaryService.java`
  - `backend/src/main/java/com/erppos/backend/erp/ecommerce/application/service/EcommercePrimaryImageBinaryImportApplicationService.java`
  - `backend/src/test/java/com/erppos/backend/erp/ecommerce/EcommerceCatalogApplicationServiceTest.java`
  - `backend/src/test/java/com/erppos/backend/integration/EcommercePrimaryImageBinaryImportIntegrationTest.java`
  - `frontend/src/app/features/ecommerce-admin/online-profile-detail-page.component.ts`
  - `frontend/src/app/features/ecommerce-admin/primary-image-binary-import-page.component.ts`
- Archivos de documentación creados/actualizados:
  - `docs/qa/PHASE2S10B_WEBP_LOCAL_QA.md`
  - `docs/ai/CURRENT_STATUS.md`
  - `docs/ai/CHANGE_CONTROL.md`
  - `docs/ecommerce/ECOMMERCE_IMAGE_POLICY.md`
- Implementación:
  - Backend acepta `image/webp` junto con `image/jpeg` y `image/png`.
  - Parser WebP propio para leer dimensiones reales de VP8, VP8L y VP8X.
  - `ImageIO` se mantiene solo para JPEG/PNG.
  - WebP genera `storageKey` con extensión `.webp`.
  - WebP pasa `Content-Type: image/webp` al storage S3.
  - Admin Angular acepta `image/webp` y actualiza textos.
- Validaciones de seguridad:
  - Firma RIFF/WEBP validada.
  - Chunks leídos con bounds checks y `long` para offsets/tamaños.
  - Padding par RIFF respetado.
  - WebP truncado rechazado.
  - VP8X mal ubicado rechazado.
  - Dimensiones `<= 0` rechazadas.
  - Dimensiones máximas respetadas.
- Correcciones durante auditoría:
  - Rechazo de cola RIFF truncada.
  - Rechazo de VP8X mal ubicado.
- Pruebas ejecutadas:
  - Backend focalizado: 40 tests PASS.
  - Backend completo: 407 tests PASS.
  - Frontend build: PASS.
  - `git diff --check`: sin errores, solo warnings CRLF.
- Restricciones cumplidas:
  - No se tocó Storefront.
  - No se cambió contrato público Storefront.
  - No se tocó `docker-compose.yml`, Dockerfile, `.env`.
  - No se crearon migraciones.
  - No se tocó Caddy, DNS, AWS, S3, CloudFront, IAM ni secretos.
  - No hubo deploy.
  - No se implementaron derivados WebP, conversión, AVIF ni responsive images.
- Riesgos residuales:
  - Parser valida contenedor, chunks y dimensiones, pero no decodifica pixeles completos WebP.
  - Falta staging smoke con WebP real servido por CDN/Storefront.
- Sin cambios funcionales en Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.

### Cierre Fase 2S.10B-S WebP Staging Smoke

- Tipo: validación staging de soporte WebP en flujos ecommerce de imagen principal.
- Fase ejecutada en Build Mode con deploy mínimo y smoke manual.
- Fases previas:
  - `e6edb50 feat(ecommerce): add binary primary image import backend` — 2S.9A backend/contracts.
  - `36156a2 feat(ecommerce-admin): add binary image import UI` — 2S.9B frontend Admin UX.
  - `8ebaa9f docs(ecommerce): close binary image import local QA` — 2S.9C QA local.
  - `153adda docs(ecommerce): close binary image import staging smoke` — 2S.9D staging smoke PNG.
  - `04a23fa docs(ecommerce): define unified image policy` — 2S.10A Plan Mode.
  - `ef81154 feat(ecommerce): support WebP primary image uploads` — 2S.10B Build.
- Commit desplegado:
  - `ef81154 feat(ecommerce): support WebP primary image uploads`
- Deploy mínimo ejecutado:
  - `git pull --ff-only origin master`
  - `docker compose up -d --build backend frontend`
  - Storefront no reconstruido (allowlist ya configurada).
- SKU controlado usado: `CUAD` (Cuaderno A4).
- Slug validado: `cuaderno-a4`.
- URL validada: `https://storefront-staging.inktoy.pe/productos/cuaderno-a4`.
- Artefactos QA:
  - Excel `.xlsx` con 1 sola fila.
  - ZIP `.zip` con 1 sola imagen WebP real.
  - imageFile: `images/cuad.webp`.
  - Dimensiones: 1200 x 1200 px.
  - Peso: 48.1 KB (49,212 bytes).
- Resultado preview/confirmación:
  - Total filas: 1.
  - Válidas: 1.
  - Rechazadas: 0.
  - Actualizadas: 1.
  - mimeType detectado: `image/webp`.
  - Dimensiones: 1200 x 1200 px.
  - Peso: 48.1 KB.
  - checksumSha256: presente.
  - assetUrl generado.
  - storageKey termina en `.webp`.
- Validación CDN:
  - HTTP/2 200.
  - Content-Type: image/webp.
  - Content-Length: 49212.
  - Cache-Control: public, max-age=31536000, immutable.
  - x-amz-meta-checksum-sha256 presente.
  - x-cache: Miss from cloudfront.
- Validación Storefront:
  - Imagen WebP visible.
  - Sin fallback.
  - Sin error Next/Image.
  - Sin error API.
  - robots.txt mantiene Disallow: /.
- Post-checks:
  - Backend health HTTP 200.
  - Admin staging HTTP 200.
  - Storefront home HTTP 200.
  - Storefront product HTTP 200.
  - docker compose ps: postgres healthy, backend up, frontend up, storefront up.
  - Logs recientes sin errores críticos.
- Warnings no bloqueantes observados:
  - Warning PageImpl serialization (deuda técnica preexistente).
  - Nginx multipart body buffered to temporary file (warning operativo esperado).
- git status final limpio: `## master...origin/master`.
- Documento QA creado:
  - `docs/qa/PHASE2S10B_WEBP_STAGING_SMOKE_QA.md`
- Restricciones cumplidas:
  - No se tocó código funcional.
  - No se tocó Storefront.
  - No se tocó Caddy, DNS, AWS, S3, CloudFront, IAM ni secretos.
  - No se tocó docker-compose.yml, Dockerfile, .env.
  - No se crearon migraciones.
  - No se hicieron nuevas importaciones.
  - No se borraron objetos S3.
  - No se inició 2S.10C.
  - No se creó tag.
- Resultado: PASS.
- Riesgos residuales:
  - Cache CDN/Next puede retrasar visibilidad en algunos casos.
  - Objetos S3 anteriores pueden quedar orphan al reemplazar imagen.
  - Parser WebP valida contenedor/chunks/dimensiones, pero no decodifica pixeles completos.
- Siguiente fase sugerida: 2S.10C Derivados WebP conservando original (fase posterior).
- Sin cambios funcionales en backend, frontend, Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.

### Cierre Fase 2S.10C-B/B2 WebP Conversion Spike

- Tipo: spike local y Docker de conversión WebP.
- Fase ejecutada en Build Mode con validación local y Docker.
- Fases previas:
  - `e6edb50 feat(ecommerce): add binary primary image import backend` — 2S.9A backend/contracts.
  - `36156a2 feat(ecommerce-admin): add binary image import UI` — 2S.9B frontend Admin UX.
  - `8ebaa9f docs(ecommerce): close binary image import local QA` — 2S.9C QA local.
  - `153adda docs(ecommerce): close binary image import staging smoke` — 2S.9D staging smoke PNG.
  - `04a23fa docs(ecommerce): define unified image policy` — 2S.10A Plan Mode.
  - `ef81154 feat(ecommerce): support WebP primary image uploads` — 2S.10B Build.
  - `0afb46e docs(ecommerce): close WebP staging smoke` — 2S.10B-S staging smoke.
- Objetivo: validar viabilidad técnica de conversión WebP antes de implementar derivados.
- Dependencia evaluada:
  - `org.sejda.imageio:webp-imageio:0.1.6`
  - Scope: `test` (NO runtime/productivo)
  - Plugin ImageIO para WebP con binarios nativos embebidos
  - Licencia Apache 2.0
- Archivos creados:
  - `backend/src/test/java/com/erppos/backend/erp/ecommerce/WebpConversionSpikeService.java`
  - `backend/src/test/java/com/erppos/backend/erp/ecommerce/WebpConversionSpikeServiceTest.java`
- Archivos modificados:
  - `backend/pom.xml` (agregada dependencia webp-imageio scope test)
- Validación local (Windows):
  - Conversión JPEG → WebP: PASS (reducción 49.2%, 1501 → 762 bytes)
  - Conversión PNG transparente → WebP: PASS (alpha preservado, aumento 13.9% en PNG pequeño)
  - Parser WebP existente (2S.10B) lee WebP generado: PASS
  - Tests: 43 tests PASS, 0 failures
- Validación Docker/Linux Java 17:
  - Imagen: `eclipse-temurin:17-jdk-jammy`
  - Conversión JPEG → WebP: PASS
  - Conversión PNG transparente → WebP: PASS
  - Alpha preservado: PASS
  - Tests: 3 tests PASS, 0 failures
- Restricciones cumplidas:
  - No se tocó DB, migraciones, ProductAsset, ProductAssetEntity.
  - No se tocó Storefront, Dockerfile, docker-compose.yml, .env.
  - No se tocó S3, staging, infraestructura.
  - Dependencia webp-imageio en scope test (NO runtime).
  - No se implementó AVIF, responsive images, srcset.
  - No se integró al flujo ecommerce real.
- Riesgos residuales:
  - webp-imageio 0.1.6 no mantenida activamente (última versión 2020).
  - Binarios nativos embebidos requieren validación adicional antes de producción.
  - PNG pequeño puede crecer en WebP.
  - No se evaluó calidad visual (PSNR/SSIM).
  - No se probó con imágenes grandes reales.
- Conclusión: APTO para pasar a 2S.10C-C.
- Advertencia: Dependencia webp-imageio NO aprobada todavía como dependencia runtime/productiva.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_WEBP_CONVERSION_SPIKE_QA.md`
- Siguiente fase: 2S.10C-C (migración + modelo variants + repositorio + tests).
- Sin cambios funcionales en backend, frontend, Storefront, Docker, Caddy, AWS, Lightsail, S3, CloudFront, IAM ni `.env` reales.

### Cierre Fase 2S.10C-C Asset Variants Model

- Tipo: implementacion backend persistente aditiva + tests + documentacion QA.
- Base: 2S.10C-B/B2 cerrado en commit `fd8428b test(ecommerce): validate WebP conversion spike`.
- Objetivo: crear modelo persistente para registrar variantes/derivados de imagen ecommerce, preservando `ProductAsset` como original.
- Migracion creada:
  - `backend/src/main/resources/db/migration/V19__ecommerce_product_asset_variants.sql`
- Modelo persistente creado:
  - Tabla `ecommerce_product_asset_variants`.
  - Enum `ProductAssetVariantKind.PRIMARY_OPTIMIZED_WEBP`.
  - Entidad `ProductAssetVariantEntity`.
  - Repositorio `ProductAssetVariantJpaRepository`.
- Constraints relevantes:
  - FK a `ecommerce_product_assets(id)` con `ON DELETE CASCADE`.
  - `variant_kind IN ('PRIMARY_OPTIMIZED_WEBP')`.
  - `mime_type = 'image/webp'`.
  - dimensiones y `size_bytes` positivos.
  - checks de checksum SHA-256 de 64 caracteres.
  - `preferred=true` solo si `active=true`.
- Indices relevantes:
  - Por `product_asset_id`.
  - Por `storage_key`.
  - Unico parcial para variante activa por asset y tipo.
  - Unico parcial para variante preferred activa por asset.
- Tests nuevos:
  - `ProductAssetVariantPersistenceIntegrationTest`.
- Validaciones:
  - Test focalizado variantes: 10 tests PASS.
  - Regresion ecommerce requerida: 53 tests PASS.
  - Backend completo: 420 tests PASS.
- Restricciones cumplidas:
  - No se integro conversion WebP real.
  - No se generaron derivados.
  - No se modificaron flujos Excel + ZIP ni upload manual.
  - No se modifico Storefront, contrato publico ni `primaryImage.url`.
  - No se toco S3, staging, Caddy, DNS, AWS, CloudFront, IAM ni secretos.
  - No se modifico Dockerfile, `docker-compose.yml` ni `.env` reales.
  - `webp-imageio` permanece en `scope test`.
  - No se implemento AVIF, responsive images, `srcset` ni cleanup masivo de objetos orphan.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_ASSET_VARIANTS_MODEL_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - La tabla existe pero no hay generacion productiva de variantes todavia.
  - La seleccion de derivado preferido queda pendiente de fase posterior.
  - `webp-imageio` no esta aprobado como dependencia runtime/productiva.

### Cierre Fase 2S.10C-D1 Manual Upload WebP Derivative

- Tipo: implementacion backend runtime + tests + documentacion QA.
- Base: 2S.10C-C cerrado en commit `78736ff feat(ecommerce): add product asset variants model`.
- Objetivo: generar derivado WebP real solo para upload manual ecommerce, conservando `ProductAsset` como original.
- Dependencia runtime:
  - `org.sejda.imageio:webp-imageio:0.1.6` cambia de `scope test` a `scope runtime`.
  - El codigo de aplicacion usa `ImageIO` estandar y registra plugins con `ImageIO.scanForPlugins()`.
- Modelo/servicios agregados:
  - `EcommerceWebpDerivativeGenerationService`.
  - `ProductAssetVariant` dominio.
  - `ProductAssetVariantRepositoryPort`.
  - `ProductAssetVariantMapper`.
  - `ProductAssetVariantPersistenceAdapter`.
- Flujo implementado:
  - Validar original manual.
  - Generar candidato WebP solo para JPEG/PNG.
  - Validar WebP generado con politica binaria existente.
  - Subir original preservado.
  - Subir derivado solo si `webp.sizeBytes < original.sizeBytes`.
  - Guardar `ProductAsset` original.
  - Desactivar variante WebP activa previa.
  - Guardar nueva variante `PRIMARY_OPTIMIZED_WEBP` active/preferred si aplica.
- Validaciones:
  - Unitarios focalizados WebP/upload manual: PASS.
  - Integracion HTTP/PostgreSQL upload manual: PASS.
  - Regresion ecommerce requerida: 65 tests PASS.
  - Backend completo: 432 tests PASS.
- Restricciones cumplidas:
  - No se modifico Storefront, contrato publico ni `primaryImage.url`.
  - No se modifico Excel + ZIP ni `confirm-file`.
  - No se integro generacion de derivados en importacion masiva.
  - No se toco Admin UI.
  - No se toco staging, produccion, Caddy, DNS, AWS, S3 real, CloudFront, IAM ni secretos.
  - No se modificaron `.env` reales, Dockerfile ni `docker-compose.yml`.
  - No se implemento AVIF, responsive images, `srcset`, cleanup masivo de objetos orphan ni deploy.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_D1_MANUAL_UPLOAD_WEBP_DERIVATIVE_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - `webp-imageio` 0.1.6 no mantenida activamente y con binarios nativos embebidos.
  - Storefront todavia no consume variantes.
  - Imagenes grandes reales requieren medicion posterior de CPU/memoria/calidad.

### Cierre Fase 2S.10C-D2 Binary Import WebP Derivative

- Tipo: implementacion backend runtime + tests + documentacion QA.
- Base: D1 cerrado en commit `836fd78 feat(ecommerce): generate WebP derivative for manual upload`.
- Objetivo: extender generacion real de derivado WebP a Excel + ZIP `confirm-file`, conservando `ProductAsset` como original.
- Flujo implementado en `EcommercePrimaryImageBinaryImportApplicationService.confirmFile(...)`:
  - Validar original por fila.
  - Generar candidato WebP solo para JPEG/PNG.
  - No generar derivado para WebP original.
  - Descartar derivado si `webp.sizeBytes >= original.sizeBytes`.
  - Subir original preservado.
  - Subir derivado solo si fue aceptado.
  - Guardar `ProductAsset` original.
  - Desactivar variante WebP activa previa.
  - Guardar nueva `ProductAssetVariant.PRIMARY_OPTIMIZED_WEBP` active/preferred si aplica.
- Preview preservado sin efectos secundarios:
  - No sube storage.
  - No genera derivados.
  - No persiste `ProductAsset` ni `ProductAssetVariant`.
- Atomicidad por fila:
  - Escritura DB de asset + variante usa `TransactionTemplate`.
  - Si falla DB, la fila hace rollback de DB y limpia objetos nuevos.
  - Partial success del lote se mantiene porque cada fila captura su error.
- Validaciones:
  - D2 focalizado: 7 tests PASS.
  - Regresion requerida D2: 67 tests PASS.
  - Backend completo: 439 tests PASS.
- Restricciones cumplidas:
  - No se modifico Storefront, contrato publico ni `primaryImage.url`.
  - No se modifico Admin UI.
  - No se toco URL import.
  - No se toco staging, deploy, Caddy, DNS, AWS, S3 real, CloudFront, IAM ni secretos.
  - No se modificaron `.env` reales, Dockerfile ni `docker-compose.yml`.
  - No se implemento AVIF, responsive images, `srcset`, cleanup masivo de objetos orphan ni deploy.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_D2_BINARY_IMPORT_WEBP_DERIVATIVE_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - `webp-imageio` 0.1.6 no mantenida activamente y con binarios nativos embebidos.
  - Storefront todavia no consume variantes.
  - Imagenes grandes reales requieren medicion posterior de CPU/memoria/calidad.

### Cierre Fase 2S.10C-D3 Local QA: WebP Derivatives

- Tipo: validacion local y documentacion QA.
- Base: D1 cerrado en commit `836fd78 feat(ecommerce): generate WebP derivative for manual upload`.
- Base: D2 cerrado en commit `632a145 feat(ecommerce): generate WebP derivative for binary import`.
- Objetivo: validar localmente que D1 (upload manual) y D2 (Excel + ZIP) conviven correctamente antes de 2S.10C-E.
- No se implementó nueva funcionalidad.
- Solo se ejecutaron pruebas y se documentó evidencia.
- Validaciones:
  - Upload manual: JPEG/WebP/PNG con reglas de preferred y descarte.
  - Excel + ZIP preview: sin efectos secundarios.
  - Excel + ZIP confirm-file: JPEG/WebP/PNG con partial success y cleanup.
  - Consistencia: `ProductAsset` original, `ProductAssetVariant` WebP, `preferred=true` solo si activo y menor.
  - Desactivación de variantes previas en reemplazos.
- Tests ejecutados:
  - Focalizados D1+D2: 72 tests PASS.
  - Backend completo: 439 tests PASS.
- Restricciones cumplidas:
  - No se modificó Storefront, contrato público, `primaryImage.url`, Admin UI, staging, deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM, infraestructura.
  - No se implementó AVIF, responsive images, `srcset`, limpieza masiva de objetos orphan.
  - No se inició 2S.10C-E todavía.
  - Solo cambios documentales en D3.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_D3_LOCAL_DERIVATIVES_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - URL import fuera de alcance (puede requerir desactivación de variantes antes de 2S.10C-E).
  - Storefront no consume variantes todavía.
  - `webp-imageio` 0.1.6 no mantenida activamente.
  - Objetos orphan de reemplazos anteriores.
  - Cleanup best-effort puede fallar.
- Conclusión: D1 y D2 conviven correctamente. Listo para 2S.10C-E.

### Cierre Fase 2S.10C-E1 URL Stale Variants

- Tipo: implementacion backend + tests + documentacion QA.
- Base: D3 cerrado en commit `c3803da docs(ecommerce): close local WebP derivatives QA`.
- Objetivo: corregir riesgo anti-stale antes de habilitar preferencia publica de variantes WebP.
- Cambios backend:
  - `EcommercePrimaryImageUrlImportApplicationService.confirmFile(...)` desactiva `PRIMARY_OPTIMIZED_WEBP` activa del `ProductAsset` guardado cuando la fila aplica CREATE/UPDATE.
  - `EcommerceCatalogApplicationService.upsertPrimaryProductAsset(...)` desactiva `PRIMARY_OPTIMIZED_WEBP` activa del `ProductAsset` guardado.
- Reglas preservadas:
  - URL import `NO_CHANGE` no desactiva variantes.
  - URL import preview no cambia y sigue sin efectos secundarios.
  - No se generan derivados WebP nuevos en URL import.
  - No se crean `ProductAssetVariant` nuevas en E1.
  - No se borran objetos storage.
  - Partial success por fila se mantiene.
- Validaciones:
  - URL import UPDATE desactiva variante stale del asset afectado.
  - URL import NO_CHANGE conserva variante activa.
  - Admin URL upsert desactiva variante stale del asset afectado.
  - No se desactivan variantes de otro `ProductAsset`.
  - Regresion upload manual D1, Excel + ZIP D2, persistencia de variantes y Storefront contract: PASS.
- Tests ejecutados:
  - Focalizados E1 + regresion D1/D2/Storefront: 87 tests PASS.
  - Backend completo: 442 tests PASS.
- Restricciones cumplidas:
  - No se modifico Storefront, contrato publico ni `primaryImage.url`.
  - No se modifico Admin UI.
  - No se toco staging, deploy, Caddy, DNS, AWS/S3/CloudFront/IAM ni secretos.
  - No se modificaron `.env`, Dockerfile ni `docker-compose.yml`.
  - No se implemento AVIF, responsive images ni `srcset`.
  - No se inicio 2S.10C-E2.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_E1_URL_STALE_VARIANTS_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - Storefront todavia no consume variantes.
  - E2 debe preferir variantes solo si pertenecen al `ProductAsset` primario activo vigente.
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.

### Cierre Fase 2S.10C-E2 Public Image Variant Preference

- Tipo: implementacion backend read-only publica + tests + documentacion QA.
- Base: E1 cerrado en commit `5d2e7df fix(ecommerce): deactivate stale WebP variants for URL assets`.
- Objetivo: preferir `ProductAssetVariant.PRIMARY_OPTIMIZED_WEBP` active/preferred como `primaryImage.url` en API publica ecommerce, con fallback seguro al original.
- Cambios backend:
  - `StorefrontProductReadAdapter.findPublishedProducts(...)` usa variante WebP valida del mismo `ProductAsset` cuando existe.
  - `StorefrontProductReadAdapter.findPublishedProductDetailBySlug(...)` aplica la misma regla.
- Regla implementada:
  - Primero se identifica `ProductAsset` primario activo vigente.
  - Variante valida requiere mismo `product_asset_id`, `variant_kind = PRIMARY_OPTIMIZED_WEBP`, `active = true`, `preferred = true`, `asset_url` no blank.
  - Si no existe variante valida, se devuelve `ProductAsset.assetUrl` original.
  - `altText`, `type` y `displayOrder` permanecen desde `ProductAsset`.
- Contrato publico:
  - `PublicImageResponse(url, altText, type, displayOrder)` sin cambios.
  - No se agregan campos de variantes, `mimeType`, `width`, `height`, `srcset` ni metadata.
- Validaciones:
  - Listado y detalle devuelven WebP cuando existe variante active/preferred valida.
  - Listado y detalle devuelven original sin variante.
  - Variante inactive se ignora.
  - Variante `preferred=false` se ignora.
  - Variante de otro `ProductAsset` se ignora.
  - Variante con URL blank se ignora.
  - Variante stale tras reemplazo URL-only no se devuelve.
  - Regresion E1/D1/D2 y persistencia de variantes: PASS.
- Tests ejecutados:
  - Focalizados E2 + regresion E1/D1/D2: 94 tests PASS.
  - Backend completo: 449 tests PASS.
- Restricciones cumplidas:
  - No se modifico `storefront/`, contrato publico Storefront ni Admin UI.
  - No se toco staging, deploy, Caddy, DNS, AWS/S3/CloudFront/IAM ni secretos.
  - No se modificaron `.env`, Dockerfile ni `docker-compose.yml`.
  - No se modifico generacion de derivados, upload manual, Excel + ZIP ni URL import.
  - No se implemento AVIF, responsive images ni `srcset`.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_E2_PUBLIC_IMAGE_VARIANT_PREFERENCE_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.
  - Cache CDN/Next/Image puede retrasar visibilidad en ambientes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.

### Cierre Fase 2S.10C-E3 Local Public API QA

- Tipo: validacion local y documentacion QA.
- Base: E2 cerrado en commit `b054487 feat(ecommerce): prefer WebP variant in public image response`.
- Objetivo: validar localmente que la API publica ecommerce devuelve correctamente la URL WebP preferida cuando existe variante valida y mantiene fallback seguro al original.
- No se implemento nueva funcionalidad.
- Solo se ejecutaron pruebas y se documento evidencia.
- Endpoints validados:
  - `GET /api/v1/storefront/catalog/products`
  - `GET /api/v1/storefront/catalog/products/{slug}`
- Regla validada:
  - Si existe variante `PRIMARY_OPTIMIZED_WEBP` active/preferred valida del mismo `ProductAsset`, se devuelve esa URL.
  - Si no existe variante valida, se devuelve URL original del `ProductAsset`.
  - `altText`, `type` y `displayOrder` siguen saliendo del `ProductAsset` original.
- Casos validados:
  - Producto con variante active/preferred valida: devuelve URL WebP en listado y detalle.
  - Producto sin variante: devuelve URL original en listado y detalle.
  - Variante inactive: se ignora y devuelve original.
  - Variante preferred=false: se ignora y devuelve original.
  - Variante asociada a otro ProductAsset: se ignora y devuelve original.
  - Variante stale despues de reemplazo URL-only: no se devuelve.
  - Contrato publico: mantiene solo 4 campos sin metadata adicional.
- Tests ejecutados:
  - Focalizados E2 + regresion E1/D1/D2: 103 tests PASS.
  - Backend completo: 449 tests PASS.
- Restricciones cumplidas:
  - No se modifico `storefront/`, Admin UI, contrato publico, staging, deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se modifico generacion de derivados, upload manual, Excel + ZIP ni URL import.
  - No se implemento AVIF, responsive images ni `srcset`.
  - Solo cambios documentales en E3.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_E3_LOCAL_PUBLIC_API_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.
  - Cache CDN/Next/Image puede retrasar visibilidad de cambios en ambientes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - No se ha validado con data real de productos en staging.
- Conclusión: API publica lista para staging smoke. Todos los casos criticos cubiertos por tests de integracion.

### Cierre Fase 2S.10C-S Staging WebP Variant Public API QA

- Tipo: deploy minimo staging + validacion funcional + documentacion QA.
- Base: E3 cerrado en commit `fb0445f docs(ecommerce): close local public WebP API QA`.
- Objetivo: validar en staging el flujo completo de derivados WebP ecommerce.
- No se implemento nueva funcionalidad.
- Solo se ejecuto deploy minimo y se documento evidencia.
- Backup DB staging creado: `/home/ubuntu/inktoy-backups/2s10c-staging-smoke/20260621T160535Z/staging-db-before-2s10c-s.sql`.
- Flyway V19 aplicado correctamente: `success = t`.
- Tabla `ecommerce_product_asset_variants` existe.
- SKU usado: `CUAD`, slug `cuaderno-a4`.
- Upload manual desde Admin staging genero `ProductAssetVariant` WebP.
- ProductAsset original JPG preservado: 13890 bytes.
- ProductAssetVariant WebP creado: 4130 bytes (70.3% reduccion).
- CDN del derivado: HTTP 200, `Content-Type: image/webp`.
- API publica detalle: `primaryImage.url` apunta al derivado WebP.
- API publica listado: `primaryImage.url` apunta al derivado WebP.
- Storefront staging: HTTP 200, imagen visible en incognito.
- Robots.txt mantiene `Disallow: /`.
- Backend/Admin/Storefront responden 200.
- Sin errores criticos en logs.
- Contrato publico sin cambios: solo `url`, `altText`, `type`, `displayOrder`.
- Restricciones cumplidas:
  - No se reconstruyo frontend/Admin ni Storefront.
  - No se toco Caddy, DNS, AWS/S3/CloudFront/IAM, `.env`, Dockerfile, `docker-compose.yml` ni infraestructura.
  - Solo deploy minimo backend.
- Documento QA creado:
  - `docs/qa/PHASE2S10C_STAGING_WEBP_VARIANT_PUBLIC_API_QA.md`
- Resultado: PASS.
- Riesgos residuales:
  - Objetos storage anteriores pueden quedar orphan hasta una fase futura de limpieza segura.
  - Cache CDN/Next/Image puede retrasar visibilidad de cambios en ambientes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - Calidad de conversion WebP depende de `webp-imageio`.
- Recomendacion siguiente: iniciar 2S.10D en Plan Mode, no Build directo.
- Conclusion: Staging smoke PASS. Flujo completo de derivados WebP validado en staging.

### Cierre Fase 2S.10D-B Responsive WebP and AVIF Spike

- Tipo: spike tecnico test-only + documentacion QA.
- Base: 2S.10C-S cerrado en commit `8669877 docs(ecommerce): close staging WebP variant smoke`.
- Objetivo: validar resize responsive WebP y evaluar viabilidad AVIF sin tocar infraestructura, Dockerfile, docker-compose, staging ni contrato publico.
- Cambios realizados solo en `backend/src/test/java` y documentacion.
- No se modifico codigo productivo backend, Storefront, Admin UI, migraciones, `PublicImageResponse`, upload manual, Excel + ZIP, URL import, `.env`, Dockerfile, `docker-compose.yml`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
- Tests agregados:
  - `ResponsiveImageResizeSpikeServiceTest`.
  - `AvifResponsiveSpikeTest`.
- Servicio experimental test-only agregado:
  - `ResponsiveImageResizeSpikeService`.
- WebP responsive validado:
  - JPEG 1600x1200 genera `320w`, `640w`, `960w`, `1280w`.
  - PNG transparente 800x800 genera `320w`, `640w` preservando alpha.
  - No-upscaling: JPEG 240x180 no genera `320w` ni `640w`.
  - Variantes validadas con `EcommerceProductImageBinaryService.validate(...)`.
  - Checksums SHA-256 y `sizeBytes` consistentes.
- Resultado local:
  - `./mvnw.cmd "-Dtest=ResponsiveImageResizeSpikeServiceTest,AvifResponsiveSpikeTest" test`: 5 tests PASS.
- Resultado Docker/Linux:
  - `docker run --rm -v "${PWD}:/workspace" -w /workspace/backend eclipse-temurin:17-jdk-jammy sh ./mvnw "-Dtest=ResponsiveImageResizeSpikeServiceTest,AvifResponsiveSpikeTest" test`: 5 tests PASS.
- AVIF:
  - Estado: BLOQUEADO/NO APTO por ahora.
  - No hay writer/reader ImageIO AVIF en classpath actual.
  - No se agrego dependencia AVIF runtime ni test-scope.
  - No se debe tocar Dockerfile ni instalar paquetes del sistema para habilitar AVIF en 2S.10D-B.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_RESPONSIVE_AVIF_SPIKE_QA.md`
- Resultado: PASS con AVIF BLOQUEADO.
- Riesgos residuales:
  - `webp-imageio` 0.1.6 sigue siendo dependencia no mantenida activamente.
  - Uso de memoria/CPU debe controlarse en implementacion productiva.
  - Calidad visual requiere validacion con imagenes reales.
  - AVIF requiere decision tecnica posterior o queda fuera de 2S.10D.
- Recomendacion siguiente: avanzar a 2S.10D-C Modelo para soportar multiples tamanos WebP activos. Continuar 2S.10D con WebP responsive primero y dejar AVIF para fase posterior.

### Cierre Fase 2S.10D-C Responsive WebP Variants Model

- Tipo: backend modelo/persistencia + migracion Flyway + tests + documentacion QA.
- Base: 2S.10D-B cerrado en commit `4257c2e test(ecommerce): validate responsive image spike`.
- Objetivo: extender el modelo `ProductAssetVariant` para permitir multiples variantes WebP responsive activas por `ProductAsset`, sin generar variantes responsive todavia.
- Migracion creada: `backend/src/main/resources/db/migration/V20__ecommerce_responsive_webp_asset_variants.sql`.
- V20 agrega columnas:
  - `format`.
  - `purpose`.
  - `target_width`.
  - `sort_order`.
- Backfill V20 para filas existentes 2S.10C:
  - `format = WEBP`.
  - `purpose = PRIMARY`.
  - `target_width = width`.
  - `sort_order = 0`.
- Constraints V20:
  - `variant_kind IN ('PRIMARY_OPTIMIZED_WEBP', 'PRIMARY_RESPONSIVE_WEBP')`.
  - `mime_type = 'image/webp'`.
  - `format IN ('WEBP')`.
  - `purpose IN ('PRIMARY', 'RESPONSIVE')`.
  - `target_width > 0`.
  - `sort_order >= 0`.
- Unique activo reemplazado por identidad responsive:
  - `(product_asset_id, variant_kind, format, purpose, target_width) WHERE active = TRUE`.
- Unique `preferred=true` activo por `ProductAsset` preservado.
- Modelo dominio actualizado:
  - `ProductAssetVariantKind.PRIMARY_RESPONSIVE_WEBP` agregado.
  - `ProductAssetVariantFormat.WEBP` agregado.
  - `ProductAssetVariantPurpose.PRIMARY/RESPONSIVE` agregado.
  - `ProductAssetVariant` ahora incluye `format`, `purpose`, `targetWidth`, `sortOrder`.
- Compatibilidad preservada:
  - Constructor compatible mantiene `WEBP/PRIMARY/targetWidth=width/sortOrder=0` para D1/D2.
  - D1 upload manual sigue insertando `PRIMARY_OPTIMIZED_WEBP` como antes.
  - D2 Excel + ZIP sigue insertando `PRIMARY_OPTIMIZED_WEBP` como antes.
  - E2 API publica sigue usando solo `PRIMARY_OPTIMIZED_WEBP active/preferred` para `primaryImage.url`.
  - `PublicImageResponse(url, altText, type, displayOrder)` no cambio.
- Tests ejecutados:
  - `ProductAssetVariantPersistenceIntegrationTest`: 13 tests PASS.
  - Regresion focalizada ecommerce: 96 tests PASS.
  - Backend completo: 457 tests PASS.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_RESPONSIVE_VARIANTS_MODEL_QA.md`
- Resultado: PASS.
- Restricciones cumplidas:
  - No se toco Storefront, Admin UI, contrato publico, `PublicImageResponse`, API responsive, generacion WebP responsive productiva, staging/deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se implemento AVIF ni se permitio `image/avif`.
- Riesgos residuales antes de 2S.10D-D:
  - D debe implementar generacion real de `PRIMARY_RESPONSIVE_WEBP` sin upscaling.
  - Al generar responsive, URL import/Admin URL upsert deberan desactivar tambien variantes responsive activas para evitar stale variants.
  - Cleanup best-effort debe cubrir multiples objetos nuevos por fila.
- Recomendacion siguiente: avanzar a 2S.10D-D WebP Responsive Generation en Build separado, sin API publica responsive, Storefront ni AVIF.

### Cierre Fase 2S.10D-D1 Manual Upload Responsive WebP

- Tipo: backend funcional + tests + documentacion QA.
- Base: 2S.10D-C cerrado en commit `7dad4a8 feat(ecommerce): extend image variants model for responsive WebP`.
- Objetivo: generar variantes `PRIMARY_RESPONSIVE_WEBP` solo para upload manual ecommerce, sin contrato publico responsive.
- Alcance real implementado:
  - Servicio productivo `EcommerceResponsiveWebpVariantGenerationService`.
  - Targets responsive `320w`, `640w`, `960w`, `1280w`.
  - JPEG/PNG only; WebP original se conserva sin responsive.
  - No-upscaling por target.
  - Storage key bajo `/variants/responsive/` con target width y checksums fuente/derivado.
  - Persistencia `PRIMARY_RESPONSIVE_WEBP` con `format=WEBP`, `purpose=RESPONSIVE`, `targetWidth`, `sortOrder`, `active=true`, `preferred=false`.
  - Desactivacion de responsive previas en reemplazo manual.
  - Cleanup best-effort de original, optimized y responsive nuevos ante fallos storage/DB.
- Compatibilidad preservada:
  - `PRIMARY_OPTIMIZED_WEBP` sigue siendo la unica variante `preferred=true`.
  - API publica sigue usando solo `PRIMARY_OPTIMIZED_WEBP active/preferred` para `primaryImage.url`.
  - `PublicImageResponse(url, altText, type, displayOrder)` no cambio.
  - Excel + ZIP y URL import no generan responsive.
- Tests ejecutados:
  - Focalizados iniciales: 47 tests PASS.
  - Regresion ecommerce focalizada: 104 tests PASS.
  - Backend completo: 465 tests PASS.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_D1_MANUAL_UPLOAD_RESPONSIVE_WEBP_QA.md`
- Resultado: PASS local.
- Restricciones cumplidas:
  - No se toco Storefront, Admin UI, contrato publico, `PublicImageResponse`, API publica responsive, Excel + ZIP, URL import, staging/deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se implemento AVIF ni se permitio `image/avif`.
- Riesgos residuales:
  - Calidad visual responsive requiere validacion con imagenes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - Objetos storage anteriores pueden quedar orphan hasta fase futura de limpieza segura.
- Recomendacion siguiente: cerrar commit D1; no iniciar 2S.10D-D2 sin autorizacion explicita.

### Cierre Fase 2S.10D-D2 Binary Import Responsive WebP

- Tipo: backend funcional + tests + documentacion QA.
- Base: 2S.10D-D1 cerrado en commit `dbbaea3 feat(ecommerce): generate responsive WebP variants for manual upload`.
- Objetivo: extender variantes `PRIMARY_RESPONSIVE_WEBP` al flujo Excel + ZIP `confirm-file`, sin cambiar preview ni contrato publico.
- Alcance real implementado:
  - `EcommercePrimaryImageBinaryImportApplicationService` inyecta y reutiliza `EcommerceResponsiveWebpVariantGenerationService`.
  - Targets responsive `320w`, `640w`, `960w`, `1280w`.
  - JPEG/PNG del ZIP generan responsive; WebP original no genera responsive.
  - No-upscaling por target.
  - Persistencia `PRIMARY_RESPONSIVE_WEBP` con `format=WEBP`, `purpose=RESPONSIVE`, `targetWidth`, `sortOrder`, `active=true`, `preferred=false`.
  - Desactivacion de `PRIMARY_OPTIMIZED_WEBP` y `PRIMARY_RESPONSIVE_WEBP` previas en reemplazo por import.
  - Partial success por fila preservado.
  - Cleanup best-effort por fila de original, optimized y responsive nuevos ante fallos storage/DB.
- Compatibilidad preservada:
  - Preview Excel + ZIP sin side effects.
  - `PRIMARY_OPTIMIZED_WEBP` sigue siendo la unica variante `preferred=true`.
  - API publica sigue usando solo `PRIMARY_OPTIMIZED_WEBP active/preferred` para `primaryImage.url`.
  - `PublicImageResponse(url, altText, type, displayOrder)` no cambio.
  - URL import y Admin URL upsert no se modificaron.
- Tests ejecutados:
  - Focalizados D2: 12 tests PASS.
  - Regresion ecommerce solicitada: 115 tests PASS.
  - Backend completo: 470 tests PASS.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_D2_BINARY_IMPORT_RESPONSIVE_WEBP_QA.md`
- Resultado: PASS local.
- Restricciones cumplidas:
  - No se toco Storefront, Admin UI, contrato publico, `PublicImageResponse`, API publica responsive, URL import, Admin URL upsert, staging/deploy, Dockerfile, `docker-compose.yml`, `.env`, Caddy, DNS, AWS/S3/CloudFront/IAM ni infraestructura.
  - No se implemento AVIF ni se permitio `image/avif`.
- Riesgos residuales:
  - Calidad visual responsive requiere validacion con imagenes reales.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
  - URL import/Admin URL upsert no generan responsive por alcance; revisar stale responsive antes de exponer API publica responsive.
  - Objetos storage anteriores pueden quedar orphan hasta fase futura de limpieza segura.
- Recomendacion siguiente: cerrar commit D2; no iniciar API publica responsive ni Storefront responsive sin autorizacion explicita.

### Cierre Fase 2S.10D-F Public Responsive API Backend-Only

- Tipo: backend funcional + tests + documentacion QA.
- Base: 2S.10D-E Plan Mode de contrato publico responsive opcional completado.
- Objetivo: exponer variantes `PRIMARY_RESPONSIVE_WEBP` en `primaryImage` de la API publica ecommerce, sin romper clientes que consumen `primaryImage.url`.
- Alcance real implementado:
  - `PublicImageResponse` mantiene `url`, `altText`, `type`, `displayOrder` y agrega `responsive` opcional.
  - `responsive.variants[]` expone solo `url`, `mimeType`, `width`, `height`.
  - Proyecciones internas cargan el `ProductAsset` primario para consultar responsive variants asociadas.
  - `StorefrontProductReadAdapter` filtra variantes activas `PRIMARY_RESPONSIVE_WEBP`, `format=WEBP`, `purpose=RESPONSIVE`, `mime_type=image/webp`, URL no blank, `width/height/target_width` positivos.
  - Orden publico por `sort_order asc`, `target_width asc`.
  - Listado y detalle comparten el mismo contrato responsive en `primaryImage`.
- Compatibilidad preservada:
  - `primaryImage.url` sigue prefiriendo `PRIMARY_OPTIMIZED_WEBP active/preferred` con URL valida.
  - `primaryImage.url` sigue haciendo fallback a `ProductAsset.assetUrl`.
  - `responsive.variants` no reemplaza ni hace nullable `primaryImage.url`.
  - Cuando no hay responsive validas, `responsive` queda `null` por serializacion actual.
- Tests ejecutados:
  - `StorefrontPublicProductsIntegrationTest`: 30 tests PASS.
  - Regresion ecommerce relacionada: 81 tests PASS.
  - Backend completo: 472 tests PASS.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_F_PUBLIC_RESPONSIVE_API_QA.md`
- Resultado: PASS local.
- Restricciones cumplidas:
  - No se toco Storefront ni `storefront/`.
  - No se toco generacion responsive WebP, upload manual, Excel + ZIP, URL import, AVIF, Flyway/migraciones, auth/autorizacion, endpoints no relacionados, staging/deploy ni infraestructura.
  - No se agregaron `sizes`, `sources` ni `srcSet` como contrato unico.
  - No se implemento responsive para gallery.
  - No se expusieron campos internos (`productAssetId`, storage, checksums, flags, kind/purpose/sort, auditoria, metadata interna).
  - No se implemento AVIF ni se permitio `image/avif`; AVIF queda deferred/blocked.
- Riesgos residuales:
  - Storefront aun no consume `responsive.variants`; la mejora visual/performance requiere subfase frontend futura.
  - Payload de listado crece cuando hay variantes responsive.
  - URL import/Admin URL upsert no fueron modificados por alcance; responsive variants historicas activas sobre el mismo `ProductAsset` pueden requerir anti-stale especifico.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
- Recomendacion siguiente: revision manual y commit; no iniciar consumo Storefront responsive sin autorizacion explicita.

### Cierre Fase 2S.10D-F2 URL Responsive Anti-Stale

- Tipo: backend funcional + tests + documentacion QA.
- Base: 2S.10D-F API publica responsive backend-only completada con PASS.
- Objetivo: desactivar `PRIMARY_RESPONSIVE_WEBP` stale en flujos URL-only antes de consumo Storefront.
- Alcance real implementado:
  - `EcommercePrimaryImageUrlImportApplicationService.confirmFile(...)` ahora desactiva `PRIMARY_RESPONSIVE_WEBP` junto con `PRIMARY_OPTIMIZED_WEBP` al aplicar CREATE/UPDATE.
  - `EcommerceCatalogApplicationService.upsertPrimaryProductAsset(...)` ahora desactiva `PRIMARY_RESPONSIVE_WEBP` junto con `PRIMARY_OPTIMIZED_WEBP` en Admin URL upsert.
  - Tests URL import cubren multiples responsive variants, variantes de otro asset y NO_CHANGE sin desactivacion.
  - Tests Admin URL upsert cubren desactivacion responsive multiple.
  - Test API publica confirma que `responsive.variants` no expone stale tras URL-only replacement y que `primaryImage.url` queda en fallback seguro.
- Compatibilidad preservada:
  - `PRIMARY_OPTIMIZED_WEBP` mantiene comportamiento previo.
  - NO_CHANGE no toca optimized ni responsive.
  - No se generan variantes en URL import/Admin URL upsert.
  - No cambia contrato publico ni semantica de `primaryImage.url`.
- Tests ejecutados:
  - Focalizados anti-stale: 82 tests PASS.
  - Regresion ecommerce relacionada: 113 tests PASS.
  - Backend completo: 473 tests PASS.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_F2_URL_RESPONSIVE_ANTI_STALE_QA.md`
- Resultado: PASS local.
- Restricciones cumplidas:
  - No se toco Storefront ni `storefront/`.
  - No se toco infraestructura, staging/deploy, Dockerfile, `docker-compose.yml`, Caddy, DNS, AWS/S3/CloudFront/IAM, secretos ni `.env` reales.
  - No se crearon migraciones Flyway.
  - No se modifico generacion responsive WebP ni optimized WebP.
  - No se modifico upload manual ni Excel + ZIP confirm-file.
  - No se modifico `PublicImageResponse` ni `StorefrontProductReadAdapter`.
  - No se agregaron `sizes`, `sources`, `srcSet` ni gallery responsive.
  - No se implemento AVIF ni se permitio `image/avif`; AVIF sigue deferred/blocked.
- Riesgos residuales:
  - Storefront aun no consume `responsive.variants`.
  - Objetos storage antiguos asociados a variantes desactivadas no se eliminan en esta subfase.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
- Recomendacion siguiente: revision manual y commit; no iniciar consumo Storefront responsive sin autorizacion explicita.

### Cierre Fase 2S.10D-F3 Local API JSON Smoke + Git Readiness

- Tipo: QA local/API smoke + revision Git + documentacion.
- Base: 2S.10D-F y 2S.10D-F2 completadas con PASS.
- Objetivo: cerrar QA local/API smoke y revision Git antes de 2S.10D-G Storefront consume responsive.
- Estado Git revisado:
  - 14 archivos modificados (F + F2).
  - 2 documentos QA nuevos (F + F2).
  - `StorefrontPublicProductsIntegrationTest.java` contiene tests de F y F2 mezclados.
- Tests smoke ejecutados:
  - `shouldExposeResponsiveWebpVariantsInListAndDetailPrimaryImage`: PASS.
  - `shouldNotReturnStaleVariantAfterUrlOnlyReplacement`: PASS.
  - `confirmFileNoChangeShouldKeepExistingWebpVariantActive`: PASS.
- Contrato JSON validado:
  - `primaryImage.url` sigue presente y mantiene fallback.
  - `primaryImage.responsive.variants[]` aparece cuando existen variantes validas.
  - Cada variant expone solo `url`, `mimeType`, `width`, `height`.
  - No se exponen campos internos.
  - Listado y detalle mantienen el mismo contrato responsive.
  - Backward compatible cuando no hay responsive variants.
- Recomendacion de commit:
  - **Un commit conjunto para F y F2** (no separar).
  - Motivo: `StorefrontPublicProductsIntegrationTest.java` tiene tests que dependen de ambos cambios.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_F3_LOCAL_PUBLIC_RESPONSIVE_JSON_SMOKE_QA.md`
- Resultado: PASS.
- Restricciones cumplidas:
  - No se toco Storefront ni `storefront/`.
  - No se toco infraestructura, staging, deploy, Docker, Caddy, DNS, AWS, secretos ni `.env`.
  - No se modifico backend funcional (solo se valido).
  - No se crearon migraciones.
  - No se implemento AVIF; queda deferred/blocked.
  - No se hizo commit, push ni tag.
- Riesgos residuales antes de 2S.10D-G:
  - Storefront aun no consume `responsive.variants`.
  - Objetos storage antiguos no se eliminan en esta subfase.
  - `webp-imageio` 0.1.6 sigue siendo dependencia runtime no mantenida activamente.
- Recomendacion siguiente: autorizar commit conjunto de F y F2, luego iniciar 2S.10D-G Storefront consume responsive.

### Cierre Fase 2S.10D-G Storefront Responsive Consumption

- Tipo: frontend-only + checks locales + documentacion QA.
- Base: backend responsive publico ya cerrado en `cb6f77e feat(ecommerce): expose responsive variants and prevent stale URL assets`.
- Alcance real implementado:
  - Tipado Storefront para `primaryImage.responsive.variants[]`.
  - Helper seguro para sanitizar, ordenar y deduplicar variants responsive.
  - `ProductImageFrame` extendido con loader conservador de `next/image` y fallback obligatorio a `primaryImage.url`.
  - Home, listado de productos, categoria y detalle pasan variants responsive al componente de imagen.
- Compatibilidad preservada:
  - `responsive.variants` sigue siendo opcional.
  - Si no hay variants validas, el Storefront se comporta igual que antes.
  - `sizes` permanece en frontend.
  - No se uso `<picture>` ni se cambio a `<img>`.
- Checks ejecutados:
  - `npm run build`: PASS.
  - `npm run lint`: PASS.
  - `npx tsc --noEmit`: PASS.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_G_STOREFRONT_RESPONSIVE_CONSUMPTION_QA.md`
- Resultado: PASS local.
- Restricciones cumplidas:
  - No se toco backend, API publica, gallery, AVIF, cache avanzada, staging/deploy ni infraestructura.
  - No se modifico `next.config.ts`.
  - No se rediseño UI.
- Riesgos residuales:
  - No hay tests frontend automaticos dedicados.
  - No se ejecuto smoke runtime de rutas con backend vivo en esta subfase.
  - Warning heredado de multiples lockfiles/Turbopack root sigue no bloqueante.

### Cierre Fase 2S.10D-G-C Local Storefront Runtime Smoke

- Tipo: QA runtime + documentacion.
- Base: 2S.10D-G-B completada con PASS.
- Objetivo: validar runtime local del Storefront con backend vivo antes de autorizar commit.
- Servicios levantados:
  - PostgreSQL: `erp-pos-postgres` (puerto 5432).
  - Backend Spring Boot: `erp-pos-backend` (puerto 8080).
  - Storefront Next.js: `erp-pos-storefront` (puerto 3000).
- Rutas validadas:
  - `/` (pagina de inicio): HTTP 200 OK.
  - `/productos` (listado): HTTP 200 OK.
  - `/categorias/categoria-online-1` (detalle categoria): HTTP 200 OK.
  - `/productos/producto-6` (detalle producto): HTTP 200 OK.
- Validaciones confirmadas:
  - Storefront renderiza correctamente sin errores de JavaScript.
  - `next/image` funciona correctamente con `srcSet` y `sizes`.
  - `primaryImage.url` sigue siendo fallback obligatorio.
  - `responsive.variants` es opcional (backward compatibility confirmada).
  - HTML renderizado es valido y completo.
  - No se uso `<picture>`, se mantiene `next/image`.
- Nota importante:
  - Backend en Docker usa imagen anterior (pre-2S.10D-F).
  - Campo `responsive` no esta presente en respuestas de API.
  - Esto confirma backward compatibility del Storefront.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_GC_LOCAL_STOREFRONT_RUNTIME_SMOKE_QA.md`
- Resultado: PASS.
- Restricciones cumplidas:
  - No se toco backend funcional.
  - No se toco infraestructura.
  - No se toco gallery.
  - No se implemento AVIF (sigue deferred/blocked).
  - No se implemento cache avanzada (sigue diferida).
  - No se hizo commit, push ni tag.
- Riesgos residuales:
  - No se valido consumo real de `responsive.variants[]` (backend no las devuelve).
  - Se validara en staging con backend completo.
- Recomendacion siguiente: autorizar commit de 2S.10D-G-B + 2S.10D-G-C, luego desplegar en staging.

### Cierre Fase 2S.10D-S Staging Responsive Images Smoke

- Tipo: push + deploy minimo staging + smoke funcional + documentacion QA.
- Base: commits locales `cb6f77e` y `2a4645c` ya validados localmente.
- Push realizado a `origin/master`.
- Host staging actualizado desde `fb0445f` hasta `2a4645c` por fast-forward.
- Deploy minimo ejecutado solo sobre `backend` + `storefront`.
- `frontend` Angular, `postgres`, infraestructura, Dockerfile, `docker-compose.yml`, Caddy, DNS, AWS/S3/CloudFront/IAM, secretos y `.env` reales no se modificaron.
- Backend staging aplico V20 existente y quedo arriba.
- API publica staging responde 200 y expone `primaryImage.responsive = null` para `cuaderno-a4`, confirmando despliegue del contrato nuevo sin romper compatibilidad.
- Storefront staging responde 200 en rutas principales y renderiza sin error con `next/image`.
- URL WebP validada: `https://cdn-staging.inktoy.pe/staging/ecommerce/ecommerce/products/1/profiles/1/variants/cuaderno-a4-3fcc61f44cbf-37cfff654eef.webp` -> HTTP 200, `content-type: image/webp`.
- Resultado: PARTIAL.
- Motivo de partial:
  - No existe evidencia en staging de un producto con `responsive.variants[]` poblado.
  - Se valida fallback/backward compatibility, pero no el consumo real de variants responsive end-to-end.
- Documento QA creado:
  - `docs/qa/PHASE2S10D_STAGING_RESPONSIVE_IMAGES_SMOKE_QA.md`
- Riesgos residuales:
  - Falta un producto staging con `PRIMARY_RESPONSIVE_WEBP` activa para validar el flujo completo.
  - Widths responsive especificos y URLs de `responsive.variants[]` quedan pendientes de smoke posterior.

### Cierre Fase 2S.10D-S2 Staging Responsive Variants Real-Data Smoke

- Tipo: smoke staging con datos reales/controlados + documentacion QA.
- Base: staging ya actualizado con `cb6f77e` y `2a4645c`.
- Alcance real ejecutado:
  - Verificacion inicial: staging no tenia ninguna `PRIMARY_RESPONSIVE_WEBP` activa.
  - Se creo producto de prueba via flujos existentes y seguros del sistema.
  - Se genero imagen JPEG 1600x1200 por upload manual staging para forzar variants responsive.
  - Se completo online profile, SEO y publicacion via endpoints admin existentes.
- Resultado API/CDN:
  - API detalle y listado devuelven `primaryImage.url` y `primaryImage.responsive.variants[]` real.
  - Variants observadas: `320w`, `640w`, `960w`, `1280w`.
  - URLs responsive WebP: HTTP 200, `content-type: image/webp`.
  - No se exponen campos internos.
- Resultado Storefront:
  - FAIL runtime al renderizar producto con variants reales.
  - Logs muestran error por pasar `loader: function` a Client Component / `next/image`.
  - El fallo afecta home, listado, categoria y detalle del producto de prueba.
- Restricciones cumplidas:
  - No se modifico backend funcional.
  - No se modifico Storefront funcional.
  - No se toco infraestructura.
  - No se crearon migraciones.
  - No se toco gallery.
  - No se implemento AVIF ni cache avanzada.
- Resultado: FAIL.
- Conclusion:
  - Se requiere subfase correctiva frontend antes de poder cerrar 2S.10D como PASS total.

### Cierre Fase 2S.10D-G-D Storefront Responsive Loader Boundary Fix

- Tipo: correccion frontend-only en Storefront.
- Commit:
  - `96dc6c3 fix(storefront): keep responsive image loader inside client boundary`
- Push a `origin/master`: realizado.
- Staging actualizado a `96dc6c3` por fast-forward.
- Contexto:
  - 2S.10D-S2 valido backend/API/CDN responsive, pero Storefront staging fallo con HTTP 500 al renderizar producto con `primaryImage.responsive.variants[]` real.
  - Error observado: `Functions cannot be passed directly to Client Components ... loader: function`.
- Causa raiz:
  - `ProductImageFrame` Server Component construia una funcion `responsiveLoader` y la pasaba a `next/image`.
  - La funcion cruzaba el boundary Server Component -> Client Component y no era serializable.
- Cambio aplicado localmente:
  - `ProductImageFrame` permanece como Server Component.
  - Nuevo `ProductImageFrameClient` con `"use client"` contiene `next/image` y el custom loader.
  - Solo se pasan props serializables desde servidor a cliente.
- Validaciones locales:
  - `npm run lint`: PASS.
  - `npx tsc --noEmit`: PASS.
  - `npm run build`: PASS.
  - Smoke local Storefront principal: HTTP 200.
- Validaciones staging:
  - API publica `GET /api/v1/storefront/catalog/products/smoke-test-2s10d`: HTTP 200.
  - `primaryImage.url` presente.
  - `primaryImage.responsive.variants[]` real no vacio con `320w`, `640w`, `960w`, `1280w`.
  - URLs WebP responsive: HTTP 200, `content-type: image/webp`.
  - Storefront `/`, `/productos`, `/categorias/categoria-1`, `/productos/smoke-test-2s10d`: HTTP 200 tras estabilizar servicios.
  - Logs Storefront estabilizados sin `Functions cannot be passed directly to Client Components` ni `loader: function`.
- Restricciones respetadas:
  - No backend.
  - No migraciones.
  - No infraestructura.
  - No Dockerfile/docker-compose.
  - No Caddy/DNS/AWS/S3/CloudFront/IAM.
  - No secretos ni `.env` reales.
  - No AVIF.
  - No cache avanzada.
  - No gallery.
  - No `<img>` ni `<picture>`.
  - No se desactivo `responsive.variants[]`.
- Resultado: PASS.
- Observacion operativa:
  - El comando de deploy apunto a `storefront`, pero Docker Compose tambien reconstruyo/recreo `backend` por dependencias del perfil; no hubo cambios funcionales backend ni migraciones.
- Conclusion:
  - 2S.10D puede cerrarse como PASS total para el alcance responsive WebP/API/Storefront actual.
  - AVIF, cache avanzada y gallery responsive permanecen fuera de alcance/diferidos.

### Cierre Documental Final Fase 2S.10D

- Tipo: cierre documental final.
- Documento creado:
  - `docs/qa/PHASE2S10D_FINAL_CLOSURE_QA.md`
- Estado final:
  - PASS para responsive WebP end-to-end, API publica y Storefront.
- Aclaraciones obligatorias mantenidas:
  - AVIF deferred/blocked.
  - Caché avanzada deferred.
  - Gallery responsive fuera de alcance.
- Confirmaciones:
  - No se toco codigo funcional.
  - No se toco backend funcional.
  - No se toco Storefront funcional.
  - No se toco infraestructura.
  - No se creo migracion.
  - No se creo tag.
- Recomendacion de continuidad:
  - 2S.10D queda cerrada.
  - No iniciar otra fase automaticamente.
- Esperar definicion del usuario sobre la siguiente seccion del ERP/POS.

### 4D-2B-2 Angular concurrency-token adoption

- Alcance autorizado: frontend Angular de administracion de series.
- Cambios limitados a modelo, servicio, pantalla y E2E focal simulado.
- No se modifico backend, migraciones, interceptores, guards ni permisos.
- Las mutaciones envian `If-Match` y no reintentan automaticamente ante `412`.
- La lista se recarga una vez tras conflicto y no se aplican cambios optimistas.
- Validaciones: `npm run build` PASS; Playwright focal 3/3 PASS.
- No se hizo commit, push ni tag; el cierre Git queda pendiente de autorizacion.

### 4D-2B-3 Mandatory precondition enforcement

- Alcance: enforcement backend/REST, manejo Angular de `428`, pruebas y documentación del contrato de concurrencia.
- El parser exige un único ETag fuerte de serie; null produce `BillingPreconditionRequiredException` y valores vacíos, débiles, wildcard, listas, overflow o ID distinto producen `400`.
- El handler global traduce ausencia a `428 Precondition Required` con `Cache-Control: no-store` y mensaje estable sin detalles internos.
- Se eliminaron el constructor administrativo sin versión y los overloads de desactivación sin versión; el servicio conserva defensa ante null antes de persistir.
- La emisión interna sigue exenta del header HTTP y conserva lock, `@Version` e incremento de `currentNumber` existentes.
- Angular muestra un mensaje específico para `428`, invalida token/formulario, recarga exactamente una vez y no reintenta ni reaplica cambios.
- Pruebas: focal backend 148/148, REST/Testcontainers 19/19, concurrencia fiscal 9/9, suite backend 642/642, build Angular PASS y Playwright focal 6/6.
- No se crearon migraciones ni se modificaron entidades, repositorios, seguridad, CORS, Auth/JWT, guards, proveedor fiscal o infraestructura.
- No se verificaron clientes externos fuera del repositorio; deben inventariarse y actualizarse antes del rollout productivo.
- Sin commit, push ni tag. QA-FE-1 y 4D-2C permanecen fuera de alcance.

### QA-FE-1A Angular unit-test safety baseline

- Alcance autorizado: runner unitario frontend y pruebas P0/P1 de concurrencia
  de series, sin cambios funcionales.
- Se agregaron dependencias exactas Karma/Jasmine compatibles con Angular
  18.2.x y Node 20/22.
- `angular.json` incorpora exclusivamente el target estable
  `@angular-devkit/build-angular:karma`; build y serve permanecen intactos.
- `tsconfig.spec.json` limita tipos Jasmine al contexto de test.
- Se agregaron 5 tests de servicio y 8 de componente.
- El E2E focal existente falla ante `pageerror` o `console.error` inesperado y
  tolera únicamente el status HTTP que cada escenario simula expresamente.
- El workflow frontend usa lockfile + `npm ci`, ejecuta unit tests, build,
  instala Chromium y corre los seis escenarios simulados de series.
- Evidencia local: unit 13/13 PASS; build PASS; focal E2E 6/6 PASS.
- No-write general: 1 PASS y 2 skipped por credenciales QA ausentes; no se
  declara PASS para esos casos.
- Documento: `docs/qa/QA_FE_1A_ANGULAR_UNIT_BASELINE_QA.md`.
- No se actualizó Angular, CLI, build-angular, TypeScript, Node, npm, RxJS,
  Zone.js, tslib ni Playwright.
- Durante la implementacion original del baseline no se modificaron backend,
  migraciones, Auth/JWT, guards, RBAC, Docker, infraestructura, Storefront,
  MiFact, `.env` o secretos. La correccion backend test-only posterior queda
  registrada en el evento del 2026-10-06.
- En el estado histórico de cierre local, el baseline quedó implementado y
  validado; el registro indicaba que el cierre remoto requería sincronizar el
  commit de publicación con `origin/master` y obtener `success` en CI. Esa era
  la condición pendiente de entonces y no representa el estado actual después
  del evento de cierre definitivo registrado más adelante.
- La puerta de despliegue permanece bloqueada para Angular 18 hasta completar
  NG-UP-NODE, NG-UP-19 y NG-UP-20 y repetir los audits.
- NG-UP-NODE es la siguiente fase habilitable tras cumplir ese criterio;
  majors Angular, QA-FE-2 y 4D-2C siguen diferidas.

### SEC-FE-1A Compatible transitive critical remediation

- Fecha de evaluación: 2026-07-23.
- Alcance: corrección previa dentro del cierre de QA-FE-1A.
- Comparación audit con la misma base pública de advisories:
  - HEAD base: 65 totales (7 low, 19 moderate, 36 high, 3 critical).
  - QA-FE-1A antes de corrección: 64 totales
    (7 low, 19 moderate, 35 high, 3 critical).
  - Después de SEC-FE-1A: 62 totales
    (7 low, 19 moderate, 35 high, 1 critical).
  - Producción antes/después: 8 high, 0 critical.
- Delta QA-FE-1A:
  - no introdujo vulnerabilidades nuevas;
  - `ws 8.20.0 -> 8.21.1` eliminó un high preexistente.
- Corrección lockfile-only:
  - `shell-quote 1.8.3 -> 1.10.0`;
  - `websocket-driver 0.7.4 -> 0.7.5`;
  - `package.json` byte-for-byte intacto;
  - sin direct dependencies, overrides, force o cambios de toolchain.
- Advisories eliminados:
  - `GHSA-w7jw-789q-3m8p`;
  - `GHSA-395f-4hp3-45gv`;
  - `GHSA-mp7j-qc5w-4988`;
  - `GHSA-xv26-6w52-cph6`.
- Este registro de aceptación de 2026-07-23 es histórico: `tar@6.2.1` fue
  aceptado temporalmente hasta NG-UP-20 o 2026-08-22, lo que ocurriera primero.
- Los ocho high productivos son Angular 18 preexistente; un nuevo despliegue
  productivo sigue bloqueado hasta NG-UP-NODE, NG-UP-19 y NG-UP-20.
- Validaciones:
  - `npm ci`: PASS, 951 paquetes.
  - `npm ls --all`: PASS.
  - Unit: PASS, 13/13 y 0 skipped.
  - Build: PASS.
  - E2E focal: PASS, 6/6 y sin errores inesperados.
  - No-write: 1 PASS y 2 skipped autenticados; no se presentan como PASS.
  - Equivalente local del job CI frontend: PASS.
  - Bundle estático sin tooling vulnerable ni `node_modules`: PASS.
- Documento:
  `docs/qa/SEC_FE_1_FRONTEND_DEPENDENCY_TRIAGE.md`.
- El cierre remoto del baseline requiere commit de publicación sincronizado con
  `origin/master` y workflow CI asociado al SHA en `success`; este registro no
  afirma que la condición esté cumplida.
- La puerta de despliegue Angular 18 permanece activa; NG-UP-NODE, majors
  Angular y 4D-2C no se iniciaron.

### SEC-FE-1B Expired tar risk acceptance revalidation

- Revalidación: 2026-10-05.
- Resultado: `RENEW_SHORT_RISK_ACCEPTANCE`.
- Comparación temporal: `CAMBIO_MATERIAL`.
- Audit total actual: 82 findings (6 low, 22 moderate, 51 high,
  3 critical).
- Audit productivo actual: 8 findings (4 moderate, 4 high, 0 critical).
- Nuevo advisory desde 2026-07-23: `GHSA-r292-9mhp-454m / CVE-2026-73566`,
  afecta `tar <=7.5.20` y la primera versión corregida es `7.5.21`; `tar@6.2.1`
  permanece afectado.
- `tar@6.2.1` sigue dev-only, fuera del audit productivo y del runtime, y no
  se ejecuta en los caminos actuales de test/build/E2E/CI. QA-FE-1A no lo
  introdujo ni introdujo sus vulnerabilidades.
- No existe fix compatible dentro de Angular CLI 18 bajo las restricciones
  actuales. La remediación permanece asignada a NG-UP-20.
- La aceptación vence al cerrar NG-UP-20 o el 2026-10-19, lo que ocurra
  primero; no existe renovación automática.
- Restricciones: reauditar ante cualquier cambio de lockfile; no ejecutar
  `ng add` ni `ng update` con paquetes o fuentes no confiables; no procesar
  TAR arbitrarios; no usar overrides ni resolutions; no añadir `tar` como
  dependencia directa artificial.
- Iniciar NG-UP-NODE inmediatamente después del cierre remoto de QA-FE-1A y
  continuar sin pausas innecesarias hasta NG-UP-19 y NG-UP-20.
- QA-FE-1A queda implementada y validada localmente, pero no se declara
  cerrada remotamente hasta publicar su commit, mantener `HEAD == origin/master`
  y obtener `success` en el workflow de ese SHA. El roadmap no cambia.

### QA-FE-1A — backend CI test-isolation correction (2026-10-06)

- El primer workflow remoto de `5cff881af35b40301523c13ac2e3c0e0e15a3a9d`
  informo fallos backend; un re-run los reprodujo.
- Diagnostico: `ROOT_CAUSE_CONFIRMED`. Los defectos eran preexistentes y no
  fueron introducidos por QA-FE-1A. El commit `5cff881` no fue modificado; la
  ejecucion de QA-FE-1A solo hizo visibles fallos anteriores al ejecutarse el
  workflow backend.
- Ecommerce: `TEST_EXPECTATION_DEFECT`; dos tests dependian de encontrar sus
  perfiles en `page=0&size=20` dentro de una base compartida. Se corrigieron
  unicamente los tests con busqueda `q` por slug unico y assertions sobre el
  resultado/readiness del fixture propio.
- ProductCleanup/fiscal: causa principal `TEST_CLEANUP_DEFECT` y factor
  secundario `TEST_FIXTURE_DEFECT`; un fixture sintetico filtraba una serie
  activa `RECEIPT/LOCAL`. ProductCleanup ahora rastrea ownership e IDs y limpia
  solo sus filas en orden FK. Una serie preexistente se conserva.
- La constraint `uq_billing_series_doc_type_environment_active` sigue intacta.
  `FiscalSendTransactionBoundaryIntegrationTest` no fue modificado; no se
  justifico endurecimiento adicional.
- QA local: Ecommerce 21/21; ProductCleanup 22/22; fiscal 16/16; los dos
  ordenes cruzados 38/38 cada uno; las tres clases 59/59; `clean verify`
  completo 642/642, `BUILD SUCCESS`, 0 failures/errors/skipped.
- Cambios backend exclusivamente test-only. No se modificaron frontend,
  codigo productivo, Flyway/migraciones, CI, Docker, Auth/JWT ni la constraint.
- En ese momento, QA-FE-1A permanecia abierta a la espera de su cierre remoto;
  esa afirmacion es historica y queda reemplazada por el evento de cierre
  definitivo registrado a continuacion.
- Esta actualizacion historica no ejecutaba commit, push, tag ni workflow.

### QA-FE-1A — remote closure (2026-10-06)

- Commit final publicado: `adab03b7ed034cf66ec4d7b895acd6734500725c`.
- Mensaje: `test(backend): isolate integration tests for ci`.
- Push normal fast-forward a `master`; no hubo amend, force push, merge,
  rebase ni tag.
- Workflow GitHub Actions: run `37500375922`, resultado completo `success`.
- Frontend: PASS; unit tests 13/13; E2E focal 6/6.
- Backend: PASS; 642 tests, 0 failures, 0 errors y 0 skipped.
- Al cierre: `HEAD == origin/master`, 0 ahead/behind, working tree limpio y
  sin tag.
- QA-FE-1A queda CERRADA.
- NG-UP-NODE queda DESBLOQUEADA pero no iniciada ni implementada. Su Plan Mode
  definio una baseline tecnica pendiente de implementacion.
- NG-UP-19, NG-UP-20, NG-UP-CF, NG-UP-21, QA-FE-2 y 4D-2C siguen sin iniciar.

### NG-UP-NODE — Node/npm toolchain alignment (2026-10-06)

- Estado: IMPLEMENTADA con QA funcional local PASS; resultado integral
  `CORRECTION_REQUIRED` por aumento material de critical en el audit.
  Pendiente de triage/decision separada antes del cierre Git/CI; no cerrada
  y sin commit, push o tag de esta fase.
- Entrada: `master`, HEAD y `origin/master`
  `e4cb9146d6a08f76a42f817fb119411aa22d2b50`, working tree limpio,
  sin tag.
- `frontend/.nvmrc` fija Node `22.23.3`; `frontend/package.json` fija
  Node `22.23.3` y npm `10.9.9` mediante `devEngines` sin tocar dependencias.
  El Node local `22.16.0` y npm local `10.9.2` fueron rechazados por
  `EBADDEVENGINES` en pruebas separadas; la baseline exacta funciono.
- GitHub Actions frontend lee `frontend/.nvmrc` mediante
  `actions/setup-node@v4`; conserva cache npm y los pasos existentes.
  Backend CI no se modifico. El build stage Docker usa
  `node:22.23.3-alpine3.24`; runtime Nginx intacto.
- `frontend/package-lock.json` permanecio byte-for-byte intacto (SHA-256
  inicial y final:
  `F5687FB19205807537E5A705E25AFB8147E03931EE7C3F059985863331CEA344`).
- QA local bajo Node `v22.23.3` y npm `10.9.9`: `npm ci` PASS (955 paquetes),
  `npm ls --all` PASS, `npm test` 13/13 PASS (0 skipped), `npm run build`
  PASS y `npm run e2e:billing-series:ci` 6/6 PASS. Chromium se ejecuto
  en contenedor temporal; el primer intento unitario fallo por aislamiento
  de namespaces y paso al repetir con `CHROMIUM_USER_FLAGS=--no-sandbox`
  solo en ese contenedor, sin modificar codigo ni test config.
- Imagen `node:22.23.3-alpine3.24` verificada: Node `v22.23.3`, npm
  `10.9.9`. El primer Docker build no pudo cargar un symlink de
  `node_modules/.bin` desde el contexto Windows; la repeticion con copia
  temporal sin dependencias/artefactos paso (`npm ci`, Angular build y
  runtime Nginx sin Node/npm). No se publico imagen.
- Audit actualizado sin fix: completo 83 (6 low, 22 moderate, 51 high,
  4 critical); produccion 8 (4 moderate, 4 high, 0 critical). Respecto de
  SEC-FE-1B (82, con 3 critical), el nuevo critical es
  `GHSA-pqg4-j6r4-53mv` sobre `shell-quote@1.10.0`, via
  `@angular-devkit/build-angular -> webpack-dev-server -> launch-editor`.
  El advisory se incorporo a GitHub el 2026-10-06; es tooling dev-only,
  no un cambio de dependencias causado por esta fase. Requiere triage
  separado; no se altero el riesgo aceptado de `tar@6.2.1` (vence con
  NG-UP-20 o 2026-10-19, lo primero).
- No-write autenticado no se repitio sin credenciales QA verificadas; su
  ausencia no se presenta como PASS. No se modificaron Angular, backend,
  Storefront, tests, migraciones, `.env` ni secretos. NG-UP-19/20/CF/21,
  QA-FE-2 y 4D-2C siguen sin iniciar.

### SEC-FE-1C — GHSA-pqg4-j6r4-53mv shell-quote remediation (2026-10-06)

- Estado: `PASS LOCAL`; gate de seguridad resuelto antes del cierre de
  NG-UP-NODE. NG-UP-NODE sigue abierta, pendiente de revision Git/CI, y
  NG-UP-19 no se inicio.
- Advisory `GHSA-pqg4-j6r4-53mv / CVE-2026-102422`, origen
  `PREEXISTING_DEPENDENCY_NEW_ADVISORY`, reachability
  `VULNERABLE_CODE_NOT_REACHED`, decision `REMEDIATE_BEFORE_NG_UP_NODE_CLOSE`.
- La operacion npm acotada bajo Node `22.23.3`/npm `10.9.9` resolvio
  naturalmente `shell-quote@1.10.0 -> 1.12.0` dentro de `^1.8.3`; solo
  cambiaron version, resolved e integrity de su nodo en
  `frontend/package-lock.json`. Sin dependencia directa, override, resolution
  ni cambio SEC-FE-1C en `frontend/package.json`.
- QA: `npm ci` PASS; `npm ls --all` PASS; unit 13/13 PASS; Angular build
  PASS; E2E focal 6/6 PASS; bundle sin tooling afectado; Docker build PASS
  y runtime Nginx sin Node/npm. La adaptacion `--no-sandbox` de Chromium
  fue exclusivamente para el contenedor temporal de tests.
- Audit completo: 83 (6 low, 22 moderate, 51 high, 4 critical) antes y
  82 (6 low, 22 moderate, 51 high, 3 critical) despues; GHSA y finding
  `shell-quote` ausentes. Audit produccion: 8 (4 moderate, 4 high,
  0 critical), sin cambio. `tar@6.2.1` intacto; su aceptacion temporal
  no se renueva y vence con NG-UP-20 o 2026-10-19, lo primero.
- Evidencia detallada: `docs/qa/SEC_FE_1_FRONTEND_DEPENDENCY_TRIAGE.md`.
  Los ocho cambios NG-UP-NODE se conservaron. Sin commit, push ni tag.

### NG-UP-19 — Angular 18 → Angular 19, implementación y QA local (2026-10-07)

- Estado: **NG-UP-19 IMPLEMENTADA Y VALIDADA LOCALMENTE, PENDIENTE DE CIERRE GIT/CI**. No existe SHA de cierre ni resultado remoto de CI para esta fase.
- Base: `master`, `HEAD == origin/master == ff7f2ee7e984a9744f2c54979943c08161e9c6bd`, working tree inicial limpio y sin tag. Node portable `22.23.3`, npm/npx `10.9.9` en la sesión PowerShell `19657`; `devEngines` no se cambió.
- Baseline: Angular runtime/compiler-cli `18.2.13`, CLI/build-angular `18.2.12`, zone.js `0.14.10`, TypeScript `5.5.4`, RxJS `7.8.1`. Hash SHA-256 inicial de `frontend/package-lock.json`: `33B65DF001263708E13266B61F3CFBED03BB50441CE5609E4245A09A23000EDDC`; el primer `npm ci` no lo alteró.
- Comando oficial: `npx ng update '@angular/cli@^19' '@angular/core@^19'`. El runner instaló temporalmente CLI `22.2.1` para ejecutar la actualización, pero las dependencias finales son Angular/compiler-cli `19.2.25`, CLI/build-angular `19.2.27` y zone.js `0.15.1`. No se agregaron dependencias directas; TypeScript, RxJS, tslib, Karma/Jasmine y Playwright conservaron sus versiones.
- Migration obligatoria: retirada mecánica de `standalone: true` en 66 componentes. Las migrations sin cambios fueron PendingTasks, BootstrapContext, imports SSR y opciones de `angular.json`. Se omitieron expresamente las opcionales `provide-initializer` y `use-application-builder`; `angular.json`, builder `application` y Karma no cambiaron.
- QA: `npm ci` final PASS; `npm ls --all` PASS; unit 13/13 PASS, 0 skipped; Angular build PASS; Playwright focal de series 6/6 PASS. No-write general: 1 PASS y 2 skipped autenticados por falta de `E2E_QA_USER`/`E2E_QA_PASSWORD`, sin credenciales inventadas. Warnings limitados a paquetes deprecated y a `NO_COLOR`/`FORCE_COLOR` en Playwright; no hubo warning del build productivo.
- Audit sin fix: completo 82 → 50 findings (critical 3 → 2); productivo 8 → 8 (critical 0 → 0). En los IDs directos de advisory, 51 desaparecen, 71 persisten y 2 aparecen. El high nuevo `GHSA-gcq2-9pq2-cxqm` afecta `http-proxy-middleware@3.0.5` en tooling dev-only; la configuración actual no invoca `fixRequestBody` ni adapta multipart, por lo que no se observó la ruta vulnerable. El low nuevo `GHSA-g7r4-m6w7-qqqr` afecta `esbuild@0.28.0` solo en su servidor de desarrollo Windows. Ambos hallazgos residuales se registran para seguimiento separado; ninguno aparece en el audit productivo.
- Triage de cierre read-only: resultado `RESIDUAL_RISK_DOCUMENTATION_AND_CLOSE_ALLOWED`. El High se clasifica `NON_REACHABLE_DEV_TOOLING_RESIDUAL`, no se rebaja su severidad; reevaluar ante SSR, cambios de proxy o uso de `fixRequestBody`. Angular 19.2.27 fija `http-proxy-middleware@3.0.5`, sin entrada natural de `3.0.7`; la remediación soportada se difiere a NG-UP-20. El Low de esbuild no alcanza `--serve` con `servedir` en Windows; Angular 19 fija `0.28.0`, sin parche transitivo natural. No se usaron overrides, resolutions ni dependencias directas artificiales.
- `shell-quote@1.12.0` y su ruta permanecen seguros frente a `GHSA-pqg4-j6r4-53mv`. `tar@6.2.1` permanece dev-only por `@angular/cli → pacote`; su aceptación previa vence al cerrar NG-UP-20 o el 2026-10-19, sin renovación.
- Bundle productivo sin huellas de shell-quote, launch-editor, webpack-dev-server, tar/pacote. Docker build PASS con el Dockerfile inalterado y contexto temporal fuera del repositorio; runtime Nginx con bundle, sin Node/npm/npx ni `node_modules`; imagen solo local.
- Archivos de implementación: `frontend/package.json`, `frontend/package-lock.json` y los 66 componentes tocados por la migration oficial. Documentación de esta fase: este registro, `docs/ai/CURRENT_STATUS.md` y `docs/qa/NG_UP_19_ANGULAR_18_TO_19_QA.md`. Backend, Storefront, CI, Dockerfile, migraciones DB, `.env` y secretos intactos. Sin `--force`, overrides, resolutions, `npm audit fix`, commit, push ni tag. NG-UP-20/CF/21, QA-FE-2 y 4D-2C no se iniciaron.

### NG-UP-20 — Angular 19 → Angular 20, implementación y QA local (2026-10-07)

- Estado en el checkpoint de QA local previo al cierre remoto: **NG-UP-20 IMPLEMENTADA Y VALIDADA LOCALMENTE, PENDIENTE DE CIERRE GIT/CI**. En ese momento aún no había SHA ni workflow remoto NG-UP-20; el cierre actual está registrado en la entrada siguiente. El registro NG-UP-19 anterior es histórico: esa fase ya quedó cerrada y publicada en `5ee416dbb6c430fec28a89555e739daaa07e5f58` con workflow `37636659581` en `success`.
- Base NG-UP-20: `master`, `HEAD == origin/master == 5ee416dbb6c430fec28a89555e739daaa07e5f58`, árbol limpio y sin tag. Node portable `22.23.3`, npm/npx `10.9.9` activados solo en la sesión de ejecución. Baseline Angular/compiler-cli `19.2.25`, CLI/build-angular `19.2.27`, TypeScript `5.5.4`, RxJS `7.8.1`, zone.js `0.15.1`, tslib `2.6.3`; SHA-256 inicial del lockfile `4351F1D628A3A555BAA581008DF4093FB4F60231C3D33557AFDB091C7D855045`.
- Comando oficial: `npx ng update '@angular/cli@20.3.39' '@angular/core@20.3.33'`, ejecutado sin `--force` ni `--allow-dirty`. El runner instaló temporalmente CLI `20.3.39`; dependencias finales Angular runtime/compiler-cli `20.3.33`, CLI/build-angular `20.3.39`, TypeScript `5.9.3`. RxJS, zone.js, tslib, Karma/Jasmine y Playwright conservaron sus versiones. La migration obligatoria `previous-style-guide` añadió defaults de schematics a `frontend/angular.json`; las demás obligatorias no cambiaron archivos. No se ejecutaron las opcionales `use-application-builder`, `control-flow-migration` ni `router-current-navigation`; source, tests, bootstrap y routing intactos.
- `npm ci` inicial y final PASS; `npm ls --all` PASS. Unit 13/13 PASS, sin skipped; build productivo PASS sin warning; E2E focal de series 6/6 PASS. No-write general: login 1 PASS y 2 autenticados skipped por falta de credenciales QA verificadas; no se cuentan como PASS. Warnings: deprecations npm, `NO_COLOR`/`FORCE_COLOR` de Playwright y avisos de line endings LF/CRLF de Git, sin regresión de build.
- Audit completo del baseline y lock final con el mismo registry: 50 (3 low, 13 moderate, 32 high, 2 critical) → 23 (0 low, 5 moderate, 18 high, 0 critical). Audit `--omit=dev`: 8 (4 moderate, 4 high, 0 critical) → 0. Comparación de advisory IDs: 44 eliminados, 29 persistentes, 0 nuevos. Los 23 findings restantes son de tooling dev-only y siguen sujetos a triage en fases de seguridad separadas; `npm audit` completo devuelve exit code 1 por ellos, no por error de ejecución.
- Gates específicos en el checkpoint local: `http-proxy-middleware@3.0.7` más una copia `2.0.10` fuera del rango de `GHSA-gcq2-9pq2-cxqm`; `esbuild@0.28.1` fuera de `GHSA-g7r4-m6w7-qqqr`; `shell-quote@1.12.0` sin `GHSA-pqg4-j6r4-53mv`. El finding agregado de `http-proxy-middleware` aún figura en el audit por otras rutas/advisories, pero **no** por el GHSA objetivo. `tar@6.2.1` desapareció: única copia `tar@7.5.22` por `pacote@21.5.1`; no hay finding/advisory de tar actual. En ese checkpoint se registró `TAR_ACCEPTANCE_RESOLVED` localmente, sin renovar la aceptación previa; su cierre formal consta en la entrada remota siguiente.
- Bundle inspeccionado sin tooling afectado. Docker build local con Dockerfile vigente y contexto temporal sin `node_modules` de Windows: PASS. Imagen final Nginx con bundle y sin Node, npm ni `node_modules` de desarrollo; imagen no publicada. No se modificaron Dockerfile ni CI.
- Archivos modificados en la implementación NG-UP-20: `frontend/package.json`, `frontend/package-lock.json`, `frontend/angular.json` y los documentos entonces preparados (`docs/ai/CURRENT_STATUS.md`, este archivo y `docs/qa/NG_UP_20_ANGULAR_19_TO_20_QA.md`). No se tocó backend, DB/Flyway, Storefront, `.env`, secretos, `.nvmrc` ni `devEngines`. Sin dependencia directa artificial, overrides, resolutions, `npm audit fix` ni Angular 21. En el checkpoint previo aún no se habían hecho commit, push ni tag; el commit funcional y su publicación se detallan en la entrada siguiente. NG-UP-CF, NG-UP-21, QA-FE-2 y 4D-2C seguían sin iniciar en ese checkpoint.

### NG-UP-20 — cierre remoto Git/CI (2026-10-07)

- Estado: **CERRADA**. El commit funcional `e2ea2204d6982039d7523d90e6b967a0f1cfcb59` (`feat(frontend): upgrade Angular to 20`; parent `5ee416dbb6c430fec28a89555e739daaa07e5f58`) se publicó por push normal en `master`.
- Workflow `ci` **37700778791**: evento `push`, rama `master`, SHA `e2ea2204d6982039d7523d90e6b967a0f1cfcb59`, resultado `completed / success`. Frontend: Node `22.23.3`, npm `10.9.9`, unit 13/13, build y E2E focal 6/6 PASS. Backend: 642 tests, 0 failures, 0 errors, 0 skipped; PASS.
- Cierre de seguridad: `GHSA-gcq2-9pq2-cxqm` y `GHSA-g7r4-m6w7-qqqr` remediados en el árbol instalado; `GHSA-pqg4-j6r4-53mv` sin regresión. `tar@6.2.1` ausente, sin sustituto vulnerable identificado; **`TAR_ACCEPTANCE_RESOLVED — CERRADA`**. Audit completo: 23 findings dev-only (5 moderate, 18 high) documentados para seguimiento; audit productivo: 0. No se afirma que los hallazgos de desarrollo sean automáticamente no explotables.
- Git tras el cierre funcional: `HEAD == origin/master == e2ea2204d6982039d7523d90e6b967a0f1cfcb59`, 0 ahead/behind, working tree limpio, sin tag. Evidencia detallada local/remota en `docs/qa/NG_UP_20_ANGULAR_19_TO_20_QA.md`; las pruebas autenticadas no-write locales permanecen identificadas como skipped por falta de credenciales QA verificadas.
- Roadmap: NG-UP-CF **DESBLOQUEADA, NO INICIADA**; NG-UP-21, QA-FE-2 y 4D-2C **NO INICIADAS**. Sin cambios funcionales adicionales.

### NG-UP-21 — integración fast-forward y cierre técnico Git/CI (2026-10-09)

- Base `ab80f369aba424db0f5fb2dab9425af513f634e3`, rama chore/ng-up-21-selective. Checkpoints originales `06b670c13e61c27dcb52c36be142b2692991c241` y `1bca1f4dee128bf4cb14d771e2419d4030c53ad4` preservados. Commit final `8e86248e348594ccb49639242f071e57f35ccc92`, mensaje `fix(frontend): preserve Angular 21 dialog keyboard behavior`, incluye migración bootstrap ZoneJS y corrección focal de teclado.
- Alcance acumulado: package.json, package-lock.json, tsconfig.json, main.ts, confirm-dialog.component.ts y nuevo spec. Targets Angular/compiler-cli 21.2.25, CLI/build-angular 21.2.26, TypeScript 5.9.3. Siete migraciones oficiales individuales documentadas en `docs/qa/NG_UP_21_ANGULAR_20_TO_21_QA.md`; control flow, templates, routing e interceptor conservados.
- Fast-forward a master sin merge commit; prepush 3 ahead / 0 behind; push normal PASS. Sin rebase/amend/squash/force/tags; rama local conservada.
- CI funcional [37891729204](https://github.com/Brian0261/erp-pos/actions/runs/37891729204), push/master/SHA exacto, completed/success. Frontend Node 22.23.3/npm 10.9.9, npm ci, unit 14/14, build y E2E focal 6/6 PASS. Backend 642 tests, 0 failures/errors/skipped. QA local previa reutilizada sin repetir: no-write 1 PASS y 2 SKIPPED por credenciales; ZoneJS/asíncronas/teclado/Docker/Nginx PASS.
- Audit completo 13 entradas dev-only (11 High, 2 Moderate), dos advisories de origen preexistentes; productivo 0. Exposición y límites documentados, sin afirmar ausencia general de riesgo ni aplicar audit fix/overrides/resolutions. Gates HPM/esbuild/shell-quote sin regresión; aceptación tar continúa cerrada.
- Al redactar: técnicamente cerrada por CI funcional; cierre formal condicionado al único commit documental autorizado y su CI, sin predecir SHA/resultado. Documentos: CURRENT_STATUS.md, CHANGE_CONTROL.md y nuevo QA NG-UP-21. Sin cambios funcionales en este cierre.
- Estado vigente: NG-UP-20 CERRADA; NG-UP-CF POSPUESTA; QA-FE-2 DESBLOQUEADA, NO INICIADA; 4D-2C NO INICIADA. Entradas previas históricas. Sin fases posteriores iniciadas.

## QA-FE-RISK-1A — cierre funcional Git/CI (2026-10-10)

- Alcance funcional: `frontend/src/app/features/sales/pos-page.component.ts`,
  `frontend/src/app/features/sales/components/pos-full-cart-modal.component.ts`
  y `frontend/src/app/features/sales/pos-page.component.spec.ts`.
- Preflight: rama `master`; base local/remota
  `0a7f7262668738619d82fa62ae8d08d60c146871`; ahead/behind 0/0; exactamente
  esos tres archivos pendientes; sin tag. Revisión final y whitespace PASS.
- Commit funcional publicado por push normal:
  `6fff339c9afb5f1355c8050a61725337d294b8ef`
  (`fix(pos): reconcile discounts after quantity changes`). Sin amend, squash,
  rebase, force push ni tag.
- CI funcional [`38071154879`](https://github.com/Brian0261/erp-pos/actions/runs/38071154879):
  `ci`, `push` a `master`, SHA exacto, `completed / success`. Frontend:
  instalación PASS, unitarios 22/22 PASS, build PASS, E2E focal 6/6 PASS.
  Backend: `./mvnw -B clean verify`, 642 tests, 0 failures/errors/skipped,
  `BUILD SUCCESS`.
- QA local anterior: reproducción más siete casos 8/8, unitarios 22/22, build,
  E2E focal 6/6 PASS; no-write 1 PASS y 2 SKIPPED por falta de credenciales QA.
  Se reutilizó la evidencia sin volver a ejecutar pruebas locales. No hubo
  operaciones comerciales reales.
- La reconciliación limita el descuento al subtotal efectivo de su propia
  línea; cantidad/stock y descuento se guardan coherentemente, se reparan
  borradores inválidos y el checkout revalida importes. Los riesgos de vuelto,
  pagos mixtos, decimales/redondeo, cantidades fraccionarias, revaloración y
  reglas fiscales siguen explícitamente fuera de alcance.
- La corrección tiene CI funcional satisfactorio. El cierre formal continúa
  condicionado al commit documental autorizado y al `ci` exitoso de su SHA; no
  se predice su resultado. Evidencia: `docs/qa/QA_FE_RISK_1A_POS_MONETARY_QA.md`.
- No iniciar QA-FE-2, 4D-2C ni fases/correcciones adicionales en este cierre.

### QA-POS-MONEY-2 — cierre funcional remoto (2026-10-10)

- Autorización limitada al cierre formal Git/CI de pagos mixtos, vuelto y
  conciliación de caja; no autorizó operaciones comerciales reales ni fases
  posteriores.
- Preflight: `master`, base local/remota
  `e69bae8ffc822af47055f3702c0a22007d1e3bfc`, 0 ahead/behind; working tree
  contenía exclusivamente los diez archivos funcionales autorizados, sin tag.
  Revisión de diff y whitespace sin hallazgos fuera de alcance.
- Commit funcional único: `b2e4f2fc27f21ce39dd926886057cc3a7405603e`
  (`fix(pos): reconcile mixed payments, change and cash closing`), push normal
  a `master`; sin reescritura de historial ni tag.
- CI [`38102775218`](https://github.com/Brian0261/erp-pos/actions/runs/38102775218),
  evento `push`, `master`, SHA exacto, `completed / success`. Backend:
  `./mvnw -B clean verify`, 664 tests, 0 failures/errors/skipped, `BUILD
  SUCCESS`; `PosMoneyIntegrationTest` 11/11 PASS. Frontend: unitarios 32/32,
  build y E2E focal 6/6 PASS.
- QA local previa reutilizada, sin repetir. No-write autenticado: 1 PASS y 2
  SKIPPED por falta de credenciales verificadas. Tests de integración con
  PostgreSQL 16 aislado por Testcontainers y fixtures sintéticos; verificaron
  persistencia, conciliación y rollback. No hubo operaciones comerciales reales.
- El siguiente y único paso autorizado es el commit documental y CI de
  `CURRENT_STATUS.md`, este documento y
  `docs/qa/QA_POS_MONEY_2_PAYMENTS_CASH_QA.md`. No declarar el cierre formal
  hasta comprobar ese segundo workflow.
- Riesgos fuera de alcance: política monetaria general de redondeo, cantidades
  fraccionarias, revaloración de precios y reglas fiscales/comprobantes. No
  iniciar QA-FE-2, 4D-2C ni otras fases como parte de este cierre.

### QA-E2E-AUTH-1A — implementación y QA local (2026-10-12)

- Autorización: implementar exclusivamente gate autenticado no-write efímero,
  validarlo localmente y documentarlo; sin publicación ni infraestructura comercial.
  Base `master` / `origin/master` `98280045d0b5223034f03b708ab4c206085cf637`,
  0/0, working tree limpio y sin tag antes de comenzar.
- Se añadió launcher Spring test-only, atestación JDBC previa a Flyway,
  fixtures sintéticos CAJERO/ALMACENERO y filtro mandatory no-write antes de
  negocio. Auth/JWT/RBAC productivos no se modificaron. Jar productivo sin QA.
- Orquestador Node aprobado: red namespace `none`, sin rutas/puertos expuestos,
  capacidades eliminadas, raíz read-only, datos/sesiones en tmpfs. Se verifican
  container ID/etiquetas, marcador PostgreSQL/system ID, datasource efectivo,
  PID/perfil y proxy Angular. Señuelos propios demuestran aislamiento sin depender
  de rutas Playwright ni sondear destinos reales.
- E2E deja de depender de credenciales manuales/skip: login real, storageState
  privado reutilizable, guard de contexto, bloqueo de service workers/WebSockets,
  negativos y conteo exacto. No se exportan sesiones, tokens ni reportes sensibles.
- CI añade únicamente `e2e-auth`, mínimo privilegio y mismo orquestador.
  Scripts npm actualizados sin dependencias/lockfile.
  Extras test-only indispensables: Dockerfile de herramientas separadas y
  `safety-policy.cjs` compatible con loader Playwright; inventario en QA.
- Evidencia: focal backend 8/8; suite completa 672/672, 0 failures/errors/skipped;
  seguridad 12/12, gate 3/3 sin omisiones (1 público + 2 autenticados), setup
  1/1 separado; Angular 32/32, build PASS y series 6/6. Corrida final
  `node e2e/qa/run-qa.mjs --headed --regression`, runId
  `95920f9227aa566e488bd635`, exit 0 y cleanup PASS. Gate headless también PASS.
  Fallos de entorno intermedios no se contaron como ejecuciones completas exitosas.
- QA local **PASS_LOCAL**. `git diff --check` sin errores. Solo cambios autorizados
  test-only/E2E/scripts/CI/docs; sin fuentes funcionales, `.env`, migraciones,
  Compose comercial, cambios a Karma/Jasmine ni transacciones comerciales reales.
- Cierre formal autorizado por separado: revisión de seguridad sin cambios de
  código; commit funcional único
  `ce869d0b1751d2f88474b2c2f06cdf9f6e6afc92`
  (`test(e2e): add isolated authenticated no-write CI gate`), 21 archivos del
  grupo A. Los tres documentos del grupo B permanecieron pendientes. Fetch
  confirmó remoto base intacto y 1 ahead/0 behind; push normal a master.
- CI funcional [38289820058](https://github.com/Brian0261/erp-pos/actions/runs/38289820058),
  `ci`, push/master/SHA exacto, **completed/success**. Backend: clean verify,
  672 tests, 0 failures/errors/skipped, E2eQaSafetyTest 8/8; frontend: npm ci,
  Angular 32/32, build y series 6/6 PASS. e2e-auth: 3 PASS/0 FAIL/0 SKIPPED,
  setup 1 PASS, seguridad 12 PASS; runId `9a6469a8680ba9508f16dc6e`.
- Logs remotos verifican ausencia de QA en jar productivo, atestación DB previa
  a Flyway, rechazos de marcador/datasource, red sin rutas y señuelos inaccesibles,
  identidad backend/proxy/datasource/filtro, doble no-write y cleanup propio PASS.
  Sin operaciones comerciales ni exportación de sesiones; 0 artefactos publicados.
  QA local reutilizada sin repetir suites.
- Estado al preparar el commit documental: **QA-E2E-AUTH-1A: CI funcional
  validado; cierre documental remoto pendiente**. Publicar solo estos tres docs
  y verificar después el segundo CI exacto; no anticipar su resultado.
- Sin tags, amend, rebase ni force push. `master` reportó `protected=false`;
  e2e-auth automático no se presenta como requisito administrativo. Protección,
  rulesets y required checks no modificados; requieren autorización separada.
- No iniciar QA-FE-2, 4D-2C ni NG-UP-CF. Riesgos y límites, requisitos del runner,
  inventario y evidencias en `docs/qa/QA_E2E_AUTH_1_QA.md`.

### MONEY-CHECKOUT-P1 — consolidacion documental local (2026-10-17)

- Alcance exclusivo: registrar evidencia previamente obtenida de P1-A, P1-B y
  la corrección UX final en `docs/qa/MONEY_CHECKOUT_P1_QA.md`,
  `docs/ai/CURRENT_STATUS.md` y este control. No se modifican código, pruebas,
  migraciones ni los 60 archivos funcionales ya presentes en el worktree.
- Base `0548931f01239735c6fad58da4ed4710cfca51fb`; rama
  `feat/money-checkout-p1`; `master` y `origin/master` permanecen en la base.
  Worktree inicial con 60 cambios funcionales previos, staging vacío y sin
  commits locales nuevos. Originales y respaldos MONEY-QA-0 permanecen
  preservados; Angular D original queda excluido de este alcance.
- El trabajo funcional incorpora representación decimal explícita para
  checkout, confirmaciones de precio/total autoritativas en backend, controles
  transaccionales de stock/productos, conversión confirmada de cotización y
  registro de idempotencia V27 por actor/operationId/hash. El detalle de
  validación HTTP, replay, conflicto de contenido y tombstone queda en la QA.
- Evidencia local anterior reutilizada, no reejecutada: P1-A Angular 59 PASS,
  build PASS y reproducción D PASS; P1-B backend focal 147 PASS, Angular 90
  PASS, build PASS, V27/Flyway en PostgreSQL aislado PASS y E2E autenticado
  no-write aislado PASS; UX 57 PASS (12 nuevos), build y diff-check PASS,
  comparaciones 1/5/100 productos y cuatro viewports PASS. Conteos por fase
  corresponden a ejecuciones distintas, no deben sumarse ni presentarse como
  una suite única. Sin prueba de producción, inspección visual manual o zoom
  nativo; clientes antiguos sin los campos confirmatorios requeridos no son
  compatibles y la recuperación depende del operationId retenido en el cliente.
- Resultado: `PASS — MONEY_CHECKOUT_P1_DOCS_READY`,
  `READY_FOR_MONEY_CHECKOUT_P1_COMMIT_APPROVAL`. El estado es local y
  documental, no cierre de fase: commit, push, PR, CI, revisión y merge siguen
  pendientes de sus autorizaciones separadas. No se inicia otra fase ni se
  declara aptitud de producción.
- Sin `git add`, commit, push, PR, merge, tag, rebase, reset, stash o cambio de
  rama. QA registrada en `docs/qa/MONEY_CHECKOUT_P1_QA.md`.

### MONEY-CORE-P0 — validacion local y preparacion pre-commit (2026-10-15)

- Alcance autorizado: nucleo monetario P0 de catalogo, ventas/caja y
  cotizaciones; politica compartida de dinero/cantidades, compatibilidad
  historica y Angular minimo de administracion de unidades. Esta intervencion
  de cierre solo consolida `docs/qa/MONEY_CORE_P0_QA.md`, `CURRENT_STATUS.md`
  y este registro; no modifica codigo ni repite pruebas.
- Worktree `C:/Users/USUARIO/InkToyWorktrees/money-core-p0`, rama
  `fix/money-core-p0`, base `d24ce4fb10c60dc29f7f662e258f755a8edcc136`.
  Dinero exacto a dos decimales, HALF_UP por linea, sumas/pagos/vuelto
  conciliados y cantidades WHOLE/DECIMAL_2; NULL legacy sin clasificacion
  automatica. V26 agrega quantity_policy nullable con CHECK, sin backfill ni
  cambios de columnas monetarias/inventario o migraciones historicas.
- A/B/C y rollback real de venta/pagos/inventario/cotizaciones PASS. Los
  ajustes test-only preservan la intencion: fixture V26 comprueba SQLSTATE
  23514 y las instancias del test fiscal V25 limitan su target a 25.
- **PASS_LOCAL**, no CLOSED: backend integral `clean verify` 708 PASS;
  Angular 37 PASS y build PASS; E2E aislado 16 PASS (3 + 1 setup + 12 negativos).
  Cero FAIL/ERROR/SKIPPED obligatorios; identidad/red/no-write/cleanup PASS.
  Bloqueos de entorno y su resolucion segura se conservan como historial en QA,
  no como estado vigente. No se suman focales al conteo de la suite integral.
- MONEY-QA-0: originales y respaldos externos preservados; copia backend
  adaptada incluida, Angular D excluida. Inventario futuro exacto en QA:
  38 tracked modificados + 10 nuevos = 48 archivos, cero eliminados y staging
  vacio; sin caches, logs, temporales, respaldos, .env o artefactos generados.
- Sin git add, commit, push, PR, merge, tags, reescritura, cambios de rama,
  worktree o protecciones. master permanece intacta. El siguiente paso requiere
  autorizacion expresa del commit local; publicacion, PR/revision, CI exacto y
  eventual merge siguen pendientes con sus gates separados del playbook.
- MONEY-CHECKOUT-P1 no iniciada; MONEY-FISCAL-P1 y 4D-2C fuera de alcance.
  Sin cambios a dependencias/lockfiles, workflows, Auth/JWT/RBAC productivos,
  Storefront, infraestructura, secretos o configuracion persistente.

### UX-POS-2 — cierre técnico postmerge (2026-11-05)

- PR [#11](https://github.com/Brian0261/erp-pos/pull/11), base `master`, integrada
  mediante squash `870a26798325e87b0ce240b35ad5680216f20100` (parent
  `76478d65ea0cc00cc9ada0848b548229e54a6b70`). La rama local `master` se verificó
  sincronizada con `origin/master`; la rama feature se preservó.
- Alcance: experiencia responsive de Punto de venta, búsqueda y carrito, checkout
  y pagos, entrega posventa, operaciones pendientes, accesibilidad y revalidación
  de precios; protección de recuperación durable y contextos A/B. Sin cambios a
  reglas backend/contratos fiscales ni afirmación de despliegue productivo.
- P2-A: importes de pago inválidos se conservan durante la revisión de precios y
  el cobro permanece bloqueado hasta corregirlos. P2-B: recuperación completada
  muestra confirmación/enlace ligado a operación, venta, actor y credencial, sin
  segundo cobro; la compra posterior se conserva. Ambos hilos quedaron resueltos.
- Evidencia: CI de PR #11 run [42045385692](https://github.com/Brian0261/erp-pos/actions/runs/42045385692)
  y Qodana #19 SUCCESS; CI postmerge run
  [42056943272](https://github.com/Brian0261/erp-pos/actions/runs/42056943272),
  backend/frontend/e2e-auth/e2e-commercial SUCCESS. Validaciones locales previas
  reutilizadas según el registro de PR; esta actualización documental no ejecutó QA.
- Gates Git realizados con autorización específica: commits locales en feature,
  push de esa rama, creación de PR #11, squash merge y sincronización local
  fast-forward de `master`. No se crearon tags ni se eliminó la rama feature.
- Limitaciones: impresión física térmica 58/80 mm no validada; no se acredita
  emisión fiscal productiva mediante proveedor mock. La integración técnica no
  equivale a despliegue. Referencia de estado: `docs/ai/CURRENT_STATUS.md`.

### Fase 3 — fechas comerciales America/Lima, PASS local (2026-11-05)

> Registro histórico del estado local al 2026-11-05; sus gates pendientes fueron
> superados por la integración y evidencia de cierre técnico registradas el
> 2026-11-06 más abajo.

- Autorización: implementación y QA local, creando únicamente la rama
  `feat/fase3-fechas-comerciales` desde `master` en
  `1fa09913476f5382e90807b3e750a2fc69d69e10`. Sin staging, commit, push o PR.
- Ventas y los reportes seleccionados convierten días Lima a límites UTC
  inclusivo/exclusivo; agrupación SQL y binding JDBC explícitos. Sin fechas o
  con un solo extremo, Ventas conserva rangos abiertos. Reportes conservan
  ventana de 30 días y máximo de 90. Errores 400/422 controlados y acotados.
  Antes, los filtros backend usaban días UTC y el listado añadía un filtro del
  navegador; ahora el backend selecciona el conjunto por día America/Lima.
  Los contratos de filas existentes se conservan; el sobre de `sales/today`
  es aditivo. No se reescriben timestamps ni históricos, ni se modifican Flyway,
  cálculos monetarios o flujos de pagos, caja, stock y fiscalidad.
- Listado/detalle y reporte presentan fechas coherentes; KPI de hoy usa consulta
  del backend y conserva la actividad histórica. Se mantienen actor, sesión,
  caja, estado, dinero, stock, recuperación e identidad comercial.
- Backend 77/77; Angular 77/77; E2E GET-only 6/6 en tres zonas y dos viewports;
  build/typecheck PASS. Matriz temporal repetida con JVM UTC/Tokio: mismos siete
  casos, sin inflar el conteo. Evidencia y límites en
  `docs/qa/FASE3_COMMERCIAL_DATES_QA.md`; estado en `docs/ai/CURRENT_STATUS.md`.
- **PASS — FASE3_LOCAL_VALIDATED**, no CLOSED. No hay migraciones, cambios de
  históricos, configuración global o dependencias nuevas. Reportes excluidos,
  fiscalidad productiva y despliegues no se modificaron. No se inicia otra fase.
- Ampliación posterior autorizada en el mismo Build local: consulta GET
  `/api/v1/sales/today` y sobre temporal aditivo para sustituir el día calculado
  por el dispositivo. Captura única del reloj backend, mismo aislamiento de
  propietario y no-store; ciclo de caducidad, suspensión, reintento y sesión en
  el KPI. Actividad reciente conserva su consulta. QA incremental 51 backend,
  19 Angular y 6 E2E PASS, build/typecheck PASS; no son conteos acumulables con
  la base. Sin staging ni commit. Commit, push, PR, CI remoto, revisión y merge
  siguen pendientes de sus gates y autorizaciones aplicables.
  Antes de producción se debe acreditar sincronización y supervisión operativa
  del reloj backend. Se necesita conectividad para verificar datos actuales;
  ante error no se presenta cero como resultado confirmado ni se promete una
  actualización exacta de medianoche sin conexión. No se acredita despliegue.

### Fase 3 — cierre técnico postmerge (2026-11-06)

- PR [#13](https://github.com/Brian0261/erp-pos/pull/13), integrada y cerrada
  mediante squash `cebeaf1797f38d53f2befea966aa6e8c5e6f52b0`; parent
  `1fa09913476f5382e90807b3e750a2fc69d69e10`. Commits funcionales incluidos:
  `d717517fa7e28f0cb07be9f87bcaa35018e543f7` y correctivo
  `5d7958b0db8b196e40446dbde413b09f6bf2fd25`.
- CI PR [42168183442](https://github.com/Brian0261/erp-pos/actions/runs/42168183442)
  y Qodana [42168183444](https://github.com/Brian0261/erp-pos/actions/runs/42168183444)
  concluyeron SUCCESS para el head correctivo. CI postmerge
  [42169893802](https://github.com/Brian0261/erp-pos/actions/runs/42169893802)
  concluyó SUCCESS para el squash: backend, frontend, e2e-auth y e2e-commercial.
- Alcance: fechas comerciales America/Lima para Ventas/reportes; filtros con
  inicio inclusivo y fin exclusivo; GET `/api/v1/sales/today` con día calculado
  por backend, `no-store` y aislamiento existente de CAJERO. Históricos, importes,
  pagos/vuelto, caja, stock, almacén, UUID/idempotencia, recuperación durable,
  autorización y contratos fiscales preservados.
- Correcciones CI: fixtures de integración aislados por actor/caja; allowlists
  de las barreras QA extendidas únicamente para el GET exacto; fixture sintético
  WebP ajustado al límite vigente sin alterar validación productiva ni aserciones.
  Evidencia detallada y cronología en `docs/qa/FASE3_COMMERCIAL_DATES_QA.md`.
- Autorizaciones Git ejecutadas: commit local funcional y correctivo, push de la
  rama feature, creación de PR #13, squash merge. No se eliminaron ramas ni se
  crearon tags. Esta anotación no afirma sincronización de `master` local ni
  registra la integración futura de esta rama documental.
- Estado: **FASE3 CLOSED técnico**, sin afirmar despliegue/operación productiva.
  Riesgos residuales: se requiere sincronizar y supervisar el reloj backend antes
  de producción; los datos comerciales actuales requieren conectividad y una
  respuesta válida. No se acredita emisión fiscal productiva.

### VENTAS-RD-0 — PASS_LOCAL

- 0A preserva pagos como registros históricos; 0B aplica autorización de rol y
  propietario de venta a lecturas y escrituras documentales, incluido CAJERO en
  roles combinados. H1 mantiene la autorización al iniciar el envío y finaliza
  internamente la preparación durable ya autorizada tras la respuesta externa.
- Se preservan transacciones, bloqueos, rollback, idempotencia, contratos
  fiscales, fases anteriores, caja, stock y auditoría. No hay reenvío ciego.
- Riesgo residual: un fallo de persistencia posterior al efecto externo puede
  dejar SENT/STARTED y requiere reconciliación conservadora. QA local usa
  PostgreSQL Testcontainers y proveedor simulado. No acredita producción.
- Alcance, comandos, resultados y límites en
  [VENTAS_RD_0_HARDENING_QA.md](../qa/VENTAS_RD_0_HARDENING_QA.md). Pendientes
  los gates Git. VENTAS-RD-0 no está CLOSED.

### SEC-SESSION-1D — cookie opaca, CSRF, sustitución con único ganador y throttle — candidato READY_FOR_COMMIT (2026-12-11)

- Tipo: seguridad (autenticación/sesión) transversal backend + frontend; migración aditiva V31.
- Alcance: credencial opaca y cookie `__Host-`; CSRF sin estado (solo cabecera) con guardia de Origin/Fetch Metadata; vinculación `X-Inktoy-Session`; sustitución atómica (D20, sin `recoveryProof`); descarte de cookie; throttle durable de login y permisos acotados; retiro de JWT/jjwt y de CORS configurable; frontend (marcador no secreto, CSRF en memoria, aprendizaje del token, cierre con contexto binding+CSRF); `.env.example`, `docker-compose.yml`, `frontend/nginx.conf`.
- Verificado sobre el candidato (culminación): backend completo con Testcontainers `postgres:16-alpine` (104 clases, **1153 pruebas, 0 fallos**; 1146 de la culminación + 7 de la resolución precommit), Vitest 1227/1227 (58 archivos), `tsc` de aplicación y pruebas, `ng build`, `e2e:focal`/crítico, `qa:selftest`, billing-series e internal-note (imagen QA); **runner Auth oficial** (safety 19, gate 5 + setup 1, hipótesis H-1/H-2 13 con cookie real y proxy de barreras) y **runner Commercial oficial 10/10** (diez identidades, sin reintentos ni omisiones); 29/29 mutaciones detectadas (las 25 de la culminación, con M08 ya detectado por una prueba permanente, y M22–M25); simulacro de corte/rollback/restauración con PostgreSQL desechable (35 PASS y 1 FAIL esperado). Cambios de la culminación: cliente HTTP de QA endurecido, gates y helpers migrados a cookie + binding + CSRF + Origin y host `erp-qa.localhost:4201`, fase `hypotheses` y `barrier-proxy.ts` en el runner Auth, `--add-host` del contenedor ancla Commercial, límites QA del throttle y de la cuota de sesiones, rechazo de contraseñas de más de 72 bytes y cuatro pruebas de integración nuevas (mutantes). Sin cambios en ventas, pagos, stock, caja, comprobantes, fiscalidad, Storefront, workflows ni protecciones.
- Resolución de últimos bloqueos precommit (2026-12-11): (1) M08 era una carencia de cobertura, no una mutación equivalente: `LoginThrottleLockOrderIntegrationTest` pasa en el candidato y falla con M08; (2) rollback tras V31: aceptado solo para integración, no producción; runbook §7.2 con tres regímenes (antes de V31, tras V31 sin tráfico comercial, tras reabrir tráfico); simulacro con 2 resultados negativos esperados (P4, P7); sin cambios en V31/Flyway; (3) `X-Inktoy-Csrf` ratificada con condiciones (`CsrfResponseHeaderIntegrationTest`, M22/M23); (4) BCrypt: rechazo > 72 bytes aprobado, `PasswordByteLimitIntegrationTest`, M24/M25, procedimiento y Argon2id asignados al hardening preproductivo; (5) ruta inexistente → 500: preexistente en 1C (`GlobalExceptionHandler.handleNoResourceFound`), mantenimiento posterior; (6) evidencia H-1/H-2, safety 15 → 19, Commercial 10 identidades, límites de throttle QA y workflows verificados sin repetir QA; (7) un único archivo no funcional corregido: comentario de `.env.example` (ruta del runbook). Archivos de producción sin cambios. Backups: `InkToyBackups/SEC-SESSION-1D-PRECOMMIT-f25de32`.
- Verificación de concurrencia residual y últimos gates precommit (2026-12-11, segunda tanda): (1) **P1 reproducido y corregido**: entre `INSERT … ON CONFLICT DO NOTHING` y `SELECT … FOR UPDATE` (READ COMMITTED, la primera no bloquea filas preexistentes) la limpieza real podía borrar una cubeta vencida y `attempt()` autorizaba un intento sin contar o contado parcialmente; `JdbcLoginThrottleStore` falla ahora cerrado (cardinalidad exacta de los tres ámbitos y `UPDATE` = 1 fila, reversión completa, 503 antes de BCrypt, sin reintentos); `LoginThrottleCleanupRaceIntegrationTest` roja 3/3 antes, verde después; M26–M28 detectadas, M07/M08/M15 re-ejecutadas y detectadas (32 de 32); (2) **H-1 completado** con un señuelo aislado `tienda.localhost` (IPv4, IPv6 y ambos) y literales: sin cookie ni `Authorization`, 403 por la guarda de origen en solicitudes cruzadas; (g) con aserciones propias; (3) **H-2 completado** con login/logout concurrentes en navegador real (100 iteraciones, tres escenarios de interfaz, control negativo con el bundle sin la guarda de propiedad del commit): la sesión nueva sigue viva en PostgreSQL, el navegador queda anónimo, sin adopción silenciosa ni escrituras comerciales; residual R-15; (4) runbook §7.2-B precisado: cambios de seguridad reconciliados o neutralizados antes de reabrir, «pendiente» no basta; (5) revalidados backend completo (1156 pruebas, 0 fallos) y runners oficiales Auth (hipótesis 18/18) y Commercial (10/10). Un único archivo de producción cambió (`JdbcLoginThrottleStore`). Backups: `InkToyBackups/SEC-SESSION-1D-FINAL-QA-f25de32`.
- Estado: **READY_FOR_COMMIT** del candidato (código y documentación); T4 (CI remota), los gates Git y el gate preproductivo obligatorio pendientes; no CLOSED. Sin operaciones Git. Véase [CORE-ADR-006](../adr/core/CORE-ADR-006-sesion-por-cookie-opaca.md), [SEC_SESSION_1D_QA](../qa/SEC_SESSION_1D_QA.md) y los respaldos `InkToyBackups/SEC-SESSION-1D-COMPLETION-f25de32`, `…-PRECOMMIT-f25de32` y `…-FINAL-QA-f25de32`.

### SEC-SESSION-1C — revocación efectiva de sesiones en servidor (2026-12-10)

- Objetivo: que PostgreSQL sea la autoridad de sesión (revocación individual y global, caducidad absoluta e inactividad, roles en vivo, cuota de inicios y auditoría) y cerrar F-1, F-2, F-3 y H-1. Rama `fix/sec-session-1c`, base `d337d03fbf6af2e99afaca736210267facfb06dd`. Decisión: [CORE-ADR-005](../adr/core/CORE-ADR-005-revocacion-efectiva-de-sesiones.md). Cierre previo registrado: SEC-SESSION-UX-1 CLOSED (PR #91, SHA `d337d03`, CI 48609437693 intento 1 en success, crítico 40/40, Auth 3/3, Commercial 10/10).
- Backend (módulo `security` y `TraceIdFilter`): migración aditiva `V30__auth_session_revocation.sql` (`users.security_version`, `auth_sessions`, `auth_security_events`, triggers); dominio `session/*` (política, registro y decisión de admisión); `JdbcAuthSessionStore` (admisión en una consulta, touch con `SKIP LOCKED`, login con `FOR NO KEY UPDATE` e inserción condicionada a la cuota en una sentencia, limpieza acotada); `SessionAdmissionService` con el puerto `SessionTouchDispatcher` (`BufferedSessionTouchDispatcher`: conjunto deduplicado de hasta 10 000 sesiones que un hilo vacía cada segundo con `touchAll` por lotes de 500; la propiedad `touch-async=false` lo ejecuta en línea y solo se usa en pruebas); `JwtTokenService` con perfil HS256 estricto y `JwtSecretValidator` (sin valor por defecto); `JwtAuthenticationFilter` fail-closed y `RestAuthenticationEntryPoint` (401/503/500); `AuthController` (`POST /api/v1/auth/logout`, `no-store`) y `AuthExceptionAdvice` (429/503); `AuthApplicationService`, `SecurityAuditLogger` y `LoginRequest.toString()` redactado. Sin cambios en ventas, pagos, stock, caja, comprobantes, fiscalidad, Storefront, dependencias, workflows ni infraestructura.
- Frontend: `AuthService.signOut(expected)`, contexto `REVOCATION_CREDENTIAL` y rama exacta en `jwt.interceptor.ts`, `LayoutComponent.logout()`, aviso en `LoginComponent` (también 429) y `roleGuard` (aviso de sesión terminada en arranque en frío con 401). Textos: «Cerrando la sesión en el servidor…», «Sesión cerrada.», «Sesión cerrada. El servidor ya no aceptaba esta sesión.», «Sesión cerrada en este navegador. No se pudo confirmar el cierre en el servidor. Si el equipo es compartido, avisa al administrador.» y, ante fallo local, «No se pudo borrar la sesión de este navegador. No dejes el equipo desatendido.».
- QA: los guards de los gates Auth y Commercial y los filtros Java `E2eQaReadOnlyFilter` y `RecoveryQaFilter` admiten únicamente el `POST` exacto a `/api/v1/auth/logout` (sin query, sin fragmento, sin barra final, mismo origen, sin credenciales en la URL; se comprueba la URL cruda porque `URL.search` es vacío ante un `?` final); sin comodín `/auth/**`. El gate focal intercepta el logout por completo. El gate Auth gana el proyecto `session` y `run-qa.mjs` lo invoca. `dangerous-endpoints.ts` (código sin uso) no se tocó.
- Cambios deliberados en pruebas históricas: `JwtAccountValidityFilterTest.lookupOutagePropagatesAndLeavesTheRequestUnauthenticated` se **sustituye** por `lookupOutageFailsClosedMarksUnavailableAndLeavesTheRequestUnauthenticated` (contrato anterior: la excepción se propagaba y terminaba en un 401 engañoso, H-1; contrato actual: no escapa ninguna excepción, el contexto queda sin autenticar, se marca `UNAVAILABLE` y el punto de entrada responde 503, acreditado con HTTP real; se conservan las aserciones de ausencia de autenticación, no se elimina la prueba y las otras dos identidades del archivo no cambian). `layout.component.spec.ts` solo **añade** aserciones al caso histórico de logout desde el menú (la petición de revocación y su 204); navegación, cancelación, retiro local del token y ausencia de limpieza permanecen. Desviación deliberada del texto aprobado: ver DECISIONS_LOG. Además, de forma aditiva: `pos-workspace.no-write.spec.ts` (la prueba de cierre desde el menú registra y comprueba la revocación `POST` exacta y conserva las aserciones originales de navegación y de token nulo) y `no-write-safety.spec.ts` (la lista de rutas del guard admite el `POST` exacto de logout).
- Configuración: `.env.example` ya no ofrece un valor de `JWT_SECRET` (comentario y valor vacío); `.env` y los secretos reales no se tocaron. `JWT_SECRET` es obligatorio (véase [DEPLOYMENT_LOCAL.md](../deployment/DEPLOYMENT_LOCAL.md)).
- Documentación: ADR, [SESSION_CUTOVER_RUNBOOK.md](../deployment/SESSION_CUTOVER_RUNBOOK.md) (no ejecutado en ningún entorno real), [BACKUP_RESTORE.md](../deployment/BACKUP_RESTORE.md), `MATRIX_API_ENDPOINTS.md`, `frontend/TESTING.md`, `CURRENT_STATUS.md` y `DECISIONS_LOG.md`.
- Rendimiento C3: **C3 original: FAIL en login durable y NO CONCLUYENTE en admisión** (primera campaña sobre disco de contenedor, fdatasync medido 2,9 ms: login 1,16×/1,27× con medianas verdaderas y CV de admisión del 22–41 %; sobre tmpfs 1,04×/1,07× en login y 0,91–1,01× en admisión). **Enmienda autorizada de C3 (2026-12-10)** sin reducir la durabilidad: C3-A (admisión) conserva p95 ≤ 1,10× y el criterio de CV < 10 % por grupo con almacenamiento durable como referencia (tmpfs no lo sustituye); C3-B sustituye el límite relativo solo para el login por un **presupuesto de ingeniería provisional de InkToy** (no atribuible a OWASP, NIST ni a un estándar de latencia): p95 del candidato ≤ 200 ms e incremento ≤ 30 ms frente al baseline comparable, sin errores, sin pérdida de durabilidad, sin agotamiento del pool, sin deadlocks ni esperas de lock descontroladas. La enmienda no convierte en PASS el resultado original. Campaña focal única (definida antes de ejecutarse; PostgreSQL 16 en contenedor con CPU 2 y 1 GB sobre almacenamiento **durable**, JVM `-Xms512m -Xmx512m`, BCrypt coste 10 en ambas bases, 3 rondas de calentamiento y 10 medidas con orden alternado 5/5, 4000 peticiones por escenario y ronda con concurrencia 16, logins 120 y 60 con concurrencia 8; touch válido 1500/1500 sesiones por ronda con drenaje de 182–494 ms; 0 errores en ambos lados): **C3-A (admisión, mediana del p95 de las rondas, candidato frente a baseline)**: `/auth/me` 8,00 frente a 8,60 ms (0,930×; CV 14,7 % candidato y 5,0 % baseline), petición con touch 8,24 frente a 8,89 ms (0,926×; CV 23,4 % y 14,7 %) y petición sin touch 8,52 frente a 8,87 ms (0,961×; CV 19,6 % y 47,1 %, con dos rondas del baseline en 22–23 ms). Como el CV de al menos un grupo supera el 10 % exigido, **los tres escenarios son NO CONCLUYENTES** aunque las medianas queden bajo 1,10× (intervalo bootstrap del 95 % del cociente, solo informativo: 0,85–1,12, 0,81–1,13 y 0,55–1,09). **C3-B (login durable)**: usuarios distintos p95 69,21 → 77,73 ms (+8,53 ms; 1,123× original; p99 70,7 → 79,5 ms; 119 → 107 logins/s) y mismo usuario p95 69,89 → 88,00 ms (+18,11 ms; 1,259× original; p99 71,1 → 100,8 ms; 113 → 102 logins/s); máximo del p95 por ronda 107,5 y 96,6 ms; 0 errores, 0 deadlocks (`pg_stat_database`), 0 esperas de lock superiores a 200 ms registradas por PostgreSQL y ningún `touch_*` ni error de adquisición de conexión en el log de la aplicación. **C3-B: PASS** frente a su presupuesto provisional (el CV del candidato en el login mixto fue 11,8 %, pero el presupuesto es absoluto y el margen es amplio). Fuentes probables del ruido que impide concluir C3-A: episodios esporádicos del anfitrión (rondas aisladas con p95 de 14–23 ms en un solo lado; un escritorio con carga ajena, dos JVM, PostgreSQL y el generador de carga en el mismo equipo), efecto de orden (la segunda aplicación medida en una ronda es 10–20 % más rápida; el orden alternado lo compensa, no lo elimina) y, en la campaña anterior, JIT sin estabilizar (resuelto con 3 calentamientos). No se ejecutarán más campañas ni optimizaciones: se recomienda repetir C3-A en infraestructura representativa y aislada (CPU fijada, más de 30 rondas) antes de producción. Las mediciones previas (tmpfs y disco) se conservan como evidencia complementaria. Nota metodológica: el script de la primera campaña imprimía la mediana superior de cada grupo (ratios 1,17×/1,28×); con la mediana verdadera son 1,16×/1,27×. **Decisión del usuario (2026-12-10).** C3-A queda **PARTIAL, aceptado excepcionalmente solo para la integración de SEC-SESSION-1C**; no se acepta como PASS ni para producción. No se declara ausencia demostrada de regresión: las medianas (0,930×, 0,926× y 0,961×), sus intervalos de confianza y los CV se conservan tal como se midieron. El criterio técnico no cambia (p95 del candidato ≤ 1,10× el baseline, variabilidad dentro del criterio acordado, almacenamiento durable y sin errores inesperados) y la obligación pasa al gate previo a producción. C3-B queda **PASS** frente al presupuesto aprobado; el descenso aproximado del 10 % del throughput de login (119 → 107 y 113 → 102 logins/s) es un resultado observado en el equipo de desarrollo, no una capacidad productiva acreditada. C3 original: no satisfecho completamente (login durable fuera del límite relativo original; admisión no concluyente). Riesgos residuales con responsable y gate previo a producción: [CORE-ADR-005](../adr/core/CORE-ADR-005-revocacion-efectiva-de-sesiones.md).
- Corrección posterior al Build (2026-12-10, mismo candidato y rama): (1) durabilidad: se mantienen commits síncronos; se rechaza `synchronous_commit = off` y cualquier reducción de garantías; (2) el buffer de touch persiste el instante de actividad real (no el del vaciado), se detiene ante un fallo del almacén, bloquea por orden de id y resume fallos por minuto (`BufferedSessionTouchDispatcher`, `JdbcAuthSessionStore.touchAll`); se retira la afirmación de un adelanto máximo de 60 s (no se garantiza con fallos o saturación); (3) `GlobalExceptionHandler` mapea `HttpRequestMethodNotSupportedException` a 405 con `Allow` en rutas no Storefront (antes 500; Storefront conserva su comportamiento); (4) procedencia del gate Commercial: Git solo sella la evidencia (`run-recovery.mjs`), el stage y la imagen salen de la copia de trabajo; se verifica la identidad del árbol y se lanza el gate con `GIT_DIR`/`GIT_WORK_TREE` apuntando al repositorio real (sello `d337d03`, `dirty: true`; véase `frontend/TESTING.md`); (5) pruebas de agotamiento de pool (503 tras el timeout de adquisición —1,5 s configurados solo en la prueba; la configuración ordinaria conserva el valor predeterminado de 30 s, no modificado ni esperado en la prueba—, sin escrituras ni revocaciones), de commit real y de participación en la transacción del llamador; (6) `dangerous-endpoints.ts` sin consumidores (deuda técnica de severidad baja, no modificado).
- Pruebas y evidencia: ver `CURRENT_STATUS.md` (inventarios definitivos, C3 y gates) y el respaldo `InkToyBackups/SEC-SESSION-1C-BUILD-d337d03`. Diseño: `InkToyBackups/SEC-SESSION-1C-DESIGN-d337d03`.
- Matriz ASVS 5.0.0 (objetivo L2; **no se afirma conformidad**; trazabilidad completa en el respaldo de diseño, sección 18): quedan cubiertos con evidencia de pruebas 7.2.1 (admisión por `sid`), 7.3.1 y 7.3.2 (inactividad y caducidad absoluta; la inactividad se mide con `last_seen_at`, que puede rezagarse respecto de la actividad real y, ante fallos o saturación del buffer, adelantar la expiración pero nunca prolongarla), 7.4.1 (logout con revocación), 7.4.2 y 7.4.3 (reactivación y cambio de cuenta invalidan sesiones por versión), 9.1.2, 9.2.2 y 9.2.3 (perfil JWT), 11.2.3 (F-2) y 16.5.1/16.5.3 (H-1, 503 y 500 clasificados); 7.4.5 se cubre solo mediante el runbook SQL restringido, sin interfaz; **no se satisface 7.5.2** (listado y cierre de sesiones por el usuario); límite de tasa general (6.1.1 y 6.3.1), 13.3.1 (gestión de claves), 16.3.2 y 16.4.2/16.4.3 quedan diferidos; 7.2.3 (token opaco) pasa a SEC-SESSION-1D. **ASVS 7.2.4 es PARCIAL** (corrección de trazabilidad del 2026-12-10: la entrada anterior de este registro y la fila 14 del informe del respaldo BUILD la daban por cubierta sin que la credencial sustituida se revocara; el diseño aprobado D3 la preveía). Tras la corrección del mismo día el frontend revoca la credencial sustituida con su propio bearer, pero no garantiza la terminación atómica (pérdida de conexión, cierre del navegador, 403/429/5xx o plazo agotado; sesiones cuyo login se perdió en tránsito), por lo que no se declara conformidad con 7.2.4; R-8 en CORE-ADR-005.
- Sustitución segura de credenciales y propiedad del cierre (2026-12-10, mismo candidato y rama; solo frontend, QA y documentación): (1) **R-8 confirmado y corregido**: `commitLogin` revoca, tras instalar la credencial nueva y liberar el Web Lock, únicamente la credencial que realmente sustituyó (leída bajo el lock) con su propio bearer, con el mecanismo y el plazo del logout explícito; nunca ante login rechazado, cancelado, con propiedad perdida o con fallo de almacenamiento; 204/401 = sin aviso, 403/429/5xx/plazo/conexión = aviso accesible ligado a la instancia instalada («Iniciaste sesión correctamente, pero no se pudo confirmar el cierre de la sesión anterior…»), sin cerrar la sesión nueva; (2) **hallazgo local nuevo**: `signOut(expected)` retiraba la identidad nueva cuando la vista que pedía cerrar ya no coincidía con la sesión reconciliada; ahora devuelve `'superseded'` sin tocar nada y el menú no redirige; (3) ambos defectos reproducidos antes de corregir; (4) pruebas permanentes: `auth.replacement.spec.ts` (nuevo), `auth.signout.spec.ts` y `layout.component.spec.ts` ampliados, seis specs históricos que inician sesión sobre una credencial almacenada (`auth.service.spec.ts`, `session-ownership.spec.ts`, `transfers-page`, `login.component`, `low-stock-report-page` y `reports-dashboard-page`) que ahora contabilizan la revocación de la credencial sustituida sin quitar ni debilitar sus aserciones originales, tres escenarios focales (dos críticos), un escenario real del gate Auth y contabilidad de revocaciones del gate Commercial (cada logout exacto debe ser reclamado por un escenario y llevar el bearer de la sesión cerrada; E2E 5 declara 2); (5) sin cambios del backend, endpoints, migraciones, dependencias, workflows ni módulos comerciales; evidencia de backend y de rendimiento reutilizada por blobs idénticos; (6) **ASVS 7.2.4 sigue PARCIAL** y R-8 mitigado con limitación, aceptado por el usuario exclusivamente para integrar 1C: la llamada posterior al login no es atómica (pérdida de conexión, cierre del navegador o fallo de persistencia); la exposición máxima la fija la caducidad absoluta (60 min) y la inactividad solo cierra una credencial que deja de usarse; la terminación efectiva ligada al servidor es requisito obligatorio de planificación y resolución de SEC-SESSION-1D. Respaldo: `InkToyBackups/SEC-SESSION-1C-REPLACEMENT-d337d03`.
- Corrección P2 del PR #92 (2026-12-10, mismo candidato y rama; solo backend, pruebas y documentación): Codex señaló que `SessionAdmissionService.admit` tomaba `clock.instant()` antes de `store.find()`; si la consulta esperaba una conexión del pool o tardaba, la política evaluaba con un instante obsoleto y podía admitir una sesión que expiró durante la espera (el JWT ya se había validado antes de consultar PostgreSQL). Corrección mínima, solo en `SessionAdmissionService.java`: el instante se toma después de obtener la fila y de las comprobaciones de identidad, inmediatamente antes de `SessionAdmissionPolicy.evaluate` y del touch (elegibilidad e instante). Sin segunda consulta, sin segundo parseo JWT, sin locks, cachés, tolerancias ni reintentos; sin cambios en la política (límites estrictos), el buffer, Hikari, la durabilidad ni los módulos comerciales y fiscales. Pruebas permanentes: 4 unitarias en `SessionAdmissionServiceTest` (expiración absoluta, inactividad, límites −1 ns/exacto/+1 s de ambos tipos e instante del touch con reloj que avanza dentro de `store.find`) y 3 de integración en `AuthSessionPoolExhaustionIntegrationTest` (PostgreSQL efímero, pool agotado con espera real observada con `getThreadsAwaitingConnection`, reloj movido durante la espera y una conexión liberada antes del timeout: 401 sin ejecutar `SalesUseCase`, sin `touch` y sin cambiar `last_seen_at`, para ambos límites; más un control positivo con 200). Reproducción negativa sobre `bbb53f2`: 4 unitarias y 2 de integración fallan (el controlador comercial llegó a ejecutarse); con la corrección pasan; restaurar la captura prematura las rompe de nuevo (6 fallos). El agotamiento completo del pool sigue devolviendo 503 tras el timeout de adquisición (prueba histórica intacta). QA de la corrección (código congelado; blobs `SessionAdmissionService.java` f1b2e4d, `SessionAdmissionServiceTest.java` ebb778c, `AuthSessionPoolExhaustionIntegrationTest.java` dd0772c): backend completo 1049/1049 (1042 + 4 unitarias + 3 de integración; 0 fallos, 0 errores, 0 omitidas); conjunto T1/T2 de sesión, JWT y autenticación 123/123; gate Auth 5 PASS / 0 FAIL / 0 SKIPPED (setup 1, safety 15); gate Commercial 10/10 con identidad MATCH (4623 archivos) y contabilidad de revocaciones intacta; simulacro de cutover 5/5 dentro de la suite completa. Frontend, E2E y contratos sin cambios respecto de `bbb53f2`: se reutiliza su evidencia (1214 unitarias en 58 suites, `tsc`, build, 101 autopruebas, 245 focales y 44 críticos) sin repetirla. Rendimiento: la corrección solo desplaza una lectura del reloj (sin consultas ni parseos adicionales); las mediciones C3 anteriores corresponden a `bbb53f2`, no a este SHA, y su aplicabilidad no cambia (C3-A PARTIAL aceptado solo para integración; C3-B PASS). Los riesgos R-1 a R-8 y ASVS 7.2.4 PARCIAL no cambian. Estado: corrección local sin staging, commit ni push; la conversación P2 sigue sin resolver y el PR sin merge.
- Riesgos residuales: bearer en `localStorage` (XSS); sin límite de tasa por IP ni protección contra fuerza bruta (evaluación obligatoria antes de exponer a producción; la cuota de sesiones no la sustituye); `connection-timeout` de Hikari por defecto (30 s, no modificado): con el pool agotado la admisión responde 503 tras esa espera, no de inmediato (requisito de hardening de infraestructura previo a producción); C3-A no concluyente en este anfitrión (validar en infraestructura representativa); `HttpMediaTypeNotSupportedException` y similares siguen en el 500 genérico (no se tocaron); Storefront conserva el 500 ante un método no soportado.
- Estado: candidato en integración mediante PR hacia `master` desde `fix/sec-session-1c` (base `d337d03`); aceptación residual expresa del usuario (R-8, ASVS 7.2.4 PARCIAL, C3-A PARTIAL solo para integración, C3-B PASS, R-1 a R-7); no CLOSED; T4 (CI efectiva y revisión) pendiente; sin merge.

### SEC-SESSION-UX-1 — recuperación del foco al retirar una vista protegida (2026-12-10)

- Objetivo: corregir P1 (foco en `<body>` cuando una transición de sesión retira la vista o el diálogo enfocado) y P2 (el botón «Verificar sesión» se retira durante la verificación). Severidad MEDIA aceptada. Rama `fix/sec-session-ux-1`, base `d2d6118`.
- Causa acreditada: `layout.component.ts` (bloque `@if (canRenderContent())`/`@else`) sustituye el contenido sin gestionar el foco; el botón solo existe en `reconnecting`. La retirada de la vista y los textos de B4 son intencionales y se conservan.
- Cambio: solo `frontend/src/app/shared/layout/layout.component.ts` (`tabindex="-1"` en `main`, `data-session-state` y `tabindex="-1"` en el estado, listener `focusin`, `afterEveryRender` con `settleFocus()` y contorno `:focus-visible`). Sin cambios en `canRenderContent`, `AuthService`, guards, interceptor, login, backend, contratos, dependencias ni lógica comercial.
- Contrato de foco: retirada con foco perdido → estado de sesión; reintento fallido → permanece en el estado (una sola vez por reintento); contenido autorizado de nuevo → `main` salvo que la pantalla fije su foco; nunca roba el foco de la barra lateral, el encabezado o un control enfocado después, ni lo mueve en la carga inicial; no enfoca nodos desconectados ni de la identidad anterior.
- Pruebas: 7 unitarias en `layout.component.spec.ts`; identidades E2E añadidas en `sales-consultation.no-write.spec.ts` (A/C 1440, 390 y 320; 403 con roles cambiados) y `pos-workspace.no-write.spec.ts` (POS con carrito y `PREPARED`); refuerzo de `a session change withdraws the void view and its dialog …` sin cambiar su identidad: perfiles A y B sintéticos distintos (id, usuario y correo) resueltos por bearer, con la barrera `holdVerification`, ausencia de A durante la verificación y perfil efectivo de B después. La prueba del POS compara, antes y después de la verificación, línea, cantidad, precio, descuento, propietario/caja/almacén del borrador y la operación `PREPARED` (identidad, estado e importes), sin escrituras ni instrumentación productiva; la evidencia de ownership del borrador se limita al `userId` persistido. `focal-scenarios.mjs` de forma aditiva: completo 232→237, crítico 37→40 (A/C 1440, POS y B promovido). `verify-playwright-report.test.mjs`: el caso «does not depend on a fixed number of tests» usa ahora `pos-cart-revalidation.no-write.spec.ts` como spec ausente, porque `pos-workspace` tiene una identidad crítica y su ausencia se detecta antes. Runner, verificador, workflows y evidencia esquema 2 sin cambios.
- Evidencia: respaldos `InkToyBackups/SEC-SESSION-UX-1-DIAG-d2d6118` y `SEC-SESSION-UX-1-BUILD-d2d6118`. Regresión negativa sobre baseline: 6 pruebas fallan por foco inactivo (`toBeFocused`), 231 pasan.
- Fuera de alcance (registrado): P3 (`roleGuard`: deep link en arranque en frío con 503 y aviso de 401 en arranque en frío), foco al buscador del POS tras remontar y propagación de roles sin 403 (SEC-SESSION-1C/1D).
- Límites: solo Chromium; sin lectores de pantalla, Firefox, Safari ni dispositivos físicos; no se afirma conformidad WCAG integral.
- Estado: candidato en integración mediante PR hacia `master` (misma rama y PR que SEC-SESSION-1C); no CLOSED; T4 pendiente.

### POS-CART-RENDER-1 — línea del carrito POS sin renderizar (2026-12-10)

- Objetivo: corregir la pérdida de layout de una línea existente del carrito (caja 0×0, fuera del árbol de accesibilidad y sin foco) cuando otra línea se inserta y el `input.value` de la primera cambia en la misma pasada de render. Severidad HIGH aceptada: el estado comercial y el total permanecían íntegros y `COBRAR` seguía habilitado.
- Causa asociada: un `container-type: inline-size` por línea (`app-pos-cart-item`) en Blink. La reproducción mínima sin Angular fallaba 20/20 en Chromium 149 y 159.0.8154.6, y 0/20 en Firefox 151 y WebKit 26.5; un único contenedor ancestro daba 0/20. No se afirma confirmación del equipo de Chromium ni conocimiento del mecanismo interno.
- Cambio (solo CSS, rama `fix/pos-cart-render-1`, base `4277ca0`): `pos-cart-item.component.ts` elimina `container-type` del host y nombra sus consultas `@container pos-cart-lines (max-width: 380px|260px)`; `pos-cart-panel.component.ts` declara `container: pos-cart-lines / inline-size` en `.cart-edit-group`. Lógica comercial, persistencia del carrito, `pos-page.component.ts`, backend, DB, endpoints, Auth, dependencias y CI sin cambios. El único consumidor productivo de `PosCartItemComponent` es el panel del carrito; el modal de carrito completo usa marcado propio sin contenedor.
- Pruebas: 11 identidades nuevas en `pos-recovery-delivery.no-write.spec.ts`, integradas de forma aditiva en `focal-scenarios.mjs` (completo 221→232, crítico 26→37). Prueba negativa con estilos del baseline: 10 fallos (9 disparadores y el bloqueo) por visibilidad de la línea 1 y 1 acierto (umbrales); candidato 11/11. Unitarias 1125/56, `tsc` app y specs, build, `qa:selftest` 101/101, focal crítico 37/37, focal completo 232/232; geometría idéntica en 1440, 1280, 1024, 768, 600, 390, 360 y 320 y capturas del panel y del carrito completo idénticas bit a bit. Gates oficiales con PostgreSQL efímero sobre copia de raíz corta con blobs verificados antes y después: Auth 3 PASS / 0 FAIL / 0 SKIPPED (setup 1, seguridad 12) y Comercial 10/10 PASS con envío fiscal denegado y limpieza propia. Backend no ejecutado.
- Límites: reproducción forzada con `renderGate`; sin medición de frecuencia real ni dispositivos físicos. No se establece una regla general de arquitectura; los contenedores repetidos por elemento en listas dinámicas se evalúan caso por caso.
- Estado: CLOSED. PR [#90](https://github.com/Brian0261/erp-pos/pull/90) integrado mediante squash, SHA `d2d61181a75feded95b759932fab5aa8f8ed0ff7` (padre `4277ca0`). CI previo al merge: run 48555629074 (`e56eefa`) y Qodana 48555628943 en success. CI posmerge: run 48557999505 sobre `d2d6118`. Attempt 1: `changes`, `backend`, `frontend` y `e2e-commercial` en success; `e2e-auth` falló por un HTTP 429 externo al descargar el Maven Wrapper en el paso de bootstrap, sin ejecutar el gate Auth; focal crítico 37/37 y Comercial 10/10 acreditados en ese attempt. Attempt 2 (`gh run rerun --failed`): `e2e-auth` en success con el gate Auth ejecutado (3 PASS / 0 FAIL / 0 SKIPPED; setup 1; seguridad 12) y resultado global SUCCESS. No se afirma que los otros cuatro jobs se ejecutaron de nuevo en attempt 2, porque no quedó demostrado. El incidente de resiliencia de Maven queda pendiente de evaluación en CI-RESILIENCE-2A-OBS-RETIRE. Evidencia: `InkToyBackups/POS-CART-RENDER-1-CLOSEOUT` y `POS-CART-RENDER-1-FINAL-CLOSEOUT`. No se afirma POS listo para producción.
- T4 cumplido: validación operativa `full` PASS sobre el PR #90 con los cuatro required checks (`backend`, `frontend`, `e2e-auth`, `e2e-commercial`; app 15368) y CI posmerge satisfactorio tras el reintento descrito arriba. Los criterios T4 que figuraban como pendientes quedaron satisfechos.

### QA-REGRESSION-1 — actualización de referencias (2026-12-10)

- Actualización de cierre: Lotes A, B y C CLOSED (PR #87, #88 y #89). OPERATIONAL_VERIFICATION_DOCS_ONLY PASS (PR #89, run 48465109973 sobre `4277ca0`) y OPERATIONAL_VERIFICATION_FULL PASS (PR #90). QA-REGRESSION-1 CLOSED. Se conserva el texto histórico anterior de este registro.

### QA-REGRESSION-1-C — cambio administrativo de required checks (2026-12-09)

- Objetivo: incorporar `e2e-commercial` como cuarto required status check de `master`, sin reconstruir el resto de la protección.
- Configuración anterior: `backend`, `frontend` y `e2e-auth` (app 15368), strict habilitado. Posterior: los mismos tres más `e2e-commercial` (app 15368). Operación: PATCH focal a `repos/Brian0261/erp-pos/branches/master/protection/required_status_checks`; no se desactivó ninguna protección.
- Alcance verificado: diff semántico limitado a `required_status_checks` (14 campos sin cambio). Rulesets vacíos antes y después. Preservados: PR obligatorio, 0 aprobaciones, conversaciones resueltas, historial lineal, administradores sujetos a reglas, sin force-push ni eliminación, sin bypasses.
- Verificación: relectura posterior de la API y comparación semántica con el respaldo previo; el código HTTP del PATCH no se tomó como prueba.
- Rollback: preparado, no ejecutado. Payload de los tres checks originales. Solo retira el check adicional; no se usa para eludir fallos legítimos de CI.
- Evidencia: respaldo externo `C:/Users/USUARIO/InkToyBackups/QA-REGRESSION-1-C-ADMIN`, con manifiesto SHA-256 de 20 archivos.
- Riesgos residuales: fallos transitorios históricos (~2 %), dos de ellos sin causa diagnosticada; un PR que modifica `ci.yml` se evalúa con su propio workflow; la semántica de un job omitido por `if` no se verificó en vivo; un fallo ambiental sostenido bloquea merges hasta un re-run exitoso. No se deben hacer reintentos ciegos ni desactivar la protección por fallos transitorios. La protección no acredita cobertura comercial universal ni emisión fiscal productiva.
- Validaciones pendientes: comprobación de `e2e-commercial` como requerido en un PR `full` real, sin inferirla de `mergeStateStatus`; validación `docs_only` de este PR documental con los cuatro checks. QA-REGRESSION-1 no está CLOSED.


### COMM-RECOVERY-1 — reconciliación durable en el cliente — candidato (2026-12-11)

- Tipo: corrección frontend-only de la interpretación de respuestas del protocolo durable v1 (`sale_operations`, V27/V28), sin cambio de contrato. Base `da184ff32a1518a004ce649b67623f9d9b096a0b`, rama `fix/comm-recovery-1`.
- Alcance implementado: helper puro `operation-outcome.ts`; `pos-page`, `quote-convert-page` y el panel de operaciones; pruebas unitarias y focales; inventario `focal-scenarios.mjs` (+5 identidades); documentación. D1 (salida de operaciones completadas), D2 (clasificación conservadora de respuestas), D3 (`RESULT_UNAVAILABLE`), D4 (caja original cerrada), D5 («Consultar ventas recientes»), D7 (contrato sin JWT).
- Exclusiones confirmadas: backend, endpoints, DB, Flyway, Auth/JWT/cookies, interceptor, guards, infraestructura, Storefront, `.env` y secretos; D6 y COMM-RECOVERY-2; fiscal (aceptación, firma, proveedor). Sin reintentos automáticos de mutaciones comerciales; sin nuevos endpoints.
- Contratos de seguridad preservados: propietario y credencial vinculados antes y después de cada respuesta, descarte de respuestas tardías, certificado `OPERATION_PREPARATION_REJECTED`/`NOT_STORED` sin cambios, identidad, caja y snapshot congelados.
- Validación y evidencia: [COMM_RECOVERY_1_QA](../qa/COMM_RECOVERY_1_QA.md) y respaldo externo `C:/Users/USUARIO/InkToyBackups/COMM-RECOVERY-1-BUILD-da184ff` con manifiesto SHA-256.
- Rollback: revertir los commits de la rama; no hay migración, configuración ni datos que deshacer.
- Riesgos residuales y validaciones pendientes: ver el documento de QA. Gates Git, CI oficial y verificación posmerge pendientes. COMM-RECOVERY-1 no está CLOSED.
