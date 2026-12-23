# Forja del Reino — Launcher 0.6.3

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
- Instalador NSIS: `src-tauri/target/release/bundle/nsis/Forja del Reino_0.6.3_x64-setup.exe`.
- Copia versionada para distribuir: `../dist/ForjaDelReino-0.6.3-x64-setup.exe`.

La API se configura en **Ajustes** o con `VITE_API_BASE_URL` al compilar. Por defecto usa `https://coolify.weepluz.online/launcher-api`.

## API y publicación

- Endpoints de cuenta: `/api/v1/health`, `/api/v1/accounts/register`, `/api/v1/accounts/login`, `/api/v1/characters`.
- Endpoints de distribución: `/api/v1/distribution/{perfil}/latest-game`, `/api/v1/distribution/{perfil}/patches`, `/api/v1/files/{sha256}`.
- Para publicar el juego real desde tu PC: `node tools/forja-publish.mjs game --source "C:\Juegos\WoW 3.3.5a" --version 1.0.0` con `FORJA_ADMIN_TOKEN` definido. Para parches: `patch --version 1.0.1 --base-version 1.0.0`.
- El cliente del reino aún no está subido a la VPS; hasta que lo publiques con el publicador, el launcher mostrará «Todavía no hay juego publicado». La infraestructura de descarga ya fue probada de extremo a extremo con un release temporal.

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

- La ficha de producto muestra una vista 3D local generada desde los MPQ del cliente instalado. La primera vez prepara una caché en `%LOCALAPPDATA%\ForjaDelReino\wow-viewer-data`; requiere Node.js 22+ disponible en el PATH. Sin cliente o sin modelo se muestra un fallback.
- El panel de administración incluye Resumen, Catálogo con selección masiva y borrado seguro, Pedidos con reintento/cancelación, Ajustes de mantenimiento/correo y renombrado de categorías, además de auditoría.
- Las dependencias del sidecar del visor se instalan con `npm install --omit=dev` dentro de `src-tauri/resources/viewer` antes de compilar el instalador.

## Estabilidad de la tienda (0.6.3)

- La vista 3D es bajo demanda: botón «Ver modelo 3D»; entrar en la tienda ya no inicia WebGL ni el servidor de modelos.
- Rejilla paginada de 24 artículos, video de fondo oculto mientras hay un canvas 3D activo y `ErrorBoundary` para errores de render.

Detalles completos en [docs/launcher.md](../docs/launcher.md).

## Créditos de skills

La dirección de interfaz siguió las skills OpenCode instaladas en el equipo: `ponytail`, `frontend-design`, `token-efficiency` y `verification-before-completion`.
