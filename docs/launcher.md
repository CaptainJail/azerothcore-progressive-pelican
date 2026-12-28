# Launcher — Forge of Azeroth 0.8.0

Launcher de escritorio en **Tauri 2 + Rust** con interfaz **React + TypeScript**. Crea cuentas reales en el servidor, descarga el **juego completo** y los **parches** alojados en la VPS, y prepara la tienda de monturas. Sustituye al addon visual anterior.

## Estructura React (cada pieza es un componente)

```
launcher/src/
  App.tsx                         ─ sesión, API configurada, carpeta del juego y toast
  branding.ts                     ─ ★ MARCA: logo, colores, fondos y textos
  constants.ts / types.ts / api.ts
  hooks/
    useServerStatus.ts            ─ salud de la API y puertos del reino
    useGameDistribution.ts        ─ descarga del juego, parches, estado local y progreso
    useCharacters.ts              ─ personajes de la cuenta
    useGameStatus.ts              ─ detecta wow.exe en la carpeta elegida
  components/
    BrandLogo.tsx  Crest.tsx
    brand/BrandIntro.tsx          ─ columna visual de bienvenida
    auth/AuthScreen.tsx           ─ composición de acceso/registro
    auth/AuthTabs.tsx  LoginForm.tsx  RegisterForm.tsx
    layout/AppShell.tsx           ─ contenedor autenticado
    layout/Sidebar.tsx  Topbar.tsx  AppBackdrop.tsx
    sections/HomeSection.tsx      ─ inicio
    sections/GameSection.tsx      ─ juego y parches
    sections/ShopSection.tsx      ─ tienda
    sections/AccountSection.tsx   ─ cuenta y personajes
    sections/SettingsSection.tsx  ─ ajustes
    home/HeroPanel.tsx  StatsGrid.tsx  NextSteps.tsx  AccountSummaryCard.tsx
    game/InstallFolderCard.tsx  GameReleaseCard.tsx  DownloadProgressPanel.tsx  PatchesCard.tsx
    game/PlayButton.tsx           ─ botón Jugar (sidebar e Inicio)
    shop/ShopFeatureCard.tsx
    account/AccountFactsCard.tsx  CharacterListCard.tsx
    settings/ApiSettingsCard.tsx  ClientSettingsCard.tsx
    ui/Button.tsx  Panel.tsx  FormField.tsx  StatusBadge.tsx  SectionIntro.tsx  Toast.tsx
  styles/                         ─ tokens, ui, auth, shell, sections, responsive y launch
```

Cada tarjeta, formulario y sección se edita en su propio archivo. El estado compartido está en los hooks; la composición en `sections/*`.

## Personalizar marca (logo, colores y fondos)

Todo está en **`launcher/src/branding.ts`**:

- `appName`, `realmName`, `gameLabel`, `eyebrow`, `headline`, `tagline`: textos.
- `logo.src`: `null` usa el sello vectorial incluido; para tu logo copia `logo.png` en `launcher/public/branding/` y pon `logo.src: "/branding/logo.png"`.
- `colors`: `background`, `surface`, `surfaceRaised`, `accent`, `accentBright`, `primary`, `primaryHover`, `text`, `muted`, `success`, `danger`. Botones, paneles, bordes, iconos, estados y derivados usan esos tokens mediante variables CSS (`applyBranding` en `src/branding.ts`).
- `backgrounds`: `auth`, `brand`, `app` y `hero`, cada uno con `image` (ruta pública), `overlay` (capas CSS para mantener contraste) y `color` base. Copia tus imágenes en `launcher/public/branding/` y usa por ejemplo `image: "/branding/fondo-app.jpg"`.

Instrucciones rápidas también en `launcher/public/branding/LEEME.txt`. Después de editar: `npm run build` o `npx tauri build --bundles nsis`.

## API desplegada

- URL pública: `https://coolify.weepluz.online/launcher-api`
- Contenedor VPS: `forja-launcher-api`, imagen `ghcr.io/captainjail/forja-launcher-api:latest`, red Docker `coolify`.
- Traefik enruta `Host(coolify.weepluz.online) && PathPrefix(/launcher-api)`, quita el prefijo y pasa al puerto 8080.
- Almacén de distribución persistente: volumen host `/srv/forja-launcher-data` montado en `/data/game` del contenedor.
- Variables privadas en `/root/.forja-launcher-api.env` (modo 600, fuera de Git): DSNs de MySQL, `GAME_DATA_DIR=/data/game`, `MAX_UPLOAD_BYTES` y `ADMIN_TOKEN`.
- MySQL y la API comparten la red `coolify`; la API usa un usuario MySQL con permisos mínimos (`SELECT/INSERT` en `account` y `realmcharacters`; `SELECT` en `realmlist` y `characters`).

