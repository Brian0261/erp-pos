# H-42 — estado activo o inactivo en la importación de productos — evidencia de QA

Fecha: 2026-12-26. Base: `4704981e9bf9423aca681ee88ea3719b34e9ced8` (`master`). Rama de trabajo: `fix/h42-product-import-active`.
Alcance: interpretación, vista previa y persistencia de la columna `active` en `/api/v1/products/import`.
Fuera de alcance (sin cambios): ventas, caja, inventario, precios, Storefront, Auth/RBAC, base de datos, Flyway, dependencias e infraestructura.
Resultado: **PASS local**. H-42 **sigue abierto**, pendiente de publicación, PR, CI oficial, revisión, merge e incorporación verificada a la versión del piloto.

## Causa raíz

La importación interpretaba bien `active`, pero no lo pasaba al alta, que guardaba siempre `true`. La vista previa devolvía el texto del archivo y la pantalla solo reconocía `false`, así que `no`, `0` o `inactivo` se veían como «Activo». Además, una celda con error de Excel se leía como vacía, y vacío equivale a activo.

## Solución

| Archivo | Cambio |
| --- | --- |
| `CreateProductCommand` | Nuevo dato `active`. El constructor de siete datos lo deja en `true`: el alta manual no cambia |
| `ProductApplicationService` | `create` guarda el estado del comando |
| `ProductImportApplicationService` | Pasa el valor interpretado al alta. La vista previa lo devuelve como `true` o `false`; si no es admisible, devuelve el texto original |
| `PoiProductImportWorkbookAdapter` | Un error de Excel en `active` viaja como texto (`#N/A`) y la validación existente lo rechaza |
| `product-import-page.component.ts` | Traduce `true` y `false`; cualquier otro texto se muestra tal cual. El mensaje de error indica qué escribir |

El servidor es el único que interpreta el estado. Angular no contiene ninguna lista de valores.

## Contrato

| Valor en `active` | Vista previa | Se guarda |
| --- | --- | --- |
| `true`, `1`, `activo`, `si`, `sí`, `yes`; celda VERDADERO | Activo | Activo |
| `false`, `0`, `inactivo`, `no`; celda FALSO | Inactivo | Inactivo |
| Vacío | Activo | Activo |
| Error de Excel (`#N/A`, `#REF!`, `#DIV/0!`…) | El error, fila rechazada | No se crea |
| Cualquier otro texto, incluidos `FALSO` y `VERDADERO` escritos como texto | El texto, fila rechazada | No se crea |
| Columna omitida | Archivo rechazado | No se crea |

Se ignoran mayúsculas y espacios alrededor. **Se conserva:** los valores admitidos, vacío como activo, el rechazo de SKU existentes, que la importación solo crea, y que cada fila se guarda por separado.

**API.** En la respuesta de `/preview`, `active` sigue siendo texto, pero en las filas con estado admisible vale siempre `true` o `false`. Lo leen solo la pantalla de importación y su CSV de errores, que solo sirve para consultarlos: el importador admite únicamente `.xlsx`. El alta manual sigue ignorando un campo `active` enviado por el cliente.

## Pruebas

Datos sintéticos y PostgreSQL 16.16 desechable, publicado solo en `127.0.0.1`.

| Comprobación | Antes | Después |
| --- | --- | --- |
| Importación: servicio, lector de Excel e integración | 62 casos, **27 fallan** | 62 pasan |
| Pantalla de importación | 5 casos, **4 fallan** | 5 pasan |
| Comando de alta con estado explícito | No compilaba | Pasa |
| Suite completa del backend (`clean verify`) | 1355 (CI del PR #106) | **1403 pasan**, 0 fallos, 0 omitidas: 1355 + 48 nuevas |
| Suite completa del frontend | 1406 (CI del PR #106) | **1411 pasan**: 1406 + 5 nuevas |
| Tipos y compilación de producción del frontend | — | Sin errores |

Las cifras de referencia, 1355 y 1406, son de la [CI oficial del PR #106](https://github.com/Brian0261/erp-pos/actions/runs/49989860166) sobre `e04092b`. El PR #107, que lleva a la base de esta rama, solo cambió documentación.

Los 27 y los 4 fallos previos se deben a H-42. Los casos que ya pasaban fijan el contrato que no debía cambiar. Ninguna prueba heredada se modificó.

La integración cubre: archivo mixto con vista previa y datos guardados; confirmación por archivo y por JSON; reimportación con el estado contrario, sin cambios en ninguna columna; producto inactivo ausente del POS; y venta rechazada, que se admite al activar ese mismo producto.

**Imagen de pruebas.** `postgres:16-alpine` no existe en este equipo con esa etiqueta. Se usó la copia local con el mismo digest que hoy sirve Docker Hub (`sha256:e7642ac3…`, Alpine 3.25.1, linux/amd64), mediante un sustituto de Testcontainers fuera del repositorio. No se etiquetó ni descargó ninguna imagen.

**Sin ejecutar en local:** E2E de navegador, Auth y Commercial, y `qa:selftest`. Los cubre la CI oficial.

## Hallazgo independiente: longitudes (sin corregir)

**Severidad media. Conviene resolverlo o controlarlo antes de importar el catálogo real.** La importación no comprueba la longitud de SKU (60), código de barras (50), nombre (180) ni descripción (500); el alta manual sí. Reproducido con una sonda temporal, ya eliminada: tres filas y la segunda con un carácter de más.

| Campo | Vista previa | Confirmación | Productos creados |
| --- | --- | --- | --- |
| Los cuatro, uno por uno | 3 de 3 válidas | 409 «Conflict: duplicated value» | 1 de 3 |

La importación se corta en esa fila: lo anterior queda creado, lo posterior no, y el mensaje es engañoso. Causa: `confirmRows` no captura `DataIntegrityViolationException` y `validateRow` no mira longitudes.

**Propuesta, con autorización propia:** validar las cuatro longitudes en `validateRow`, con un error por fila y su traducción. Sin cambios de base de datos. **Mientras tanto:** comprobar las longitudes del archivo antes de importarlo.

## Riesgos residuales

- Los productos importados con el defecto siguen activos. Reimportar no los repara: hay que desactivarlos a mano.
- Un estado vacío crea un producto activo. Es el contrato; conviene contar los vacíos antes de importar.
- Un producto inactivo no admite stock inicial hasta que se active.
- No se ha medido cuánto tarda en el VPS un archivo de unas 5800 filas.

## Integración con PREPROD-GATE-1

El PR #109 (`f097f74`) y esta rama coinciden en dos archivos: `product-import-page.component.ts` y `ProductImportIntegrationTest.java`. En una copia desechable se combinaron sin conflictos, y sobre el código del #109 (Spring Boot 4) el backend compiló y pasaron 83 pruebas unitarias de catálogo. Es una foto de esos dos commits, no una garantía.

Cuando `master` se incorpore al #109, con autorización:

1. Repetir la comprobación de conflictos con los commits de ese momento.
2. Pasar las pruebas de importación con PostgreSQL y la de la pantalla con Angular 22; ninguna se ha ejecutado aún sobre esa línea.
3. Pasar la suite completa y la CI oficial.
4. Actualizar allí los documentos que piden no incluir productos inactivos (`PREPROD_PILOT_PREPARATION.md`, `PREPROD_GATE_1_QA.md`).
5. Comprobar que la versión que se instale en el piloto contiene la corrección.

**Vuelta atrás:** revertir el commit. No hay migraciones ni cambios de datos.
