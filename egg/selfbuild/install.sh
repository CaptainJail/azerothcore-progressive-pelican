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

cat > /tmp/sources.lock <<'PELICAN_SOURCES_LOCK_EOF'
# Fuentes fijadas para construir el Yolk.
# Formato: <tier> <destino> <repositorio> <commit>
# tier=core  -> siempre se compila
# tier=extra -> se compila si INCLUDE_EXTRAS=1 (por defecto)
#
# Para actualizar: cambia el commit por el de una combinación que hayas compilado y probado.
# No se recomienda usar ramas flotantes en producción.
core . https://github.com/mod-playerbots/azerothcore-wotlk.git 020e207d73eb66a1b69abce654df262aba905259
core mod-playerbots https://github.com/mod-playerbots/mod-playerbots.git 43b4ac6485330712854280fb476ba8fbf5188350
core mod-individual-progression https://github.com/ZhengPeiRu21/mod-individual-progression.git 6075543c588d60af6a543bb6892839d1fe2c8e44
core mod-ale https://github.com/azerothcore/mod-ale.git d7ebd2365554fb6190bffb50b9ce847b094d1eef

extra mod-challenges https://github.com/buildthehomelab/wow-mod-challenges.git 4a87040da41d087fb5e7560dc81cbd825b3838a5
extra mod-autobalance https://github.com/azerothcore/mod-autobalance.git b421245d7466eb423aa2c51a153de85bb62f1653
extra mod-aoe-loot https://github.com/azerothcore/mod-aoe-loot.git 957f9a1a686141d96c8b55e9431bfe2a0fb26e46
extra mod-dungeon-clear https://github.com/jrad7/mod-dungeon-clear.git dced92d7f7b4ddf3582d1d15f0024f0926a0bb57
extra mod-rndbot-sync https://github.com/Yuof/mod-rndbot-sync.git c58707392ac61ab7f913dd78cc9a5625afe585ab
extra mod-era-events https://github.com/buildthehomelab/wow-mod-era-events.git c6fe393ee271dd7c20f3556f5aa30942844f1643
extra mod-individual-progression-announce https://github.com/borrowjack/mod-individual-progression-announce.git 744833b053c3d989e1b3ee18a7fadfb33b474efc
extra mod-forever-journal https://github.com/buildthehomelab/wow-mod-forever-journal.git 36d0f1d4c12f96259bd30ec0681feac2fac73058
extra mod-ah-bot-plus https://github.com/NathanHandley/mod-ah-bot-plus.git f685832994c825f90aa5a3dc0e1620aa568e875b
extra mod-hardcore https://github.com/Zindokar/mod-hardcore.git 7861e135cf9ac4e4fbb680833e91ed34cfd32578
extra mod-levelsync https://github.com/Lichborne-AC/mod-levelsync.git 27b50ebda9eb0146101bf269e713e284abdf5381
PELICAN_SOURCES_LOCK_EOF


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

cat > "${SERVER_DIR}/start.sh" <<'PELICAN_START_SH_EOF'
#!/usr/bin/env bash
set -Eeuo pipefail

# ---------------------------------------------------------------------------
# Arranque del servidor AzerothCore progresivo con Playerbots.
# Se ejecuta como usuario container, dentro de /home/container.
#
# Dos modos:
#   image     -> Yolk construido con el Dockerfile del repo; bins en /azerothcore.
#   selfbuild -> el egg autocompiló el servidor en el volumen (/home/container).
# ---------------------------------------------------------------------------
SERVER_DIR="/home/container"
CONFIG_DIR="${SERVER_DIR}/etc"
MODULE_CONFIG_DIR="${CONFIG_DIR}/modules"
LOGS_DIR="${SERVER_DIR}/logs"
TEMP_DIR="${SERVER_DIR}/temp"

if [[ -x "${SERVER_DIR}/bin/worldserver" ]]; then
    RUN_MODE="selfbuild"
    ACORE_HOME="${SERVER_DIR}"
    ACORE_BIN="${SERVER_DIR}/bin"
    DATA_DIR="${SERVER_DIR}/client-data"
    MYSQL_BIN="${SERVER_DIR}/runtime/bin/mysql"
    if [[ ! -x "$MYSQL_BIN" && -x "${SERVER_DIR}/runtime/bin/mariadb" ]]; then
        MYSQL_BIN="${SERVER_DIR}/runtime/bin/mariadb"
    fi
    if [[ -d "${SERVER_DIR}/runtime/lib" ]]; then
        export LD_LIBRARY_PATH="${SERVER_DIR}/runtime/lib${LD_LIBRARY_PATH:+:${LD_LIBRARY_PATH}}"
    fi
    if [[ -d "${SERVER_DIR}/runtime/lib/ossl-modules" ]]; then
        export OPENSSL_MODULES="${SERVER_DIR}/runtime/lib/ossl-modules"
    fi
    if [[ -d "${SERVER_DIR}/runtime/bin" ]]; then
        export PATH="${SERVER_DIR}/runtime/bin:${PATH}"
    fi
else
    RUN_MODE="image"
    ACORE_HOME="/azerothcore"
    ACORE_BIN="${ACORE_HOME}/env/dist/bin"
    DATA_DIR="${SERVER_DIR}/data"
    MYSQL_BIN="${MYSQL_BIN:-/usr/bin/mysql}"
fi

