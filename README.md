# ERP/POS - Estado Tecnico (Sprint 7 Full-Stack Cerrado)

Base tecnica del MVP para un ERP/POS de tienda fisica de articulos escolares.

## Stack

- Backend: Java 17 + Spring Boot 3.x
- Base de datos: PostgreSQL
- Migraciones: Flyway
- Frontend: Angular (standalone)
- Infra local: Docker Compose
- CI: GitHub Actions

La autenticación vigente utiliza sesiones opacas en PostgreSQL, cookie `HttpOnly`, CSRF, binding y autorización en el backend. El estado de SEC-CREDENTIAL-1 y sus condiciones de despliegue se registran en [Estado actual](docs/ai/CURRENT_STATUS.md) y en el [runbook de corte](docs/deployment/SESSION_CUTOVER_RUNBOOK.md).

## Estado por Sprint

### Sprint 1 (Cerrado)

- Autenticación JWT histórica del Sprint 1, sustituida por SEC-SESSION-1D.
- Login implementado.
- Roles y seguridad por rol implementados.
- Endpoint `GET /api/v1/auth/me` implementado.
- Docker Compose operativo para entorno local.
- Frontend Angular base implementado (login/dashboard/guard/interceptor).
- CI operativo con GitHub Actions.

### Sprint 2 (Cerrado)

- Catalogo backend completo: categorias, unidades y productos.
- Reglas de producto implementadas: SKU obligatorio y unico; barcode opcional y unico cuando existe.
- Catalogo frontend completo:
  - `/catalogo/productos`
  - `/catalogo/productos/nuevo`
  - `/catalogo/productos/:id/editar`
  - `/catalogo/categorias`
  - `/catalogo/unidades`

### Sprint 3 (Cerrado - Backend + Frontend)

- Inventario backend completo:
  - Almacenes.
  - Stock por producto y almacen.
  - Stock inicial.
  - Ajustes positivos y negativos.
  - Transferencias entre almacenes.
  - Kardex.
- Migraciones Flyway de inventario aplicadas: V5 y V6.
- Endpoints de inventario y almacenes validados en ejecucion real con Docker.
- Frontend de inventario implementado y validado:
  - `/inventario/almacenes`
  - `/inventario/stock`
  - `/inventario/stock-inicial`
  - `/inventario/ajustes`
  - `/inventario/transferencias`
  - `/inventario/kardex`
- Seguridad por roles validada para flujos de inventario.

### Sprint 4 (Cerrado - Full-Stack)

- Compras backend/frontend implementado:
  - Proveedores.
  - Ordenes de compra.
  - Creacion de ordenes en estado DRAFT.
  - Aprobacion de ordenes.
  - Recepcion parcial y total.
  - Cancelacion de ordenes.
- Integracion con inventario mediante movimiento `PURCHASE_IN`.
- Incremento de stock validado desde compras.
- Seguridad por roles validada en modulo de compras.
- UI de compras validada manualmente.
- Migracion Flyway aplicada: V8.
- Endpoints de compras validados con Docker y HTTP real.

### Sprint 5 (Cerrado - Full-Stack)

- Caja backend/frontend implementado:
  - Apertura de caja.
  - Cierre de caja.
- POS backend/frontend implementado:
  - Busqueda de productos por SKU, barcode y nombre.
  - Carrito de venta.
  - Registro de pagos.
  - Calculo de vuelto.
- Ventas backend/frontend implementado:
  - Registro de ventas.
  - Listado y detalle de ventas.
  - Anulacion de venta.
- Integracion con inventario validada:
  - Descuento de stock mediante `SALE_OUT`.
  - Reposicion de stock por anulacion mediante `SALE_VOID_IN`.
  - Validacion de stock y kardex.

### Sprint 6 (Cerrado - Full-Stack)

- Cotizaciones backend/frontend implementado:
  - Creacion, listado, detalle y edicion de cotizaciones.
  - Envio y cancelacion de cotizaciones.
  - Conversion de cotizacion a venta con validaciones de negocio.
  - Historial de estados por cotizacion.
- Seguridad por roles validada en modulo de cotizaciones.
- Integracion validada con ventas, caja e inventario:
  - Conversion exitosa genera venta y movimiento `SALE_OUT`.
  - Conversiones invalidadas no alteran estado ni stock.

### Sprint 7 (Cerrado - Full-Stack)

- Facturacion electronica backend/frontend implementado:
  - Configuracion tributaria por ambiente (`LOCAL`, `BETA`, `PROD`).
  - Series y correlativos para boleta/factura.
  - Emision de comprobantes desde ventas completadas.
  - Detalle de comprobante con acciones de generar XML, firmar y enviar a mock/sandbox.
  - Historial de estados del comprobante.
