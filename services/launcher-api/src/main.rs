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
use rand::{distributions::Alphanumeric, Rng};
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
mod appearance;
mod character_market;
mod distribution;
mod economy;
mod foc;
mod friends;
mod inventory;
mod market;
mod shop;

const SESSION_TTL_SECONDS: u64 = 60 * 60 * 24;
const EXPANSION_WRATH: u8 = 2;
const PASSWORD_RESET_TTL_SECONDS: u64 = 15 * 60;

fn hash_token(token: &str) -> String {
    hex::encode(<sha2::Sha256 as sha2::Digest>::digest(token.as_bytes()))
}

async fn ensure_auth_tables(pool: &MySqlPool) -> Result<(), sqlx::Error> {
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS launcher_sessions (
            token_hash CHAR(64) NOT NULL PRIMARY KEY,
            account_id INT UNSIGNED NOT NULL,
            expires_at BIGINT UNSIGNED NOT NULL,
            created_at BIGINT UNSIGNED NOT NULL,
            last_seen_at BIGINT UNSIGNED NOT NULL,
            INDEX idx_launcher_sessions_account (account_id),
            INDEX idx_launcher_sessions_expires (expires_at)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    )
    .execute(pool)
    .await?;
    sqlx::query(
        "CREATE TABLE IF NOT EXISTS launcher_password_resets (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
            account_id INT UNSIGNED NOT NULL,
            code_hash CHAR(64) NOT NULL,
            expires_at BIGINT UNSIGNED NOT NULL,
            used_at BIGINT UNSIGNED NULL,
            created_at BIGINT UNSIGNED NOT NULL,
            INDEX idx_launcher_password_resets_account (account_id),
            INDEX idx_launcher_password_resets_code (code_hash)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    )
    .execute(pool)
    .await?;
    Ok(())
}

