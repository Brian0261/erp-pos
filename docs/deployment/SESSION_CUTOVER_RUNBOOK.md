# Runbook: corte, rollback, regreso y restauración del régimen de sesiones (SEC-SESSION-1C)

Estado: documento operativo del candidato de SEC-SESSION-1C. **Ningún paso de este runbook se ha ejecutado contra un entorno real.** La validación disponible es el simulacro aislado `SessionCutoverSimulationIntegrationTest` (PostgreSQL efímero y claves sintéticas generadas en tiempo de ejecución). Ejecutarlo contra un entorno real exige autorización expresa de la tarea correspondiente.

Decisión de fondo: [CORE-ADR-005](../adr/core/CORE-ADR-005-revocacion-efectiva-de-sesiones.md). No hay refresh tokens ni ventana de convivencia: **tras el corte todos los usuarios deben iniciar sesión de nuevo** (D1).

> **Adenda PREPROD-GATE-1 (2026-12-17) — régimen vigente.** Las secciones 1 a 6 y las claves K1–K4 describen el régimen **1C (JWT)**, hoy **retirado**: el código vigente (SEC-SESSION-1D y SEC-CREDENTIAL-1) usa cookie opaca; `JWT_SECRET`, `JWT_EXPIRATION` y `CORS_ALLOWED_ORIGINS` están retirados (se ignoran con advertencia) y **no hay clave JWT que rotar**. Esas secciones se conservan como historia del corte y de sus simulacros y **no son instrucciones operativas para un despliegue nuevo**. Siguen vigentes, sin cambios: la **revocación global** (§5, `users.security_version`), la **reconciliación o neutralización** de los cambios de seguridad posteriores a una copia (§7.2.B y §7.2.C), el régimen de vuelta atrás tras V31 (§7.2) y la regla de mantener el tráfico cerrado hasta acreditar el régimen. Para restaurar hoy, en §4 se omite el paso 3 (rotar la clave) y se ejecutan los pasos 1, 2, 4, 5 y 6 con las variables vigentes (`ERP_PUBLIC_ORIGIN`, `AUTH_THROTTLE_KEY`, perfil), sin registrar ninguna clave rotada. Instalación y operación en el VPS: [PREPROD_VPS_RUNBOOK.md](PREPROD_VPS_RUNBOOK.md).

## Reglas de claves (D8)

| Clave | Uso | Regla |
| --- | --- | --- |
| K1 | Régimen anterior a 1C | Se retira en el corte. No se reutiliza. |
| K2 | Régimen 1C | Solo se usa con el código de 1C. |
| K3 | Rollback al código anterior | Debe ser nueva (distinta de K1 y K2). Un token emitido con K2 no debe poder verificarse con K3. |
| K4 | Regreso a 1C tras un rollback, o restauración de base | Debe ser nueva (distinta de K1, K2 y K3). |

Cada clave: al menos 32 bytes aleatorios de un CSPRNG, distinta por entorno, entregada solo mediante el gestor de secretos del entorno (variable `JWT_SECRET`). No se escribe en repositorios, tickets, registros ni informes. La aplicación de 1C no arranca sin `JWT_SECRET`, con una clave corta, un marcador conocido o el valor histórico por defecto.

## 1. Corte a 1C

Precondiciones:

1. Aviso de mantenimiento: todas las sesiones activas terminarán y habrá que iniciar sesión de nuevo.
2. Copia de seguridad de PostgreSQL verificada (véase [BACKUP_RESTORE.md](BACKUP_RESTORE.md)) y registrada con su identificador. Es el punto de restauración del rollback.
3. K2 generada y cargada en el gestor de secretos del entorno; K1 conservada solo hasta terminar el corte para poder volver (el rollback usa K3, no K1).
4. Todas las instancias de la aplicación se despliegan con el mismo código y la misma K2. No se mezclan versiones.

Pasos:

1. Detener las instancias del código anterior (o drenarlas).
2. Desplegar el código de 1C con `JWT_SECRET` = K2. Flyway aplica `V30__auth_session_revocation.sql` (aditiva: columna `users.security_version`, tablas `auth_sessions` y `auth_security_events`, funciones y triggers).
3. Verificar el arranque (sin error `JWT_SECRET`) y `GET /api/v1/health/db`.
4. Verificar que un token del régimen anterior recibe 401 con `WWW-Authenticate: Bearer error="invalid_token"` en `GET /api/v1/auth/me`.
5. Iniciar sesión con una cuenta sintética o de operación, comprobar `GET /api/v1/auth/me` (200), `POST /api/v1/auth/logout` (204) y que el mismo token recibe 401 después.
6. Con varias instancias, repetir el paso 5 enviando cada petición a una instancia distinta: la revocación debe verse de inmediato en todas (la autoridad es PostgreSQL).

Criterio de éxito: pasos 3 a 6 correctos y ningún usuario con sesión del régimen anterior admitido.

## 2. Rollback al código anterior

El código anterior no conoce `auth_sessions` ni `security_version`, pero el esquema V30 es aditivo y no se revierte. El rollback de aplicación **no** requiere deshacer la migración.

