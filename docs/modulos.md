# Módulos

Los módulos se compilan en el servidor: en la instalación (egg autocompilado) o dentro de la imagen (egg precompilado). Los activados por defecto se indican abajo. Los archivos de configuración viven en `/home/container/etc/modules/` y persisten entre actualizaciones.

`entrypoint.sh` copia las plantillas `.conf.dist` a `.conf` la primera vez. `start.sh` reaplica en cada arranque las claves gestionadas por el egg; el resto de claves se conserva.

## Núcleo

| Módulo | Archivo de configuración | Variables del egg / claves gestionadas |
|---|---|---|
| `mod-playerbots` | `playerbots.conf` | `BOTS_MIN`, `BOTS_MAX`, `BOTS_ONLY_WITH_PLAYERS`, `ADDCLASS_POOL_SIZE`, `RNDBOT_SYNC_ENABLED`, techo de nivel, `PROGRESSION_LIMIT` → `Playerbots.MinRandomBots`, `MaxRandomBots`, `AddClassAccountPoolSize`, `DisabledWithoutRealPlayer`, `RandomBotMaxLevel`, `SyncLevelWithPlayers`, `DisableDeathKnightLogin`, `RandomBotJoinLfg=0`, `LevelBrackets.Enabled=0`, `ResetBotLevel.Enabled=0` |
| `mod-individual-progression` | `individualProgression.conf` | `PROGRESSION_LIMIT`, `DISABLE_RDF`, techo de nivel → `IndividualProgression.Enable=1`, `ProgressionLimit`, `DisableRDF`, `BotAccountsMaxLevel`; también fija `QuestXPFix=1`, `VanillaPowerAdjustment` y `VanillaHealingAdjustment` |
| `mod-ale` | `mod_ale.conf` | Motor Lua de AzerothCore (sucesor oficial de Eluna/mod-eluna). `ALE.Enabled=true`, `ALE.ScriptPath=/home/container/lua_scripts`; scripts propios en `/home/container/lua_scripts/` |

Playerbots usa una base propia (`acore_playerbots`) y un fork del core. Su actualizador de base se ejecuta al iniciar `worldserver` (`Playerbots.Updates.EnableDatabases=1`).

## Extras

| Módulo | Archivo | Default | Variables / notas |
|---|---|---|---|
| `mod-challenges` | `mod_challenges.conf` | Activado | Retos opt-in: Hardcore, Iron Man, Self-Found, Self-Crafted, Quest XP Only e Item Quality. El parche del módulo convierte el Hardcore en fantasma permanente. Exhaustion no está disponible (este fork no tiene su hook de descanso); Slow XP y Boaring desactivados. Sin anuncios ni ventana al entrar. |
| `mod-autobalance` | `AutoBalance.conf` | Activado | `AUTOBALANCE_ENABLED` → `AutoBalance.Enable.Global`. Escala el contenido al tamaño del grupo. `AutoBalanceAnnounce.enable=0` y `AutoBalance.PlayerChangeNotify=0` para no enviar avisos automáticos. |
| `mod-aoe-loot` | `mod_aoe_loot.conf` | Activado | `AOE_LOOT_ENABLED` → `AOELoot.Enable`; `AOELoot.Message=0` (sin aviso al entrar). |
| `mod-dungeon-clear` | `mod_dungeon_clear.conf` | Activado | `DUNGEON_CLEAR_ENABLED` → `DungeonClear.Enable`. Solo se activa con `.dc`/addon por parte de un jugador. |
| `mod-rndbot-sync` | `mod_rndbot_sync.conf` | Activado | `RNDBOT_SYNC_ENABLED` → `RndBotSync.Enabled` y `RndBotSync.DeathKnightProgression.Enabled`. No lo utilices a la vez que `Playerbots.SyncLevelWithPlayers=1`. |
| `mod-era-events` | `mod_era_events.conf` | Activado | `ERA_EVENTS_ENABLED` → `EraEvents.Enable`. Los eventos programados requieren 2 jugadores reales de la era; un GM puede lanzarlos con `.era start`. Sus avisos son parte del evento. |
| `mod-individual-progression-announce` | `individual_progression_announce.conf` | Activado, silenciado | El módulo de aviso de progresión al entrar está parcheado para no enviar mensajes. |
| `mod-forever-journal` | `mod_forever_journal.conf` | Activado | `JOURNAL_ENABLED` → `Journal.Enable`. El módulo no hace nada visible sin el addon `Journal` en el cliente. |
| `mod-ah-bot-plus` | `mod_ahbot.conf` | Desactivado | `AHBOT_ENABLED`, `AHBOT_GUIDS`, `AHBOT_BUYER_ENABLED`. Requiere un personaje no bot existente. |
| `mod-hardcore` | `mod_harcore.conf` | Desactivado | Módulo antiguo de hardcore global; se deja con `HARDCORE_ENABLED=0`. No usarlo a la vez que el Hardcore opt-in de `mod-challenges`. |
| `mod-levelsync` | `mod_levelsync.conf` | Activado | `LEVELSYNC_ENABLED`, `LEVELSYNC_ALLOW_MONEY` (por defecto 0) → `LevelSync.Enable`, `LevelSync.AllowMoneyCommands`. Su esquema base se importa al arrancar. |

