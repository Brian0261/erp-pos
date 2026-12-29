# Endurecimiento del importador de productos (posterior a H-42)

Fecha: 2026-12-29. Base: `master` `2bbdc92452e16e8bc4de3c27201849af2774b7ff`. Rama: `fix/product-import-hardening`.
No acredita el importador para producción: faltan las validaciones sobre la versión que se despliegue.

## Defectos corregidos

| Antes | Ahora |
| --- | --- |
| Una fórmula se aceptaba con el resultado guardado en el archivo (incluso desactualizado; sin resultado guardado valía `0`, o sea precio cero o inactivo). | La fila se rechaza. La fórmula no se evalúa ni se usa su resultado. |
| Un error de Excel se leía como vacío (salvo en `active`); una fila solo con errores desaparecía del archivo. | La fila se rechaza y se informa la columna. |
| En celdas combinadas, las filas inferiores se leían vacías (en `active` equivalía a activo). | Las filas de datos afectadas se rechazan. |
| Un texto más largo que la columna abortaba toda la importación con «valor duplicado», dejando creadas las filas anteriores. | Rechazo por fila con el límite excedido; sin truncar. |
| Un SKU o código tomado por otro proceso durante el guardado abortaba toda la importación. | Se rechaza solo esa fila. |
| Tras una interrupción la pantalla decía que no se pudo confirmar, aunque podía haber productos creados. | Aviso de resultado incierto; no permite repetir sin volver a validar. |
| Los CSV podían contener texto que Excel ejecuta como fórmula. | Se antepone un apóstrofo, solo en el CSV. |

## Cambios de contrato

1. Las ocho columnas aceptan solo valores literales (sin fórmulas, errores ni celdas combinadas). Un encabezado con fórmula invalida la plantilla.
2. Límites por fila sobre el valor sin espacios exteriores: SKU 60, código de barras 50, nombre 180, descripción 500. Se cuentan como en el alta manual (un emoji cuenta doble).
3. Textos de error nuevos en la respuesta: `<columna> contains a formula | contains an Excel error | is part of merged cells` y `<Campo> exceeds N characters`. No cambian endpoints ni la forma de las respuestas.
4. La plantilla descargada trae SKU y código de barras con formato de texto.
5. Tras un resultado o una interrupción hay que volver a validar antes de confirmar otra vez.
6. Los CSV tienen encabezados en español.

Sin cambios: solo `.xlsx`, las ocho columnas, importación parcial, rechazo de SKU existentes, `active` vacío = activo, estados de H-42, precio 0 permitido, alta manual, sin movimientos de stock.

## Flujo del administrador

Seleccionar `.xlsx` → **Validar archivo** (no escribe) → revisar totales, inactivos, precio cero y errores → **Confirmar importación** → revisar creados y rechazados → descargar resultado → corregir el Excel original → volver a validar.

## Pruebas

| Requisito | Evidencia |
| --- | --- |
| Fórmulas (con y sin resultado guardado), errores y combinadas, en preview y confirmación por archivo | `ProductImportHardeningIntegrationTest`, `PoiProductImportWorkbookAdapterTest` |
| Límites exactos, excedidos, Unicode, espacios, opcionales vacíos; confirmación JSON | `ProductImportHardeningIntegrationTest` |
| Choque de SKU y de código durante el guardado (transacción retenida); dos confirmaciones simultáneas | `ProductImportHardeningIntegrationTest` |
| Solo `23505` de los dos índices del catálogo es rechazo de fila | `ProductImportApplicationServiceTest` |
| Fallo técnico o restricción no clasificada interrumpe y conserva lo ya creado | `ProductImportHardeningIntegrationTest` |
| Mensajes, contadores, envío único, rechazos, CSV seguro, resultado incierto (0, 409, 500, 502, 504) y 413 | `product-import-page.component.spec.ts` |

**Antes de corregir:** backend, 8 de las 10 pruebas iniciales fallaban (las otras 2 describen conducta que se conserva); frontend, 10 de 11 pruebas nuevas fallaban. La prueba de confirmaciones simultáneas se añadió después.

**Candidato final:** backend `clean verify` 1426/1426; frontend 1422/1422 (69 archivos) y build de producción correcto.

**Expectativas anteriores modificadas** por el contrato literal:

