#!/usr/bin/env bash
# PREPROD-GATE-1 P1 — Security scan de los artefactos productivos con Trivy (imagen oficial fijada por digest).
#
# Tres fases separadas para que la frontera de red sea explicita y auditable:
#   verify-scanner  (red)      descarga cosign+Trivy por digest y verifica la firma del release de Trivy. Falla si no coincide.
#   update-db       (red)      descarga SOLO bases publicas (vulnerabilidades, Java, checks de configuracion) a --cache.
#   scan            (sin red)  escanea los .tar exportados, el lockfile del frontend y los Dockerfile con `--network none`,
#                              sistema de archivos de solo lectura, sin capacidades, sin socket de Docker y como usuario no root.
# Ningun dato del proyecto sale del equipo: el escaneo corre sin red y la telemetria/comprobacion de version estan desactivadas.
# El escaner NUNCA decide el veredicto (`--exit-code 0`): lo decide evaluate-scan.mjs con la politica versionada. Un fallo del escaner
# queda en scan-status.json y es un fallo de la evaluacion (nunca un "sin hallazgos").
#
# Privacidad: este script NO publica nada. La evidencia detallada (informes completos de Trivy, SBOM, logs, inventarios) queda SOLO en
# --out, en la maquina que escanea; el repositorio es publico y el CI sube unicamente el resumen agregado de evaluate-scan.mjs.
#
# Uso: trivy-scan.sh verify-scanner [--cache DIR]   (con --cache deja el registro de verificacion que exige la evidencia)
#      trivy-scan.sh update-db --cache DIR
#      trivy-scan.sh scan --cache DIR --release DIR --out DIR [--repo DIR]
set -Eeuo pipefail
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'   # Git Bash (Windows): sin reescritura de rutas en `docker run`
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# shellcheck source=scanner.env
. "$here/scanner.env"

die() { echo "TRIVY_SCAN_ERROR: $*" >&2; exit 2; }
phase="${1:-}"; [ -n "$phase" ] || die "falta la fase (verify-scanner|update-db|scan)"; shift
cache=""; release=""; out=""; repo="$(cd "$here/../../.." && pwd)"
while [ $# -gt 0 ]; do
  case "$1" in
    --cache) cache="$2"; shift 2 ;; --release) release="$2"; shift 2 ;; --out) out="$2"; shift 2 ;; --repo) repo="$2"; shift 2 ;;
    *) die "argumento desconocido: $1" ;;
  esac
done
hostpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }   # Git Bash: ruta de Windows para -v
uid="$(id -u)"; gid="$(id -g)"
sandbox=(--rm --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp --user "$uid:$gid")
flags_common=(--cache-dir /cache --cache-backend memory --skip-version-check --disable-telemetry)
flags_offline=("${flags_common[@]}" --skip-db-update --skip-java-db-update --skip-check-update --offline-scan --skip-vex-repo-update)

version_ok() {
  local v; v="$(docker run "${sandbox[@]}" --network none "$TRIVY_IMAGE" --version 2>/dev/null | sed -n 's/^Version: *//p' | head -n1)"
  [ "$v" = "$TRIVY_VERSION" ] || die "version de Trivy inesperada (esperada $TRIVY_VERSION, obtenida '${v:-ninguna}')"
}

case "$phase" in
verify-scanner)
  docker pull --quiet "$COSIGN_IMAGE" >/dev/null; docker pull --quiet "$TRIVY_IMAGE" >/dev/null
  # Procedencia: la imagen referenciada por este digest debe estar firmada por el workflow de release de Trivy del tag fijado.
  docker run --rm --cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp -e HOME=/tmp "$COSIGN_IMAGE" verify \
    --certificate-identity "$TRIVY_SIGNER_IDENTITY" --certificate-oidc-issuer "$TRIVY_OIDC_ISSUER" "$TRIVY_IMAGE" >/dev/null 2>&1 \
    || die "la firma cosign de $TRIVY_IMAGE NO verifica contra $TRIVY_SIGNER_IDENTITY"
  version_ok
  if [ -n "$cache" ]; then   # registro de procedencia: viaja en la evidencia y el evaluador comprueba que sea de ESTA imagen y reciente
    mkdir -p "$cache"
    printf '{"result":"verified","image":"%s","signer":"%s","issuer":"%s","cosignImage":"%s","verifiedAt":"%s"}\n' \
      "$TRIVY_IMAGE" "$TRIVY_SIGNER_IDENTITY" "$TRIVY_OIDC_ISSUER" "$COSIGN_IMAGE" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$cache/scanner-verification.json"
  fi
  echo "TRIVY_SCAN_OK verify-scanner version=$TRIVY_VERSION image=$TRIVY_IMAGE signer=$TRIVY_SIGNER_IDENTITY"
  ;;