log() {
    printf '[start] %s\n' "$*"
}

warn() {
    printf '[start] WARN: %s\n' "$*" >&2
}

die() {
    printf '[start] ERROR: %s\n' "$*" >&2
    exit 1
}

validate_flag() {
    local name="$1"
    local value="$2"

    case "$value" in
        0|1) ;;
        *) die "${name} debe ser 0 o 1 (valor recibido: ${value})" ;;
    esac
}

check_uint() {
    local name="$1"
    local value="$2"
    local min="$3"
    local max="$4"

    if [[ ! "$value" =~ ^(0|[1-9][0-9]*)$ ]]; then
        die "${name} debe ser un número entero válido (valor recibido: ${value})"
    fi
    if (( value < min || value > max )); then
        die "${name} debe estar entre ${min} y ${max} (valor recibido: ${value})"
    fi
}

matches() {
    grep -Eq -- "$1" <<< "$2"
}

set_conf() {
    local file="$1"
    local key="$2"
    local value="$3"
    local key_re
    local value_esc

    [[ -f "$file" ]] || die "No existe el archivo de configuración: ${file}"

    # Las claves gestionadas solo usan letras, números y puntos.
    key_re="$(printf '%s' "$key" | sed -e 's/[.]/\\./g')"
    value_esc="$(printf '%s' "$value" | sed -e 's/[\\&|]/\\&/g')"

    if grep -Eq "^[[:space:]]*${key_re}[[:space:]]*=" "$file"; then
        sed -i -E "s|^[[:space:]]*${key_re}[[:space:]]*=.*$|${key} = ${value_esc}|" "$file"
    else
        printf '\n%s = %s\n' "$key" "$value" >> "$file"
    fi
}

patch_if_present() {
    local file="$1"
    local key="$2"
    local value="$3"

    if [[ ! -f "$file" ]]; then
        warn "No existe ${file}; se omite ${key}. ¿Se compiló la imagen sin ese módulo?"
        return 0
    fi

    set_conf "$file" "$key" "$value"
}

mysql_cmd() {
    MYSQL_PWD="$DB_PASSWORD" "$MYSQL_BIN" \
        --protocol=TCP \
        --connect-timeout=5 \
        -h "$DB_HOST" \
        -P "$DB_PORT" \
        -u "$DB_USER" \
        "$@"
}

# ---------------------------------------------------------------------------
# Variables y validación
# ---------------------------------------------------------------------------
cd "$SERVER_DIR" || die "No se puede entrar en ${SERVER_DIR}"

# En modo selfbuild el entrypoint de la imagen no existe: el propio start.sh
# crea los .conf iniciales a partir de los .conf.dist.
mkdir -p "$CONFIG_DIR/modules" "$LOGS_DIR" "$TEMP_DIR" "$DATA_DIR" \
    || die "No se pudieron preparar los directorios persistentes"

while IFS= read -r -d '' dist; do
    conf="${dist%.dist}"
    if [[ ! -e "$conf" ]]; then
        cp -- "$dist" "$conf" || die "No se pudo crear ${conf}"
    fi
done < <(find "$CONFIG_DIR" -type f -name '*.conf.dist' -print0)

for required_config in \
    "${CONFIG_DIR}/worldserver.conf" \
    "${CONFIG_DIR}/authserver.conf" \
    "${CONFIG_DIR}/dbimport.conf" \
    "${CONFIG_DIR}/modules/playerbots.conf" \
    "${CONFIG_DIR}/modules/individualProgression.conf"; do
    [[ -f "$required_config" ]] || die "Falta la configuración requerida: ${required_config}"
done

[[ -x "$MYSQL_BIN" ]] || die "No se encuentra el cliente de MySQL ejecutable en ${MYSQL_BIN}"

[[ -n "${DB_HOST:-}" ]] || die "Falta la variable obligatoria DB_HOST. Configúrala en el egg."
[[ -n "${DB_USER:-}" ]] || die "Falta la variable obligatoria DB_USER. Configúrala en el egg."
[[ -n "${DB_PASSWORD:-}" ]] || die "Falta la variable obligatoria DB_PASSWORD. Configúrala en el egg."
[[ -n "${SERVER_ADDRESS:-}" ]] || die "Falta la variable obligatoria SERVER_ADDRESS. Configúrala en el egg."

DB_PORT="${DB_PORT:-3306}"
DB_AUTH_NAME="${DB_AUTH_NAME:-acore_auth}"
DB_WORLD_NAME="${DB_WORLD_NAME:-acore_world}"
DB_CHARACTERS_NAME="${DB_CHARACTERS_NAME:-acore_characters}"
DB_PLAYERBOTS_NAME="${DB_PLAYERBOTS_NAME:-acore_playerbots}"

# En Pelican, SERVER_PORT es la asignación primaria. Para un cliente WoW
# estándar esa asignación debe ser 3724.
SERVER_PORT="${SERVER_PORT:-3724}"
WORLD_PORT="${WORLD_PORT:-8085}"
REALM_NAME="${REALM_NAME:-AzerothCore Progresivo}"
PROGRESSION_LIMIT="${PROGRESSION_LIMIT:-7}"

