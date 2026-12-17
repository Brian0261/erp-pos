# COMM-RECOVERY-2 — continuidad supervisada y conciliación administrativa — evidencia de QA

Fecha: 2026-12-16. Base: `d2297bf043b07d8e62bf72e74f082d727f1c883c` (`master`). Rama de trabajo: `feat/comm-recovery-2`.
Alcance: aislamiento fiscal fail-closed (B1), supervisión de cajas R0/R1 y cierre administrativo W1 con V34 (B2), UX en `/caja`, POS y facturación (B3), nota interna DP-3, etiquetas de conciliación del reporte de caja, QA integral (B4), documentación y la revisión focal L0 previa a la publicación (accesos fiscales del menú y de las pantallas de configuración, fallo de la lectura de capacidad en el POS, runbook de arqueo y devoluciones).
Fuera de alcance (sin cambios): Auth/guards, Storefront, MFA, FISCAL-RECOVERY-1, proveedores fiscales, workflows, protecciones, infraestructura y cualquier migración distinta de V34.
Resultado: ver «Veredicto» y «Cierre». CLOSED_WITH_ACCEPTED_RESIDUAL el 2026-12-17; no autoriza producción y no declara conformidad ASVS/NIST.

## Veredicto

Veredicto histórico del Build y de L0 (2026-12-16, conservado): `READY_FOR_COMMIT` del candidato, sujeto a las autorizaciones Git por separado. El estado final está en «Cierre»: el candidato se integró tras corregir tres incidentes y la CI oficial. Ningún resultado de este documento acredita producción.

| Lote | Resultado | Evidencia principal |
| --- | --- | --- |
| B1 aislamiento fiscal | PASS | `FiscalIssuanceGateTest` (30), `FiscalIssuanceIsolationIntegrationTest` (6), mutaciones M3 y M4, E2E fiscal simulado de `qa` |
| B2 supervisión, W1 y V34 | PASS | `CashRegisterSupervisionIntegrationTest` (12), `CashCloseAttributionMigrationTest` (3, incluida la corrección P2), mutaciones M1, M2, M5 y M6, E2E 8 |
| B3 UX/UI | PASS | Vitest 67 archivos / 1.402 pruebas (68 / 1.406 tras la estabilización del helper de coordinación), foco crítico 52, foco completo 264, PDF A4/80/58 revisados |
| L0 revisión focal | PASS | Accesos fiscales corregidos (menú y avisos), fallo de capacidad en el POS caracterizado, runbook de arqueo y devoluciones ampliado, H16 BAJA confirmado; ver «Revisión focal L0» |
| B4 QA integral | PASS | backend 1.354, Auth, Commercial 12/12, autopruebas 263, Nginx 38 |

## Decisiones del propietario que gobiernan la validación

- **DP-1 B:** W1 solo para ADMIN sin CAJERO. SUPERVISOR sin CAJERO conserva la lectura y no cierra cajas ajenas. Nunca sobre la propia caja. Sin comprobación contextual de contraseña nueva y sin tocar V32 (obligación de PREPROD-GATE-1).
- **DP-2 A:** comprobantes SOL por registro manual controlado, sin campos, tablas ni endpoints. Procedimiento en el [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md).
- **DP-3 A:** leyenda «Documento interno. No es comprobante de pago.» en los tres formatos impresos de la nota interna. Redacción provisional; la definitiva se valida en PREPROD-GATE-1.

## Matriz de garantías

