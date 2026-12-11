# Deployment Local

## Requisitos

- Docker + Docker Compose
- Java 17 (opcional para ejecucion sin Docker)
- Node (solo frontend)

## Secreto de sesión (obligatorio)

Desde SEC-SESSION-1C el backend **no arranca sin `JWT_SECRET`**: no existe valor por defecto. Defínelo en tu `.env` local (nunca versionado) con al menos 32 bytes aleatorios de un generador criptográfico, distintos por entorno. La aplicación falla al iniciar si falta, es corto o coincide con un valor de ejemplo conocido (incluido el de `.env.example` de versiones anteriores); el mensaje de error no imprime el valor. Tras actualizar a 1C todos los usuarios deben iniciar sesión de nuevo. Rotación, rollback y restauración: [SESSION_CUTOVER_RUNBOOK.md](SESSION_CUTOVER_RUNBOOK.md).

La sesión caduca a los 15 minutos de inactividad y, como máximo, a los 60 minutos desde el inicio (`SESSION_IDLE_TIMEOUT`, `JWT_EXPIRATION`).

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