Endpoints de cuenta: `GET /api/v1/health`, `POST /api/v1/accounts/register`, `POST /api/v1/accounts/login`, `GET /api/v1/characters`.

Endpoints de distribución: `GET /api/v1/distribution/{perfil}/latest-game`, `GET /api/v1/distribution/{perfil}/patches`, `GET|HEAD /api/v1/files/{sha256}`, y las rutas de administración `PUT /api/v1/admin/files/{sha256}` y `POST /api/v1/admin/releases`.

## Jugar, auto-login y credenciales

- Al iniciar el launcher sin una carpeta guardada, Rust busca el cliente en rutas habituales, incluida `C:\Program Files\WoW 3.3.5a HD (esMX)`, y detecta `wow.exe` (también `Wow.exe`/`wow-64.exe` por nombre, sin confundirlo con `patchmenu.exe`).
- Con un ejecutable detectado aparecen dos botones **Jugar**: uno en el sidebar y otro en el hero de Inicio. Si el juego no está instalado, no se muestran. Esto se aplica igual si el cliente se descargó con el launcher: el estado se recalcula al terminar la instalación/actualización.
- `launcher/src-tauri/src/game_launch.rs` prepara `WTF/Config.wtf` con `SET accountName` y `SET realmList "5.252.52.67"`, deja `realmlist.wtf` apuntando a `5.252.52.67` y lanza el ejecutable con su carpeta como directorio de trabajo.
- El auto-login escribe la contraseña en la pantalla de acceso del cliente mediante `SendInput` de Windows: espera la ventana de WoW, la trae al primer plano (con `SwitchToThisWindow` y `AttachThreadInput` si otra app tiene el foco), escribe la contraseña y pulsa Enter. Si no puede garantizar el foco, no escribe nada y avisa; nunca envía la contraseña a otra ventana.
- La contraseña se mantiene en memoria durante la sesión del launcher. La casilla **«Recordar contraseña en este PC»** del login la guarda opcionalmente como credencial genérica en el **Administrador de credenciales de Windows** (servicio `ForjaDelReino`, usuario de la cuenta) usando `keyring`. Si no se marca, se elimina la credencial guardada de ese usuario. Al reiniciar el launcher, Play recupera la contraseña desde Windows y sigue autenticando sin volver a pedirla.
- Si no hay contraseña en memoria ni guardada, Jugar abre el juego con la cuenta precargada y pide escribir la contraseña en el cliente; nunca inventa ni expone la contraseña en el frontend.
- En una instalación descargada por el launcher, el ejecutable debe venir incluido en el release (`wow.exe` en la raíz). El publisher incluye toda la carpeta de origen; los archivos de configuración de la cuenta se preparan localmente al pulsar Jugar.

## Tienda multi-artículo, oro en la topbar y administración

- La topbar muestra un **selector de personaje** con su nivel, estado y saldo en oro/plata/cobre. El personaje activo se guarda por cuenta en `localStorage` y lo comparten Inicio, Tienda y Cuenta. Sin personajes, la tienda queda desactivada.
- **Acceso a la tienda**: la entrada «Tienda» no aparece en el sidebar y la sección no se renderiza hasta que `gameStatus.installed` es verdadero, es decir, hasta que hay una carpeta de juego configurada con un `wow.exe` válido (cliente existente o descargado). Si el juego deja de estar disponible con la tienda abierta, la app vuelve a Inicio.
- La API amplía `GET /api/v1/characters` con `money` y `online`. Para personajes conectados usa `shop_character_state`, una foto del oro que el puente ALE actualiza cada 2 s; para desconectados lee `characters.money`.
- El catálogo vive en `acore_characters.shop_items` y se siembra con 271 monturas desde la tienda anterior (`migrations/seed_mounts.sql`, precios por rareza y requisitos existentes). Cada producto tiene `kind` (`mount` o `item_mail`), categoría, icono, precio en cobre, referencia (hechizo/entry), cantidad, requisitos, estado y orden. Se pueden añadir más categorías y productos desde el panel sin cambiar código.
- `POST /api/v1/shop/orders` crea un pedido con instantánea de precio y producto; la API valida cuenta, propiedad del personaje, requisitos, oro y compras duplicadas. Nunca confía en precios enviados por el launcher.
- `docker/lua/forja_tienda.lua` procesa los pedidos dentro de worldserver tanto si el personaje está conectado como desconectado:
  - Monturas: `LearnSpell`/`HasSpell`/`ModifyMoney` con el jugador conectado; `character_spell` + descuento atómico de `characters.money` si está desconectado.
  - Resto de items: `SendMail` del juego (correo con el item) y descuento de oro, con devolución del oro si falla el envío.
  - El estado del pedido queda en `shop_orders` (`pending`, `completed`, `failed` con motivo), visible en el historial y en el panel de administración.
