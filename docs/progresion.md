# Progresión

La progresión la lleva `mod-individual-progression`: cada personaje avanza por su cuenta a través de las etapas 0–18 (Vanilla, TBC y WotLK). El servidor añade un **techo global** con la variable `PROGRESSION_LIMIT`, que se aplica a `IndividualProgression.ProgressionLimit`.

Es importante entender la diferencia:

- **Individual:** cada personaje sigue teniendo que completar jefes, misiones y niveles de su etapa para pasar a la siguiente.
- **Techo global:** el administrador decide hasta qué etapa puede llegar cualquiera. Subir el techo no adelanta a los personajes; solo deja de bloquearles el siguiente tramo.
- No es una era global estricta. Dos personajes del mismo reino pueden estar en etapas distintas y ver contenido distinto.

## Valores útiles

| `PROGRESSION_LIMIT` | Estado del servidor | Nivel máximo aplicado |
|---:|---|---:|
| `7` | Vanilla completa; TBC bloqueado | 60 |
| `8` | Empieza TBC (Kara, Gruul, Magtheridon) | 70 |
| `12` | TBC completa; WotLK bloqueado | 70 |
| `13` | Empieza WotLK (Naxx, EoE, OS) | 80 |
| `18` | WotLK completo | 80 |
| `0` | Sin techo (equivalente a 18) | 80 |

El egg deriva el nivel máximo de jugadores y bots del valor del techo:

- etapas `1–7`: nivel 60;
- etapas `8–12`: nivel 70;
- etapas `13–18` o `0`: nivel 80.

`MaxPlayerLevel`, `Playerbots.RandomBotMaxLevel` e `IndividualProgression.BotAccountsMaxLevel` se ajustan a ese valor en cada arranque.

## Abrir una expansión

1. Haz backup de las 4 bases.
2. Cambia `PROGRESSION_LIMIT` en las variables del servidor (por ejemplo, de `7` a `12`).
3. Reinicia el servidor.
4. Comprueba en el log el mensaje `[start] Progresión: ...` y que el nivel máximo sea el esperado.
5. Los jugadores que ya hayan completado su tramo individual podrán seguir; los demás seguirán en su etapa.

Para abrir WotLK, usa `13`–`18` (o `0`). Para una experiencia por parches de Vanilla, puedes empezar en valores bajos e ir subiendo el techo; recuerda que el avance real sigue dependiendo del progreso individual.

## Personajes nuevos

Los personajes nuevos empiezan en la etapa 0. Si quieres que empiecen más avanzados, el módulo permite `IndividualProgression.StartingProgression`, pero el egg no lo gestiona porque rompe la idea de journey Classic. Si lo necesitas, edítalo en `/home/container/etc/modules/individualProgression.conf` (el script no sobrescribe esa clave).

## RDF y perfil Classic

Por defecto `DISABLE_RDF=1`, que se traduce en `IndividualProgression.DisableRDF=1`. El buscador aleatorio de mazmorras queda desactivado; el grupo específico y los eventos de festividad siguen disponibles. Si lo vuelves a activar, ten en cuenta que no está incluido `wow-mod-lfg-progression`, por lo que el buscador no respetará los candados de progresión individual.

Otras opciones de sabor Classic del módulo (ajustes de poder de Vanilla/TBC, reglas de grupo, etc.) están en `/home/container/etc/modules/individualProgression.conf`. Las claves gestionadas por el egg se reaplican al arrancar; las demás se conservan.

## Dificultad Classic/Turtle

La experiencia está pensada para subir despacio, no para llegar rápido a 60:

- `XP_RATE=0.5` por defecto. `start.sh` aplica ese multiplicador a `Rate.XP.Kill`, `Rate.XP.Quest`, `Rate.XP.Quest.DF`, `Rate.XP.Explore`, `Rate.XP.Pet`, todas las `Rate.XP.BattlegroundKill*` y `Rate.XP.BattlegroundBonus`.
- `IndividualProgression.QuestXPFix=1` se aplica siempre, para devolver a las misiones afectadas la XP anterior a los cambios de TBC/WotLK. El resultado de ambas medidas es acumulativo.
- `IndividualProgression.VanillaPowerAdjustment=0.9` y `VanillaHealingAdjustment=0.9` por defecto. Son valores de partida: si quieres un Classic más duro, bájalos; si vas a subir el techo a TBC/WotLK, revisa también los ajustes TBC.
- El **Hardcore es opt-in por personaje** en `mod-challenges`. Se acepta en el Santuario de Desafíos o con `.challenge hardcore`; una vez aceptado, al morir el personaje queda como fantasma permanente y el parche del módulo impide cualquier resurrección. El antiguo `mod-hardcore` global queda desactivado.
- `mod-challenges` aporta además retos opcionales: Iron Man, Self-Found, Self-Crafted, Quest XP Only e Item Quality. Exhaustion no está disponible porque este fork de Playerbots no tiene el hook de descanso que necesita. Slow XP y Boaring están desactivados en ese módulo; la XP lenta ya es global.
- Los retos se aceptan en el Santuario de Desafíos o con `.challenge`; el módulo no muestra ventana de primer login ni recordatorios.
- Los heirloom están bloqueados mediante `mod-ale` (`/home/container/lua_scripts/no_heirlooms.lua`). El script devuelve un error al intentar equiparlos; no borra los que ya estuvieran equipados antes del cambio.

Los detalles de configuración están en [modulos.md](modulos.md).

## Bots y progresión

`mod-rndbot-sync` mantiene a los bots aleatorios cerca del nivel, equipo y progresión del jugador real de mayor nivel. Para evitar dos gestores:

- Si `RNDBOT_SYNC_ENABLED=1` (por defecto), el script desactiva `Playerbots.SyncLevelWithPlayers` y deja que rndbot-sync controle el nivel de los bots; `Playerbots.LevelBrackets.Enabled` y `Playerbots.ResetBotLevel.Enabled` se mantienen en 0.
- Si `RNDBOT_SYNC_ENABLED=0`, se activa `Playerbots.SyncLevelWithPlayers=1` y el módulo rndbot-sync queda desactivado.
- `Playerbots.DisableDeathKnightLogin` se bloquea mientras el techo sea inferior a 80 y no esté activo rndbot-sync. Con rndbot-sync activo, el módulo aplica su propia puerta de DK hasta la etapa 13.

La base propia de Playerbots (`acore_playerbots`) se crea/migra la primera vez que arranca el `worldserver`; para ello necesita existir y el usuario de MySQL debe tener permisos sobre ella.

## Configuración avanzada

El archivo de configuración de la progresión es `/home/container/etc/modules/individualProgression.conf`. Algunas claves de interés:

- `IndividualProgression.EnforceGroupRules`: si se activa, restringe los grupos a personajes de la misma fase.
- `IndividualProgression.VanillaPowerAdjustment` / `TBCPowerAdjustment`: ajustes de daño para acercarse al balance original.
- `IndividualProgression.DisableRDF`: ya gestionado desde el egg.
- `IndividualProgression.StartingProgression`: etapa inicial de personajes nuevos.

Los módulos extra están documentados en [modulos.md](modulos.md).