update-db)
  [ -n "$cache" ] || die "--cache es obligatorio"; mkdir -p "$cache"; cache="$(cd "$cache" && pwd)"
  version_ok
  t=(docker run "${sandbox[@]}" -v "$(hostpath "$cache"):/cache" "$TRIVY_IMAGE")
  "${t[@]}" image "${flags_common[@]}" --download-db-only --db-repository "$TRIVY_DB_REPOSITORY" >/dev/null 2>"$cache/.db.log" || { cat "$cache/.db.log" >&2; die "descarga de la base de vulnerabilidades"; }
  "${t[@]}" image "${flags_common[@]}" --download-java-db-only --java-db-repository "$TRIVY_JAVA_DB_REPOSITORY" >/dev/null 2>"$cache/.javadb.log" || { cat "$cache/.javadb.log" >&2; die "descarga de la base Java"; }
  "${t[@]}" config "${flags_common[@]}" --checks-bundle-repository "$TRIVY_CHECKS_REPOSITORY" /tmp >/dev/null 2>"$cache/.checks.log" || { cat "$cache/.checks.log" >&2; die "descarga de los checks de configuracion"; }
  for f in db/metadata.json java-db/metadata.json policy/metadata.json; do [ -s "$cache/$f" ] || die "base incompleta: falta $f"; done
  echo "TRIVY_SCAN_OK update-db cache=$cache"
  ;;
