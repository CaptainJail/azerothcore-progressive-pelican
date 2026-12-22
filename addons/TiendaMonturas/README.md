# TiendaMonturas

Addon de tienda de monturas para WoW 3.3.5a (build 12340).

## Instalación

1. Descomprime la carpeta `TiendaMonturas` dentro de:
   `World of Warcraft/Interface/AddOns/`
2. Entra al juego y ejecuta `/reload`.
3. Abre el menú Escape y pulsa **Tienda**. También puedes usar `/tienda` o `/shop`.

El addon no necesita parche de cliente. El servidor debe tener el script ALE
`tienda_monturas.lua` y su tabla de datos; vienen incluidos en la imagen del
servidor. En WoW-Imito Android, coloca la carpeta del addon en la ruta de
addons que use el cliente.

## Qué muestra

- Lista de todas las monturas del catálogo WotLK, con buscador y filtro.
- Vista previa 3D de la montura seleccionada.
- Rareza, nivel, jinete, tipo (terrestre/volador), profesión si aplica y precio.
- Candado en las monturas bloqueadas y texto con el requisito para desbloquearlas.
- Estado: disponible, ya aprendida, bloqueada por requisito, bloqueada por
  requisitos base o sincronizando.

El botón **Comprar** solo se activa cuando el servidor confirma que la montura
está disponible. El servidor valida de nuevo el precio, el oro y los requisitos;
el addon nunca puede alterar el precio ni conceder una montura.

## Requisitos de la versión 1.1.3

- **Por personaje:** los logros y Hardcore se comprueban en el personaje actual.
- **Monturas básicas:** solo oro, respetando raza, clase, nivel, jinete y
  profesión cuando corresponda.
- **Monturas especiales:** 21 monturas de bandas/mazmorras requieren un logro
  nativo concreto. El addon explica cuál.
- **Exclusivas de Hardcore:** `Invencible` y `Tigre Espectral Veloz` solo se
  desbloquean al completar el desafío Hardcore (estado finalizado en
  `mod-challenges`). No se pueden comprar sin ese requisito.
- Los precios se muestran en oro del juego y se leen del servidor; el archivo de
  configuración del servidor permite cambiarlos sin recompilar el addon.

## Cambios en la versión 1.0.1

- Corregido el error de compatibilidad con WoW 3.3.5a que usaba
  `Texture:SetShown` (inexistente en Wrath) al actualizar las filas; ahora se
  usan `Show()`/`Hide()`.
- Forzada la actualización del ScrollFrame al cambiar la altura de la lista y
  añadida la rueda del ratón; el contenido completo ya no queda recortado a la
  primera fila.
- La primera montura se selecciona y se muestra en 3D automáticamente al abrir.
  La vista previa usa la configuración estándar de Wrath (`SetCreature`,
  `SetFacing(0)`, `SetPosition(0,0,0)`).
- Si la vista 3D falla, se muestra un icono y el error concreto aparece en el
  chat. El comando `/tiendadiag` muestra el número de filas, estado de
  sincronización y estado del modelo.
- Sincronización con reintento automático si el servidor descarta un `HELLO`
  por el límite de frecuencia de un segundo.
- Botón del menú Escape separado correctamente del botón Salir.

## Cambios en la versión 1.0.2

- La ventana ya no depende de `SetBackdrop`: usa fondos opacos propios con
  `ChatFrameBackground` y bordes dorados. Corrige la ventana transparente por la
  que se veían el mundo y el chat del juego.
- La vista previa 3D llama a `SetCamera(0)` tras `SetCreature` y lo reaplica
  mientras carga el modelo, como hacen los visores de monturas de Wrath.
- Interfaz renovada: cabecera con título y subtítulo, fondo oscuro, paneles
  delimitados, filas alternas, selección e hover propios, marcador de búsqueda
  y tarjeta de requisitos.
- El botón **Tienda** del menú Escape se crea por primera vez cuando el menú ya
  está visible, capturando su altura real; ya no se superpone a **Volver al
  juego**.

## Cambios en la versión 1.0.3

- La tienda se registra en `UISpecialFrames`: **ESC cierra la tienda** en lugar
  de activar el menú de juego a escondidas detrás. Al pulsar ESC de nuevo se
  abre el menú Escape con normalidad.
- El `PlayerModel` ya no es hijo del panel de vista previa: se crea como hijo
  directo del marco principal y con nivel de marco superior, para que ningún
  fondo o borde lo tape. Se usa `SetCamera(0)` en el orden de los visores de
  Wrath y `SetPosition(0, 0, -2)` para alejar la cámara.
