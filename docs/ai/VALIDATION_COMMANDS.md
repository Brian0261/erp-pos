# Validation Commands - InkToy ERP/POS

## Regla general

Usar validacion proporcional al alcance. Para tareas solo documentales, evitar builds largos salvo necesidad estricta.

## Validacion backend

Desde `backend`, usa el Maven del Wrapper con Java 17.

```powershell
.\mvnw.cmd clean test
.\mvnw.cmd clean verify
```

En Linux y WSL usa `./mvnw clean test` o `./mvnw clean verify`. Consulta [el README](../../README.md) para formatos y recuperación de cache.

## Validacion frontend

Desde `frontend`, con Node 22.23.4 y pnpm 12.19.0 (ver [`frontend/TESTING.md`](../../frontend/TESTING.md)). La
[matriz por impacto](TASK_EXECUTION_PLAYBOOK.md#matriz-de-validacion-por-impacto) indica cuales aplican a cada cambio.

```powershell
cd frontend
pnpm run build
pnpm test
pnpm test --include=src/app/<ruta>/<suite>.spec.ts
pnpm exec tsc -p tsconfig.spec.json --noEmit
```

Gates E2E de transporte interceptado (sin backend ni base de datos; requieren Chromium: `pnpm run e2e:install`):

```powershell
pnpm run e2e:focal:critical
pnpm run e2e:focal
pnpm run e2e:billing-series:ci
pnpm run e2e:internal-note:ci
```

Cabeceras de seguridad con la imagen oficial de Nginx (SEC-HEADERS-1; requiere Docker y un build previo de producción; crea y elimina
sus propios contenedores efímeros con backend sintético y puerto solo en loopback; no usa `docker compose`, `.env` ni secretos):

```powershell
pnpm run build
node e2e/qa/verify-nginx-headers.mjs --dist dist/erp-pos-frontend/browser
```

`--base-url` solo admite literales de loopback en su forma canónica (`http://127.0.0.1:8080` o `http://[::1]:8080`: sin nombres, credenciales, ruta, consulta ni alternativas de la dirección), solo `http`, solo GET/HEAD y sin seguir redirecciones; no existe `--allow-host` ni ninguna otra excepción, de modo que el runner no puede apuntar a staging, producción ni a una IP privada. El CI
ejecuta este chequeo en el job `frontend` (paso «Verify security headers on real Nginx», modo `full`). Los gates con `ng serve` (Auth y Commercial)
no prueban la CSP de Nginx.

Autopruebas de los verificadores QA (sin Docker):

```powershell
pnpm run qa:selftest
```

El spec `security-headers.no-write.spec.ts` (CSP en el navegador, controles negativos y PDF de la nota interna) forma parte de `e2e:focal` y
`e2e:focal:critical`; los gates focales sirven el build con las mismas cabeceras que Nginx (`startStaticServer`). Cualquier cambio de CSP se valida
primero ahi y luego con `verify-nginx-headers.mjs`.

Gates de integracion real con PostgreSQL efimero (Docker; usan la ruta absoluta del pnpm verificado):

```powershell
node e2e/qa/qa-toolchain.mjs launch auth "<ruta-absoluta-a-pnpm>"
node e2e/qa/qa-toolchain.mjs launch recovery "<ruta-absoluta-a-pnpm>"
```

`e2e:focal:critical` y `e2e:focal` compilan la aplicacion en un directorio propio, la sirven por loopback y verifican el
reporte por identidad de prueba; deben ejecutarse con red del host. Ningun gate se reintenta a ciegas ni se excluye para
obtener verde. Los fallos de `e2e:focal` en escenarios no criticos se reportan con su causa raiz.

El CI ejecuta `qa:selftest` y `e2e:focal:critical` en el job `frontend` (modo `full`). `e2e:focal` no se ejecuta en el CI
por defecto: se corre segun la [matriz por impacto](TASK_EXECUTION_PLAYBOOK.md#matriz-de-validacion-por-impacto). Para
obtener localmente el mismo resumen compacto que publica el CI, indicar un directorio absoluto (se escribe
`focal-evidence.json`, tambien cuando el gate falla):

```powershell
$env:INKTOY_FOCAL_EVIDENCE_DIR = "$env:TEMP\inktoy-focal-evidence"; pnpm run e2e:focal:critical
```

## Presupuesto de conexiones, aislamiento y bootstrap de Maven (CI-RESILIENCE-2A-OBS-RETIRE)

- Las suites backend usan dos PostgreSQL efimeros compartidos (HTTP y sesiones, `max_connections=100`). Cada contexto Spring en cache tiene su propio pool de HikariCP; `backend/src/test/resources/application.properties` fija `minimum-idle=2` e `idle-timeout=10000` solo para pruebas (el maximo sigue en 10 y la configuracion productiva no cambia). Los guardias `HttpSuiteConnectionBudgetIntegrationTest` y `SessionSuiteConnectionBudgetIntegrationTest` verifican la configuracion efectiva y el margen real del servidor. Si una fase agrega contextos exclusivos, medir de nuevo (ver [la QA de la fase](../qa/CI_RESILIENCE_2A_OBS_RETIRE_QA.md)); no subir `max_connections` ni bajar el maximo del pool para absorberlos.
- Todo servicio efimero de las pruebas se publica solo en loopback: `com.erppos.backend.testcontainers.LoopbackOnlyPortBindings` (SPI de Testcontainers, solo classpath de pruebas) re-liga cada puerto a `127.0.0.1` y falla cerrado ante publish-all, red del anfitrion o una direccion no loopback. Las pruebas con servidores embebidos usan `--server.address=127.0.0.1`. No requiere argumentos de Maven ni cambios de Docker o del firewall. Comprobar con `docker inspect` (`HostIp`) y `Get-NetTCPConnection -State Listen` cuando se toque esta zona.
- Bootstrap de Maven del CI (`backend/mvnw` + `backend/.mvn/wrapper/download-ci.sh`): presupuesto de 80 s con supervisor externo de 85 s, hasta 6 intentos con espera 2/4/8/16/16 s mas jitter y `Retry-After` respetado como minimo. Sus autopruebas (Linux, 72 en total) corren dentro de `pnpm run qa:selftest` (`.github/scripts/maven-bootstrap.test.mjs`); en Windows se omiten y deben acreditarse en Linux (imagen QA o CI). En CI el control de propietario ajeno se omite de forma explícita (exige root); acredítese como root en la imagen QA Linux. SEC-HEADERS-1 T4 añadió una caché verificada del ZIP original de Maven (`actions/cache` restore/save fijados por SHA, clave `inktoy-maven-archive-v1-…`): en CI `mvnw` verifica el SHA-256 fijado sobre una copia privada antes de extraer y emite eventos `MAVEN_BOOTSTRAP` `archive` (`absent`, `reused`, `rejected`, `stored`, `store_failed`); ver [la QA de la caché](../qa/SEC_HEADERS_1_T4_MAVEN_CACHE_QA.md). Invalidación de una entrada defectuosa: subir `v1` a `v2` o eliminarla con autorización.

## Validacion Docker

```powershell
docker compose config
docker compose up --build -d
docker compose ps
docker compose logs backend --tail=150
docker compose logs frontend --tail=150
```

## Checklist manual minimo

1. Login ADMIN.
2. Login CAJERO.
3. Login ALMACENERO.
4. Login SUPERVISOR.
5. Dashboard carga correctamente.
6. Logout funciona y redirige.
7. Rutas protegidas redirigen correctamente cuando no corresponde.
8. No respuestas 500 inesperadas.
9. No errores CORS.
10. No errores criticos de consola.

## Comandos Git recomendados

```powershell
git status
git diff --stat
```

## Cierre minimo para cualquier tarea

1. Ejecutar `git status`.
2. Ejecutar `git diff --stat`.
3. Reportar exactamente que se modifico y que no se modifico.

## COMM-RECOVERY-2 · notas de validación local

- Los escenarios requeridos del gate Commercial son 12: los once históricos y «E2E 8 administrative cash close». El gate rechaza una ejecución sin él.
- `pnpm run qa:selftest` necesita `backend/mvnw` y `backend/.mvn` junto a `frontend/` y finales de línea LF en los scripts de shell. En un árbol de trabajo con CRLF, ejecutarlo en la imagen Linux con esa superposición.
- Los runners oficiales en Windows usan la copia de ruta corta con la cadena de herramientas fijada; verificar la copia archivo a archivo por SHA-256 antes de cada ejecución y no saturar la CPU durante el arranque del backend (el límite del runner es de 120 s).
- Backend completo: `.\mvnw.cmd -o clean verify "-DargLine=-Dserver.address=127.0.0.1"` con Docker activo y sin `DB_USERNAME` ni `DB_PASSWORD`.
- El inventario focal escrito a mano (`e2e/qa/focal-scenarios.mjs`) tiene 264 escenarios en el foco completo; los dos escenarios `COMM-RECOVERY-2` de L0 son nuevos. Un escenario que afirma la ausencia de un elemento debe exigir antes un elemento hermano visible: el grupo «Facturación» del menú vuelve a desmontar sus entradas al colapsarse y una aserción de ausencia sin ese control es vacua.
- Dos pruebas de cancelación del envoltorio de Maven (`.github/scripts/maven-bootstrap.test.mjs`) fallaron una vez en la imagen Linux de este host y pasaron al repetir; si reaparecen, no atribuirlas al candidato sin revisar el árbol de procesos.

## SEC-SESSION-2 · validación local aislada

En backend, Java 17 y Docker con Testcontainers de PostgreSQL 16. El comando completo sigue siendo `./mvnw -B clean verify` o `.\mvnw.cmd -B clean verify` en Windows. Para diagnóstico focal usar `./mvnw test "-Dtest=SensitiveActionMigrationIntegrationTest,SensitiveActionAuthorizationIntegrationTest,OwnSessionIntegrationTest,BillingProfileOptimisticConcurrencyIntegrationTest,ProductDeletionIntegrationTest,ProductCleanupPreviewIntegrationTest,PosRecoveryCoordinationIntegrationTest"`. No apuntar a bases externas.

En frontend, además de los comandos anteriores, tanto `pnpm run e2e:focal:critical` como `pnpm run e2e:focal` ejecutan la política de navegador de SEC-SESSION-2 y construyen la entrada aislada de cleanup. Los escenarios nuevos no se cuentan como identidades históricas de Playwright. Comprobar las líneas SENSITIVE_QA, la ausencia de purga en el JAR y el bundle y el inventario por identidad. No activar trazas, vídeo ni capturas de formularios sensibles. Mantener separados los runners Auth y Commercial. [Matriz y restricciones](../qa/SEC_SESSION_2_QA.md).

## SEC-CREDENTIAL-1 · política y herramientas de QA

La rotación formal se verifica con `FormalPasswordChangeIntegrationTest`, `OwnSessionIntegrationTest` y `SessionOutcomeIntegrationTest`. El recorrido de credenciales y preservación de PREPARED forma parte del gate Commercial. El gate Auth conserva Safety y las hipótesis H-1/H-2 con cookies reales.

`SessionRotationCsrfIntegrationTest` acredita, para el cambio propio de contraseña y el cierre remoto efectivo, que la sucesora recibe cookie, binding y CSRF propios, que el CSRF de la predecesora con la cookie y el binding nuevos recibe 403 `CSRF_REJECTED` sin efectos ni cookie, y que con su CSRF propio la misma petición alcanza la guarda siguiente (400). Desde `backend`, con Docker Desktop activo y sin `DB_USERNAME` ni `DB_PASSWORD`: `.\mvnw.cmd -B -o "-Dtest=SessionRotationCsrfIntegrationTest" "-DargLine=-Dserver.address=127.0.0.1" test`. Compara booleanos y estados HTTP, sin publicar cookies, bindings ni tokens.

El lanzador aislado de Commercial habilita seis comprobaciones por cuenta y origen para el recorrido del actor dedicado. El séptimo intento acredita el 429 sin cookie. El límite ordinario es cinco y se conserva en Auth y en la aplicación web.

- Desde la raíz, `python backend/qa/generate-password-blocklist.py --verify` verifica el recurso de 3.000 huellas. Origen: SecLists 2025.3, commit `8a7c5daa498962e240a52c9b29164174478ffe78`, catálogo XATO de Mark Burnett. La licencia MIT del catálogo se incluye junto al recurso. Blob fuente `e5e73232c8f4f53edfe9c0fd699f415da8a336e3`, SHA-256 `424a3e03a17df0a2bc2b3ca749d81b04e79d59cb7aeec8876a5a3f308d0caf51`. Recurso LF SHA-256 `82c75ea168b2813185708c4c36eea5d936b87164b6b83091f1a29a43070f90c0`. Revisar fuente, licencia, orden, cardinalidad y manifiesto semestralmente. El servicio compara localmente y las huellas de la lista no son hashes de credenciales almacenadas.
- Desde `backend`, `.\mvnw.cmd -B "-Dtest=CredentialMigrationIntegrationTest,CredentialPolicyIntegrationTest,CredentialMaintenanceIntegrationTest,PasswordAttemptIntegrationTest,LoginThrottleInstancesIntegrationTest" test` usa PostgreSQL 16 efímero. Empaquetar el ejecutor con `.\credential-maintenance\build.ps1 -WebJar .\target\backend-0.0.1-SNAPSHOT.jar`. Verificar que el artefacto web no contiene `CredentialMaintenance.class`.
- Rendimiento C3-B. `node backend/qa/measure-credential-login.mjs <jar-base> <jar-candidato> <reporte-nuevo> argon <directorio-bundle>` compara ráfagas elegibles de ocho logins concurrentes, por cuenta compartida y cuentas distintas, en PostgreSQL durable aislado. `mixed` permite diagnosticar la ventana mixta. Los umbrales siguen siendo p95 ≤ 200 ms y delta ≤ 30 ms frente a baseline comparable, sin errores, deadlocks, esperas descontroladas ni agotamiento del pool.
- Lectura de C3-B (2026-12-16). El runner mide ráfagas de ocho logins con cuatro permisos: dos olas, y el p95 de ocho muestras es la segunda ola. El baseline ya queda cerca de 190 ms, de modo que el veredicto absoluto del candidato oscila con el ruido de la infraestructura. El protocolo histórico de carga sostenida (3 rondas de calentamiento y 10 medidas, 120 logins con cuentas distintas y 60 con una sola cuenta, concurrencia 8) exige subir los umbrales de throttle (`--app.security.auth.throttle.account-source-limit`, `account-limit`, `source-limit`) y `SESSION_QUOTA_MAX` solo para la medición. Su script diagnóstico y los resultados están en el respaldo `SEC-CREDENTIAL-1-UNBLOCK-9595cef`. No cambia ningún criterio.
- Hipótesis H-2 de Auth. El arnés Playwright conserva por worker el registro `barrier.forwarded`, que acumula entre pruebas: contar solicitudes como diferencia respecto del inicio de cada prueba. La pestaña cruda se sirve como documento HTML del propio arnés, no con una URL del servidor de desarrollo.
