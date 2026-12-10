# Task Execution Playbook - InkToy ERP/POS

## Objetivo

Esta plantilla define el pre-flight y post-flight operativo para agentes AI que trabajan en InkToy ERP/POS. Su finalidad es reducir regresiones, evitar cambios fuera de alcance y mantener trazabilidad antes y despues de modificar el proyecto.

## Alcance

Aplica a tareas documentales, frontend, backend, DB/Flyway, RBAC, Docker/runtime, contratos API, QA regression y hotfixes urgentes.

Este documento no autoriza commits, cambios funcionales, cambios de infraestructura ni uso de datos reales por si mismo. Siempre prevalecen el alcance solicitado, `AGENTS.md`, `docs/ai/AI_AGENT_INSTRUCTIONS.md`, `docs/ai/CHANGE_CONTROL.md` y la confirmacion humana cuando aplique.

## Reglas de oro

1. Revisar `git status` antes de modificar archivos.
2. Trabajar por cambios pequenos, verificables y reversibles.
3. No mezclar deudas tecnicas distintas en una sola intervencion.
4. No tocar archivos fuera de alcance.
5. Si aparece un hallazgo fuera de alcance, reportarlo pero no corregirlo sin autorizacion explicita.
6. No usar datos reales de clientes, ventas, proveedores ni informacion sensible.
7. No modificar `.env` real; usar `.env.example` solo si el alcance lo autoriza.
8. No hacer commit, tag ni push automatico.
9. No mezclar backend y frontend si la tarea no lo exige.
10. No cambiar contratos API sin documentar impacto, compatibilidad y plan de validacion.

## Flujo GitHub Flow — fuente normativa

Esta sección es la fuente normativa del flujo de ramas, PR, CI, revisión y cierre. `AGENTS.md` es la fuente principal de reglas permanentes compartidas y `docs/ai/AI_AGENT_INSTRUCTIONS.md` es complementario; ambos enlazan aquí y no mantienen protocolos paralelos.

### Política de ramas y alcance

- `master` es la rama estable y debe partir del último estado remoto actualizado.
- Para cada tarea autorizada, usar una rama temporal creada desde `master` actualizado. Convención: `feat/<id>-<resumen>`, `fix/<id>-<resumen>`, `docs/<id>-<resumen>`, `test/<id>-<resumen>` o `hotfix/<id>-<resumen>`.
- No crear ramas permanentes `develop` o `release`; no mezclar tareas o fases independientes.
- Crear o cambiar ramas requiere autorización para esa operación. Si el trabajo no autoriza Git writes, limitarse a inspección o cambios locales dentro del alcance expresamente permitido.

### Secuencia por tarea

1. **Preflight:** verificar rama, HEAD, sincronización con remoto, working tree, tags relevantes, instrucciones aplicables y CI. Leer el estado con `git status --porcelain=v1 -z`: el byte NUL separa registros, y en renombres el origen sigue al destino; las rutas nuevas aparecen como no rastreadas. Si hay cambios ajenos, divergencia material o estado inesperado, detenerse y reportar `BLOCKED`; no ocultar ni reubicar cambios.
2. **Plan:** ante incertidumbre, riesgos de seguridad/datos, arquitectura, migraciones, contratos o producción, inspeccionar y presentar plan/criterios antes de Build.
3. **Alcance:** definir archivos, comportamiento, exclusiones, criterios de aceptación y QA proporcional. Una fase no autoriza iniciar otra.
4. **Build:** implementar solo el alcance aprobado en la rama temporal autorizada. Mantener cambios pequeños y revisar el diff.
5. **QA y documentación:** ejecutar checks pertinentes; no repetir suites costosas si existe evidencia válida para el mismo SHA y entorno. Actualizar documentación de la tarea en la misma rama/PR cuando corresponda, sin anticipar resultados que todavía no ocurrieron.
6. **Commit/push/PR:** son tres autorizaciones distintas. Solo realizar cada operación cuando el usuario la autorice expresamente. Publicar únicamente la rama temporal autorizada; no hacer push directo a `master` como flujo habitual.
7. **CI y revisión:** confirmar que CI corresponde al SHA/PR exacto, revisar los cambios y atender conversaciones requeridas. Resolver conversaciones de PR requiere autorización explícita independiente y evidencia suficiente (commit o respuesta que las atienda). Si el repositorio aplica Qodana, preservar su verificación en el SHA exacto. CI verde es requisito de calidad, nunca aprobación ni permiso de merge.
8. **Merge:** requiere autorización humana explícita e independiente. Antes del squash, revisar el SHA exacto del PR y su padre; tras integrar, comprobar que el árbol resultante es equivalente al del PR. Preferir squash merge para mantener un commit coherente por tarea en `master`; no auto-merge.
9. **Post-merge:** verificar el SHA de `master`, CI posterior al merge (sobre el SHA integrado) y sincronización local/remota. Cerrar con evidencia en el PR y/o registro de fase. Eliminar la rama temporal solo con autorización explícita.

Secuencia de referencia para una tarea documental; sustituir `<id>`/`<resumen>` y ejecutar cada escritura solo con su autorización:

