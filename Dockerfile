# syntax=docker/dockerfile:1.7

ARG UBUNTU_VERSION=24.04

# ---------------------------------------------------------------------------
# Build: AzerothCore (fork Playerbot) + mod-playerbots + modulos extra
# ---------------------------------------------------------------------------
FROM ubuntu:${UBUNTU_VERSION} AS build

ARG DEBIAN_FRONTEND=noninteractive
ARG INCLUDE_EXTRAS=1
ARG BUILD_JOBS=2
ARG BUILD_TYPE=Release

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    TZ=Etc/UTC

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        build-essential ccache libtool cmake-data ninja-build cmake clang \
        git lsb-base curl unzip ca-certificates tzdata \
        default-mysql-client openssl default-libmysqlclient-dev \
        libboost-all-dev libssl-dev libmysql++-dev libreadline-dev \
        zlib1g-dev libbz2-dev libncurses5-dev liblzma-dev; \
    ln -snf "/usr/share/zoneinfo/${TZ}" /etc/localtime; \
    echo "${TZ}" > /etc/timezone; \
    rm -rf /var/lib/apt/lists/*

# Fuentes fijadas y script que las descarga. El core se clona en /azerothcore
# y cada modulo en /azerothcore/modules/<nombre>.
COPY docker/sources.lock /tmp/sources.lock
COPY docker/fetch-sources.sh /tmp/fetch-sources.sh
COPY docker/patches/playerbots-remove-bot-count-message.patch /tmp/playerbots-remove-bot-count-message.patch
COPY docker/patches/individual-progression-remove-login-message.patch /tmp/individual-progression-remove-login-message.patch
COPY docker/patches/individual-progression-announce-remove-login-message.patch /tmp/individual-progression-announce-remove-login-message.patch
COPY docker/patches/hardcore-remove-status-messages.patch /tmp/hardcore-remove-status-messages.patch
COPY docker/patches/challenges-hardcore-permanent-ghost.patch /tmp/challenges-hardcore-permanent-ghost.patch
COPY docker/patches/challenges-remove-exhaustion-hook.patch /tmp/challenges-remove-exhaustion-hook.patch
COPY docker/patches/ale-spellhistory-key.patch /tmp/ale-spellhistory-key.patch
COPY docker/patches/forja-auction-reservations.patch /tmp/forja-auction-reservations.patch
RUN chmod +x /tmp/fetch-sources.sh \
    && INCLUDE_EXTRAS="${INCLUDE_EXTRAS}" /tmp/fetch-sources.sh \
    && git -C /azerothcore/modules/mod-playerbots apply /tmp/playerbots-remove-bot-count-message.patch \
    && git -C /azerothcore/modules/mod-individual-progression apply /tmp/individual-progression-remove-login-message.patch \
    && { [ "${INCLUDE_EXTRAS}" = "0" ] || git -C /azerothcore/modules/mod-individual-progression-announce apply /tmp/individual-progression-announce-remove-login-message.patch; }
RUN git -C /azerothcore/modules/mod-ale apply /tmp/ale-spellhistory-key.patch
RUN git -C /azerothcore apply /tmp/forja-auction-reservations.patch
# Módulo propio: trabajador de la cola de pujas/compra desde el launcher.
# Se compila estáticamente con el worldserver; no requiere descargar nada.
COPY docker/modules/mod-forja-market /azerothcore/modules/mod-forja-market
COPY docker/modules/mod-forja-character-market /azerothcore/modules/mod-forja-character-market
RUN if [ "${INCLUDE_EXTRAS}" != "0" ]; then \
        git -C /azerothcore/modules/mod-hardcore apply /tmp/hardcore-remove-status-messages.patch; \
        git -C /azerothcore/modules/mod-challenges apply /tmp/challenges-hardcore-permanent-ghost.patch; \
        git -C /azerothcore/modules/mod-challenges apply /tmp/challenges-remove-exhaustion-hook.patch; \
    fi

WORKDIR /azerothcore/build

RUN --mount=type=cache,target=/ccache,sharing=locked \
    CCACHE_DIR=/ccache CCACHE_MAXSIZE=2G \
    cmake /azerothcore \
        -G Ninja \
        -DCMAKE_INSTALL_PREFIX=/azerothcore/env/dist \
        -DAPPS_BUILD=all \
        -DTOOLS_BUILD=db-only \
        -DSCRIPTS=static \
        -DMODULES=static \
        -DWITH_WARNINGS=0 \
        -DCMAKE_BUILD_TYPE="${BUILD_TYPE}" \
        -DCMAKE_CXX_COMPILER=clang++ \
        -DCMAKE_C_COMPILER=clang \
        -DCMAKE_CXX_COMPILER_LAUNCHER=ccache \
        -DCMAKE_C_COMPILER_LAUNCHER=ccache \
        -DBoost_USE_STATIC_LIBS=ON \
        -DCMAKE_CXX_FLAGS="-w" \
    && cmake --build . --config "${BUILD_TYPE}" -j "${BUILD_JOBS}" \
    && cmake --install . --config "${BUILD_TYPE}"

# Prepara la plantilla de configuraciones (base + modulos) y limpia lo que no
# debe viajar a la imagen final.
RUN set -eux; \
    mkdir -p /azerothcore/env/dist/etc/modules; \
    find /azerothcore/modules -type f -path '*/conf/*.conf.dist' \
        -exec cp -n {} /azerothcore/env/dist/etc/modules/ \;; \
    if [ -f /azerothcore/src/tools/dbimport/dbimport.conf.dist ]; then \
        cp -f /azerothcore/src/tools/dbimport/dbimport.conf.dist /azerothcore/env/dist/etc/dbimport.conf.dist; \
    fi; \
    mkdir -p /azerothcore/env/ref/etc; \
    cp -a /azerothcore/env/dist/etc/. /azerothcore/env/ref/etc/; \
    rm -rf /azerothcore/build /azerothcore/.git \
           /azerothcore/env/dist/etc /azerothcore/env/dist/logs \
           /azerothcore/env/dist/temp /azerothcore/env/dist/data; \
    find /azerothcore/modules -type d -name .git -prune -exec rm -rf {} +

# ---------------------------------------------------------------------------
# Runtime: Yolk compatible con Pelican (usuario container, /home/container,
# tini, configuracion persistente en /home/container).
# ---------------------------------------------------------------------------
FROM ubuntu:${UBUNTU_VERSION} AS runtime

ARG DEBIAN_FRONTEND=noninteractive

ENV DEBIAN_FRONTEND=noninteractive \
    LANG=C.UTF-8 \
    LC_ALL=C.UTF-8 \
    TZ=Etc/UTC \
    HOME=/home/container \
    USER=container \
    PATH=/azerothcore/env/dist/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

RUN set -eux; \
    apt-get update; \
    apt-get install -y --no-install-recommends \
        ca-certificates tzdata \
        libmysqlclient21 libreadline8 libicu74 libncurses5-dev \
        default-mysql-client gettext-base adduser tini; \
    ln -snf "/usr/share/zoneinfo/${TZ}" /etc/localtime; \
    echo "${TZ}" > /etc/timezone; \
    userdel --remove ubuntu 2>/dev/null || true; \
    groupdel ubuntu 2>/dev/null || true; \
    addgroup --gid 1000 container; \
    adduser --disabled-password --gecos '' --uid 1000 --gid 1000 container; \
    mkdir -p /home/container; \
    chown -R container:container /home/container; \
    rm -rf /var/lib/apt/lists/*

# Binarios, plantillas de configuracion y SQL de core + modulos para dbimport.
COPY --from=build --chown=1000:1000 /azerothcore/env/dist/bin /azerothcore/env/dist/bin
COPY --from=build --chown=1000:1000 /azerothcore/env/ref/etc /azerothcore/env/ref/etc
COPY --from=build --chown=1000:1000 /azerothcore/data /azerothcore/data
COPY --from=build --chown=1000:1000 /azerothcore/modules /azerothcore/modules

# mod-individual-progression (commit 6075543) aun escribe playercreateinfo_action
# con las columnas race/class anteriores al cambio de bitmasks de
# 2026_12_08_04.sql. Esta copia convierte el SQL del modulo a raceMask/classMask.
COPY --chown=1000:1000 docker/overrides/mod-individual-progression/player_starting_skillbars.sql /azerothcore/modules/mod-individual-progression/data/sql/world/base/player_starting_skillbars.sql

COPY --chown=1000:1000 docker/entrypoint.sh /opt/azerothcore/entrypoint.sh
COPY --chown=1000:1000 docker/start.sh /opt/azerothcore/start.sh
COPY --chown=1000:1000 docker/lua /opt/azerothcore/lua

RUN chmod 755 /opt/azerothcore/entrypoint.sh /opt/azerothcore/start.sh \
    && chown -R container:container /azerothcore

# Wings/Pelican monta el rootfs como solo lectura. Estos enlaces se crean
# durante el build (no en el arranque) y apuntan al volumen persistente; así
# AzerothCore encuentra etc/, logs/, temp/ y data/ sin escribir en /azerothcore.
RUN ln -s /home/container/etc /azerothcore/env/dist/etc \
    && ln -s /home/container/logs /azerothcore/env/dist/logs \
    && ln -s /home/container/temp /azerothcore/env/dist/temp \
    && ln -s /home/container/data /azerothcore/env/dist/data

USER container
WORKDIR /home/container

# Pelican inicia el contenedor con STARTUP en el entorno; entrypoint.sh lo
# resuelve y lo ejecuta. Sin STARTUP se usa el arranque por defecto.
ENTRYPOINT ["/usr/bin/tini", "-g", "--"]
CMD ["/opt/azerothcore/entrypoint.sh"]
