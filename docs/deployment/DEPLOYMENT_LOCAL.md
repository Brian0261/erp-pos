# Deployment Local

## Requisitos

- Docker + Docker Compose
- Java 17 (opcional para ejecucion sin Docker)
- Node (solo frontend)

## Sesión y variables de arranque (obligatorias)

Desde SEC-SESSION-1D el backend usa una **cookie de sesión opaca** (HttpOnly) y verifica el `Origin` de las mutaciones. **Ya no existe `JWT_SECRET`**, ni `JWT_EXPIRATION` ni `CORS_ALLOWED_ORIGINS`: si siguen definidos se ignoran (el arranque avisa por nombre, sin imprimir el valor) y el bearer legacy nunca se acepta; elimínalos del entorno. El backend **no arranca** sin `APP_DEPLOYMENT_PROFILE`, `AUTH_ENVIRONMENT`, `ERP_PUBLIC_ORIGIN` (host dedicado; https salvo `*.localhost`) y `AUTH_THROTTLE_KEY` (al menos 32 bytes aleatorios, p. ej. `openssl rand -base64 32`, distinta por entorno, la misma en todas las instancias y nunca versionada). Los perfiles productivos (`preprod`, `production`) exigen además https, `CLIENT_ADDRESS_MODE=trusted-proxy` con `TRUSTED_PROXIES` explícitos y solo Argon2id. Tras un cambio de régimen todos los usuarios deben iniciar sesión de nuevo. Cortes, restauración y revocación global: [SESSION_CUTOVER_RUNBOOK.md](SESSION_CUTOVER_RUNBOOK.md).

La sesión caduca a los 15 minutos de inactividad y, como máximo, a los 60 minutos desde el inicio (`SESSION_IDLE_TIMEOUT`, `SESSION_ABSOLUTE_TIMEOUT`; validados entre 15 y 60 minutos).

## Preproducción y producción

Este documento y el `docker-compose.yml` de la raíz son **solo locales**. La infraestructura de preproducción/producción (imágenes por digest, secretos por archivo, PostgreSQL privado con copias PITR, Nginx con TLS, firewall y acceso privado) vive en [deploy/production](../../deploy/production/README.md) y se opera con [PREPROD_VPS_RUNBOOK.md](PREPROD_VPS_RUNBOOK.md). No reutilices secretos ni la base locales.

## Levantar stack local

```powershell
docker compose up --build -d
```

## Verificar backend

```powershell
docker compose logs backend --tail=120
```

## Endpoints clave de validacion local

- `GET /api/v1/health`
- `GET /api/v1/health/db`
- `GET /api/v2/products`
- `GET /api/v2/inventory/stocks`
- `GET /api/v1/reports/sales?from=&to=`
- `GET /api/v1/reports/inventory-movements?limit=`
- `GET /api/v1/integrations/outbox-events`

## Detener

```powershell
docker compose down
```