```powershell
git status --short
git fetch origin
git switch master
git pull --ff-only origin master
git switch -c docs/<id>-<resumen>
# editar, validar y revisar el diff
git add <archivos-autorizados>
git commit -m "docs(<area>): <resumen>"
git push -u origin docs/<id>-<resumen>
gh pr create --base master --head docs/<id>-<resumen>
```

No ejecutar el bloque completo mecánicamente: cada cambio Git requiere autorización separada. En particular, no añadir un comando de merge al flujo automático.

### Commits, PR y trazabilidad

- Mantener commits pequeños y coherentes en la rama temporal; varios commits de desarrollo son aceptables cuando están autorizados. El squash del PR conserva una historia principal compacta.
- Código, QA y documentación que pertenecen a una tarea deben viajar en la misma rama y PR. No crear como rutina un segundo commit documental después del merge para anotar SHA o CI; registrar la evidencia final en el PR o registro de fase. Una actualización versionada posterior requiere justificación y autorización propias.
- No registrar como hecho un resultado de CI aún no ocurrido. No editar documentación histórica para simular evidencia.
- La política documenta el flujo recomendado; no constituye por sí misma autorización para operaciones Git ni configuración administrativa.

### Gate y autorización por operación

- Implementar ≠ commit; commit ≠ push; push ≠ crear PR; crear/actualizar PR ≠ merge; CI verde ≠ aprobación humana.
- No ejecutar automáticamente commit, push, PR, merge, force push, rebase, amend, tag, eliminación de rama, cambios de protección/ruleset ni despliegue.
- Si una autorización no especifica con claridad la operación y su alcance, detenerse antes de esa escritura y pedir autorización.

### Protección de master — estado verificado y control de cambios

Lectura vigente (2026-12-09, QA-REGRESSION-1-C, `ADMIN_APPLIED`): checks obligatorios `backend`, `frontend`, `e2e-auth` y `e2e-commercial`, todos emitidos por GitHub Actions (`app_id` 15368), con `strict` habilitado. Se mantienen PR obligatorio, resolución de conversaciones, historial lineal, administradores sujetos a las reglas, cero aprobaciones formales, sin force-push ni eliminación de `master`, sin bypasses y sin rulesets. El único cambio semántico fue incorporar `e2e-commercial`. Evidencia administrativa: respaldo externo `QA-REGRESSION-1-C-ADMIN`. La comprobación operativa de `e2e-commercial` como requerido en un PR `full` real sigue pendiente.

Los PR legítimos clasificados como `docs_only` conservan los cuatro checks obligatorios. El job `changes` clasifica el diff; cada job valida esa clasificación, termina en success y omite justificadamente solo los pasos pesados (Maven, pnpm, Playwright y el gate comercial). Ese success no equivale a ejecutar las suites completas. Según la lógica vigente de `ci.yml`, cualquier cambio fuera de `README.md` y `docs/*.md` produce `full`; los casos fueron acreditados en el Lote B. CI verde no equivale a autorización de merge.

La consulta de protección clásica y rulesets del 2026-11-18 (lectura histórica, previa a QA-REGRESSION-1-C) confirmó:

- PR obligatorio para actualizar `master`;
- checks obligatorios `backend`, `frontend` y `e2e-auth` de GitHub Actions;
- rama actualizada antes del merge, conversaciones resueltas e historial lineal;
- administradores sujetos a las reglas, sin force-push ni eliminación de `master`;
- cero aprobaciones formales obligatorias y ningún ruleset adicional aplicable.