1. Generar K3 (nueva).
2. Desplegar el código anterior con `JWT_SECRET` = K3. Con K3, cualquier token emitido con K2 deja de verificar; los emitidos con K1 también (no se reutiliza K1).
3. Los usuarios inician sesión de nuevo con el régimen anterior.
4. Dejar V30 aplicada. No ejecutar `DROP` manualmente; si una versión anterior de Flyway rechaza la migración desconocida, resolver con la versión de despliegue, no editando `flyway_schema_history`.

Nunca reutilizar K2 en el rollback: con la misma clave, un token revocado de 1C seguiría siendo criptográficamente válido para el verificador anterior, que solo comprueba firma y vencimiento (demostrado en el simulacro).

## 3. Regreso a 1C tras un rollback

1. Generar K4 (nueva).
2. Reconciliar la base: incrementar `users.security_version` para todas las cuentas, de modo que ninguna fila de `auth_sessions` anterior sea admisible (véase el procedimiento de revocación global en la sección 5).
3. Desplegar el código de 1C con `JWT_SECRET` = K4.
4. Repetir las verificaciones 3 a 6 del corte.

## 4. Restauración de PostgreSQL desde una copia anterior

Riesgo: una copia anterior no conoce revocaciones y cierres posteriores a su captura; las filas de `auth_sessions` restauradas pueden volver a ser admisibles (el simulacro lo demuestra: una sesión revocada reaparece si solo se restaura la base y se conserva la clave). No se asume que `auth_security_events` sobreviva a una restauración.

1. Detener todas las instancias.
2. Restaurar la copia.
3. Rotar la clave del entorno a una nueva (K4 o la siguiente): invalida criptográficamente todo token emitido antes.
4. Reconciliar: incrementar `users.security_version` de todas las cuentas (sección 5), para que las sesiones restauradas no sean admisibles aunque se conservara la clave.
5. Arrancar las instancias con la clave nueva y repetir las verificaciones del corte.
6. Registrar en el ticket de la operación la copia usada, la fecha y la clave rotada (identificador, no su valor).

## 5. Revocación administrativa

Revocar todas las sesiones de una cuenta, sin escribir sobre las filas de sesión (variante B, versión de seguridad). Referencia declarada del ticket u operación, opcional y validada (`^[A-Za-z0-9._:@-]{1,64}$`); no identifica a una persona autenticada.

```sql
BEGIN;
SET LOCAL inktoy.audit_actor = 'TICKET-123';
UPDATE users SET security_version = security_version + 1 WHERE id = '<uuid-del-usuario>';
COMMIT;
```

Para todas las cuentas (restauración, regreso, incidente), la misma sentencia sin el `WHERE`, dentro de una ventana de mantenimiento. Un trigger registra un evento `ADMIN_REVOCATION` por cuenta en `auth_security_events`. Cambiar `password_hash` o `active` también incrementa la versión y registra `PASSWORD_CHANGED`, `ACCOUNT_DISABLED` o `ACCOUNT_REACTIVATED` en la misma transacción.

La revocación individual de una sesión concreta es `POST /api/v1/auth/logout` del propio titular; no hay hoy una interfaz administrativa para cerrar sesiones de otro usuario (diferido, D9).

## 6. Observación tras un cambio

- 401 con `error="invalid_token"`: credenciales anteriores, caducadas o revocadas (esperable justo después del corte).
- 503: PostgreSQL no disponible durante la admisión o el logout; no es un rechazo del usuario. Investigar la base.
- 500: defecto no transitorio de persistencia (p. ej. esquema incompleto); no debe aparecer con V30 aplicada.
- 429 en login: cuota de 60 inicios por cuenta y hora; revisar si es abuso o un cliente en bucle.
- Registros de auditoría (`security.audit`): login, logout, rechazo, revocación y fallo de touch se emiten con `userId` y `sessionRef` (SHA-256 truncado del identificador de sesión), sin tokens, cabeceras ni contraseñas.
- Limpieza: cada hora, lotes de 500, máximo 20 lotes (sesiones 30 días, eventos 365 días desde su fin).

## 7. SEC-SESSION-1D — corte a cookie opaca (simulacro ejecutado el 2026-12-11)

Referencia: [CORE-ADR-006](../adr/core/CORE-ADR-006-sesion-por-cookie-opaca.md). Este apartado no reemplaza los anteriores. El simulacro se ejecutó con **PostgreSQL 16 desechable** (contenedor propio en `127.0.0.1`, base y claves sintéticas), el jar de 1C construido desde el commit `f25de32` (`git archive`) y el jar de 1D construido desde el candidato, sin tocar bases ni claves reales. Evidencia: **39 verificaciones PASS, 2 resultados negativos esperados (`EXPECTED-NEGATIVE`, §7.3) y 0 fallos inesperados**.

**Estado de aceptación (decisión del usuario, 2026-12-11).** Tras V31 el backend de 1C **no puede prestar servicio** con un rollback solo de código. Esa incompatibilidad se acepta **únicamente para integración**; **no** se acepta para producción. V31, sus constraints y Flyway no se modifican. El resultado de P4 es un **resultado negativo esperado del simulacro, no una prueba funcional satisfactoria** del rollback.

