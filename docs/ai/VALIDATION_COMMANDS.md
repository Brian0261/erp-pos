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

Autopruebas de los verificadores QA (sin Docker):

```powershell
pnpm run qa:selftest
```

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