BOTS_MIN="${BOTS_MIN:-50}"
BOTS_MAX="${BOTS_MAX:-50}"
BOTS_ONLY_WITH_PLAYERS="${BOTS_ONLY_WITH_PLAYERS:-1}"
ADDCLASS_POOL_SIZE="${ADDCLASS_POOL_SIZE:-5}"
RNDBOT_SYNC_ENABLED="${RNDBOT_SYNC_ENABLED:-1}"
AUTOBALANCE_ENABLED="${AUTOBALANCE_ENABLED:-1}"
AOE_LOOT_ENABLED="${AOE_LOOT_ENABLED:-1}"
DUNGEON_CLEAR_ENABLED="${DUNGEON_CLEAR_ENABLED:-1}"
ERA_EVENTS_ENABLED="${ERA_EVENTS_ENABLED:-1}"
JOURNAL_ENABLED="${JOURNAL_ENABLED:-1}"
LEVELSYNC_ENABLED="${LEVELSYNC_ENABLED:-1}"
LEVELSYNC_ALLOW_MONEY="${LEVELSYNC_ALLOW_MONEY:-0}"
HARDCORE_ENABLED="${HARDCORE_ENABLED:-1}"
AHBOT_ENABLED="${AHBOT_ENABLED:-0}"
AHBOT_BUYER_ENABLED="${AHBOT_BUYER_ENABLED:-0}"
DISABLE_RDF="${DISABLE_RDF:-1}"
AHBOT_GUIDS="${AHBOT_GUIDS:-0}"
DB_AUTO_CREATE="${DB_AUTO_CREATE:-1}"
XP_RATE="${XP_RATE:-0.5}"
VANILLA_POWER_ADJUSTMENT="${VANILLA_POWER_ADJUSTMENT:-0.9}"
VANILLA_HEALING_ADJUSTMENT="${VANILLA_HEALING_ADJUSTMENT:-0.9}"

validate_flag BOTS_ONLY_WITH_PLAYERS "$BOTS_ONLY_WITH_PLAYERS"
validate_flag RNDBOT_SYNC_ENABLED "$RNDBOT_SYNC_ENABLED"
validate_flag AUTOBALANCE_ENABLED "$AUTOBALANCE_ENABLED"
validate_flag AOE_LOOT_ENABLED "$AOE_LOOT_ENABLED"
validate_flag DUNGEON_CLEAR_ENABLED "$DUNGEON_CLEAR_ENABLED"
validate_flag ERA_EVENTS_ENABLED "$ERA_EVENTS_ENABLED"
validate_flag JOURNAL_ENABLED "$JOURNAL_ENABLED"
validate_flag LEVELSYNC_ENABLED "$LEVELSYNC_ENABLED"
validate_flag LEVELSYNC_ALLOW_MONEY "$LEVELSYNC_ALLOW_MONEY"
validate_flag HARDCORE_ENABLED "$HARDCORE_ENABLED"
validate_flag AHBOT_ENABLED "$AHBOT_ENABLED"
validate_flag AHBOT_BUYER_ENABLED "$AHBOT_BUYER_ENABLED"
validate_flag DISABLE_RDF "$DISABLE_RDF"
validate_flag DB_AUTO_CREATE "$DB_AUTO_CREATE"

if [[ ! "$XP_RATE" =~ ^(0|[1-9][0-9]*)([.][0-9]+)?$ ]]; then
    die "XP_RATE debe ser un número positivo (valor recibido: ${XP_RATE})"
fi

check_uint DB_PORT "$DB_PORT" 1 65535
check_uint SERVER_PORT "$SERVER_PORT" 1 65535
check_uint WORLD_PORT "$WORLD_PORT" 1 65535
check_uint PROGRESSION_LIMIT "$PROGRESSION_LIMIT" 0 18
check_uint BOTS_MIN "$BOTS_MIN" 0 1000
check_uint BOTS_MAX "$BOTS_MAX" 0 1000
check_uint ADDCLASS_POOL_SIZE "$ADDCLASS_POOL_SIZE" 0 100

if (( SERVER_PORT == WORLD_PORT )); then
    die "SERVER_PORT (auth) y WORLD_PORT (mundo) no pueden ser el mismo puerto"
fi

if [[ "$SERVER_PORT" != "3724" ]]; then
    warn "SERVER_PORT=${SERVER_PORT}: el cliente WoW 3.3.5a estándar espera el auth en 3724. La asignación primaria debería ser 3724 salvo que uses un launcher/cliente especial"
fi

if (( BOTS_MIN > BOTS_MAX )); then
    warn "BOTS_MIN (${BOTS_MIN}) es mayor que BOTS_MAX (${BOTS_MAX}); se intercambian"
    tmp="$BOTS_MIN"
    BOTS_MIN="$BOTS_MAX"
    BOTS_MAX="$tmp"
fi

matches '^[A-Za-z0-9_.:-]+$' "$DB_HOST" || die "DB_HOST contiene caracteres no permitidos"
matches '^[A-Za-z0-9._-]+$' "$DB_USER" || die "DB_USER contiene caracteres no permitidos"
if [[ "$DB_PASSWORD" == *";"* ]]; then
    die "DB_PASSWORD no puede contener ';' (se usa como separador de la cadena de conexión)"
fi
if [[ -z "$DB_PASSWORD" ]]; then
    die "DB_PASSWORD está vacía"
fi

