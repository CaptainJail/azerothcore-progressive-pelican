use std::{
    collections::HashMap,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use axum::{
    extract::{Path as AxumPath, State},
    http::HeaderMap,
    Json,
};
use data_encoding::BASE32_NOPAD;
use hmac::{Hmac, Mac};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha1::Sha1;
use sqlx::FromRow;
use tokio::sync::Mutex;
use uuid::Uuid;

use super::{session_account, AccountRow, ApiError, AppState};
use crate::shop::{
    self, bridge_status, load_settings, parse_requirements, view_for, write_audit, CatalogRow,
    OrderView, Requirements, ShopItemView,
};

pub const ADMIN_TOKEN_TTL_SECONDS: u64 = 15 * 60;
const ADMIN_MAX_FAILURES: u32 = 5;
const ADMIN_BLOCK_SECONDS: u64 = 5 * 60;

pub struct AdminSession {
    pub account_id: u32,
    pub expires_at: u64,
}

pub struct AttemptState {
    pub failures: u32,
    pub blocked_until: u64,
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    let mut difference = left.len() ^ right.len();
    for (index, byte) in left.iter().enumerate() {
        difference |= (*byte ^ right.get(index).copied().unwrap_or(0)) as usize;
    }
    difference == 0
}

/* ------------------------------ TOTP / AES ------------------------------- */

fn hmac_sha1(key: &[u8], message: &[u8]) -> [u8; 20] {
    let mut mac =
        <Hmac<Sha1> as Mac>::new_from_slice(key).expect("HMAC permite claves de cualquier tamaño");
    mac.update(message);
    mac.finalize().into_bytes().into()
}

pub(crate) fn totp_for_counter(secret: &[u8], counter: u64) -> u32 {
    let digest = hmac_sha1(secret, &counter.to_be_bytes());
    let offset = (digest[19] & 0x0f) as usize;
    let binary = ((digest[offset] as u32 & 0x7f) << 24)
        | ((digest[offset + 1] as u32) << 16)
        | ((digest[offset + 2] as u32) << 8)
        | digest[offset + 3] as u32;
    binary % 1_000_000
}

fn verify_totp(secret: &str, code: &str) -> bool {
    let clean: String = code
        .chars()
        .filter(|character| !character.is_whitespace())
        .collect();
    if clean.len() != 6 || !clean.chars().all(|character| character.is_ascii_digit()) {
        return false;
    }
    let Ok(secret_bytes) = BASE32_NOPAD.decode(secret.as_bytes()) else {
        return false;
    };
    let Ok(provided) = clean.parse::<u32>() else {
        return false;
    };
    let counter = now_seconds() / 30;
    for offset in [-1_i64, 0, 1] {
        let Some(candidate) = counter.checked_add_signed(offset) else {
            continue;
        };
        if totp_for_counter(&secret_bytes, candidate) == provided {
            return true;
        }
    }
    false
}

fn encryption_key(state: &AppState) -> Result<&[u8; 32], ApiError> {
    state.admin_totp_key.as_ref().ok_or_else(|| {
        ApiError::unavailable(
            "La verificación 2FA de administración no está configurada en el servidor.",
        )
    })
}

fn encrypt_secret(key: &[u8; 32], secret: &str) -> Result<(Vec<u8>, Vec<u8>), ApiError> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| ApiError::internal("Clave de cifrado 2FA inválida."))?;
    let mut nonce = [0_u8; 12];
    rand::rngs::OsRng.fill_bytes(&mut nonce);
    let encrypted = cipher
        .encrypt(Nonce::from_slice(&nonce), secret.as_bytes())
        .map_err(|_| ApiError::internal("No se pudo cifrar el secreto 2FA."))?;
    Ok((encrypted, nonce.to_vec()))
}

fn decrypt_secret(key: &[u8; 32], encrypted: &[u8], nonce: &[u8]) -> Result<String, ApiError> {
    if nonce.len() != 12 {
        return Err(ApiError::internal("El nonce 2FA almacenado no es válido."));
    }
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|_| ApiError::internal("Clave de cifrado 2FA inválida."))?;
    let plain = cipher
        .decrypt(Nonce::from_slice(nonce), encrypted)
        .map_err(|_| ApiError::internal("No se pudo descifrar el secreto 2FA."))?;
    String::from_utf8(plain)
        .map_err(|_| ApiError::internal("El secreto 2FA almacenado está dañado."))
}

/* --------------------------- Administrador ------------------------------- */

pub(crate) async fn is_admin(state: &AppState, account_id: u32) -> Result<bool, ApiError> {
    let row: Option<(u64,)> = sqlx::query_as(
        "SELECT CAST(COALESCE(MAX(gmlevel), 0) AS UNSIGNED) FROM account_access WHERE id = ?",
    )
    .bind(account_id)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(|error| {
        ApiError::internal(format!(
            "No se pudo comprobar el nivel de administrador: {error}"
        ))
    })?;
    Ok(row.map(|value| value.0).unwrap_or(0) >= u64::from(state.admin_min_gmlevel))
}

