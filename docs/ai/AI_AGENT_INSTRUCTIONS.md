# AI Agent Instructions - InkToy ERP/POS

## Objetivo y precedencia

Guía complementaria para cualquier AI Coding Agent (Codex, Claude Code, Copilot, ChatGPT, OpenCode u otro) que trabaje en este repositorio. Las reglas permanentes compartidas (alcance, seguridad, integridad comercial, sesiones, UX, QA, estados PASS/PARTIAL/FAIL/BLOCKED, autorización Git por operación) viven en [`AGENTS.md`](../../AGENTS.md) y prevalecen sobre este documento. El procedimiento GitHub Flow y los checklists por tipo de tarea son normativos en [`TASK_EXECUTION_PLAYBOOK.md`](TASK_EXECUTION_PLAYBOOK.md). Este documento no mantiene una política paralela: solo detalla lectura previa, datos, validación mínima y formato de reporte.

## Lectura previa segun alcance

1. Revisar `AGENTS.md` y las instrucciones aplicables en la ruta afectada.
2. Confirmar `git status --short`, rama y HEAD (`git branch --show-current`, `git log -1 --oneline`).
3. Leer `README.md` y solo los documentos vigentes directamente relacionados con la tarea: playbook, decisiones, ADR y QA pertinente. No es necesario recorrer indiscriminadamente `docs/ai` o `docs/qa`.
4. Si se modifica código, inspeccionar sus pruebas, contratos y dependencias relevantes antes de editar.

Las decisiones y su estado se registran en [`DECISIONS_LOG.md`](DECISIONS_LOG.md). Antes de ejecutar operaciones Git, comprobar las reglas vigentes de GitHub aplicables.

## Alcance y archivos

1. Definir el alcance de archivos antes de editar y limitarse a él; evitar refactors colaterales (nombres, formato, estructura) sin beneficio directo para el objetivo.
2. No mezclar deuda técnica de módulos distintos ni backend y frontend en una misma intervención; si la tarea exige ambos, separar entregables y validar impacto por interfaz (endpoints/DTO).
3. Tarea documental: no tocar backend, frontend, rutas, guards, auth, DB, Docker Compose, Flyway ni despliegue. Estos últimos solo con solicitud explícita.
4. Cambios de contrato API: documentar impacto y plan de compatibilidad.
5. Preservar los cambios previos del equipo aunque el árbol esté "dirty": no revertirlos ni incluirlos. Si afectan al alcance de la tarea, detenerse y reportar `BLOCKED` (ver `AGENTS.md`).

## Politica de datos y credenciales

1. No usar datos de clientes reales ni cargar datos productivos sin aprobación explícita.
2. Usar solo usuarios seed/locales documentados para QA.
3. No exponer secretos reales en código, logs ni documentación.

## Validaciones

1. Proporcionales al alcance; en tareas documentales puras no correr builds largos salvo necesidad estricta. Comandos base: [`VALIDATION_COMMANDS.md`](VALIDATION_COMMANDS.md).
2. Antes de cerrar una tarea, ejecutar al menos `git status` y `git diff --stat`.

## Hallazgos fuera de alcance

Registrar archivo, módulo, riesgo y severidad estimada; no aplicar fix en la misma tarea salvo autorización explícita; sugerir acción recomendada y esfuerzo estimado.

## Formato minimo de entrega final del agente

1. Objetivo atendido.
2. Alcance real aplicado.
3. Archivos tocados.
4. Validaciones ejecutadas.
5. Hallazgos fuera de alcance (si existen).
6. Riesgos residuales.
7. Confirmación explícita de si hubo o no cambios funcionales.
8. Confirmación explícita de si hubo o no commit/tag/push.