| ID | Garantía | Evidencia |
| --- | --- | --- |
| G01 | Solo `local` y `qa` simulan; `preprod`, `production`, ausente, desconocido o inválido deshabilitan | `FiscalIssuanceGateTest` (perfiles parametrizados, cualquier valor no aislado resuelve a DISABLED) |
| G02 | Ninguna serie, perfil tributario ni acción de ADMIN reactiva la simulación | `FiscalIssuanceIsolationIntegrationTest.disabledModeRejectsEveryDirectFiscalMutationWithoutEffectsAndKeepsHistoricalReads` |
| G03 | El bloqueo ocurre tras autenticar y autorizar y antes de cualquier efecto, correlativo o llamada externa | Mismo test (sin filas, sin correlativo, sin intentos) y `disabledGateRejectsEveryMutationBeforeTouchingTheService` |
| G04 | Contrato `NOT_STORED` conservado; RECEIPT/INVOICE no se convierten en TICKET; TICKET y cotizaciones siguen | `preparationRejectsOnlyNewFiscalIntentsAsNotStoredAndPreservesReplayConflictAndTicket` |
| G05 | Preparación fiscal previa queda intacta, no ejecutable y cancelable; con la capacidad restaurada se ejecuta una sola vez | `previouslyPreparedFiscalOperationIsNotExecutableButStaysIntactAndCancellable`, `restoredCapabilityExecutesTheUntouchedPreparationExactlyOnce` |
| G06 | Lecturas históricas autorizadas se conservan con la capacidad deshabilitada | `disabledGateStillServesAuthorizedHistoricalReads`, `completedFiscalSalesAreReplayedAndStillReadableWhenTheCapabilityIsDisabled` |
| G07 | W1 solo ADMIN sin CAJERO; SUPERVISOR, CAJERO, ADMIN+CAJERO y ALMACENERO denegados sin efectos | `onlyAdminWithoutCajeroMayCloseAnotherUsersCashAndEveryOtherActorIsDeniedWithoutEffects`, E2E 8 (403 del cajero) |
| G08 | W1 nunca sobre la propia caja; el cierre ordinario conserva su contrato | `administrativeCloseValidatesInputBeforeLockingAndRefusesTheOperatorsOwnCash` |
| G09 | Cálculo del esperado dentro del bloqueo de la fila de caja; venta, pagos, stock y movimientos intactos | `administrativeCloseCalculatesInsideTheLockKeepsEverythingElseAndRecordsAttribution` |
| G10 | Un único ganador OPEN→CLOSED, sin doble cierre ni doble atribución, también frente al cierre del propietario y al checkout | `twoConcurrentAdministrativeClosesHaveASingleWinnerAndASingleAttribution`, `ownerCloseAndAdministrativeCloseRaceForTheSingleOpenToClosedTransition`, `checkoutAndAdministrativeCloseQueuedOnTheSameCashLockStayConsistentInEitherOrder` |
| G11 | La denegación nunca espera el bloqueo de la caja; la sesión revocada no cierra nada y el actor es siempre el propietario de la sesión | `deniedAdministrativeCloseNeverWaitsForTheCashRowLock`, `aRevokedSessionCannotCloseAnythingAndTheActorIsAlwaysTheSessionsOwner` |
| G12 | Preparación sobre caja cerrada: no ejecutable, anulación rechazada sin doble efecto, cancelable | `preparedOperationOnAClosedCashIsNotExecutableAndVoidIsRefusedWithoutDoubleEffects`, E2E 8 |
| G13 | V34 aditiva: `closed_by_user_id`, `close_mode`, `close_reason`, restricción de atribución y trigger; sin autoría histórica inventada | `CashCloseAttributionMigrationTest` (incluida `onlyTheThreeLegitimateAttributionShapesSatisfyTheCheckForEveryNullCombination`), `historicalClosedCashKeepsUnknownAuthorshipAndIsNotCloseableAgain` |
| G14 | R0/R1: acceso restringido, paginado, orden estable, `no-store`, solo lectura, sin snapshots ni datos de cliente | `supervisionReadsAreRestrictedPaginatedStableAndReadOnly`, `operationsOfASelectedCashExposeOnlyPresentationDataAndDeclareTheirCoverage` |
| G15 | UI: estados Abierta, Cerrada, Cierre en curso, Cierre confirmado, Resultado incierto, Error de autorización y Contención; la consulta posterior a un resultado incierto nunca ejecuta otro cierre | `cash-supervision.component.spec.ts` (35), `cash-register-page.supervision.spec.ts` (5), `cash-close-outcome.spec.ts` |
| G16 | POS/facturación: capacidad desconocida, inválida o DISABLED no ofrece emisión integrada ni acciones fiscales mutables; las lecturas autorizadas se conservan; no se muestra DRAFT como comprobante oficial | `fiscal-issuance.service.spec.ts` (22), `pos-fiscal-isolation.spec.ts` (6), `billing-fiscal-isolation.spec.ts` (3), `sale-operation-recovery.fiscal.spec.ts` (4), `sale-detail-page.component.spec.ts` |
| G21 | Menú y pantallas de configuración: sin capacidad SIMULATION confirmada no se ofrecen «Configuración tributaria» ni «Series y correlativos», «Comprobantes» (histórico) se conserva y ambas pantallas avisan de que configurar no habilita la emisión de comprobantes oficiales | `layout.component.spec.ts` («COMM-RECOVERY-2 offers the fiscal configuration entries…»), foco «COMM-RECOVERY-2 configuración fiscal: el aviso y el menú siguen la capacidad…», mutaciones FM3 y FM4 |
| G22 | Un fallo de la lectura de capacidad en el POS retira la vista como cualquier lectura no verificada, sin escrituras, conserva el carrito, la operación PREPARED y las identidades, se recupera con «Verificar sesión» y deja solo la nota de venta hasta la siguiente entrada | Foco «COMM-RECOVERY-2 a failed fiscal capability read withdraws the POS like any unverified read…» |
| G17 | Nota interna: leyenda visible en A4, ticket 80 y ticket 58, sin recortes; formatos, importes y garantías del PDF intactos | `note-presentation.spec.ts` (actualizado por identidad), PDF muestra A4/80/58 × corta/larga/anulada revisados en Chromium, `e2e:internal-note:ci` 6/6 |
| G18 | Reporte de caja: «importe recibido» frente al efectivo neto; cifras de caja abierta marcadas informativas | `cash-register-report-page.reconciliation.spec.ts` (3); la especificación histórica (13) no cambió |
| G19 | E2E con backend y base reales: W1 por la interfaz, atribución y auditoría en la base, operación PREPARED intacta | E2E 8 del gate Commercial |
| G20 | Las listas cerradas de lectura/escritura de Auth y Commercial admiten solo las rutas nuevas exactas | `E2eQaSafetyTest.fiscalCapabilityIsAnExactReadAndNeverAWrite`, `RecoveryQaFilterTest.fiscalCapabilitySupervisionReadsAndAdministrativeCloseAreExactAndEverythingNearThemRemainsDenied`, gate Auth (Safety 36) |

## Resultados del candidato

Todas las ejecuciones sobre árbol de trabajo con CRLF, sintéticas y aisladas, sin `.env`, secretos ni datos reales.