- El panel de **Administración** aparece en la barra lateral solo si la cuenta tiene nivel GM suficiente (`ADMIN_MIN_GMLEVEL`, por defecto 3) y ofrece catálogo (crear/editar/activar) y pedidos.
- Validación de administrador: GM mínimo + contraseña de la cuenta escrita de nuevo + **TOTP de 6 dígitos** (Google Authenticator/Authy/1Password) + sesión administrativa en memoria de 15 minutos + bloqueo temporal tras 5 intentos fallidos. La primera inscripción 2FA exige además `ADMIN_ENROLLMENT_CODE` del VPS. El secreto TOTP se guarda cifrado con AES-256-GCM en `acore_auth.launcher_admin_totp` usando `ADMIN_TOTP_KEY` (32 bytes en hex); nunca se persiste el token de administrador en el launcher.

### Configuración del servidor

- Aplicar `services/launcher-api/migrations/001_shop_tables.sql` y después `seed_mounts.sql` (este último con `acore_characters` como base) como root.
- Conceder al usuario de la API (`forja_api`) permisos `SELECT, INSERT, UPDATE, DELETE` en `shop_items`, `shop_orders` y `shop_character_state`; `SELECT` en `characters`, `character_spell`, `character_skills`, `character_achievement`, `mod_challenges_character`, `acore_world.item_template` y `acore_auth.account_access`; y `SELECT, INSERT, UPDATE, DELETE` en `launcher_admin_totp`.
- Variables nuevas de la API: `WORLD_DATABASE_URL` (para validar `item_template`), `ADMIN_TOTP_KEY` (64 hex), `ADMIN_ENROLLMENT_CODE` (código largo aleatorio de un solo uso para inscribir la primera 2FA) y opcional `ADMIN_MIN_GMLEVEL=3`.
- El script `forja_tienda.lua` debe estar en `/home/container/lua_scripts` y cargarse en el arranque del worldserver. `docker/start.sh` ya lo copia desde la imagen (`docker/lua/forja_tienda.lua`); la tienda in-game antigua fue retirada.

- **WebGL (0.6.5)**: antes de crear WowViewer se comprueba que exista un contexto WebGL; si el entorno no lo ofrece (aceleración desactivada, escritorio remoto, navegador sin WebGL), la ficha muestra un aviso y la tienda sigue funcionando. El visor queda aislado en su propio ErrorBoundary.
- **Modo desarrollo (0.6.5)**: se retiró React StrictMode para evitar el doble montaje del canvas WebGL en 	auri dev (el segundo Viewer recibía un contexto nulo). El visor exige WebGL2; si solo hay WebGL1 se muestra un aviso y la tienda sigue operativa.
## Vista previa 3D local, administración ampliada y responsive (0.6.0)

- **Vista previa 3D**: la ficha de la tienda renderiza monturas (y objetos con modelo) con `@roboto_/wotlk-viewer-core` + `@roboto_/wotlk-viewer-react` sobre three.js. Usa los MPQ del cliente instalado: el sidecar Node incluido en `resources/viewer` resuelve cada archivo `/data/...` bajo demanda desde la cadena MPQ y lo sirve en un servidor local de solo lectura (`127.0.0.1`), con caché LRU acotada (256 MB por defecto, `FORJA_VIEWER_CACHE_MB`) en `%LOCALAPPDATA%\ForjaDelReino\wow-viewer-data`. No se extrae el cliente completo a disco. Si el cliente no está instalado, el artículo no tiene modelo o falta Node.js, se muestra un aviso y se conserva el icono. Los assets nunca se suben a la VPS.
- `shop_items.preview_entry` y `preview_display_id` (migración `003_shop_preview_ids.sql`) resuelven las 271 monturas actuales contra `acore_world.creature_template_model`. La caché se invalida si cambia la carpeta del cliente.
- **Estado en vivo**: `shop_character_state` incluye nivel, raza, clase y jinete actualizados por ALE; la API los usa para la disponibilidad de personajes conectados. `shop_bridge_heartbeat` alimenta el estado del puente en el catálogo y en el panel.
- **Operación**: `shop_settings` permite activar/desactivar la tienda y personalizar asunto/cuerpo del correo (`{item}`, `{quantity}`). `shop_admin_audit` registra las acciones administrativas.
- **Panel**: pestañas Resumen (métricas, puente, más vendidos, auditoría), Catálogo (altas/edición, activación masiva, borrado seguro si no hay pedidos), Pedidos (filtros, reintento de fallidos, cancelación de pendientes) y Ajustes (mantenimiento, correo, renombrar categorías).
- **Responsive**: se revisaron anchos 1280, 1024, 900, 768, 640 y 480 px sin desbordamiento horizontal; la ventana mínima de Tauri baja a 820×540.
- **Estabilidad de la tienda (0.6.5)**: la vista previa 3D ya no arranca automáticamente al entrar; se carga al pulsar «Ver modelo 3D». El catálogo se pagina de 24 en 24 artículos y un `ErrorBoundary` evita que un fallo de render deje toda la app en negro. El video de fondo permanece visible mientras se muestra el modelo 3D.
- La antigua tienda in-game, su addon y su configuración se retiraron del repositorio y del cliente; `start.sh` limpia restos antiguos en el volumen del juego.

