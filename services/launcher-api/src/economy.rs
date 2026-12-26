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
    pub(crate) enabled: bool,
    pub(crate) name: String,
    pub(crate) buy_rate_copper: u64,
    pub(crate) sell_rate_copper: u64,
    #[serde(
        rename = "minFoc",
        serialize_with = "crate::foc::serialize_centi_as_foc"
    )]
    min_foc_centi: i64,
    #[serde(
        rename = "maxFocPerOp",
        serialize_with = "crate::foc::serialize_centi_as_foc"
    )]
    max_foc_per_op_centi: i64,
    icon_version: u32,
    vault_capacity: u32,
    item_transfer_fee_copper: u64,
    gold_send_fee_copper: u64,
}

#[derive(FromRow)]
struct EconomySettingsRow {
    enabled: bool,
    name: String,
    buy_rate_copper: i64,
    sell_rate_copper: i64,
    min_foc_centi: i64,
    max_foc_per_op_centi: i64,
    icon_version: i64,
    vault_capacity: i64,
    item_transfer_fee_copper: i64,
    gold_send_fee_copper: i64,
}

#[derive(FromRow)]
struct WalletRow {
    foc_balance_centi: i64,
    foc_reserved_centi: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EconomyOperation {
    id: u64,
    character_guid: u32,
    #[serde(rename = "targetGuid")]
    target_guid: Option<u32>,
    #[serde(rename = "itemGuid")]
    item_guid: Option<u64>,
    kind: String,
    #[serde(
        rename = "amountFoc",
        serialize_with = "crate::foc::serialize_centi_as_foc"
    )]
    amount_foc_centi: i64,
    amount_copper: u64,
    fee_copper: u64,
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
    foc_delta_centi: i64,
    gold_delta: i64,
    created_at: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LedgerEntry {
    id: u64,
    character_guid: u32,
    kind: String,
    #[serde(
        rename = "focDelta",
        serialize_with = "crate::foc::serialize_centi_as_foc"
    )]
    foc_delta_centi: i64,
    gold_delta: i64,
    created_at: u64,
}

#[derive(FromRow)]
struct OperationRow {
    id: i64,
    character_guid: i64,
    target_guid: Option<i64>,
    item_guid: Option<i64>,
    kind: String,
    amount_foc_centi: i64,
    amount_copper: i64,
    fee_copper: i64,
    status: String,
    error: Option<String>,
    created_at: i64,
    processed_at: Option<i64>,
}

pub async fn ensure_tables(pool: &MySqlPool) -> Result<(), sqlx::Error> {
    for statement in [
        "CREATE TABLE IF NOT EXISTS economy_settings (id TINYINT UNSIGNED NOT NULL PRIMARY KEY, enabled TINYINT(1) NOT NULL DEFAULT 1, name VARCHAR(48) NOT NULL DEFAULT 'FOC', buy_rate_copper BIGINT UNSIGNED NOT NULL DEFAULT 10000, sell_rate_copper BIGINT UNSIGNED NOT NULL DEFAULT 9000, min_foc_centi BIGINT UNSIGNED NOT NULL DEFAULT 100, max_foc_per_op_centi BIGINT UNSIGNED NOT NULL DEFAULT 10000000, icon_version INT UNSIGNED NOT NULL DEFAULT 0, updated_by INT UNSIGNED NULL, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "INSERT IGNORE INTO economy_settings (id, enabled, name, buy_rate_copper, sell_rate_copper, min_foc_centi, max_foc_per_op_centi) VALUES (1, 1, 'FOC', 10000, 9000, 100, 10000000)",
        "CREATE TABLE IF NOT EXISTS economy_wallets (account_id INT UNSIGNED NOT NULL PRIMARY KEY, foc_balance_centi BIGINT UNSIGNED NOT NULL DEFAULT 0, foc_reserved_centi BIGINT UNSIGNED NOT NULL DEFAULT 0, updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS economy_operations (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, account_id INT UNSIGNED NOT NULL, character_guid INT UNSIGNED NOT NULL, kind VARCHAR(32) NOT NULL, amount_foc_centi BIGINT UNSIGNED NOT NULL, amount_copper BIGINT UNSIGNED NOT NULL, status VARCHAR(16) NOT NULL DEFAULT 'pending', error VARCHAR(255) NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, processed_at TIMESTAMP NULL, KEY idx_economy_operations_status (status, id), KEY idx_economy_operations_account (account_id, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
        "CREATE TABLE IF NOT EXISTS economy_ledger (id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY, account_id INT UNSIGNED NOT NULL, character_guid INT UNSIGNED NOT NULL, kind VARCHAR(32) NOT NULL, foc_delta_centi BIGINT NOT NULL, gold_delta BIGINT NOT NULL, ref_id BIGINT UNSIGNED NULL, created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP, KEY idx_economy_ledger_account (account_id, id)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4",
    ] {
        sqlx::query(statement).execute(pool).await?;
    }
    Ok(())
}