pub(crate) async fn totp_enrolled(state: &AppState, account_id: u32) -> Result<bool, ApiError> {
    let row: Option<(u32,)> =
        sqlx::query_as("SELECT account_id FROM launcher_admin_totp WHERE account_id = ? LIMIT 1")
            .bind(account_id)
            .fetch_optional(&state.auth_pool)
            .await
            .map_err(|error| {
                ApiError::internal(format!("No se pudo comprobar la inscripción 2FA: {error}"))
            })?;
    Ok(row.is_some())
}

async fn verify_password(account: &AccountRow, password: &str) -> bool {
    let Ok(normalized_password) = super::normalize_input(password, "La contraseña") else {
        return false;
    };
    let Ok(normalized_username) = super::normalize_input(&account.username, "El usuario") else {
        return false;
    };
    let Ok(salt) = <[u8; 32]>::try_from(account.salt.as_slice()) else {
        return false;
    };
    super::calculate_verifier(
        normalized_username.as_ref(),
        normalized_password.as_ref(),
        &salt,
    ) == account.verifier.as_slice()
}

async fn check_rate_limit(state: &AppState, account_id: u32) -> Result<(), ApiError> {
    let now = now_seconds();
    let attempts = state.admin_attempts.lock().await;
    if let Some(attempt) = attempts.get(&account_id) {
        if attempt.blocked_until > now {
            let remaining = attempt.blocked_until - now;
            return Err(ApiError::too_many_requests(format!(
                "Demasiados intentos fallidos. Vuelve a intentarlo dentro de {} segundos.",
                remaining
            )));
        }
    }
    Ok(())
}

async fn record_failure(state: &AppState, account_id: u32) {
    let now = now_seconds();
    let mut attempts = state.admin_attempts.lock().await;
    let entry = attempts.entry(account_id).or_insert(AttemptState {
        failures: 0,
        blocked_until: 0,
    });
    if entry.blocked_until <= now {
        entry.failures += 1;
        if entry.failures >= ADMIN_MAX_FAILURES {
            entry.blocked_until = now + ADMIN_BLOCK_SECONDS;
            entry.failures = 0;
        }
    }
}

