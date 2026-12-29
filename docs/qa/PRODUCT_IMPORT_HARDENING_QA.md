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
| Tras una interrupción la pantalla decía que no se pudo confirmar, aunque podía haber productos creados. | Aviso de resultado incierto que sobrevive a validar otro archivo, navegar y recargar (ver «Resultado incierto»). |
| Los CSV podían contener texto que Excel ejecuta como fórmula, también partiendo una celda con «;». | Protección común a los dos CSV (ver «CSV de consulta»). |
| Una fecha, hora o porcentaje se importaba como el número que Excel guarda: «12-5» como precio valía más de 46 000. | La fila se rechaza y se informa la columna. |
| Un «=...» escrito en SKU o código de barras (columnas de texto) se importaba literal. | La fila se rechaza. |
| Un `.xlsx` con dos entradas ZIP del mismo nombre se aceptaba (CVE-2025-31672). | Apache POI 5.5.1 lo rechaza; respuesta 400. |

## Cambios de contrato

1. Las ocho columnas aceptan solo valores literales (sin fórmulas, errores ni celdas combinadas). Un encabezado con fórmula invalida la plantilla.
2. Límites por fila sobre el valor sin espacios exteriores: SKU 60, código de barras 50, nombre 180, descripción 500. Se cuentan como en el alta manual (un emoji cuenta doble).
3. Textos de error nuevos en la respuesta: `<columna> contains a formula | contains an Excel error | is part of merged cells` y `<Campo> exceeds N characters`. No cambian endpoints ni la forma de las respuestas.
4. La plantilla descargada trae SKU y código de barras con formato de texto.
5. Tras un resultado hay que volver a validar antes de confirmar otra vez. Tras una interrupción, además, una persona debe declarar que revisó el catálogo.
6. Los CSV tienen encabezados en español; saltos de línea y tabulaciones salen como un espacio.
7. Ninguna columna admite números con formato de fecha, hora o porcentaje. El texto que solo parece una fecha sí se admite.
8. SKU y código de barras no pueden empezar con «=» (ignorando espacios). El alta manual no cambia.
9. Textos de error nuevos: `<columna> has a date or time format | has a percentage format`, `SKU | Barcode must not start with =`.
10. La pantalla advierte que solo se importa la primera hoja (aunque esté oculta) y sus ocho columnas.

Sin cambios: solo `.xlsx`, las ocho columnas, importación parcial, rechazo de SKU existentes, `active` vacío = activo, estados de H-42, precio 0 permitido, alta manual, sin movimientos de stock.

## Flujo del administrador

Seleccionar `.xlsx` → **Validar archivo** (no escribe) → revisar totales, inactivos, precio cero y errores → **Confirmar importación** → revisar creados y rechazados → descargar resultado → corregir el Excel original → volver a validar.

## Resultado incierto

El servidor no ofrece consultar si una importación terminó: no hay identificador de operación ni endpoint de estado. Una validación posterior o el paso del tiempo no lo prueban. Por eso:

- Antes de enviar, el navegador guarda una marca (archivo y hora). La retiran solo una respuesta mostrada al usuario o un rechazo anterior al procesamiento (400, 401, 403, 413, o petición que no llegó a salir).
- Con la marca presente, «Confirmar importación» queda bloqueado, aunque se elija otro archivo, se valide, se navegue, se recargue o se use otra pestaña del mismo navegador. No hay reintentos automáticos.
- Para continuar: revisar en Productos qué se creó, opcionalmente validar el mismo archivo y pulsar «Ya revisé el catálogo», que pide una segunda confirmación y obliga a validar de nuevo.
- Límites: la marca vive en un navegador (otro equipo, otro navegador o borrar datos no la ven) y la declaración es humana. La unicidad de SKU y código evita duplicados exactos, pero no es idempotencia.

## CSV de consulta

Cada valor se entrecomilla y duplica sus comillas; los controles se sustituyen por un espacio; se antepone un apóstrofo si el primer carácter visible es `= + - @` o su variante de ancho completo, y después de cada «;» seguido de un inicio así. Los datos guardados no cambian.

Comprobado con archivos sintéticos en Excel 16 de Windows, abriendo con separador «,» y «;», y tras guardar y reabrir:

