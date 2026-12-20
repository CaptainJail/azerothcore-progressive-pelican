#!/usr/bin/env bash
# Construye (y opcionalmente publica) el Yolk. Se ejecuta desde cualquier
# directorio: localiza la raíz del repo a partir de este script.
#
# Variables:
#   IMAGE            nombre:tag de la imagen (por defecto azerothcore-progressive:local)
#   INCLUDE_EXTRAS   1 = incluir los 10 módulos extra (por defecto), 0 = solo núcleo
#   BUILD_JOBS       paralelismo de compilación (por defecto 2)
#   PUSH             1 = docker push después del build (por defecto 0)
#   PLATFORM         plataforma opcional, por ejemplo linux/amd64
#   BUILD_NO_CACHE   1 = --no-cache
set -Eeuo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${IMAGE:-azerothcore-progressive:local}"
INCLUDE_EXTRAS="${INCLUDE_EXTRAS:-1}"
BUILD_JOBS="${BUILD_JOBS:-2}"
PUSH="${PUSH:-0}"
PLATFORM="${PLATFORM:-}"
BUILD_NO_CACHE="${BUILD_NO_CACHE:-0}"

log() {
    printf '[build-image] %s\n' "$*"
}

if ! command -v docker >/dev/null 2>&1; then
    printf '[build-image] ERROR: Docker no está instalado o no está en PATH\n' >&2
    exit 1
fi

if [[ "$INCLUDE_EXTRAS" != "0" && "$INCLUDE_EXTRAS" != "1" ]]; then
    printf '[build-image] ERROR: INCLUDE_EXTRAS debe ser 0 o 1\n' >&2
    exit 1
fi

if [[ "$PUSH" != "0" && "$PUSH" != "1" ]]; then
    printf '[build-image] ERROR: PUSH debe ser 0 o 1\n' >&2
    exit 1
fi

if [[ ! "$BUILD_JOBS" =~ ^[1-9][0-9]*$ ]]; then
    printf '[build-image] ERROR: BUILD_JOBS debe ser un entero positivo\n' >&2
    exit 1
fi

log "Repositorio: ${REPO_ROOT}"
log "Imagen: ${IMAGE}"
log "Extras: ${INCLUDE_EXTRAS} | Jobs: ${BUILD_JOBS}"
log "La compilación de AzerothCore con Playerbots y módulos puede tardar bastante y necesita RAM y disco suficientes."

args=(
    build
    --build-arg "INCLUDE_EXTRAS=${INCLUDE_EXTRAS}"
    --build-arg "BUILD_JOBS=${BUILD_JOBS}"
    --tag "$IMAGE"
)

if [[ "$BUILD_NO_CACHE" == "1" ]]; then
    args+=(--no-cache)
fi

if [[ -n "$PLATFORM" ]]; then
    args+=(--platform "$PLATFORM")
fi

args+=("$REPO_ROOT")

DOCKER_BUILDKIT=1 docker "${args[@]}"

if [[ "$PUSH" == "1" ]]; then
    log "Publicando ${IMAGE}..."
    docker push "$IMAGE"
fi

log "Listo. Imagen local: ${IMAGE}"
log "Si usas otro nombre/registry, regenera el egg precompilado con: node scripts/build-egg.js --image ${IMAGE}"