### 7.1 Antes del despliegue

1. Definir por entorno `APP_DEPLOYMENT_PROFILE`, `AUTH_ENVIRONMENT`, `ERP_PUBLIC_ORIGIN` (host dedicado, https salvo `*.localhost`), `AUTH_THROTTLE_KEY` (`openssl rand -base64 32`, distinta por entorno, la misma en todas las instancias) y, en perfiles productivos, `CLIENT_ADDRESS_MODE=trusted-proxy` con `TRUSTED_PROXIES` explícitos. Sin cualquiera de las cuatro primeras el backend **no arranca** (por diseño). Retirar `JWT_SECRET`, `JWT_EXPIRATION` y `CORS_ALLOWED_ORIGINS` (si siguen definidas se ignoran y se advierte por nombre).
2. **Proxy**: sobrescribir `X-Forwarded-For` con la dirección del cliente visto por el primer proxy (nginx del repositorio: `proxy_set_header X-Forwarded-For $remote_addr`), sin compresión en `/api/v1/auth/`, sin caché de `/api/`.
3. **Copia verificada previa al corte**: `pg_dump -Fc` con la aplicación detenida y lectura con `pg_restore -l`. Sin ella no se inicia el corte.
4. **Corte (probado)**: el código 1D sobre la base en V30 aplica V31 (historial Flyway en 31); la sesión 1C viva queda **revocada** por V31; ninguna sesión viva carece de verificador; un bearer 1C recibe 401 sin desafío `Bearer`; dos logins por cookie funcionan, su sesión es válida, el logout devuelve 204 y la cookie cerrada es rechazada. No hay convivencia bearer/cookie.

### 7.2 Régimen de vuelta atrás según el momento

Antes de decidir, comprobar `flyway_schema_history` (¿versión 30 o 31?) y si se reabrió tráfico comercial. **Mientras no se acredite el régimen, no se actúa y el tráfico permanece cerrado.**

**A. Antes de V31 (la historia Flyway sigue en 30).** El rollback se hace conforme al procedimiento aprobado (§2): desplegar el código anterior con una clave **nueva** (K3), sin reutilizar K1/K2 ni recuperar ninguna credencial retirada (`JWT_SECRET` anterior, `JWT_EXPIRATION`, `CORS_ALLOWED_ORIGINS`); los usuarios inician sesión de nuevo. No se ejecuta `DROP` ni se edita `flyway_schema_history`.

**B. Después de V31 y antes de reabrir tráfico comercial.** No existe rollback solo de código (§7.3, P4). La restauración de la copia previa a V31 (§4) solo es admisible si se **acredita que no existen escrituras posteriores a V31 que conservar**. Condiciones, todas obligatorias:
   - modo mantenimiento activo y tráfico drenado: ninguna instancia sirve peticiones;
   - ausencia de operaciones incompatibles en curso (jobs, importaciones, outbox, tareas programadas) y de cualquier operación **comercial** posterior a la copia (los cambios de **seguridad** posteriores a la copia sí pueden existir y se tratan en la condición de reconciliación);
   - copia consistente y verificada (§7.1.3), identificada por fecha y hash;
   - clave JWT **nueva** (K4, nunca K1/K2/K3) para el código de 1C y **revocación global** (`UPDATE users SET security_version = security_version + 1`, §5);
   - **reconciliación o neutralización de los cambios de seguridad hechos tras la copia** (altas, bajas, desactivaciones, cambios de rol y de permisos, contraseñas, bloqueos): **antes de reabrir tráfico protegido, todos deben estar reconciliados** (reaplicados y verificados contra el registro de cambios) **o neutralizados mediante una medida conservadora verificable** (cuenta desactivada o credencial invalidada hasta reconciliarla, rol mínimo, revocación global ya aplicada y comprobada). **Registrar un cambio como «pendiente» no es reconciliarlo ni neutralizarlo y no basta.** No se reabre mientras exista una cuenta que, por una reconciliación pendiente, pueda recuperar permisos, un estado activo o credenciales que fueron revocados, rebajados, desactivados o cambiados después de la copia;
   - re-login obligatorio de todos los usuarios y verificaciones del corte (§3, puntos 3 a 6) antes de reabrir.
   Si falta cualquiera de estas condiciones, o la evidencia de la reconciliación o de la neutralización es insuficiente, la restauración no se ejecuta (o, si ya se ejecutó, **el tráfico permanece cerrado**) y la operación queda **BLOCKED**. El volcado de preservación acredita la disponibilidad de los datos, no una reconciliación comercial completa.

