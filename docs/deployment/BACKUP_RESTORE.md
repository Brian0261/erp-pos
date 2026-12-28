# Backup y Restore (Local)

## Backup de PostgreSQL

```powershell
docker exec -t erp-pos-postgres pg_dump -U inktoy_user_local -d inktoy_name_local > backup_inktoy_name_local.sql
```

## Restore de PostgreSQL

```powershell
Get-Content .\backup_inktoy_name_local.sql | docker exec -i erp-pos-postgres psql -U inktoy_user_local -d inktoy_name_local
```

## Recomendaciones

- Ejecutar backup antes de pruebas de migraciones.
- Versionar backups de datos de prueba por fecha.
- No usar backups locales para produccion.

## Sesiones tras una restauración (SEC-SESSION-1D)

Una copia anterior no conoce los cierres ni las revocaciones posteriores a su captura: restaurar solo la base puede volver a dejar admisibles filas de `auth_sessions` ya revocadas. La cookie opaca no se firma con ninguna clave, así que **no hay clave que rotar**; lo que invalida las sesiones restauradas es la revocación global. Después de restaurar:

1. Mantener el tráfico cerrado hasta terminar.
2. Revocación global: `UPDATE users SET security_version = security_version + 1` (sin `WHERE`) dentro de la ventana de mantenimiento, con `SET LOCAL inktoy.audit_actor` (SESSION_CUTOVER_RUNBOOK §5).
3. Reconciliar o neutralizar los cambios de seguridad posteriores a la copia (altas, bajas, roles, permisos, contraseñas, bloqueos) antes de reabrir el tráfico protegido (SESSION_CUTOVER_RUNBOOK §7.2).
4. No asumir que `auth_security_events` sobrevive a la restauración.

Procedimiento completo: [SESSION_CUTOVER_RUNBOOK.md](SESSION_CUTOVER_RUNBOOK.md#4-restauración-de-postgresql-desde-una-copia-anterior). Las copias contienen hashes de contraseña y datos de sesión: tratarlas como material sensible.

## Preproducción (PITR con pgBackRest)

Lo anterior es el procedimiento **local** con `pg_dump`. En preproducción las copias son físicas con archivado continuo de WAL (RPO ≤ 5 min, RTO ≤ 4 h, PITR 14 días), más una copia lógica cifrada independiente, y la restauración se acredita con ensayo: [PREPROD_VPS_RUNBOOK.md](PREPROD_VPS_RUNBOOK.md#5-copias-pitr-y-recuperación). El PITR **no** está acreditado en un entorno real; no se asume.

**Familia de imagen.** La recuperación física (pgBackRest/PITR) se hace con la **misma familia** de imagen PostgreSQL con la que se tomó la copia (hoy `postgres:16-trixie` por digest, Debian 13 con glibc 2.41): la base usa `C.UTF-8` y `lower()`/`upper()` de los índices `LOWER(...)` dependen de las tablas de la libc, sin que PostgreSQL avise del cambio. El paso entre Debian 12 y Debian 13 (migración o rollback con datos reales) se hace por **restauración lógica** con ventana de mantenimiento y escrituras bloqueadas; la restauración física entre familias es solo excepcional y no se declara acreditada. Procedimiento, condiciones y evidencia: [PREPROD_VPS_RUNBOOK.md §7.1](PREPROD_VPS_RUNBOOK.md#71-cambio-de-familia-de-imagen-de-postgresql-debian-12--debian-13). No se intercambian directorios de datos entre Bookworm y Trixie con información real.