- Si el cliente no carga el modelo (`GetModel()` vacío tras 2 segundos), se
  muestra automáticamente el icono grande y se explica en el chat.

## Cambios en la versión 1.0.4

- **Compatibilidad con WoW-Imito/Android:** esos clientes implementan
  `PlayerModel:SetCreature` como una función vacía y solo dibujan modelos de
  unidades. El addon lo detecta (`__AndroidModelSetUnit`);
  en Android muestra una vista previa grande con el icono de la montura y lo
  explica en el panel, en lugar de dejar un recuadro vacío. En el cliente PC
  3.3.5a se sigue usando el modelo 3D.
- El botón **Tienda** ahora es un botón independiente acoplado encima del menú
  Escape. Ya no se redimensiona ni se modifica `GameMenuFrame`, y el menú
  permanece abierto debajo de la tienda: al cerrar la tienda con ESC o con la X
  vuelve a verse el menú inmediatamente.

## Cambios en la versión 1.0.5

- El botón **Tienda** vuelve a ser hijo de `GameMenuFrame`, ahora como pestaña
  lateral derecha (`LEFT` respecto a `RIGHT` del menú). Se muestra y oculta con
  el menú de forma automática, sin hooks ni cambios de tamaño. La creación va
  protegida con `pcall`; si fallara, lo indica en el chat y el addon sigue
  cargando para funcionar con `/tienda`.
- La cabecera muestra **v1.0.5** para confirmar la versión instalada.

## Cambios en la versión 1.0.6

- El botón **Tienda** se coloca al final del menú Escape, debajo de **Volver al
  juego**, con el mismo ancho, alto y alineación que los botones nativos.
  La ventana se amplía sólo lo necesario y no se mueve ningún botón nativo.
  El botón se crea de forma diferida en `OnShow` y protegido con `pcall`.
- La vista previa de PC vuelve al camino estándar de Wrath que usa el visor
  nativo: `PlayerModel` hijo directo del marco principal, visible por defecto,
  `ClearModel`, `SetCreature`, `SetFacing(0)`, `SetModelScale(1)` y
  `SetPosition(0,0,0)`, sin forzar cámara ni ocultarlo antes de asignarlo.
- La detección Android y el respaldo de icono se mantienen.

## Cambios en la versión 1.0.7

- Interfaz reconstruida con el aspecto nativo de WotLK: marco
  `UI-DialogBox-Border`/`UI-DialogBox-Background`, placa de título
  `UI-DialogBox-Header`, botones `GameMenuButtonTemplate`, scroll y editores
  nativos, resaltado dorado de lista `UI-QuestTitleHighlight`, paneles oscuros
  nativos para vista previa y detalles y tipografías del juego.
- El `PlayerModel` de PC se ancla directamente al marco principal, justo encima
  del panel oscuro, y se configura como visor nativo: `SetLight`, `SetCamera(0)`,
  `SetModelScale(1)`, `SetPosition(0,0,-2)`, `SetFacing(0)`.
- Se retiran los fondos planos propios y la caja de estado personalizada.

## Cambios en la versión 1.0.8

- Confirmado el patrón real de WoW 3.3.5a en el visor nativo de
  `Hisha/mod-native-mounts`: `PlayerModel` hijo directo del marco con la textura
  oscura en la capa `BACKGROUND`, `ClearModel` y `SetCreature(variant.creature)`.
- El fondo oscuro de la vista previa ya no es un marco hijo con backdrop: es una
  textura del marco principal. El `PlayerModel` queda como hijo directo, igual
  que en el código nativo de referencia.
- `SetCreature`, `SetFacing`, `SetModelScale` y `SetPosition` son el núcleo
  protegido. `SetLight` y `SetAlpha` se aplican aparte y no pueden invalidar la
  asignación del modelo. La cámara se reintenta durante 2,5 segundos.
- Si `GetModel()` sigue vacío a los 2,5 segundos se muestra el icono de respaldo.
- Se elimina la rotación por clic para no añadir scripts al widget del modelo.

## Cambios en la versión 1.1.0

- **Favoritas:** botón para marcar/desmarcar la montura seleccionada y filtro
  «Favoritas». Se guardan por cuenta/cliente en `TiendaMonturasFavoritos`.
- **Filtros nuevos:** rareza (Común…Legendario) y tipo (Terrestres, Voladores,
  Profesión), combinables con búsqueda, estado y favoritas.