**C. Después de reabrir el tráfico comercial.** **No se restaura directamente una copia anterior** si con ello se perderían ventas, pagos, caja, stock, comprobantes, operaciones `PREPARED` o cambios de seguridad. Se prioriza la **recuperación hacia adelante** (corregir y desplegar sobre V31; el esquema V31 se conserva). Si la restauración es indispensable:
   1. **Preservar primero**: cerrar el tráfico y tomar un `pg_dump -Fc` verificado de la base actual (con todo lo posterior a V31) antes de tocar nada; sin esa copia no se restaura.
   2. **Reconciliar de forma verificable** lo perdido entre la copia restaurada y el volcado preservado: ventas, pagos, caja, stock, comprobantes y operaciones `PREPARED`, **incluidos los efectos fiscales externos ya producidos** (los comprobantes aceptados por un tercero no se revierten con la base: se conciliarán uno a uno contra el volcado preservado).
   3. La recuperación a un punto en el tiempo (PITR) **no es una garantía automática**: exige archivado de WAL continuo, un objetivo de recuperación elegido y un ensayo previo; en este proyecto no está acreditada. No se asume.
   4. Si no puede lograrse una recuperación consistente (sin volcado preservado, sin reconciliación verificable o con efectos fiscales externos sin conciliar), **el tráfico permanece cerrado y la operación se declara BLOCKED**.

**Capacidad asignada.** La verificación de B y C (restauración cronometrada de una copia real, reconciliación, PITR si se usa) queda asignada al **gate preproductivo obligatorio** de SEC-SESSION-1D, sin infraestructura ni migraciones nuevas: no se ejecuta en esta fase y su ausencia **impide** declarar el corte listo para producción.

### 7.3 Resultado del simulacro por fase

| Fase | Resultado | Lectura |
| --- | --- | --- |
| P1 a P3 | PASS | Línea base 1C; copia verificada; corte a 1D (V31, revocación, rechazo del bearer, logins por cookie) |
| **P4** | **EXPECTED-NEGATIVE** | Rollback solo de código: 1C **arranca** sobre el historial 31 y rechaza los tokens de la clave anterior, pero **su login se rechaza (409)**. Resultado negativo esperado; no es una prueba satisfactoria. Causa por inspección del código: el `INSERT` de 1C (`JdbcAuthSessionStore`, columnas `id, user_id, security_version, created_at, last_seen_at, expires_at`) deja `credential_hash`, `binding_id` y `revoked_at` en NULL, lo que incumple la tercera cláusula del CHECK `ck_auth_sessions_credential` de V31 (`revoked_at IS NOT NULL OR credential_hash IS NOT NULL`). El mensaje exacto de PostgreSQL no se capturó. |
| P4b | PASS | Retorno a 1D desde ese rollback fallido: la sesión revocada antes no resucita; una sesión 1D viva seguía siendo válida hasta la revocación global, que termina todas las anteriores |
| P5 | PASS | Restauración de la copia previa a V31 con clave nueva: la base queda en V30 sin columnas de 1D; 1C arranca con la clave nueva, rechaza el token anterior, login 200, logout 204 (régimen B) |
| P6 | PASS | Regreso a 1D: V31 se reaplica; ninguna sesión viva sin verificador; ni el token 1C de la ventana ni la cookie del primer corte resucitan; un login fresco funciona |
| **P7** | **EXPECTED-NEGATIVE** (+ 2 PASS) | Tras reabrir tráfico se escribió un marcador sintético (fila en `categories`, representante de una escritura comercial). Se tomó el volcado de preservación **antes** de restaurar; la restauración directa de la copia previa a V31 **perdió** el marcador (resultado negativo esperado, régimen C), y el volcado preservado seguía conteniéndolo en V31 (la reconciliación hacia adelante es posible). No se probó PITR ni reconciliación fiscal real. |

Tras restaurar una copia anterior **siempre** aplicar la revocación global (§5) antes de reabrir el tráfico, porque la base restaurada puede resucitar sesiones revocadas después de la copia.

### 7.4 Observación

401 genérico = cookie ausente/inválida/sustituida; 403 `ORIGIN_REJECTED` = origen no autorizado (¿host o puerto distinto de `ERP_PUBLIC_ORIGIN`?); 428/409 = vinculación faltante/discrepante; 429 con `Retry-After` = throttle (ámbito solo en la auditoría `security.audit`, nunca en la respuesta); 503 = almacén de sesiones o de throttle no disponible, o capacidad de login agotada; no es un rechazo del usuario.

### 7.5 Límites del simulacro

Una sola instancia por régimen; sin tráfico concurrente durante el corte (la concurrencia de sesiones está cubierta por las pruebas de integración con PostgreSQL); el marcador de P7 es sintético y no ejerce las tablas comerciales reales, la restauración cronometrada ni los efectos fiscales externos; no se probó en producción ni con datos reales. El corte a 1D es **irreversible por código** (la vuelta atrás es restauración de copia + clave nueva + revocación global, solo en los regímenes A y B); su aceptación vale solo para integración y se revalida en el gate preproductivo.

## Ampliación SEC-SESSION-2 · V32 · integración técnica

Este procedimiento documenta una futura intervención autorizada. La validación actual se limita a PostgreSQL 16 efímero con fixtures sintéticos. Mantener todas las barreras del corte V31.

