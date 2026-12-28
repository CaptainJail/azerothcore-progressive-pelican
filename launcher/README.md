# Forge of Azeroth — Launcher 0.8.0

Launcher de escritorio del reino: crea y usa tu cuenta del servidor, descarga el juego completo y los parches alojados en la VPS, y servirá como acceso a la tienda de monturas.

## Stack

- **Tauri 2 + Rust** (`src-tauri`): API de cuentas, comprobación de puertos, descarga y verificación SHA-256 del juego, aplicación atómica de parches con rollback y diálogo nativo de carpeta.
- **React + TypeScript + Vite** (`src`): interfaz completamente modular en componentes editables.
- **API Rust/Axum** (`../services/launcher-api`): registro/login SRP6, personajes y distribución del juego/parches.
- **Publicador** (`../tools/forja-publish.mjs`): sube el juego completo o un parche a la VPS.

## Marca editable

Todo el aspecto externo se ajusta desde **`src/branding.ts`**: logo, 11 colores base, fondos de acceso/marca/aplicación/hero, textos y titulares. Coloca logo e imágenes propias en `public/branding/`; instrucciones en `public/branding/LEEME.txt`.

Los componentes están separados por dominio en `src/components/` (`auth`, `brand`, `layout`, `home`, `game`, `shop`, `account`, `settings`, `ui`), los estados en `src/hooks/` y los estilos por bloques en `src/styles/`.

## Ejecutar / compilar

```powershell
cd launcher
npm install
npm run dev            # interfaz en http://127.0.0.1:1420
npm run tauri dev      # app de escritorio
npm run build
npx tauri build --bundles nsis
```

- Ejecutable release: `src-tauri/target/release/forja-launcher.exe`.
- Instalador NSIS: `src-tauri/target/release/bundle/nsis/Forge of Azeroth_0.8.0_x64-setup.exe`.
- Copia versionada para distribuir: `../dist/ForgeOfAzeroth-0.8.1-x64-setup.exe`.

La API se configura en **Ajustes** o con `VITE_API_BASE_URL` al compilar. Por defecto usa `https://coolify.weepluz.online/launcher-api`.

## API y publicación

- Endpoints de cuenta: `/api/v1/health`, `/api/v1/accounts/register`, `/api/v1/accounts/login`, `/api/v1/accounts/logout`, `/api/v1/accounts/change-password`, `/api/v1/accounts/reset-password`, `/api/v1/characters`.
- Endpoints de distribución: `/api/v1/distribution/{perfil}/latest-game`, `/api/v1/distribution/{perfil}/patches`, `/api/v1/files/{sha256}`.
- Para publicar el juego real desde tu PC: `node tools/forja-publish.mjs game --source "C:\Juegos\WoW 3.3.5a" --version 1.0.0` con `FORJA_ADMIN_TOKEN` definido. Para parches: `patch --version 1.0.1 --base-version 1.0.0`.
- El juego está publicado en la VPS; el publicador admite reanudación y subida por bloques de 8 MB.

## Jugar y auto-login (0.4.0)

- Al detectar `wow.exe` en la carpeta del juego aparecen **Jugar** en el sidebar y en Inicio.
- La carpeta habitual `C:\Program Files\WoW 3.3.5a HD (esMX)` se detecta automáticamente si no hay una guardada; el realmlist apunta a `5.252.52.67`.
- El auto-login escribe usuario/contraseña en la pantalla de acceso del cliente (Rust + Win32 `SendInput`), con el fallback manual si no puede enfocar la ventana.
- La casilla opcional del login guarda la contraseña en el Administrador de credenciales de Windows; no se guarda en el frontend ni en archivos del launcher.

## Tienda, oro y administración (0.5.1)