async fn clear_failures(state: &AppState, account_id: u32) {
    state.admin_attempts.lock().await.remove(&account_id);
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PermissionsResponse {
    is_admin: bool,
    totp_enrolled: bool,
    min_gmlevel: u8,
}

pub(crate) async fn permissions(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<PermissionsResponse>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let is_admin = is_admin(&state, account.id).await?;
    let totp_enrolled = if is_admin {
        totp_enrolled(&state, account.id).await?
    } else {
        false
    };
    Ok(Json(PermissionsResponse {
        is_admin,
        totp_enrolled,
        min_gmlevel: state.admin_min_gmlevel,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EnrollRequest {
    password: String,
    enrollment_code: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EnrollResponse {
    secret: String,
    otpauth_uri: String,
}

pub(crate) async fn enroll(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<EnrollRequest>,
) -> Result<Json<EnrollResponse>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    if !is_admin(&state, account.id).await? {
        return Err(ApiError::forbidden(
            "Esta cuenta no tiene permisos de administración.",
        ));
    }
    let expected_code = state.admin_enrollment_code.as_deref().ok_or_else(|| {
        ApiError::unavailable("La inscripción 2FA no está configurada en el servidor.")
    })?;
    check_rate_limit(&state, account.id).await?;
    if totp_enrolled(&state, account.id).await? {
        return Err(ApiError::conflict(
            "Esta cuenta ya tiene 2FA configurado. Usa el desbloqueo normal.",
        ));
    }
    if !constant_time_equal(
        payload.enrollment_code.trim().as_bytes(),
        expected_code.as_bytes(),
    ) || !verify_password(&account, &payload.password).await
    {
        record_failure(&state, account.id).await;
        return Err(ApiError::unauthorized(
            "Contraseña o código de inscripción incorrectos.",
        ));
    }
    let key = encryption_key(&state)?;
    let mut secret_bytes = [0_u8; 20];
    rand::rngs::OsRng.fill_bytes(&mut secret_bytes);
    let secret = BASE32_NOPAD.encode(&secret_bytes);
    let (encrypted, nonce) = encrypt_secret(key, &secret)?;
    sqlx::query("INSERT INTO launcher_admin_totp (account_id, secret_enc, nonce) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE secret_enc = VALUES(secret_enc), nonce = VALUES(nonce), created_at = CURRENT_TIMESTAMP")
        .bind(account.id)
        .bind(encrypted)
        .bind(nonce)
        .execute(&state.auth_pool)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo guardar la inscripción 2FA: {error}")))?;
    clear_failures(&state, account.id).await;
    let issuer = "ForjaDelReino";
    let label = format!("{issuer}:{}", account.username);
    let uri = format!(
        "otpauth://totp/{label}?secret={secret}&issuer={issuer}&algorithm=SHA1&digits=6&period=30"
    );
    Ok(Json(EnrollResponse {
        secret,
        otpauth_uri: uri,
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UnlockRequest {
    password: String,
    totp: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct UnlockResponse {
    admin_token: String,
    expires_at: u64,
}

#[derive(FromRow)]
struct TotpRow {
    secret_enc: Vec<u8>,
    nonce: Vec<u8>,
}

pub(crate) async fn unlock(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<UnlockRequest>,
) -> Result<Json<UnlockResponse>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    if !is_admin(&state, account.id).await? {
        return Err(ApiError::forbidden(
            "Esta cuenta no tiene permisos de administración.",
        ));
    }
    check_rate_limit(&state, account.id).await?;
    let row = sqlx::query_as::<_, TotpRow>(
        "SELECT secret_enc, nonce FROM launcher_admin_totp WHERE account_id = ? LIMIT 1",
    )
    .bind(account.id)
    .fetch_optional(&state.auth_pool)
    .await
    .map_err(|error| {
        ApiError::internal(format!("No se pudo consultar la inscripción 2FA: {error}"))
    })?
    .ok_or_else(|| {
        ApiError::bad_request("Esta cuenta aún no tiene 2FA configurado. Inscríbela primero.")
    })?;
    let key = encryption_key(&state)?;
    let secret = decrypt_secret(key, &row.secret_enc, &row.nonce)?;
    if !verify_password(&account, &payload.password).await || !verify_totp(&secret, &payload.totp) {
        record_failure(&state, account.id).await;
        return Err(ApiError::unauthorized(
            "Contraseña o código 2FA incorrectos.",
        ));
    }
    clear_failures(&state, account.id).await;
    let token = Uuid::new_v4().simple().to_string();
    let expires_at = now_seconds() + ADMIN_TOKEN_TTL_SECONDS;
    {
        let mut sessions = state.admin_sessions.lock().await;
        let now = now_seconds();
        sessions.retain(|_, session| session.expires_at > now);
        sessions.insert(
            token.clone(),
            AdminSession {
                account_id: account.id,
                expires_at,
            },
        );
    }
    let _ = write_audit(&state, account.id, "admin.unlock", None, None).await;
    Ok(Json(UnlockResponse {
        admin_token: token,
        expires_at,
    }))
}

pub(crate) async fn require_admin_http(
    state: &AppState,
    headers: &HeaderMap,
) -> Result<u32, ApiError> {
    let (_, account) = session_account(state, headers).await?;
    let token = headers
        .get("x-admin-token")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| {
            ApiError::unauthorized("Falta el token de administrador. Desbloquea el panel.")
        })?;
    let mut sessions = state.admin_sessions.lock().await;
    let now = now_seconds();
    sessions.retain(|_, session| session.expires_at > now);
    let session_account_id = sessions
        .get(token)
        .map(|session| session.account_id)
        .ok_or_else(|| {
            ApiError::unauthorized(
                "La sesión de administrador ha caducado. Desbloquea el panel de nuevo.",
            )
        })?;
    drop(sessions);
    if session_account_id != account.id {
        return Err(ApiError::forbidden(
            "La sesión de administrador no pertenece a esta cuenta.",
        ));
    }
    // Revoca de inmediato el panel si el nivel GM fue retirado tras el desbloqueo.
    if !is_admin(state, account.id).await? {
        return Err(ApiError::forbidden(
            "Los permisos de administración de esta cuenta ya no son válidos.",
        ));
    }
    Ok(account.id)
}

/* --------------------------- Panel de catálogo --------------------------- */

pub(crate) async fn catalog(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<ShopItemView>>, ApiError> {
    require_admin_http(&state, &headers).await?;
    let rows = shop::load_catalog_rows(&state, true).await?;
    let economy = crate::economy::load_settings(shop::characters_pool(&state)?).await?;
    Ok(Json(
        rows.iter()
            .map(|row| view_for(row, false, false, None, economy.buy_rate_copper))
            .collect(),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CatalogEdit {
    sku: String,
    kind: String,
    name: String,
    #[serde(default)]
    description: Option<String>,
    #[serde(default)]
    category: Option<String>,
    #[serde(default)]
    icon: Option<String>,
    price_copper: u64,
    #[serde(default)]
    allow_gold: Option<bool>,
    #[serde(default)]
    allow_foc: Option<bool>,
    ref_id: u32,
    #[serde(default = "default_quantity")]
    quantity: u32,
    #[serde(default)]
    requirements: Requirements,
    #[serde(default = "default_enabled")]
    enabled: bool,
    #[serde(default)]
    sort_order: i32,
}

fn default_quantity() -> u32 {
    1
}
fn default_enabled() -> bool {
    true
}

fn valid_sku(value: &str) -> bool {
    (3..=64).contains(&value.len())
        && value.chars().all(|character| {
            character.is_ascii_lowercase()
                || character.is_ascii_digit()
                || character == '_'
                || character == '-'
        })
}

pub(crate) async fn save_catalog_item(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CatalogEdit>,
) -> Result<Json<ShopItemView>, ApiError> {
    let actor = require_admin_http(&state, &headers).await?;
    let sku = payload.sku.trim().to_string();
    if !valid_sku(&sku) {
        return Err(ApiError::bad_request(
            "El SKU debe tener entre 3 y 64 caracteres: minúsculas, números, guion o guion bajo.",
        ));
    }
    let kind = payload.kind.trim().to_string();
    if !matches!(kind.as_str(), "mount" | "item_mail") {
        return Err(ApiError::bad_request(
            "kind debe ser 'mount' o 'item_mail'.",
        ));
    }
    let name = payload.name.trim().to_string();
    if !(2..=128).contains(&name.len()) {
        return Err(ApiError::bad_request(
            "El nombre debe tener entre 2 y 128 caracteres.",
        ));
    }
    let category = payload
        .category
        .unwrap_or_else(|| "Monturas".to_string())
        .trim()
        .to_string();
    if category.is_empty() || category.len() > 64 {
        return Err(ApiError::bad_request(
            "La categoría es obligatoria y admite hasta 64 caracteres.",
        ));
    }
    let description = payload
        .description
        .map(|value| value.trim().to_string())
        .filter(|value| !value.is_empty());
    if description
        .as_ref()
        .map(|value| value.len() > 500)
        .unwrap_or(false)
    {
        return Err(ApiError::bad_request(
            "La descripción admite hasta 500 caracteres.",
        ));
    }
    if payload.price_copper > 4_000_000_000 {
        return Err(ApiError::bad_request("El precio es demasiado alto."));
    }
    let pool = shop::characters_pool(&state)?;
    // Compatibilidad con clientes anteriores: si omiten las banderas al editar,
    // se conservan las monedas ya configuradas en vez de sobrescribirlas.
    let existing_flags: Option<(i64, i64)> = sqlx::query_as(
        "SELECT CAST(allow_gold AS SIGNED), CAST(allow_foc AS SIGNED) FROM shop_items WHERE sku = ? LIMIT 1",
    )
    .bind(&sku)
    .fetch_optional(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar el producto: {error}")))?;
    let allow_gold = payload
        .allow_gold
        .unwrap_or_else(|| existing_flags.map(|flags| flags.0 != 0).unwrap_or(true));
    let allow_foc = payload
        .allow_foc
        .unwrap_or_else(|| existing_flags.map(|flags| flags.1 != 0).unwrap_or(false));
    if !allow_gold && !allow_foc {
        return Err(ApiError::bad_request(
            "El producto debe aceptar oro, FOC o ambas monedas.",
        ));
    }
    if payload.ref_id == 0 {
        return Err(ApiError::bad_request(
            "La referencia (hechizo o item) es obligatoria.",
        ));
    }
    let quantity = if kind == "mount" {
        1
    } else {
        payload.quantity.clamp(1, 200)
    };
    if payload.requirements.level > 80
        || payload.requirements.riding > 450
        || payload.requirements.req_ids.len() > 50
    {
        return Err(ApiError::bad_request(
            "Los requisitos del producto no son válidos.",
        ));
    }
    if !matches!(
        payload.requirements.req_kind.as_str(),
        "" | "none" | "achievement" | "hardcore"
    ) {
        return Err(ApiError::bad_request(
            "reqKind debe ser none, achievement o hardcore.",
        ));
    }
    if kind == "item_mail" {
        let world = state.world_pool.as_ref().ok_or_else(|| {
            ApiError::unavailable("La validación de items no está configurada en la API.")
        })?;
        let found: Option<(u32,)> =
            sqlx::query_as("SELECT entry FROM item_template WHERE entry = ? LIMIT 1")
                .bind(payload.ref_id)
                .fetch_optional(world)
                .await
                .map_err(|error| {
                    ApiError::internal(format!("No se pudo validar el item: {error}"))
                })?;
        if found.is_none() {
            return Err(ApiError::bad_request(
                "El item indicado no existe en item_template.",
            ));
        }
    }
    let icon = payload.icon.unwrap_or_else(|| {
        if kind == "mount" {
            "mount".to_string()
        } else {
            "item".to_string()
        }
    });
    let icon = if icon.trim().is_empty() {
        "item".to_string()
    } else {
        icon.trim().chars().take(64).collect()
    };
    let requirements = serde_json::to_string(&payload.requirements).map_err(|error| {
        ApiError::internal(format!("No se pudieron serializar los requisitos: {error}"))
    })?;
    sqlx::query(
        "INSERT INTO shop_items (sku, kind, name, description, category, icon, price_copper, allow_gold, allow_foc, ref_id, quantity, requirements, enabled, sort_order) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) \
         ON DUPLICATE KEY UPDATE kind = VALUES(kind), name = VALUES(name), description = VALUES(description), category = VALUES(category), icon = VALUES(icon), price_copper = VALUES(price_copper), allow_gold = VALUES(allow_gold), allow_foc = VALUES(allow_foc), ref_id = VALUES(ref_id), quantity = VALUES(quantity), requirements = VALUES(requirements), enabled = VALUES(enabled), sort_order = VALUES(sort_order)",
    )
    .bind(&sku)
    .bind(&kind)
    .bind(&name)
    .bind(description)
    .bind(&category)
    .bind(&icon)
    .bind(payload.price_copper)
    .bind(allow_gold)
    .bind(allow_foc)
    .bind(payload.ref_id)
    .bind(quantity)
    .bind(&requirements)
    .bind(payload.enabled)
    .bind(payload.sort_order)
    .execute(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo guardar el producto: {error}")))?;
    let row = sqlx::query_as::<_, CatalogRow>(
        "SELECT sku, kind, name, description, category, icon, preview_entry, preview_display_id, price_copper, allow_gold, allow_foc, ref_id, quantity, requirements, enabled, sort_order FROM shop_items WHERE sku = ? LIMIT 1",
    )
    .bind(&sku)
    .fetch_one(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo releer el producto: {error}")))?;
    write_audit(
        &state,
        actor,
        "catalog.save",
        Some(&row.sku),
        Some(&row.name),
    )
    .await?;
    let economy = crate::economy::load_settings(pool).await?;
    Ok(Json(view_for(
        &row,
        false,
        false,
        None,
        economy.buy_rate_copper,
    )))
}

pub(crate) async fn orders(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<shop::OrderView>>, ApiError> {
    require_admin_http(&state, &headers).await?;
    Ok(Json(shop::admin_orders(&state).await?))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OrderActionResponse {
    ok: bool,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TopProduct {
    sku: String,
    item_name: String,
    sold: u64,
    revenue_copper: u64,
    revenue_foc: f64,
}

#[derive(FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AuditEntry {
    id: u64,
    account_id: u32,
    action: String,
    target: Option<String>,
    detail: Option<String>,
    created_at: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DashboardResponse {
    catalog_total: u64,
    catalog_enabled: u64,
    orders_pending: u64,
    orders_failed: u64,
    orders_completed: u64,
    revenue_copper: u64,
    revenue_foc: f64,
    bridge_online: bool,
    bridge_last_seen: u64,
    online_players: u32,
    shop_enabled: bool,
    top_products: Vec<TopProduct>,
    recent_orders: Vec<OrderView>,
    audit: Vec<AuditEntry>,
}

async fn scalar_u64(state: &AppState, sql: &str) -> Result<u64, ApiError> {
    let pool = shop::characters_pool(state)?;
    let row: Option<(i64,)> = sqlx::query_as(sql)
        .fetch_optional(pool)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo calcular la métrica: {error}")))?;
    Ok(row.map(|value| value.0.max(0) as u64).unwrap_or(0))
}

pub(crate) async fn dashboard(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<DashboardResponse>, ApiError> {
    require_admin_http(&state, &headers).await?;
    let pool = shop::characters_pool(&state)?;
    let settings = load_settings(&state).await?;
    let bridge = bridge_status(&state).await?;
    let catalog_total =
        scalar_u64(&state, "SELECT CAST(COUNT(*) AS SIGNED) FROM shop_items").await?;
    let catalog_enabled = scalar_u64(
        &state,
        "SELECT CAST(COUNT(*) AS SIGNED) FROM shop_items WHERE enabled = 1",
    )
    .await?;
    let orders_pending = scalar_u64(
        &state,
        "SELECT CAST(COUNT(*) AS SIGNED) FROM shop_orders WHERE status IN ('pending','processing')",
    )
    .await?;
    let orders_failed = scalar_u64(
        &state,
        "SELECT CAST(COUNT(*) AS SIGNED) FROM shop_orders WHERE status = 'failed'",
    )
    .await?;
    let orders_completed = scalar_u64(
        &state,
        "SELECT CAST(COUNT(*) AS SIGNED) FROM shop_orders WHERE status = 'completed'",
    )
    .await?;
    let revenue_copper = scalar_u64(
        &state,
        "SELECT CAST(COALESCE(SUM(CASE WHEN currency = 'gold' THEN price_copper ELSE 0 END), 0) AS SIGNED) FROM shop_orders WHERE status = 'completed'",
    )
    .await?;
    let revenue_foc_centi = scalar_u64(
        &state,
        "SELECT CAST(COALESCE(SUM(CASE WHEN currency = 'foc' THEN price_foc_centi ELSE 0 END), 0) AS SIGNED) FROM shop_orders WHERE status = 'completed'",
    )
    .await?;
    let top_products: Vec<TopProduct> = sqlx::query_as::<_, (String, String, i64, i64, i64)>(
        "SELECT sku, item_name, CAST(COUNT(*) AS SIGNED), CAST(COALESCE(SUM(CASE WHEN currency = 'gold' THEN price_copper ELSE 0 END), 0) AS SIGNED), CAST(COALESCE(SUM(CASE WHEN currency = 'foc' THEN price_foc_centi ELSE 0 END), 0) AS SIGNED) FROM shop_orders WHERE status = 'completed' GROUP BY sku, item_name ORDER BY COUNT(*) DESC LIMIT 5",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| {
        ApiError::internal(format!(
            "No se pudieron calcular los más vendidos: {error}"
        ))
    })?
    .into_iter()
    .map(|(sku, item_name, sold, revenue_copper, revenue_foc_centi)| TopProduct {
        sku,
        item_name,
        sold: sold.max(0) as u64,
        revenue_copper: revenue_copper.max(0) as u64,
        revenue_foc: crate::foc::centi_to_foc(revenue_foc_centi.max(0)),
    })
    .collect();
    let mut recent_orders = shop::admin_orders(&state).await?;
    recent_orders.truncate(12);
    let audit = sqlx::query_as::<_, AuditEntry>(
        "SELECT id, account_id, action, target, detail, DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at FROM shop_admin_audit ORDER BY id DESC LIMIT 20",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar la auditoría: {error}")))?;
    Ok(Json(DashboardResponse {
        catalog_total,
        catalog_enabled,
        orders_pending,
        orders_failed,
        orders_completed,
        revenue_copper,
        revenue_foc: crate::foc::centi_to_foc(revenue_foc_centi as i64),
        bridge_online: bridge.online,
        bridge_last_seen: bridge.last_seen,
        online_players: bridge.online_players,
        shop_enabled: settings.enabled != 0,
        top_products,
        recent_orders,
        audit,
    }))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SettingsView {
    enabled: bool,
    mail_subject: String,
    mail_body: String,
}

impl From<&shop::ShopSettings> for SettingsView {
    fn from(value: &shop::ShopSettings) -> Self {
        Self {
            enabled: value.enabled != 0,
            mail_subject: value.mail_subject.clone(),
            mail_body: value.mail_body.clone(),
        }
    }
}

pub(crate) async fn get_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<SettingsView>, ApiError> {
    require_admin_http(&state, &headers).await?;
    let settings = load_settings(&state).await?;
    Ok(Json(SettingsView::from(&settings)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SettingsEdit {
    enabled: bool,
    mail_subject: String,
    mail_body: String,
}

pub(crate) async fn save_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<SettingsEdit>,
) -> Result<Json<SettingsView>, ApiError> {
    let actor = require_admin_http(&state, &headers).await?;
    let subject = payload.mail_subject.trim();
    let body = payload.mail_body.trim();
    if subject.is_empty() || subject.chars().count() > 128 {
        return Err(ApiError::bad_request(
            "El asunto del correo debe tener entre 1 y 128 caracteres.",
        ));
    }
    if body.is_empty() || body.chars().count() > 500 {
        return Err(ApiError::bad_request(
            "El cuerpo del correo debe tener entre 1 y 500 caracteres.",
        ));
    }
    let pool = shop::characters_pool(&state)?;
    sqlx::query("INSERT INTO shop_settings (id, enabled, mail_subject, mail_body, updated_by) VALUES (1, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE enabled=VALUES(enabled), mail_subject=VALUES(mail_subject), mail_body=VALUES(mail_body), updated_by=VALUES(updated_by)")
        .bind(payload.enabled)
        .bind(subject)
        .bind(body)
        .bind(actor)
        .execute(pool)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo guardar la configuración: {error}")))?;
    write_audit(
        &state,
        actor,
        "settings.save",
        None,
        Some(if payload.enabled {
            "tienda activa"
        } else {
            "tienda en mantenimiento"
        }),
    )
    .await?;
    let settings = load_settings(&state).await?;
    Ok(Json(SettingsView::from(&settings)))
}

#[derive(FromRow)]
struct AdminOrderRow {
    status: String,
    account_id: u32,
    currency: String,
    price_foc_centi: i64,
}

pub(crate) async fn retry_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<u64>,
) -> Result<Json<OrderActionResponse>, ApiError> {
    let actor = require_admin_http(&state, &headers).await?;
    let pool = shop::characters_pool(&state)?;
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo iniciar el reintento: {error}")))?;
    // Bloquea la fila hasta el COMMIT: el puente Lua tampoco puede reclamarla mientras tanto.
    let order = sqlx::query_as::<_, AdminOrderRow>(
        "SELECT status, account_id, currency, CAST(price_foc_centi AS SIGNED) AS price_foc_centi FROM shop_orders WHERE id = ? LIMIT 1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar el pedido: {error}")))?
    .ok_or_else(|| ApiError::not_found("Pedido no encontrado."))?;
    if order.status != "failed" {
        return Err(ApiError::bad_request(
            "Solo se pueden reintentar pedidos fallidos.",
        ));
    }
    if order.currency == "foc" && order.price_foc_centi > 0 {
        let reserved = sqlx::query(
            "UPDATE economy_wallets SET foc_balance_centi = foc_balance_centi - ?, foc_reserved_centi = foc_reserved_centi + ? WHERE account_id = ? AND foc_balance_centi >= ?",
        )
        .bind(order.price_foc_centi)
        .bind(order.price_foc_centi)
        .bind(order.account_id)
        .bind(order.price_foc_centi)
        .execute(&mut *transaction)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo reservar el saldo FOC: {error}")))?;
        if reserved.rows_affected() == 0 {
            return Err(ApiError::bad_request(format!(
                "No hay saldo FOC suficiente para reintentar el pedido: se necesitan {} FOC.",
                crate::foc::format_centi(order.price_foc_centi)
            )));
        }
    }
    let updated = sqlx::query("UPDATE shop_orders SET status = 'pending', error = NULL, processed_at = NULL, attempts = attempts + 1 WHERE id = ? AND status = 'failed'")
        .bind(id)
        .execute(&mut *transaction)
        .await;
    let updated = match updated {
        Ok(result) => result,
        Err(error) if shop::is_unique_violation(&error) => {
            return Err(ApiError::conflict(
                "Ya hay otro pedido activo para ese personaje y artículo.",
            ));
        }
        Err(error) => {
            return Err(ApiError::internal(format!(
                "No se pudo reintentar el pedido: {error}"
            )));
        }
    };
    if updated.rows_affected() == 0 {
        return Err(ApiError::conflict(
            "El pedido cambió de estado mientras se reintentaba.",
        ));
    }
    transaction.commit().await.map_err(|error| {
        ApiError::internal(format!("No se pudo confirmar el reintento: {error}"))
    })?;
    write_audit(&state, actor, "order.retry", Some(&format!("#{id}")), None).await?;
    Ok(Json(OrderActionResponse {
        ok: true,
        message: format!("Pedido #{id} reenviado al puente de la tienda."),
    }))
}

pub(crate) async fn cancel_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<u64>,
) -> Result<Json<OrderActionResponse>, ApiError> {
    let actor = require_admin_http(&state, &headers).await?;
    let pool = shop::characters_pool(&state)?;
    let mut transaction = pool.begin().await.map_err(|error| {
        ApiError::internal(format!("No se pudo iniciar la cancelación: {error}"))
    })?;
    // El puente reclama el pedido con UPDATE condicional; el bloqueo FOR UPDATE
    // decide de forma atómica entre cancelar aquí o dejar que lo procese el juego.
    let order = sqlx::query_as::<_, AdminOrderRow>(
        "SELECT status, account_id, currency, CAST(price_foc_centi AS SIGNED) AS price_foc_centi FROM shop_orders WHERE id = ? LIMIT 1 FOR UPDATE",
    )
    .bind(id)
    .fetch_optional(&mut *transaction)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar el pedido: {error}")))?
    .ok_or_else(|| ApiError::not_found("Pedido no encontrado."))?;
    if order.status == "processing" {
        return Err(ApiError::conflict(
            "El puente de la tienda ya está procesando este pedido; espera a que termine.",
        ));
    }
    if order.status != "pending" {
        return Err(ApiError::bad_request(
            "Solo se pueden cancelar pedidos pendientes.",
        ));
    }
    let updated = sqlx::query("UPDATE shop_orders SET status = 'failed', error = 'Cancelado por administrador.', processed_at = NOW() WHERE id = ? AND status = 'pending'")
        .bind(id)
        .execute(&mut *transaction)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo cancelar el pedido: {error}")))?;
    if updated.rows_affected() == 0 {
        return Err(ApiError::conflict(
            "El pedido ya no está pendiente; no se canceló.",
        ));
    }
    if order.currency == "foc" && order.price_foc_centi > 0 {
        let released = sqlx::query(
            "UPDATE economy_wallets SET foc_reserved_centi = foc_reserved_centi - ?, foc_balance_centi = foc_balance_centi + ? WHERE account_id = ? AND foc_reserved_centi >= ?",
        )
        .bind(order.price_foc_centi)
        .bind(order.price_foc_centi)
        .bind(order.account_id)
        .bind(order.price_foc_centi)
        .execute(&mut *transaction)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo devolver la reserva FOC: {error}")))?;
        if released.rows_affected() == 0 {
            return Err(ApiError::internal(
                "No se pudo devolver la reserva FOC; el pedido no se canceló.",
            ));
        }
    }
    transaction.commit().await.map_err(|error| {
        ApiError::internal(format!("No se pudo confirmar la cancelación: {error}"))
    })?;
    write_audit(&state, actor, "order.cancel", Some(&format!("#{id}")), None).await?;
    Ok(Json(OrderActionResponse {
        ok: true,
        message: if order.currency == "foc" && order.price_foc_centi > 0 {
            format!(
                "Pedido #{id} cancelado. Se devolvieron {} FOC.",
                crate::foc::format_centi(order.price_foc_centi)
            )
        } else {
            format!("Pedido #{id} cancelado.")
        },
    }))
}

pub(crate) async fn delete_catalog_item(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(sku): AxumPath<String>,
) -> Result<Json<OrderActionResponse>, ApiError> {
    let actor = require_admin_http(&state, &headers).await?;
    let pool = shop::characters_pool(&state)?;
    let used: Option<(i64,)> =
        sqlx::query_as("SELECT CAST(COUNT(*) AS SIGNED) FROM shop_orders WHERE sku = ? LIMIT 1")
            .bind(&sku)
            .fetch_optional(pool)
            .await
            .map_err(|error| {
                ApiError::internal(format!(
                    "No se pudo comprobar el historial del producto: {error}"
                ))
            })?;
    if used.map(|value| value.0).unwrap_or(0) > 0 {
        return Err(ApiError::conflict(
            "El producto tiene pedidos asociados. Desactívalo o archívalo para conservar el historial.",
        ));
    }
    let result = sqlx::query("DELETE FROM shop_items WHERE sku = ?")
        .bind(&sku)
        .execute(pool)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo eliminar el producto: {error}")))?;
    if result.rows_affected() == 0 {
        return Err(ApiError::not_found("Producto no encontrado."));
    }
    write_audit(&state, actor, "catalog.delete", Some(&sku), None).await?;
    Ok(Json(OrderActionResponse {
        ok: true,
        message: format!("Producto {sku} eliminado."),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct BulkEdit {
    skus: Vec<String>,
    enabled: bool,
}

pub(crate) async fn bulk_catalog(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<BulkEdit>,
) -> Result<Json<OrderActionResponse>, ApiError> {
    let actor = require_admin_http(&state, &headers).await?;
    if payload.skus.is_empty() || payload.skus.len() > 500 {
        return Err(ApiError::bad_request("Selecciona entre 1 y 500 productos."));
    }
    let pool = shop::characters_pool(&state)?;
    let mut changed = 0_u64;
    for sku in &payload.skus {
        let result = sqlx::query("UPDATE shop_items SET enabled = ? WHERE sku = ?")
            .bind(payload.enabled)
            .bind(sku)
            .execute(pool)
            .await
            .map_err(|error| {
                ApiError::internal(format!("No se pudo actualizar el producto {sku}: {error}"))
            })?;
        changed += result.rows_affected();
    }
    write_audit(
        &state,
        actor,
        "catalog.bulk",
        None,
        Some(&format!(
            "{} productos -> {}",
            changed,
            if payload.enabled {
                "activo"
            } else {
                "inactivo"
            }
        )),
    )
    .await?;
    Ok(Json(OrderActionResponse {
        ok: true,
        message: format!("{changed} productos actualizados."),
    }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RenameCategory {
    from: String,
    to: String,
}

pub(crate) async fn rename_category(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<RenameCategory>,
) -> Result<Json<OrderActionResponse>, ApiError> {
    let actor = require_admin_http(&state, &headers).await?;
    let from = payload.from.trim();
    let to = payload.to.trim();
    if from.is_empty() || to.is_empty() || to.chars().count() > 64 {
        return Err(ApiError::bad_request(
            "Indica una categoría de origen y un destino de hasta 64 caracteres.",
        ));
    }
    let pool = shop::characters_pool(&state)?;
    let result = sqlx::query("UPDATE shop_items SET category = ? WHERE category = ?")
        .bind(to)
        .bind(from)
        .execute(pool)
        .await
        .map_err(|error| {
            ApiError::internal(format!("No se pudo renombrar la categoría: {error}"))
        })?;
    write_audit(
        &state,
        actor,
        "category.rename",
        Some(from),
        Some(&format!("{from} -> {to}")),
    )
    .await?;
    Ok(Json(OrderActionResponse {
        ok: true,
        message: format!("{} productos movidos a {to}.", result.rows_affected()),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn totp_matches_rfc_6238_vector() {
        // RFC 6238 Apéndice B: secreto ASCII "12345678901234567890", T=59 → 94287082.
        let secret = BASE32_NOPAD
            .decode(b"GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ")
            .unwrap();
        assert_eq!(totp_for_counter(&secret, 1), 287082);
    }

    #[test]
    fn totp_rejects_wrong_code_and_wrong_secret() {
        let secret = BASE32_NOPAD.encode(&[7_u8; 20]);
        assert!(
            !verify_totp(&secret, "000000")
                || totp_for_counter(&[7_u8; 20], now_seconds() / 30) == 0
        );
        assert!(!verify_totp("not-a-valid-secret", "123456"));
    }

    #[test]
    fn admin_secret_roundtrips_with_aes_gcm() {
        let key = [0x42_u8; 32];
        let (encrypted, nonce) = encrypt_secret(&key, "JBSWY3DPEHPK3PXP").unwrap();
        assert_ne!(encrypted, b"JBSWY3DPEHPK3PXP");
        assert_eq!(
            decrypt_secret(&key, &encrypted, &nonce).unwrap(),
            "JBSWY3DPEHPK3PXP"
        );
        assert!(decrypt_secret(&[0x43_u8; 32], &encrypted, &nonce).is_err());
    }
}
