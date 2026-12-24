use axum::{
    extract::State,
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use base64::Engine as _;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, MySqlPool};
use tracing::{error, info};

use super::{session_account, ApiError, AppState};

const ICON_MAX_BYTES: usize = 512 * 1024;

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EconomySettings {
    enabled: bool,
    name: String,
    buy_rate_copper: u64,
    sell_rate_copper: u64,
    min_foc: u64,
    max_foc_per_op: u64,
    icon_version: u32,
}

#[derive(FromRow)]
struct EconomySettingsRow {
    enabled: bool,
    name: String,
    buy_rate_copper: i64,
    sell_rate_copper: i64,
    min_foc: i64,
    max_foc_per_op: i64,
    icon_version: i64,
}

#[derive(FromRow)]
struct WalletRow {
    foc_balance: i64,
    foc_reserved: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EconomyOperation {
    id: u64,
    character_guid: u32,
    kind: String,
    amount_foc: u64,
    amount_copper: u64,
    status: String,
    error: Option<String>,
    created_at: u64,
    processed_at: Option<u64>,
}

#[derive(FromRow, Serialize)]
#[serde(rename_all = "camelCase")]
struct LedgerRow {
    id: i64,
    character_guid: i64,
    kind: String,
    foc_delta: i64,
    gold_delta: i64,
    created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LedgerEntry {
    id: u64,
    character_guid: u32,
    kind: String,
    foc_delta: i64,
    gold_delta: i64,
    created_at: u64,
}

#[derive(FromRow)]
struct OperationRow {
    id: i64,
    character_guid: i64,
    kind: String,
    amount_foc: i64,
    amount_copper: i64,
    status: String,
    error: Option<String>,
    created_at: i64,
    processed_at: Option<i64>,
}

pub async fn ensure_tables(pool: &MySqlPool) -> Result<(), sqlx::Error> {
    for statement in [
        "CREATE TABLE IF NOT EXISTS economy_settings (id TINYINT UNSIGNED NOT NULL PRIMARY KEY, enabled TINYINT(1) NOT NULL DEFAULT 1, name VARCHAR(48) NOT NULL DEFAULT 'FOC', buy_rate_copper BIGINT UNSIGNED NOT NULL DEFAULT 10000, sell_rate_copper BIGINT UNSIGNED NOT NULL DEFAULT 9000, min_foc BIGINT UNSIGNED NOT NULL DEFAULT 1, max_foc_per_op BIGINT UNSIGNED NOT NULL DEFAULT 100000, icon_version INT UNSIGNED NOT NULL DEFAULT 0, updated_by INT UNSIGNED NULL, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "INSERT IGNORE INTO economy_settings (id, enabled, name, buy_rate_copper, sell_rate_copper, min_foc, max_foc_per_op) VALUES (1, 1, 'FOC', 10000, 9000, 1, 100000)",
        "CREATE TABLE IF NOT EXISTS economy_wallets (account_id INT UNSIGNED NOT NULL PRIMARY KEY, foc_balance BIGINT UNSIGNED NOT NULL DEFAULT 0, foc_reserved BIGINT UNSIGNED NOT NULL DEFAULT 0, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS economy_operations (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, account_id INT UNSIGNED NOT NULL, character_guid INT UNSIGNED NOT NULL, kind VARCHAR(32) NOT NULL, amount_foc BIGINT UNSIGNED NOT NULL, amount_copper BIGINT UNSIGNED NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'pending', error VARCHAR(255) NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, processed_at TIMESTAMP NULL, KEY idx_economy_operations_status (status, id), KEY idx_economy_operations_account (account_id, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS economy_ledger (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, account_id INT UNSIGNED NOT NULL, character_guid INT UNSIGNED NOT NULL, kind VARCHAR(32) NOT NULL, foc_delta BIGINT NOT NULL, gold_delta BIGINT NOT NULL, ref_id BIGINT UNSIGNED NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_economy_ledger_account (account_id, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    ] {
        sqlx::query(statement).execute(pool).await?;
    }
    Ok(())
}

async fn load_settings(pool: &MySqlPool) -> Result<EconomySettings, ApiError> {
    let row = sqlx::query_as::<_, EconomySettingsRow>(
        "SELECT enabled, name, CAST(buy_rate_copper AS SIGNED) AS buy_rate_copper, CAST(sell_rate_copper AS SIGNED) AS sell_rate_copper, CAST(min_foc AS SIGNED) AS min_foc, CAST(max_foc_per_op AS SIGNED) AS max_foc_per_op, CAST(icon_version AS SIGNED) AS icon_version FROM economy_settings WHERE id = 1",
    )
    .fetch_one(pool)
    .await
    .map_err(|err| {
        error!("economy settings load error: {err}");
        ApiError::internal("La economía FOC no está configurada en el servidor.")
    })?;
    Ok(EconomySettings {
        enabled: row.enabled,
        name: row.name,
        buy_rate_copper: row.buy_rate_copper.max(0) as u64,
        sell_rate_copper: row.sell_rate_copper.max(0) as u64,
        min_foc: row.min_foc.max(0) as u64,
        max_foc_per_op: row.max_foc_per_op.max(0) as u64,
        icon_version: row.icon_version.max(0) as u32,
    })
}

fn icon_path(state: &AppState) -> std::path::PathBuf {
    state.data_dir.join("economy").join("icon.png")
}

pub(crate) async fn overview(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let settings = load_settings(pool).await?;
    let wallet = sqlx::query_as::<_, WalletRow>(
        "SELECT CAST(foc_balance AS SIGNED) AS foc_balance, CAST(foc_reserved AS SIGNED) AS foc_reserved FROM economy_wallets WHERE account_id = ? LIMIT 1",
    )
    .bind(account.id)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("economy wallet load error: {err}");
        ApiError::internal("No se pudo consultar la cartera FOC.")
    })?;
    let operation_rows = sqlx::query_as::<_, OperationRow>(
        "SELECT CAST(id AS SIGNED) AS id, CAST(character_guid AS SIGNED) AS character_guid, kind, CAST(amount_foc AS SIGNED) AS amount_foc, CAST(amount_copper AS SIGNED) AS amount_copper, status, error, CAST(UNIX_TIMESTAMP(created_at) AS SIGNED) AS created_at, CAST(UNIX_TIMESTAMP(processed_at) AS SIGNED) AS processed_at FROM economy_operations WHERE account_id = ? ORDER BY id DESC LIMIT 15",
    )
    .bind(account.id)
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("economy operations load error: {err}");
        ApiError::internal("No se pudo consultar el historial de operaciones.")
    })?;
    let operations: Vec<EconomyOperation> = operation_rows
        .into_iter()
        .map(|row| EconomyOperation {
            id: row.id.max(0) as u64,
            character_guid: row.character_guid.max(0) as u32,
            kind: row.kind,
            amount_foc: row.amount_foc.max(0) as u64,
            amount_copper: row.amount_copper.max(0) as u64,
            status: row.status,
            error: row.error,
            created_at: row.created_at.max(0) as u64,
            processed_at: row.processed_at.map(|value| value.max(0) as u64),
        })
        .collect();
    let ledger_rows = sqlx::query_as::<_, LedgerRow>(
        "SELECT CAST(id AS SIGNED) AS id, CAST(character_guid AS SIGNED) AS character_guid, kind, CAST(foc_delta AS SIGNED) AS foc_delta, CAST(gold_delta AS SIGNED) AS gold_delta, CAST(UNIX_TIMESTAMP(created_at) AS SIGNED) AS created_at FROM economy_ledger WHERE account_id = ? ORDER BY id DESC LIMIT 20",
    )
    .bind(account.id)
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("economy ledger load error: {err}");
        ApiError::internal("No se pudo consultar el libro mayor.")
    })?;
    let ledger: Vec<LedgerEntry> = ledger_rows
        .into_iter()
        .map(|row| LedgerEntry {
            id: row.id.max(0) as u64,
            character_guid: row.character_guid.max(0) as u32,
            kind: row.kind,
            foc_delta: row.foc_delta,
            gold_delta: row.gold_delta,
            created_at: row.created_at.max(0) as u64,
        })
        .collect();
    let icon_exists = tokio::fs::metadata(icon_path(&state))
        .await
        .map(|meta| meta.is_file())
        .unwrap_or(false);
    Ok(Json(serde_json::json!({
        "settings": settings,
        "wallet": {
            "focBalance": wallet.as_ref().map(|row| row.foc_balance.max(0) as u64).unwrap_or(0),
            "focReserved": wallet.as_ref().map(|row| row.foc_reserved.max(0) as u64).unwrap_or(0),
        },
        "iconUrl": if icon_exists { Some(format!("/api/v1/economy/icon?v={}", settings.icon_version)) } else { None },
        "operations": operations,
        "ledger": ledger,
    })))
}

