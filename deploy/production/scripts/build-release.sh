#!/usr/bin/env bash
# PREPROD-GATE-1 P1. Construye las imagenes FUERA del VPS y escribe el manifiesto de la version.
#
# Identidad del artefacto = identificador/digest de la IMAGEN. El commit (`VCS_REF`) y el arbol Git entran solo como etiquetas OCI y como
# SOURCE_DATE_EPOCH del JAR: el repositorio no contiene el digest de lo que produce (sin referencia circular). El manifiesto se
# escribe en --out (fuera del repositorio) y es lo unico que se transporta junto con los .tar (docker save).
#
# Uso: build-release.sh --out DIR [--platform linux/amd64] [--allow-dirty] [--save]
set -Eeuo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
out=""; platform="linux/amd64"; allow_dirty=0; save=0
while [ $# -gt 0 ]; do
  case "$1" in
    --out) out="$2"; shift 2 ;;
    --platform) platform="$2"; shift 2 ;;
    --allow-dirty) allow_dirty=1; shift ;;
    --save) save=1; shift ;;
    *) echo "BUILD_RELEASE_ERROR: argumento desconocido" >&2; exit 2 ;;
  esac
done
[ -n "$out" ] || { echo "BUILD_RELEASE_ERROR: --out es obligatorio" >&2; exit 2; }
[ ! -e "$out" ] || [ -z "$(ls -A "$out" 2>/dev/null)" ] || { echo "BUILD_RELEASE_ERROR: --out existe y no esta vacio (no se sobrescribe)" >&2; exit 2; }
case "$(cd "$(dirname "$out")" 2>/dev/null && pwd)/$(basename "$out")" in "$root"/*) echo "BUILD_RELEASE_ERROR: --out debe quedar fuera del repositorio" >&2; exit 2 ;; esac

cd "$root"
rev="$(git rev-parse HEAD)"; tree="$(git rev-parse 'HEAD^{tree}')"; epoch="$(git log -1 --format=%ct)"
if [ -n "$(git status --porcelain)" ] && [ "$allow_dirty" -ne 1 ]; then
  echo "BUILD_RELEASE_ERROR: el arbol de trabajo no esta limpio (una version se construye de un commit)" >&2; exit 3
fi
dirty=false; [ -n "$(git status --porcelain)" ] && dirty=true
mkdir -p "$out"

build() { # nombre contexto dockerfile [args...]
  local name="$1" ctx="$2" file="$3"; shift 3
  docker build --platform "$platform" --pull=false -t "inktoy-$name:$rev" -f "$file" "$@" "$ctx" >&2
  docker image inspect --format '{{.Id}}' "inktoy-$name:$rev"
}
backend_id="$(build backend backend backend/Dockerfile --build-arg "SOURCE_DATE_EPOCH=$epoch" --build-arg "VCS_REF=$rev" --build-arg "SOURCE_TREE=$tree")"
# Identidad REPRODUCIBLE del artefacto de aplicacion: el SHA-256 del JAR es igual en compilaciones independientes del mismo commit (verificado en QA);
# el id de la imagen no lo es: difieren solo las marcas de tiempo de /etc/{passwd,group,shadow,gshadow}, /opt y /opt/app creadas por RUN (medido en QA;
# capas 6-8 de 8). El manifiesto registra ambos: el id identifica lo que se despliega y el SHA-256 del JAR acredita que el codigo es el mismo.
jar_cid="$(docker create "inktoy-backend:$rev")"
backend_jar_sha="$(MSYS_NO_PATHCONV=1 docker cp "$jar_cid:/opt/app/app.jar" - | tar -xO | sha256sum | cut -d' ' -f1)"
docker rm "$jar_cid" >/dev/null
frontend_id="$(build frontend frontend frontend/Dockerfile --target production)"
postgres_id="$(build postgres deploy/production/postgres deploy/production/postgres/Dockerfile --build-arg "VCS_REF=$rev")"

base_digest() { grep -m1 -oE "^FROM +[^ ]+@sha256:[0-9a-f]{64}" "$1" | awk '{print $2}'; }
# Hash de un insumo con fin de linea normalizado (CRLF -> LF): igual en Windows y Linux. El security scan compara estos hashes con los
# archivos que realmente escaneo (lockfile y Dockerfile de OTRO commit no validan este release).
norm_sha() { tr -d '\r' < "$1" | sha256sum | cut -d' ' -f1; }
cat > "$out/release-manifest.json" <<JSON
{
  "revision": "$rev",
  "tree": "$tree",
  "dirty": $dirty,
  "source_date_epoch": $epoch,
  "platform": "$platform",
  "images": {
    "backend":  { "tag": "inktoy-backend:$rev",  "id": "$backend_id",  "env": "INKTOY_BACKEND_IMAGE", "app_jar_sha256": "$backend_jar_sha" },
    "frontend": { "tag": "inktoy-frontend:$rev", "id": "$frontend_id", "env": "INKTOY_FRONTEND_IMAGE" },
    "postgres": { "tag": "inktoy-postgres:$rev", "id": "$postgres_id", "env": "INKTOY_POSTGRES_IMAGE" }
  },
  "bases": {
    "backend_build": "$(base_digest backend/Dockerfile)",
    "backend_runtime": "$(grep -E '^FROM ' backend/Dockerfile | tail -1 | awk '{print $2}')",
    "frontend_nginx": "$(grep -E '^FROM nginx' frontend/Dockerfile | tail -1 | awk '{print $2}')",
    "postgres": "$(base_digest deploy/production/postgres/Dockerfile)"
  },
  "sources": {
    "frontend/package.json": "$(norm_sha frontend/package.json)",
    "frontend/pnpm-lock.yaml": "$(norm_sha frontend/pnpm-lock.yaml)",
    "backend/Dockerfile": "$(norm_sha backend/Dockerfile)",
    "frontend/Dockerfile": "$(norm_sha frontend/Dockerfile)",
    "deploy/production/postgres/Dockerfile": "$(norm_sha deploy/production/postgres/Dockerfile)"
  }
}
JSON
if [ "$save" -eq 1 ]; then
  for n in backend frontend postgres; do docker save "inktoy-$n:$rev" -o "$out/inktoy-$n.tar"; done
fi
( cd "$out" && sha256sum release-manifest.json $(ls *.tar 2>/dev/null) > SHA256SUMS )
echo "BUILD_RELEASE_OK revision=$rev dirty=$dirty out=$out"
echo "En el VPS: docker load -i inktoy-<imagen>.tar y fije INKTOY_*_IMAGE al id (sha256:...) del manifiesto."
