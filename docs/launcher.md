# Launcher — Forja del Reino

Launcher de escritorio en Tauri 2 + Rust que crea cuentas reales en el servidor y servirá los parches y la tienda del reino. Sustituye al addon visual `TiendaMonturas` en la parte de interfaz.

## Componentes

| Ruta | Qué hace |
|---|---|
| `launcher/` | App Tauri 2 + React/TypeScript. Navegación, registro, login, cuenta/personajes, carpeta del cliente y pantallas base de parches/tienda. |
| `launcher/src-tauri/src/main.rs` | Comandos Rust: `api_health`, `register_account`, `login_account`, `list_characters`, `check_realm`. |
| `services/launcher-api/` | API Rust/Axum para registro y login SRP6 contra `acore_auth`, y listado de personajes. |
| `.github/workflows/launcher-api.yml` | Construye y publica la imagen de la API en GHCR. |

## Flujo de cuenta

1. El launcher envía usuario, contraseña y correo opcional a la API por HTTPS (o por `http://127.0.0.1:8090` en desarrollo).
2. La API valida, normaliza según AzerothCore y genera `salt`/`verifier` SRP6 con `wow_srp`.
3. Inserta la cuenta en `acore_auth.account` con `expansion=2` (WotLK) y crea su fila en `realmcharacters`.
4. El login verifica el verifier; la API devuelve un token de 24 h guardado en memoria.
5. `GET /api/v1/characters` lista los personajes de esa cuenta.
6. El launcher guarda el token en `localStorage`; la contraseña no se guarda.

## Despliegue actual

- URL pública: `https://coolify.weepluz.online/launcher-api`
- Contenedor: `forja-launcher-api` en la VPS, red Docker `coolify`, imagen `ghcr.io/captainjail/forja-launcher-api:latest`.
- Traefik enruta `Host(coolify.weepluz.online) && PathPrefix(/launcher-api)`, quita el prefijo y pasa al puerto 8080 del contenedor.
- Variables de conexión en `/root/.forja-launcher-api.env` (modo 600). No están en Git ni en el launcher.
- Usuario MySQL `forja_api` con permisos mínimos: `SELECT/INSERT` en `acore_auth.account` y `acore_auth.realmcharacters`; `SELECT` en `acore_auth.realmlist` y `acore_characters.characters`.
- MySQL y la API comparten la red `coolify`; la API se conecta al contenedor `3glcqjgxe3zmsmptct59calh:3306`.

Actualizar la API:

```bash
docker pull ghcr.io/captainjail/forja-launcher-api:latest
docker rm -f forja-launcher-api
# repite el docker run con las mismas etiquetas Traefik y --env-file /root/.forja-launcher-api.env
```

Las sesiones viven en memoria de la API: al recrear el contenedor hay que volver a iniciar sesión en el launcher.

## Compilar el launcher

Requisitos de desarrollo: Node 20+, Rust estable con toolchain MSVC y Visual Studio Build Tools (C++).

```powershell
cd launcher
npm install
npm run build
npx tauri build --bundles nsis
```

Artefactos:

- Ejecutable release: `launcher/src-tauri/target/release/forja-launcher.exe`
- Instalador NSIS: `launcher/src-tauri/target/release/bundle/nsis/Forja del Reino_0.1.0_x64-setup.exe`
- Copia versionada: `dist/ForjaDelReino-0.1.0-x64-setup.exe`

El instalador no está firmado con certificado de código; Windows puede mostrar SmartScreen. La app no incluye una clave privada ni credenciales de la base de datos.

## Comprobaciones realizadas

- `cargo test` en `services/launcher-api`: 2 tests, incluido el verifier SRP6 equivalente a `wow_srp`.
- Flujo real contra la API desplegada: registro, login, acceso a personajes, contraseña incorrecta (401), usuario duplicado (409), validaciones (400).
- Fila real en `acore_auth.account`: salt 32 bytes, verifier 32 bytes, expansión 2, fila `realmcharacters` creada. Cuenta de prueba eliminada después.
- Interfaz: 11 capturas de 1440 px y 390 px sin errores de consola ni desbordamiento horizontal; se corrigió el padding del panel de cuenta y el ajuste de tarjetas de estado a 1240 px.
- Launcher nativo: compilaciones debug y release, instalador NSIS y arranque real contra la API; el WebView mostró API conectada, autenticación en línea y mundo en línea.

## Pendiente de próximas fases

- Descarga, verificación SHA-256, aplicación atómica y rollback de parches (la pantalla y la carpeta del cliente ya existen).
- Catálogo de monturas, compra con oro, requisitos y auditoría en el launcher.
- Auto-actualización del launcher, firma del instalador y sesiones persistentes de la API.