## Subir el juego y los parches a la VPS

El cliente real no está incluido en el repositorio: lo publicas tú desde tu PC con el publicador incluido. Requiere Node.js y el token de administración (está en la VPS; no lo compartas con los jugadores):

```powershell
$env:FORJA_ADMIN_TOKEN = '<token de administración de /root/.forja-launcher-api.env>'

# Juego completo (primera vez que publicas el cliente)
cd C:\GitHub\azerothcore-progressive-pelican
node tools/forja-publish.mjs game --source "C:\Juegos\World of Warcraft 3.3.5a" --version 1.0.0 --notes "Cliente base del reino"

# Parche incremental sobre la 1.0.0
node tools/forja-publish.mjs patch --source "C:\Juegos\parche-1.0.1" --version 1.0.1 --base-version 1.0.0 --delete "Interface/AddOns/ViejoArchivo"
```

- `game`: escanea todos los archivos, calcula SHA-256, sube cada archivo único y publica un manifiesto `game`. Aparece en el launcher como **juego completo**.
- `patch`: publica archivos nuevos/reemplazados y borrados opcionales; necesita `--base-version`. Se aplica en cadena sobre la versión instalada.
- El publicador omite archivos que ya están en la VPS y no vuelve a subirlos.
- Por defecto el perfil es `wow-wotlk-3.3.5a` y la API `https://coolify.weepluz.online/launcher-api` (se cambian con `--profile` / `--api`).
- El launcher descarga desde `/api/v1/files/<sha>` y comprueba el SHA-256 local antes de colocar cada archivo.
- Para **actualizar la API** tras un cambio: `docker pull ghcr.io/captainjail/forja-launcher-api:latest`, `docker rm -f forja-launcher-api` y repetir el `docker run` con `--network coolify`, `--env-file /root/.forja-launcher-api.env`, `-v /srv/forja-launcher-data:/data/game` y las etiquetas Traefik del contenedor actual.