- `readsBooleanNumericTextAndFormulaStates` pasa a `readsBooleanNumericAndTextStates`; el caso de fórmula (antes `false`) pasa a `marksAFormulaInEveryColumnWithoutUsingItsCachedResult`.
- `keepsAnExcelErrorInActiveAsTextInsteadOfEmpty`: `NA()` y `1/0` muestran la fórmula, no el error guardado.
- `keepsReadingErrorsInOtherColumnsAsEmpty` pasa a `marksAnErrorInAnyOtherColumnInsteadOfReadingItAsEmpty`.
- `shouldPersistTheStateShownInPreviewForAMixedFile`: el motivo pasa de `active is invalid` a `active contains an Excel error`; lo persistido no cambia.

**Revisión visual local** (datos sintéticos, base desechable): 9 filas, 4 creadas y 5 rechazadas; código `000123` conservado, precio 0 e inactivo guardados, 0 movimientos de stock; sin desborde de página a 375 px.

**Compatibilidad con PR #109** (`f097f74`, simulada sin tocar su rama): fusión sin conflictos; 84/84 pruebas del importador con Spring Boot 4.2.1. La pantalla no se probó con Angular 22 (dependencias no disponibles sin red).

## Rendimiento local

Datos sintéticos, petición en proceso (sin Nginx), PostgreSQL en Docker Desktop de esta estación. No representa al VPS.

| Filas | Archivo KiB | Lectura ms | Validar s | Consultas | Confirmar s | Sentencias | Reimportar (todo rechazado) s |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 7 | 26 | 0,5 | 202 | 1,6 | 902 | 0,5 |
| 500 | 23 | 50 | 1,9 | 1 002 | 5,7 | 4 502 | 1,3 |
| 1 000 | 44 | 116 | 2,8 | 2 002 | 9,6 | 9 002 | 2,4 |
| 2 000 | 82 | 134 | 5,6 | 4 002 | 20,6 | 18 002 | 5,9 |
| 5 815 | 230 | 264 | 19,7 | 11 632 | 64,3 | 52 337 | 20,2 |

- El catálogo crecía entre tamaños (9 465 productos al final). Pico de memoria del proceso de prueba: 84–321 MiB.
- Hay consultas por fila (2 al validar, 9 sentencias al confirmar).
- `existsBySkuIgnoreCase` genera `upper(sku)`, que no usa el índice único sobre `lower(sku)`: recorre la tabla en cada fila. En una copia desechable, consultar con `lower(sku)` dio 11,0 s al validar y 46,2 s al confirmar 5 815 filas. **No aplicado**: es una optimización no autorizada y afecta al alta manual.
- Nginx: `client_max_body_size` (1 MiB por defecto) limita todo el cuerpo de la petición. `proxy_read_timeout` (60 s) es el intervalo entre lecturas, no la duración total; como este endpoint no envía nada hasta terminar, en la práctica acota el proceso (razonamiento sobre el código, no probado). Confirmar 5 815 filas superó ese tiempo en local.

## Riesgos residuales

- La confirmación JSON (`/confirm`, sin uso en la pantalla) valida valores, no celdas: un cliente que reenvíe filas de la vista previa ignorando sus errores podría crear una fila rechazada en el archivo.
- En las columnas de texto de la plantilla, Excel guarda `=...` como texto literal y se importaría tal cual; se ve en la vista previa.
- Un identificador guardado como número ya perdió sus ceros iniciales, y con 16 o más dígitos también precisión; no se reconstruyen. Propuesta aparte, no aplicada: rechazar identificadores numéricos de 16 o más dígitos.
- La unicidad de SKU y código evita duplicados al reintentar, pero no es idempotencia completa: un SKU modificado crea otro producto.
- Salir de la pantalla durante la confirmación pierde la respuesta; el servidor puede continuar.
- Un fallo no clasificado a mitad de importación no detalla filas: hay que volver a validar.
- El alta manual simultánea de un mismo SKU mantiene su mensaje genérico 409.

## Preparación del catálogo real

1. Partir de la plantilla descargada y pegar **solo valores**; sin fórmulas ni celdas combinadas.
2. SKU y código de barras como texto antes de pegar; revisar una muestra contra la etiqueta.
3. Crear y activar antes las categorías y unidades. Precio como número con máximo 2 decimales.
4. Cargar por lotes; provisionalmente 1 000 a 2 000 filas (10–21 s locales). El tamaño definitivo se fija tras medir en el VPS.
5. Guardar el archivo y el CSV de resultado de cada lote y cuadrar creados contra el origen.

## Pendiente en el VPS

Validar y confirmar lotes sintéticos a través del Nginx real (tiempos, memoria, 413 y 504); abrir la plantilla en Excel y comprobar el formato de texto; verificar que la versión desplegada contiene H-42 y este lote.
