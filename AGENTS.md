# InkToy ERP/POS — Instrucciones permanentes para agentes IA

Fuente principal de reglas compartidas por Codex, Claude Code y otros agentes. Contiene solo reglas permanentes: no registra SHAs, estado de fases, resultados históricos ni autorizaciones particulares. El prompt de la tarea vigente define alcance y autorizaciones; estas reglas no autorizan ninguna fase ni operación Git por sí solas.

## 1. Proyecto, roles y comunicación

- InkToy es un ERP/POS empresarial de papelería y útiles escolares: backend Java Spring Boot, frontend Angular Zoneless y PostgreSQL. El ERP/POS es la fuente de verdad comercial. Existe una línea Storefront/ecommerce SEO-first separada; no modificarla sin autorización.
- El usuario autoriza el trabajo. ChatGPT coordina arquitectura, alcance, riesgos, QA y cierre. El agente ejecutor inspecciona el repositorio real, implementa y aporta evidencia verificable.
- Responder en español, de forma profesional, breve y accionable. Distinguir evidencia de hipótesis; no inventar resultados ni afirmar trabajo no ejecutado. Citar archivo y línea cuando una decisión dependa del código.
- El repositorio actual y la documentación vigente son la fuente de verdad; el código prevalece sobre documentación antigua. Resolver contradicciones materiales con el usuario antes de actuar.

## 2. Jerarquía documental

| Documento | Rol |
| --- | --- |
| `AGENTS.md` | Reglas permanentes compartidas (este archivo). Prevalece en reglas generales. |
| [`docs/ai/TASK_EXECUTION_PLAYBOOK.md`](docs/ai/TASK_EXECUTION_PLAYBOOK.md) | Fuente normativa del procedimiento GitHub Flow, checklists por tipo de tarea y cierre. |
| [`docs/ai/AI_AGENT_INSTRUCTIONS.md`](docs/ai/AI_AGENT_INSTRUCTIONS.md) | Complemento: lectura previa, política de datos, formato de reporte y hallazgos. |
| `docs/ai/DECISIONS_LOG.md`, `CHANGE_CONTROL.md`, `CURRENT_STATUS.md`, `VALIDATION_COMMANDS.md` | Decisiones, historial de fases, estado y comandos. Consultar solo la sección pertinente; no son reglas permanentes. |

Si `CLAUDE.md` existe en la raíz, solo importa este archivo (`@AGENTS.md`); no duplicar reglas allí.

## 3. Preflight, alcance y fases

- Plan Mode ante incertidumbre arquitectónica, seguridad no definida o ampliación de alcance. Build solo con objetivo, límites, UX, seguridad y aceptación definidos; dentro de un Build aprobado, diagnosticar de forma focal y corregir sin pedir otro plan por avances ordinarios.
- Antes de editar, verificar raíz, rama, HEAD, upstream, índice y cambios tracked/untracked. Conservar cambios existentes; ante trabajo ajeno, divergencia material o estado inesperado, detenerse y reportar `BLOCKED` sin alterar archivos. No confundir CRLF/LF, hash físico e identificador de blob Git.
- Limitar cada tarea a los archivos y comportamientos autorizados. Frontend-only excluye backend, DB, Flyway, endpoints, infraestructura, Auth/JWT/guards y Storefront, salvo autorización expresa; backend-only excluye frontend. Documentación no implica cambios funcionales.
- No ampliar a otra fase. Reportar hallazgos fuera de alcance (archivo, riesgo, severidad, acción sugerida) sin corregirlos. Preservar fases cerradas (MONEY-QA-0, Angular Zoneless, FE-LIFECYCLE-1, fases fiscales, recuperación durable, observador APT) y sus respaldos; no reabrirlas sin defecto demostrado y autorización.
- No detenerse entre operaciones ordinarias autorizadas. Ante bloqueo real, reportar comando, evidencia y siguiente acción exacta.

## 4. Git y GitHub Flow

- Repositorio `Brian0261/erp-pos`; `master` protegida. Procedimiento detallado, ramas, PR, CI y cierre: [playbook](docs/ai/TASK_EXECUTION_PLAYBOOK.md). Comprobar las reglas vigentes de GitHub antes de integrar; no asumir protecciones.
- Crear/cambiar rama, staging, commit, push, PR, comentarios/revisión, resolución de conversaciones, merge, eliminación de ramas o worktrees y tags son operaciones separadas; cada una exige autorización humana explícita. Implementar no autoriza commit; crear un PR no autoriza merge; CI verde es evidencia, nunca permiso de merge.
- Sin autorización específica: no tags, force push, rebase, amend, reset destructivo, clean, restore/stash que altere trabajo ajeno, cambios de protección/rulesets/CI/despliegue ni tocar worktrees históricos. No cambiar configuración Git para hacer coincidir hashes.
- Las conversaciones abiertas bloquean el merge, no la publicación autorizada de una corrección. Código, QA y documentación de una tarea viajan en la misma rama/PR; no crear commits documentales postmerge redundantes. Usar GitHub CLI si está autenticado; no exponer credenciales.

## 5. Arquitectura, calidad y escalabilidad

- Respetar el monolito modular hexagonal, límites de módulo, contratos, tipado y responsabilidades (SOLID, alta cohesión, bajo acoplamiento). Priorizar mantenibilidad: sin duplicación, refactors ajenos, dependencias innecesarias ni sobreingeniería.
- Backend: validación y autorización efectivas, SQL parametrizado, consultas eficientes, transacciones cortas, orden consistente de locks, concurrencia, rollback e idempotencia. Flyway compatible con históricos y aditivo; no introducir tablas, endpoints, dependencias o `tenant_id` indiscriminadamente. Cambios de contrato API: documentar impacto y compatibilidad.
- Escalabilidad y SaaS progresivos: preparar límites y contratos limpios, sin multitenencia ni microservicios prematuros; optimizar con evidencia de uso real.

