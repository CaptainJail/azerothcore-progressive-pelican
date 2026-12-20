#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Instalador del egg AzerothCore Progresivo.
# Se ejecuta en un contenedor de instalación (Ubuntu 24.04) como root y
# trabaja sobre /mnt/server, que es el volumen del servidor (/home/container
# en ejecución). No compila el core ni toca la base de datos.
# ---------------------------------------------------------------------------
set -Eeuo pipefail

log() {
    printf '[install] %s\n' "$*"
}

die() {
    printf '[install] ERROR: %s\n' "$*" >&2
    exit 1
}

SERVER_DIR="/mnt/server"
DATA_DIR="${SERVER_DIR}/data"
SERVER_UID=1000
SERVER_GID=1000

CLIENT_DATA_URL="${CLIENT_DATA_URL:-https://github.com/wowgaming/client-data/releases/download/v20.0/data.zip}"

export DEBIAN_FRONTEND=noninteractive

tmp_zip=""
cleanup() {
    if [[ -n "$tmp_zip" ]]; then
        rm -f -- "$tmp_zip" || true
    fi
}
trap cleanup EXIT

if ! command -v curl >/dev/null 2>&1 || ! command -v unzip >/dev/null 2>&1; then
    log "Instalando curl y unzip en el contenedor de instalación..."
    apt-get update -qq || die "No se pudo actualizar apt en el contenedor de instalación"
    apt-get install -y -qq --no-install-recommends ca-certificates curl unzip \
        || die "No se pudieron instalar curl/unzip"
fi

mkdir -p \
    "${SERVER_DIR}/data" \
    "${SERVER_DIR}/etc/modules" \
    "${SERVER_DIR}/logs" \
    "${SERVER_DIR}/temp" \
    || die "No se pudieron crear los directorios del servidor"

data_marker="${DATA_DIR}/.pelican-data-url"
need_data=1

if [[ -f "$data_marker" ]] && [[ "$(<"$data_marker")" == "$CLIENT_DATA_URL" ]]; then
    need_data=0
    for required_data in dbc maps vmaps mmaps; do
        if [[ ! -d "${DATA_DIR}/${required_data}" ]]; then
            need_data=1
            break
        fi
    done
fi

if (( need_data == 1 )); then
    log "Descargando datos de cliente desde: ${CLIENT_DATA_URL}"
    log "Son varios GB y puede tardar bastante; no cierres la instalación."

    tmp_zip="${SERVER_DIR}/.client-data.zip"
    curl --fail --location --retry 3 --retry-delay 5 \
        --output "$tmp_zip" "$CLIENT_DATA_URL" \
        || die "Falló la descarga de los datos de cliente"

    log "Extrayendo datos de cliente..."
    # Si se cambió de URL, elimina versiones anteriores de los directorios
    # conocidos para no mezclar archivos de dos extracciones distintas.
    for data_dir in dbc maps vmaps mmaps Cameras; do
        rm -rf -- "${DATA_DIR:?}/${data_dir:?}"
    done

    unzip -q -o "$tmp_zip" -d "$DATA_DIR" \
        || die "Falló la extracción del ZIP de datos de cliente"
    rm -f -- "$tmp_zip"
    tmp_zip=""

    for required_data in dbc maps vmaps mmaps; do
        if [[ ! -d "${DATA_DIR}/${required_data}" ]]; then
            die "El paquete de datos no contiene la carpeta '${required_data}'. Revisa CLIENT_DATA_URL"
        fi
    done

    printf '%s' "$CLIENT_DATA_URL" > "$data_marker" \
        || die "No se pudo escribir el marcador de versión de datos"
fi

# El runtime de la imagen usa el usuario container (UID/GID 1000). El script
# de instalación corre como root, así que deja el volumen con esos permisos.
chown -R "${SERVER_UID}:${SERVER_GID}" "$SERVER_DIR" \
    || die "No se pudieron ajustar los permisos de ${SERVER_DIR}"

log "Instalación completada."
log "Datos de cliente disponibles en ${DATA_DIR}."
log "El arranque migrará las tablas; recuerda tener listas las 4 bases MySQL (auth, world, characters y playerbots)."

exit 0
