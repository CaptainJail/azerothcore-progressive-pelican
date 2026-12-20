# Addons de cliente

Los addons son de cliente: no van dentro del Yolk ni del egg. Cada jugador los instala en `Interface/AddOns` de su cliente 3.3.5a. No se distribuyen binarios en este repositorio; descárgalos de sus proyectos.

## Journal

El módulo `mod-forever-journal` necesita el addon **Journal** para mostrar la interfaz. El addon está en el propio repositorio del módulo:

- [wow-mod-forever-journal](https://github.com/buildthehomelab/wow-mod-forever-journal) → carpeta `addon/Journal`.

Addons complementarios (opcionales) para servidores con Individual Progression:

- [JournalProgression](https://github.com/EvilTactician/JournalProgression): pestaña de progresión.
- [JournalGearGuide](https://github.com/EvilTactician/JournalGearGuide): guía de equipo.

Sin el addon Journal el módulo servidor no muestra el diario; puede seguir funcionando el resto del servidor.

## Playerbots

- Lista oficial de addons y sub-módulos en la [wiki de mod-playerbots](https://github.com/mod-playerbots/mod-playerbots/wiki).
- Addons de la comunidad para controlar bots con interfaz (por ejemplo, MultiBot / MultiBot-Chatless) se descargan aparte. No son necesarios para que Playerbots funcione.

## LevelSync

- [LevelsyncUI](https://github.com/Lichborne-AC/LevelsyncUI): interfaz gráfica para `mod-levelsync`. No es obligatoria; todos los comandos funcionan por chat.
- [PlayerbotManager](https://github.com/Lichborne-AC/PlayerbotManager): addon de gestión de bots pensado para usarse junto a LevelSync.

## Dungeon Clear

- [mod-dungeon-clear-addon](https://github.com/jrad7/mod-dungeon-clear-addon): panel dentro del juego para activar, pausar y configurar la limpieza de mazmorras. El módulo servidor funciona sin él con comandos `.dc`.

## Aviso

Los addons deben ser compatibles con la versión del módulo servidor que tengas compilada. Si actualizas un módulo, actualiza también su addon. El cliente debe ser 3.3.5a (build 12340).