- **Publicación automática**: .github/workflows/launcher-release.yml compila en Windows con Node 22 y Rust, firma los artefactos del updater con los secretos TAURI_SIGNING_PRIVATE_KEY y TAURI_SIGNING_PRIVATE_KEY_PASSWORD, crea la release <major>.<minor>.<run_number> y publica latest.json. Cada push a main que toque launcher/** genera una actualización que los clientes detectan al arrancar.

## Descargas, sesiones y autoactualización (0.8.0)

- **Descargador**: la caché temporal está en `%LOCALAPPDATA%\ForjaDelReino\downloads`; no requiere permisos de escritura en `Program Files` para descargar. Los archivos parciales se reanudan con HTTP `Range`, se verifican con SHA-256 y se colocan en destino con fallback de copia entre discos. La UI muestra velocidad y tiempo restante.
- **Permisos**: `install_game` y `update_game` comprueban la escritura en la carpeta destino antes de empezar. Para instalaciones nuevas se propone `%LOCALAPPDATA%\ForjaDelReino\Juego`; si el jugador elige `Program Files` sin permisos recibe un mensaje claro.
- **Node incluido**: `npm run prepare:viewer-node` copia el runtime a `src-tauri/resources/viewer/node.exe`; Tauri lo incluye como recurso y `viewer.rs` lo prefiere sobre `node` del PATH.
- **Sesiones persistentes**: aplicar `services/launcher-api/migrations/004_launcher_sessions.sql` en `acore_auth`; conceder `SELECT, INSERT, UPDATE, DELETE` sobre `launcher_sessions` y `launcher_password_resets` al usuario de la API y `UPDATE` sobre `account`. Las sesiones sobreviven a reinicios/redeploys.
- **Contraseñas**: `POST /api/v1/accounts/change-password`; recuperación con `POST /api/v1/accounts/reset-password` y código temporal emitido por `POST /api/v1/admin/accounts/reset-code` (requiere sesión administrativa). La UI de recuperación está en «¿Olvidaste tu contraseña?» y la generación de códigos en Administración → Ajustes.
- **Autoactualización**: `createUpdaterArtifacts` activo y endpoint `https://github.com/CaptainJail/azerothcore-progressive-pelican/releases/latest/download/latest.json`. Compilar con `TAURI_SIGNING_PRIVATE_KEY` y `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; publicar el instalador, `.sig` y `latest.json` en la release de GitHub. Los launchers anteriores a 0.8.0 no tienen el plugin updater y necesitan instalar 0.8.0 una vez.
- **Authenticode**: `launcher/scripts/sign-installer.ps1` usa `signtool` cuando se define `FORJA_SIGN_CERT_THUMBPRINT` o `FORJA_SIGN_PFX`. Sin certificado de CA, SmartScreen puede mostrar advertencia; el updater verifica igualmente la firma minisign de Tauri.

## Flujo del jugador

1. Crea la cuenta en el launcher (la API la inserta en `acore_auth.account` con SRP6 y `expansion=2`; también crea `realmcharacters`).
2. Inicia sesión con esa cuenta.
3. En **Juego y parches** elige una carpeta vacía o su carpeta existente de WoW.
4. Pulsa **Instalar / reparar juego**: se descarga el juego completo, se omiten los archivos ya idénticos y se verifica cada hash.
5. Los parches publicados aparecen en la sección; pulsar **Aplicar parche(s)** descarga los cambios, los verifica y los aplica atómicamente con respaldo y rollback si algo falla.
6. El estado del cliente se guarda en `.forja-state.json` dentro de la carpeta seleccionada.

La tienda de monturas está presentada en la interfaz, pero el catálogo y las compras con oro se conectan en una fase posterior.

## Verificación realizada

- `cargo test` en `services/launcher-api`: 4 tests (SRP6, validaciones y rutas seguras de distribución).
- Registro/login real contra MySQL del servidor: cuenta de prueba creada, login correcto, contraseña incorrecta 401, duplicado 409, validaciones 400; salt/verifier de 32 bytes y expansión 2 verificados en base de datos; cuenta eliminada al terminar.
- Distribución real: publicados releases de prueba `0.0.1-qa` (juego completo) y `0.0.2-qa` (parche); el launcher nativo descargó los 3 archivos, verificó SHA-256, aplicó el parche, corrigió un archivo, creó otro y borró el indicado; estado local actualizado a `0.0.2-qa`. Después se eliminó el release de prueba y se rotó `ADMIN_TOKEN`.
- `cargo test` en `launcher/src-tauri`: tests de rutas, progreso, upsert de `Config.wtf` y detección de ejecutables; compilación debug/release.
- Auto-login real con el cliente HD `C:\Program Files\WoW 3.3.5a HD (esMX)`: cuenta temporal creada en la API, login en el launcher con «Recordar contraseña» marcado, Jugar desde el launcher release y llegada automática a la pantalla de selección de personaje; `connection.log` confirmó `LOGIN_STATE_AUTHENTICATED` y `COP_AUTHENTICATE AUTH_OK`. La contraseña se recuperó del Administrador de credenciales tras reiniciar el launcher. Después se restauró `Config.wtf`/`realmlist.wtf`, se eliminó la credencial de Windows y la cuenta temporal de la base de datos.
- Revisión visual: 1440 px y 390 px sin errores de consola ni desbordamiento horizontal; revisión adicional en la app Tauri nativa.

## Notas

- El instalador no está firmado con certificado de código; Windows puede mostrar SmartScreen.
- Las sesiones de la API viven en memoria: al recrear el contenedor hay que volver a iniciar sesión.
- El servidor es privado para un grupo de amigos, pero el token de administración y los DSNs de MySQL no se guardan en el launcher ni en el repositorio.

## Amigos de WoW (0.8.4 / API 0.4.3)

- La API expone `GET /api/v1/friends?character_guid=...`, `GET /api/v1/friends/messages?character_guid=...&friend_guid=...` y `POST /api/v1/friends/messages`.
- La lista sale de `acore_characters.character_social` del personaje seleccionado, con estado en línea calculado desde `characters.online` y `shop_character_state`.
- El panel **Amigos** está fijo a la derecha del launcher y se puede ocultar con su botón; recuerda el estado en `localStorage`.
- Los mensajes se guardan en `launcher_friend_messages`. `docker/lua/forja_friends.lua` (ALE) los entrega como susurro del personaje emisor si ambos están en línea; si el emisor está desconectado usa una notificación del servidor. Si el destinatario está desconectado, el mensaje queda en cola hasta que entre.
- Aplicar `services/launcher-api/migrations/005_friends.sql` y conceder permisos al usuario de la API. En una imagen ya construida, copiar `docker/lua/forja_friends.lua` a `/home/container/lua_scripts/forja_friends.lua` y reiniciar el servidor de mundo; el `start.sh` nuevo ya lo copia al arrancar.

## Layout, retrato 3D y apariencia (0.8.5 / API 0.4.5)

- El shell usa un grid real de tres columnas: sidebar, contenido y amigos. Amigos es una columna sticky en escritorio, colapsable a rail; en <=980 px pasa a drawer superpuesto. Ya no hay padding-right mágico.
- Nuevo botón dorado **Crear retrato 3D / Retrato 3D** junto a Ajustes. Al pulsarlo se descarga la apariencia desde `GET /api/v1/characters/{guid}/appearance`, se renderiza el personaje con equipo en un canvas fuera de pantalla (320×320, fondo transparente) y se guarda un WebP en localStorage como `forja.portrait.v1.<guid>.<portraitHash>`.
- El retrato se muestra en `character-pill-avatar` y en la opción activa del selector. Si no hay cliente, WebGL2 o apariencia, se mantiene la inicial.
- El endpoint devuelve raza, género, clase, piel, cara, peinado, color de pelo y barba, además de `character_inventory/item_instance` (slots 0..18) y un `portraitHash` que invalida la caché cuando cambia la apariencia o el equipo.
- Permisos añadidos al usuario `forja_api`: SELECT sobre `character_inventory` y `item_instance`. La caché del retrato es local; no se sube al servidor.

- **Generación automática de retratos (0.8.6)**: al seleccionar un personaje sin retrato cacheado se genera solo (debounce 650 ms), únicamente si el cliente está instalado y WebGL2 está disponible. El botón queda para regenerar. Se limita la caché local a 48 retratos y se eliminan versiones antiguas del mismo personaje; el polling de amigos se pausa con la ventana oculta.

## Economía FOC (0.8.7 / API 0.5.0)

- Moneda de cuenta **FOC** (`economy_wallets`: `foc_balance`, `foc_reserved`); ajustes en `economy_settings` (nombre, enabled, `buy_rate_copper` y `sell_rate_copper` = cobre por 1 FOC al comprar/vender FOC, mínimos y máximos por operación). Configurable desde Administración → Ajustes → Moneda FOC.
- Cambio bidireccional desde la sección **FOC** del launcher: `POST /api/v1/economy/exchange` con `gold_to_foc` o `foc_to_gold`. En `foc_to_gold` la API reserva los FOC atómicamente al crear la operación; el puente Lua devuelve la reserva si falla.
- `docker/lua/forja_economia.lua` (ALE) procesa `economy_operations` cada segundo en el hilo del mundo: en línea usa `player:ModifyMoney`; desconectado usa SQL condicional sobre `characters.money`. Escribe asientos en `economy_ledger`. Crítico: usa `CharDBQuery` (síncrono) para las mutaciones y lee importes como texto (`CAST(... AS CHAR)`) para evitar errores de `GetUInt64`/porcentajes en Lua.
- Icono FOC: `POST /api/v1/admin/economy/icon` acepta PNG base64 (≤512 KB) y lo guarda en `GAME_DATA_DIR/economy/icon.png`; se sirve en `GET /api/v1/economy/icon?v=...`. Si no hay PNG, la interfaz usa el respaldo `FC` decorado.
- Migración `services/launcher-api/migrations/006_economy.sql`, permisos correspondientes a `forja_api`. Tras actualizar, copiar el Lua al contenedor del juego y reiniciar worldserver (o reconstruir la imagen).
- Verificado contra VPS: oro→FOC acredita cartera y descuenta oro; FOC→oro entrega oro y descuenta saldo; libro mayor y operaciones completadas. Datos de prueba eliminados y oro del personaje restaurado.

## FOC con decimales y moneda de pago por artículo (API 0.8.0 / launcher 0.8.x)

- **FOC decimal**: la interfaz admite y muestra hasta dos decimales (por ejemplo, `1,25 FOC`). Para evitar errores de coma flotante, la API, MySQL y los puentes Lua guardan internamente **centiFOC** (`1 FOC = 100`): `min_foc_centi`, `max_foc_per_op_centi`, `foc_balance_centi`, `foc_reserved_centi`, `amount_foc_centi` y `foc_delta_centi`. En JSON los importes siguen siendo números decimales en FOC; las conversiones con oro redondean de forma segura (compra de FOC hacia arriba y venta hacia abajo).
- **Migración `008_foc_decimals_shop_currency.sql`**: renombra las columnas anteriores y multiplica por 100 los importes existentes para conservar su valor. No es idempotente: aplicarla una sola vez como root, con copia de seguridad de las tablas afectadas y sin operaciones o pedidos pendientes. El worldserver debe reiniciarse con los Lua nuevos para que ambos lados hablen en centiFOC.
- **Pago por artículo**: `shop_items.allow_gold` y `allow_foc` permiten oro, FOC o ambos. El panel de Administración permite elegir las monedas al crear o editar un producto; un artículo debe admitir al menos una. El catálogo devuelve `allowGold`, `allowFoc` y `priceFoc` (precio calculado con la tasa de compra vigente y redondeo al alza al centiFOC).
- **Pedidos**: `shop_orders.currency` guarda `gold` o `foc`, y `price_foc_centi` conserva el precio FOC cobrado. `POST /api/v1/shop/orders` recibe `currency`; si el artículo admite ambas monedas es obligatorio elegir, y nunca se confía en un precio enviado por el cliente. En pedidos FOC la API reserva el saldo al crear el pedido; el puente Lua consume la reserva al entregar, registra `shop_purchase` en `economy_ledger` y devuelve el saldo completo si la entrega falla. La cancelación y el reintento administrativos ajustan la reserva correctamente.
- **Interfaz**: la tienda muestra el precio según las monedas configuradas y, si ambas están activas, al comprar abre un modal para elegir oro o FOC con la conversión y el saldo disponibles. Los botones de compra, intercambio de FOC, envío de oro, retirada/traspaso/depósito del baúl, cambio o recuperación de contraseña y acciones administrativas sensibles (borrado, activación masiva, cancelación y reintento de pedidos) piden confirmación en un diálogo propio.
- **Verificación local**: `cargo test` en `services/launcher-api` (9 pruebas) y `npm run build` en `launcher` (TypeScript + Vite). La integración con MySQL real y el puente Lua se validó antes del despliegue en una base aislada; los datos temporales se eliminaron.

## Refuerzo económico (API 0.8.1)

- **Concurrencia**: `009_economy_hardening.sql` añade una clave única generada para impedir pedidos activos duplicados por personaje+SKU y operaciones activas duplicadas por objeto; el libro mayor deja de admitir asientos repetidos por tipo y referencia. Cancelar/reintentar bloquea la fila del pedido con `FOR UPDATE` y el puente Lua lo reclama atómicamente como `processing` antes de entregar.
- **Consentimiento del importe**: compra, intercambio y envío de oro aceptan el importe previamente mostrado (`expectedPriceCopper`, `expectedPriceFocCenti`, `expectedCopper`, `expectedFeeCopper`) y responden 409 si cambió antes de confirmar.
- **Límites**: se rechazan importes de oro por encima del máximo real del cliente/servidor (2.147.483.646 de cobre), combinaciones de tasa+máximo que lo superen y créditos de cartera fuera del rango exacto de JavaScript/Lua.
- **Sesiones**: las cuentas bloqueadas dejan de usar tokens ya emitidos y el panel administrativo vuelve a comprobar el nivel GM en cada petición.
- **Puente Lua**: los movimientos de oro comprueban el delta exacto (incluidos topes de oro y errores de `ModifyMoney`), las reservas FOC se verifican por el total de cartera para no confundir reservas concurrentes con fallos, y un fallo de entrega devuelve la reserva al saldo disponible. Las compras y los intercambios FOC verifican y dejan constancia en el libro mayor antes de cerrar la operación; los asientos repetidos quedan bloqueados por clave única.
- **Baúl y traspasos atómicos**: `010_economy_inventory_procedures.sql` crea `forja_vault_deposit`, `forja_vault_withdraw` y `forja_item_transfer`. Cada procedimiento bloquea operación, personajes/inventario y capacidad, mueve el objeto, cobra la comisión y escribe el libro mayor dentro de una única transacción; cualquier error revierte el movimiento completo y marca la operación fallida. El worldserver necesita `EXECUTE` sobre los tres procedimientos (concedido a `acore` y `forja_api`).
- **Launcher**: valida precios de oro con 4 decimales sin redondear el cobre, muestra errores de ajustes, deshabilita formularios con datos obsoletos, evita reintentos ambiguos tras un POST, ignora respuestas fuera de orden, acota timeouts y mantiene el foco dentro del diálogo de confirmación durante el procesamiento.

Verificado en producción con datos temporales y limpieza posterior: intercambio oro→FOC `1.25`, compra FOC `1.24`, venta FOC→oro `1.50`, compra en oro, depósito en baúl, retiro, traspaso entre personajes con comisión y libro mayor exacto; todos los efectos y recuentos residuales comprobados.

## Release final v0.8.20: mercado desde el launcher y visor bajo demanda

- Publicada la release firmada **v0.8.20** desde `4cc84b1` (run de CI `52206306830`, éxito). El updater público anuncia `0.8.20`, el instalador Windows ocupa 67.201.449 bytes y tiene SHA-256 `0741445a8970d2d94a55d431469b9c1ccbf9b20e3ff5371f84a3ea4043807a5c`; el manifiesto incluye una firma de 452 caracteres.
- Incluye el panel de pujar y comprar de la Casa de Subastas integrado con la API 0.8.2 y habilitado para los usuarios en producción.
- La navegación deja Ajustes y Salir en la barra lateral, elimina el estado duplicado de la API y coloca el selector de personaje entre la cartera FOC y los controles, también en móvil. Los iconos medievales regenerados cubren todas las referencias del layout.
- El visor 3D ya no extrae el cliente completo: `mpqSource.mjs` lee archivos MPQ bajo demanda con caché LRU de 256 MB por defecto, límites de tamaño y validación de rutas. La caché antigua se limpia al migrar al marcador de versión 2; el sidecar se cierra al salir de la aplicación. Se verificó en ejecución local: marcador `cacheVersion=2`, locale `esMX`, 14 archivos perezosos y 6.202.686 bytes en caché, iconos y consultas de existencia correctos.
- Validaciones previas a publicar: `npm run build` correcto, `cargo check --release` correcto, sintaxis Node del sidecar correcta y los 7 PASS de `npm run test:market-ui` contra el bundle final.
- Artefactos locales de compilación `build-launcher.cmd` y `dist-local/` no se versionaron. La API de producción siguió saludable (`ok=true`, `0.8.2`) tras publicar.

## Release final v0.8.21: textos orientados al jugador

- Publicada la release firmada **v0.8.21** desde `3f5dc68` (workflow `52208942761`, éxito). El updater público anuncia `0.8.21`; instalador Windows de 67.194.952 bytes con SHA-256 `e3f2a4e96da99c811abedef117e6a669b773a4c2bb8a15dd8eea2f1544c4397d`, firma de 452 caracteres y `latest.json` actualizado.
- Se eliminaron las etiquetas de prueba y fase: «Fase de solo lectura», «Solo lectura», «prueba interna», «cola desactivada / modo consulta», «clave idempotente», «release» y referencias visibles a VPS, Tauri/Rust/React, SHA-256 y API como término técnico. El aviso de subastas del launcher ya no es un banner permanente.
- Los estados reales siguen protegidos: confirmación antes de gastar oro, personaje desconectado, saldo insuficiente, precio cambiado, mantenimiento efectivo y errores de red. Cuando el servicio está cerrado se muestra un aviso neutral y no se ofrece envío.
- Verificación: `npm run build` correcto, `npm run test:market-ui` con 7 PASS y auditoría del bundle `index-zwstyohR.js` sin los textos retirados. API de producción `0.8.2` saludable y puerto de juego `3724` abierto tras publicar.

## Release v0.8.22: corrección de actualización con visor huérfano

- **Síntoma:** NSIS no podía abrir para escritura `%LOCALAPPDATA%\Forge of Azeroth\resources\viewer\node.exe` durante la actualización. La causa eran procesos `node.exe` del visor de versiones anteriores que seguían ejecutándose después de cerrar el launcher; en el equipo afectado se localizaron y detuvieron dos procesos huérfanos con esa ruta exacta y se comprobó que el bloqueo desapareció.
- **Corrección:** `src-tauri/installer-hooks.nsh` implementa `NSIS_HOOK_PREINSTALL` y termina únicamente procesos `node.exe` cuyo ejecutable esté bajo `%LOCALAPPDATA%\Forge of Azeroth\resources\viewer`. No usa `taskkill /IM node.exe`, por lo que no afecta a otros programas Node. `tauri.conf.json` lo declara en `bundle.windows.nsis.installerHooks`. El hook se ejecuta antes de que el instalador compruebe y reemplace archivos.
- **Verificación:** el instalador local se generó con `makensis` sin errores, el script NSIS generado incluye el hook antes de `CheckIfAppIsRunning` y de copiar recursos, y el payload exacto se probó manteniendo abierto el `node.exe` instalado: bloqueo detectado, hook terminó el proceso con código de salida 0, bloqueo liberado, sin otros procesos del visor restantes.
- **Publicación:** release firmada **v0.8.22**, run `52210736138` exitoso, commit `aa595c2`. Instalador `Forge.of.Azeroth_0.8.22_x64-setup.exe` de 67.199.619 bytes, SHA-256 `53a03930ef10f0c7c25b9c30ef74b08799277b91a580483cda3b98767f991c18`; firma de 452 caracteres y updater público anunciando `0.8.22`. API de producción `0.8.2` sigue saludable.
