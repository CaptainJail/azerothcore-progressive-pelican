#!/usr/bin/env bash
set -Eeuo pipefail

LOCK_FILE="${LOCK_FILE:-/tmp/sources.lock}"
INCLUDE_EXTRAS="${INCLUDE_EXTRAS:-1}"
DEST_ROOT="${DEST_ROOT:-/azerothcore}"

log() {
    printf '[fetch-sources] %s\n' "$*"
}

if [[ ! -f "$LOCK_FILE" ]]; then
    log "ERROR: no existe el lock de fuentes: $LOCK_FILE"
    exit 1
fi

if [[ "$INCLUDE_EXTRAS" != "0" && "$INCLUDE_EXTRAS" != "1" ]]; then
    log "ERROR: INCLUDE_EXTRAS debe ser 0 o 1 (valor: $INCLUDE_EXTRAS)"
    exit 1
fi

fetch_repo() {
    local repo="$1"
    local ref="$2"
    local dir="$3"

    rm -rf -- "$dir"
    mkdir -p -- "$dir"
    git init -q "$dir"
    git -C "$dir" remote add origin "$repo"

    if ! git -C "$dir" fetch -q --depth 1 origin "$ref"; then
        log "Fetch superficial falló para ${repo}@${ref}; reintentando sin profundidad..."
        git -C "$dir" fetch -q origin "$ref"
    fi

    git -C "$dir" checkout -q FETCH_HEAD

    # Algunos módulos de terceros pueden traer submódulos; si no hay
    # .gitmodules esta comprobación no hace nada.
    if [[ -f "${dir}/.gitmodules" ]]; then
        git -C "$dir" submodule update --init --recursive --depth 1 -q
    fi

    log "${dir} @ $(git -C "$dir" rev-parse --short=12 HEAD)"
}

log "Leyendo $LOCK_FILE (INCLUDE_EXTRAS=$INCLUDE_EXTRAS)"
found_core=0

while read -r tier dest repo ref; do
    if [[ -z "${tier:-}" ]] || [[ "$tier" == \#* ]]; then
        continue
    fi

    if [[ "$tier" == "extra" && "$INCLUDE_EXTRAS" == "0" ]]; then
        log "Omitiendo módulo extra: $dest"
        continue
    fi

    if [[ "$tier" != "core" && "$tier" != "extra" ]]; then
        log "ERROR: tier desconocido en sources.lock: $tier"
        exit 1
    fi

    if [[ -z "${repo:-}" || -z "${ref:-}" || -z "${dest:-}" ]]; then
        log "ERROR: línea incompleta en sources.lock: $tier $dest $repo $ref"
        exit 1
    fi

    if [[ "$dest" == "." ]]; then
        fetch_repo "$repo" "$ref" "$DEST_ROOT"
        found_core=1
    else
        fetch_repo "$repo" "$ref" "${DEST_ROOT}/modules/${dest}"
    fi
done < "$LOCK_FILE"

if [[ "$found_core" != "1" ]]; then
    log "ERROR: sources.lock no contiene el repositorio del core (destino '.')"
    exit 1
fi

log "Fuentes descargadas en $DEST_ROOT"