| Control | Resultado | Notas |
| --- | --- | --- |
| Backend `mvnw.cmd -o clean verify` con PostgreSQL 16 | **1.354 pruebas, 0 fallos, 0 errores, 0 omitidas**, BUILD SUCCESS, 336 s (1.353 en el Build, 381 s; +1 prueba de la corrección P2 de V34) | Antes del cambio: 1.299. Las líneas `ERROR` del log pertenecen a pruebas negativas de migración y de excepción no controlada, no a fallos |
| `tsc -p tsconfig.app.json` y `tsc -p tsconfig.spec.json` | sin errores | |
| Vitest completo | **67 archivos, 1.402 pruebas, 0 fallos** (en el candidato final, tras la estabilización de `coordinatedRequest`: 68 archivos, 1.406 pruebas, 0 fallos) | Antes: 1.313 (1.401 al final del Build). Una especificación histórica monta la ruta real `/pos`: `layout.component.spec.ts` acusa ahora la lectura GET de capacidad y gana una prueba nueva de menú. Es el único cambio a una prueba histórica de Vitest |
| Build de producción | OK | Solo las advertencias preexistentes de `pdfmake` («not ESM») |
| Foco crítico (`run-focal.mjs --critical`) | **52 de 52**, 84 s | |
| Foco completo (`run-focal.mjs --full`) | **264 de 264** | 262 al final del Build más dos escenarios de L0 (accesos fiscales y fallo de capacidad en el POS). Se añadió la lectura de capacidad a las especificaciones mockeadas de POS, ventas y facturación y al runner de sesiones sensibles; la configuración fiscal del escenario histórico de guardado diferido acusa la lectura de capacidad de su ruta |
| `e2e:internal-note:ci` | 6 de 6 | Repetido tras L0 sobre el candidato final (el menú del shell cambió) |
| `e2e:billing-series:ci` | 6 de 6 | Tras L0: la ruta de series lee la capacidad y la suite la simula como SIMULATION |
| Autopruebas (`qa:selftest`) | **263 de 263** | Ver nota de entorno abajo. Tras L0, una primera ejecución dio 261 de 263: fallaron dos pruebas de cancelación del envoltorio de Maven (árbol de procesos de descarga, `.github/scripts/maven-bootstrap.test.mjs`), ajenas al candidato (sin cambios en `.github`); la repetición local inmediata dio 263 de 263. Queda registrado como inestabilidad temporal de esas dos pruebas en este host |
| Cabeceras con Nginx real | **PASS, 38 comprobaciones, 0 fallos** | `verify-nginx-headers.mjs --dist dist/erp-pos-frontend/browser` |
| Gate Auth oficial | **PASS**: 5 PASS / 0 FAIL, setup 1, Safety 36, hipótesis 19 | Aislamiento y limpieza PASS. Resultado del candidato del Build; no se repitió tras L0 (ver L0.6). La CI oficial lo ejecuta sobre el SHA publicado |
| Gate Commercial oficial | **PASS 12 de 12**: los once escenarios históricos más «E2E 8» (W1) | Aislamiento y limpieza PASS; el runner exige el escenario nuevo. Repetido tras L0 sobre una copia verificada del candidato final (1.648 archivos, 0 diferencias): PASS 12 de 12, 198 s, aislamiento y limpieza PASS |

### Nota de entorno y de arnés

- Los runners oficiales corrieron en la copia de ruta corta `iq\erp-pos` con la cadena de herramientas fijada (Node 22.23.4, pnpm 12.19.0), con la copia verificada archivo a archivo por SHA-256 antes de cada ejecución. El árbol final difiere de la copia usada por los gates Auth y Commercial solo en `layout.component.spec.ts` (solo Vitest) y `qa-toolchain.test.mjs` (solo autopruebas); ninguno de los dos lo ejecutan esos gates. Tras L0, el gate Commercial se repitió sobre una copia nueva del candidato final, verificada archivo a archivo por SHA-256.
- Las autopruebas necesitan, en este host, la superposición de `backend/mvnw` y `backend/.mvn` y finales de línea LF para los scripts de shell. Sin ello fallan 68 de 263 por la ausencia de `/backend/.mvn/wrapper/download-ci.sh`; con la superposición y las líneas LF, solo fallaba la comprobación que fija el número de escenarios Commercial en 11.
- `qa-toolchain.test.mjs` se actualizó **por identidad**: el recuento de escenarios requeridos pasa de 11 a 12 (el escenario nuevo es requerido) y se añadió la comprobación de que el gate rechaza una ejecución sin `cash-supervision.spec.ts`. No se debilitó ninguna aserción.
- La primera ejecución del gate Commercial falló por defectos del propio escenario nuevo, no del producto, y se corrigieron en la especificación: la precondición exacta de diez fixtures históricas (el fixture de W1 se expone aparte como `adminCloseCase`), el elemento anfitrión `app-cash-supervision` que existe sin renderizar panel para el cajero, el conteo de escrituras con doble clic (solo cuenta el POST del administrador), el diálogo confirmado que debe cerrarse antes de cerrar la sesión y el valor `Cache-Control` que el filtro de QA duplica («no-store, no-store»; se exige que no contenga nada distinto de `no-store`). Ningún cambio relajó una garantía.

## Revisión focal L0

Revisión posterior al Build y previa a la publicación (2026-12-16). Reutiliza la evidencia de B1–B4; solo se repitieron los gates alcanzados por las correcciones. Sin cambios de backend, base de datos, Auth, guards, interceptores ni sesiones.

### L0.1 · accesos fiscales visibles (PASS con corrección frontend focal)

| Acceso | Antes de L0 | Después de L0 |
| --- | --- | --- |
| Menú «Configuración tributaria» y «Series y correlativos» | Siempre visibles para ADMIN | Solo con capacidad SIMULATION confirmada (`local` y `qa`). DISABLED, desconocida o inválida las oculta (falla cerrado) |
| Pantallas `/facturacion/configuracion` y `/facturacion/series` | Sin aviso | Leen la capacidad con el resolver (nunca bloquea la navegación) y avisan: «La emisión electrónica integrada está deshabilitada o no se pudo confirmar: configurar series o el perfil tributario no habilita la emisión de comprobantes oficiales. Emite tus boletas y facturas en SUNAT Operaciones en Línea.» Ninguna acción se oculta ni se altera un perfil: el backend rechaza toda mutación (G02) |
| «Comprobantes», listado y detalle | Visibles | Sin cambios: lectura histórica autorizada |
| Atajos del panel «Ventas» y «Comprobantes» | «Consulta y gestion de comprobantes de venta.» y «Estado de emision electronica.» | «Consulta de ventas registradas.» y «Consulta de comprobantes registrados.» |
| Emitir, generar XML, firmar, enviar, crear documento desde una venta, boleta y factura en el POS | Ocultos sin capacidad (B3) | Sin cambios |

