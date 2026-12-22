# Launcher API — Forja del Reino

Servicio Rust/Axum que permite registrar y autenticar cuentas de AzerothCore desde el launcher, sin exponer MySQL.

## Endpoints

| Método | Ruta | Uso |
|---|---|---|
| GET | `/api/v1/health` | Estado del servicio y de la base de cuentas. |
| POST | `/api/v1/accounts/register` | `{username,password,email?}` → crea la cuenta con SRP6 y devuelve `201`. |
| POST | `/api/v1/accounts/login` | Verifica la contraseña contra salt/verifier y devuelve token de 24 h. |
| GET | `/api/v1/characters` | Requiere `Authorization: Bearer <token>`. Lista personajes de la cuenta. |

## Variables de entorno

- `AUTH_DATABASE_URL`: DSN MySQL de `acore_auth` (ej. `mysql://user:pass@host:3306/acore_auth`).
- `CHARACTERS_DATABASE_URL`: DSN MySQL de `acore_characters` (opcional; si falta, `/characters` devuelve 503).
- `LAUNCHER_API_BIND`: por defecto `0.0.0.0:8080`.
- `REALM_NAME`: nombre visible del reino, por defecto `Progresivo`.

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
