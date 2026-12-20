#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Instalador autocompilado para el egg de Pelican.
# Se ejecuta como root en un contenedor de instalación Ubuntu 24.04.
#
# - Descarga el fork de Playerbots y los módulos con los commits fijados.
# - Compila authserver, worldserver y dbimport.
# - Deja en /mnt/server el servidor listo para ejecutarse con el Yolk público
#   ghcr.io/pelican-eggs/yolks:ubuntu.
#
# No instala MySQL ni crea cuentas de juego.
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
BUILD_ROOT="/home/container"
CLIENT_DATA_DIR="${SERVER_DIR}/client-data"
CLIENT_DATA_URL="${CLIENT_DATA_URL:-https://github.com/wowgaming/client-data/releases/download/v20.0/data.zip}"
INCLUDE_EXTRAS="${INCLUDE_EXTRAS:-1}"
BUILD_JOBS="${BUILD_JOBS:-2}"

export DEBIAN_FRONTEND=noninteractive

case "$INCLUDE_EXTRAS" in
    0|1) ;;
    *) die "INCLUDE_EXTRAS debe ser 0 o 1 (valor recibido: ${INCLUDE_EXTRAS})" ;;
esac

if [[ ! "$BUILD_JOBS" =~ ^[1-9][0-9]*$ ]]; then
    die "BUILD_JOBS debe ser un entero positivo (valor recibido: ${BUILD_JOBS})"
fi

tmp_zip=""
cleanup() {
    if [[ -n "$tmp_zip" ]]; then
        rm -f -- "$tmp_zip" || true
    fi
}
trap cleanup EXIT

log "Instalando toolchain y dependencias de compilación (esto puede tardar varios minutos)..."
apt-get update -qq || die "Falló apt-get update en el contenedor de instalación"
apt-get install -y -qq --no-install-recommends \
    build-essential libtool ninja-build cmake cmake-data clang git lsb-base \
    curl unzip ca-certificates tzdata \
    default-mysql-client openssl default-libmysqlclient-dev \
    libboost-all-dev libssl-dev libmysql++-dev libreadline-dev \
    zlib1g-dev libbz2-dev libncurses5-dev liblzma-dev \
    || die "No se pudieron instalar las dependencias de compilación"

if [[ -e "$BUILD_ROOT" ]]; then
    mkdir -p "$BUILD_ROOT" || die "No se pudo acceder a ${BUILD_ROOT}"
    if [[ -n "$(ls -A "$BUILD_ROOT")" ]]; then
        die "${BUILD_ROOT} ya existe y no está vacío en el contenedor de instalación"
    fi
else
    mkdir -p "$BUILD_ROOT" || die "No se pudo crear ${BUILD_ROOT}"
fi

# @@SOURCES_LOCK_BLOCK@@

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

    if [[ -f "${dir}/.gitmodules" ]]; then
        git -C "$dir" submodule update --init --recursive --depth 1 -q
    fi

    log "Fuente lista: ${dir} @ $(git -C "$dir" rev-parse --short=12 HEAD)"
}