1. Comprobar respaldo restaurable y compatibilidad de las versiones. Drenar tráfico y detener **todos** los escritores anteriores, incluidas instancias y procesos de ventas, perfiles y catálogo. Impedir su reingreso. No admitir despliegues mixtos. Los locks de migración cubren la transacción y no sustituyen esa barrera operativa.
2. Validar Flyway hasta V31, integridad de las relaciones y volumen de históricos en un ensayo aislado. Revisar el coste y duración del backfill. V32 usa lock_timeout de 2 s y statement_timeout de 30 s. Ante contención o fallo tardío, confirmar rollback y validar el historial antes de reintentar la migración de forma controlada. No editar checksums ni eliminar filas.
3. Aplicar la migración transaccional y validar Flyway. Corroborar ámbitos 1–6, versión de perfiles, constraints del evento y las dos claves de acceso de la relación durable. Comparar cantidades de ventas, operaciones, perfiles e intentos anteriores. Cuantificar operaciones sin relación mediante un anti-join por actor y operación. Si hay alguna, mantener el bloqueo global de eliminación. Nunca inventar relaciones.
4. Verificar el artefacto ordinario y el bundle sin purga, límites efectivos de login, contratos de sesiones, origen, CSRF, binding, ETag, confirmación y reconciliación. Reabrir únicamente con escritores compatibles y autorización de la fase correspondiente. Vigilar contención, saturación, 429/503, antigüedad y limpieza acotada de eventos sin registrar cuerpos o credenciales.
5. Si falla el candidato ya migrado, cortar escrituras y conservar V32, referencias, evidencia y respaldos. Corregir hacia adelante. No arrancar el binario anterior con capacidad de purga ni ejecutar DOWN, repair o restauración destructiva para resolver un conflicto. Una restauración excepcional requiere autorización separada, conciliación comercial y aplicación íntegra de las reglas de invalidación de sesiones de este runbook.

La pérdida de respuesta obliga a consultar el recibo con la cuenta autorizada y a contrastar el recurso. No reenviar. En el arnés sintético se pone la base en cuarentena ante commit incierto, se contrasta la evidencia por ejecución y actionId y se desecha la instancia sin reusar datos. Las comprobaciones de contraseña por acción no sustituyen el trabajo de SEC-MFA-1 ni resuelven la diferencia con ASVS 7.2.4. Se mantienen PREPROD-GATE-1 y todas sus condiciones pendientes.

Antes del despliegue, ejecutar bajo autorización específica un diagnóstico de solo lectura sobre la instalación de destino para identificar operaciones sin un conjunto verificable de productos. Presentar el volumen y su efecto en la disponibilidad de D6. Ensayar también el coste del backfill y la contención de outbox con un volumen representativo. Un bloqueo de la tabla de outbox causa fallo seguro y rollback sin reintentos automáticos de eliminación. Estas mediciones pertenecen al gate preproductivo.


### Estado de corte SEC-SESSION-2

PR #102 integrado en cff0e44238ce424c9bd97dc446e59ed981ed885f. La [CI técnica](https://github.com/Brian0261/erp-pos/actions/runs/49601996116) aprobó el árbol integrado con PostgreSQL efímero. No se ejecutó este procedimiento en una instalación real. Antes de cualquier despliegue se requieren autorización específica para diagnóstico de solo lectura, medición de backfill y contención, exclusión de escritores antiguos y recuperación hacia adelante. Se conservan todas las obligaciones anteriores de PREPROD-GATE-1 y la brecha ASVS 7.2.4 para SEC-MFA-1 y PREPROD-GATE-1.

## SEC-CREDENTIAL-1 · mantenimiento y corte V33

1. Cerrar tráfico, acreditar el respaldo V32/V33 y excluir escritores que no conozcan V33. Usar una identidad de migración distinta de las cuentas nominales de mantenimiento y del rol web. La migración crea roles de grupo sin login y un propietario restringido para las rutinas. El rol web ordinario no recibe ejecución de las rutinas administrativas ni escritura del registro de aprobaciones.
2. Distribuir el lector mixto antes de escribir Argon2id. Mantener el régimen mixto en mantenimiento restringido. Deshabilitar seeds y reprovisionar todas las cuentas nominales habilitadas. Acreditar los formatos con resúmenes por categoría, sin leer contraseñas ni exportar hashes. PREPROD y producción arrancan solo cuando todas las cuentas habilitadas tienen formato Argon2id aprobado.
3. Verificar presencialmente la identidad del trabajador. La autoridad aprobadora, desde su identidad nominal, registra una intervención que fija UUID, operador, acción y datos aprobados. El operador utiliza una estación de mantenimiento controlada y el ejecutor fuera del servidor web. Utilizar acceso breve, TLS verificado, MFA de infraestructura y parámetros de PostgreSQL que impidan registrar valores enlazados. El operador y el aprobador son titulares diferentes. Un objetivo ADMIN requiere además la autorización de emergencia y se verifica otra vez bajo locks.
4. Ejecutar el comando interactivo `alta` o `restablecer` con el UUID de la intervención. Cotejar el UUID aprobado con la persona. La persona introduce su propia contraseña en la terminal. El hash, la versión, la racha y la auditoría se confirman junto con el consumo de la aprobación. Si el resultado es incierto, consultar la intervención y la auditoría antes de una nueva acción. El ejecutor reconoce la intervención consumida y se detiene sin solicitar otra contraseña.
5. Ante pérdida de acceso administrativo, usar el operador alterno de infraestructura y la autorización de doble control. Recuperar una cuenta nominal existente. Comprobar el acceso con la cuenta recuperada y retirar el acceso excepcional. Baja y cambio de permisos conservan la identidad comercial. Coordinar cualquier cambio de rol con revocación por `security_version`.

