# AzerothCore Progresivo con Playerbots para Pelican

Egg de Pelican para un servidor **World of Warcraft 3.3.5a (WotLK)** basado en el fork de AzerothCore que exige Playerbots, con progresión individual y techo global por eras.

Hay dos variantes del egg:

| Egg | Cómo se instala | Cuándo usarlo |
|---|---|---|
| [`egg/azerothcore-progressive.json`](egg/azerothcore-progressive.json) | **Autocompilado.** Pelican descarga el core y los módulos, los compila durante la instalación y deja el servidor en `/home/container`. | Si quieres que Pelican haga todo y no quieres construir una imagen Docker a mano. |
| [`egg/azerothcore-progressive-prebuilt.json`](egg/azerothcore-progressive-prebuilt.json) | Usa una imagen Docker precompilada con el [`Dockerfile`](Dockerfile). | Si prefieres builds una vez en un host/CI y arranques más rápido. |

En ambos casos el servidor necesita un **MySQL 8.4 externo**. El egg no instala MySQL; el modo autocompilado sí puede crear las 4 bases si el usuario de MySQL tiene permisos para ello.

## Módulos incluidos

Núcleo necesario:

| Módulo | Papel |
|---|---|
| `mod-playerbots` | Bots de jugador (mundo, grupos, mazmorras, bandas). Requiere el fork `mod-playerbots/azerothcore-wotlk`, rama `Playerbot`. |
| `mod-individual-progression` | Progresión por personaje, etapas 0–18, contenido clásico restaurado y sin catch-up. |
| `mod-ale` | Motor Lua de AzerothCore (sucesor oficial de Eluna/mod-eluna). Carga los scripts del servidor, incluido el bloqueo de heirloom. |

Extras (se compilan si `INCLUDE_EXTRAS=1`, valor por defecto):