log "Descargando core y módulos fijados..."
while read -r tier dest repo ref; do
    if [[ -z "${tier:-}" ]] || [[ "$tier" == \#* ]]; then
        continue
    fi

    if [[ "$tier" == "extra" && "$INCLUDE_EXTRAS" == "0" ]]; then
        log "Omitiendo módulo extra: ${dest}"
        continue
    fi

    if [[ "$tier" != "core" && "$tier" != "extra" ]]; then
        die "Tier desconocido en sources.lock: ${tier}"
    fi

    if [[ -z "${repo:-}" || -z "${ref:-}" || -z "${dest:-}" ]]; then
        die "Línea incompleta en sources.lock"
    fi

    if [[ "$dest" == "." ]]; then
        fetch_repo "$repo" "$ref" "$BUILD_ROOT"
    else
        fetch_repo "$repo" "$ref" "${BUILD_ROOT}/modules/${dest}"
    fi
done < /tmp/sources.lock

log "Compilando AzerothCore + Playerbots + módulos (BUILD_JOBS=${BUILD_JOBS})."
log "Esto es la parte más larga de la instalación; no cierres la instalación."
cmake -S "$BUILD_ROOT" -B "${BUILD_ROOT}/build" -G Ninja \
    -DCMAKE_INSTALL_PREFIX="$BUILD_ROOT" \
    -DAPPS_BUILD=all \
    -DTOOLS_BUILD=db-only \
    -DSCRIPTS=static \
    -DMODULES=static \
    -DWITH_WARNINGS=0 \
    -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_CXX_COMPILER=clang++ \
    -DCMAKE_C_COMPILER=clang \
    -DBoost_USE_STATIC_LIBS=ON \
    -DCMAKE_CXX_FLAGS="-w" \
    || die "Falló la configuración de CMake"

cmake --build "${BUILD_ROOT}/build" -j "$BUILD_JOBS" \
    || die "Falló la compilación de AzerothCore"

cmake --install "${BUILD_ROOT}/build" \
    || die "Falló la instalación de AzerothCore"

for required_bin in authserver worldserver dbimport; do
    if [[ ! -x "${BUILD_ROOT}/bin/${required_bin}" ]]; then
        die "No se generó el binario ${BUILD_ROOT}/bin/${required_bin}"
    fi
done

# Configuraciones de módulos que CMake no haya instalado automáticamente.
log "Preparando configuraciones de módulos..."
mkdir -p "${BUILD_ROOT}/etc/modules"
find "${BUILD_ROOT}/modules" -type f -path '*/conf/*.conf.dist' \
    -exec cp -n {} "${BUILD_ROOT}/etc/modules/" \;

if [[ -f "${BUILD_ROOT}/src/tools/dbimport/dbimport.conf.dist" ]]; then
    cp -f -- "${BUILD_ROOT}/src/tools/dbimport/dbimport.conf.dist" "${BUILD_ROOT}/etc/dbimport.conf.dist"
fi

# ---------------------------------------------------------------------------
# Runtime autónomo: cliente MySQL y librerías compartidas que el Yolk público
# podría no traer. Se cargan con LD_LIBRARY_PATH desde start.sh.
# ---------------------------------------------------------------------------
RUNTIME_DIR="${BUILD_ROOT}/runtime"
RUNTIME_BIN_DIR="${RUNTIME_DIR}/bin"
RUNTIME_LIB_DIR="${RUNTIME_DIR}/lib"

log "Empaquetando cliente MySQL y librerías de ejecución..."
mkdir -p "$RUNTIME_BIN_DIR" "$RUNTIME_LIB_DIR"

for client_name in mysql mariadb; do
    client_src="$(command -v "$client_name" || true)"
    if [[ -n "$client_src" ]]; then
        cp -L -- "$client_src" "${RUNTIME_BIN_DIR}/${client_name}" \
            || die "No se pudo copiar el cliente MySQL ${client_name}"
        chmod 755 "${RUNTIME_BIN_DIR}/${client_name}"
    fi
done

if [[ ! -x "${RUNTIME_BIN_DIR}/mysql" && -x "${RUNTIME_BIN_DIR}/mariadb" ]]; then
    ln -s mariadb "${RUNTIME_BIN_DIR}/mysql"
fi

if [[ ! -x "${RUNTIME_BIN_DIR}/mysql" ]]; then
    die "No se encontró el cliente mysql/mariadb en el contenedor de instalación"
fi

# Módulos de proveedor de OpenSSL (el cliente y los servidores pueden cargarlos).
ossl_dir="$(find /usr/lib -type d -name ossl-modules 2>/dev/null | head -n 1 || true)"
if [[ -n "$ossl_dir" ]]; then
    mkdir -p "${RUNTIME_LIB_DIR}/ossl-modules"
    find "$ossl_dir" -maxdepth 1 -type f -name '*.so' \
        -exec cp -L {} "${RUNTIME_LIB_DIR}/ossl-modules/" \; 2>/dev/null || true
fi

bundle_libs() {
    local binary="$1"
    local list_file
    list_file="$(mktemp)"

    ldd "$binary" 2>/dev/null \
        | awk '/=> \// {print $3} /^\// {print $1}' \
        | sort -u > "$list_file" || true

    while IFS= read -r lib; do
        [[ -f "$lib" ]] || continue
        base="$(basename "$lib")"

        # glibc, loader, NSS y utilidades del sistema se usan del Yolk.
        case "$base" in
            ld-linux*|libc.so.*|libm.so.*|libpthread.so.*|libdl.so.*|librt.so.*|libresolv.so.*|libnss_*|linux-vdso*) continue ;;
        esac

        if [[ ! -e "${RUNTIME_LIB_DIR}/${base}" ]]; then
            cp -L -- "$lib" "${RUNTIME_LIB_DIR}/${base}" || true
        fi
    done < "$list_file"

    rm -f -- "$list_file"
}

for runtime_binary in \
    "${BUILD_ROOT}/bin/authserver" \
    "${BUILD_ROOT}/bin/worldserver" \
    "${BUILD_ROOT}/bin/dbimport" \
    "${RUNTIME_BIN_DIR}/mysql"; do
    bundle_libs "$runtime_binary"
done

if [[ -x "${RUNTIME_BIN_DIR}/mariadb" ]]; then
    bundle_libs "${RUNTIME_BIN_DIR}/mariadb"
fi

find "${BUILD_ROOT}/modules" -type d -name .git -prune -exec rm -rf {} +

# ---------------------------------------------------------------------------
# Copia al volumen del servidor (/mnt/server -> /home/container en ejecución)
# ---------------------------------------------------------------------------
log "Copiando binarios, SQL, módulos y runtime a ${SERVER_DIR}..."
mkdir -p "$SERVER_DIR" || die "No se pudo crear ${SERVER_DIR}"

# Se reemplazan binarios, datos, módulos y runtime. La configuración existente
# de etc/ se conserva en reinstalaciones.
rm -rf -- "${SERVER_DIR:?}/bin" "${SERVER_DIR:?}/data" "${SERVER_DIR:?}/modules" "${SERVER_DIR:?}/runtime"
cp -a -- "${BUILD_ROOT}/bin" "${SERVER_DIR}/bin" || die "No se pudo copiar bin/"
cp -a -- "${BUILD_ROOT}/data" "${SERVER_DIR}/data" || die "No se pudo copiar data/"
cp -a -- "${BUILD_ROOT}/modules" "${SERVER_DIR}/modules" || die "No se pudo copiar modules/"
cp -a -- "${BUILD_ROOT}/runtime" "${SERVER_DIR}/runtime" || die "No se pudo copiar runtime/"

mkdir -p "${SERVER_DIR}/etc" || die "No se pudo crear ${SERVER_DIR}/etc"
cp -Rn -- "${BUILD_ROOT}/etc/." "${SERVER_DIR}/etc/" || die "No se pudo copiar etc/"

# @@START_SCRIPT_BLOCK@@

# ---------------------------------------------------------------------------
# Datos de cliente (dbc, maps, vmaps, mmaps)
# ---------------------------------------------------------------------------
mkdir -p "$CLIENT_DATA_DIR" || die "No se pudo crear ${CLIENT_DATA_DIR}"

data_marker="${CLIENT_DATA_DIR}/.pelican-data-url"
need_data=1

if [[ -f "$data_marker" ]] && [[ "$(<"$data_marker")" == "$CLIENT_DATA_URL" ]]; then
    need_data=0
    for required_data in dbc maps vmaps mmaps; do
        if [[ ! -d "${CLIENT_DATA_DIR}/${required_data}" ]]; then
            need_data=1
            break
        fi
    done
fi

if (( need_data == 1 )); then
    log "Descargando datos de cliente desde: ${CLIENT_DATA_URL}"
    log "Son varios GB y puede tardar bastante."
    tmp_zip="${SERVER_DIR}/.client-data.zip"

    curl --fail --location --retry 3 --retry-delay 5 \
        --output "$tmp_zip" "$CLIENT_DATA_URL" \
        || die "Falló la descarga de los datos de cliente"

    log "Extrayendo datos de cliente..."
    for data_dir in dbc maps vmaps mmaps Cameras; do
        rm -rf -- "${CLIENT_DATA_DIR:?}/${data_dir:?}"
    done

    unzip -q -o "$tmp_zip" -d "$CLIENT_DATA_DIR" \
        || die "Falló la extracción del ZIP de datos de cliente"
    rm -f -- "$tmp_zip"
    tmp_zip=""

    for required_data in dbc maps vmaps mmaps; do
        [[ -d "${CLIENT_DATA_DIR}/${required_data}" ]] \
            || die "El paquete de datos no contiene la carpeta '${required_data}'. Revisa CLIENT_DATA_URL"
    done

    printf '%s' "$CLIENT_DATA_URL" > "$data_marker" \
        || die "No se pudo escribir el marcador de datos de cliente"
fi

# El usuario del Yolk público puede tener un UID distinto al del install.
# Se deja el volumen legible/escribible para el usuario que ejecute el servidor.
chown -R 1000:1000 "$SERVER_DIR" 2>/dev/null || true
chmod -R a+rwX "$SERVER_DIR" || die "No se pudieron ajustar los permisos de ${SERVER_DIR}"

log "Instalación autocompilada completada."
log "El servidor se arrancará con: bash /home/container/start.sh"
log "Recuerda tener un servidor MySQL accesible; el arranque comprobará/creará las 4 bases si el usuario tiene permisos."

exit 0