scan)
  [ -n "$cache" ] && [ -n "$release" ] && [ -n "$out" ] || die "--cache, --release y --out son obligatorios"
  cache="$(cd "$cache" && pwd)"; release="$(cd "$release" && pwd)"
  [ ! -e "$out" ] || [ -z "$(ls -A "$out" 2>/dev/null)" ] || die "--out existe y no esta vacio (no se sobrescribe evidencia)"
  mkdir -p "$out"; out="$(cd "$out" && pwd)"
  for f in release-manifest.json SHA256SUMS inktoy-backend.tar inktoy-frontend.tar inktoy-postgres.tar; do [ -s "$release/$f" ] || die "falta $release/$f"; done
  ( cd "$release" && sha256sum -c SHA256SUMS >/dev/null 2>&1 ) || die "SHA256SUMS del release no coincide con los archivos (el artefacto no es el aprobado)"
  version_ok
  work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
  mkdir -p "$out"/{trivy,sbom,identity,db,release} "$work"/{src/frontend,cfg/backend,cfg/frontend,cfg/postgres,jar}
  # Insumos: copias EXACTAS en la evidencia (identity/sources) y de ESAS copias al escaner, de modo que lo escaneado y lo registrado no
  # pueden divergir. El evaluador compara su hash con el que el manifiesto del release registro al construir (otro lockfile/Dockerfile no vale).
  for rel in frontend/package.json frontend/pnpm-lock.yaml backend/Dockerfile frontend/Dockerfile deploy/production/postgres/Dockerfile; do
    mkdir -p "$out/identity/sources/$(dirname "$rel")"; cp "$repo/$rel" "$out/identity/sources/$rel"
  done
  src="$out/identity/sources"
  cp "$src/frontend/package.json" "$src/frontend/pnpm-lock.yaml" "$work/src/frontend/"
  cp "$src/backend/Dockerfile" "$work/cfg/backend/Dockerfile"; cp "$src/frontend/Dockerfile" "$work/cfg/frontend/Dockerfile"
  cp "$src/deploy/production/postgres/Dockerfile" "$work/cfg/postgres/Dockerfile"
  nsha() { tr -d '\r' < "$1" | sha256sum | cut -d' ' -f1; }   # fin de linea normalizado (igual que el evaluador)
  printf '{"scanScriptSha256":"%s","scannerEnvSha256":"%s"}\n' "$(nsha "$here/trivy-scan.sh")" "$(nsha "$here/scanner.env")" > "$out/identity/inputs.json"
  [ -s "$cache/scanner-verification.json" ] && cp "$cache/scanner-verification.json" "$out/identity/scanner-verification.json"
  cp "$release/release-manifest.json" "$release/SHA256SUMS" "$out/release/"
  cp "$cache/db/metadata.json" "$out/db/trivy-db.json"; cp "$cache/java-db/metadata.json" "$out/db/java-db.json"; cp "$cache/policy/metadata.json" "$out/db/checks.json"
  printf '{"trivyVersion":"%s","trivyImage":"%s","signer":"%s","telemetry":"disabled","network":"none","scannedAt":"%s"}\n' \
    "$TRIVY_VERSION" "$TRIVY_IMAGE" "$TRIVY_SIGNER_IDENTITY" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$out/tool.json"

  steps=()
  t=(docker run "${sandbox[@]}" --network none -v "$(hostpath "$cache"):/cache:ro" -v "$(hostpath "$release"):/in:ro" -v "$(hostpath "$work")/src:/src:ro" -v "$(hostpath "$work")/cfg:/cfg:ro" -v "$(hostpath "$out"):/out" "$TRIVY_IMAGE")
  step() { # nombre -- comando...   (un fallo del escaner se registra y NO detiene el resto: la evidencia queda completa)
    local name="$1"; shift 2; local rc=0
    "$@" >"$out/trivy/$name.log" 2>&1 || rc=$?
    steps+=("{\"name\":\"$name\",\"rc\":$rc}")
  }
  for n in backend frontend postgres; do
    step "image-$n" -- "${t[@]}" image --input "/in/inktoy-$n.tar" "${flags_offline[@]}" --ignorefile "" \
      --scanners vuln,secret,misconfig --image-config-scanners misconfig --severity UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL \
      --list-all-pkgs --format json --output "/out/trivy/image-$n.json" --exit-code 0
    # SBOM derivado del MISMO informe que se evalua (lo escaneado y lo inventariado no pueden divergir). `convert` no admite las
    # banderas de telemetria/cache: no escanea, y corre con --network none.
    step "sbom-$n" -- "${t[@]}" convert --format cyclonedx --output "/out/sbom/$n.cdx.json" "/out/trivy/image-$n.json"
  done
  step "fs-frontend-prod" -- "${t[@]}" fs /src/frontend "${flags_offline[@]}" --ignorefile "" --scanners vuln \
    --severity UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL --list-all-pkgs --format json --output /out/trivy/fs-frontend-prod.json --exit-code 0
  step "fs-frontend-all" -- "${t[@]}" fs /src/frontend "${flags_offline[@]}" --ignorefile "" --scanners vuln --include-dev-deps \
    --severity UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL --list-all-pkgs --format json --output /out/trivy/fs-frontend-all.json --exit-code 0
  step "config-dockerfiles" -- "${t[@]}" config /cfg "${flags_common[@]}" --skip-check-update --severity UNKNOWN,LOW,MEDIUM,HIGH,CRITICAL \
    --format json --output /out/trivy/config-dockerfiles.json --exit-code 0

  # Identidad: indices del tar (independientes del almacen de imagenes), hash recalculado de cada .tar y JAR efectivo de la imagen.
  for n in backend frontend postgres; do
    tar -xOf "$release/inktoy-$n.tar" index.json > "$out/identity/$n.index.json"
    tar -xOf "$release/inktoy-$n.tar" manifest.json > "$out/identity/$n.manifest.json"
  done
  ( cd "$release" && sha256sum inktoy-backend.tar inktoy-frontend.tar inktoy-postgres.tar ) > "$out/identity/tars.sha256"
  # El JAR y el archivo `release` del JRE se extraen de la imagen EXACTA del release (por id; no por etiqueta, que podria apuntar a otra).
  # Trivy no analiza el JRE de Temurin: su version efectiva alimenta el control complementario de H-20 (evaluate-scan.mjs, policy.json).
  jar_rc=1; jre_rc=1
  manifest_id="$(sed -n '/"backend"/s/.*"id": *"\(sha256:[0-9a-f]\{64\}\)".*/\1/p' "$release/release-manifest.json" | head -n1)"
  config_id="sha256:$(sed -n 's/.*"Config":"blobs\/sha256\/\([0-9a-f]\{64\}\)".*/\1/p' "$out/identity/backend.manifest.json" | head -n1)"
  docker image inspect "$manifest_id" >/dev/null 2>&1 || docker image inspect "$config_id" >/dev/null 2>&1 || docker load -i "$release/inktoy-backend.tar" >/dev/null 2>&1 || true
  for ref in "$manifest_id" "$config_id"; do
    docker image inspect "$ref" >/dev/null 2>&1 || continue
    cid="$(docker create --network none "$ref" 2>/dev/null)" || continue
    if docker cp "$cid:/opt/app/app.jar" - 2>/dev/null | tar -xO > "$work/app.jar" 2>/dev/null && [ -s "$work/app.jar" ]; then jar_rc=0; fi
    if docker cp "$cid:/opt/java/openjdk/release" - 2>/dev/null | tar -xO > "$out/identity/jre-release.txt" 2>/dev/null && [ -s "$out/identity/jre-release.txt" ]; then jre_rc=0; fi
    docker rm "$cid" >/dev/null 2>&1 || true
    [ "$jar_rc" -eq 0 ] && [ "$jre_rc" -eq 0 ] && break
  done
  if [ "$jar_rc" -eq 0 ]; then node "$(hostpath "$here")/evaluate-scan.mjs" jar-info --jar "$(hostpath "$work")/app.jar" > "$out/identity/app-jar.json" || jar_rc=1; fi
  steps+=("{\"name\":\"extract-jar\",\"rc\":$jar_rc}" "{\"name\":\"extract-jre\",\"rc\":$jre_rc}")
  printf '{"steps":[%s]}\n' "$(IFS=,; echo "${steps[*]}")" > "$out/scan-status.json"
  # Un paso del escaner con rc != 0 NO es "sin hallazgos": la fase falla (la evidencia parcial queda en --out para diagnostico).
  if printf '%s' "${steps[*]}" | grep -q '"rc":[1-9]'; then echo "TRIVY_SCAN_ERROR: algun paso del escaner fallo; ver $out/scan-status.json y $out/trivy/*.log" >&2; exit 1; fi
  echo "TRIVY_SCAN_OK scan out=$out (veredicto: node deploy/production/security/evaluate-scan.mjs evaluate --scan $out)"
  ;;
*) die "fase desconocida: $phase" ;;
esac
