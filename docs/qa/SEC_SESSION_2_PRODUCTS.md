# Eliminación de un producto sin historial

Decisión D6 de SEC-SESSION-2, integrada por PR #102 (cff0e44238ce424c9bd97dc446e59ed981ed885f). Inspección inicial sobre 9806024c. Las rutas Java parten de `backend/src/main/java/com/erppos/backend/erp`. Las migraciones están en `backend/src/main/resources/db/migration`.

## Dependencias examinadas

| Dependencia y evidencia | Relación y efecto | Bloqueo | Exclusión concurrente |
| --- | --- | --- | --- |
| Alta, edición e importación, `catalog/application/service/ProductApplicationService.java:40–60,96–143` y `ProductImportApplicationService.java:118` | Solo se guarda el maestro. No nace un saldo ni un evento de outbox automático. Precio y códigos pertenecen a la fila. | La mera alta, edición, desactivación o reactivación no bloquean. | Lock del producto, revisión de la fila y unicidad. |
| V3:23–48 y `catalog/infrastructure/persistence/ProductEntity.java:7–37` | ID generado, FK salientes hacia categoría y unidad, sin cascada JPA. | No se tocan padres. | DELETE únicamente por PK verificada. |
| V5:15–73 | stock_balances, inventory_movements, stock_transfer_items. Incluye ajustes, entradas, salidas y reversiones registradas. | Cualquier fila, incluso saldo cero. | FOR UPDATE del padre y FK restrictivas. |
| V8:36–78 | purchase_order_items y purchase_receipt_items. | Cualquier línea, incluso orden cancelada. | Igual. |
| V9:57–79 y V29 | sale_items con snapshots y pagos por venta. | Cualquier línea, incluida venta anulada. | Igual. |
| V10:31–37 | quote_items, cotizaciones y conversiones. | Cualquier línea. | Igual. |
| V11:72–79 | electronic_document_items y comprobantes. | Cualquier línea. | Igual. |
| V17:30–112 y V19:21 | Perfil online con SEO, precios, imágenes y variantes dependientes. | Todo perfil, incluso sin publicar. Sin llamadas a almacenamiento externo. | FK al producto. |
| V27, V28 y `sales/infrastructure/persistence/SaleOperationRecoveryAdapter.java:44–58` | El snapshot de preparación desaparece al cancelar o completar. El hash no permite reconstruir IDs. | Referencia en V32 o cualquier operación sin conjunto acreditable. | Preparación con KEY SHARE ordenado y registro conjunto. Eliminación con FOR UPDATE y lectura posterior. |
| V12:1–18 e `integrations/application/service/OutboxEventApplicationService.java:34` | Outbox genérico con datos de texto, sin FK. No hay productor automático de eventos de producto en el recorrido de alta. | Las referencias y payloads ambiguos exigen conservación. | Estabilizar las escrituras durante la decisión final. |
| `frontend/src/app/features/sales/utils/cart-revalidation.ts:13–16` | El carrito se revalida por productId. Las búsquedas por código sirven para nuevas selecciones. | Un ID eliminado debe seguir ausente. | No reasignar IDs. El checkout comprueba producto e identidad. |

No se encontró tabla autónoma de devoluciones ni otra tabla de precios comerciales de catálogo. Las reversiones verificables quedan cubiertas por sus ventas y movimientos. No se pretende demostrar lo ocurrido fuera del registro de InkToy.

## Política operativa

La ausencia de stock no acredita ausencia de uso. Ante falta de evidencia se preserva el registro. Desactivar permite conservar el historial. La purga de fixtures no es una operación de catálogo.

## Guía para administración

