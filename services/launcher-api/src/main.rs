use std::{
    collections::HashMap,
    env,
    net::SocketAddr,
    path::PathBuf,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::{DefaultBodyLimit, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
    Json, Router,
};
use num_bigint::BigUint;
use serde::{Deserialize, Serialize};
use sha1::{Digest, Sha1};
use sqlx::{mysql::MySqlPoolOptions, FromRow, MySqlPool};
use tokio::sync::Mutex;
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use tracing::{error, info, warn};
use uuid::Uuid;
use wow_srp::{
    normalized_string::NormalizedString, server::SrpVerifier, GENERATOR,
    LARGE_SAFE_PRIME_LITTLE_ENDIAN, PASSWORD_VERIFIER_LENGTH, SALT_LENGTH,
};

mod admin;
mod distribution;
mod shop;

const SESSION_TTL_SECONDS: u64 = 60 * 60 * 24;
const EXPANSION_WRATH: u8 = 2;

#[derive(Clone)]
struct AppState {
    auth_pool: MySqlPool,
    characters_pool: Option<MySqlPool>,
    realm_name: String,
    sessions: Arc<Mutex<HashMap<String, Session>>>,
    data_dir: PathBuf,
    admin_token: Option<String>,
    max_upload_bytes: u64,
    world_pool: Option<MySqlPool>,
    admin_totp_key: Option<[u8; 32]>,
    admin_enrollment_code: Option<String>,
    admin_min_gmlevel: u8,
    admin_sessions: Arc<Mutex<HashMap<String, admin::AdminSession>>>,
    admin_attempts: Arc<Mutex<HashMap<u32, admin::AttemptState>>>,
}

struct Session {
    account_id: u32,
    expires_at: u64,
}

#[derive(Debug)]
struct ApiError {
    status: StatusCode,
    message: String,
}

impl ApiError {
    fn bad_request(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::BAD_REQUEST,
            message: message.into(),
        }
    }

    fn unauthorized(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::UNAUTHORIZED,
            message: message.into(),
        }
    }

    fn conflict(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::CONFLICT,
            message: message.into(),
        }
    }

    fn internal(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::INTERNAL_SERVER_ERROR,
            message: message.into(),
        }
    }

    fn unavailable(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::SERVICE_UNAVAILABLE,
            message: message.into(),
        }
    }

    fn not_found(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::NOT_FOUND,
            message: message.into(),
        }
    }

    fn forbidden(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::FORBIDDEN,
            message: message.into(),
        }
    }

    fn too_many_requests(message: impl Into<String>) -> Self {
        Self {
            status: StatusCode::TOO_MANY_REQUESTS,
            message: message.into(),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (
            self.status,
            Json(serde_json::json!({ "error": self.message })),
        )
            .into_response()
    }
}

#[derive(Serialize)]
struct HealthResponse {
    ok: bool,
    service: &'static str,
    version: &'static str,
    game: &'static str,
    realm: String,
}

#[derive(Serialize)]
struct AccountPublic {
    id: u32,
    username: String,
    expansion: u8,
    email: Option<String>,
}

#[derive(Serialize)]
struct AuthResponse {
    token: String,
    #[serde(rename = "expiresAt")]
    expires_at: u64,
    account: AccountPublic,
}

#[derive(Deserialize)]
struct RegisterRequest {
    username: String,
    password: String,
    #[serde(default)]
    email: Option<String>,
}

#[derive(Deserialize)]
struct LoginRequest {
    username: String,
    password: String,
}

#[derive(FromRow)]
struct AccountRow {
    id: u32,
    username: String,
    expansion: u8,
    email: Option<String>,
    salt: Vec<u8>,
    verifier: Vec<u8>,
    locked: u8,
}

#[derive(Serialize)]
struct CharacterResponse {
    guid: u32,
    name: String,
    level: u8,
    race: u8,
    #[serde(rename = "class")]
    class_id: u8,
    online: bool,
}

