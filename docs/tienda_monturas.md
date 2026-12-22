# Tienda de monturas

La tienda tiene dos partes:

- **Addon `TiendaMonturas`**: añade el botón **Tienda** al menú Escape y abre la ventana con lista, buscador, vista previa 3D, precios, rareza y candados. También se abre con `/tienda` o `/shop`.
- **Script ALE**: `docker/lua/tienda_monturas.lua` con su tabla generada `docker/lua/00_tienda_monturas_datos.lua`. Valida requisitos, precio y oro, enseña el conjuro de montura y registra la compra.

El cliente no obtiene monturas por sí mismo: envía `HELLO` o `BUY:<spell>` por el canal addon con prefijo `TMSHOP`, y el servidor responde con el estado, precios y resultado de la compra.

El addon **1.0.1** corrige el scroll de la lista (solo se veía la primera fila), sustituye la API `Texture:SetShown` —inexistente en Wrath 3.3.5a—, selecciona automáticamente la primera montura para mostrar la vista previa 3D y añade el diagnóstico `/tiendadiag`. No requiere reconstruir ni reiniciar el servidor.

La versión **1.0.2** añade fondos opacos propios (sin depender de `SetBackdrop`), una interfaz renovada y llama a `PlayerModel:SetCamera(0)` para que el modelo 3D se renderice en visores creados por código. También corrige la superposición del botón Tienda con Volver al juego en el menú Escape.

La versión **1.0.3** registra la tienda en `UISpecialFrames` para que ESC la cierre y el siguiente ESC vuelva a mostrar el menú del juego. El `PlayerModel` pasa a ser hijo directo del marco principal, por encima del panel de vista previa, y usa `SetCamera(0)` con `SetPosition(0, 0, -2)`; si `GetModel()` sigue vacío, muestra un icono de respaldo.

La versión **1.0.4** detecta los clientes Android basados en el port de WoW 3.3.5a (`__AndroidModelSetUnit`): en ellos `PlayerModel:SetCreature` es una función vacía, por lo que no es posible mostrar una montura arbitraria en 3D desde un addon. Se muestra un icono grande y se avisa en el panel; en PC 3.3.5a el modelo 3D sigue activo. Además, el botón Tienda ya no modifica `GameMenuFrame`: se acopla encima del menú y el menú permanece abierto debajo de la tienda.

La versión **1.0.5** simplifica el botón del menú: es hijo directo de `GameMenuFrame`, acoplado como pestaña lateral derecha, y se muestra/oculta con el menú sin hooks ni cambios de tamaño. Su creación está protegida con `pcall`; si falla, el addon sigue cargando y `/tienda` sigue disponible.

La versión **1.0.6** coloca **Tienda** como último botón del menú Escape, debajo de **Volver al juego**, alineado con los botones nativos; el marco se amplía lo justo para que quepa. En PC la vista previa usa de nuevo el camino estándar de Wrath para `PlayerModel` (`ClearModel` → `SetCreature` → `SetFacing(0)` → `SetModelScale(1)` → `SetPosition(0,0,0)`), sin ocultar ni forzar cámara.

La versión **1.0.7** rehace la interfaz con recursos nativos de WotLK (marco y placa de diálogo, botones `GameMenuButtonTemplate`, tipografías y resaltados del juego). El `PlayerModel` se ancla directamente al marco principal y usa `SetLight` + `SetCamera(0)` + `SetPosition(0,0,-2)` para forzar una vista iluminada de la criatura.

La versión **1.0.8** sigue exactamente el patrón del visor nativo de monturas de Hisha (`Hisha/mod-native-mounts`): `PlayerModel` hijo directo del marco principal y la textura `UI-DialogBox-Background-Dark` como textura independiente en la capa `BACKGROUND`. El núcleo (`ClearModel`, `SetCreature`, `SetFacing`, `SetModelScale`, `SetPosition`) va en su propio `pcall`; luz y cámara son opcionales y no pueden anular la carga del modelo. La cámara se reintenta 2,5 s y, si `GetModel()` sigue vacío, se muestra el icono de respaldo.

La versión **1.1.0** añade favoritas persistentes en el cliente, filtros por rareza y tipo, contador de resultados, botón Actualizar, búsqueda por spell ID, descuento global y estado de oro en tiempo real. El servidor envía `DISCOUNT:<porcentaje>` durante la sincronización y aplica ese mismo descuento al cobrar.