El backend sigue bloqueando todas las rutas de emisión: `GatedElectronicDocumentUseCase` llama a `gate.assertEnabled()` en los cinco métodos mutables (`createFromSale`, `generateXml`, `sign`, `send`, `retrySend`) y no en las lecturas; las mutaciones de series y de perfil responden DISABLED sin efectos (`FiscalIssuanceIsolationIntegrationTest`); M3 y M4 detectadas. No se eliminó ningún módulo, ruta, contrato ni histórico, no se amplió la gestión fiscal y no se modificó ningún perfil tributario.

### L0.2 · fallo de la lectura de capacidad en el POS (PASS, limitación documentada)

Caracterizado con un escenario focal sobre el comportamiento visible (sin escrituras, sin peticiones inesperadas, sin errores de página):

- La lectura ocurre en el resolver al entrar en el POS. Un fallo de red o 5xx pasa por `AuthService.handleRequestFailure` (comportamiento preexistente, sin cambios) y retira la vista a «reconectando», igual que cualquier otra lectura no verificada (SEC-SESSION-UX-1). Una lectura lenta (más de 4 s) se abandona sin pasar por Auth y deja la capacidad en desconocida.
- Tras «Verificar sesión» vuelven el POS, el carrito (borrador idéntico antes y después: usuario, caja, almacén y líneas) y la operación PREPARED, que sigue reanudable solo por una acción explícita.
- Con la capacidad desconocida solo se ofrece «Nota de venta» y la confirmación sigue habilitada: el registro de TICKET no se ve afectado. No se ofrecen boleta ni factura y se explica el motivo.
- No hay bloqueo persistente ni reintento comercial automático: la recuperación es una acción explícita del usuario y la siguiente entrada al POS vuelve a leer la capacidad y restablece la oferta. Ninguna petición comercial depende de esa lectura ni se encola por ella.
- No se necesita ningún cambio de Auth. Limitación aceptada: entre el fallo y la siguiente entrada al POS no se ofrecen comprobantes integrados, que el piloto no usa. Condición de PREPROD-GATE-1: ensayar la pérdida de red con el POS en uso real.

### L0.3 · arqueo, cierre y devoluciones (PASS documental)

El [runbook](../deployment/SESSION_CUTOVER_RUNBOOK.md) se contrastó punto por punto. Ya cubría la detención de la atención en W1, las operaciones en curso, el cuaderno de devoluciones, el ajuste de stock que cita la venta y la conciliación; se añadieron: el arqueo del cierre ordinario, el cálculo del esperado dentro del bloqueo, la diferencia y la repetición del conteo antes de confirmar (no hay reapertura ni corrección), la ausencia de salidas de dinero en InkToy y su efecto en la diferencia, la anulación con caja abierta frente a la devolución con caja cerrada, la distinción entre ajuste de stock y reembolso, una tabla de lo que queda en InkToy frente al cuaderno y SOL, y la conciliación posterior.

Rutas que pueden modificar una caja cerrada (inspección repetida): el alta de ventas (`SalesApplicationService`, `SaleOperationApplicationService`) y la anulación exigen caja OPEN; `SalePersistenceAdapter.save` solo se invoca desde esos dos caminos y no existe `UPDATE` ni `DELETE` de `sales` o `sale_payments` en el código; `cash_register_sessions` solo transita OPEN→CLOSED, con bloqueo de fila, y el informe de caja (`ReportsJdbcQueryAdapter.cashRegister`) lee esperado, contado y diferencia fijados al cierre y suma ventas y pagos en vivo. La inmutabilidad es una invariante de la aplicación, no de la base de datos. El snapshot transaccional se difiere porque exigiría una migración adicional no autorizada y, con las rutas actuales, no cambia ninguna cifra. Sin hueco material que obligue a ampliar el modelo comercial: las salidas de dinero se concilian por procedimiento y quedan como condición de PREPROD-GATE-1.

### L0.4 · H16 (BAJA, confirmada, no aplicada)

`SalesApplicationService.getById` devuelve 404 si la venta no existe y 422 «Cashier can only view own sales» si existe y es ajena a un CAJERO. La diferencia revela solo la existencia de un identificador secuencial: el cuerpo no incluye importes, cajero, caja, ítems ni datos de cliente, y no hay escritura ni efecto sobre R0, R1 ni W1 (no usan ese método; la anulación está reservada a ADMIN y SUPERVISOR). No es acceso indebido a contenido; permanece documentado para MAINT-QUALITY-1.

### L0.5 · garantías restantes (evidencia existente, sin repetir pruebas)

| Garantía | Evidencia |
| --- | --- |
| W1 no atribuye una solicitud incierta solo porque la caja terminó cerrada por el mismo administrador; la consulta posterior no repite el cierre | `cash-supervision.component.spec.ts`: «treats a 200 that is not the requested administrative close as uncertain, never as confirmed», «after an uncertain answer reads the state with a read only call; an open cash never re-executes the close», «reports a cash found closed as a recorded fact and never claims which request closed it» |
| Propiedad comercial intacta, operaciones fiscales previas con sus snapshots e identidad, `NOT_STORED` solo con sus precondiciones | G04, G05, G09 y G12 |
| R1 declara el límite del historial legado | G14 y riesgo 5 |
| El cierre propio conserva el aviso de preparaciones pendientes | `cash-register-page.supervision.spec.ts`: «warns the owner before closing that pending preparations stop being executable» |
| Leyenda en A4, ticket 80 y ticket 58 | G17 y revisión visual |
| V34 no inventa atribuciones históricas | G13 |
| W1 sin contraseña contextual sigue pendiente | Riesgo 6 y PREPROD-GATE-1 |

### L0.6 · identidad de la evidencia

