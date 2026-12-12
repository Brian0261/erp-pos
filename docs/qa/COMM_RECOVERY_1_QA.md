# COMM-RECOVERY-1 — reconciliación durable en el cliente — evidencia de QA

Fecha: 2026-12-11. Base: `da184ff32a1518a004ce649b67623f9d9b096a0b` (`master`, PR #93). Rama: `fix/comm-recovery-1`.
Alcance: solo frontend (`pos-page`, `quote-convert-page`, panel de operaciones, helper puro `operation-outcome.ts`), pruebas, inventario focal y documentación.
**Backend, endpoints, base de datos, Flyway, Auth, interceptor, guards, infraestructura, Storefront y `.env`: sin cambios (diff vacío).**
Resultado: ver «Veredicto». No es CLOSED, no autoriza producción y no declara conformidad ASVS/NIST.

## Veredicto

`READY_FOR_COMMIT` del candidato (código, pruebas y documentación), sujeto a las autorizaciones Git que da el usuario por separado. **No es CLOSED**: faltan los gates Git, la CI oficial con los cuatro required checks y la verificación posmerge; tampoco habilita producción. Sin cambios de backend (diff vacío), sin commit, push, PR ni tags.

## Defectos reproducidos antes del cambio (L0)

Pruebas rojas sobre los componentes sin modificar (`evidence/L0-red-pos-durable-recovery-baseline-components.log`: 32 de 102 fallaron; las 57 históricas pasaron).

| ID | Severidad | Defecto | Reproducción |
| --- | --- | --- | --- |
| D1 | ALTA | «Dejar pendiente y empezar otra venta» (`leaveOperationInServer`) limpiaba carrito, pagos y contexto ante cualquier estado, también COMPLETED, con «Operación conservada en Operaciones pendientes». | Cobro confirmado cuya respuesta se perdió, luego «Dejar pendiente»: el cajero perdía la referencia de una venta ya registrada. |
| D2 | MEDIA | Un fallo incierto del checkout o de la conversión mostraba «No se pudo registrar la venta.» / «No se pudo convertir la cotizacion.» (o el texto del servidor / «No hay conexion…»). | Red 0, 408, 429, 5xx, 404/422 con cuerpo, 409 sin código, `OPERATION_BUSY`, cuerpo ilegible. Además el conflicto de precio desreferenciaba un cuerpo sin validar. |
| D3 | MEDIA | `RESULT_UNAVAILABLE` («Todavía no sabemos si esta compra se registró», «Venta por verificar», «Comprobar resultado») decía lo contrario del contrato: es una venta registrada cuyo detalle se retiró. | Panel, POS y conversión. |
| D4 | MEDIA | Caja original cerrada: el 409 sin código (inglés) o un texto genérico. | Reanudar una preparación cuya caja ya cerró. |
| D5 | MEDIA | «Por atender» excluye ventas TICKET completadas y quedaba vacío sin guía; sin estado local no había camino visible a las ventas recientes. | Navegador nuevo tras un cobro perdido. |
| D7 | BAJA | `SALE_OPERATION_RECOVERY_API.md` seguía hablando de JWT y de «implementación local». | Documentación. |

D6 (continuidad supervisada de administradores) queda diferida: **COMM-RECOVERY-2 — Supervised Operation Continuity** es solo una propuesta; no se inició.

## Decisiones aplicadas

- **D-1 (D1)** Se clasifica el estado antes de liberar. COMPLETED: se adopta la venta (sin nuevo UUID, checkout, preparación ni documento), el POS conserva el contexto y muestra «Esta venta ya se registró (Venta #N). No vuelvas a cobrarla.» y el estado fiscal por separado; liberar exige una segunda confirmación explícita. RESULT_UNAVAILABLE: venta registrada con detalle retirado, referencia de 8 caracteres, liberación explícita. CANCELLED: no ejecutable, se reutiliza la revalidación explícita. PREPARED: se conserva y se libera la pantalla; la consulta no prueba que no haya un cobro en curso. Respuesta inválida o incompatible (otra identidad, origen, protocolo, estado/`saleId`/comando inconsistentes, otra caja): no se toca nada.
- **D-2 (D2)** Lista permitida mínima de respuestas definitivas, solo las acreditadas por código y pruebas del backend. Todo lo demás es incierto. Sin reintentos automáticos.
- **D-3 (D3)** `RESULT_UNAVAILABLE` se presenta como «Venta registrada · detalle no disponible» en todas las superficies; «Ver referencia» / «Consultar de nuevo».
- **D-4 (D4)** Solo la lectura exitosa de `GET /cash-registers/{id}` de la caja original con estado CLOSED afirma el cierre; nunca se mueve la preparación a otra caja. La lectura se hace después de un fallo del checkout de una preparación recuperada, no en cada adopción.
- **D-5 (D5)** Acción explícita «Consultar ventas recientes» (filtro Recientes y su paginación) en el panel y junto al resultado incierto; sin sondeo y sin llamada automática al montar el POS. Un «Por atender» vacío no se presenta como ausencia de cobros recientes.

## Clasificación de respuestas (checkout, conversión, cancelación)

| Respuesta | Lectura |
| --- | --- |
| Red/HTTP 0, 408, 429, 5xx (502/503/504), cuerpo ilegible o inesperado, error no HTTP | Incierto: «No se pudo confirmar si la venta se registró. No repitas el cobro. Comprueba el resultado de esta operación.» |
| 400, 404, 422, 409 sin código, código desconocido, `OPERATION_CASH_UNAVAILABLE` | Incierto (un 404 aislado nunca libera la identidad) |
| 409 `OPERATION_BUSY` | Incierto y posiblemente en ejecución |
| 409 `OPERATION_ALREADY_COMPLETED` (cancelar), `OPERATION_RESULT_UNAVAILABLE` | Venta registrada, nunca «rechazada» |
| 409 `OPERATION_CONTENT_MISMATCH`, `OPERATION_PREPARATION_REQUIRED`, `OPERATION_CANCELLED` | Esa solicitud no se aplicó; redacción limitada a ella |
| 409 `PRICE_CONFIRMATION_REQUIRED` con cuerpo válido | Revisión de precio con la identidad congelada; cuerpo mal formado: incierto |
| 401/403, sesión vinculada | Redacción de sesión |

El certificado de ausencia sigue siendo únicamente `OPERATION_PREPARATION_REJECTED`/`NOT_STORED` en la preparación (`isSalePreparationRejected`, sin cambios).

## Garantías y límites de PREPARED

- Garantizado: una preparación conservada no tiene efectos comerciales hasta que se reanude explícitamente; la identidad, caja, importes y snapshot se conservan; reanudar exige confirmación; cancelar de una COMPLETED devuelve `OPERATION_ALREADY_COMPLETED`.
- **No garantizado:** que una lectura PREPARED pruebe la ausencia de un checkout original en vuelo o de efectos futuros de esa identidad. Por eso el aviso de salida pide no repetir la misma compra con otra operación. La prueba focal de regresión cubre el caso (`keeps a PREPARED operation durable…`).

## Cambios por archivo

- `frontend/src/app/features/sales/data/operation-outcome.ts` (nuevo, puro): `classifyOperationFailure`, `operationFailureMessage`, `parsePriceConflict`, `classifyPosOperationState`, `documentStatusLabel`, `operationReference`.
- `pos-page.component.ts`: clasificación D2 en el checkout, conflicto de precio validado, `leaveOperationInServer` + `settleLeave` + `releaseRecoveredPurchase` (D1, con la guarda `confirmingSale` mientras el diálogo está abierto), `recoveredSaleDetail`, `verifyOriginalCash` y aviso de caja cerrada (D4), botón «Consultar ventas recientes» (D5), textos CANCELLED/RESULT_UNAVAILABLE, aviso del resultado recuperado.
- `quote-convert-page.component.ts`: clasificación D2 de la conversión y de la cancelación; textos D3.
- `sale-operation-recovery.component.ts`: D3 (etiquetas), D5 (`openRecent`, guía y botón en «Por atender»), `documentStatusLabel` compartido.
- Pruebas: `pos-durable-recovery.spec.ts`, `operation-outcome.spec.ts` (nuevo), `sale-operation-recovery.component.spec.ts`, `quote-convert-page.component.spec.ts`, `pos-recovery-delivery.no-write.spec.ts`, `pos-recovery-commercial.spec.ts` (identidad E2E 3 sin cambio), inventario `focal-scenarios.mjs`.
- Documentación: este archivo, `SALE_OPERATION_RECOVERY_API.md` (D7 y sección «Client interpretation of answers»), `CURRENT_STATUS.md`, `CHANGE_CONTROL.md`, `DECISIONS_LOG.md`.

## Pruebas históricas modificadas por identidad (motivo)

| Identidad | Cambio |
| --- | --- |
| Vitest `P1-B … renders a delayed proposal and a lost conversion response without another interaction` | Esperaba el texto del servidor para un 504; ahora el texto aprobado de incertidumbre y que el detalle del servidor no se muestre. El resto (misma operación, formulario deshabilitado, una sola conversión) intacto. |
| Focal `H-01 …`, `N-07 … 390 dark`, `N-07 … 320 light` | Con la guía de D5, el último control del diálogo (destino de Shift+Tab desde «Cerrar operaciones») es «Consultar ventas recientes» en lugar de «Actualizar». Se sigue verificando la rotación del foco. |
| Focal `H-03 …`, `N-06 …` | Etiquetas D3 («Ver referencia», «Consultar de nuevo», «La venta se registró, pero su detalle ya no está disponible…»). |
| Focal `Zoneless: rechazo diferido al cancelar una preparación verificada` | Un 409 sin código en la cancelación es incierto: se espera el texto aprobado y que el detalle del servidor no aparezca; el resto (botón deshabilitado, borrador intacto, un solo POST) intacto. |
| Commercial `E2E 3 committed sale response lost…` | El alert del modal usa el texto aprobado en lugar de «No hay conexion…»; el navegador nuevo llega a la venta TICKET con «Consultar ventas recientes». Identidad, escrituras e invariantes sin cambio. |

## Resultados de QA (pasada integral con el candidato congelado)

Los once archivos de código del candidato (SHA-256 e identificador de blob Git) se midieron antes y después de la pasada y no cambiaron; la copia aislada de ejecución coincide byte a byte. Un cambio posterior a un gate previo (guarda de diálogo de liberación, ver mutación M12) obligó a repetir toda la pasada; ningún resultado anterior se atribuye al contenido nuevo.

| Gate | Resultado |
| --- | --- |
| L0 rojo (pruebas nuevas contra componentes sin modificar) | 32 de 102 fallan; las 57 históricas pasan |
| Vitest completo | 59 archivos, **1300/1300** (1301 tras la corrección del 404) (un archivo nuevo: `operation-outcome.spec.ts`) |
| `pos-durable-recovery.spec.ts` | 104 (57 históricos + 47 nuevos) |
| `tsc` app y spec; `ng build` producción | exit 0 (solo la advertencia preexistente de pdfmake) |
| `qa:selftest` | 101/101 |
| Focal crítico (imagen QA Linux atestiguada) | 44/44 |
| Focal completo | **250/250** en 7 archivos (245 históricos + 5 nuevos); sin skips ni reintentos |
| Commercial oficial (runner aislado, `network:none`, envío fiscal denegado) | **10/10 PASS**, 1 intento por prueba, 0 reintentos, 8+2 fixtures de cajero independientes y únicos, limpieza PASS; diagnóstico de denegación: 1 preflight esperado (`POST /billing/documents/{id}/send`) |

Invariantes comerciales (afirmadas por las propias pruebas Commercial, cuyas identidades no cambiaron): una venta por identidad ejecutada; la preparación precede a la venta; pagos, stock y caja persisten una sola vez (E2E 1); la respuesta perdida de PREPARED no dispara checkout automático (E2E 2); un navegador nuevo descubre la venta COMPLETED sin POST (E2E 3); cancelación terminal y servicio de la siguiente compra (E2E 4); aislamiento entre usuarios (E2E 5); DRAFT recuperado una sola vez con serie y cliente originales (E2E 6, boleta y factura); conversión de cotización por la ruta original una vez. COMM-RECOVERY-1 no ejecuta ni crea comprobantes: las lecturas de recuperación nunca envían checkout, preparación ni documento (pruebas `never creates it` y E2E «pending electronic document never created»).

## Mutaciones focales (13 ejecutadas, 13 eliminadas; hashes restaurados y verificados)

| ID | Mutación | Pruebas que la matan |
| --- | --- | --- |
| M1 | Limpiar el POS ante COMPLETED sin comunicar | 8 |
| M2 | Tratar un no-409 como respuesta definitiva | 26 |
| M3 | Liberar la identidad ante una respuesta incompatible | 11 |
| M4a | Quitar la guarda de vínculo/coincidencia | 4 |
| M4b | Quitar la reverificación del propietario tras el diálogo | 4 |
| M5 | Liberar RESULT_UNAVAILABLE sin confirmación | 5 |
| M6 | Confiar en un conflicto de precio mal formado | 7 |
| M7 | Afirmar caja cerrada sin probar el id | 4 |
| M8 | No bloquear la reanudación con la caja cerrada | 4 |
| M9 | Mostrar la guía de recientes en estado de error | 5 |
| M10 | Que la conversión afirme el fallo | 15 |
| M11 | Tratar OPERATION_BUSY como ausencia | 7 |
| M12 | Permitir otra acción mientras el diálogo de liberación está abierto | 1 (y la prueba nueva) |

Cada mutación se aplicó solo en la copia aislada (el repositorio nunca se tocó), se ejecutó sobre los cuatro archivos de pruebas focales afectados y se restauró con verificación SHA-256.

## Comprobaciones focales precommit (2026-12-12, sin repetir suites)

- **Clasificación (`operation-outcome.ts`)**: la solicitud actual rechazada (`NOT_APPLIED`: CONTENT_MISMATCH, PREPARATION_REQUIRED, CANCELLED), la venta ya registrada (`REGISTERED`: ALREADY_COMPLETED, RESULT_UNAVAILABLE), CANCELLED/RESULT_UNAVAILABLE de una lectura (`classifyPosOperationState`) y lo incierto (`UNCERTAIN`) son categorías disjuntas. ALREADY_COMPLETED y RESULT_UNAVAILABLE nunca se leen como ausencia de venta. Ninguna categoría de checkout, conversión o cancelación libera la identidad ni genera otro UUID: el único `crypto.randomUUID()` de `pos-page.component.ts` está en el inicio de una compra nueva; `isSalePreparationRejected`/`NOT_STORED` no se modificó (el módulo `sale-operations.service.ts` está fuera del diff); no se añadió `retry`, `setInterval` ni `timer`, y las liberaciones (`releaseRecoveredPurchase`) solo ocurren tras una acción explícita.
- **Avisos visibles**: `successMessage` no se renderiza en la plantilla del POS, pero el candidato no añade usos (0 líneas) y ningún mensaje obligatorio D1–D5 depende de él. «Venta ya registrada / No vuelvas a cobrarla» y la finalización de la recuperación se muestran en la región «Resultado de recuperación» (`visibleRecoveryResult`); el resultado no disponible y los fallos inciertos en `errorMessage`/panel; las advertencias de liberación en `warningMessage`, que sí se renderiza. Las aserciones E2E existentes (`toContainText` sobre la región, foco y diálogo) lo acreditan. El hallazgo queda como mantenimiento posterior.
- La observación sobre el 404 aislado en `queryPendingOperation` se corrigió dentro de la fase (ver «Corrección focal del 404 en la consulta»).

## Corrección focal del 404 en la consulta (segundo commit local)

- **Defecto (D2, resto)**: la consulta explícita de la operación pendiente del POS que respondía 404 mostraba «No se encontró una preparación propia. … no se ejecutó ningún cobro.». Un 404 aislado no certifica ausencia de efectos comerciales.
- **Corrección**: mensaje único «No se encontró esta operación en la consulta. Su resultado anterior no está confirmado. No repitas el cobro con una nueva operación.» (`pos-page.component.ts`, rama `preparationMissing` de `queryPendingOperation`). Sin otro cambio de lógica: el 404 sigue marcando `preparationMissing`, que solo habilita la acción explícita «Preparar la misma operación» (diálogo de confirmación, misma identidad, mismas comprobaciones de propietario, sesión, caja y huella); no libera UUID, carrito, pagos ni contexto, no genera otro UUID, no ejecuta checkout ni mutación automática y no toca `NOT_STORED` (`isSalePreparationRejected` y `sale-operations.service.ts` fuera del diff).
- **Rojo/verde**: la prueba nueva `an isolated 404 on the operation lookup never claims that nothing was charged` falló contra el código anterior (1 de 105; mensaje antiguo) y pasa tras el cambio (105/105). Verifica el texto exacto en pantalla, la ausencia de «no se ejecut…/ningún cobro/no se cobr…/no se registr…», la identidad y el recovery intactos, carrito y pagos sin cambio, un solo `prepare` y ningún `create` antes de la acción explícita, y que la acción explícita reutiliza el mismo `operationId`.
- **Navegador real**: escenario focal nuevo `COMM-RECOVERY-1 an isolated 404 on the operation lookup … keeps the same identity` (inventario 70 → 71 en `pos-recovery-delivery`): el mensaje es visible, el botón «Preparar la misma operación» sigue disponible, el borrador (pendiente, líneas, pagos) no cambia y las únicas escrituras siguen siendo las dos originales.
- **Conversión de cotizaciones**: no hay una afirmación equivalente. El fallo de la conversión con 404 ya está cubierto como incierto (prueba `an application 404`). La consulta de una conversión pendiente que responde 404 (`queryPendingConversion`) muestra el texto genérico de `toHttpErrorMessage` («El recurso solicitado no existe.» o «No encontrado: …»); no afirma que no hubo cobro ni libera la identidad. Queda como mantenimiento posterior unificar su redacción; no se modificó.
- **QA de esta corrección**: Vitest completo 59 archivos, 1301/1301; `tsc` app/spec y `ng build` producción exit 0; `qa:selftest` 101/101; focal completo 251/251 (250 + 1 nuevo; 1 fallo inicial del localizador de mi propio escenario corregido antes de aceptar el resultado). Commercial no se repitió: sus pruebas no ejercen esta rama (el único 404 de `pos-recovery-commercial.spec.ts` es una llamada directa a la API de otro usuario, sin la UI de consulta) y el único cambio de código es un literal de texto en esa rama; las diez identidades del runner y su archivo no cambiaron. No se repitieron las 13 mutaciones: la prueba nueva es la que fija el contrato de esta rama.

## Riesgos residuales

- Doble cobro manual tras pérdida total de información (sin estado local, sin red y sin recordar la operación): se reduce con el aviso, el bloqueo por identidad y el acceso explícito a ventas recientes, pero no se elimina.
- Un 404 o un 5xx no distinguen «no se aplicó» de «se aplicó»; por diseño el cliente no libera la identidad.
- PREPARED no prueba ausencia de un checkout en vuelo (ver arriba).
- COMM-RECOVERY-2 (D6, continuidad por supervisores/administradores) no existe; no se inició.
- Riesgos fiscales (aceptación, firma, proveedor) fuera de alcance; DRAFT sigue siendo solo borrador local.
- Solo Chromium; sin lectores de pantalla ni dispositivos físicos; no es una auditoría WCAG integral.

## Hallazgos fuera de alcance

- **Posible BOLA/IDOR** en `GET /api/v1/cash-registers/{id}` (`CashRegisterController.java:52-55`, `CashRegisterApplicationService.java:119-123`): admite CAJERO y devuelve la caja por id sin comprobar propietario; la respuesta incluye información financiera y observaciones. Pendiente de validar la política de autorización y la severidad efectiva (no se acepta una clasificación BAJA-MEDIA). Fase independiente propuesta, no iniciada: **SEC-CASH-AUTHZ-1 — Cash Register Object-Level Authorization**, prioridad inmediatamente después de COMM-RECOVERY-1. COMM-RECOVERY-1 no amplía el impacto: el endpoint ya lo consumían `cash-register-page` y `sale-void-page` en la línea base; el candidato añade una lectura desde el POS solo del id de la caja original que devuelve el propio servidor para una operación propia, no ofrece ningún id elegible por el usuario, no añade rutas ni datos y solo usa `id` y `status` (no muestra importes ni observaciones). Si SEC-CASH-AUTHZ-1 acota el recurso, esa lectura falla de forma segura: no se afirma cierre y se conserva el flujo existente (prueba «a failed read»).
- `CURRENT_STATUS.md` conserva entradas desactualizadas de SEC-SESSION-1C («candidato en integración»; PR #92 ya integrado, `f25de32`).
- `successMessage` del POS se asigna pero la plantilla no lo muestra.
- Otros módulos (ajustes, transferencias, recepciones) siguen usando «No se pudo registrar…» ante errores inciertos; no se tocaron.