## Dificultad y herencias

- La XP global se multiplica por `XP_RATE` (0,5 por defecto). Afecta a kill, quest, explore, pet y battlegrounds.
- `mod-ale` carga `/home/container/lua_scripts/no_heirlooms.lua`: impide equipar o usar objetos de calidad herencia y muestra un aviso al jugador que lo intenta. Los heirloom que ya estuvieran equipados antes de aplicar el cambio no se eliminan automáticamente.
- El Hardcore de `mod-challenges` es opt-in y, una vez aceptado, la muerte es permanente: un parche del módulo impide resucitar (corpse run, spirit healer, resurrecciones de jugadores, piedra de alma o revive de GM). El antiguo `mod-hardcore` global queda desactivado.

## Auction House Bot

`mod-ah-bot-plus` no se puede activar de forma útil sin un personaje subastador:

1. Crea un personaje **normal** (no un bot de Playerbots) en una cuenta de jugador.
2. Consulta su GUID en `acore_characters`:

   ```sql
   SELECT guid, name FROM characters WHERE name = 'NombreDelSubastador';
   ```

3. Pon el GUID en `AHBOT_GUIDS` (sin espacios; varios separados por comas) y `AHBOT_ENABLED=1`.
4. Si quieres que también compre, activa `AHBOT_BUYER_ENABLED=1`.
5. Reinicia. El vendedor publica poco a poco: tarda horas en llenar la Casa de Subastas.

El egg activa `AuctionHouseBot.EquipItemUseOrEquipLevelRestrict` con `MaxLevel` igual al techo de la era para que el bot no publique equipo que requiera más nivel del permitido. No es un filtro perfecto de contenido (objetos sin requisito de nivel, recetas, etc. pueden colarse); revisa las opciones de filtrado de `mod_ahbot.conf` si quieres una separación estricta por eras.

## Notas de compatibilidad

- `INCLUDE_EXTRAS=0` compila solo el núcleo. En el egg autocompilado es una variable; en el precompilado es un build-arg. En ese caso faltan los archivos de configuración de extras y el arranque avisa, pero el servidor funciona.
- `mod-rndbot-sync` se desactiva solo si detecta `Playerbots.LevelBrackets.Enabled` o `Playerbots.ResetBotLevel.Enabled`; el egg los mantiene en 0.
- `mod-levelsync` documenta su SQL base como importación manual; el arranque lo aplica desde el módulo. No requiere interacción.
- `mod-forever-journal` reemplaza al antiguo `mod-forever-dungeon-journal` y no debe convivir con `mod-npc-finder`; aquí no se incluye este último.
- Los avisos automáticos de login de Playerbots (contador de bots), Individual Progression, AutoBalance, AoE Loot y el estado de Hardcore están desactivados. Se mantiene el aviso de atribución de Playerbots (`This server runs with mod-playerbots ...`) y el chat normal de los bots.
- Los módulos extra son proyectos de terceros con sus propias licencias y ritmo de actualización. Si un cambio de core rompe alguno, fija un commit anterior o compila con `INCLUDE_EXTRAS=0` mientras lo resuelves.
- No se incluyen: `mod-ollama-chat` (petición), `mod-lfg-progression` (depende de activar RDF), `mod-transmog` (estética Classic), `mod-solocraft` (duplica AutoBalance), NPCBots (duplica Playerbots), `mod-global-progression-authority` (desarrollo, no producción) ni contenido custom.