- La topbar incorpora un selector de personaje con su oro (oro/plata/cobre); el personaje elegido se comparte con la tienda.
- La tienda solo es accesible cuando hay un cliente configurado o descargado con `wow.exe` detectado; antes de eso su entrada no aparece en el sidebar.
- La tienda carga el catálogo del servidor por categorías, con búsqueda y filtro «Solo disponible para mi personaje». Muestra pertenencia, requisitos, precio, historial y estado de cada pedido.
- Las monturas se aprenden y el resto de items llega por correo del juego, tanto con el personaje conectado como desconectado. El puente ALE es la única pieza que modifica oro, hechizos y correo.
- Las cuentas con GM suficiente ven **Admin** en el sidebar. El panel exige contraseña + TOTP (y código de inscripción del VPS la primera vez) y permite crear/editar productos y revisar pedidos.
- Despliegue de base de datos y variables nuevas: ver `docs/launcher.md`, sección «Tienda multi-artículo, oro en la topbar y administración».

## Vista previa 3D y panel ampliado (0.6.0)

- La ficha de producto muestra una vista 3D local generada desde los MPQ del cliente instalado. El sidecar lee los archivos del MPQ bajo demanda (solo modelos, texturas y datos que pide el visor) y mantiene una caché LRU acotada en `%LOCALAPPDATA%\ForjaDelReino\wow-viewer-data` (256 MB por defecto, configurable con `FORJA_VIEWER_CACHE_MB`). No descomprime el cliente completo; al actualizar limpia automáticamente la caché antigua de extracción masiva. El runtime Node se incluye en el instalador (`src-tauri/resources/viewer/node.exe`) y se copia automáticamente al compilar con `npm run prepare:viewer-node`; no requiere Node en el PATH del jugador. Sin cliente, sin WebGL2 o sin modelo se muestra un fallback.
- El panel de administración incluye Resumen, Catálogo con selección masiva y borrado seguro, Pedidos con reintento/cancelación, Ajustes de mantenimiento/correo y renombrado de categorías, además de auditoría.
- Las dependencias del sidecar del visor se instalan con `npm install --omit=dev` dentro de `src-tauri/resources/viewer` antes de compilar el instalador.

## Estabilidad de la tienda (0.6.5)

- La vista 3D es bajo demanda: botón «Ver modelo 3D»; entrar en la tienda ya no inicia WebGL ni el servidor de modelos.
- Rejilla paginada de 24 artículos, video de fondo siempre visible y `ErrorBoundary` para errores de render.

## Descargador, cuentas y autoactualización (0.8.0)

- **Descargas reanudables**: los parciales viven en `%LOCALAPPDATA%\ForjaDelReino\downloads`, nunca dentro de la carpeta del juego; se reanudan con HTTP `Range` y se comprueban por SHA-256 antes de moverlos. Se muestra velocidad y tiempo restante.
- **Permisos**: antes de instalar/actualizar se comprueba que la carpeta destino sea escribible. Para instalaciones nuevas se propone `%LOCALAPPDATA%\ForjaDelReino\Juego`; una carpeta de `Program Files` sin permisos muestra un error claro.
- **Sesiones persistentes**: la API guarda las sesiones en `launcher_sessions` (token SHA-256, expiración y último acceso) y sobreviven a reinicios/redeploys.
- **Contraseñas**: cambio desde Cuenta y recuperación con código temporal de 8 caracteres generado desde Administración → Ajustes (caduca en 15 minutos, un uso). Al restablecer se cierran las sesiones de la cuenta.
- **Autoactualización firmada**: Tauri Updater consulta `https://github.com/CaptainJail/azerothcore-progressive-pelican/releases/latest/download/latest.json`. El banner aparece dentro del launcher. La clave pública está en `src-tauri/tauri.conf.json`; la privada se guarda fuera del repo (`%USERPROFILE%\.forja-updater`) y se usa al compilar con `TAURI_SIGNING_PRIVATE_KEY` y `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.
- **Firma Authenticode**: `scripts/sign-installer.ps1` firma el instalador si defines `FORJA_SIGN_CERT_THUMBPRINT` o `FORJA_SIGN_PFX`/`FORJA_SIGN_PFX_PASSWORD`; sin certificado de una CA el instalador sigue siendo válido para el updater pero SmartScreen puede advertir.

Detalles completos en [docs/launcher.md](../docs/launcher.md).

## Créditos de skills

La dirección de interfaz siguió las skills OpenCode instaladas en el equipo: `ponytail`, `frontend-design`, `token-efficiency` y `verification-before-completion`.