- **Contador de resultados** en la cabecera del catálogo.
- **Actualizar tienda:** botón que vuelve a pedir al servidor precios, descuento
  y estados sin cerrar la ventana.
- **Búsqueda por ID de conjuro**, además de por nombre.
- **Descuento global:** muestra el precio rebajado, el porcentaje y el precio
  anterior cuando el servidor envía `DISCOUNT`.
- **Estado de oro:** indica «Tu oro» o cuánto falta, y se actualiza con el evento
  `PLAYER_MONEY`. El servidor sigue siendo quien valida y cobra.
- Corregido el mensaje de timeout de compra, que se sobrescribía al refrescar
  los detalles.
- La vista previa usa ahora el fondo oscuro como textura del marco principal y
  el `PlayerModel` como hijo directo, siguiendo el código nativo de Hisha.

## Cambios en la versión 1.1.1

- **Compatibilidad con API moderna:** los marcos con `SetBackdrop` se crean con
  la plantilla `BackdropTemplate` cuando existe. En clientes modernos,
  `SetBackdrop` no dibuja nada en un marco creado sin esa plantilla; eso
  explicaba la ventana transparente y la falta de fondo del visor.
- **Diagnóstico de cliente:** `/tiendadiag` muestra `api`, `backdropTemplate`,
  `build`, `archivo3D` (con su tipo) y `displayInfo`. `GetModel()` devolviendo
  una tabla ya no se interpreta como éxito.
- En API moderna el modelo se comprueba con `GetDisplayInfo()`; si devuelve 0 se
  muestra el icono de respaldo. Se aplica `SetPortraitZoom(0)` y se omite la luz
  con firma antigua y la cámara repetida.

## Cambios en la versión 1.1.2

- El servidor resuelve el **display ID real** de cada criatura de vista previa
  consultando `acore_world.creature_template_model.CreatureDisplayID` y lo envía al addon en
  mensajes `DISPLAY:<spell>:<displayId>;`.
- El addon sigue llamando a `SetCreature` y, si conoce el display ID, aplica
  `SetDisplayInfo(displayID)` como vía alternativa para que el cliente cargue
  la criatura desde su DBC.
- En 3.3.5a clásico, una tabla devuelta por `GetModel()` vuelve a contarse como
  modelo cargado (antes se ocultaba erróneamente tras 2,5 s).
- `SetBackdropColor`/`SetBackdropBorderColor(1,1,1,1)` se aplican explícitamente
  a todos los marcos con backdrop.
- `/tiendadiag` añade `displayEnviado` para ver qué display ID recibió el addon.

## Cambios en la versión 1.1.3

- El fondo principal y los paneles ya no dependen de `SetBackdrop` (que en el
  cliente del usuario no pintaba): se usan texturas nativas
  `UI-DialogBox-Background` y `UI-DialogBox-Background-Dark` sobre la capa
  `BACKGROUND`, más un borde dorado fino.
- El `PlayerModel` se crea como ventana independiente (`UIParent`, estrato
  `DIALOG`, nivel muy superior al de la tienda) anclada sobre el panel de vista
  previa. Se muestra antes de `SetCreature`/`SetDisplayInfo` y se
  oculta al cerrar la tienda.
- Así el modelo no depende de parentesco, frame level relativo ni fondos del
  marco de la tienda.

## Referencias verificadas (WoW 3.3.5a)

- Visor nativo de monturas de Hisha: `NativeMountsFrame.lua` usa
  `ClearModel → SetCreature → SetFacing(0) → SetModelScale(1) → SetPosition(0,0,0)`
  y su XML declara un `PlayerModel` hijo del marco con fondo `BACKGROUND`.
- `MethodDungeonTools` crea `PlayerModel` por código y aplica `SetCreature`,
  `SetCamera(0)`, `SetModelScale`, `SetPosition`, `SetFacing` y `SetLight`.
- `DalaranAH` crea `PlayerModel` dinámicamente con
  `CreateFrame("PlayerModel", nil, botón)`, `SetCreature` y `SetCamera(0)`.
- `wowgaming/3.3.5-interface-files` contiene el `GameMenuFrame.xml` original de
  Wrath: botones encadenados de arriba abajo, con `GameMenuButtonContinue` como
  último botón y una separación de 16 px respecto a `GameMenuButtonQuit`.

## Créditos

El catálogo de monturas y los datos de vista previa derivan de
[Hisha/mod-native-mounts](https://github.com/Hisha/mod-native-mounts), publicado
bajo licencia MIT. Consulta `THIRD_PARTY_NOTICES.txt`.