El ejecutor comprueba la política sobre la contraseña original. PostgreSQL comprueba la intervención y el formato PHC. Una llamada directa de un operador efectivamente autorizado podría suministrar un PHC válido sin acreditar la política de su texto original. Por eso el acceso nominal se limita al ejecutor controlado y a la intervención exacta, sin escritura directa de tablas. La configuración efectiva de ese plano, la expiración de sus accesos y los ensayos de emergencia son condiciones de PREPROD-GATE-1.

Después de escribir Argon2id, conservar un lector compatible con ambos formatos para recuperar hacia adelante. Evitar restaurar un binario que solo entienda BCrypt. Una restauración excepcional requiere las salvaguardas B/C del corte anterior, incluida la reconciliación o neutralización de cambios de seguridad y preservación de caja, operaciones y recibos posteriores al respaldo.

### Condiciones de PREPROD-GATE-1

- Ensayar el corte y recuperación V31/V32/V33. Acreditar los permisos temporales del migrador para crear grupos, transferir la propiedad de las rutinas y conceder sus permisos. Verificar que el propietario restringido carece de login y de miembros, y que operador, aprobador y rol web tienen el alcance exacto previsto.
- Completar diagnóstico de históricos D6, medición de backfill y contención de outbox. Acreditar el cierre de escritores incompatibles, la desactivación de seeds, la reprovisión nominal y el ensayo de emergencia con pérdida de acceso de todos los administradores.
- Verificar C3-A con resultado concluyente, C3-B y capacidad con una topología representativa. Ensayar TLS, HSTS, acceso remoto con perímetro privado o equivalente, aislamiento del Storefront, Firefox, Safari e impresoras físicas.
- C3-B definitivo (`FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION`, ver [Decisiones](../ai/DECISIONS_LOG.md)). El criterio original, p95 ≤ 200 ms y delta ≤ 30 ms, sigue como referencia hasta acreditar su cumplimiento o hasta que el propietario apruebe un presupuesto revisado, sustentado en evidencia representativa y objetivos operativos. Acreditar con la infraestructura y los recursos reales del despliegue, PostgreSQL durable y el perfil Argon2id exigido para producción: login individual y concurrente, cuentas distintas y misma cuenta, carga sostenida y ráfagas como escenarios diferenciados, latencia p50, p95 y p99, throughput, CPU, memoria, GC, pool, locks, disponibilidad bajo carga comercial concurrente, y comportamiento ante saturación e intentos maliciosos. No autorizar tráfico productivo con una limitación material de capacidad o disponibilidad sin resolver. C3-A sigue como obligación independiente.
- Confirmar las obligaciones legales y contractuales, incluido PCI DSS cuando corresponda. Evaluar MFA independiente de infraestructura, el diferimiento de SEC-MFA-1 y la diferencia de ASVS 7.2.4 para comprobaciones contextuales y rechazos sin rotación. El lanzamiento con un único factor exige decisión explícita en el gate. El ERP del piloto requiere un perímetro que evite su exposición directa a internet.

## COMM-RECOVERY-2 · V34, aislamiento fiscal, supervisión de caja y procedimientos del piloto

Alcance: piloto en la papelería del propietario, unas 5–6 personas, perímetro privado, usuario y contraseña (MFA de infraestructura obligatorio; SEC-MFA-1 diferida). InkToy **no emite comprobantes electrónicos**: las boletas y facturas se emiten manualmente en SUNAT Operaciones en Línea (SOL). La nota de venta de InkToy es un documento interno. Detalle del contrato en la [adenda de la API](../api/SALE_OPERATION_RECOVERY_API.md) y de la validación en [COMM_RECOVERY_2_QA](../qa/COMM_RECOVERY_2_QA.md).

### V34 · corte, recuperación y vuelta atrás

1. V34 es aditiva (`closed_by_user_id`, `close_mode`, `close_reason`, clave foránea, CHECK y disparador de inmutabilidad) y compatible con V1–V33. Sin relleno: las cajas cerradas antes de V34 conservan atribución nula y la interfaz las muestra como «autoría no registrada». El código anterior ignora las columnas y sus cierres (atribución nula) cumplen el CHECK. La restricción se evalúa con `IS TRUE`: solo se admiten los tres formatos completos (tres campos nulos, cierre propio y cierre administrativo) y cualquier atribución parcial se rechaza con SQLSTATE 23514. **Antes del piloto es obligatorio excluir los escritores antiguos** (instancias de la versión anterior) para que ningún cierre posterior a V34 quede sin atribución.
2. Incluir V34 en el ensayo de corte y recuperación de PREPROD-GATE-1: respaldo previo, migración con la identidad del migrador, comprobación de una caja abierta durante el corte, cierre ordinario y administrativo posteriores y restauración de la copia.
3. Vuelta atrás manual (solo bajo autorización, tras detener las escrituras de caja y exportar el contenido de las tres columnas, porque su borrado elimina la atribución de los cierres administrativos):

