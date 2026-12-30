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
| Un archivo con contraseña, un `.xls` renombrado o un contenido ajeno daban error 500 (y al confirmar dejaban el aviso de resultado incierto). | Respuesta 400 y mensaje en español. |

## Cambios de contrato

1. Las ocho columnas aceptan solo valores literales (sin fórmulas, errores ni celdas combinadas). Un encabezado con fórmula invalida la plantilla.
2. Límites por fila sobre el valor sin espacios exteriores: SKU 60, código de barras 50, nombre 180, descripción 500. Se cuentan como en el alta manual (un emoji cuenta doble).
3. Textos de error nuevos en la respuesta: `<columna> contains a formula | contains an Excel error | is part of merged cells` y `<Campo> exceeds N characters`. No cambian endpoints ni la forma de las respuestas.
4. La plantilla descargada trae SKU y código de barras con formato de texto.
5. Tras un resultado hay que volver a validar antes de confirmar otra vez. Tras una interrupción, además, una persona debe autorizar expresamente otra importación (ver «Procedimiento de carga»).
6. Los CSV tienen encabezados en español; saltos de línea y tabulaciones salen como un espacio.
7. Ninguna columna admite números cuyo formato de celda sea de fecha, hora o porcentaje; el texto fijo del formato («S/ », « de ») no cuenta. El texto que solo parece una fecha sí se admite.
8. SKU y código de barras no pueden empezar con «=» (ignorando espacios). El alta manual no cambia.
9. Textos de error nuevos: `<columna> has a date or time format | has a percentage format`, `SKU | Barcode must not start with =`.
10. Solo se leen la primera hoja (aunque esté oculta) y sus ocho columnas; la pantalla advierte lo de la primera hoja.
11. Un archivo con contraseña, un `.xls` renombrado o un contenido ajeno responde 400 `Invalid .xlsx file`.

Sin cambios: solo `.xlsx`, las ocho columnas, importación parcial, rechazo de SKU existentes, `active` vacío = activo, estados de H-42, precio 0 permitido, alta manual, sin movimientos de stock.

## Flujo del administrador

Seleccionar `.xlsx` → **Validar archivo** (no escribe) → revisar totales, inactivos, precio cero y errores → **Confirmar importación** → revisar creados y rechazados → descargar resultado → corregir el Excel original → volver a validar.

## Resultado incierto

El servidor no permite consultar si una importación terminó: no hay identificador de operación, endpoint de estado ni registro de fin. Una validación posterior, un total que ya no cambia o el paso del tiempo no lo prueban. La pantalla:

- Guarda en el navegador, antes de enviar, una marca (archivo y hora). La retiran solo una respuesta mostrada al usuario o un rechazo anterior al procesamiento (400, 401, 403, 413, o petición que no llegó a salir).
- Con la marca presente bloquea «Confirmar importación», aunque se elija otro archivo, se valide, se navegue, se recargue o se use otra pestaña. No hay reintentos automáticos.
- Comprobar y anotar la marca, y darla por resuelta, ocurren dentro de un Web Lock común a las pestañas (`inktoy.catalog.import-turn`). Quien envía lo conserva hasta que su petición termina: otra pestaña no puede enviar ni dar por resuelta la marca. Si no hay Web Locks, o la marca no se puede leer y guardar, no se envía nada.
- «Permitir una nueva importación» pide una segunda confirmación y obliga a validar de nuevo, también en las demás pestañas.
- Alcance: pestañas y ventanas de un mismo perfil de navegador y origen, en contexto seguro (HTTPS o localhost). No cubre otro perfil, navegador o equipo, el borrado de datos ni una llamada directa a la API.
- Límites: el servidor no coordina ni deduplica envíos, así que **no es idempotencia distribuida**; la unicidad de SKU y código solo evita duplicados exactos. Cerrar o recargar la pestaña libera el turno, pero la marca permanece y sigue bloqueando. La norma no garantiza que una escritura de `localStorage` se vea al instante en otra pestaña; el turno abarca toda la petición, así que quien lo obtiene después lee una marca escrita antes de ella. La declaración de revisión es humana.

## Procedimiento de carga (un solo responsable)

**Antes de cargar**

1. Una persona, un equipo y un navegador. Mientras dure la carga, nadie más importa ni edita los productos del lote.
2. Respaldo de la base verificado.
3. Lotes de hasta 1 000 filas. Conservar cada archivo sin cambios y anotar el total de Productos antes de confirmar.

**Si no aparece el resultado** (aviso, corte, error 504 o recarga): no volver a importar ni borrar los datos del navegador.