- Las correcciones de las primeras ejecuciones del gate Commercial (enumeradas en la nota de entorno) afectaron solo a la especificación nueva de W1; la aserción de `Cache-Control` exige que todos los valores sean `no-store`, sin admitir ninguna directiva cacheable. No se relajó ninguna aserción ni se ampliaron permisos de escritura.
- Las listas cerradas de Auth y Commercial admiten únicamente las rutas nuevas exactas (G20): `administrative-close` solo con identificador numérico y sin consulta, `issuance-status` solo por GET.
- Pruebas históricas modificadas por identidad (títulos intactos): `note-presentation.spec.ts`, `layout.component.spec.ts` (lectura de capacidad y una prueba nueva de menú), `qa-toolchain.test.mjs` (11→12 escenarios), `zoneless-mutation-notifications` y `billing-series-concurrency` (lectura de capacidad simulada). Los dos escenarios nuevos de L0 se añadieron al inventario focal escrito a mano.
- Mutaciones: diez (M1–M6, FM1–FM4), originales restaurados y verificados por SHA-256, ninguna por compilación.
- Copia frente a candidato: tras las correcciones de L0 el gate Commercial se repitió sobre una copia verificada archivo a archivo del candidato final (resultado en la tabla de resultados). El gate Auth del Build no se repitió: L0 no toca Auth, sesiones, guards ni interceptores y el cambio del shell lo cubren `layout.component.spec.ts` (28), el foco y la CI oficial sobre el SHA publicado.

## Corrección del hallazgo P2 de V34 (revisión de Codex del PR #106)

La revisión automática del PR #106 señaló que `chk_cash_register_close_attribution` aceptaba atribuciones parciales: un `CHECK` también admite `UNKNOWN`, de modo que un NULL en uno de los tres campos dejaba la rama de cierre propio o administrativo en `UNKNOWN`. Confirmado en PostgreSQL 16 desechable con el CHECK literal publicado. Ninguna ruta de la aplicación producía esas filas (el cierre escribe siempre los tres campos), pero la restricción no garantizaba lo que prometía y el disparador volvía inmutable cualquier fila parcial. El defecto se introdujo en el Build de esta fase y no afecta a ninguna fase integrada.

- **Corrección:** `V34__cash_close_attribution.sql` envuelve la expresión completa con `IS TRUE`; solo se admiten los tres formatos completos (tres campos nulos, cierre propio y cierre administrativo). No hay V35, V1–V33 no cambian, la clave foránea, el motivo y el disparador son los mismos. V34 no está integrada en `master` y no se aplicó a ningún entorno persistente (la pila local del propietario no se ejecuta desde 2026-11-19), por lo que no hay checksum que reparar.
- **Rojo:** con la V34 publicada, la nueva prueba `onlyTheThreeLegitimateAttributionShapesSatisfyTheCheckForEveryNullCombination` falla en las tres combinaciones (CLOSED con OWNER sin quien cierra; CLOSED con quien cierra y modo nulo sin motivo; CLOSED con quien cierra y motivo y modo nulo): «Expected java.sql.SQLException to be thrown, but nothing was thrown».
- **Verde:** con la corrección, las tres se rechazan con SQLSTATE 23514 nombrando el CHECK (no el disparador de inmutabilidad), tanto como `UPDATE` OPEN→CLOSED como `INSERT`, y la fila previa queda intacta. La prueba recorre además el retículo completo modo × quien cierra × motivo (18 combinaciones, además de las inserciones OPEN): se aceptan exactamente tres formatos. Las dos pruebas existentes (V33→V34, históricos, cierre propio y administrativo, motivo, FK, inmutabilidad, rollback y reaplicación) pasan sin cambios.
- **Backend:** `clean verify` completo sobre el candidato corregido: 1.354 pruebas, 0 fallos, 0 errores, 0 omitidas, BUILD SUCCESS, 336 s (1.353 del Build más la prueba nueva).
- **Evidencia reutilizada** (el cambio solo toca V34 y su prueba): Vitest 1.402, `tsc`, build, Nginx 38, foco crítico 52 y completo 264, series 6, nota interna 6, Auth y Commercial 12/12 del candidato anterior, mutaciones. **Evidencia nueva:** rojo/verde de migración y backend completo. La CI oficial valida el nuevo candidato completo.

## Prueba intermitente de auditoría de autenticación (CI de `09ebc02`)

La CI oficial del commit correctivo de V34 falló en `backend` (1 de 1.354; frontend, `e2e-auth`, `e2e-commercial` y Qodana pasaron) por `AuthAuditLoggingIntegrationTest.authenticationEventsAreAuditedWithoutSensitiveData`, aserción `cause=TOKEN_MISMATCH`. La misma prueba había pasado en la CI de `38fd89f` y en el `clean verify` local; entre ambos SHA solo cambian V34, su prueba y documentos. El fallo oficial acredita la ausencia del evento esperado; los registros sanitizados no contienen la cookie y no se afirma haberla observado.

