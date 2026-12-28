# Launcher API — Forja del Reino

Servicio Rust/Axum que permite registrar y autenticar cuentas de AzerothCore desde el launcher, sin exponer MySQL.

## Endpoints

| Método | Ruta | Uso |
|---|---|---|
| GET | `/api/v1/health` | Estado del servicio y de la base de cuentas. |
| POST | `/api/v1/accounts/register` | `{username,password,email?}` → crea la cuenta con SRP6 y devuelve `201`. |
| POST | `/api/v1/accounts/login` | Verifica la contraseña contra salt/verifier y devuelve token de 24 h. |
| GET | `/api/v1/characters` | Requiere `Authorization: Bearer <token>`. Lista personajes de la cuenta. |
| GET | `/api/v1/distribution/<profile>/latest-game` | Manifiesto del último juego completo publicado. 404 si aún no hay ninguno. |
| GET | `/api/v1/distribution/<profile>/patches` | Lista ordenada de manifiestos de parches del perfil. |
| GET | `/api/v1/files/<sha256>` | Descarga un archivo del almacén por su SHA-256. |
| HEAD | `/api/v1/files/<sha256>` | Comprueba si un archivo ya está almacenado. |
| PUT | `/api/v1/admin/files/<sha256>` | Sube un archivo (solo administración). El servidor verifica su SHA-256. |
| POST | `/api/v1/admin/releases` | Publica un manifiesto `game` o `patch` (solo administración). |

## Metadatos visuales y de personaje (retrocompatibles)

- `GET /api/v1/shop/catalog` añade a cada `ShopItem` `displayId` e `iconName`.
  En `item_mail`, el ID y el icono salen de `item_template.displayid` y del
  `InventoryIcon_1` de `itemdisplayinfo_dbc`. En `mount`, `displayId` conserva
  `previewDisplayId` y el icono se resuelve por ese ID en `itemdisplayinfo_dbc`.
  El campo existente `icon` no cambia. `iconName` es el nombre del BLP en
  minúsculas, sin ruta ni extensión, con el mismo formato seguro que
  `normalizeIconName` del visor del launcher.
- `GET /api/v1/auction-house` añade `displayId` e `iconName` a cada artículo a
  partir de `item_instance.itemEntry → item_template.displayid →
  itemdisplayinfo_dbc.InventoryIcon_1`.
- `GET /api/v1/character-market/listings` añade `race`, `class` y `gender` a
  cada publicación. `GET /api/v1/character-market/characters` añade `gender`
  a cada vendedor; `race` y `class` ya estaban presentes.
- Los metadatos ausentes o no válidos se serializan como `null`, nunca rompen
  la respuesta ni eliminan campos anteriores. El cliente decide el fallback.

## Variables de entorno

- `AUTH_DATABASE_URL`: DSN MySQL de `acore_auth` (ej. `mysql://user:pass@host:3306/acore_auth`).
- `CHARACTERS_DATABASE_URL`: DSN MySQL de `acore_characters` (opcional; si falta, `/characters` devuelve 503).
- `LAUNCHER_API_BIND`: por defecto `0.0.0.0:8080`.
- `REALM_NAME`: nombre visible del reino, por defecto `Progresivo`.
- `GAME_DATA_DIR`: carpeta de almacenamiento de distribución (por defecto `/data/game` en la imagen).
- `MAX_UPLOAD_BYTES`: tamaño máximo de un archivo subido (por defecto 8 GB).
- `ADMIN_TOKEN`: token largo y aleatorio para las rutas `/api/v1/admin/*`. Sin él, la publicación queda deshabilitada.

## Distribución del juego completo y parches

- El juego completo se publica como un manifiesto `kind: "game"` con la lista completa de archivos. El último publicado se sirve en `latest-game`.
- Un parche es `kind: "patch"` con `baseVersion` (la versión sobre la que se aplica), los archivos nuevos/reemplazados y opcionalmente `delete`.
- Los archivos se guardan por SHA-256 en `GAME_DATA_DIR/files`; el launcher los descarga desde `/api/v1/files/<sha>` y verifica el hash antes de colocarlos.
- El publicador es `tools/forja-publish.mjs`:

```powershell
$env:FORJA_ADMIN_TOKEN = '<token de administración>'
node tools/forja-publish.mjs game --source "C:\Juegos\WoW 3.3.5a" --version 1.0.0 --notes "Cliente base"
node tools/forja-publish.mjs patch --source "C:\Juegos\parche-1.0.1" --version 1.0.1 --base-version 1.0.0
```

El publicador calcula los hashes, sube una sola vez cada archivo único y publica el manifiesto. Los archivos nunca se borran al publicar un parche o una versión nueva; para limpiar almacenamiento antiguo se puede vaciar manualmente la carpeta de archivos huérfanos.

## SRP6

La creación de cuentas usa `wow_srp::server::SrpVerifier::from_username_and_password` y almacena `salt`/`verifier` en little-endian, el mismo formato que espera AzerothCore. El login del launcher recalcula el verifier con la misma fórmula que `SRP6::CalculateVerifier` de AzerothCore. El test `verifier_matches_wow_srp_registration` comprueba que ambos coinciden.

## Desarrollo

```powershell
cd services/launcher-api
cargo test
$env:AUTH_DATABASE_URL='mysql://usuario:clave@127.0.0.1:3306/acore_auth'
$env:CHARACTERS_DATABASE_URL='mysql://usuario:clave@127.0.0.1:3306/acore_characters'
cargo run
```

La imagen Docker se publica con el workflow `.github/workflows/launcher-api.yml` en `ghcr.io/<owner>/forja-launcher-api:latest`.

> Nota de seguridad: el servicio usa HTTP plano cuando se ejecuta detrás del proxy; debe publicarse únicamente detrás de HTTPS. Las sesiones viven en memoria: al reiniciar el contenedor los usuarios deben volver a iniciar sesión.