1. Para corregir nombre, unidad, precio o código, edita el producto. Para retirarlo de uso conserva la fila con **Desactivar producto**. Si vuelve a usarse, edita el estado para reactivarlo.
2. Reserva **Eliminar definitivamente** para un alta errónea o un duplicado sin uso acreditado. Un producto activo también puede ser elegible. Revisa nombre, SKU y estado antes de confirmar con tu contraseña. Cancelar conserva el maestro.
3. Si hay ventas, cotizaciones, compras, movimientos, documentos, registros online u otras dependencias, conserva el historial. Una venta anulada y un movimiento compensado siguen siendo información comercial. La alternativa de desactivación abre su propia confirmación y solo se ofrece si el producto sigue activo.
4. Si hay una incidencia de red, conserva la referencia y utiliza **Verificar eliminación** en la misma pestaña. Si falta evidencia, evita repetir la operación y solicita conciliación por el actor y la referencia. La ausencia del producto o del comprobante por sí sola no atribuye la eliminación.
5. La purga de fixtures existe únicamente en el arnés sintético. Nunca se usa para habilitar la eliminación de un producto.

## Contrato e integridad

ADMIN consulta un único ID al abrir la acción. El servidor devuelve ID, SKU, nombre, estado, revisión, elegibilidad y códigos cerrados. Para confirmar exige actionId, currentPassword y expectedRevision en JSON. La revisión es SHA-256 de la fila PostgreSQL en JSONB y su xmin. Incluye el ID, detecta una reescritura aunque se restaure el mismo nombre y evita depender del reloj. Un cambio de representación puede invalidar prudentemente una revisión. No se usa xmin como identidad permanente ni como credencial.

La decisión final está en `ProductDeletionService.java:30–41` y `JdbcProductDeletionAdapter.java:17–65`. El servidor relee el producto con FOR UPDATE, estabiliza la outbox con SHARE NOWAIT y consulta las dependencias en una sentencia posterior. Las FK hacen esperar a los escritores concurrentes. Una FK no validada o con acción destructiva invalida la operación. La única eliminación permitida es por ID con RETURNING exacto. La escritura del evento PRODUCT_DELETED y los cambios se confirman juntos.

Para una preparación, `SaleOperationApplicationService.java:63–94` conserva la coordinación de operación y caja. `SaleOperationRecoveryAdapter.java:44–65` toma FOR KEY SHARE en orden de ID, exige el conjunto completo y persiste operación y referencias en la misma transacción. Si el borrado ganó, se rechaza el ID ausente. Si la preparación ganó, la revisión posterior ve la referencia. Cancelar, completar, perder un snapshot o redactar un resultado sintético no elimina esas referencias.

V32 reconstruye ventas terminadas por sus partidas y preparaciones v1 con identificador de operación coincidente y conjunto completo de números positivos distintos dentro del rango admitido. Nunca se infieren productos del hash, nombre, SKU, barcode ni importes. Un tombstone, una cancelación histórica sin evidencia o un snapshot incompleto dejan la operación sin conjunto acreditado. **Una sola operación así bloquea la eliminación definitiva en todo el catálogo**. También bloquean las integraciones que no se pueden atribuir de forma fiable. No se permite completar a mano con referencias supuestas ni borrar operaciones para desbloquear el catálogo.

Tras un borrado válido las restricciones de unicidad permiten reutilizar el SKU y el barcode liberados en un alta nueva. El ID generado es otro. No se reinician secuencias ni se reasignan IDs. Un carrito anterior, un reintento durable o una referencia externa no deben resolverse buscando el código sustituto. Si existe una integración fuera del registro verificable de InkToy, conservar el producto hasta aclarar la dependencia.

## Controles de QA

En PostgreSQL sintético se comparan huellas de todas las filas de ventas, líneas, pagos, compras y recepciones, cotizaciones, existencias y movimientos, transferencias, documentos, operaciones y relaciones durables y todos los productos distintos del objetivo. El caso positivo comprueba además identidad de la nueva alta y comprobante tras pérdida de respuesta. Las carreras esperan bloqueos observables en PostgreSQL mediante conexiones independientes. Ver [matriz QA](SEC_SESSION_2_QA.md).


## Evidencia de integración

La [CI posmerge](https://github.com/Brian0261/erp-pos/actions/runs/49601996116) ejecutó las 27 pruebas de eliminación con éxito. La política conservadora ante históricos irreconstruibles y la estabilización de outbox siguen vigentes. Antes del despliegue se requiere diagnóstico de solo lectura autorizado y medición preproductiva de backfill y contención.
