# SEC-CASH-AUTHZ-1 · QA del candidato

## Baseline y aceptación de L0

**`STATIC_CONFIRMED — BASELINE_HTTP_REPRODUCTION_NOT_EXECUTED`.** Base local y remota
`04c642aec2954f92efd5785d4973bc2b2d18af04` y rama `fix/sec-cash-authz-1`.
El usuario dispensó la reproducción HTTP del baseline y aceptó la evidencia estática contrastada.
El detalle carecía de verificación de propietario, el cierre bloqueaba y comprobaba estado antes
del chequeo de propietario, y el reporte admitía a roles combinados sin aplicar la restricción de
CAJERO. La lectura es de severidad **MEDIA** por exposición financiera y de observaciones a un
actor autenticado fuera de alcance. El orden del cierre exponía estado y permitía contención.
La inspección focal no encontró consumidores internos de cierre delegado ni de observaciones del detalle.

## Contratos y criterios

| Operación | Contrato del candidato | Comprobación |
| --- | --- | --- |
| Apertura y caja actual | Actor ERP válido, caja propia. Una apertura vigente como máximo. `201/409` y `200/404`. | HTTP con sesión opaca, apertura simultánea y caso de uso directo. |
| Detalle por ID | Propia OPEN/CLOSED para los roles de caja. Ajena solo para ADMIN/SUPERVISOR sin CAJERO. `404` igual para ajena fuera de alcance e inexistente. `notes: null`. | HTTP con dos cajeros, roles puros y mixtos. Esquema, ausencia de datos en errores y `Cache-Control: no-store`. |
| Cierre | Siempre propio. `200` para OPEN, `409` si ya está cerrada y `404` indistinguible para ajena e inexistente. | Denegación sin efectos comerciales, cierre simultáneo, cálculo con checkout concurrente y petición fuera de alcance mientras otra conexión retiene el bloqueo. |
| Reporte financiero | ADMIN/SUPERVISOR sin CAJERO. Actor con CAJERO recibe `403` antes del SQL. | HTTP y caso de uso directo sin consulta financiera denegada. Cambio de roles en la misma sesión. |
| Admisión | `401` para sesión ausente, revocada o cuenta inactiva, con solicitud válida. `403` por permiso insuficiente. Contratos de Origin, binding y CSRF vigentes. | HTTP por cookie y prueba directa con principal ausente, anónimo, inválido o no autenticado. |
| Recuperación y anulación | Caja original y V27/V28 preservadas. Solo el éxito autorizado con mismo ID y CLOSED acredita cierre. | Invariantes de COMM-RECOVERY-1, venta completada después del cierre, cancelación explícita y regresión comercial. |

El cierre selecciona por ID y propietario bajo `PESSIMISTIC_WRITE`, con el timeout y refresco vigentes.
Ventas y recuperación conservan sus métodos de bloqueo. El reporte mantiene los campos financieros
para actores autorizados. Los errores internos y de admisión y contención conservan sus manejadores.

## Validación y límites

Unitarias focales de backend, **70/70**. Unitarias de navegador para Caja, Reporte, POS y Anulación,
**188/188**. La integración focal sobre PostgreSQL sintético acredita **6/6** casos de autorización,
**11/11** casos de coordinación y **37/37** de recuperación. La corrección de la prueba de admisión
usó el Origin válido de la base HTTP para distinguir un rechazo de sesión de uno previo de Origin.
Las verificaciones Browser de 403 atienden la relectura de perfil del interceptor vigente.

Los resultados del candidato congelado y sus hashes, controles negativos aplicables, inventario y
manifiesto corresponden al respaldo `C:/Users/USUARIO/InkToyBackups/SEC-CASH-AUTHZ-1-BUILD-04c642ae`.
T4, revisión independiente y Qodana requieren un SHA publicado en una operación Git autorizada.

La lectura supervisada es transversal en la instalación porque la caja carece de sede o tenant.
La revocación tiene efecto en la admisión y puede coexistir con peticiones ya admitidas. El cierre
delegado se evaluará en COMM-RECOVERY-2. La consistencia temporal entre consultas del reporte y la
respuesta para ID no numérico quedan en MAINT-QUALITY-1. Evaluar la consistencia antes de usar el
reporte para conciliación productiva. Una reversión funcional debe considerar la reapertura de la
exposición de L0.