| Paso | Qué hacer | Qué demuestra |
| --- | --- | --- |
| 1. Revisar | Buscar en Productos lo creado y comparar el total con el anotado. | Lo creado hasta ahora; no que haya terminado. |
| 2. Reconciliar | Validar el archivo original sin cambiarlo. «El SKU ya existe» = está en el catálogo; fila válida = falta. | Qué falta; no que haya terminado. |
| 3. Confirmar el fin | Si no falta ninguna fila, ese envío ya no puede crear nada. Si faltan, quien administra el servidor reinicia el backend, comprueba que el proceso nuevo arrancó después del envío (en la misma zona horaria: la pantalla muestra la hora del equipo y el servidor suele registrar en UTC) y se repite el paso 2. | Que la operación anterior no sigue en curso. |
| 4. Autorizar | «Permitir una nueva importación», validar el original y confirmar: las existentes se rechazan y se crean las que faltan. | — |
| 5. Cuadrar | Total final = total anotado + filas válidas de la primera validación. | Que el lote quedó completo. |

**Condición antes de la carga real:** definir en PREPROD cómo se reinicia el backend y cómo se comprueba su hora de arranque, y ensayarlo. El paso 3 supone una sola instancia del backend.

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

`poi-ooxml` 5.2.5 → 5.5.1 (última 5.x; 6.0.x es una versión mayor reciente con cambios de comportamiento). Transitivas que cambian: `commons-compress` 1.25.0 → 1.28.0 (corrige CVE-2024-25710 y CVE-2024-26308), `commons-io` 2.15.0 → 2.21.0, `commons-collections4` 4.4 → 4.5.0, `xmlbeans` 5.2.0 → 5.3.0, y entra `commons-lang3`, fijado en 3.18.0 porque Spring Boot 3.5 gestiona 3.17.0 (CVE-2025-48924). `commons-codec` queda en 1.18.0, la versión que gestiona Spring Boot, anterior a la que declara POI; las pruebas no mostraron fallos. Contenido del JAR de esta rama: `poi`, `poi-ooxml` y `poi-ooxml-lite` 5.5.1, `commons-compress` 1.28.0 y `commons-lang3` 3.18.0. OSV no registra avisos para las versiones resultantes (consultado el 2026-12-29).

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
| Dos pestañas a la vez, turno retenido, almacenamiento o coordinación no disponibles, cambio de sesión o cierre antes de enviar | `product-import-page.component.spec.ts` |
| CSV con separadores, comillas, saltos, controles y ancho completo, incluidas combinaciones de hasta 4 caracteres | `csv-export.spec.ts` |
| Formatos de fecha, hora, porcentaje y formatos legítimos; entradas ZIP duplicadas | `PoiProductImportWorkbookAdapterTest` |
| Archivos ilegibles (contraseña, `.xls`, texto, zip ajeno, truncado): 400 | `PoiProductImportWorkbookAdapterTest`, `ProductImportHardeningIntegrationTest` |
| `commons-lang3` no puede quedar fuera del JAR | `PoiRuntimeDependencyGuardTest` |

**Antes de corregir:** backend, 8 de las 10 pruebas iniciales fallaban (las otras 2 describen conducta que se conserva); frontend, 10 de 11 pruebas nuevas fallaban. La prueba de confirmaciones simultáneas se añadió después.

**Candidato final:** backend 1472/1472 antes de las correcciones de archivos ilegibles y 136/136 pruebas focalizadas después; frontend 1474/1474 (70 archivos) y build de producción correcto. Suite e2e focal completa 264/264, que la CI no ejecuta entera (la CI corre `e2e:focal:critical`); incluye el 409 del importador como resultado incierto. La suite completa de backend sobre el contenido final la ejecuta la CI.

**Prueba de caja (procedencia H-41, commit `5facb61`):** la CI de `f5030be` falló en `historicalClosedCashKeepsUnknownAuthorshipAndIsNotCloseableAgain`, que buscaba una caja antigua solo en la primera página. Ahora recorre todas. Con 150 cajas cerradas más recientes falla sin el cambio y pasa con él; clase 12/12 en PostgreSQL 18.3 local desechable (la CI usa 16). Solo cambia la prueba.

**Expectativas anteriores modificadas** por el contrato literal:

- `readsBooleanNumericTextAndFormulaStates` pasa a `readsBooleanNumericAndTextStates`; el caso de fórmula (antes `false`) pasa a `marksAFormulaInEveryColumnWithoutUsingItsCachedResult`.
- `keepsAnExcelErrorInActiveAsTextInsteadOfEmpty`: `NA()` y `1/0` muestran la fórmula, no el error guardado.
- `keepsReadingErrorsInOtherColumnsAsEmpty` pasa a `marksAnErrorInAnyOtherColumnInsteadOfReadingItAsEmpty`.
- `shouldPersistTheStateShownInPreviewForAMixedFile`: el motivo pasa de `active is invalid` a `active contains an Excel error`; lo persistido no cambia.

**Antes de la segunda ronda de correcciones:** fallaban 11 de las pruebas de resultado incierto, 19 de 30 de CSV, 15 de formatos e identificadores y 4 de entradas duplicadas. La revisión independiente halló después formatos de fecha con texto fijo que se aceptaban, formatos en soles sin decimales que se rechazaban, un error 500 en libros sin estilos y una vista previa que seguía confirmable tras resolver la marca en otra pestaña: 8 pruebas del adaptador y 1 de la pantalla fallaban. En el cierre, 4 de 5 archivos ilegibles daban 500. La revisión de Codex halló después que dos pestañas podían anotar a la vez y que la segunda borraba la marca de la primera: la prueba con dos pestañas terminaba sin marca.