La [evidencia de cierre del PR #32](https://github.com/Brian0261/erp-pos/pull/32#issuecomment-6966826480)
acredita su aplicación. Esta lectura es una referencia fechada: reconsultar
protección clásica y rulesets antes de cada integración. Los checks obligatorios
no sustituyen los demás jobs y controles aplicables a la tarea. Modificar reglas
requiere autorización administrativa específica; no usar privilegios para omitirlas.

No exigir aprobación de reviewer mientras no exista una segunda persona revisora disponible. No habilitar por defecto merge queue, auto-merge, despliegue productivo requerido, restricciones por equipos/organización ni commits firmados obligatorios sin necesidad y configuración verificadas. Antes de guardar required checks, confirmar en un PR real sus contextos exactos y que sean inequívocos/no omitibles; los nombres de jobs observados son `backend`, `frontend`, `e2e-auth` y `e2e-commercial`. La configuración efectiva solo se confirma leyéndola después de la fase administrativa autorizada.

### Transición de adopción

La secuencia siguiente conserva los gates de adopción originales; el estado
verificado vigente se registra arriba y en D-024 de `DECISIONS_LOG.md`.

1. **A — documentación local:** registrar la política en este playbook, enlazarla desde las instrucciones generales y `AGENTS.md`, y dejar constancia en `DECISIONS_LOG.md`. No crear PR/commit/push como parte de esa fase si no se autorizan.
2. **B — PR de transición:** requiere autorización independiente; rama documental temporal, PR hacia `master`, los checks requeridos de esa fase (en la transición original, `backend`, `frontend` y `e2e-auth`), revisión de diff y autorización humana de squash merge. Verificar CI y sincronización tras el merge. No activar protecciones desde esta fase.
3. **C — configuración administrativa:** requiere autorización separada; verificar disponibilidad de checks y capacidad operativa, aplicar únicamente la protección aprobada y luego leer/verificar las reglas efectivas y bypasses.
4. **D — adopción continua:** aplicar el flujo normal a cada tarea con alcance y autorizaciones explícitas.

El estado real de cada etapa debe reportarse con evidencia; documentar la transición no habilita ni afirma la configuración de GitHub.

## Checklist docs-only

### Que leer antes

- `docs/ai/AI_AGENT_INSTRUCTIONS.md`.
- Este playbook y `docs/ai/DECISIONS_LOG.md` cuando la tarea afecte procedimientos o decisiones.
- `docs/ai/CHANGE_CONTROL.md` o `docs/ai/CURRENT_STATUS.md` solo si el cambio registra o depende de una fase/estado actual.
- El documento objetivo y las fuentes directamente relacionadas; no recorrer toda la documentación por defecto.

### Que NO tocar

- Backend, frontend, rutas, guards, AuthService, JWT/interceptor.
- Docker, Flyway, base de datos, scripts operativos.
- Datos reales o archivos `.env` reales.

### Pre-flight checklist

- Confirmar que el alcance es documental.
- Identificar los archivos documentales exactos a editar.
- Verificar que no se mezclen cambios funcionales ni refactors.
- Revisar si el cambio debe citar evidencia de `README.md`, `docs/qa` o ADR.

### Comandos minimos

```powershell
git status
git diff --stat
```

### Validacion post-flight

- Revisar diff del documento modificado.
- Confirmar que no hay archivos funcionales modificados.
- Confirmar que el contenido no contradice `README.md`, `docs/qa` ni `docs/ai` vigente.

### Cuando actualizar docs/qa

- Solo si el documento cambia un protocolo QA, checklist de regresion o evidencia de validacion.

### Cuando hacer commit

- Solo con autorizacion humana explicita.

### Riesgos tipicos

- Documentar estado no verificado como hecho.
- Contradecir matrices QA existentes.
- Cambiar alcance tecnico por una tarea que era solo documental.

## Checklist frontend-only

### Que leer antes

- `README.md`.
- `docs/ai/CURRENT_STATUS.md`.
- `docs/qa/MATRIX_SCREENS_ENDPOINTS.md`.
- `docs/qa/MATRIX_ROLES_PERMISSIONS.md`.
- `docs/qa/FRONTEND_QA_FINDINGS.md`.
- `docs/qa/REGRESSION_CHECKLIST.md`.

### Que NO tocar

- Backend, controladores, servicios Java, repositorios, migraciones y Flyway.
- Contratos API salvo autorizacion explicita.
- Docker/Nginx salvo que el alcance sea runtime/frontend deployment.

### Pre-flight checklist

- Identificar pantalla, componente y servicio Angular involucrado.
- Confirmar roles permitidos y rutas protegidas.
- Confirmar si el cambio es visual-only o afecta flujo/estado/API.
- Revisar protocolo UX-011 anti-cache si habra validacion visual.

### Comandos minimos

```powershell
cd frontend
pnpm run build
```

### Validacion post-flight

- Build Angular exitoso.
- Smoke manual de la ruta objetivo.
- Validar consola sin `pageerror` ni errores criticos inesperados.
- Validar network sin `500` inesperados, sin CORS y sin llamadas directas a `localhost:8080`.
- Si aplica Docker/Nginx, validar en `http://localhost:4200` con `?ngsw-bypass=true`.

### Cuando actualizar docs/qa

- Si cambia comportamiento observable, flujo de usuario, permisos visuales, layout global o protocolo QA.

### Cuando hacer commit

- Solo con autorizacion humana explicita y despues de build/validacion proporcional.

### Riesgos tipicos

- Romper RBAC visual aunque backend siga protegido.
- Validar una version cacheada del frontend.
- Cambiar servicios o contratos por un ajuste que debia ser visual.

## Checklist backend-only sin DB

### Que leer antes

- `README.md`.
- `docs/ai/DECISIONS_LOG.md`.
- `docs/qa/MATRIX_API_ENDPOINTS.md`.
- `docs/qa/MATRIX_ROLES_PERMISSIONS.md`.
- `docs/qa/BACKEND_QA_FINDINGS.md`.

### Que NO tocar

- Frontend, rutas Angular, guards, layout y estilos.
- Migraciones Flyway y estructura DB.
- Docker Compose salvo que el alcance lo pida.

### Pre-flight checklist

- Identificar modulo, endpoint, servicio o regla de negocio afectada.
- Confirmar codigos HTTP esperados.
- Verificar roles permitidos.
- Confirmar si hay pruebas existentes cercanas.

### Comandos minimos

```powershell
cd backend
mvn clean test
```

### Validacion post-flight

- Tests backend exitosos.
- Si toca controladores, seguridad o contratos: ejecutar `mvn clean verify`.
- Smoke HTTP del endpoint afectado si hay runtime disponible y el alcance lo requiere.

### Cuando actualizar docs/qa

- Si cambia comportamiento observable, codigo HTTP, permisos, payload, regla de negocio o cobertura QA.

### Cuando hacer commit

- Solo con autorizacion humana explicita.

### Riesgos tipicos

- Cambiar contrato sin actualizar matriz API.
- Introducir respuestas `500` para errores de negocio.
- Desalinear frontend existente que consume `/api/v1`.

## Checklist backend con DB/Flyway

### Que leer antes

- `README.md`.
- `docs/ai/CURRENT_STATUS.md`.
- `docs/ai/DECISIONS_LOG.md`.
- `docs/qa/BACKEND_QA_FINDINGS.md`.
- `docs/qa/MVP_STABILIZATION_REPORT.md`.
- ADR relevantes en `docs/adr`.

### Que NO tocar

- Migraciones historicas ya aplicadas.
- Datos reales o bases productivas.
- Frontend salvo que el cambio DB altere contrato requerido por UI y este autorizado.

### Pre-flight checklist

- Confirmar que el cambio DB es imprescindible.
- Crear migracion nueva, nunca editar checksums historicos.
- Definir rollback conceptual y riesgo de datos.
- Confirmar si se requiere validacion de consistencia SQL.

### Comandos minimos

```powershell
cd backend
mvn clean verify
```

### Validacion post-flight

- Flyway aplica sin errores.
- Backend arranca correctamente.
- Health `/api/v1/health` y `/api/v1/health/db` responden OK si runtime esta levantado.
- Ejecutar smoke del modulo afectado y consistencia SQL si aplica.

### Cuando actualizar docs/qa

- Siempre que haya migracion, restriccion DB, indice, cambio de integridad o cambio observable de datos.

### Cuando hacer commit

- Solo con autorizacion humana explicita y despues de validar Maven + Docker/Flyway.

### Riesgos tipicos

- Romper Flyway por editar migraciones historicas.
- Crear migracion no idempotente para datos existentes.
- Introducir constraints sin revisar datos previos.

## Checklist RBAC/rutas protegidas

### Que leer antes

- `docs/qa/MATRIX_ROLES_PERMISSIONS.md`.
- `docs/qa/MATRIX_API_ENDPOINTS.md`.
- `docs/qa/MATRIX_SCREENS_ENDPOINTS.md`.
- `docs/qa/FRONTEND_QA_FINDINGS.md`.
- `README.md`.

### Que NO tocar

- Modulos no relacionados al permiso/ruta objetivo.
- Contratos API no involucrados.
- Datos reales.

### Pre-flight checklist

- Identificar rol, ruta frontend y endpoint backend afectado.
- Confirmar si el cambio es visual, API o ambos.
- Definir casos esperados `200`, `401` y `403`.
- Confirmar redireccion esperada en frontend cuando la ruta no esta permitida.

### Comandos minimos

```powershell
cd backend
mvn clean test
cd ../frontend
pnpm run build
```

### Validacion post-flight

- API: validar sin token `401`, rol no permitido `403`, rol permitido `200`.
- Frontend: validar menu/ruta permitida y ruta forzada bloqueada por rol.
- Confirmar que no se debilita seguridad backend aunque la UI oculte opciones.

### Cuando actualizar docs/qa

- Siempre que cambie una regla de rol, guard, ruta protegida, menu o acceso endpoint.

### Cuando hacer commit

- Solo con autorizacion humana explicita tras validacion cruzada frontend/backend.

### Riesgos tipicos

- Proteger solo frontend y dejar endpoint abierto.
- Cambiar menu sin cambiar ruta o viceversa.
- Romper flujos validos para `CAJERO`, `ALMACENERO` o `SUPERVISOR`.

## Checklist Docker/runtime

### Que leer antes

- `README.md`.
- `docs/ai/VALIDATION_COMMANDS.md`.
- `docs/qa/REGRESSION_CHECKLIST.md`.
- `docs/qa/MVP_STABILIZATION_REPORT.md`.

### Que NO tocar

- Docker Compose, Nginx, variables o scripts si la tarea no es runtime.
- `.env` real.
- Base de datos o volumenes sin autorizacion explicita.

### Pre-flight checklist

- Confirmar si el cambio requiere rebuild o solo runtime smoke.
- Identificar servicios afectados: `postgres`, `backend`, `frontend`.
- Confirmar variables esperadas sin exponer secretos.

### Comandos minimos

```powershell
docker compose config
```

### Validacion post-flight

- Revisar estado de servicios.
- Revisar logs backend/frontend sin errores criticos de arranque.
- Validar proxy `/api` y health si corresponde.

### Cuando actualizar docs/qa

- Si cambia comportamiento runtime, protocolo operativo, proxy, cache, CORS o evidencia de despliegue local.

### Cuando hacer commit

- Solo con autorizacion humana explicita y validacion runtime completa.

### Riesgos tipicos

- Validar contra `ng serve` en vez de Nginx Docker.
- Mezclar `localhost` y `127.0.0.1` sin control.
- Ocultar fallos de arranque por no revisar logs.

## Checklist UI/layout/theme/sidebar

### Que leer antes

- `docs/qa/REGRESSION_CHECKLIST.md`.
- `docs/qa/FRONTEND_QA_FINDINGS.md`.
- `docs/qa/MATRIX_ROLES_PERMISSIONS.md`.
- `docs/qa/MATRIX_SCREENS_ENDPOINTS.md`.
- `docs/ai/CURRENT_STATUS.md`.

### Que NO tocar

- Backend, endpoints, guards, AuthService, JWT/interceptor.
- Rutas y permisos reales salvo autorizacion explicita.
- Docker/Nginx salvo que la tarea sea de runtime visual.

### Pre-flight checklist

- Confirmar si el cambio es visual-only.
- Identificar componentes/layout afectados.
- Confirmar comportamiento por rol, responsive, tema claro/oscuro y persistencia local si aplica.
- Preparar validacion anti-cache UX-011.

### Comandos minimos

```powershell
cd frontend
pnpm run build
```

### Validacion post-flight

- Validar desktop y mobile/responsive basico.
- Validar roles `ADMIN`, `CAJERO`, `ALMACENERO`, `SUPERVISOR` si afecta shell/sidebar.
- Validar tema claro/oscuro, logout, scroll y rutas protegidas si aplica.
- Confirmar sin `pageerror`, sin CORS, sin `500` inesperados.

### Cuando actualizar docs/qa

- Si cambia layout global, sidebar, tema, protocolo visual o rutas visibles por rol.

### Cuando hacer commit

- Solo con autorizacion humana explicita.

### Riesgos tipicos

- Romper scroll del shell o footer de logout.
- Validar UI cacheada.
- Cambiar permisos visibles sin actualizar matriz.

## Checklist API contract

### Que leer antes

- `docs/qa/MATRIX_API_ENDPOINTS.md`.
- `docs/qa/MATRIX_SCREENS_ENDPOINTS.md`.
- `docs/ai/DECISIONS_LOG.md`.
- `README.md`, seccion de contrato paginado estable `v2`.

### Que NO tocar

- Consumidores frontend no relacionados.
- Contratos `/api/v1` legado sin plan de compatibilidad.
- DTOs compartidos fuera de alcance.

### Pre-flight checklist

- Identificar endpoint, metodo, request DTO, response DTO y roles.
- Confirmar si el cambio es compatible o breaking.
- Confirmar impacto en frontend y tests.
- Definir codigos esperados para errores de negocio.

### Comandos minimos

```powershell
cd backend
mvn clean verify
```

### Validacion post-flight

- Validar JSON de respuesta esperado.
- Validar errores `400`, `401`, `403`, `404`, `409` o `422` segun corresponda.
- Confirmar compatibilidad `v1`/`v2` cuando aplique.

### Cuando actualizar docs/qa

- Siempre que cambie endpoint, request, response, codigo HTTP, roles o version API.

### Cuando hacer commit

- Solo con autorizacion humana explicita y contrato documentado.

### Riesgos tipicos

- Cambiar nombres de campos usados por Angular.
- Romper `v1` mientras frontend no migra a `v2`.
- Devolver `500` en reglas de negocio esperadas como `409/422`.

## Checklist QA regression

### Que leer antes

- `docs/qa/REGRESSION_CHECKLIST.md`.
- `docs/qa/MVP_STABILIZATION_REPORT.md`.
- `docs/qa/BUG_REPORT.md`.
- `docs/qa/FRONTEND_QA_FINDINGS.md`.
- `docs/qa/BACKEND_QA_FINDINGS.md`.

### Que NO tocar

- Codigo funcional durante una tarea de auditoria/regresion, salvo autorizacion explicita.
- Datos reales.
- Scripts destructivos o resets de entorno.

### Pre-flight checklist

- Definir modulo, roles y flujos a auditar.
- Identificar datos QA permitidos.
- Separar hallazgos por severidad.
- Distinguir comportamiento esperado de bug real.

### Comandos minimos

```powershell
git status
git diff --stat
```

### Validacion post-flight

- Reportar hallazgos con archivo/modulo/riesgo/severidad.
- No corregir hallazgos fuera de alcance.
- Si se ejecutaron builds o Docker, documentar resultados exactos.

### Cuando actualizar docs/qa

- Cuando se confirma nueva evidencia QA, se cierra una deuda, cambia un checklist o aparece un bug relevante.

### Cuando hacer commit

- Solo con autorizacion humana explicita y normalmente como cambio documental `docs:`.

### Riesgos tipicos

- Corregir mientras se audita sin autorizacion.
- Usar datos mutables sin registrar impacto.
- Confundir `404` esperado de caja sin sesion con bug bloqueante.

## Checklist hotfix urgente

### Que leer antes

- `docs/ai/AI_AGENT_INSTRUCTIONS.md`.
- `docs/ai/CHANGE_CONTROL.md`.
- Documento QA del modulo afectado.
- Archivo o diff relacionado al fallo reportado.

### Que NO tocar

- Archivos no necesarios para resolver el fallo.
- Refactors, mejoras cosmeticas o deudas no relacionadas.
- Configuracion, DB o datos reales si no son causa directa autorizada.

### Pre-flight checklist

- Reproducir o entender el fallo con evidencia minima.
- Identificar el cambio mas pequeno que corrige el problema.
- Confirmar impacto esperado y riesgo de regresion.
- Definir validacion minima antes de editar.

### Comandos minimos

```powershell
git status
git diff --stat
```

Adicionalmente, ejecutar la validacion proporcional al modulo afectado:

```powershell
cd frontend
pnpm run build
```

o

```powershell
cd backend
mvn clean test
```

### Validacion post-flight

- Confirmar que el fallo original queda resuelto.
- Confirmar que no se tocaron archivos fuera de alcance.
- Ejecutar smoke minimo del flujo afectado.
- Revisar `git diff --stat` para limitar superficie del cambio.

### Cuando actualizar docs/qa

- Si el hotfix corrige bug `CRITICAL`, `HIGH` o `MEDIUM`, cambia comportamiento observable o agrega protocolo de validacion.

### Cuando hacer commit

- Solo con autorizacion humana explicita, despues de validacion minima y resumen de riesgo residual.

### Riesgos tipicos

- Arreglar sintomas con cambios amplios.
- Introducir regresion colateral por refactor apresurado.
- Saltarse validaciones por urgencia.

## Matriz de validacion por impacto

Sustituye a la antigua matriz rapida. Es **acumulativa**: un cambio que toca varias categorias ejecuta la union de sus
filas, y lo "Obligatorio" de una fila no se convierte en opcional por existir otra fila mas ligera. Los comandos se
ejecutan desde `frontend` (Node 22.23.4, pnpm 12.19.0) o `backend` (Maven Wrapper, Java 17); su detalle esta en
[`VALIDATION_COMMANDS.md`](VALIDATION_COMMANDS.md) y en [`frontend/TESTING.md`](../../frontend/TESTING.md).

### Niveles de validacion

| Nivel | Cuando | Que es | Evidencia |
| --- | --- | --- | --- |
| T1 focal | Mientras se implementa | Pruebas del area tocada: `pnpm test --include=<spec>`, `pnpm exec tsc -p tsconfig.spec.json --noEmit`, `pnpm run e2e:focal:critical`, `pnpm run qa:selftest`, `.\mvnw.cmd -Dtest=<Clase> test` | Salida y codigo de salida de cada comando |
| T2 integracion temprana | Antes de congelar el candidato | Gates reales con PostgreSQL efimero: `node e2e/qa/qa-toolchain.mjs launch auth\|recovery "<ruta-absoluta-a-pnpm>"` | Reporte del runner (evidencia del Comercial validada por el propio runner) |
| T3 candidato congelado | Una sola vez, con blobs verificados antes y despues | Suite unitaria completa + `verify-unit-report.mjs`, `tsc` de app y specs, `pnpm run build`, `pnpm run e2e:focal`, billing-series, Auth y Comercial segun la matriz; `.\mvnw.cmd clean verify` si hay cambios de backend | Informe, identidades de pruebas y manifiesto SHA-256 |
| T4 CI remoto | PR y post-merge | Workflow oficial sobre el SHA o el merge exacto | Checks del PR; CI verde es evidencia, nunca permiso de merge |

Reglas transversales:

- **Mock transporte vs integracion real.** `e2e:focal`, `e2e:focal:critical`, billing-series e internal-note interceptan
  todo `/api` en el navegador: acreditan comportamiento de la interfaz, no el contrato HTTP real ni la base de datos.
  Si el cambio puede afectar el contrato real, la fila exige ademas un gate de integracion (backend con PostgreSQL,
  Auth o Comercial).
- **QA no-write vs controlada.** `launch auth` es no-write. `launch recovery` (Comercial) escribe solo datos sinteticos en
  un PostgreSQL efimero, aislado y verificado por el runner, sin envios fiscales externos. Ninguna QA escribe en datos reales.
- **Evidencia local vs remota.** La evidencia local no sustituye al CI del SHA exacto; el CI no sustituye la evidencia
  local de los gates que no ejecuta (hoy `e2e:focal`, el gate focal integral). El job `frontend` del CI ejecuta
  `qa:selftest` y `e2e:focal:critical`; que se ejecutaron sobre un SHA concreto se comprueba en los pasos de ese job
  (T4), no se supone por un check verde.
- **Focal vs integral.** T1 detecta pronto; no acredita el candidato. T3 se ejecuta sobre el candidato congelado; si
  cambian los blobs, la evidencia anterior no se atribuye al nuevo contenido, y se reutiliza solo la de modulos intactos
  con el mismo SHA y entorno.
- **Omision legitima vs indebida.** Es legitima la que la propia fila declara (por ejemplo, un cambio solo de
  documentacion no compila). Es indebida omitir un "Obligatorio", reducir la seleccion, excluir o poner en cuarentena una
  prueba, anadir reintentos, debilitar una asercion o reutilizar evidencia de otros blobs. Un fallo se agrupa por causa raiz
  y se corrige; no se reintenta a ciegas ni se acepta una justificacion escrita como sustituto de la prueba.
- **Comercial, transaccional y seguridad.** Si el cambio puede afectar cobro, venta, stock, caja, comprobantes, sesion,
  JWT, permisos o aislamiento, sus validaciones no son opcionales aunque el cambio parezca pequeno.
- **Ambiente.** El gate focal necesita red del host: con `--network none` no se emiten los eventos `offline`/`online` y
  `session-ownership` falla por el entorno, no por el producto.

### Matriz por categoria

| Categoria (disparador por ruta) | Obligatorio | Condicional | Omitible justificadamente | Documentacion a actualizar |
| --- | --- | --- | --- | --- |
| Solo documentacion (`docs/**/*.md`, `README.md`) | `git status`, `git diff --stat`; revisar diff y coherencia con las fuentes de verdad | Cualquier archivo fuera de `README.md` y `docs/*.md`, o una alta/baja/renombre, corre el CI completo: aplicar tambien la fila del archivo | Build, unitarias y E2E (el CI clasifica `docs_only`) | `docs/ai` o el documento objetivo; `docs/qa` solo si cambia el protocolo QA |
| UX/UI de presentacion (plantillas, estilos, `features/**` sin logica de estado) | `pnpm exec tsc -p tsconfig.spec.json --noEmit`, `pnpm run build`, unitaria del componente; verificacion visual real en navegador (desktop/mobile, tema, scroll, teclado, foco, roles) | `pnpm run e2e:focal` si toca POS o layout | Auth y Comercial; backend | `REGRESSION_CHECKLIST`, `FRONTEND_QA_FINDINGS` si hay hallazgo |
| Estado y persistencia del frontend (servicios, signals, `effect`, borradores, almacenamiento) | Unitarias de los dependientes (`--include` por simbolo), `pnpm run e2e:focal:critical`, `tsc` de specs | `pnpm run e2e:focal` si hay HTTP diferido (Zoneless); T2 Comercial si toca borrador o recuperacion del POS | Backend | `REGRESSION_CHECKLIST` si cambia UX/flujo |
| Auth, JWT, sesion y permisos (`core/auth/**`, interceptores, guards, `shared/layout/**`, `e2e/helpers/recovery-commercial.ts`, `backend/**/security/**`) | Unitarias de `core/auth`, `interceptors`, `guards` y `layout`; `pnpm run e2e:focal:critical`; T2 `launch auth`; ABA/mismo bearer, dos pestanas, 401/403/red/5xx, cambio de roles en la misma sesion y respuesta tardia de otro propietario | T2 `launch recovery` si cambia el formato de almacenamiento, la politica de fallos o el helper; backend `JwtAccount*`, `AuthRbacCors*`, `SecurityConfigTest` | Cambios de UX no relacionados | `MATRIX_ROLES_PERMISSIONS`, `MATRIX_SCREENS_ENDPOINTS` |
| Contrato HTTP (DTO, controladores, servicios `data/*`) | Prueba de integracion backend del endpoint, unitaria del servicio consumidor, compatibilidad `v1/v2`, codigos HTTP | Auth o Comercial si el runner usa el contrato (los mocks no lo acreditan) | E2E de modulos ajenos | `MATRIX_API_ENDPOINTS`, `MATRIX_SCREENS_ENDPOINTS`, README si aplica |
| POS, checkout, caja y pagos (`features/sales/**`, `backend/**/sales\|cash\|checkout`) | Unitarias de `sales`, `pnpm run e2e:focal`, T2 `launch recovery` (todos los escenarios obligatorios, sin POST duplicados) | Pruebas `PosMoney*` y `CheckoutConfirmation*` del backend | Auth si no toca la sesion | `REGRESSION_CHECKLIST`, `MVP_STABILIZATION_REPORT` |
| Stock e inventario | Unitarias de `inventory`; integracion backend `Inventory*` y `Warehouse*` | Comercial si afecta el descuento de stock en una venta | Auth, Zoneless | `BACKEND_QA_FINDINGS`, `REGRESSION_CHECKLIST` |
| Comprobantes y facturacion (`billing`, `Fiscal*`) | Unitarias de `billing`; `pnpm run e2e:billing-series:ci`; backend `Fiscal*` de integracion | Comercial (boleta y factura en borrador); DRAFT no equivale a aceptacion fiscal; ningun envio fiscal externo | Auth | `BACKEND_QA_FINDINGS`, `REGRESSION_CHECKLIST` |
| PostgreSQL, transacciones, migraciones y concurrencia | `.\mvnw.cmd clean verify`; prueba de migracion con PostgreSQL real; concurrencia con barreras (nunca `sleep`); Flyway aditivo | Comercial; dos instancias cuando aplique | Frontend | `BACKEND_QA_FINDINGS`, `REGRESSION_CHECKLIST`, `MVP_STABILIZATION_REPORT` |
| Backend sin DB | `.\mvnw.cmd clean test`; regla o endpoint afectado si hay runtime | `-Dtest=<Clase>` en T1 | Frontend | `MATRIX_API_ENDPOINTS` o findings si cambia contrato o comportamiento |
| Docker y runtime | `docker compose config`, `docker compose up --build -d`, `docker compose ps`; logs de backend y frontend, health y proxy `/api` | Auth o Comercial si cambia la imagen QA | Unitarias si no toca codigo | `REGRESSION_CHECKLIST`, `MVP_STABILIZATION_REPORT` |
| Dependencias, configuracion, QA, infraestructura y CI (`package.json`, `pnpm-lock.yaml`, `Dockerfile`, `ci.yml`, `e2e/qa/**`, `playwright*.ts`, `vitest.config.cjs`) | T3 completo; `pnpm run qa:selftest`; `pnpm run e2e:focal:critical` | CI del PR sobre el SHA exacto; los cambios de workflow o de proteccion de `master` requieren autorizacion propia | - | `docs/ai`, `frontend/TESTING.md` |
| Regresion QA | `git status`, `git diff --stat` y los comandos de las filas afectadas | Flujos criticos y roles definidos por el alcance | - | `REGRESSION_CHECKLIST`, `BUG_REPORT`, findings |
| Hotfix urgente | `git status`, `git diff --stat`; reproducir y corregir el fallo; smoke del flujo; la fila de la categoria tocada | - | Las filas de categorias no tocadas; nunca lo obligatorio de la categoria afectada | `docs/qa` si el bug es relevante o cambia lo observable |

El gate focal y sus limites:

- `pnpm run e2e:focal:critical` exige exactamente las identidades de `CRITICAL_SCENARIOS` del inventario
  `e2e/qa/focal-scenarios.mjs`, cada una aprobada en su primer intento: cualquier fallo, omision, flaky, reintento,
  identidad faltante, sustituida o extra, o un codigo de salida distinto de cero impide declarar PASS. Es el gate focal de
  referencia y el que ejecuta el CI.
- `pnpm run e2e:focal` exige exactamente todas las identidades de `FOCAL_SCENARIOS` (las criticas incluidas). No se
  vuelve verde excluyendo pruebas no criticas: los fallos de esos escenarios se tratan como hallazgos con causa raiz, no
  se excluyen ni se reintentan para obtener verde. Se ejecuta cuando la matriz por impacto lo exige, no en cada PR; el CI no
  lo ejecuta por defecto (coste mayor y la matriz decide cuando aplica).
- Ambos compilan la aplicacion en un directorio propio, la sirven solo por loopback y verifican el reporte por identidad de
  prueba, no por totales.
- **En el CI** (job `frontend`, tras billing-series e internal-note y solo en modo `full`): `qa:selftest` y despues
  `e2e:focal:critical`, ambos sin `continue-on-error` y con la misma condicion que el resto de pasos pesados. La unica
  omision permitida es la de `docs_only`, que fija el clasificador (falla cerrado y el paso «Validate CI classification»
  rompe el job si el detector falla). Un job verde es valido solo si ejecuto sus controles o si omitio porque
  `docs_only` lo permite expresamente; que un control obligatorio no se ejecute en modo `full` es un defecto del
  workflow. Por eso los pasos se comprueban en el log del SHA exacto y no se infieren del color del check.
- **Evidencia focal del CI.** Con `INKTOY_FOCAL_EVIDENCE_DIR` (absoluto) el runner escribe `focal-evidence.json`. Se
  construye por allowlist de campos (minimizacion de datos), no por limpieza de texto libre. Conserva solo: SHA, evento y
  numeros de ejecucion validados; seleccion; resultado; codigo del verificador de un conjunto cerrado; codigo de salida y
  estadisticas de Playwright; por escenario, resultado, intentos, duracion y una categoria de diagnostico cerrada
  (`timeout`, `assertion`, `error`, `unspecified`, `none`); identidades que son filas literales del inventario focal
  (esperadas, faltantes, duplicadas o inesperadas conocidas); y solo el **numero** de identidades desconocidas, que
  aparecen como `unexpected-N`. No guarda mensajes de error, trazas, adjuntos, logs, entorno, cabeceras, URLs, rutas ni
  textos del reporte que no esten en el inventario. Es evidencia best-effort: sirve para diagnosticar, no es un registro
  completo; el detalle de un fallo esta en el log del job y se reproduce con el mismo SHA. Se escribe tambien cuando el
  gate falla y se publica como artefacto de 7 dias; ni escribirla ni publicarla altera el resultado del gate.

## Cierre operativo obligatorio

Antes de cerrar cualquier tarea, el agente debe reportar:

1. Objetivo atendido.
2. Alcance real aplicado.
3. Archivos modificados.
4. Validaciones ejecutadas.
5. Hallazgos fuera de alcance.
6. Riesgos residuales.
7. Confirmacion de si hubo o no cambios funcionales.
8. Confirmacion de si hubo o no commit, tag o push.