#[derive(FromRow)]
struct CharacterRow {
    guid: u32,
    name: String,
    level: u8,
    race: u8,
    class: u8,
    online: u8,
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

fn normalize_input(input: &str, label: &str) -> Result<NormalizedString, ApiError> {
    NormalizedString::new(input.trim()).map_err(|_| {
        ApiError::bad_request(format!(
            "{label} contiene caracteres no permitidos o es demasiado largo."
        ))
    })
}

fn validate_username(username: &str) -> Result<(), ApiError> {
    let len = username.len();
    if !(4..=16).contains(&len) {
        return Err(ApiError::bad_request(
            "El usuario debe tener entre 4 y 16 caracteres.",
        ));
    }
    if !username.chars().all(|c| c.is_ascii_alphanumeric()) {
        return Err(ApiError::bad_request(
            "El usuario solo puede contener letras y números.",
        ));
    }
    Ok(())
}

fn validate_password(password: &str) -> Result<(), ApiError> {
    let len = password.len();
    if !(6..=16).contains(&len) {
        return Err(ApiError::bad_request(
            "La contraseña debe tener entre 6 y 16 caracteres.",
        ));
    }
    if !password.chars().all(|c| c.is_ascii_graphic()) {
        return Err(ApiError::bad_request(
            "La contraseña solo puede usar caracteres ASCII visibles, sin espacios.",
        ));
    }
    Ok(())
}

fn validate_email(email: &str) -> Result<(), ApiError> {
    if email.is_empty() {
        return Ok(());
    }
    if email.len() > 254
        || !email.is_ascii()
        || email.chars().any(char::is_whitespace)
        || !email.contains('@')
    {
        return Err(ApiError::bad_request(
            "El correo electrónico no tiene un formato válido.",
        ));
    }
    Ok(())
}

/// Reproduce `SRP6::CalculateVerifier` de AzerothCore usando el mismo formato
/// little-endian que `wow_srp`. Se usa únicamente para verificar el login del launcher.
fn calculate_verifier(
    username: &str,
    password: &str,
    salt: &[u8; SALT_LENGTH as usize],
) -> [u8; PASSWORD_VERIFIER_LENGTH as usize] {
    let inner = Sha1::digest(format!("{username}:{password}").as_bytes());
    let mut outer = Sha1::new();
    outer.update(salt);
    outer.update(inner);
    let x_bytes: [u8; 20] = outer.finalize().into();
    let x = BigUint::from_bytes_le(&x_bytes);
    let n = BigUint::from_bytes_le(&LARGE_SAFE_PRIME_LITTLE_ENDIAN);
    let g = BigUint::from(GENERATOR);
    let verifier = g.modpow(&x, &n);
    let bytes = verifier.to_bytes_le();
    let mut out = [0_u8; PASSWORD_VERIFIER_LENGTH as usize];
    let len = bytes.len().min(out.len());
    out[..len].copy_from_slice(&bytes[..len]);
    out
}

async fn health(State(state): State<AppState>) -> Result<Json<HealthResponse>, ApiError> {
    sqlx::query("SELECT 1")
        .execute(&state.auth_pool)
        .await
        .map_err(|err| {
            error!("health database error: {err}");
            ApiError::unavailable("La base de datos de cuentas no responde.")
        })?;
    Ok(Json(HealthResponse {
        ok: true,
        service: "launcher-api",
        version: env!("CARGO_PKG_VERSION"),
        game: "World of Warcraft 3.3.5a",
        realm: state.realm_name.clone(),
    }))
}

fn public_account(row: &AccountRow) -> AccountPublic {
    AccountPublic {
        id: row.id,
        username: row.username.clone(),
        expansion: row.expansion,
        email: row.email.clone().filter(|value| !value.is_empty()),
    }
}

async fn register(
    State(state): State<AppState>,
    Json(payload): Json<RegisterRequest>,
) -> Result<(StatusCode, Json<AccountPublic>), ApiError> {
    validate_username(payload.username.trim())?;
    validate_password(&payload.password)?;
    let email_original = payload
        .email
        .unwrap_or_default()
        .trim()
        .to_ascii_uppercase();
    validate_email(&email_original)?;

    let username = normalize_input(&payload.username, "El usuario")?;
    let password = normalize_input(&payload.password, "La contraseña")?;
    let username_string = username.as_ref().to_string();

    let existing = sqlx::query("SELECT id FROM account WHERE username = ? LIMIT 1")
        .bind(&username_string)
        .fetch_optional(&state.auth_pool)
        .await
        .map_err(|err| {
            error!("register lookup error: {err}");
            ApiError::internal("No se pudo comprobar el usuario en la base de datos.")
        })?;
    if existing.is_some() {
        return Err(ApiError::conflict(
            "Ese nombre de cuenta ya está registrado.",
        ));
    }

    let verifier = SrpVerifier::from_username_and_password(username, password);
    let salt = verifier.salt();
    let verifier_bytes = verifier.password_verifier();

    let insert_result = sqlx::query(
        "INSERT INTO account (username, salt, verifier, expansion, reg_mail, email, joindate) VALUES (?, ?, ?, ?, ?, ?, NOW())",
    )
    .bind(&username_string)
    .bind(&salt[..])
    .bind(&verifier_bytes[..])
    .bind(EXPANSION_WRATH)
    .bind(&email_original)
    .bind(&email_original)
    .execute(&state.auth_pool)
    .await;

    let account_id = match insert_result {
        Ok(result) => result.last_insert_id() as u32,
        Err(err) => {
            let text = err.to_string().to_lowercase();
            if text.contains("duplicate") || text.contains("1062") {
                return Err(ApiError::conflict(
                    "Ese nombre de cuenta ya está registrado.",
                ));
            }
            error!("register insert error: {err}");
            return Err(ApiError::internal(
                "No se pudo crear la cuenta en el servidor.",
            ));
        }
    };

    let realm_rows = sqlx::query(
        "INSERT INTO realmcharacters (realmid, acctid, numchars) SELECT realmlist.id, ?, 0 FROM realmlist LEFT JOIN realmcharacters ON acctid = ? WHERE acctid IS NULL",
    )
    .bind(account_id)
    .bind(account_id)
    .execute(&state.auth_pool)
    .await;
    if let Err(err) = realm_rows {
        warn!("realmcharacters init failed for account {account_id}: {err}");
    }

    info!("Cuenta creada: {} (id {})", username_string, account_id);
    Ok((
        StatusCode::CREATED,
        Json(AccountPublic {
            id: account_id,
            username: username_string,
            expansion: EXPANSION_WRATH,
            email: if email_original.is_empty() {
                None
            } else {
                Some(email_original)
            },
        }),
    ))
}

async fn login(
    State(state): State<AppState>,
    Json(payload): Json<LoginRequest>,
) -> Result<Json<AuthResponse>, ApiError> {
    let username = normalize_input(&payload.username, "El usuario")?;
    let password = normalize_input(&payload.password, "La contraseña")?;
    let username_string = username.as_ref().to_string();

    // El login del launcher es por usuario y contraseña; no revelamos si el usuario existe.
    let generic_error = || ApiError::unauthorized("Usuario o contraseña incorrectos.");
    let row = sqlx::query_as::<_, AccountRow>(
        "SELECT id, username, expansion, email, salt, verifier, locked FROM account WHERE username = ? LIMIT 1",
    )
    .bind(&username_string)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(|err| {
        error!("login lookup error: {err}");
        ApiError::internal("No se pudo consultar la cuenta en el servidor.")
    })?
    .ok_or_else(generic_error)?;

    if row.locked != 0 {
        return Err(ApiError::unauthorized(
            "La cuenta está bloqueada. Contacta con la administración del reino.",
        ));
    }
    if row.salt.len() != SALT_LENGTH as usize
        || row.verifier.len() != PASSWORD_VERIFIER_LENGTH as usize
    {
        error!("corrupt SRP6 data for account {}", row.id);
        return Err(generic_error());
    }
    let salt: [u8; SALT_LENGTH as usize] = row
        .salt
        .as_slice()
        .try_into()
        .map_err(|_| generic_error())?;
    let stored_verifier: [u8; PASSWORD_VERIFIER_LENGTH as usize] = row
        .verifier
        .as_slice()
        .try_into()
        .map_err(|_| generic_error())?;
    let candidate = calculate_verifier(username.as_ref(), password.as_ref(), &salt);
    if candidate != stored_verifier {
        warn!("login failed for account {}", row.id);
        return Err(generic_error());
    }

    let token = Uuid::new_v4().simple().to_string();
    let expires_at = now_seconds() + SESSION_TTL_SECONDS;
    {
        let mut sessions = state.sessions.lock().await;
        let now = now_seconds();
        sessions.retain(|_, session| session.expires_at > now);
        sessions.insert(
            token.clone(),
            Session {
                account_id: row.id,
                expires_at,
            },
        );
    }

    Ok(Json(AuthResponse {
        token,
        expires_at,
        account: public_account(&row),
    }))
}

async fn session_account(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<(String, AccountRow), ApiError> {
    let header = headers
        .get("authorization")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let token = header
        .strip_prefix("Bearer ")
        .map(str::trim)
        .filter(|value| !value.is_empty());
    let token = token
        .ok_or_else(|| ApiError::unauthorized("Falta el token de sesión."))?
        .to_string();
    let account_id = {
        let mut sessions = state.sessions.lock().await;
        let now = now_seconds();
        sessions.retain(|_, session| session.expires_at > now);
        sessions
            .get(&token)
            .map(|session| session.account_id)
            .ok_or_else(|| {
                ApiError::unauthorized("La sesión ha caducado. Vuelve a iniciar sesión.")
            })?
    };
    let row = sqlx::query_as::<_, AccountRow>(
        "SELECT id, username, expansion, email, salt, verifier, locked FROM account WHERE id = ? LIMIT 1",
    )
    .bind(account_id)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(|err| {
        error!("session lookup error: {err}");
        ApiError::internal("No se pudo consultar la cuenta.")
    })?
    .ok_or_else(|| ApiError::unauthorized("La cuenta ya no existe."))?;
    Ok((token, row))
}

async fn characters(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<CharacterResponse>>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = state.characters_pool.as_ref().ok_or_else(|| {
        ApiError::unavailable("La consulta de personajes no está configurada en este servidor.")
    })?;
    let rows = sqlx::query_as::<_, CharacterRow>(
        "SELECT guid, name, level, race, class, online FROM characters WHERE account = ? ORDER BY level DESC, name ASC",
    )
    .bind(account.id)
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("characters lookup error: {err}");
        ApiError::internal("No se pudieron consultar los personajes.")
    })?;
    Ok(Json(
        rows.into_iter()
            .map(|row| CharacterResponse {
                guid: row.guid,
                name: row.name,
                level: row.level,
                race: row.race,
                class_id: row.class,
                online: row.online != 0,
            })
            .collect(),
    ))
}

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "launcher_api=info,tower_http=info".into()),
        )
        .init();

    let auth_url = env::var("AUTH_DATABASE_URL").map_err(|_| "Falta AUTH_DATABASE_URL")?;
    let auth_pool = MySqlPoolOptions::new()
        .max_connections(6)
        .connect(&auth_url)
        .await
        .map_err(|err| format!("No se pudo conectar a la base de cuentas: {err}"))?;

    let characters_pool = match env::var("CHARACTERS_DATABASE_URL") {
        Ok(url) if !url.trim().is_empty() => match MySqlPoolOptions::new()
            .max_connections(4)
            .connect(&url)
            .await
        {
            Ok(pool) => Some(pool),
            Err(err) => {
                warn!("CHARACTERS_DATABASE_URL configurada pero sin conexión: {err}");
                None
            }
        },
        _ => None,
    };
    let world_pool = match env::var("WORLD_DATABASE_URL") {
        Ok(url) if !url.trim().is_empty() => match MySqlPoolOptions::new()
            .max_connections(3)
            .connect(&url)
            .await
        {
            Ok(pool) => Some(pool),
            Err(err) => {
                warn!("WORLD_DATABASE_URL configurada pero sin conexión: {err}");
                None
            }
        },
        _ => None,
    };

    let bind = env::var("LAUNCHER_API_BIND").unwrap_or_else(|_| "0.0.0.0:8080".to_string());
    let realm_name = env::var("REALM_NAME").unwrap_or_else(|_| "Progresivo".to_string());
    let data_dir =
        PathBuf::from(env::var("GAME_DATA_DIR").unwrap_or_else(|_| "./data/game".to_string()));
    tokio::fs::create_dir_all(data_dir.join("files")).await?;
    let admin_token = env::var("ADMIN_TOKEN")
        .ok()
        .filter(|value| !value.trim().is_empty());
    if admin_token.is_none() {
        warn!("ADMIN_TOKEN no configurado: la publicación de juego y parches está deshabilitada");
    }
    let max_upload_bytes = env::var("MAX_UPLOAD_BYTES")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(8 * 1024 * 1024 * 1024);
    let admin_totp_key = env::var("ADMIN_TOTP_KEY")
        .ok()
        .and_then(|value| hex::decode(value.trim()).ok())
        .and_then(|bytes| <[u8; 32]>::try_from(bytes).ok());
    if admin_totp_key.is_none() {
        warn!("ADMIN_TOTP_KEY no configurado: el panel de administración no podrá inscribir ni validar 2FA");
    }
    let admin_enrollment_code = env::var("ADMIN_ENROLLMENT_CODE")
        .ok()
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    let admin_min_gmlevel = env::var("ADMIN_MIN_GMLEVEL")
        .ok()
        .and_then(|value| value.trim().parse::<u8>().ok())
        .unwrap_or(3);
    let state = AppState {
        auth_pool,
        characters_pool,
        realm_name,
        sessions: Arc::new(Mutex::new(HashMap::new())),
        data_dir,
        admin_token,
        max_upload_bytes,
        world_pool,
        admin_totp_key,
        admin_enrollment_code,
        admin_min_gmlevel,
        admin_sessions: Arc::new(Mutex::new(HashMap::new())),
        admin_attempts: Arc::new(Mutex::new(HashMap::new())),
    };

    let app = Router::new()
        .route("/api/v1/health", get(health))
        .route("/api/v1/accounts/register", post(register))
        .route("/api/v1/accounts/login", post(login))
        .route("/api/v1/characters", get(shop::characters))
        .route("/api/v1/shop/catalog", get(shop::catalog))
        .route(
            "/api/v1/shop/orders",
            get(shop::list_orders).post(shop::create_order),
        )
        .route("/api/v1/shop/orders/{id}", get(shop::get_order))
        .route("/api/v1/account/permissions", get(admin::permissions))
        .route("/api/v1/admin/enroll", post(admin::enroll))
        .route("/api/v1/admin/unlock", post(admin::unlock))
        .route(
            "/api/v1/admin/catalog",
            get(admin::catalog).post(admin::save_catalog_item),
        )
        .route("/api/v1/admin/catalog/bulk", post(admin::bulk_catalog))
        .route(
            "/api/v1/admin/catalog/{sku}",
            delete(admin::delete_catalog_item),
        )
        .route(
            "/api/v1/admin/categories/rename",
            post(admin::rename_category),
        )
        .route("/api/v1/admin/orders", get(admin::orders))
        .route("/api/v1/admin/orders/{id}/retry", post(admin::retry_order))
        .route(
            "/api/v1/admin/orders/{id}/cancel",
            post(admin::cancel_order),
        )
        .route("/api/v1/admin/dashboard", get(admin::dashboard))
        .route(
            "/api/v1/admin/settings",
            get(admin::get_settings).post(admin::save_settings),
        )
        .route(
            "/api/v1/distribution/{profile}/latest-game",
            get(distribution::latest_game),
        )
        .route(
            "/api/v1/distribution/{profile}/patches",
            get(distribution::list_patches),
        )
        .route(
            "/api/v1/files/{sha256}",
            get(distribution::download_file).head(distribution::head_file),
        )
        .route(
            "/api/v1/admin/files/{sha256}",
            put(distribution::upload_file),
        )
        .route(
            "/api/v1/admin/files/{sha256}/chunk",
            put(distribution::upload_chunk),
        )
        .route(
            "/api/v1/admin/releases",
            post(distribution::publish_release),
        )
        .layer(DefaultBodyLimit::disable())
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http())
        .with_state(state);

    let addr: SocketAddr = bind.parse()?;
    info!("Launcher API escuchando en http://{addr}");
    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await?;
    Ok(())
}

async fn shutdown_signal() {
    let _ = tokio::signal::ctrl_c().await;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifier_matches_wow_srp_registration() {
        let username = NormalizedString::new("TESTACCOUNT").unwrap();
        let password = NormalizedString::new("HUNTER2PASS").unwrap();
        let verifier = SrpVerifier::from_username_and_password(username.clone(), password.clone());
        let salt: [u8; 32] = *verifier.salt();
        assert_eq!(
            calculate_verifier(username.as_ref(), password.as_ref(), &salt),
            *verifier.password_verifier()
        );
    }

    #[test]
    fn validates_usernames_and_passwords() {
        assert!(validate_username("Player123").is_ok());
        assert!(validate_username("ab").is_err());
        assert!(validate_username("bad name").is_err());
        assert!(validate_password("secret99").is_ok());
        assert!(validate_password("short").is_err());
        assert!(validate_password("with space1").is_err());
    }
}
