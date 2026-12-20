# Operación

## MySQL

Requisitos:

- MySQL 8.4 (o 8.0 actualizado) externo al contenedor del juego. El egg no instala el servidor MySQL.
- 4 bases: `acore_auth`, `acore_world`, `acore_characters`, `acore_playerbots`. El arranque puede crearlas si `DB_AUTO_CREATE=1` y el usuario tiene privilegios de creación sobre esos nombres; si no, créalas manualmente.
- Un usuario dedicado con privilegios sobre esas 4 bases. No uses `root`.
- El host debe ser accesible desde el contenedor (DNS o IP de la red del nodo); `127.0.0.1` dentro del contenedor es el propio contenedor.

Crea las bases con [`../scripts/create-databases.sql`](../scripts/create-databases.sql):

```bash
mysql -h TU_MYSQL -u root -p < scripts/create-databases.sql
```

Edita antes la contraseña de ejemplo. Si el nodo tiene IP fija, restringe el usuario a esa IP en lugar de `%`.

El usuario de MySQL necesita, como mínimo, permisos de lectura/escritura y DDL sobre las 4 bases: `dbimport` y el propio Playerbots aplican migraciones. No necesita permisos globales. Si quieres que el arranque cree las bases por ti, concédele privilegios de creación sobre esos nombres (o deja `DB_AUTO_CREATE=0` y créalas antes).

Para Playerbots se recomienda revisar el tuning de MySQL de su wiki (por ejemplo, `innodb_buffer_pool_size`, `innodb_io_capacity`, `transaction_isolation=READ-COMMITTED`) y, en instalaciones pequeñas, valorar `skip-log-bin`.

## Puertos y realmlist

- `SERVER_PORT` es la asignación primaria del servidor en Pelican y se usa como puerto de auth. Un cliente WoW 3.3.5a estándar espera el auth en **3724**, así que la asignación primaria debe ser 3724.
- `WORLD_PORT` (8085 por defecto) debe estar en una segunda asignación del servidor.
- Abre ambos puertos TCP en el firewall del nodo.
- `SERVER_ADDRESS` es la IP pública o el dominio de los jugadores. El egg lo escribe en `realmlist.address` y en `localAddress`, y pone `realmlist.port = WORLD_PORT`.
- No pongas `127.0.0.1` en `SERVER_ADDRESS` si los jugadores conectan desde fuera.

## Instalación autocompilada

El egg `azerothcore-progressive.json` compila durante la **instalación**, no al arrancar:

1. El contenedor de instalación (Ubuntu 24.04) instala el toolchain.
2. Clona el core y los módulos fijados y ejecuta CMake/Ninja con el prefijo `/home/container`.
3. Copia `bin`, `data`, `etc`, `modules` y el runtime (cliente MySQL y librerías) al volumen `/mnt/server` (que en ejecución es `/home/container`).
4. Descarga los datos de cliente en `/mnt/server/client-data`.
5. Escribe `/mnt/server/start.sh`.

Esto puede tardar mucho y consumir varios GB de RAM y disco. Si el contenedor de instalación muere por recursos o por límite de tiempo, la instalación queda fallida. Reduce `BUILD_JOBS` o usa `INCLUDE_EXTRAS=0` para aligerarla. La imagen runtime es el Yolk público `ghcr.io/pelican-eggs/yolks:ubuntu`.

## Primer arranque

Cada arranque ejecuta, en este orden:

1. Validación de variables y espera a MySQL.
2. Comprobación de las 4 bases (y creación si `DB_AUTO_CREATE=1`).
3. Aplicación de las claves gestionadas de los módulos.
4. `dbimport` para core y módulos (con `Updates.AllowedModules=all`).
5. Esquema base de `mod-levelsync` en `acore_characters`.
6. Sincronización de `realmlist`.
7. `authserver` en segundo plano y `worldserver` en primer plano.

En el modo autocompilado la compilación ya ocurrió en la instalación. El primer arranque sigue tardando algo más porque el `worldserver` puebla y migra la base `acore_playerbots` mediante su actualizador. Espera a ver `World initialized in` en la consola antes de conectar el cliente.

Cuenta de GM desde la consola:

```text
account create NOMBRE CONTRASEÑA
account set gmlevel NOMBRE 3 -1
```

Clientes: WoW 3.3.5a build 12340. Edita `Data/esES/realmlist.wtf` (o `enUS`):

```text
set realmlist TU_DOMINIO_O_IP
```