| Módulo | Default | Nota |
|---|---|---|
| `mod-challenges` | Activado | Retos Turtle opt-in: Hardcore (al morir, fantasma permanente), Iron Man, Self-Found, Self-Crafted, Quest XP Only e Item Quality. Exhaustion no está disponible en este fork; Slow XP y Boaring también quedan desactivados. |
| `mod-autobalance` | Activado | Escala mazmorras y bandas al tamaño real del grupo. `AUTOBALANCE_ENABLED=0` lo desactiva. Sus avisos automáticos de login e instancia están apagados. |
| `mod-aoe-loot` | Activado | Botín de cadáveres cercanos. `AOE_LOOT_ENABLED=0` lo desactiva; el aviso de login está apagado. |
| `mod-dungeon-clear` | Activado | Un tanque bot limpia mazmorras a petición del jugador (`.dc`). Solo actúa bajo comando. |
| `mod-rndbot-sync` | Activado | Sincroniza bots aleatorios con nivel, equipo y progresión del jugador real de mayor nivel. Se coordina con Playerbots desde el arranque. |
| `mod-era-events` | Activado | Eventos por era (guerra de Ahn'Qiraj, invasión de la Plaga, incursión de la Legión, plaga zombi). |
| `mod-individual-progression-announce` | Activado, silenciado | Parcheado para no enviar el aviso de progresión al iniciar sesión. |
| `mod-forever-journal` | Activado | Diario de mazmorras, misiones, lore, monturas/mascotas/juguetes con candados por era. **El cliente necesita el addon Journal.** |
| `mod-ah-bot-plus` | Desactivado | Requiere un personaje normal (no bot) existente; pon su GUID en `AHBOT_GUIDS` y activa `AHBOT_ENABLED=1`. |
| `mod-hardcore` | Desactivado | Módulo antiguo de hardcore global; no se usa en este servidor. El Hardcore es opt-in con `mod-challenges`. |
| `mod-levelsync` | Activado | Sincronización manual de nivel/progresión entre cuentas con `.levelsync`; el comando de oro queda desactivado por defecto. |

No incluidos: `mod-ollama-chat` (retirado por petición), `mod-lfg-progression` (solo tiene sentido si reactivas RDF), `mod-transmog` (rompe la estética Classic), `mod-solocraft` (alternativa a AutoBalance, no complemento), NPCBots (ocupa el hueco de Playerbots), `mod-global-progression-authority` (desarrollo, no producción) y módulos de contenido custom. Detalle en [docs/modulos.md](docs/modulos.md).

## Dificultad Classic/Turtle

- La XP global es **0,5×** en kill, quest, explore, pet y battlegrounds (`XP_RATE`, visible en el código de `start.sh`). Se suma a `IndividualProgression.QuestXPFix=1`.
- El **Hardcore es opt-in por personaje** en `mod-challenges`; se acepta en el Santuario de Desafíos o con `.challenge hardcore`. Al morir, ese personaje queda como **fantasma permanente**: el parche del módulo impide resucitarlo. El antiguo `mod-hardcore` global queda desactivado.
- Los demás retos de `mod-challenges` (Iron Man, Self-Found, Self-Crafted, Quest XP Only e Item Quality) también son opcionales. Exhaustion queda fuera porque este fork de Playerbots no tiene el hook de descanso que necesita. No aparecen ventana ni recordatorios automáticos al entrar.
- Los objetos de heirloom están bloqueados por el script ALE `/home/container/lua_scripts/no_heirlooms.lua`.
- Se mantiene el aviso de atribución de Playerbots; el chat de los bots no se toca.

## Tienda de monturas

El addon [`addons/TiendaMonturas`](addons/TiendaMonturas) añade **Tienda** al menú Escape y abre una tienda con vista previa 3D, precios por rareza y candados. Usa ALE para validar por personaje el oro, los requisitos base, los logros nativos y las dos exclusivas de Hardcore (`Invencible` y `Tigre Espectral Veloz`). Los precios se editan en `/home/container/etc/tienda_monturas.conf` sin tocar Lua. Detalle e instalación en [docs/tienda_monturas.md](docs/tienda_monturas.md).

## Cómo funciona el modo autocompilado

```text
Cliente WoW 3.3.5a (12340)
  ├─ TCP 3724  authserver   (asignación primaria / SERVER_PORT)
  └─ TCP 8085  worldserver  (WORLD_PORT / segunda asignación)

Instalación (contenedor temporal de Pelican)
  descarga el core y los módulos fijados en /home/container
  compila authserver, worldserver y dbimport
  empaqueta cliente MySQL y librerías en /home/container/runtime
  deja bin, etc, data, modules y start.sh en /home/container
  descarga los datos de cliente en /home/container/client-data

Ejecución (Yolk público ghcr.io/pelican-eggs/yolks:ubuntu)
  Pelican → bash /home/container/start.sh
    ├─ dbimport (core + módulos)
    ├─ esquema base de mod-levelsync
    ├─ sincroniza realmlist
    ├─ authserver en segundo plano
    └─ worldserver en primer plano (consola)

MySQL externo → acore_auth, acore_world, acore_characters, acore_playerbots
```

- El egg autocompilado **no construye una imagen Docker**. Su script de instalación corre en un contenedor temporal con Ubuntu 24.04, que tiene root, red y herramientas de compilación. El build se hace dentro de ese contenedor y el resultado se copia al volumen.
- El runtime usa el Yolk público `ghcr.io/pelican-eggs/yolks:ubuntu` (Ubuntu 24.04). Para que el servidor arranque aunque el Yolk no traiga todas las librerías, el instalador empaqueta en el volumen el cliente de MySQL y las librerías compartidas necesarias; `start.sh` las carga con `LD_LIBRARY_PATH`.
- `start.sh` detecta el modo: si existen `/home/container/bin/worldserver` y el runtime propio, usa los binarios compilados en el volumen; si no, usa la imagen precompilada. El mismo script sirve para los dos eggs.
- En el modo de imagen, `entrypoint.sh` prepara los enlaces persistentes y luego se ejecuta `start.sh`; en el modo autocompilado, el Yolk ejecuta directamente `bash /home/container/start.sh`.
- Los datos de cliente (`dbc`, `maps`, `vmaps`, `mmaps`) se descargan durante la instalación; no van dentro del Yolk.
- La base `acore_playerbots` la puebla y migra el módulo Playerbots al iniciar `worldserver`; el resto del SQL de módulos lo procesa `dbimport`.
- El `worldserver` queda en primer plano para que la consola de Pelican funcione. El comando de parada del egg es `server shutdown 10`.

## Requisitos del modo autocompilado

- Un **nodo Pelican con Docker** y acceso a `ghcr.io` para descargar el Yolk.
- **MySQL 8.4 externo** accesible desde el contenedor. Lo mínimo es un servidor MySQL y un usuario; las 4 bases se pueden precrear o dejar que el arranque las cree (`DB_AUTO_CREATE=1`, requiere privilegios de creación). No se instala MySQL dentro del contenedor del juego.
- Mucha paciencia en la primera instalación: **compilar AzerothCore con Playerbots y 10 módulos es pesado**. Según la CPU/RAM/red del nodo puede tardar bastante más de una hora y necesita varios GB de RAM y disco. El build corre dentro del contenedor de instalación; si el nodo lo mata por recursos o tiempo, la instalación falla.
- Dos asignaciones de puerto: **primaria 3724** (auth) y **secundaria 8085** (mundo), o los puertos que configures.
- `SERVER_ADDRESS`: IP pública o dominio de los jugadores (no sirve `127.0.0.1` para jugadores externos).
- Cliente WoW 3.3.5a build 12340.

## Instalar el egg autocompilado

1. Importa [`egg/azerothcore-progressive.json`](egg/azerothcore-progressive.json) en **Admin → Eggs → Import**.
2. Crea el servidor con:
   - asignación primaria **3724** y segunda asignación **8085**;
   - variables `DB_*` de tu MySQL, `SERVER_ADDRESS` y `REALM_NAME`;
   - `PROGRESSION_LIMIT=7` para empezar en Vanilla;
   - `DB_AUTO_CREATE=1` (por defecto) si quieres que cree las bases, o `0` si ya existen;
   - `INCLUDE_EXTRAS=1` y `BUILD_JOBS=2` como valores iniciales.
3. Arranca la instalación. En los logs verás la descarga de fuentes, la compilación y la descarga de datos de cliente. Puede tardar mucho; no la cierres.
4. Cuando termine, arranca el servidor y espera a `World initialized in` en la consola. El primer arranque migra las bases y puebla la de Playerbots.
5. Crea la primera cuenta:

```text
account create NOMBRE CONTRASEÑA
account set gmlevel NOMBRE 3 -1
```

6. En el cliente 3.3.5a edita `Data/esES/realmlist.wtf` (o `enUS`):

```text
set realmlist TU_DOMINIO_O_IP
```

El auth usa 3724; el puerto del mundo (8085) se toma de `realmlist.port`. El egg lo rellena con `SERVER_ADDRESS` y `WORLD_PORT`.

Si algún módulo extra rompe la compilación, cambia `INCLUDE_EXTRAS=0` y reinstala para compilar solo el núcleo. El build se hace de nuevo en cada instalación; no se cachea la compilación entre servidores.

## Modo imagen precompilada (alternativa)

Si prefieres no compilar durante cada instalación:

```bash
cp .env.example .env
docker compose up -d --build
```

El compose levanta MySQL 8.4, ejecuta el instalador de imagen, sincroniza las bases y arranca el servidor en `127.0.0.1:3724` / `127.0.0.1:8085`. Es un entorno de prueba; para producción usa Pelican y un MySQL externo.

Flujo en un nodo:

```bash
chmod +x scripts/build-image.sh egg/install.sh docker/*.sh
bash scripts/build-image.sh
# o, para publicar:
IMAGE=ghcr.io/tu-usuario/azerothcore-progressive:latest PUSH=1 bash scripts/build-image.sh
```

Después importa [`egg/azerothcore-progressive-prebuilt.json`](egg/azerothcore-progressive-prebuilt.json). Si la imagen no es `azerothcore-progressive:local`, regenera el egg precompilado:

```bash
node scripts/build-egg.js --image ghcr.io/tu-usuario/azerothcore-progressive:latest
```

- El tag local `azerothcore-progressive:local` solo sirve si la imagen está cargada en el mismo daemon Docker del nodo Pelican. Para varios nodos, o si Wings intenta hacer pull, publica la imagen en un registry.
- El workflow [`.github/workflows/build-image.yml`](.github/workflows/build-image.yml) construye y publica la imagen en GHCR con `workflow_dispatch`.
- El Dockerfile fija las versiones en [`docker/sources.lock`](docker/sources.lock).

### Compilar en GitHub Actions y usar el egg resultante

1. Crea un repositorio vacío en GitHub y sube esta carpeta.
2. En el repositorio entra en **Actions → Build Yolk image → Run workflow**. Deja `runner=ubuntu-latest`, `include_extras=1` y `build_jobs=2` para el primer intento.
3. El workflow compila el [`Dockerfile`](Dockerfile), publica `ghcr.io/<owner>/azerothcore-progressive-pelican:latest` y genera el artefacto **`azerothcore-progressive-prebuilt-egg`**. Descárgalo y descomprímelo.
4. Importa en Pelican el JSON de ese artefacto (`azerothcore-progressive-prebuilt.json`). Ya apunta a la imagen de GHCR y no hay que compilar nada en Pelican. **En este flujo usa el egg precompilado, no el autocompilado.**
5. Si el paquete de GHCR queda privado, da credenciales del registry al nodo Pelican o marca el paquete como público.

El build es pesado: el runner alojado `ubuntu-latest` puede quedarse corto de disco, RAM o tiempo. Si falla por recursos, usa un runner más grande o un runner self-hosted (puedes escribir `self-hosted` en el campo `runner`). El workflow también publica la etiqueta `sha-<commit>`.

## Progresión

La progresión es **individual por personaje con un techo global**:

- `PROGRESSION_LIMIT=7`: Vanilla (nivel máximo 60, TBC bloqueado).
- `PROGRESSION_LIMIT=12`: fin de TBC (nivel 70, WotLK bloqueado).
- `PROGRESSION_LIMIT=18`: WotLK completo (nivel 80).
- `PROGRESSION_LIMIT=0`: sin techo (equivale a 18).

El egg ajusta `MaxPlayerLevel`, el nivel máximo de los bots y `BotAccountsMaxLevel` a ese techo. Al subir `PROGRESSION_LIMIT` y reiniciar, los personajes siguen teniendo que completar su propio contenido para avanzar; no hay catch-up. Los personajes nuevos empiezan en la etapa 0.

Esto **no** es una era global estricta: no existe un estado único de reino que bloquee a todos los personajes por igual. Más detalle en [docs/progresion.md](docs/progresion.md).

Por defecto `DB_AUTO_CREATE=1`: al arrancar se intentan crear las bases que falten con el usuario MySQL configurado. Si el usuario no tiene privilegios de creación, usa `DB_AUTO_CREATE=0` y crea las 4 bases con [`scripts/create-databases.sql`](scripts/create-databases.sql). El servidor MySQL en sí debe existir siempre.

## Estado y verificación

- El **modo autocompilado es nuevo** y no se ha podido compilar/probar en el entorno donde se generó este repositorio (no había Docker). Es la vía que pediste para que Pelican lo haga todo, pero el primer build real puede necesitar ajustes de compatibilidad entre el fork de Playerbots y los 10 módulos extra.
- Antes de producción: compila/instala, revisa los logs, entra con cliente 3.3.5a, crea un personaje, comprueba el techo de progresión y la parada limpia, y prueba una reinstalación/actualización con backup de las 4 bases.
- Si el nodo no aguanta la compilación, usa el modo de imagen precompilada; es más rápido de arrancar y más fácil de diagnosticar.
- Los addons de cliente (Journal, addons de Playerbots, LevelSync UI, etc.) no forman parte del servidor; enlaces en [docs/addons.md](docs/addons.md).

## Documentación

- [docs/progresion.md](docs/progresion.md): etapas, techos, bots y cómo abrir contenido.
- [docs/modulos.md](docs/modulos.md): módulos, archivos de configuración, claves gestionadas y exclusiones.
- [docs/operacion.md](docs/operacion.md): MySQL, puertos, primer arranque, backups, actualizaciones y seguridad.
- [docs/addons.md](docs/addons.md): addons de cliente recomendados.
- [`egg/egg.template.json`](egg/egg.template.json), [`egg/selfbuild/install.template.sh`](egg/selfbuild/install.template.sh), [`docker/start.sh`](docker/start.sh) y [`scripts/build-egg.js`](scripts/build-egg.js): plantillas y generador de los dos eggs.
- [`scripts/create-databases.sql`](scripts/create-databases.sql): creación manual de las 4 bases y permisos.

## Referencias

- [AzerothCore: instalación con Docker](https://www.azerothcore.org/wiki/install-with-docker)
- [mod-playerbots](https://github.com/mod-playerbots/mod-playerbots) y su [fork del core](https://github.com/mod-playerbots/azerothcore-wotlk/tree/Playerbot)
- [mod-individual-progression](https://github.com/ZhengPeiRu21/mod-individual-progression)
- [Pelican: crear un Yolk](https://pelican.dev/docs/eggs/creating-a-custom-yolk)