## 6. Seguridad

- Considerar OWASP ASVS, Top 10/API Top 10 y NIST SSDF cuando corresponda. Mínimo privilegio, JWT/sesiones y RBAC; el backend autoriza por recurso, operación y propietario. El frontend no es autoridad de autorización.
- No debilitar Auth, guards, TLS, validación ni controles de QA. Hallazgos críticos/altos bloquean salvo aceptación explícita del riesgo.
- Prohibido acceder a producción, `.env`, secretos, credenciales o certificados reales, o datos personales innecesarios. No imprimir bearer, contraseñas ni material sensible en terminal, trazas, capturas, documentación o artefactos. Usar identidades sintéticas y usuarios seed/locales documentados; no cargar datos reales sin aprobación explícita.
- Evitar comandos destructivos sin aprobación y no borrar archivos no relacionados.

## 7. Integridad comercial y recuperación

- Operaciones comerciales (cobro, venta, stock, caja, comprobantes) atómicas, con locks ordenados, rollback e idempotencia. DRAFT no equivale a aceptación fiscal.
- Cancelar HTTP o perder una respuesta no revierte una operación confirmada por el servidor. Nunca reintentar automáticamente una mutación comercial incierta (cobro, preparación, venta, movimiento, comprobante). Preservar ID durable, llave idempotente, caja, almacén, importes, snapshot, propietario y reglas fiscales; consultar/reconciliar por el protocolo vigente y permitir solo acciones explícitas autorizadas.

## 8. Sesión, propietario y aislamiento

- Distinguir usuario/UUID, instancia de sesión y operación durable. Capturar el propietario antes de intenciones diferidas y comprobarlo antes del despacho y al recibir respuestas o errores: una respuesta tardía de A no puede actuar sobre B ni sobre una nueva instancia de A. Proteger contra ABA, reentrada, múltiples pestañas y permisos cambiantes.
- 401 vigente: retiro idempotente de sesión; 401 de login se trata en el formulario. 403 no es logout indiscriminado. Red/5xx no prueban revocación ni rechazo comercial. Si la sesión no es verificable, bloquear acciones protegidas, mostrar estado seguro de incertidumbre y recuperar solo bajo identidad y permisos verificados.

## 9. UX/UI

- Antes de implementar, definir rol, pantalla, datos, acciones, validaciones, carga, éxito, error, incertidumbre, cancelación, persistencia, reintento y recuperación. Mantener navegación, componentes y diseño coherentes y sobrios.
- POS: rapidez, búsqueda, teclado/táctil, carrito, pagos, vuelto, accesibilidad y prevención de cobro duplicado; sin modales innecesarios. WCAG 2.2 AA cuando aplique. Validar el comportamiento visible real, no solo la compilación.

## 10. QA y evidencia

- QA proporcional al riesgo; validar temprano los consumidores afectados por un cambio. En tareas documentales no ejecutar builds ni suites salvo necesidad estricta. Comandos base: [`VALIDATION_COMMANDS.md`](docs/ai/VALIDATION_COMMANDS.md).
- QA no-write: ninguna transacción comercial. QA controlled-write solo si se autoriza y el runner acredita entorno efímero, identidad y base sintéticas, aislamiento, denegación de envío fiscal externo y cleanup. Nunca escribir en datos reales.
- Pruebas deterministas (reloj, barreras y respuestas controladas), entornos aislados e integración PostgreSQL aislada cuando corresponda. Prohibidas esperas arbitrarias, renders forzados, bypass de guardas, omisiones o aserciones debilitadas para volver verde una suite.
- Preservar pruebas históricas por identidad, no solo por recuento. Reproducir defectos representativos antes y después cuando proceda. Agrupar fallos por causa raíz; ejecutar una sola pasada integral con el candidato congelado y verificar blobs antes/después. Si cambian, no atribuir resultados previos a otro contenido. Reutilizar evidencia válida de módulos intactos (mismo SHA y entorno); CI oficial obligatoria antes de integrar.
- Archivar evidencias sanitizadas fuera del repositorio, en el directorio de respaldos que fije la tarea, sin modificar originales: informe breve, alcance, matriz de aceptación, pruebas, parche, blobs, rollback, riesgos residuales y manifiesto SHA-256 verificado. No volcar logs completos al chat.

## 11. Estados y cierre

- PASS = evidencia suficiente para el siguiente gate; PARTIAL = validación pendiente; FAIL = defecto; BLOCKED = precondición incumplida. READY no equivale a CLOSED: CLOSED exige gates Git y QA verificados. Merge no equivale a producción lista.
- Reporte final: objetivo, alcance real, archivos tocados, validaciones exactas ejecutadas, hallazgos fuera de alcance, riesgos residuales y confirmación de si hubo cambios funcionales o commit/tag/push (formato en [`AI_AGENT_INSTRUCTIONS.md`](docs/ai/AI_AGENT_INSTRUCTIONS.md)).

## 12. Eficiencia de contexto

- Inspección focal: leer solo los archivos pertinentes; no recorrer todo el repositorio, toda `docs/` ni todos los respaldos por rutina. Usar búsquedas dirigidas y salidas resumidas; reutilizar planes, informes, scripts y evidencias acreditadas en lugar de repetirlos.