El cliente usa el puerto 3724 para auth y el puerto indicado en la realmlist (8085) para el mundo.

## Parada y reinicio

El comando de parada del egg es `server shutdown 10`, que se envía por la consola del `worldserver`. Guarda a los jugadores y cierra. Si necesitas un reinicio limpio, usa el botón de reinicio de Pelican y espera el apagado antes de arrancar.

El `worldserver` es el proceso principal; si muere, el contenedor se detiene. El `authserver` se lanza en segundo plano dentro del mismo contenedor.

## Backups

El backup del panel de Pelican guarda `/home/container` (configs, logs y, si se descargaron ahí, los datos de cliente). **No incluye MySQL.** Guarda las 4 bases por separado; la más crítica es `acore_characters`:

```bash
mysqldump -h HOST -u USUARIO -p acore_characters > characters-$(date +%F).sql
mysqldump -h HOST -u USUARIO -p acore_auth       > auth-$(date +%F).sql
mysqldump -h HOST -u USUARIO -p acore_world      > world-$(date +%F).sql
mysqldump -h HOST -u USUARIO -p acore_playerbots > playerbots-$(date +%F).sql
```

Haz backup antes de cada actualización de imagen y prueba una restauración en staging.

## Actualizaciones

1. Backup de las 4 bases.
2. Actualiza los commits en `docker/sources.lock` (solo combinaciones probadas).
3. Modo autocompilado: reinstala el servidor para recompilar y actualizar binarios. Modo imagen: reconstruye/publica el Yolk y actualiza la imagen del servidor.
4. Reinicia; `dbimport` y el actualizador de Playerbots aplican las migraciones.
5. Revisa logs y entra con un personaje de prueba.

No uses `master`/`latest` de las fuentes como si fueran versiones estables: los commits están fijados a propósito. Si actualizas, vuelve a fijar commits y prueba en staging.

Los archivos bajo `/home/container/etc` se conservan durante una reinstalación con la misma URL; las plantillas nuevas se añaden sin sobrescribir los `.conf` existentes. Si un módulo añade una opción nueva, su valor por defecto se aplica hasta que la añadas a tu `.conf`.

## Reinstalación

- **Modo autocompilado:** vuelve a compilar el servidor (puede tardar de nuevo) y reemplaza binarios, SQL, módulos y runtime. Conserva `etc/` y los datos de cliente si la URL no cambió. Reinstalar no borra personajes (están en MySQL), pero un reinstall que elimine el volumen sí lo haría todo del servidor. Mantén backups.
- **Modo imagen:** el instalador no compila ni borra configuraciones; los datos de cliente se saltan si ya están con la misma URL.

## Seguridad

- Usuario de MySQL dedicado y limitado a las 4 bases.
- Las variables ocultas del panel no son secretas para el propietario del servidor: el proceso las ve en su entorno. No pongas credenciales de administrador (root de MySQL, etc.) en el egg.
- El servidor solo necesita exponer TCP 3724 y 8085. No publiques SOAP (7878) ni el acceso remoto del core.
- Mantén el runtime sin root (el Yolk usa el usuario `container`).
- En modo autocompilado, el volumen se deja legible/escribible para el usuario del Yolk porque su UID puede variar; es un contenedor de un solo servidor, pero no expongas ese volumen a otros usuarios del host.
- Revisa los permisos de los archivos subidos por SFTP si editas configuraciones a mano.

## Rendimiento

- Playerbots consume CPU y RAM; empieza con pocos bots (`BOTS_MIN`/`BOTS_MAX`) y súbelos midiendo. El valor por defecto de 50 bots es una base conservadora, no una recomendación para todos los hosts.
- La wiki de Playerbots recomienda hardware y ajustes de `worldserver.conf`/MySQL específicos; están fuera del alcance del egg.
- El primer arranque es más lento por las migraciones. Los siguientes solo aplican cambios pendientes.
- En modo autocompilado, la compilación consume mucha RAM/CPU y disco en la instalación. El runtime también necesita recursos para Playerbots; no lo instales en un nodo con poco margen.
- La descarga de datos de cliente (varios GB) ocurre en la instalación, no en cada arranque.

## Logs

La consola de Pelican muestra la salida de `entrypoint.sh`, `start.sh`, `dbimport`, `authserver` y `worldserver`. Los logs de AzerothCore se guardan también en `/home/container/logs`. Para problemas de configuración revisa primero el mensaje `[start]` y el resultado de `dbimport`.