#[derive(Clone)]
struct AppState {
    auth_pool: MySqlPool,
    characters_pool: Option<MySqlPool>,
    realm_name: String,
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

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChangePasswordRequest {
    current_password: String,
    new_password: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ResetPasswordRequest {
    username: String,
    code: String,
    new_password: String,
}

#[derive(Deserialize)]
struct AdminResetCodeRequest {
    username: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AdminResetCodeResponse {
    username: String,
    code: String,
    expires_at: u64,
}

#[derive(Serialize)]
struct OkResponse {
    ok: bool,
}

#[derive(FromRow)]
struct PasswordResetRow {
    id: u64,
    account_id: u32,
}

#[derive(FromRow)]
struct SessionAccountRow {
    account_id: u32,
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
    let now = now_seconds();
    let expires_at = now + SESSION_TTL_SECONDS;
    let _ = sqlx::query("DELETE FROM launcher_sessions WHERE expires_at <= ?")
        .bind(now)
        .execute(&state.auth_pool)
        .await;
    sqlx::query("INSERT INTO launcher_sessions (token_hash, account_id, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?)")
        .bind(hash_token(&token))
        .bind(row.id)
        .bind(expires_at)
        .bind(now)
        .bind(now)
        .execute(&state.auth_pool)
        .await
        .map_err(|err| {
            error!("login session insert error: {err}");
            ApiError::internal("No se pudo guardar la sesión en el servidor.")
        })?;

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
    let token_hash = hash_token(&token);
    let now = now_seconds();
    let session_row = sqlx::query_as::<_, SessionAccountRow>(
        "SELECT account_id FROM launcher_sessions WHERE token_hash = ? AND expires_at > ? LIMIT 1",
    )
    .bind(&token_hash)
    .bind(now)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(|err| {
        error!("session lookup error: {err}");
        ApiError::internal("No se pudo comprobar la sesión.")
    })?
    .ok_or_else(|| ApiError::unauthorized("La sesión ha caducado. Vuelve a iniciar sesión."))?;
    let account_id = session_row.account_id;
    let _ = sqlx::query("UPDATE launcher_sessions SET last_seen_at = ? WHERE token_hash = ?")
        .bind(now)
        .bind(&token_hash)
        .execute(&state.auth_pool)
        .await;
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
    if row.locked != 0 {
        return Err(ApiError::unauthorized(
            "La cuenta está bloqueada. Contacta con la administración del reino.",
        ));
    }
    Ok((token, row))
}

async fn logout(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<OkResponse>, ApiError> {
    let (token, _) = session_account(&state, &headers).await?;
    sqlx::query("DELETE FROM launcher_sessions WHERE token_hash = ?")
        .bind(hash_token(&token))
        .execute(&state.auth_pool)
        .await
        .map_err(|err| {
            error!("logout delete error: {err}");
            ApiError::internal("No se pudo cerrar la sesión en el servidor.")
        })?;
    Ok(Json(OkResponse { ok: true }))
}

async fn change_password(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ChangePasswordRequest>,
) -> Result<Json<OkResponse>, ApiError> {
    let (token, row) = session_account(&state, &headers).await?;
    validate_password(&payload.new_password)?;
    let username = normalize_input(&row.username, "El usuario")?;
    let current = normalize_input(&payload.current_password, "La contraseña actual")?;
    let new_password = normalize_input(&payload.new_password, "La nueva contraseña")?;
    if row.salt.len() != SALT_LENGTH as usize
        || row.verifier.len() != PASSWORD_VERIFIER_LENGTH as usize
    {
        return Err(ApiError::internal(
            "La cuenta tiene datos de contraseña dañados.",
        ));
    }
    let salt: [u8; SALT_LENGTH as usize] = row
        .salt
        .as_slice()
        .try_into()
        .map_err(|_| ApiError::internal("La cuenta tiene datos de contraseña dañados."))?;
    let candidate = calculate_verifier(username.as_ref(), current.as_ref(), &salt);
    if candidate.as_slice() != row.verifier.as_slice() {
        return Err(ApiError::bad_request(
            "La contraseña actual no es correcta.",
        ));
    }
    let verifier = SrpVerifier::from_username_and_password(username.clone(), new_password);
    let new_salt = verifier.salt();
    let new_verifier = verifier.password_verifier();
    sqlx::query("UPDATE account SET salt = ?, verifier = ? WHERE id = ?")
        .bind(&new_salt[..])
        .bind(&new_verifier[..])
        .bind(row.id)
        .execute(&state.auth_pool)
        .await
        .map_err(|err| {
            error!("change password update error: {err}");
            ApiError::internal("No se pudo actualizar la contraseña.")
        })?;
    let _ = sqlx::query("DELETE FROM launcher_sessions WHERE account_id = ? AND token_hash <> ?")
        .bind(row.id)
        .bind(hash_token(&token))
        .execute(&state.auth_pool)
        .await;
    info!("Contraseña actualizada para la cuenta {}", row.username);
    Ok(Json(OkResponse { ok: true }))
}

async fn reset_password(
    State(state): State<AppState>,
    Json(payload): Json<ResetPasswordRequest>,
) -> Result<Json<OkResponse>, ApiError> {
    validate_password(&payload.new_password)?;
    let username = normalize_input(&payload.username, "El usuario")?;
    let new_password = normalize_input(&payload.new_password, "La nueva contraseña")?;
    let code = payload.code.trim().to_uppercase();
    if code.is_empty() {
        return Err(ApiError::bad_request("Escribe el código de recuperación."));
    }
    let now = now_seconds();
    let reset = sqlx::query_as::<_, PasswordResetRow>(
        "SELECT r.id, r.account_id FROM launcher_password_resets r JOIN account a ON a.id = r.account_id WHERE a.username = ? AND r.code_hash = ? AND r.used_at IS NULL AND r.expires_at > ? ORDER BY r.id DESC LIMIT 1",
    )
    .bind(username.as_ref())
    .bind(hash_token(&code))
    .bind(now)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(|err| {
        error!("reset password lookup error: {err}");
        ApiError::internal("No se pudo comprobar el código de recuperación.")
    })?
    .ok_or_else(|| ApiError::bad_request("El código de recuperación no es válido o ha caducado."))?;
    let verifier = SrpVerifier::from_username_and_password(username.clone(), new_password);
    let salt = verifier.salt();
    let verifier_bytes = verifier.password_verifier();
    sqlx::query("UPDATE account SET salt = ?, verifier = ? WHERE id = ?")
        .bind(&salt[..])
        .bind(&verifier_bytes[..])
        .bind(reset.account_id)
        .execute(&state.auth_pool)
        .await
        .map_err(|err| {
            error!("reset password update error: {err}");
            ApiError::internal("No se pudo actualizar la contraseña.")
        })?;
    let _ = sqlx::query("UPDATE launcher_password_resets SET used_at = ? WHERE id = ?")
        .bind(now)
        .bind(reset.id)
        .execute(&state.auth_pool)
        .await;
    let _ = sqlx::query("DELETE FROM launcher_sessions WHERE account_id = ?")
        .bind(reset.account_id)
        .execute(&state.auth_pool)
        .await;
    info!(
        "Contraseña restablecida con código temporal para la cuenta {}",
        username.as_ref()
    );
    Ok(Json(OkResponse { ok: true }))
}

async fn admin_password_reset_code(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<AdminResetCodeRequest>,
) -> Result<Json<AdminResetCodeResponse>, ApiError> {
    admin::require_admin_http(&state, &headers).await?;
    let username = normalize_input(&payload.username, "El usuario")?;
    let account = sqlx::query_as::<_, AccountRow>(
        "SELECT id, username, expansion, email, salt, verifier, locked FROM account WHERE username = ? LIMIT 1",
    )
    .bind(username.as_ref())
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(|err| {
        error!("admin reset code lookup error: {err}");
        ApiError::internal("No se pudo consultar la cuenta.")
    })?
    .ok_or_else(|| ApiError::not_found("No existe una cuenta con ese usuario."))?;
    let now = now_seconds();
    let expires_at = now + PASSWORD_RESET_TTL_SECONDS;
    let code: String = rand::thread_rng()
        .sample_iter(&Alphanumeric)
        .take(8)
        .map(char::from)
        .collect::<String>()
        .to_uppercase();
    let _ = sqlx::query(
        "UPDATE launcher_password_resets SET used_at = ? WHERE account_id = ? AND used_at IS NULL",
    )
    .bind(now)
    .bind(account.id)
    .execute(&state.auth_pool)
    .await;
    sqlx::query("INSERT INTO launcher_password_resets (account_id, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?)")
        .bind(account.id)
        .bind(hash_token(&code))
        .bind(expires_at)
        .bind(now)
        .execute(&state.auth_pool)
        .await
        .map_err(|err| {
            error!("admin reset code insert error: {err}");
            ApiError::internal("No se pudo generar el código de recuperación.")
        })?;
    info!(
        "Código temporal de recuperación generado para la cuenta {}",
        account.username
    );
    Ok(Json(AdminResetCodeResponse {
        username: account.username,
        code,
        expires_at,
    }))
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

    if let Err(err) = ensure_auth_tables(&auth_pool).await {
        warn!("No se pudieron preparar las tablas de sesiones/recuperación: {err}");
    }
    if let Some(pool) = characters_pool.as_ref() {
        if let Err(err) = economy::ensure_tables(pool).await {
            warn!("No se pudieron preparar las tablas de economía FOC: {err}");
        }
    }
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
        .route("/api/v1/accounts/logout", post(logout))
        .route("/api/v1/accounts/change-password", post(change_password))
        .route("/api/v1/accounts/reset-password", post(reset_password))
        .route(
            "/api/v1/admin/accounts/reset-code",
            post(admin_password_reset_code),
        )
        .route("/api/v1/characters", get(shop::characters))
        .route("/api/v1/characters/{guid}/appearance", get(appearance::get))
        .route(
            "/api/v1/characters/{guid}/inventory",
            get(inventory::inventory),
        )
        .route("/api/v1/auction-house", get(inventory::auctions))
        .route("/api/v1/market/auctions/{id}/bids", post(market::bid))
        .route("/api/v1/market/auctions/{id}/buyout", post(market::buyout))
        .route("/api/v1/market/operations/{id}", get(market::operation))
.route("/api/v1/market/status", get(market::status))
.route("/api/v1/character-market/status", get(character_market::status))
.route("/api/v1/character-market/characters", get(character_market::seller_characters))
.route("/api/v1/character-market/listings", get(character_market::listings).post(character_market::create_listing))
.route("/api/v1/character-market/listings/{id}/appearance", get(character_market::listing_appearance))
.route("/api/v1/character-market/listings/{id}/cancel", post(character_market::cancel_listing))
.route("/api/v1/character-market/listings/{id}/buy", post(character_market::buy_listing))
.route("/api/v1/character-market/operations/{id}", get(character_market::operation))
.route("/api/v1/economy/overview", get(economy::overview))
        .route("/api/v1/economy/wallet", get(economy::wallet))
        .route("/api/v1/economy/exchange", post(economy::exchange))
        .route("/api/v1/economy/vault", get(economy::vault))
        .route(
            "/api/v1/economy/vault/deposit",
            post(economy::vault_deposit),
        )
        .route(
            "/api/v1/economy/vault/withdraw",
            post(economy::vault_withdraw),
        )
        .route(
            "/api/v1/economy/items/transfer",
            post(economy::item_transfer),
        )
        .route("/api/v1/economy/gold/send", post(economy::gold_send))
        .route("/api/v1/economy/icon", get(economy::get_icon))
        .route(
            "/api/v1/admin/economy/settings",
            get(economy::admin_get_settings).post(economy::admin_save_settings),
        )
        .route(
            "/api/v1/admin/economy/icon",
            post(economy::admin_upload_icon),
        )
        .route("/api/v1/friends", get(friends::list))
        .route(
            "/api/v1/friends/messages",
            get(friends::messages).post(friends::send),
        )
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
