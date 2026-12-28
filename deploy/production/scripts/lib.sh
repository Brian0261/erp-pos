#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Funciones comunes de los scripts de operacion (se carga con `. "$here/lib.sh"`; no se ejecuta solo).
# dc: `docker compose` del despliegue productivo. Requiere las variables $envf (inktoy.env) y $proff (perfil de recursos).
# INKTOY_COMPOSE_OVERRIDE (opcional, SOLO QA local): un archivo compose adicional (p. ej. qa/docker-compose.qa.yml). En el VPS no se define.
dc() {
  local base
  base="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/docker-compose.yml"
  # Solo estaciones Windows (Git Bash): el docker nativo no entiende rutas /c/... de MSYS. En Linux no hace nada.
  if command -v cygpath >/dev/null 2>&1; then base="$(cygpath -m "$base")"; fi
  local -a files=(-f "$base")
  [ -z "${INKTOY_COMPOSE_OVERRIDE:-}" ] || files+=(-f "$INKTOY_COMPOSE_OVERRIDE")
  docker compose --env-file "$envf" --env-file "$proff" "${files[@]}" "$@"
}