- **Causa (defecto de la prueba, no del producto):** la prueba "alteraba" la credencial cambiando el último carácter del secreto a `A` o `B`. `SessionCredentialCodec.parse` no solo decodifica Base64URL: vuelve a codificar y exige la forma canónica. Un secreto de 32 bytes termina siempre en uno de 16 caracteres canónicos; cuando termina en `A` la prueba lo cambiaba a `B`, una representación no canónica que el parser rechaza antes de comparar el hash, de modo que no hay `TOKEN_MISMATCH`. Ocurre en 1 de cada 16 secretos aleatorios (6,25 %). El producto no aceptó ninguna credencial incorrecta. (Una hipótesis inicial de este documento —que el decodificador aceptaba bytes idénticos— era incorrecta por la comprobación canónica; el efecto y la probabilidad son los mismos.)
- **Corrección (solo prueba, sin código productivo):** el secreto se decodifica, se invierte un bit significativo del primer byte y se vuelve a codificar sin relleno; versión y selector no cambian, de modo que se llega a la sesión existente. La prueba comprueba ahora que la credencial original y la alterada son canónicas, comparten selector y tienen secretos decodificados distintos; que la original funciona (200) antes del cierre de sesión; que la alterada responde 401 y que los eventos de **esa** petición contienen `cause=TOKEN_MISMATCH` (no cualquier rechazo); y que tras el cierre la revocación se conserva (401). Se mantienen todas las aserciones históricas de auditoría y de ausencia de datos sensibles.
- **Evidencia determinista:** el nuevo `deterministicAlterationIsAlwaysCanonicalAndDifferent…` recorre los 256 valores del último byte: la alteración nueva es siempre canónica y distinta; la antigua es rechazada como no canónica exactamente en 16 de 256 (cuando el secreto termina en `A`) y solo entonces. Mutante (volver a la alteración antigua): detectado, falla en el último byte 0. Original restaurado y verificado por SHA-256.
- **Recuentos locales:** clase `AuthAuditLoggingIntegrationTest` 2 de 2 sobre PostgreSQL 16 (1 prueba existente corregida más 1 nueva). No se repitió el backend completo local (la modificación es solo de una prueba y el candidato anterior dio 1.354 de 1.354); la CI oficial lo ejecuta sobre el SHA nuevo. Evidencia reutilizada: V34 (rojo/verde, 18 combinaciones), backend 1.354, frontend, Auth, Commercial y mutaciones anteriores.
- **Evidencia histórica conservada:** el fallo de la CI de `09ebc02` (run `49981971207`, job `backend`) no se oculta ni se sustituye.

## Fallo de coordinación en `layout.component.spec.ts` (CI de `a58e463`)

La CI oficial del commit `a58e463` (run `49985171968`, job `frontend` `154075496822`) falló con Vitest 1.396 de 1.402: 6 de 28 pruebas de `layout.component.spec.ts` (backend, `e2e-auth`, `e2e-commercial` y Qodana pasaron; las otras 66 suites pasaron). Entre `38fd89f` y `a58e463` no cambió ningún archivo de `frontend/`, y la suite había pasado en las CI de `38fd89f` y de `09ebc02`. Los síntomas del log: `The coordinated request was not dispatched` (primer fallo, en `learnCsrf`, prueba «logs out with a pending profile…»), `Cannot read properties of null (reading 'querySelector')`, `canRenderContent is not a function`, `Expected no open requests, found 1: GET /api/v1/auth/session` y un `EmptyError: no elements in sequence` no gestionado de `firstValueFrom`.

- **Causa confirmada (defecto de QA del helper de pruebas, no del producto):** `coordinatedRequest` esperaba la petición que `AuthService` despacha dentro del Web Lock real (`coordinateCookies`) durante como máximo 2.000 turnos nativos (`MessageChannel`). Esos turnos duran unos 20–25 ms de reloj, no un tiempo ni un evento: si la concesión del lock tarda más (primera concesión en frío, o un titular de la prueba anterior que aún se libera), el helper declara «no despachada» aunque el lock solo esté ocupado. Esa prueba fallida deja peticiones y locks colgados y contagia a las siguientes (los cuatro primeros fallos y los que siguen), y las promesas `firstValueFrom` que cancelan `takeUntil` quedan rechazadas sin gestionar (el `EmptyError`).
- **Evidencia (medida en local, datos sintéticos, instrumentación temporal ya retirada):** la primera petición coordinada del archivo (la prueba que falla primero en CI) es la más lenta, 10–15 ms de 25 de presupuesto, y justo después de la prueba anterior queda un lock retenido (`held=1`) un instante tras el desmontaje; el resto necesita 0–3 ms. **Reproducción causal con barrera real:** con un titular real del mismo lock durante 60 ms antes de esa petición, el helper original falla a los ~21 ms con exactamente la firma de CI: `The coordinated request was not dispatched`, fallo en cascada de la prueba siguiente (2 fallos, locks `held=1 pending=2/4`) y el `EmptyError` no gestionado. No se observó el mecanismo exacto del retardo en el runner de GitHub (no hay acceso a sus logs de temporización): qué titular concreto retrasó el lock en esa ejecución es una hipótesis; lo acreditado es que cualquier retardo mayor que el presupuesto produce el fallo y que el helper no distinguía «lock ocupado» de «no habrá petición». Carga de CPU local (24 procesos) sin reproducir por sí sola y 6 ejecuciones aisladas con 28 de 28.
- **Clasificación:** defecto de QA. El producto serializa correctamente bajo un lock lento (espera y despacha); no hay evidencia de anomalía de seguridad o integridad. No se modificó código productivo.
- **Corrección (`coordinated-request.ts`, único archivo no de prueba del helper; sin cambios en `layout.component.spec.ts`):** el presupuesto de 2.000 turnos se conserva solo como margen para que la aplicación inicie su propio trabajo asíncrono. Agotado ese margen, el helper sigue esperando mientras el gestor de locks informe de algún lock retenido o pendiente (`navigator.locks.query()`, sin temporizadores ni reintentos) y falla con el mensaje original solo cuando no hay locks activos y la petición sigue sin llegar (con una última comprobación tras la consulta); un lock que nunca se libera lo acota el tiempo límite de la prueba. Se conserva el Web Lock real, la aserción de exactamente una petición y las peticiones abiertas no se ignoran. Consumidores del helper (11 especificaciones): `auth.identity`, `auth.service`, `auth.signout`, `session-ownership`, `session-publication`, `transfers-page`, `login`, `low-stock-report-page`, `reports-dashboard-page`, `pos-uncertain-write-resume` y `layout`; el cambio solo altera la ruta de fallo (tras los 2.000 turnos), no la de éxito.
- **Pruebas nuevas** (`coordinated-request.spec.ts`, 4): petición ya despachada; un Web Lock real ocupado por otro titular durante 4.000 turnos (el doble del antiguo presupuesto) y el helper sigue esperando y devuelve la petición al liberarse; fallo con el mensaje original si no hay petición ni locks activos; aserción de exactamente una petición. **Rojo** con el helper original: las 2 primeras con `The coordinated request was not dispatched` y la contaminación `Expected no open requests, found 1`. **Verde** con la corrección: 4 de 4. El experimento de barrera de 60 ms sobre `layout.component.spec.ts` pasa de 2 fallos + `EmptyError` a 28 de 28 (experimento temporal, retirado).
- **Recuentos reales:** `tsc` de especificaciones y de aplicación sin errores; Vitest completo en una pasada **68 archivos, 1.406 pruebas, 0 fallos, 0 errores no gestionados** (1.402 + 4 nuevas). No se repitieron backend, V34, la prueba de auditoría, Commercial, campañas C3 ni mutaciones; la CI oficial valida el candidato completo.
- **Evidencia histórica conservada:** los fallos de la CI de `09ebc02` (run `49981971207`) y de `a58e463` (run `49985171968`) no se ocultan ni se sustituyen.
- **Riesgo residual:** otros helpers con presupuestos por turnos o tiempo (no auditados fuera de `coordinatedRequest`) podrían tener el mismo patrón; no se amplía el alcance, queda para MAINT-QUALITY-1.