La versión **1.1.1** detecta clientes con API moderna y crea los marcos con `BackdropTemplate`, imprescindible para que `SetBackdrop` dibuje el fondo y los bordes. El diagnóstico `/tiendadiag` incluye ahora `api`, `backdropTemplate`, `build`, `archivo3D` y `displayInfo`; en API moderna la carga del modelo se verifica con `GetDisplayInfo()`.

La versión **1.1.2** añade resolución de display IDs en el servidor: al arrancar consulta `creature_template_model.CreatureDisplayID` para las 271 criaturas de vista previa y los envía con `DISPLAY` en la sincronización. El addon aplica `SetDisplayInfo(displayID)` como alternativa a `SetCreature`. El protocolo anterior sigue funcionando: si no llega `DISPLAY`, se usa solo `SetCreature`.

La versión **1.1.3** deja de usar `SetBackdrop` en el cliente del usuario (informaba `backdropTemplate=false` y no pintaba fondos): el fondo principal y los paneles son texturas nativas sobre la capa `BACKGROUND`. El `PlayerModel` pasa a ser una ventana independiente sobre `UIParent`, en estrato `DIALOG` y con nivel alto, anclada al área de vista previa y ocultada al cerrar la tienda.

## Catálogo

La versión 1.0.0 incluye **271 conjuros de montura** del catálogo WotLK (build 12340):

- **Monturas básicas:** se compran solo con oro. Se respetan los requisitos base de nivel, jinete, raza, clase y profesión.
- **Monturas especiales:** 21 monturas con logro nativo obligatorio. El jugador debe haber completado el logro en ese personaje.
- **Exclusivas de Hardcore:** `Tigre Espectral Veloz` (spell 42777) e `Invencible` (spell 72286) solo se desbloquean con un personaje que tenga Hardcore **finalizado** (`mod_challenges_character.challenge = 1` y `state = 2`). Después se pagan con oro como cualquier otra compra.

La lista de requisitos especiales está en `tools/tienda_monturas/classification.json`. El catálogo se regenera con:

```bash
node tools/tienda_monturas/build_tienda_monturas.mjs
```

El catálogo fuente y los datos de modelo proceden de `Hisha/mod-native-mounts` (MIT); sus avisos están en `tools/tienda_monturas/NATIVE_MOUNTS_LICENSE.txt` y `addons/TiendaMonturas/THIRD_PARTY_NOTICES.txt`.

## Precios sin tocar el script

El servidor lee `/home/container/etc/tienda_monturas.conf`. El archivo se crea una sola vez a partir de la plantilla; las ediciones posteriores desde Pelican se conservan.

```ini
[precios]
comun = 100
poco_comun = 500
raro = 2000
epico = 8000
legendario = 25000

# Opcional: sobrescribir una montura concreta (spell ID)
[montura.42777]
precio = 30000

# Descuento global temporal: 0 = sin descuento, 100 = gratis
[descuento]
porcentaje = 0
```

Los importes están en oro. El servidor los convierte a cobre y los envía al addon cada vez que la tienda se abre, así que un cambio de precios no requiere modificar Lua ni reconstruir el addon. Para aplicarlo, reinicia el servidor (o recarga la configuración/ALE si tu instalación lo permite).

El descuento se aplica después del precio base u override: el servidor cobra el cobre ya rebajado y el addon muestra la rebaja y el precio anterior. `DISCOUNT` viaja en el mensaje de sincronización; si el servidor antiguo no lo envía, el addon usa 0 %.

`shop_mount_unlocks` queda preparada para requisitos de eventos personalizados (`reqKind = "event"` con `reqKey`), aunque la versión 1.0.0 no asigna ninguno: los eventos de `mod-era-events` no registran por sí solos la finalización por personaje.

## Datos y auditoría

El script crea en `acore_characters`:

- `shop_mount_purchases`: `id`, `guid`, `spell`, `price`, `purchased_at`.
- `shop_mount_unlocks`: `guid`, `unlock_key`, `unlocked_at`, `source` (para futuros requisitos de evento).

Los logros nativos se consultan en `character_achievement`; Hardcore en `mod_challenges_character`. No se concede ni retira ningún requisito al comprar.

## Instalación del addon

1. Copia la carpeta `addons/TiendaMonturas` (o descomprime el ZIP liberado) en `Interface/AddOns/`.
2. Ejecuta `/reload`.
3. Pulsa **Tienda** en el menú Escape o usa `/tienda`.

El servidor precompilado incluye los dos Lua y la plantilla de configuración. Los scripts se copian a `/home/container/lua_scripts` en cada arranque; el archivo de precios solo se crea si no existe.
