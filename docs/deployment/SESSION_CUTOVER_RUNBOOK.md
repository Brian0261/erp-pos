# Runbook: corte, rollback, regreso y restauración del régimen de sesiones (SEC-SESSION-1C)

Estado: documento operativo del candidato de SEC-SESSION-1C. **Ningún paso de este runbook se ha ejecutado contra un entorno real.** La validación disponible es el simulacro aislado `SessionCutoverSimulationIntegrationTest` (PostgreSQL efímero y claves sintéticas generadas en tiempo de ejecución). Ejecutarlo contra un entorno real exige autorización expresa de la tarea correspondiente.

Decisión de fondo: [CORE-ADR-005](../adr/core/CORE-ADR-005-revocacion-efectiva-de-sesiones.md). No hay refresh tokens ni ventana de convivencia: **tras el corte todos los usuarios deben iniciar sesión de nuevo** (D1).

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