```sql
DROP TRIGGER trg_cash_register_close_attribution_guard ON cash_register_sessions;
DROP FUNCTION cash_register_close_attribution_guard();
ALTER TABLE cash_register_sessions DROP CONSTRAINT chk_cash_register_close_attribution;
ALTER TABLE cash_register_sessions DROP CONSTRAINT fk_cash_register_sessions_closed_by;
ALTER TABLE cash_register_sessions DROP COLUMN closed_by_user_id, DROP COLUMN close_mode, DROP COLUMN close_reason;
```

   Después alinear `flyway_schema_history` con el procedimiento de reparación aprobado. El respaldo previo a V34 es la vía preferente.

### Aislamiento fiscal (PREPROD-GATE-1)

- Solo los perfiles `local` y `qa` conservan la simulación. `preprod`, `production`, un perfil ausente, desconocido o inválido deshabilitan la emisión integrada; ninguna serie, perfil tributario, acción de ADMIN ni configuración la reactiva. Verificar el perfil efectivo del despliegue y que `GET /api/v1/billing/issuance-status` responde `DISABLED`.
- Diagnóstico de solo lectura, sin borrado automático, antes del arranque: (a) operaciones PREPARED con intención RECEIPT o INVOICE (no ejecutables; el cajero las cancela y registra una nota de venta); (b) `electronic_documents` de ambientes simulados, series y perfiles tributarios activos; (c) comprobar que no existen series ni perfiles activos heredados de QA o desarrollo. Presentar el resultado al propietario y decidir caso por caso.
- Con la capacidad `DISABLED` el menú no ofrece «Configuración tributaria» ni «Series y correlativos», ambas pantallas avisan que configurar no habilita la emisión de comprobantes oficiales y «Comprobantes» solo ofrece lectura histórica. Comprobarlo en el despliegue.
- FISCAL-RECOVERY-1 es obligatoria antes de habilitar cualquier emisión integrada.

### Cierre administrativo de caja (W1) · procedimiento

Reservado a una cuenta nominal ADMIN **sin** CAJERO (DP-1 B). SUPERVISOR sin CAJERO consulta, no cierra cajas ajenas. Nunca sobre la propia caja (se usa el cierre ordinario). No hay cuentas compartidas ni suplantación.

1. Detener la atención en esa caja y esperar a que terminen las operaciones en curso. El recuento de preparaciones pendientes y el efectivo esperado de la pantalla son **informativos** y pueden haber cambiado.
2. Contar físicamente el efectivo (arqueo) con una segunda persona cuando sea posible y anotar el importe.
3. En `/caja` → Supervisión de cajas → «Cierre administrativo»: importe contado, motivo (10–400 caracteres) y confirmación explícita. Un único envío; no repetirlo.
4. Si la respuesta se pierde, el sistema solo consulta el estado. Ningún 409, tiempo de espera, 5xx, pérdida de sesión o cambio de actor autoriza repetir el cierre. Solo la lectura de la caja (`CLOSED` + `ADMINISTRATIVE` + identidad verificada) lo confirma.
5. Las preparaciones pendientes no se completan ni se cancelan solas: dejan de ser ejecutables. El cajero las cancela desde el POS y registra la venta de nuevo en una caja abierta. La diferencia entre contado y esperado queda registrada y no se oculta ni se corrige desde la pantalla.
6. Anotar en el registro del turno: caja, fecha, administrador, importe contado, diferencia y motivo.

### Registro manual de comprobantes SOL (DP-2 A)

Sin campos, tablas ni endpoints nuevos durante el piloto. Un registro controlado (hoja o cuaderno con copia) mantenido por una persona designada, con respaldo y revisión diaria contra las ventas del día. Campos: identificador inequívoco de la venta de InkToy, fecha, importe, tipo de documento, serie y número, estado de emisión o incidencia y referencia de las notas electrónicas relacionadas. Acceso restringido, sin credenciales ni datos innecesarios. Reevaluar tras 2–4 semanas de piloto si hace falta un módulo de conciliación (FISCAL-RECOVERY-1).

### Arqueo y cierre ordinario · qué calcula InkToy y qué no