| Archivo | Con «,» | Con «;» | Tras guardar |
| --- | ---: | ---: | ---: |
| Sin protección (control) | 3 fórmulas | 3 fórmulas | 0 (quedan los resultados) |
| Versión anterior de este PR (`27f75e3`) | 0 | 3 fórmulas | 0 |
| Versión corregida | 0 | 0 | 0 |

No es una protección universal (OWASP, «CSV Injection»): Excel puede quitar comillas o apóstrofos al volver a guardar, y no se probaron LibreOffice, Google Sheets ni otras versiones de Excel. El CSV es para consultar, no para reimportar.

## Apache POI

`poi-ooxml` 5.2.5 → 5.5.1 (última 5.x; 6.0.x es una versión mayor reciente con cambios de comportamiento). Transitivas que cambian: `commons-compress` 1.25.0 → 1.28.0 (corrige CVE-2024-25710 y CVE-2024-26308), `commons-io` 2.15.0 → 2.21.0, `commons-collections4` 4.4 → 4.5.0, `xmlbeans` 5.2.0 → 5.3.0, y entra `commons-lang3`, fijado en 3.18.0 porque Spring Boot 3.5 gestiona 3.17.0 (CVE-2025-48924). OSV no registra avisos para las versiones resultantes (consultado el 2026-12-29).

## Pruebas

| Requisito | Evidencia |
| --- | --- |
| Fórmulas (con y sin resultado guardado), errores y combinadas, en preview y confirmación por archivo | `ProductImportHardeningIntegrationTest`, `PoiProductImportWorkbookAdapterTest` |
| Límites exactos, excedidos, Unicode, espacios, opcionales vacíos; confirmación JSON | `ProductImportHardeningIntegrationTest` |
| Choque de SKU y de código durante el guardado (transacción retenida); dos confirmaciones simultáneas | `ProductImportHardeningIntegrationTest` |
| Solo `23505` de los dos índices del catálogo es rechazo de fila | `ProductImportApplicationServiceTest` |
| Fallo técnico o restricción no clasificada interrumpe y conserva lo ya creado | `ProductImportHardeningIntegrationTest` |
| Mensajes, contadores, envío único, rechazos y 413 | `product-import-page.component.spec.ts` |
| Resultado incierto (0, 409, 500, 502, 504), recarga, navegación, otra pestaña, respuesta atrasada | `product-import-page.component.spec.ts` |
| CSV con separadores, comillas, saltos, controles y ancho completo, incluidas combinaciones de hasta 4 caracteres | `csv-export.spec.ts` |
| Formatos de fecha, hora, porcentaje y formatos legítimos; entradas ZIP duplicadas | `PoiProductImportWorkbookAdapterTest` |
| `commons-lang3` no puede quedar fuera del JAR | `PoiRuntimeDependencyGuardTest` |

**Antes de corregir:** backend, 8 de las 10 pruebas iniciales fallaban (las otras 2 describen conducta que se conserva); frontend, 10 de 11 pruebas nuevas fallaban. La prueba de confirmaciones simultáneas se añadió después.

**Candidato final:** backend 1461/1461; frontend 1460/1460 (70 archivos) y build de producción correcto.

**Expectativas anteriores modificadas** por el contrato literal:

- `readsBooleanNumericTextAndFormulaStates` pasa a `readsBooleanNumericAndTextStates`; el caso de fórmula (antes `false`) pasa a `marksAFormulaInEveryColumnWithoutUsingItsCachedResult`.
- `keepsAnExcelErrorInActiveAsTextInsteadOfEmpty`: `NA()` y `1/0` muestran la fórmula, no el error guardado.
- `keepsReadingErrorsInOtherColumnsAsEmpty` pasa a `marksAnErrorInAnyOtherColumnInsteadOfReadingItAsEmpty`.
- `shouldPersistTheStateShownInPreviewForAMixedFile`: el motivo pasa de `active is invalid` a `active contains an Excel error`; lo persistido no cambia.

**Antes de la segunda ronda de correcciones:** fallaban 11 de las pruebas de resultado incierto, 19 de 30 de CSV, 15 de formatos e identificadores y 4 de entradas duplicadas.

**Archivo editado con Excel 16** a partir de la plantilla generada con POI 5.5.1: «12-5», «1/2», «10:30» y «50%» se rechazan; «000123» se conserva.

**Revisión visual local** (datos sintéticos, base desechable): 9 filas, 4 creadas y 5 rechazadas; código `000123` conservado, precio 0 e inactivo guardados, 0 movimientos de stock; sin desborde de página a 375 px.

