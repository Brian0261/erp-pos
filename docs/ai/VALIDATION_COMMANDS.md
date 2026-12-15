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

## SEC-SESSION-2 · validación local aislada

En backend, Java 17 y Docker con Testcontainers de PostgreSQL 16. El comando completo sigue siendo `./mvnw -B clean verify` o `.\mvnw.cmd -B clean verify` en Windows. Para diagnóstico focal usar `./mvnw test "-Dtest=SensitiveActionMigrationIntegrationTest,SensitiveActionAuthorizationIntegrationTest,OwnSessionIntegrationTest,BillingProfileOptimisticConcurrencyIntegrationTest,ProductDeletionIntegrationTest,ProductCleanupPreviewIntegrationTest,PosRecoveryCoordinationIntegrationTest"`. No apuntar a bases externas.

En frontend, además de los comandos anteriores, tanto `pnpm run e2e:focal:critical` como `pnpm run e2e:focal` ejecutan la política de navegador de SEC-SESSION-2 y construyen la entrada aislada de cleanup. Los escenarios nuevos no se cuentan como identidades históricas de Playwright. Comprobar las líneas SENSITIVE_QA, la ausencia de purga en el JAR y el bundle y el inventario por identidad. No activar trazas, vídeo ni capturas de formularios sensibles. Mantener separados los runners Auth y Commercial. [Matriz y restricciones](../qa/SEC_SESSION_2_QA.md).