- Seguridad por roles validada en facturacion:
  - Sin token: `401`.
  - `ALMACENERO`: `403` en endpoints de facturacion.
  - `CAJERO`: puede emitir; no puede firmar ni administrar configuracion/series.
  - `SUPERVISOR`: puede consultar y enviar mock/sandbox.
- Integracion validada con ventas:
  - Rechazo de emision duplicada por venta (`409`).
  - Rechazo de factura sin datos de cliente (`422`).
  - Rechazo de emision para venta anulada (`422`).
  - Flujo exitoso `DRAFT -> GENERATED -> SIGNED -> SENT -> ACCEPTED`.

### Pendiente (post-MVP)

- Integracion con e-commerce real NO implementada.
- Integracion real con RabbitMQ/SQS NO implementada (se mantiene outbox con publisher mock).
- Integracion productiva con SUNAT/OSE/PSE NO implementada (se mantiene adapter mock/sandbox).
- Reportes avanzados NO implementados (se cubre set MVP de Sprint 8).

## Levantar proyecto local

1. Copiar variables de entorno:

```powershell
Copy-Item .env.example .env
```

2. Levantar PostgreSQL (y backend opcional):

```powershell
docker compose up -d postgres
# o todo
docker compose up -d
```

## Backend

Ruta: `backend`

```powershell
Push-Location .\backend
.\mvnw.cmd clean test
.\mvnw.cmd clean verify
.\mvnw.cmd spring-boot:run
Pop-Location
```

En Linux y WSL usa los mismos objetivos con `./mvnw`. Maven Wrapper fija Maven 3.9.14 y comprueba el SHA-256 de ZIP o TAR.GZ antes de extraer. Windows usa ZIP. Linux usa ZIP con `unzip` o TAR.GZ con `tar`. La descarga Linux requiere `sha256sum` o `shasum`.

Usa un cache de Wrapper privado de tu usuario. Si se dañó o desconoces su procedencia, define un `MAVEN_USER_HOME` privado y nuevo para descargar una copia verificada. El cache de dependencias `~/.m2/repository` es independiente.

Credenciales seed inicial:

- username: `admin`
- email: `admin@erp.local`
- password: `Admin123!`

> Seguridad BT-004: estas credenciales son de bootstrap para entorno local/QA. No deben considerarse credenciales seguras de piloto/produccion.

Credenciales seed local/dev para pruebas de autorizacion (403 por rol):

- CAJERO
  - username: `cajero`
  - email: `cajero@erp.local`
  - password: `Admin123*`
- ALMACENERO
  - username: `almacenero`
  - email: `almacenero@erp.local`
  - password: `Admin123*`
- SUPERVISOR
  - username: `supervisor`
  - email: `supervisor@erp.local`
  - password: `Admin123*`

## Política de origen (SEC-SESSION-1D)

El ERP usa su origen dedicado, configurado en `ERP_PUBLIC_ORIGIN`, y el proxy del mismo origen para `/api`. Consulta la [configuración de origen, cookies y proxy](docs/adr/core/CORE-ADR-006-sesion-por-cookie-opaca.md).

## Contrato paginado estable v2 (BT-006 Fase 1)

- Se agrega contrato estable para endpoints paginados en `/api/v2`:
  - `items`
  - `page`
  - `size`
  - `totalItems`
  - `totalPages`
- Endpoints nuevos:
  - `GET /api/v2/products`
  - `GET /api/v2/inventory/stocks`
- Compatibilidad temporal:
  - `GET /api/v1/products` y `GET /api/v1/inventory/stocks` se mantienen sin cambios y siguen devolviendo contrato Spring (`content`, `number`, `totalElements`, etc.).

## Politica de hardening de usuarios seed (BT-004)

- Migraciones historicas `V2` y `V7` no se modifican para no romper checksums de Flyway.
- Se agrega `V15__security_seed_users_hardening.sql` para endurecer cuentas seed en entornos no locales.
- Control por variables de entorno:
  - `HARDEN_DEFAULT_SEED_USERS=false` (default): mantiene activos `cajero`, `almacenero`, `supervisor`.
  - `HARDEN_DEFAULT_SEED_USERS=true`: desactiva esos usuarios seed.
  - `HARDEN_DEFAULT_SEED_USERS_INCLUDE_ADMIN=true`: adicionalmente desactiva `admin` seed.
- Recomendacion de uso:
  - Local/QA: mantener ambos flags en `false`.
  - Piloto/Stage/Produccion: usar `HARDEN_DEFAULT_SEED_USERS=true`; evaluar `...INCLUDE_ADMIN=true` segun estrategia operativa.