1. Antes del recuento físico, detener la atención en esa caja (sin ventas nuevas ni preparaciones en curso): una operación en vuelo cambia el efectivo esperado mientras se cuenta.
2. El efectivo esperado se calcula en el servidor **al cerrar**, dentro del bloqueo de la fila de la caja: apertura + efectivo recibido − vuelto de las ventas `COMPLETED` de esa caja. La cifra que muestra la pantalla antes del cierre es informativa. Contado, esperado y diferencia quedan fijados en el cierre; no existe reapertura ni corrección del recuento.
3. Si hay diferencia, **repetir el conteo antes de confirmar** (con una segunda persona cuando sea posible) y revisar las salidas del turno anotadas en el cuaderno (devoluciones, retiros). Después del cierre la diferencia no se corrige en InkToy: se explica en las notas del cierre (ordinario, hasta 400 caracteres) o en el motivo del cierre administrativo (10–400), citando la entrada del cuaderno.
4. InkToy **no registra salidas de dinero de caja**: no existe un movimiento de caja. Todo efectivo devuelto desde ese cajón aparece como diferencia negativa mientras no se concilie contra el cuaderno. El informe de una caja cerrada muestra contado, esperado y diferencia fijados al cierre; el total de ventas y los pagos por método se leen en vivo, pero no pueden cambiar después del cierre por ninguna vía de la aplicación (el alta y la anulación de ventas exigen caja `OPEN` y toman el mismo bloqueo). **No reflejan devoluciones externas**: no son cifras finales de conciliación.
5. La inmutabilidad posterior al cierre es una invariante de la aplicación, no una restricción de base de datos (V34 protege solo la atribución del cierre). El snapshot transaccional de los totales del informe en el momento del cierre se difiere: requeriría una migración adicional no autorizada y, con las rutas actuales, no cambia ninguna cifra. Reevaluar en MAINT-QUALITY-1 o ante un reporte contable formal.

### Devoluciones · procedimiento provisional

No existe un módulo de devoluciones. No se reabre la caja, no se modifican ventas históricas, no se registran ventas ficticias ni ajustes para «cuadrar» una caja, y un ajuste de stock **no es** un reembolso: cambia existencias, no dinero.

- **Caja todavía abierta**: la anulación de la venta (ADMIN o SUPERVISOR, con motivo) restaura el stock y la excluye del efectivo esperado y de los totales. Un documento electrónico de InkToy en un estado distinto de rechazado, con error o cancelado la bloquea (en el piloto InkToy no emite, así que normalmente no aplica). Si el comprobante ya se emitió en SOL, hace falta además la nota de crédito en SOL.
- **Caja ya cerrada**: la anulación se rechaza. Usar el cuaderno y, si la mercadería vuelve a existencias, un ajuste de entrada de inventario cuyo motivo cite el número de la venta original.

| Dato | Dónde queda |
| --- | --- |
| Venta original (inmutable) | InkToy |
| Reingreso físico de mercadería | InkToy: ajuste de entrada con motivo que cita la venta (solo existencias, sin importe) |
| Diferencia de caja del turno y su explicación | InkToy: contado, esperado, diferencia y nota o motivo del cierre |
| Dinero devuelto, medio de pago y salida de caja del turno | Cuaderno |
| Responsable, autorización y evidencia (foto, firma del cliente, ticket) | Cuaderno |
| Comprobante SOL original y nota de crédito o débito electrónica | Registro SOL (DP-2 A) y cuaderno |
| Mercadería devuelta sin reingreso (merma o defecto) | Cuaderno, con la decisión sobre el stock |

**Conciliación posterior**: revisión diaria por una persona designada, distinta de quien devolvió cuando sea posible, que cruza el cuaderno de devoluciones, los ajustes de entrada que citan ventas, las diferencias de caja del día y el registro SOL. Una devolución sin pareja en alguno de ellos queda abierta hasta explicarse. Los reportes de ventas y caja siguen en bruto respecto de las devoluciones posteriores al cierre y no se presentan como cifras finales.

### Condiciones adicionales de PREPROD-GATE-1

- V34 en el ensayo de corte y recuperación, con la vuelta atrás anterior ensayada.
- Evaluar una comprobación contextual de contraseña para W1 (no existe hoy y no se modificó V32).
- Ensayar la pérdida de red con el POS en uso real: si la lectura de capacidad falla, el POS se retira a «reconectando», conserva carrito y operación y se recupera con «Verificar sesión»; mientras la capacidad sea desconocida solo se ofrece nota de venta.
- Ensayar con el propietario el arqueo con diferencia y una devolución antes y después del cierre (cuaderno, ajuste de entrada, nota de cierre, registro SOL y conciliación diaria) y decidir si el piloto necesita un registro de salidas de caja.
- Validar la redacción definitiva de la leyenda de la nota interna (provisional: «Documento interno. No es comprobante de pago.») en A4, ticket 80 mm y ticket 58 mm con las impresoras reales.
- Confirmar con el contador o asesor: régimen y obligación de emitir, plazos, condiciones y contingencia de SOL, notas de crédito por anulaciones y devoluciones, que la nota interna no sustituye el comprobante, y conservación de libros y registros.
- Cuentas nominales separadas para ADMIN y CAJERO; nadie combina ADMIN o SUPERVISOR con CAJERO si debe supervisar cajas.
- Mantener las demás obligaciones de este runbook. C3-B sigue `FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION`; C3-A no se declara concluyente.
