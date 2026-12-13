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

## Correcciones de CI del PR

Solo cambian pruebas; el código productivo conserva sus blobs.

- **Conexiones (53300).** `CashRegisterAuthorizationIntegrationTest` declara `@DirtiesContext(AFTER_CLASS)`,
  como otras cinco clases, para no dejar en la caché de Spring un contexto con pool propio. El margen
  residual de 8 conexiones queda para CI-RESILIENCE-2A-OBS-RETIRE.
- **Throttle compartido.** `LoginThrottleInstancesIntegrationTest` dependía del orden de clases: otras
  suites dejan filas ya vencidas legítimas, como los `attempts=0` en `to_timestamp(0)`. La prueba fija un
  instante y un corte, retira con SQL propio solo las filas vencidas del contenedor sintético y exige
  exactamente cinco elegibles. Conserva `2 → 2 → 1 → 0`, comprueba la ventana vigente tras cada lote y
  limpia su fixture en `finally`. Los mutantes sin `LIMIT` y con corte desplazado fallan en su garantía.
- **BFCache (gate H-2).** Una restauración confirma el documento sin un nuevo `load`, y `goBack` espera
  `load` por defecto; Playwright no admite BFCache. El retorno espera `commit`, y las aserciones del
  gate acreditan la restauración. Antes de congelar la pestaña el spec comprueba que el dashboard está
  visible y que existe un marcador de sesión, sin leer su contenido.
  - *Resultado de seguridad acreditado.* Con BFCache real, logout real en otra pestaña y navegación real
    de historial, la vista restaurada con `persisted=true` retira `app-dashboard`, redirige a login y
    elimina el marcador. En Linux, con y sin saturación de CPU, 10 retornos originales y 10 corregidos
    conservaron el mismo documento sin nuevo `load`.
  - *Sensibilidad.* Con BFCache desactivado el gate falla. Un mutante en la salida común `install()` de
    `AuthService`, que impide retirar una vista activa por cambio externo o reverificación y conserva
    el logout propio, el 401 y el login, hace fallar `app-dashboard` `toHaveCount(0)` tras pasar el
    `persisted`. El mutante se ejecutó en una copia externa, que se restauró y verificó.
  - *Redundancia.* Retirar uno a uno `pageshow`, `storage`, `focus` y la revalidación del dashboard no
    hizo fallar el gate: la retirada tiene varias vías independientes. La garantía es de resultado, no
    de un listener, y el spec no exige que cada vía sea indispensable.
  - *Causa histórica.* El timeout de CI (`goBack` esperando `load`) no se reprodujo localmente. La
    atribución a la espera de `load` es una hipótesis plausible, no una causa demostrada.
  - *Límites.* Playwright no admite BFCache. No hay evidencia sobre píxeles compuestos antes de
    JavaScript, y no se afirma ausencia de exposición visual.
- **Aislamiento local.** Testcontainers publica puertos en todas las interfaces. La validación local
  los ligó a `127.0.0.1`, igual que los servidores embebidos, con un SPI temporal fuera del repositorio.
  No cambió la configuración de Docker, Windows ni firewall. No hubo escuchas en `0.0.0.0` ni en `::`.

Resultados, controles y manifiesto: `C:/Users/USUARIO/InkToyBackups/SEC-CASH-AUTHZ-1-CLAUDE-CORRECTION-eea06c40`.
Control final de H-2 y precondiciones: `C:/Users/USUARIO/InkToyBackups/SEC-CASH-AUTHZ-1-CLAUDE-H2-FINAL-eea06c40`.