## Cierre (2026-12-17)

- **Integración técnica:** [PR #106](https://github.com/Brian0261/erp-pos/pull/106), squash `cca3b09e4cb2062ce55ed69dba19187806bc0d59` (padre `d2297bf043b07d8e62bf72e74f082d727f1c883c`, árbol `d03f5020894aef00eabc85e623e5186c284586fc`, idéntico al árbol del head validado `e04092b350c5c31ae4eb1f80a1989175ec7f30a1`). Commits del PR: `38fd89f` (implementación), `09ebc02` (V34), `a58e463` (prueba de auditoría), `e04092b` (helper de coordinación). Sin tag, sin eliminación de ramas ni worktrees, sin bypass de administrador ni auto-merge.
- **CI premerge del head final** ([run](https://github.com/Brian0261/erp-pos/actions/runs/49989860166)): backend 1.355 pruebas (0 fallos, 0 errores, 0 omitidas; `CashCloseAttributionMigrationTest` 3/3, `CashRegisterSupervisionIntegrationTest` 12/12, `AuthAuditLoggingIntegrationTest` 2/2), frontend (Vitest 68 archivos / 1.406 pruebas, Nginx 38, series 6, nota interna 6, autopruebas, foco crítico), e2e-auth (5 PASS / setup 1 / Safety 36 / hipótesis 19), e2e-commercial (12/12 con el E2E 8 de cierre administrativo W1, aislamiento y limpieza PASS) y Qodana sin problemas nuevos.
- **CI técnica posmerge** ([run](https://github.com/Brian0261/erp-pos/actions/runs/49991219520)): los cuatro required checks PASS con la misma ejecución efectiva y recuentos.
- **Revisión:** Codex revisó el PR al abrirse (`38fd89f`) con un único hallazgo P2, corregido en `09ebc02`; el hilo se respondió con la evidencia y se resolvió; no hubo nuevos hallazgos materiales ni conversaciones pendientes. Codex no volvió a revisar los commits posteriores (solo se dispara al abrir el PR): no se afirma una revisión de Codex sobre el head final.
- **Incidentes previos a la integración (evidencia histórica conservada):** P2 de V34 (corregido en `09ebc02`); fallo de la CI de `09ebc02` por la prueba de auditoría ([run](https://github.com/Brian0261/erp-pos/actions/runs/49981971207)); fallo de la CI de `a58e463` por el helper de coordinación ([run](https://github.com/Brian0261/erp-pos/actions/runs/49985171968)). Ninguno modificó código productivo de Auth ni de layout y ninguno se resolvió con un rerun.
- **Evidencia no repetida tras cada corrección** (por alcance, con la CI oficial como validación del candidato completo): Commercial y Auth locales, campañas C3 y mutaciones de L0.
- **Estados que se conservan:** C3-B **FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION**, C3-A pendiente de validación concluyente, y todas las obligaciones de PREPROD-GATE-1 (véase [CURRENT_STATUS](../ai/CURRENT_STATUS.md)).

## Mutaciones focales

Cada mutación se aplica a un único conjunto de archivos, se ejecutan las pruebas focales, se registra el resultado y se restaura el original comprobando su SHA-256. El manifiesto de blobs del candidato antes y después es idéntico.

| ID | Mutación | Resultado | Prueba que la detecta |
| --- | --- | --- | --- |
| M1 | SUPERVISOR sin CAJERO autorizado a W1 (rol del controlador y comprobación del servicio) | KILLED | `onlyAdminWithoutCajeroMay…` (esperaba 403, obtuvo 200) |
| M2 | W1 permitido sobre la propia caja | KILLED | `administrativeCloseValidatesInputBeforeLocking…` (esperaba `CASH_REGISTER_OWNER_CLOSE_REQUIRED`) |
| M3 | Compuerta fiscal omitida en una ruta real (`send`) | KILLED | `FiscalIssuanceGateTest` e `FiscalIssuanceIsolationIntegrationTest` |
| M4 | La preparación deja de rechazar intenciones fiscales nuevas | KILLED | `FiscalIssuanceIsolationIntegrationTest` (esperaba 409, obtuvo 201) |
| M5 | W1 lee la caja sin bloqueo pesimista | KILLED | `twoConcurrentAdministrativeClosesHaveASingleWinner…` |
| M6 | La atribución registra al propietario de la caja en lugar del administrador | KILLED | `administrativeCloseCalculatesInsideTheLock…` (la restricción de V34 rechaza el cierre) |
| FM1 | La interfaz ofrece W1 a un SUPERVISOR | KILLED | `cash-supervision.component.spec.ts` («lets a SUPERVISOR…») |
| FM2 | Capacidad desconocida o ilegible tratada como disponible (fail-open) | KILLED | `fiscal-issuance.service.spec.ts` (11 fallos) |
| FM3 | El menú ofrece series y perfil tributario con cualquier capacidad | KILLED | Foco «COMM-RECOVERY-2 configuración fiscal: el aviso y el menú siguen la capacidad…» (única falla del foco completo). Una primera redacción del escenario sobrevivió: su aserción de ausencia era vacua con el grupo del menú colapsado; se corrigió exigiendo antes la entrada histórica visible |
| FM4 | La pantalla de series deja de avisar que configurar no emite | KILLED | El mismo escenario (única falla del foco completo) |

Ninguna mutación fue por compilación: todas fallaron por aserción.

## Verificación visual

Se generaron con el generador de producción nueve PDF sintéticos (A4, ticket 80 y ticket 58, cada uno corto, largo y anulado) y se revisaron en Chromium: la leyenda aparece exactamente una vez por página o sección, legible y sin recorte (dentro del recuadro de identidad en A4, en dos líneas en los tickets, en el encabezado de continuación en A4 de varias páginas). El inspector de PDF mantiene el recuento de una imagen por sección, sin `SMask`/`Mask`. En los tickets largos de varias secciones hay un logotipo por sección, como antes.

## Riesgos residuales

1. **Aviso previo al cierre.** El diálogo W1 muestra un aviso estático sobre preparaciones pendientes; el recuento de PREPARED de la lista R0 es informativo y puede cambiar. No se bloquea el cierre por él (DP-1 B).
2. **Acoplamiento preexistente de Auth.** Cualquier petición API fallida pasa por `AuthService.handleRequestFailure`, también la lectura de capacidad. Un fallo de red o 5xx en esa lectura retira la vista a «reconectando». No se modifica Auth. La lectura ocurre en POS, detalle de venta y las rutas de facturación (series y configuración incluidas tras L0), y el endpoint es trivial y sin base de datos. Caracterizado en L0.2: conservador y recuperable, sin pérdida del carrito ni de la operación, sin bloqueo persistente ni reintento comercial; limitación y condición de PREPROD-GATE-1.
3. **Fail-closed visible.** Si la capacidad es desconocida o DISABLED, el POS oculta RECEIPT/INVOICE, facturación oculta las acciones mutables y, tras L0, el menú oculta series y configuración tributaria, ambas pantallas avisan que configurar no habilita la emisión y los atajos del panel hablan de consulta. Las rutas siguen accesibles por URL (el backend rechaza toda mutación) y «Comprobantes» conserva la lectura histórica. Con la capacidad desconocida las dos entradas del menú se ocultan hasta la siguiente lectura.
4. **Reporte de caja por snapshot** diferido a MAINT-QUALITY-1. Cambia solo la presentación. La inmutabilidad de una caja cerrada es una invariante de la aplicación (alta y anulación exigen caja OPEN), no una restricción de base de datos.
5. **Historial legado en R1.** Una operación legada sin venta almacenada (tumba purgada) no lleva referencia de caja y no puede atribuirse a una caja; el R1 no debe presentarse como exhaustivo para el historial anterior a la identidad del protocolo 1 (comentario en `CashRegisterSupervisionAdapter`).
6. **W1 sin contraseña contextual.** Evaluación y decisión en PREPROD-GATE-1. W1 exige identidad nominal, arqueo, motivo, confirmación y auditoría durable, pero la sesión robada de un ADMIN podría cerrar cajas ajenas; el mitigante es el perímetro privado y la MFA de infraestructura.
7. **Leyenda DP-3** con redacción provisional.
8. **Registro SOL manual** (DP-2): su control es procedimental. Reevaluar tras 2–4 semanas.
9. **Backfill y datos simulados históricos:** el diagnóstico de preparaciones fiscales históricas y de datos simulados, y el perfil efectivo, son obligaciones de PREPROD-GATE-1 sin eliminación automática.
10. **Hallazgo H16 (BAJA, no aplicado, confirmado en L0.4):** `SalesApplicationService.getById` responde 422 «Cashier can only view own sales» a una venta ajena, lo que permite sondear la existencia de ids; no revela contenido, no escribe y no afecta a R0, R1 ni W1. Corrección mínima propuesta para MAINT-QUALITY-1: lanzar `SalesNotFoundException` (404) y actualizar la expectativa FOREIGN de `SaleItemIdentitySnapshotIntegrationTest.saleGetPreservesAuthorizationAndNoStoreForSuccessAndErrors`.
11. **Salidas de dinero y devoluciones fuera de InkToy (L0.3).** InkToy no registra salidas de caja ni un módulo de devoluciones: el efectivo devuelto aparece como diferencia negativa hasta conciliarlo con el cuaderno y los reportes siguen en bruto respecto de las devoluciones. Control procedimental del runbook; ensayo y decisión en PREPROD-GATE-1.
12. **Persisten** C3-B `FAIL — ACCEPTED_RESIDUAL_FOR_INTEGRATION`, C3-A no concluyente y todas las obligaciones de PREPROD-GATE-1, ahora con V34 incluida en el ensayo de corte y recuperación.

## Reproducción

Ver [VALIDATION_COMMANDS](../ai/VALIDATION_COMMANDS.md). Backend: `.\mvnw.cmd -o clean verify "-DargLine=-Dserver.address=127.0.0.1"` con Docker activo y sin `DB_USERNAME` ni `DB_PASSWORD`. Frontend: `ng test --watch=false`, `tsc`, `ng build --configuration=production`, `pnpm run e2e:focal:critical`, `pnpm run e2e:focal`, `pnpm run qa:selftest`, `node e2e/qa/verify-nginx-headers.mjs --dist dist/erp-pos-frontend/browser`. Gates oficiales: `node e2e/qa/qa-toolchain.mjs launch auth|recovery`.
