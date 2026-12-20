#!/usr/bin/env bash
set -Eeuo pipefail

log() {
    printf '[entrypoint] %s\n' "$*"
}

die() {
    printf '[entrypoint] ERROR: %s\n' "$*" >&2
    exit 1
}

cd /home/container || die "No se puede entrar en /home/container"

for dir in etc logs temp data; do
    mkdir -p "/home/container/${dir}" || die "No se pudo crear /home/container/${dir}"
done

# AzerothCore busca etc/, logs/, temp/ y data/ relativos al directorio de sus
# binarios. En Pelican solo /home/container es persistente y Wings monta el
# rootfs como solo lectura. Los enlaces se crean en el Dockerfile durante el
# build; aquí solo se validan, sin intentar escribir en /azerothcore.
for dir in etc logs temp data; do
    link="/azerothcore/env/dist/${dir}"
    target="/home/container/${dir}"

    [[ -L "$link" ]] || die "La imagen no contiene el enlace requerido ${link}. Reconstruye la imagen con el Dockerfile actual."
    actual="$(readlink -- "$link")"
    [[ "$actual" == "$target" ]] || die "El enlace ${link} apunta a '${actual}' en lugar de '${target}'. Reconstruye la imagen con el Dockerfile actual."
done

# Copia las plantillas de configuración (base y modulos) sin sobrescribir lo que
# el administrador ya haya editado.
cp -Rn /azerothcore/env/ref/etc/. /home/container/etc/ \
    || die "No se pudieron copiar las plantillas de configuración"

# Crea los .conf iniciales a partir de los .conf.dist que aún no tengan archivo
# editable.
while IFS= read -r -d '' dist; do
    conf="${dist%.dist}"
    if [[ ! -e "$conf" ]]; then
        cp -- "$dist" "$conf" || die "No se pudo crear ${conf}"
    fi
done < <(find /home/container/etc -type f -name '*.conf.dist' -print0)

for required in \
    /home/container/etc/worldserver.conf \
    /home/container/etc/authserver.conf \
    /home/container/etc/dbimport.conf \
    /home/container/etc/modules/playerbots.conf \
    /home/container/etc/modules/individualProgression.conf; do
    [[ -f "$required" ]] || die "Falta la configuración requerida: ${required}"
done

# Wings/Pelican pasa el comando de arranque en STARTUP. Se resuelven los
# marcadores {{VAR}} como en el resto de Yolks de Pelican.
STARTUP="${STARTUP:-bash /opt/azerothcore/start.sh}"
# shellcheck disable=SC2001
MODIFIED_STARTUP="$(eval echo "$(echo "${STARTUP}" | sed -e 's/{{/${/g' -e 's/}}/}/g')")"

log "Comando de arranque: ${MODIFIED_STARTUP}"
exec bash -c "${MODIFIED_STARTUP}"