for db_name in "$DB_AUTH_NAME" "$DB_WORLD_NAME" "$DB_CHARACTERS_NAME" "$DB_PLAYERBOTS_NAME"; do
    if [[ ${#db_name} -gt 64 ]] || ! matches '^[A-Za-z0-9_]+$' "$db_name"; then
        die "Nombre de base de datos no válido: ${db_name}"
    fi
done

if [[ ${#REALM_NAME} -gt 32 ]] || ! matches '^[A-Za-z0-9 ._-]+$' "$REALM_NAME"; then
    die "REALM_NAME no es válido (máx. 32; usa letras, números, espacio, punto, guion o guion bajo)"
fi

if [[ ${#SERVER_ADDRESS} -gt 255 ]] || ! matches '^[A-Za-z0-9.-]+$' "$SERVER_ADDRESS"; then
    die "SERVER_ADDRESS debe ser una IP IPv4 o un dominio (sin esquema, ruta ni espacios)"
fi

if [[ ! "$AHBOT_GUIDS" =~ ^[0-9]+(,[0-9]+)*$ ]]; then
    die "AHBOT_GUIDS debe ser una lista de GUIDs separados por comas, sin espacios (ejemplo: 3,4)"
fi

# Techo de nivel asociado al techo de progresión:
#   etapas 1-7   -> Vanilla  (60)
#   etapas 8-12  -> TBC      (70)
#   etapas 13-18 -> WotLK    (80)
#   0            -> sin techo de progresión -> 80
if (( PROGRESSION_LIMIT == 0 || PROGRESSION_LIMIT >= 13 )); then
    ERA_LEVEL=80
    ERA_LABEL="WotLK / abierto"
elif (( PROGRESSION_LIMIT >= 8 )); then
    ERA_LEVEL=70
    ERA_LABEL="TBC"
else
    ERA_LEVEL=60
    ERA_LABEL="Vanilla"
fi

# Si la imagen se compiló sin extras, no hay módulo rndbot-sync: se usa el
# sync integrado de Playerbots en lugar de dejar los bots sin gestión de nivel.
if [[ "$RNDBOT_SYNC_ENABLED" == "1" && ! -f "${MODULE_CONFIG_DIR}/mod_rndbot_sync.conf" ]]; then
    warn "mod-rndbot-sync no está presente en esta imagen; se usará Playerbots.SyncLevelWithPlayers"
    RNDBOT_SYNC_ENABLED=0
fi

log "Modo de ejecución: ${RUN_MODE}"
log "Progresión: PROGRESSION_LIMIT=${PROGRESSION_LIMIT} (${ERA_LABEL}); nivel máximo=${ERA_LEVEL}"
log "Puertos: auth=${SERVER_PORT}, mundo=${WORLD_PORT}; realmlist=${SERVER_ADDRESS}"
log "Bots aleatorios: min=${BOTS_MIN}, max=${BOTS_MAX}, max level=${ERA_LEVEL}; addclass pool=${ADDCLASS_POOL_SIZE}"
log "Flags: autobalance=${AUTOBALANCE_ENABLED}, aoe-loot=${AOE_LOOT_ENABLED}, dungeon-clear=${DUNGEON_CLEAR_ENABLED}, era-events=${ERA_EVENTS_ENABLED}, journal=${JOURNAL_ENABLED}, levelsync=${LEVELSYNC_ENABLED}, rndbot-sync=${RNDBOT_SYNC_ENABLED}, hardcore=${HARDCORE_ENABLED}, ahbot=${AHBOT_ENABLED}"
log "Dificultad: XP global=${XP_RATE}, power/Healing Vanilla=${VANILLA_POWER_ADJUSTMENT}/${VANILLA_HEALING_ADJUSTMENT}"

# Cadenas de conexión al estilo AzerothCore: host;puerto;usuario;clave;base
LOGIN_DB="${DB_HOST};${DB_PORT};${DB_USER};${DB_PASSWORD};${DB_AUTH_NAME}"
WORLD_DB="${DB_HOST};${DB_PORT};${DB_USER};${DB_PASSWORD};${DB_WORLD_NAME}"
CHARACTER_DB="${DB_HOST};${DB_PORT};${DB_USER};${DB_PASSWORD};${DB_CHARACTERS_NAME}"
PLAYERBOTS_DB="${DB_HOST};${DB_PORT};${DB_USER};${DB_PASSWORD};${DB_PLAYERBOTS_NAME}"

# Se pasan por entorno para no escribir credenciales en archivos. ConfigMgr de
# AzerothCore aplica estas variables AC_* por encima de los .conf.
export AC_LOGIN_DATABASE_INFO="$LOGIN_DB"
export AC_WORLD_DATABASE_INFO="$WORLD_DB"
export AC_CHARACTER_DATABASE_INFO="$CHARACTER_DB"
export AC_PLAYERBOTS_DATABASE_INFO="$PLAYERBOTS_DB"
export AC_DATA_DIR="$DATA_DIR"
export AC_LOGS_DIR="$LOGS_DIR"
export AC_TEMP_DIR="$TEMP_DIR"
export AC_DISABLE_INTERACTIVE=1
export AC_CLOSE_IDLE_CONNECTIONS=0

# ---------------------------------------------------------------------------
# Espera a MySQL y comprueba las cuatro bases de datos
# ---------------------------------------------------------------------------
log "Esperando a MySQL en ${DB_HOST}:${DB_PORT}..."
db_ready=0
for _ in $(seq 1 30); do
    if mysql_cmd -N -s -e 'SELECT 1' >/dev/null 2>&1; then
        db_ready=1
        break
    fi
    sleep 2
done
(( db_ready == 1 )) || die "No se pudo conectar a MySQL en ${DB_HOST}:${DB_PORT}. Revisa DB_HOST, DB_PORT, DB_USER, DB_PASSWORD y que MySQL sea accesible desde el contenedor"

missing_dbs=()
for db_name in "$DB_AUTH_NAME" "$DB_WORLD_NAME" "$DB_CHARACTERS_NAME" "$DB_PLAYERBOTS_NAME"; do
    if mysql_cmd -N -s -e "USE \`${db_name}\`" >/dev/null 2>&1; then
        continue
    fi

    if [[ "$DB_AUTO_CREATE" == "1" ]]; then
        log "Base ${db_name} no encontrada; intentando crearla con el usuario de MySQL configurado..."
        if mysql_cmd -e "CREATE DATABASE IF NOT EXISTS \`${db_name}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci" >/dev/null 2>&1 \
            && mysql_cmd -N -s -e "USE \`${db_name}\`" >/dev/null 2>&1; then
            continue
        fi
    fi

    missing_dbs+=("$db_name")
done

if (( ${#missing_dbs[@]} > 0 )); then
    if [[ "$DB_AUTO_CREATE" == "1" ]]; then
        die "Faltan bases de datos y el usuario de MySQL no pudo crearlas: ${missing_dbs[*]}. Concede privilegios de creación sobre esas bases (o crea las 4 bases manualmente y usa DB_AUTO_CREATE=0). Ver docs/operacion.md"
    else
        die "Faltan bases de datos o permisos para: ${missing_dbs[*]}. Créalas manualmente con scripts/create-databases.sql o activa DB_AUTO_CREATE=1. Ver docs/operacion.md"
    fi
fi

for data_dir in dbc maps vmaps mmaps; do
    if [[ ! -d "${DATA_DIR}/${data_dir}" ]]; then
        die "Faltan datos de cliente en ${DATA_DIR}/${data_dir}. Reinstala el servidor desde Pelican para que el script de instalación descargue el paquete de datos (CLIENT_DATA_URL) o copia los datos manualmente"
    fi
done

# ---------------------------------------------------------------------------
# Configuración base de AzerothCore
# ---------------------------------------------------------------------------
log "Aplicando configuración base..."
set_conf "${CONFIG_DIR}/worldserver.conf" "RealmID" "1"
set_conf "${CONFIG_DIR}/worldserver.conf" "WorldServerPort" "$WORLD_PORT"
set_conf "${CONFIG_DIR}/worldserver.conf" "BindIP" "\"0.0.0.0\""
set_conf "${CONFIG_DIR}/worldserver.conf" "DataDir" "\"${DATA_DIR}\""
set_conf "${CONFIG_DIR}/worldserver.conf" "LogsDir" "\"${LOGS_DIR}\""
set_conf "${CONFIG_DIR}/worldserver.conf" "TempDir" "\"${TEMP_DIR}\""
set_conf "${CONFIG_DIR}/worldserver.conf" "Updates.EnableDatabases" "0"
set_conf "${CONFIG_DIR}/worldserver.conf" "EnablePlayerSettings" "1"
set_conf "${CONFIG_DIR}/worldserver.conf" "MaxPlayerLevel" "$ERA_LEVEL"
set_conf "${CONFIG_DIR}/worldserver.conf" "DBC.EnforceItemAttributes" "0"
set_conf "${CONFIG_DIR}/worldserver.conf" "MySQLExecutable" "\"${MYSQL_BIN}\""

# Curva lenta global de experiencia. Se aplica a todas las fuentes que el core
# permite multiplicar; el historial de misiones se ajusta además con QuestXPFix
# de Individual Progression.
for xp_key in \
    Rate.XP.Kill Rate.XP.Quest Rate.XP.Quest.DF Rate.XP.Explore Rate.XP.Pet \
    Rate.XP.BattlegroundKillAV Rate.XP.BattlegroundKillWSG Rate.XP.BattlegroundKillAB \
    Rate.XP.BattlegroundKillEOTS Rate.XP.BattlegroundKillSOTA Rate.XP.BattlegroundKillIC \
    Rate.XP.BattlegroundBonus; do
    set_conf "${CONFIG_DIR}/worldserver.conf" "$xp_key" "$XP_RATE"
done

set_conf "${CONFIG_DIR}/authserver.conf" "RealmServerPort" "$SERVER_PORT"
set_conf "${CONFIG_DIR}/authserver.conf" "BindIP" "\"0.0.0.0\""
set_conf "${CONFIG_DIR}/authserver.conf" "LogsDir" "\"${LOGS_DIR}\""
set_conf "${CONFIG_DIR}/authserver.conf" "TempDir" "\"${TEMP_DIR}\""
set_conf "${CONFIG_DIR}/authserver.conf" "Updates.EnableDatabases" "0"

set_conf "${CONFIG_DIR}/dbimport.conf" "LogsDir" "\"${LOGS_DIR}\""
set_conf "${CONFIG_DIR}/dbimport.conf" "TempDir" "\"${TEMP_DIR}\""
set_conf "${CONFIG_DIR}/dbimport.conf" "MySQLExecutable" "\"${MYSQL_BIN}\""
set_conf "${CONFIG_DIR}/dbimport.conf" "Updates.EnableDatabases" "7"
set_conf "${CONFIG_DIR}/dbimport.conf" "Updates.AllowedModules" '"all"'

# ---------------------------------------------------------------------------
# Configuración de módulos (claves gestionadas por el egg)
# ---------------------------------------------------------------------------
log "Aplicando configuración de módulos..."

# --- Núcleo: Playerbots --------------------------------------------------
PLAYERBOTS_CONF="${MODULE_CONFIG_DIR}/playerbots.conf"
set_conf "$PLAYERBOTS_CONF" "Playerbots.Enabled" "1"
set_conf "$PLAYERBOTS_CONF" "Playerbots.MinRandomBots" "$BOTS_MIN"
set_conf "$PLAYERBOTS_CONF" "Playerbots.MaxRandomBots" "$BOTS_MAX"
set_conf "$PLAYERBOTS_CONF" "Playerbots.AddClassAccountPoolSize" "$ADDCLASS_POOL_SIZE"
set_conf "$PLAYERBOTS_CONF" "Playerbots.DisabledWithoutRealPlayer" "$BOTS_ONLY_WITH_PLAYERS"
set_conf "$PLAYERBOTS_CONF" "Playerbots.RandomBotMaxLevel" "$ERA_LEVEL"
set_conf "$PLAYERBOTS_CONF" "Playerbots.RandomBotJoinLfg" "0"
set_conf "$PLAYERBOTS_CONF" "Playerbots.RandomBotJoinLfgOutleveledExpansion" "0"
set_conf "$PLAYERBOTS_CONF" "Playerbots.Updates.EnableDatabases" "1"

# Un solo gestor de niveles de bots:
# - rndbot-sync activo: Playerbots.SyncLevelWithPlayers se desactiva.
# - rndbot-sync inactivo: se usa el sync integrado de Playerbots.
if [[ "$RNDBOT_SYNC_ENABLED" == "1" ]]; then
    set_conf "$PLAYERBOTS_CONF" "Playerbots.SyncLevelWithPlayers" "0"
else
    set_conf "$PLAYERBOTS_CONF" "Playerbots.SyncLevelWithPlayers" "1"
fi

# El módulo rndbot-sync se desactiva solo si LevelBrackets o ResetBotLevel
# están activos; se dejan siempre desactivados para evitar dos gestores.
set_conf "$PLAYERBOTS_CONF" "Playerbots.LevelBrackets.Enabled" "0"
set_conf "$PLAYERBOTS_CONF" "Playerbots.ResetBotLevel.Enabled" "0"

# Sin rndbot-sync no hay gestión automática de DK; se bloquean hasta que el
# techo de progresión alcance WotLK.
if [[ "$RNDBOT_SYNC_ENABLED" != "1" && "$ERA_LEVEL" -lt 80 ]]; then
    set_conf "$PLAYERBOTS_CONF" "Playerbots.DisableDeathKnightLogin" "1"
else
    set_conf "$PLAYERBOTS_CONF" "Playerbots.DisableDeathKnightLogin" "0"
fi

# --- Núcleo: Individual Progression --------------------------------------
PROGRESSION_CONF="${MODULE_CONFIG_DIR}/individualProgression.conf"
set_conf "$PROGRESSION_CONF" "IndividualProgression.Enable" "1"
set_conf "$PROGRESSION_CONF" "IndividualProgression.ProgressionLimit" "$PROGRESSION_LIMIT"
set_conf "$PROGRESSION_CONF" "IndividualProgression.BotAccountsMaxLevel" "$ERA_LEVEL"
set_conf "$PROGRESSION_CONF" "IndividualProgression.DisableRDF" "$DISABLE_RDF"
set_conf "$PROGRESSION_CONF" "IndividualProgression.QuestXPFix" "1"
set_conf "$PROGRESSION_CONF" "IndividualProgression.VanillaPowerAdjustment" "$VANILLA_POWER_ADJUSTMENT"
set_conf "$PROGRESSION_CONF" "IndividualProgression.VanillaHealingAdjustment" "$VANILLA_HEALING_ADJUSTMENT"

# --- Extras ---------------------------------------------------------------
patch_if_present "${MODULE_CONFIG_DIR}/AutoBalance.conf" "AutoBalance.Enable.Global" "$AUTOBALANCE_ENABLED"
# Anuncios automáticos de AutoBalance fuera (login y avisos al entrar/salir de instancia).
patch_if_present "${MODULE_CONFIG_DIR}/AutoBalance.conf" "AutoBalanceAnnounce.enable" "0"
patch_if_present "${MODULE_CONFIG_DIR}/AutoBalance.conf" "AutoBalance.PlayerChangeNotify" "0"
patch_if_present "${MODULE_CONFIG_DIR}/mod_aoe_loot.conf" "AOELoot.Enable" "$AOE_LOOT_ENABLED"
patch_if_present "${MODULE_CONFIG_DIR}/mod_aoe_loot.conf" "AOELoot.Message" "0"
patch_if_present "${MODULE_CONFIG_DIR}/mod_dungeon_clear.conf" "DungeonClear.Enable" "$DUNGEON_CLEAR_ENABLED"
patch_if_present "${MODULE_CONFIG_DIR}/mod_era_events.conf" "EraEvents.Enable" "$ERA_EVENTS_ENABLED"
patch_if_present "${MODULE_CONFIG_DIR}/mod_forever_journal.conf" "Journal.Enable" "$JOURNAL_ENABLED"
patch_if_present "${MODULE_CONFIG_DIR}/mod_levelsync.conf" "LevelSync.Enable" "$LEVELSYNC_ENABLED"
patch_if_present "${MODULE_CONFIG_DIR}/mod_levelsync.conf" "LevelSync.AllowMoneyCommands" "$LEVELSYNC_ALLOW_MONEY"
patch_if_present "${MODULE_CONFIG_DIR}/mod_harcore.conf" "ModHardcore.Enable" "$HARDCORE_ENABLED"
# Hardcore global desde nivel 1: al morir, fantasma permanente (mod-hardcore).
patch_if_present "${MODULE_CONFIG_DIR}/mod_harcore.conf" "ModHardcoreMinLevel.Enable" "1"
patch_if_present "${MODULE_CONFIG_DIR}/mod_harcore.conf" "ModHardcoreMaxLevel.Enable" "80"
patch_if_present "${MODULE_CONFIG_DIR}/mod_harcore.conf" "ModHardcoreGMCanResurrect.Enable" "0"

if [[ "$RNDBOT_SYNC_ENABLED" == "1" ]]; then
    patch_if_present "${MODULE_CONFIG_DIR}/mod_rndbot_sync.conf" "RndBotSync.Enabled" "1"
    patch_if_present "${MODULE_CONFIG_DIR}/mod_rndbot_sync.conf" "RndBotSync.DeathKnightProgression.Enabled" "1"
else
    patch_if_present "${MODULE_CONFIG_DIR}/mod_rndbot_sync.conf" "RndBotSync.Enabled" "0"
fi

# --- Retos Classic/Turtle (mod-challenges) ---------------------------------
CHALLENGES_CONF="${MODULE_CONFIG_DIR}/mod_challenges.conf"
if [[ -f "$CHALLENGES_CONF" ]]; then
    set_conf "$CHALLENGES_CONF" "Challenges.Enable" "1"
    # Hardcore se gestiona con mod-hardcore (fantasma permanente), no con esta copia.
    set_conf "$CHALLENGES_CONF" "Challenges.Hardcore.Enable" "0"
    set_conf "$CHALLENGES_CONF" "Challenges.IronMan.Enable" "1"
    set_conf "$CHALLENGES_CONF" "Challenges.SelfFound.Enable" "1"
    set_conf "$CHALLENGES_CONF" "Challenges.SelfCrafted.Enable" "1"
    set_conf "$CHALLENGES_CONF" "Challenges.QuestXPOnly.Enable" "1"
    set_conf "$CHALLENGES_CONF" "Challenges.ItemQuality.Enable" "1"
    set_conf "$CHALLENGES_CONF" "Challenges.Exhaustion.Enable" "1"
    # La XP global ya es 0.5: no se apila otra reduccion del 50 %.
    set_conf "$CHALLENGES_CONF" "Challenges.SlowXP.Enable" "0"
    set_conf "$CHALLENGES_CONF" "Challenges.Boaring.Enable" "0"
    # Sin anuncios automáticos en el chat ni ventana al entrar.
    set_conf "$CHALLENGES_CONF" "Challenges.Announce.Start" "0"
    set_conf "$CHALLENGES_CONF" "Challenges.Announce.Death" "0"
    set_conf "$CHALLENGES_CONF" "Challenges.Announce.Milestone" "0"
    set_conf "$CHALLENGES_CONF" "Challenges.LoginReminder" "0"
    set_conf "$CHALLENGES_CONF" "Challenges.FirstLoginWindow" "0"
else
    warn "No se encontró ${CHALLENGES_CONF}; mod-challenges no está compilado"
fi

# --- Motor Lua ALE (antes Eluna) y bloqueo de herencias --------------------
ALE_CONF="${MODULE_CONFIG_DIR}/mod_ale.conf"
if [[ -f "$ALE_CONF" ]]; then
    set_conf "$ALE_CONF" "ALE.Enabled" "true"
    set_conf "$ALE_CONF" "ALE.ScriptPath" '"/home/container/lua_scripts"'
else
    warn "No se encontró ${ALE_CONF}; ALE no está compilado"
fi

LUA_DIR="${SERVER_DIR}/lua_scripts"
mkdir -p "$LUA_DIR" || die "No se pudo crear ${LUA_DIR}"
cat > "${LUA_DIR}/no_heirlooms.lua" <<'LUA'
-- Bloquea equipar/usar objetos de calidad herencia (ITEM_QUALITY_HEIRLOOM = 7).
local HEIRLOOM_QUALITY = 7
local EQUIP_ERR_YOU_CAN_NEVER_USE_THAT_ITEM = 10

local function OnCanUseItem(_event, player, itemEntry)
    local itemTemplate = GetItemTemplate(itemEntry)
    if itemTemplate and itemTemplate:GetQuality() == HEIRLOOM_QUALITY then
        player:SendNotification("Los objetos de herencia están desactivados en este servidor.")
        return EQUIP_ERR_YOU_CAN_NEVER_USE_THAT_ITEM
    end

    return 0
end

-- Evento 31 = PLAYER_EVENT_ON_CAN_USE_ITEM (tambien cubre el equipo).
RegisterPlayerEvent(31, OnCanUseItem)
LUA

# --- Auction House Bot ----------------------------------------------------
AHBOT_CONF="${MODULE_CONFIG_DIR}/mod_ahbot.conf"
if [[ -f "$AHBOT_CONF" ]]; then
    ahbot_seller="false"
    if [[ "$AHBOT_ENABLED" == "1" ]]; then
        if [[ "$AHBOT_GUIDS" == "0" || -z "$AHBOT_GUIDS" ]]; then
            warn "AHBOT_ENABLED=1 pero AHBOT_GUIDS es 0; el vendedor de la Casa de Subastas quedará desactivado. Crea un personaje normal (no bot), mira su GUID y ponlo en AHBOT_GUIDS"
        else
            ahbot_seller="true"
        fi
    fi

    ahbot_buyer="false"
    if [[ "$AHBOT_BUYER_ENABLED" == "1" ]]; then
        if [[ "$ahbot_seller" == "true" ]]; then
            ahbot_buyer="true"
        else
            warn "AHBOT_BUYER_ENABLED=1 requiere AHBOT_ENABLED=1 y un AHBOT_GUIDS válido; se desactiva el comprador"
        fi
    fi

    set_conf "$AHBOT_CONF" "AuctionHouseBot.GUIDs" "$AHBOT_GUIDS"
    set_conf "$AHBOT_CONF" "AuctionHouseBot.EnableSeller" "$ahbot_seller"
    set_conf "$AHBOT_CONF" "AuctionHouseBot.Buyer.Enabled" "$ahbot_buyer"

    # Evita que el bot publique equipo que requiere un nivel superior al techo
    # de la era actual. No sustituye una revisión manual de objetos singulares.
    set_conf "$AHBOT_CONF" "AuctionHouseBot.EquipItemUseOrEquipLevelRestrict.Enabled" "true"
    set_conf "$AHBOT_CONF" "AuctionHouseBot.EquipItemUseOrEquipLevelRestrict.MaxLevel" "$ERA_LEVEL"
else
    warn "No se encontró ${AHBOT_CONF}; el módulo Auction House Bot no está compilado"
fi

# ---------------------------------------------------------------------------
# Migración de base de datos
# ---------------------------------------------------------------------------
# mod-levelsync documenta su esquema base como importación manual. dbimport
# aplica después sus updates (p. ej. add_founder_guid), que referencian estas
# tablas; por eso el esquema base debe existir antes de ejecutar dbimport.
LEVELSYNC_SQL="${ACORE_HOME}/modules/mod-levelsync/data/sql/characters/base/mod_levelsync_tables.sql"
if [[ -f "$LEVELSYNC_SQL" ]]; then
    log "Aplicando esquema base de mod-levelsync..."
    mysql_cmd --default-character-set=utf8mb4 "$DB_CHARACTERS_NAME" < "$LEVELSYNC_SQL" \
        || die "No se pudo aplicar ${LEVELSYNC_SQL}"
else
    warn "No se encontró el SQL base de mod-levelsync; si el módulo está compilado, LevelSync puede fallar"
fi

log "Ejecutando dbimport (core y módulos)..."
(
    cd "$ACORE_HOME"
    exec env ACORE_COMPONENT=dbimport \
        AC_UPDATES_ENABLE_DATABASES=7 \
        AC_UPDATES_ALLOWED_MODULES=all \
        "${ACORE_BIN}/dbimport"
) || die "dbimport falló. Revisa los logs; no se inicia el servidor con la base a medias"

# ---------------------------------------------------------------------------
# Realmlist
# ---------------------------------------------------------------------------
log "Sincronizando realmlist (id=1, address=${SERVER_ADDRESS}, port=${WORLD_PORT})..."
mysql_cmd --default-character-set=utf8mb4 "$DB_AUTH_NAME" <<SQL || die "No se pudo actualizar realmlist"
INSERT INTO realmlist
    (id, name, address, localAddress, localSubnetMask, port, icon, flag, timezone, allowedSecurityLevel, population, gamebuild)
VALUES
    (1, '${REALM_NAME}', '${SERVER_ADDRESS}', '${SERVER_ADDRESS}', '255.255.255.0', ${WORLD_PORT}, 0, 2, 1, 0, 0, 12340)
ON DUPLICATE KEY UPDATE
    name = VALUES(name),
    address = VALUES(address),
    localAddress = VALUES(localAddress),
    port = VALUES(port);
SQL

# ---------------------------------------------------------------------------
# Arranque: authserver en segundo plano, worldserver en primer plano
# ---------------------------------------------------------------------------
log "Iniciando authserver en segundo plano..."
(
    cd "$SERVER_DIR"
    exec env ACORE_COMPONENT=authserver \
        AC_UPDATES_ENABLE_DATABASES=0 \
        "${ACORE_BIN}/authserver"
) &
auth_pid=$!

sleep 2
if ! kill -0 "$auth_pid" 2>/dev/null; then
    die "authserver terminó durante el arranque. Revisa su salida en los logs del servidor"
fi

log "authserver activo (PID ${auth_pid}). Iniciando worldserver en primer plano..."
log "Espera a ver 'World initialized in' en la consola antes de conectar el cliente"
exec env ACORE_COMPONENT=worldserver \
    AC_UPDATES_ENABLE_DATABASES=0 \
    "${ACORE_BIN}/worldserver"
PELICAN_START_SH_EOF
chmod 755 "${SERVER_DIR}/start.sh"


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