pub(crate) async fn load_settings(pool: &MySqlPool) -> Result<EconomySettings, ApiError> {
    let row = sqlx::query_as::<_, EconomySettingsRow>(
        "SELECT enabled, name, CAST(buy_rate_copper AS SIGNED) AS buy_rate_copper, CAST(sell_rate_copper AS SIGNED) AS sell_rate_copper, CAST(min_foc_centi AS SIGNED) AS min_foc_centi, CAST(max_foc_per_op_centi AS SIGNED) AS max_foc_per_op_centi, CAST(icon_version AS SIGNED) AS icon_version, CAST(vault_capacity AS SIGNED) AS vault_capacity, CAST(item_transfer_fee_copper AS SIGNED) AS item_transfer_fee_copper, CAST(gold_send_fee_copper AS SIGNED) AS gold_send_fee_copper FROM economy_settings WHERE id = 1",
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
        min_foc_centi: row.min_foc_centi.max(0),
        max_foc_per_op_centi: row.max_foc_per_op_centi.max(0),
        icon_version: row.icon_version.max(0) as u32,
        vault_capacity: row.vault_capacity.max(0) as u32,
        item_transfer_fee_copper: row.item_transfer_fee_copper.max(0) as u64,
        gold_send_fee_copper: row.gold_send_fee_copper.max(0) as u64,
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
        "SELECT CAST(foc_balance_centi AS SIGNED) AS foc_balance_centi, CAST(foc_reserved_centi AS SIGNED) AS foc_reserved_centi FROM economy_wallets WHERE account_id = ? LIMIT 1",
    )
    .bind(account.id)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("economy wallet load error: {err}");
        ApiError::internal("No se pudo consultar la cartera FOC.")
    })?;
    let operation_rows = sqlx::query_as::<_, OperationRow>(
        "SELECT CAST(id AS SIGNED) AS id, CAST(character_guid AS SIGNED) AS character_guid, CAST(target_guid AS SIGNED) AS target_guid, CAST(item_guid AS SIGNED) AS item_guid, kind, CAST(amount_foc_centi AS SIGNED) AS amount_foc_centi, CAST(amount_copper AS SIGNED) AS amount_copper, CAST(fee_copper AS SIGNED) AS fee_copper, status, error, CAST(UNIX_TIMESTAMP(created_at) AS SIGNED) AS created_at, CAST(UNIX_TIMESTAMP(processed_at) AS SIGNED) AS processed_at FROM economy_operations WHERE account_id = ? ORDER BY id DESC LIMIT 15",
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
            target_guid: row.target_guid.map(|value| value.max(0) as u32),
            item_guid: row.item_guid.map(|value| value.max(0) as u64),
            kind: row.kind,
            amount_foc_centi: row.amount_foc_centi.max(0),
            amount_copper: row.amount_copper.max(0) as u64,
            fee_copper: row.fee_copper.max(0) as u64,
            status: row.status,
            error: row.error,
            created_at: row.created_at.max(0) as u64,
            processed_at: row.processed_at.map(|value| value.max(0) as u64),
        })
        .collect();
    let ledger_rows = sqlx::query_as::<_, LedgerRow>(
        "SELECT CAST(id AS SIGNED) AS id, CAST(character_guid AS SIGNED) AS character_guid, kind, CAST(foc_delta_centi AS SIGNED) AS foc_delta_centi, CAST(gold_delta AS SIGNED) AS gold_delta, CAST(UNIX_TIMESTAMP(created_at) AS SIGNED) AS created_at FROM economy_ledger WHERE account_id = ? ORDER BY id DESC LIMIT 20",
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
            foc_delta_centi: row.foc_delta_centi,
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
            "focBalance": crate::foc::centi_to_foc(wallet.as_ref().map(|row| row.foc_balance_centi.max(0)).unwrap_or(0)),
            "focReserved": crate::foc::centi_to_foc(wallet.as_ref().map(|row| row.foc_reserved_centi.max(0)).unwrap_or(0)),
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
        "SELECT CAST(foc_balance_centi AS SIGNED) AS foc_balance_centi, CAST(foc_reserved_centi AS SIGNED) AS foc_reserved_centi FROM economy_wallets WHERE account_id = ? LIMIT 1",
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
        "balance": crate::foc::centi_to_foc(wallet.as_ref().map(|row| row.foc_balance_centi.max(0)).unwrap_or(0)),
        "reserved": crate::foc::centi_to_foc(wallet.as_ref().map(|row| row.foc_reserved_centi.max(0)).unwrap_or(0)),
        "enabled": settings.enabled,
        "iconUrl": if icon_exists { Some(format!("/api/v1/economy/icon?v={}", settings.icon_version)) } else { None },
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExchangeRequest {
    character_guid: u32,
    direction: String,
    foc_amount: serde_json::Value,
    #[serde(default)]
    expected_copper: Option<u64>,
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
    let amount = crate::foc::parse_foc_centi(&payload.foc_amount)
        .map_err(|message| ApiError::bad_request(message))?;
    if amount <= 0 || amount < settings.min_foc_centi || amount > settings.max_foc_per_op_centi {
        return Err(ApiError::bad_request(format!(
            "La cantidad debe estar entre {} y {} FOC (máximo dos decimales).",
            crate::foc::format_centi(settings.min_foc_centi),
            crate::foc::format_centi(settings.max_foc_per_op_centi)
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
    let copper = crate::foc::copper_from_foc_centi(
        amount,
        if is_buy {
            settings.buy_rate_copper
        } else {
            settings.sell_rate_copper
        },
        is_buy,
    )
    .ok_or_else(|| {
        ApiError::bad_request("La cantidad produce un importe de oro fuera de rango.")
    })?;
    if copper <= 0 || copper as u64 > crate::foc::MAX_CHARACTER_MONEY {
        return Err(ApiError::bad_request(
            "La cantidad produce un importe de oro superior al máximo que puede manejar un personaje.",
        ));
    }
    if let Some(expected) = payload.expected_copper {
        if expected != copper as u64 {
            return Err(ApiError::conflict(
                "La tasa de cambio varió. Actualiza la cartera y vuelve a confirmar.",
            ));
        }
    }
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
            "UPDATE economy_wallets SET foc_balance_centi = foc_balance_centi - ?, foc_reserved_centi = foc_reserved_centi + ? WHERE account_id = ? AND foc_balance_centi >= ?",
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
            "INSERT INTO economy_operations (account_id, character_guid, kind, amount_foc_centi, amount_copper, status) VALUES (?, ?, ?, ?, ?, 'pending')",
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
            account.id,
            crate::foc::format_centi(amount),
            copper
        );
        return Ok(Json(EconomyOperation {
            id,
            character_guid: payload.character_guid,
            target_guid: None,
            item_guid: None,
            kind: kind.to_string(),
            amount_foc_centi: amount,
            amount_copper: copper.max(0) as u64,
            fee_copper: 0,
            status: "pending".to_string(),
            error: None,
            created_at: super::now_seconds(),
            processed_at: None,
        }));
    }

    let result = sqlx::query(
        "INSERT INTO economy_operations (account_id, character_guid, kind, amount_foc_centi, amount_copper, status) VALUES (?, ?, ?, ?, ?, 'pending')",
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
        account.id,
        crate::foc::format_centi(amount),
        copper
    );
    Ok(Json(EconomyOperation {
        id,
        character_guid: payload.character_guid,
        target_guid: None,
        item_guid: None,
        kind: kind.to_string(),
        amount_foc_centi: amount,
        amount_copper: copper.max(0) as u64,
        fee_copper: 0,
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

/* --------------------------- Fase 3: baúl y traspasos --------------------------- */

const MAX_GOLD_SEND_COPPER: u64 = 2_000_000_000;

fn operation_insert_error(error: sqlx::Error) -> ApiError {
    if super::shop::is_unique_violation(&error) {
        ApiError::conflict("Ese objeto ya tiene una operación en curso.")
    } else {
        ApiError::internal(format!("No se pudo crear la operación: {error}"))
    }
}

#[derive(FromRow)]
struct VaultRow {
    item_guid: i64,
    item_entry: u32,
    count: i64,
    stored_by_guid: u32,
    stored_at: i64,
}

async fn owned_character_id(pool: &MySqlPool, account_id: u32, guid: u32) -> Result<(), ApiError> {
    let row: Option<(u32,)> =
        sqlx::query_as("SELECT guid FROM characters WHERE guid = ? AND account = ? LIMIT 1")
            .bind(guid)
            .bind(account_id)
            .fetch_optional(pool)
            .await
            .map_err(|err| {
                error!("economy character lookup error: {err}");
                ApiError::internal("No se pudo comprobar el personaje.")
            })?;
    if row.is_none() {
        return Err(ApiError::forbidden(
            "El personaje no pertenece a tu cuenta.",
        ));
    }
    Ok(())
}

async fn target_character(pool: &MySqlPool, name: &str) -> Result<(u32, String), ApiError> {
    let trimmed = name.trim();
    if trimmed.is_empty() || trimmed.len() > 64 {
        return Err(ApiError::bad_request(
            "Escribe el nombre del personaje destinatario.",
        ));
    }
    sqlx::query_as::<_, (u32, String)>(
        "SELECT guid, CAST(name AS CHAR) AS name FROM characters WHERE name = ? LIMIT 1",
    )
    .bind(trimmed)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("economy recipient lookup error: {err}");
        ApiError::internal("No se pudo buscar el personaje destinatario.")
    })?
    .ok_or_else(|| ApiError::not_found("No existe ningún personaje con ese nombre."))
}

async fn ensure_item_available(
    pool: &MySqlPool,
    character_guid: u32,
    item_guid: u64,
) -> Result<(), ApiError> {
    let row: Option<(u32,)> = sqlx::query_as(
        "SELECT ci.guid FROM character_inventory ci WHERE ci.guid = ? AND ci.item = ? AND NOT (ci.bag = 0 AND ci.slot IN (19,20,21,22,63,64,65,66,67,68)) LIMIT 1",
    )
    .bind(character_guid)
    .bind(item_guid)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("economy item lookup error: {err}");
        ApiError::internal("No se pudo consultar el objeto.")
    })?;
    if row.is_none() {
        return Err(ApiError::bad_request(
            "El objeto ya no está en el inventario de ese personaje.",
        ));
    }
    let pending: Option<(u32,)> = sqlx::query_as(
        "SELECT id FROM economy_operations WHERE item_guid = ? AND status = 'pending' LIMIT 1",
    )
    .bind(item_guid)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        ApiError::internal(format!("No se pudo comprobar el estado del objeto: {err}"))
    })?;
    if pending.is_some() {
        return Err(ApiError::conflict(
            "Ese objeto ya tiene una operación en curso.",
        ));
    }
    Ok(())
}

pub(crate) async fn vault(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let settings = load_settings(pool).await?;
    let rows = sqlx::query_as::<_, VaultRow>(
        "SELECT CAST(item_guid AS SIGNED) AS item_guid, item_entry, CAST(count AS SIGNED) AS count, stored_by_guid, CAST(UNIX_TIMESTAMP(stored_at) AS SIGNED) AS stored_at FROM economy_vault_items WHERE account_id = ? ORDER BY id DESC",
    )
    .bind(account.id)
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("vault lookup error: {err}");
        ApiError::internal("No se pudo consultar el baúl.")
    })?;
    let mut entries: Vec<u32> = rows.iter().map(|row| row.item_entry).collect();
    entries.sort_unstable();
    entries.dedup();
    let info = super::inventory::templates(&state, &entries).await?;
    let items: Vec<serde_json::Value> = rows.into_iter().map(|row| {
        let template = info.get(&row.item_entry);
        serde_json::json!({
            "itemGuid": row.item_guid.max(0) as u64,
            "itemEntry": row.item_entry,
            "count": row.count.max(1) as u32,
            "name": template.map(|value| value.name.clone()).unwrap_or_else(|| format!("Objeto #{}", row.item_entry)),
            "quality": template.map(|value| value.quality).unwrap_or(0),
            "itemLevel": template.map(|value| value.item_level).unwrap_or(0),
            "displayId": template.map(|value| value.display_id).unwrap_or(0),
            "storedByGuid": row.stored_by_guid,
            "storedAt": row.stored_at.max(0) as u64,
        })
    }).collect();
    Ok(Json(serde_json::json!({
        "capacity": settings.vault_capacity,
        "used": items.len(),
        "items": items,
    })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VaultDepositRequest {
    character_guid: u32,
    item_guid: u64,
}

pub(crate) async fn vault_deposit(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<VaultDepositRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    owned_character_id(pool, account.id, payload.character_guid).await?;
    ensure_item_available(pool, payload.character_guid, payload.item_guid).await?;
    let result = sqlx::query(
        "INSERT INTO economy_operations (account_id, character_guid, item_guid, kind, amount_foc_centi, amount_copper, fee_copper, status) VALUES (?, ?, ?, 'vault_deposit', 0, 0, 0, 'pending')",
    )
    .bind(account.id)
    .bind(payload.character_guid)
    .bind(payload.item_guid)
    .execute(pool)
    .await
    .map_err(operation_insert_error)?;
    Ok(Json(
        serde_json::json!({ "id": result.last_insert_id(), "status": "pending" }),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct VaultWithdrawRequest {
    character_guid: u32,
    item_guid: u64,
}

pub(crate) async fn vault_withdraw(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<VaultWithdrawRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    owned_character_id(pool, account.id, payload.character_guid).await?;
    let in_vault: Option<(u32,)> = sqlx::query_as(
        "SELECT id FROM economy_vault_items WHERE item_guid = ? AND account_id = ? LIMIT 1",
    )
    .bind(payload.item_guid)
    .bind(account.id)
    .fetch_optional(pool)
    .await
    .map_err(|err| ApiError::internal(format!("No se pudo consultar el baúl: {err}")))?;
    if in_vault.is_none() {
        return Err(ApiError::not_found("Ese objeto no está en tu baúl."));
    }
    let pending: Option<(u32,)> = sqlx::query_as(
        "SELECT id FROM economy_operations WHERE item_guid = ? AND status = 'pending' LIMIT 1",
    )
    .bind(payload.item_guid)
    .fetch_optional(pool)
    .await
    .map_err(|err| ApiError::internal(format!("No se pudo comprobar el objeto: {err}")))?;
    if pending.is_some() {
        return Err(ApiError::conflict(
            "Ese objeto ya tiene una operación en curso.",
        ));
    }
    let result = sqlx::query(
        "INSERT INTO economy_operations (account_id, character_guid, target_guid, item_guid, kind, amount_foc_centi, amount_copper, fee_copper, status) VALUES (?, ?, ?, ?, 'vault_withdraw', 0, 0, 0, 'pending')",
    )
    .bind(account.id)
    .bind(payload.character_guid)
    .bind(payload.character_guid)
    .bind(payload.item_guid)
    .execute(pool)
    .await
    .map_err(operation_insert_error)?;
    Ok(Json(
        serde_json::json!({ "id": result.last_insert_id(), "status": "pending" }),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ItemTransferRequest {
    character_guid: u32,
    target_name: String,
    item_guid: u64,
}

pub(crate) async fn item_transfer(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<ItemTransferRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let settings = load_settings(pool).await?;
    owned_character_id(pool, account.id, payload.character_guid).await?;
    let (target_guid, target_name) = target_character(pool, &payload.target_name).await?;
    if target_guid == payload.character_guid {
        return Err(ApiError::bad_request(
            "El personaje origen y el destinatario no pueden ser el mismo.",
        ));
    }
    ensure_item_available(pool, payload.character_guid, payload.item_guid).await?;
    let result = sqlx::query(
        "INSERT INTO economy_operations (account_id, character_guid, target_guid, item_guid, kind, amount_foc_centi, amount_copper, fee_copper, status) VALUES (?, ?, ?, ?, 'item_transfer', 0, 0, ?, 'pending')",
    )
    .bind(account.id)
    .bind(payload.character_guid)
    .bind(target_guid)
    .bind(payload.item_guid)
    .bind(settings.item_transfer_fee_copper)
    .execute(pool)
    .await
    .map_err(operation_insert_error)?;
    Ok(Json(
        serde_json::json!({ "id": result.last_insert_id(), "status": "pending", "targetName": target_name, "feeCopper": settings.item_transfer_fee_copper }),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct GoldSendRequest {
    character_guid: u32,
    target_name: String,
    amount_copper: u64,
    #[serde(default)]
    expected_fee_copper: Option<u64>,
}

pub(crate) async fn gold_send(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<GoldSendRequest>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let settings = load_settings(pool).await?;
    if payload.amount_copper == 0 || payload.amount_copper > MAX_GOLD_SEND_COPPER {
        return Err(ApiError::bad_request(
            "La cantidad de oro a enviar no es válida.",
        ));
    }
    if let Some(expected) = payload.expected_fee_copper {
        if expected != settings.gold_send_fee_copper {
            return Err(ApiError::conflict(
                "La comisión de envío cambió. Actualiza la cartera y vuelve a confirmar.",
            ));
        }
    }
    owned_character_id(pool, account.id, payload.character_guid).await?;
    let (target_guid, target_name) = target_character(pool, &payload.target_name).await?;
    if target_guid == payload.character_guid {
        return Err(ApiError::bad_request("No puedes enviarte oro a ti mismo."));
    }
    let result = sqlx::query(
        "INSERT INTO economy_operations (account_id, character_guid, target_guid, kind, amount_foc_centi, amount_copper, fee_copper, status) VALUES (?, ?, ?, 'gold_send', 0, ?, ?, 'pending')",
    )
    .bind(account.id)
    .bind(payload.character_guid)
    .bind(target_guid)
    .bind(payload.amount_copper)
    .bind(settings.gold_send_fee_copper)
    .execute(pool)
    .await
    .map_err(|err| ApiError::internal(format!("No se pudo crear el envío de oro: {err}")))?;
    Ok(Json(
        serde_json::json!({ "id": result.last_insert_id(), "status": "pending", "targetName": target_name, "feeCopper": settings.gold_send_fee_copper }),
    ))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SettingsEdit {
    enabled: bool,
    name: String,
    buy_rate_copper: u64,
    sell_rate_copper: u64,
    min_foc: serde_json::Value,
    max_foc_per_op: serde_json::Value,
    #[serde(default)]
    vault_capacity: u64,
    #[serde(default)]
    item_transfer_fee_copper: u64,
    #[serde(default)]
    gold_send_fee_copper: u64,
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
    let min_foc_centi = crate::foc::parse_foc_centi(&payload.min_foc)
        .map_err(|message| ApiError::bad_request(format!("Mínimo FOC: {message}")))?;
    let max_foc_centi = crate::foc::parse_foc_centi(&payload.max_foc_per_op)
        .map_err(|message| ApiError::bad_request(format!("Máximo FOC: {message}")))?;
    if min_foc_centi <= 0 || max_foc_centi < min_foc_centi || max_foc_centi > 100_000_000_000 {
        return Err(ApiError::bad_request(
            "Los límites por operación no son válidos: mínimo mayor que cero, máximo no inferior al mínimo y ambos con un máximo de dos decimales.",
        ));
    }
    let max_buy_copper =
        crate::foc::copper_from_foc_centi(max_foc_centi, payload.buy_rate_copper, true);
    let max_sell_copper =
        crate::foc::copper_from_foc_centi(max_foc_centi, payload.sell_rate_copper, false);
    if max_buy_copper.is_none()
        || max_sell_copper.is_none()
        || max_buy_copper.unwrap_or(i64::MAX) as u64 > crate::foc::MAX_CHARACTER_MONEY
        || max_sell_copper.unwrap_or(i64::MAX) as u64 > crate::foc::MAX_CHARACTER_MONEY
    {
        return Err(ApiError::bad_request(
            "La combinación de tasa y máximo FOC supera el oro máximo que puede manejar un personaje.",
        ));
    }
    if payload.vault_capacity < 1 || payload.vault_capacity > 500 {
        return Err(ApiError::bad_request(
            "La capacidad del baúl debe estar entre 1 y 500 objetos.",
        ));
    }
    if payload.item_transfer_fee_copper > 1_000_000_000
        || payload.gold_send_fee_copper > 1_000_000_000
    {
        return Err(ApiError::bad_request("Las comisiones no son válidas."));
    }
    let pool = super::shop::characters_pool(&state)?;
    sqlx::query(
        "UPDATE economy_settings SET enabled = ?, name = ?, buy_rate_copper = ?, sell_rate_copper = ?, min_foc_centi = ?, max_foc_per_op_centi = ?, vault_capacity = ?, item_transfer_fee_copper = ?, gold_send_fee_copper = ?, updated_by = ? WHERE id = 1",
    )
    .bind(payload.enabled)
    .bind(name)
    .bind(payload.buy_rate_copper)
    .bind(payload.sell_rate_copper)
    .bind(min_foc_centi)
    .bind(max_foc_centi)
    .bind(payload.vault_capacity)
    .bind(payload.item_transfer_fee_copper)
    .bind(payload.gold_send_fee_copper)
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
