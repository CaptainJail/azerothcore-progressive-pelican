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

link_persistent_dir() {
    local name="$1"
    local target="/home/container/${name}"
    local link="/azerothcore/env/dist/${name}"

    if [[ -L "$link" ]]; then
        rm -f -- "$link" || die "No se pudo eliminar el enlace ${link}"
    elif [[ -e "$link" ]]; then
        if [[ -d "$link" && -z "$(ls -A "$link" 2>/dev/null)" ]]; then
            rmdir -- "$link" || die "No se pudo eliminar el directorio vacío ${link}"
        else
            die "La ruta ${link} existe y no es un enlace vacío; no se reemplaza."
        fi
    fi

    ln -s -- "$target" "$link" || die "No se pudo enlazar ${link} -> ${target}"
}

# AzerothCore busca etc/, logs/, temp/ y data/ relativos al directorio de sus
# binarios. En Pelican solo /home/container es persistente, así que esas rutas
# se convierten en enlaces al volumen.
for dir in etc logs temp data; do
    link_persistent_dir "$dir"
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