- Nota importante: `V15` se ejecuta una sola vez por base de datos. Definir flags antes del primer arranque del entorno objetivo.
- Para entornos ya provisionados, usar script manual: `docs/deployment/HARDEN_SEED_USERS.sql`.

## Politica de hardening de reportes (BT-007)

- Endpoints de reportes mantienen contrato y rutas `v1` (sin cambios de frontend).
- Politica de fechas en reportes con `from/to`:
  - Si no se envian fechas: backend aplica ventana segura de los ultimos 30 dias.
  - Si se envia solo `from` o solo `to`: backend completa la otra fecha con una ventana segura de 30 dias.
  - Se mantiene la validacion `to >= from`.
  - Rango maximo permitido: 90 dias (`422` si se excede).
- Limites para listas:
  - `GET /api/v1/reports/low-stock`: `limit` opcional, default `200`, max `1000`.
  - `GET /api/v1/reports/inventory-movements`: `limit` opcional, default `500`, max `2000`.
  - `GET /api/v1/reports/top-products`: `limit` entre `1..100`.

## Estado de deudas tecnicas pre-piloto

- Cerradas: BT-001, BT-002, BT-003, BT-004, BT-006 Fase 1, BT-007A/B, BT-008, BT-009, BT-010.
- Diferidas:
  - BT-005 (planificacion posterior).
  - BT-006 migracion frontend a contratos `v2` (convivencia temporal con `v1`).
  - BT-007C (indices/tuning avanzado con evidencia de carga real).

Endpoints actuales:

- `POST /api/v1/auth/login`
- `GET /api/v1/auth/me`
- `POST /api/v1/categories`
- `GET /api/v1/categories`
- `POST /api/v1/units`
- `GET /api/v1/units`
- `POST /api/v1/products`
- `GET /api/v1/products`
- `GET /api/v2/products`
- `GET /api/v1/products/{id}`
- `PUT /api/v1/products/{id}`
- `DELETE /api/v1/products/{id}`
- `GET /api/v1/products/search?q=`
- `POST /api/v1/warehouses`
- `GET /api/v1/warehouses`
- `GET /api/v1/warehouses/{id}`
- `DELETE /api/v1/warehouses/{id}`
- `GET /api/v1/inventory/stocks`
- `GET /api/v2/inventory/stocks`
- `POST /api/v1/inventory/initial-stock`
- `POST /api/v1/inventory/adjustments`
- `POST /api/v1/inventory/transfers`
- `GET /api/v1/inventory/kardex`
- `POST /api/v1/suppliers`
- `GET /api/v1/suppliers`
- `GET /api/v1/suppliers/{id}`
- `PUT /api/v1/suppliers/{id}`
- `DELETE /api/v1/suppliers/{id}`
- `POST /api/v1/purchase-orders`
- `GET /api/v1/purchase-orders`
- `GET /api/v1/purchase-orders/{id}`
- `PUT /api/v1/purchase-orders/{id}`
- `POST /api/v1/purchase-orders/{id}/approve`
- `POST /api/v1/purchase-orders/{id}/receive`
- `POST /api/v1/purchase-orders/{id}/cancel`
- `POST /api/v1/cash-registers/open`
- `GET /api/v1/cash-registers/current`
- `GET /api/v1/cash-registers/{id}`
- `POST /api/v1/cash-registers/{id}/close`
- `GET /api/v1/pos/products/lookup?code=&warehouseId=`
- `GET /api/v1/pos/products/search?q=&warehouseId=`
- `POST /api/v1/sales`
- `GET /api/v1/sales`
- `GET /api/v1/sales/{id}`
- `POST /api/v1/sales/{id}/void`
- `POST /api/v1/quotes`
- `GET /api/v1/quotes`
- `GET /api/v1/quotes/{id}`
- `PUT /api/v1/quotes/{id}`
- `POST /api/v1/quotes/{id}/send`
- `POST /api/v1/quotes/{id}/cancel`
- `POST /api/v1/quotes/{id}/convert-to-sale`
- `GET /api/v1/quotes/{id}/history`
- `POST /api/v1/billing/company-profile`
- `GET /api/v1/billing/company-profile?environment=`
- `PUT /api/v1/billing/company-profile`
- `POST /api/v1/billing/series`
- `GET /api/v1/billing/series`
- `GET /api/v1/billing/series/{id}`
- `PUT /api/v1/billing/series/{id}`
- `DELETE /api/v1/billing/series/{id}`
- `POST /api/v1/billing/documents/from-sale/{saleId}`
- `GET /api/v1/billing/documents`
- `GET /api/v1/billing/documents/{id}`
- `POST /api/v1/billing/documents/{id}/generate-xml`
- `POST /api/v1/billing/documents/{id}/sign`
- `POST /api/v1/billing/documents/{id}/send`
- `GET /api/v1/billing/documents/{id}/history`