**Archivo editado con Excel 16** a partir de la plantilla generada con POI 5.5.1: «12-5», «1/2», «10:30» y «50%» se rechazan; «000123» se conserva.

**Revisión visual local** (datos sintéticos, base desechable): 9 filas, 4 creadas y 5 rechazadas; código `000123` conservado, precio 0 e inactivo guardados, 0 movimientos de stock; sin desborde de página a 375 px.

**Recarga a mitad de importación** (navegador, 1 000 filas sintéticas): aparece el aviso y la confirmación queda bloqueada mientras el servidor sigue creando (335, 664 y al final 1 000 productos, sin duplicados). Tras liberar el bloqueo y validar de nuevo, las 1 000 filas figuran como existentes.

## Integración con PR #109

Simulada sin tocar su rama (`f097f74`): un conflicto en las propiedades de `backend/pom.xml` y un paso obligatorio.

1. Resolver el conflicto conservando las propiedades de #109, sin `commons-lang3.version` (Spring Boot 4.2.1 gestiona 3.21.0).
2. Eliminar el bloque completo `org.apache.commons:commons-lang3` con `<scope>test</scope>` y su comentario. Si permanece, el JAR se empaqueta sin la librería y leer cualquier Excel falla con `NoClassDefFoundError`.
3. Empaquetar y revisar el JAR (Git Bash):

```bash
cd backend
./mvnw -DskipTests clean package
unzip -l target/backend-0.0.1-SNAPSHOT.jar | grep -E 'BOOT-INF/lib/(poi|commons-compress|commons-lang3)'
```

4. Repetir la comprobación sobre lo que se despliega: #109 compila el JAR dentro de la imagen (`backend/Dockerfile`), así que se extrae de la imagen del release, sin ejecutarla:

```bash
docker create --name inktoy-jar-check <imagen-del-release>
docker cp inktoy-jar-check:/opt/app/app.jar app-release.jar
docker rm inktoy-jar-check
unzip -l app-release.jar | grep -E 'BOOT-INF/lib/(poi|commons-compress|commons-lang3)'
rm app-release.jar
```

En ambos casos debe listar `poi`, `poi-ooxml` y `poi-ooxml-lite` 5.5.1, `commons-compress` 1.28.0 y `commons-lang3` 3.21.0. Si falta `commons-lang3`, no desplegar.

5. Ejecutar `PoiRuntimeDependencyGuardTest` y las pruebas del importador; desplegado, validar un archivo sintético de una fila.
6. Probar la pantalla con Angular 22.

La simulación, previa a las correcciones finales, dio 119/119 pruebas del importador en Spring Boot 4.2.1. Angular 22 no se probó.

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
- No hay consulta de estado: confirmar el fin de un envío con filas pendientes exige reiniciar el backend.
- Un libro dañado a mano dentro de una celda todavía puede responder 500.
- Con dos pestañas, permitir otra importación desde la que muestra un resultado deja sin nombres su CSV.
- La exportación CSV de perfiles online (ecommerce) no protege fórmulas; fuera de este alcance.
- Un identificador guardado como número ya perdió sus ceros iniciales, y con 16 o más dígitos también precisión; no se reconstruyen. Propuesta aparte, no aplicada: rechazar identificadores numéricos de 16 o más dígitos.
- La unicidad de SKU y código evita duplicados al reintentar, pero no es idempotencia completa: un SKU modificado crea otro producto.
- Salir de la pantalla durante la confirmación pierde la respuesta; el servidor puede continuar y queda el aviso de resultado incierto. Mientras la petición siga viva en la pestaña no se puede permitir otra importación; tras cerrar la pestaña o perder la conexión sí, aunque el servidor continúe: por eso el procedimiento.
- Un fallo no clasificado a mitad de importación no detalla filas: hay que volver a validar.
- El alta manual simultánea de un mismo SKU mantiene su mensaje genérico 409.

## Preparación del catálogo real

1. Partir de la plantilla descargada y pegar **solo valores**; sin fórmulas ni celdas combinadas, y sin formatos de fecha, hora o porcentaje. Redondear a 2 decimales los precios calculados antes de pegarlos.
2. SKU y código de barras como texto antes de pegar; revisar una muestra contra la etiqueta.
3. Crear y activar antes las categorías y unidades. Precio como número con máximo 2 decimales.
4. Cargar por lotes de **hasta 1 000 filas** (10 s de confirmación en local) hasta disponer de mediciones en el VPS.
5. Guardar el archivo y el CSV de resultado de cada lote y cuadrar creados contra el origen.

## Pendiente en el VPS

Validar y confirmar lotes sintéticos a través del Nginx real (tiempos, memoria, 413 y 504, y el aviso de resultado incierto); ensayar el reinicio del procedimiento de carga; verificar que la versión desplegada contiene H-42 y este lote, con POI 5.5.1 y `commons-lang3` dentro del JAR.