**Recarga a mitad de importación** (navegador, 1 000 filas sintéticas): aparece el aviso y la confirmación queda bloqueada mientras el servidor sigue creando (335, 664 y al final 1 000 productos, sin duplicados). Tras declarar la revisión y validar de nuevo, las 1 000 filas figuran como existentes.

**Compatibilidad con PR #109** (`f097f74`, simulada sin tocar su rama): un conflicto en las propiedades de `backend/pom.xml` y un paso obligatorio. Al integrar:

1. Quedarse con las propiedades de #109 y retirar `commons-lang3.version` (Spring Boot 4.2.1 ya gestiona 3.21.0).
2. Eliminar el bloque `commons-lang3` con `scope` test. Si permanece, el JAR se empaqueta sin la librería y leer cualquier Excel falla con `NoClassDefFoundError`; las pruebas no lo notarían sin `PoiRuntimeDependencyGuardTest`.

Resuelto así: 119/119 pruebas del importador con Spring Boot 4.2.1 y `commons-lang3` 3.21.0 dentro del JAR. La pantalla no se probó con Angular 22: sus dependencias no están instaladas y no se descargaron.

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
- `existsBySkuIgnoreCase` genera `upper(sku)`, que no usa el índice único sobre `lower(sku)`: recorre la tabla en cada fila. En una copia desechable, consultar con `lower(sku)` dio 11,0 s al validar y 46,2 s al confirmar 5 815 filas. **No aplicado**: es una optimización no autorizada y afecta al alta manual. No bloquea un piloto con lotes de hasta 1 000 filas.
- Nginx: `client_max_body_size` (1 MiB por defecto) limita todo el cuerpo de la petición. `proxy_read_timeout` (60 s) es el intervalo entre lecturas, no la duración total; como este endpoint no envía nada hasta terminar, en la práctica acota el proceso (razonamiento sobre el código, no probado). Confirmar 5 815 filas superó ese tiempo en local.

## Riesgos residuales

- La confirmación JSON (`/confirm`, sin uso en la pantalla) valida valores, no celdas: un cliente que reenvíe filas de la vista previa ignorando sus errores podría crear una fila rechazada en el archivo.
- Un número con formato de relleno (`000000`) se muestra con ceros que no están guardados: se importa sin ellos.
- Las columnas posteriores a la H y las hojas posteriores a la primera se ignoran sin aviso por fila.
- Las fórmulas de tabla de datos de Excel no se detectaban como fórmula con POI 5.2.5; no se volvió a comprobar con 5.5.1.
- Un archivo protegido con contraseña o un `.xls` renombrado responde 500 en lugar de 400.
- La exportación CSV de perfiles online (ecommerce) no protege fórmulas; fuera de este alcance.
- Un identificador guardado como número ya perdió sus ceros iniciales, y con 16 o más dígitos también precisión; no se reconstruyen. Propuesta aparte, no aplicada: rechazar identificadores numéricos de 16 o más dígitos.
- La unicidad de SKU y código evita duplicados al reintentar, pero no es idempotencia completa: un SKU modificado crea otro producto.
- Salir de la pantalla durante la confirmación pierde la respuesta; el servidor puede continuar y queda el aviso de resultado incierto.
- Un fallo no clasificado a mitad de importación no detalla filas: hay que volver a validar.
- El alta manual simultánea de un mismo SKU mantiene su mensaje genérico 409.

## Preparación del catálogo real

1. Partir de la plantilla descargada y pegar **solo valores**; sin fórmulas ni celdas combinadas, y sin formatos de fecha, hora o porcentaje. Redondear a 2 decimales los precios calculados antes de pegarlos.
2. SKU y código de barras como texto antes de pegar; revisar una muestra contra la etiqueta.
3. Crear y activar antes las categorías y unidades. Precio como número con máximo 2 decimales.
4. Cargar por lotes de **hasta 1 000 filas** (10 s de confirmación en local) hasta disponer de mediciones en el VPS.
5. Guardar el archivo y el CSV de resultado de cada lote y cuadrar creados contra el origen.

## Pendiente en el VPS

Validar y confirmar lotes sintéticos a través del Nginx real (tiempos, memoria, 413 y 504, y el aviso de resultado incierto); verificar que la versión desplegada contiene H-42 y este lote, con POI 5.5.1 y `commons-lang3` dentro del JAR.