/// Saldo FOC ligero para la topbar del launcher.
pub(crate) async fn wallet(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let settings = load_settings(pool).await?;
    let wallet = sqlx::query_as::<_, WalletRow>(
        "SELECT CAST(foc_balance AS SIGNED) AS foc_balance, CAST(foc_reserved AS SIGNED) AS foc_reserved FROM economy_wallets WHERE account_id = ? LIMIT 1",
    )
    .bind(account.id)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("economy wallet load error: {err}");
        ApiError::internal("No se pudo consultar la cartera FOC.")
    })?;
    let icon_exists = tokio::fs::metadata(icon_path(&state))
        .await
        .map(|meta| meta.is_file())
        .unwrap_or(false);
    Ok(Json(serde_json::json!({
        "name": settings.name,
        "balance": wallet.as_ref().map(|row| row.foc_balance.max(0) as u64).unwrap_or(0),
        "reserved": wallet.as_ref().map(|row| row.foc_reserved.max(0) as u64).unwrap_or(0),
        "enabled": settings.enabled,
        "iconUrl": if icon_exists { Some(format!("/api/v1/economy/icon?v={}", settings.icon_version)) } else { None },
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExchangeRequest {
    character_guid: u32,
    direction: String,
    foc_amount: u64,
}

pub(crate) async fn exchange(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ExchangeRequest>,
) -> Result<Json<EconomyOperation>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let settings = load_settings(pool).await?;
    if !settings.enabled {
        return Err(ApiError::bad_request(
            "El intercambio de FOC está desactivado temporalmente.",
        ));
    }
    let amount = payload.foc_amount;
    if amount < settings.min_foc || amount > settings.max_foc_per_op {
        return Err(ApiError::bad_request(format!(
            "La cantidad debe estar entre {} y {} FOC.",
            settings.min_foc, settings.max_foc_per_op
        )));
    }
    let owned: Option<(u32,)> =
        sqlx::query_as("SELECT guid FROM characters WHERE guid = ? AND account = ? LIMIT 1")
            .bind(payload.character_guid)
            .bind(account.id)
            .fetch_optional(pool)
            .await
            .map_err(|err| {
                error!("economy character lookup error: {err}");
                ApiError::internal("No se pudo comprobar el personaje.")
            })?;
    if owned.is_none() {
        return Err(ApiError::forbidden(
            "El personaje no pertenece a tu cuenta.",
        ));
    }
    let is_buy = match payload.direction.as_str() {
        "gold_to_foc" => true,
        "foc_to_gold" => false,
        _ => return Err(ApiError::bad_request("Dirección de intercambio no válida.")),
    };
    let copper = amount
        .checked_mul(if is_buy {
            settings.buy_rate_copper
        } else {
            settings.sell_rate_copper
        })
        .filter(|value| *value > 0 && *value <= i64::MAX as u64 / 2)
        .ok_or_else(|| {
            ApiError::bad_request("La cantidad produce un importe de oro fuera de rango.")
        })?;
    let kind = if is_buy {
        "exchange_gold_to_foc"
    } else {
        "exchange_foc_to_gold"
    };

    if !is_buy {
        let mut transaction = pool
            .begin()
            .await
            .map_err(|err| ApiError::internal(format!("No se pudo iniciar la operación: {err}")))?;
        sqlx::query("INSERT IGNORE INTO economy_wallets (account_id) VALUES (?)")
            .bind(account.id)
            .execute(&mut *transaction)
            .await
            .map_err(|err| ApiError::internal(format!("No se pudo preparar la cartera: {err}")))?;
        let reserved = sqlx::query(
            "UPDATE economy_wallets SET foc_balance = foc_balance - ?, foc_reserved = foc_reserved + ? WHERE account_id = ? AND foc_balance >= ?",
        )
        .bind(amount)
        .bind(amount)
        .bind(account.id)
        .bind(amount)
        .execute(&mut *transaction)
        .await
        .map_err(|err| ApiError::internal(format!("No se pudo reservar los FOC: {err}")))?;
        if reserved.rows_affected() == 0 {
            return Err(ApiError::bad_request("No tienes saldo FOC suficiente."));
        }
        let result = sqlx::query(
            "INSERT INTO economy_operations (account_id, character_guid, kind, amount_foc, amount_copper, status) VALUES (?, ?, ?, ?, ?, 'pending')",
        )
        .bind(account.id)
        .bind(payload.character_guid)
        .bind(kind)
        .bind(amount)
        .bind(copper)
        .execute(&mut *transaction)
        .await
        .map_err(|err| ApiError::internal(format!("No se pudo crear la operación: {err}")))?;
        let id = result.last_insert_id();
        transaction.commit().await.map_err(|err| {
            ApiError::internal(format!("No se pudo confirmar la operación: {err}"))
        })?;
        info!(
            "FOC→oro solicitado por cuenta {}: {} FOC por {} de cobre (op #{id})",
            account.id, amount, copper
        );
        return Ok(Json(EconomyOperation {
            id,
            character_guid: payload.character_guid,
            kind: kind.to_string(),
            amount_foc: amount,
            amount_copper: copper,
            status: "pending".to_string(),
            error: None,
            created_at: super::now_seconds(),
            processed_at: None,
        }));
    }

    let result = sqlx::query(
        "INSERT INTO economy_operations (account_id, character_guid, kind, amount_foc, amount_copper, status) VALUES (?, ?, ?, ?, ?, 'pending')",
    )
    .bind(account.id)
    .bind(payload.character_guid)
    .bind(kind)
    .bind(amount)
    .bind(copper)
    .execute(pool)
    .await
    .map_err(|err| ApiError::internal(format!("No se pudo crear la operación: {err}")))?;
    let id = result.last_insert_id();
    info!(
        "Oro→FOC solicitado por cuenta {}: {} FOC por {} de cobre (op #{id})",
        account.id, amount, copper
    );
    Ok(Json(EconomyOperation {
        id,
        character_guid: payload.character_guid,
        kind: kind.to_string(),
        amount_foc: amount,
        amount_copper: copper,
        status: "pending".to_string(),
        error: None,
        created_at: super::now_seconds(),
        processed_at: None,
    }))
}

pub(crate) async fn get_icon(State(state): State<AppState>) -> Response {
    match tokio::fs::read(icon_path(&state)).await {
        Ok(bytes) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, "image/png"),
                (header::CACHE_CONTROL, "public, max-age=300"),
            ],
            bytes,
        )
            .into_response(),
        Err(_) => (
            StatusCode::NOT_FOUND,
            [(header::CONTENT_TYPE, "text/plain")],
            "Sin icono personalizado",
        )
            .into_response(),
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SettingsEdit {
    enabled: bool,
    name: String,
    buy_rate_copper: u64,
    sell_rate_copper: u64,
    min_foc: u64,
    max_foc_per_op: u64,
}

pub(crate) async fn admin_get_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<EconomySettings>, ApiError> {
    super::admin::require_admin_http(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    Ok(Json(load_settings(pool).await?))
}

pub(crate) async fn admin_save_settings(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<SettingsEdit>,
) -> Result<Json<EconomySettings>, ApiError> {
    let actor = super::admin::require_admin_http(&state, &headers).await?;
    let name = payload.name.trim();
    if name.is_empty() || name.chars().count() > 12 {
        return Err(ApiError::bad_request(
            "El nombre de la moneda debe tener entre 1 y 12 caracteres.",
        ));
    }
    if payload.buy_rate_copper == 0 || payload.sell_rate_copper == 0 {
        return Err(ApiError::bad_request(
            "Las tasas de cambio deben ser mayores que cero.",
        ));
    }
    if payload.buy_rate_copper > 1_000_000_000_000 || payload.sell_rate_copper > 1_000_000_000_000 {
        return Err(ApiError::bad_request(
            "La tasa de cambio es demasiado alta.",
        ));
    }
    if payload.sell_rate_copper > payload.buy_rate_copper {
        return Err(ApiError::bad_request(
            "La tasa de compra de FOC no puede ser inferior a la de venta (evitaría arbitraje).",
        ));
    }
    if payload.min_foc == 0
        || payload.max_foc_per_op < payload.min_foc
        || payload.max_foc_per_op > 1_000_000_000
    {
        return Err(ApiError::bad_request(
            "Los límites por operación no son válidos.",
        ));
    }
    let pool = super::shop::characters_pool(&state)?;
    sqlx::query(
        "UPDATE economy_settings SET enabled = ?, name = ?, buy_rate_copper = ?, sell_rate_copper = ?, min_foc = ?, max_foc_per_op = ?, updated_by = ? WHERE id = 1",
    )
    .bind(payload.enabled)
    .bind(name)
    .bind(payload.buy_rate_copper)
    .bind(payload.sell_rate_copper)
    .bind(payload.min_foc)
    .bind(payload.max_foc_per_op)
    .bind(actor)
    .execute(pool)
    .await
    .map_err(|err| ApiError::internal(format!("No se pudo guardar la configuración FOC: {err}")))?;
    super::shop::write_audit(&state, actor, "economy.settings", None, Some(name)).await?;
    Ok(Json(load_settings(pool).await?))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IconUpload {
    png_base64: String,
}

pub(crate) async fn admin_upload_icon(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<IconUpload>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let actor = super::admin::require_admin_http(&state, &headers).await?;
    let encoded = payload.png_base64.trim();
    let encoded = encoded
        .strip_prefix("data:image/png;base64,")
        .unwrap_or(encoded);
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .map_err(|_| ApiError::bad_request("El icono no es una imagen base64 válida."))?;
    if bytes.len() < 8 || bytes.len() > ICON_MAX_BYTES || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
        return Err(ApiError::bad_request(
            "El icono debe ser un PNG válido de menos de 512 KB.",
        ));
    }
    let directory = state.data_dir.join("economy");
    tokio::fs::create_dir_all(&directory).await.map_err(|err| {
        ApiError::internal(format!("No se pudo preparar la carpeta del icono: {err}"))
    })?;
    tokio::fs::write(directory.join("icon.png"), &bytes)
        .await
        .map_err(|err| ApiError::internal(format!("No se pudo guardar el icono: {err}")))?;
    let version: (i64,) = sqlx::query_as(
        "SELECT CAST(icon_version + 1000 AS SIGNED) FROM economy_settings WHERE id = 1",
    )
    .fetch_one(super::shop::characters_pool(&state)?)
    .await
    .map_err(|err| {
        ApiError::internal(format!("No se pudo actualizar la versión del icono: {err}"))
    })?;
    sqlx::query("UPDATE economy_settings SET icon_version = ?, updated_by = ? WHERE id = 1")
        .bind(version.0 + 1)
        .bind(actor)
        .execute(super::shop::characters_pool(&state)?)
        .await
        .map_err(|err| {
            ApiError::internal(format!("No se pudo guardar la versión del icono: {err}"))
        })?;
    super::shop::write_audit(
        &state,
        actor,
        "economy.icon",
        None,
        Some("icono PNG actualizado"),
    )
    .await?;
    info!("Icono FOC actualizado ({} bytes)", bytes.len());
    Ok(Json(
        serde_json::json!({ "ok": true, "iconUrl": format!("/api/v1/economy/icon?v={}", version.0 + 1) }),
    ))
}