## Frontend

Ruta: `frontend`

Requiere Node `22.23.4` y pnpm nativo `12.19.0`. Selecciona la versión de
Node declarada en `frontend/.nvmrc` y verifica el ejecutable de pnpm según
la [guía de pruebas](frontend/TESTING.md) antes de instalar.

```powershell
Push-Location .\frontend
node --version
pnpm --version
pnpm install --frozen-lockfile
pnpm run build
pnpm run start
Pop-Location
```

Rutas:

- Funcionales: `/login`, `/dashboard`, `/pos`, `/caja`, `/ventas`, `/ventas/:id`, `/ventas/:id/anular`, `/catalogo/productos`, `/catalogo/productos/nuevo`, `/catalogo/productos/:id/editar`, `/catalogo/categorias`, `/catalogo/unidades`, `/inventario/almacenes`, `/inventario/stock`, `/inventario/stock-inicial`, `/inventario/ajustes`, `/inventario/transferencias`, `/inventario/kardex`, `/compras/proveedores`, `/compras/ordenes`, `/compras/ordenes/nueva`, `/compras/ordenes/:id`, `/compras/ordenes/:id/editar`, `/compras/ordenes/:id/recibir`, `/cotizaciones`, `/cotizaciones/nueva`, `/cotizaciones/:id`, `/cotizaciones/:id/editar`, `/cotizaciones/:id/convertir`
- Funcionales de facturacion: `/facturacion/configuracion`, `/facturacion/series`, `/facturacion/comprobantes`, `/facturacion/comprobantes/:id`, `/facturacion/emitir/:saleId`
- Funcionales de reportes: `/reportes`, `/reportes/ventas`, `/reportes/caja`, `/reportes/stock-bajo`, `/reportes/movimientos-inventario`, `/reportes/compras`, `/reportes/productos-mas-vendidos`, `/reportes/cotizaciones`, `/reportes/comprobantes`
- Funcionales de integraciones (outbox): `/integraciones/eventos`, `/integraciones/eventos/:id`
- Pendientes de funcionalidad de negocio: integracion e-commerce real

## Docker

```powershell
docker compose config
docker compose up -d
```

## CI

Workflow oficial: `.github/workflows/ci.yml`. Se ejecuta en `push` a `master`,
`main` o `develop`, en `pull_request` y manualmente mediante
`workflow_dispatch`.

El job `changes` clasifica cada cambio como `full` o `docs_only`. Este último
solo aplica a cambios de contenido de archivos Markdown regulares existentes
en `README.md` o `docs/*.md`. En ese caso se conservan los cuatro jobs y checks
(`backend`, `frontend`, `e2e-auth` y `e2e-commercial`), pero se omiten sus pasos
pesados de Maven, pnpm y E2E.

Se ejecuta CI completo para cambios fuera de esas rutas, diffs vacíos, altas,
bajas, renombres, tipos o modos de archivo distintos, forks, diferencias que
no permiten una clasificación documental segura y `workflow_dispatch`. El
detector es fail-closed: si no se puede verificar el checkout o el historial
requerido, o falla, se omite o entrega un resultado inválido, los validadores
de los cuatro jobs fallan y el workflow no concede una exención documental. La
condición `!cancelled()` permite respetar la cancelación del workflow.

En ejecuciones completas, `e2e-commercial` valida y carga su evidencia saneada
cuando la suite termina correctamente o falla y hay evidencia disponible.
Qodana se ejecuta desde `.github/workflows/qodana_code_quality.yml` como
workflow independiente.

La ejecución manual (`workflow_dispatch`) seleccionó `full`. La cancelación
controlada interrumpió los pasos de Maven y E2E y el resultado fue `CANCELLED`.
[Run 42437324767](https://github.com/Brian0261/erp-pos/actions/runs/42437324767).

`docs_only` quedó validado con el cambio elegible del PR #21, tanto en
[CI del PR](https://github.com/Brian0261/erp-pos/actions/runs/42448474064) como en
[CI del push](https://github.com/Brian0261/erp-pos/actions/runs/42449082815).
Los validadores y checks terminaron satisfactoriamente y confirmaron la omisión
deliberada de los pasos pesados; esas suites no se presentan como ejecutadas.

## ADR

- `docs/adr/ADR-0001-monolito-modular-hexagonal.md`
- `docs/adr/ADR-0002-facturacion-electronica-mvp.md`
- `docs/adr/ADR-0003-outbox-eventos-ecommerce-futuro.md`
