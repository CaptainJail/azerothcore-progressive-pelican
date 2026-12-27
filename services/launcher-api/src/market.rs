//! Cola de intenciones para la Casa de Subastas.
//! Este módulo NUNCA modifica oro, subastas ni correo. Solo encola y consulta
//! órdenes que ejecuta mod-forja-market en el hilo del worldserver.
use axum::{
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    Json,
};
use serde::Deserialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use sqlx::{MySqlPool, Row};
use tracing::error;

use super::{ApiError, AppState};

const MAX_COPPER: u64 = 2_147_483_647;
const MAX_KEY: usize = 128;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct MarketOrderRequest {
    character_guid: u32,
    amount_copper: u64,
    expected_current_bid: u64,
    expected_buyout: u64,
    idempotency_key: String,
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_KEY
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

fn request_hash(action: &str, body: &MarketOrderRequest) -> String {
    let canonical = format!(
        "forja-market-v1\0{}\0{}\0{}\0{}\0{}\0{}",
        action,
        body.character_guid,
        body.amount_copper,
        body.expected_current_bid,
        body.expected_buyout,
        body.idempotency_key
    );
    hex::encode(Sha256::digest(canonical.as_bytes()))
}

fn operation_json(row: &sqlx::mysql::MySqlRow) -> Value {
    json!({
        "id": row.get::<u64, _>("id"),
        "action": row.get::<String, _>("action"),
        "auctionId": row.get::<u32, _>("auction_id"),
        "characterGuid": row.get::<u32, _>("character_guid"),
        "amountCopper": row.get::<u64, _>("amount_copper"),
        "status": row.get::<String, _>("status"),
        "errorCode": row.get::<Option<String>, _>("error_code"),
        "errorMessage": row.get::<Option<String>, _>("error_message"),
        "resultBidCopper": row.get::<Option<u64>, _>("result_bid_copper"),
        "attempts": row.get::<u16, _>("attempts"),
        "createdAt": row.get::<Option<String>, _>("created_at_text"),
        "finishedAt": row.get::<Option<String>, _>("finished_at_text"),
    })
}

const OPERATION_SELECT: &str =
    "SELECT id, action, auction_id, character_guid, amount_copper, status, \
    error_code, error_message, result_bid_copper, attempts, \
    CAST(created_at AS CHAR) AS created_at_text, CAST(finished_at AS CHAR) AS finished_at_text \
    FROM market_auction_commands";

async fn market_access(pool: &MySqlPool, account_id: u32) -> Result<(bool, bool), sqlx::Error> {
    let row = sqlx::query(
        "SELECT CAST(COALESCE((SELECT write_enabled FROM market_runtime_settings WHERE id=1), 0) AS UNSIGNED) AS write_enabled, \
         CAST(EXISTS(SELECT 1 FROM market_write_allowlist WHERE account_id=? AND enabled=1) AS UNSIGNED) AS account_allowed",
    )
    .bind(account_id)
    .fetch_one(pool)
    .await?;
    Ok((
        row.get::<u64, _>("write_enabled") == 1,
        row.get::<u64, _>("account_allowed") == 1,
    ))
}

async fn existing(
    pool: &MySqlPool,
    account_id: u32,
    key: &str,
) -> Result<Option<(u64, String, sqlx::mysql::MySqlRow)>, sqlx::Error> {
    let row = sqlx::query(
        "SELECT id, request_hash, action, auction_id, character_guid, amount_copper, status, \
         error_code, error_message, result_bid_copper, attempts, \
         CAST(created_at AS CHAR) AS created_at_text, CAST(finished_at AS CHAR) AS finished_at_text \
         FROM market_auction_commands WHERE account_id = ? AND idempotency_key = ? LIMIT 1",
    )
    .bind(account_id)
    .bind(key)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|row| {
        let id = row.get::<u64, _>("id");
        let hash = row.get::<String, _>("request_hash");
        (id, hash, row)
    }))
}

async fn enqueue_at(
    state: &AppState,
    headers: &HeaderMap,
    auction_id: u32,
    body: MarketOrderRequest,
    action: &'static str,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (_, account) = super::session_account(state, &headers).await?;
    let pool = super::shop::characters_pool(state)?;
    if !valid_key(&body.idempotency_key) {
        return Err(ApiError::bad_request(
            "La clave de idempotencia debe tener entre 1 y 128 caracteres válidos.",
        ));
    }
    if body.amount_copper == 0
        || body.amount_copper > MAX_COPPER
        || body.expected_current_bid > MAX_COPPER
        || body.expected_buyout > MAX_COPPER
    {
        return Err(ApiError::bad_request(
            "Importe de cobre fuera de los límites del juego.",
        ));
    }
    if action == "buyout" && body.amount_copper != body.expected_buyout {
        return Err(ApiError::bad_request(
            "La compra inmediata debe pagar exactamente su precio de compra.",
        ));
    }
    let hash = request_hash(action, &body);
    match existing(pool, account.id, &body.idempotency_key).await {
        Ok(Some((_, old_hash, row))) if old_hash == hash => {
            return Ok((StatusCode::OK, Json(operation_json(&row))));
        }
        Ok(Some(_)) => {
            return Err(ApiError::conflict(
                "La clave de idempotencia ya se usó con otros datos de operación.",
            ));
        }
        Ok(None) => {}
        Err(err) => {
            error!("market idempotency lookup error: {err}");
            return Err(ApiError::internal("No se pudo comprobar la operación."));
        }
    }
    let (write_enabled, account_allowed) =
        market_access(pool, account.id).await.map_err(|err| {
            error!("market access lookup error: {err}");
            ApiError::internal("No se pudo consultar la configuración del mercado.")
        })?;
    if !write_enabled {
        return Err(ApiError::conflict(
            "Las operaciones de la Casa de Subastas desde el launcher aún no están habilitadas.",
        ));
    }
    if !account_allowed {
        return Err(ApiError::forbidden(
            "Tu cuenta todavía no está incluida en la prueba interna de la Casa de Subastas.",
        ));
    }
    let owned: Option<u32> =
        sqlx::query_scalar("SELECT guid FROM characters WHERE guid = ? AND account = ? LIMIT 1")
            .bind(body.character_guid)
            .bind(account.id)
            .fetch_optional(pool)
            .await
            .map_err(|err| {
                error!("market character ownership error: {err}");
                ApiError::internal("No se pudo comprobar el personaje.")
            })?;
    if owned.is_none() {
        return Err(ApiError::forbidden(
            "El personaje no pertenece a tu cuenta.",
        ));
    }
    let auction = sqlx::query(
        "SELECT CAST(houseid AS UNSIGNED) AS house_id, CAST(itemowner AS UNSIGNED) AS owner_guid, \
         CAST(lastbid AS UNSIGNED) AS last_bid, CAST(startbid AS UNSIGNED) AS start_bid, \
         CAST(buyoutprice AS UNSIGNED) AS buyout \
         FROM auctionhouse WHERE id = ? LIMIT 1",
    )
    .bind(auction_id)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("market auction lookup error: {err}");
        ApiError::internal("No se pudo consultar la subasta.")
    })?
    .ok_or_else(|| ApiError::not_found("La subasta ya no existe."))?;
    let owner_guid: u32 = auction.get("owner_guid");
    let house_id: u64 = auction.get("house_id");
    let last_bid: u64 = auction.get("last_bid");
    let start_bid: u64 = auction.get("start_bid");
    let buyout: u64 = auction.get("buyout");
    // Comprobación temprana solo para UX. El módulo vuelve a validar contra el
    // estado en memoria, que es la autoridad y puede ir por delante de MySQL.
    // En una subasta sin pujas el catálogo muestra startbid como puja actual.
    let displayed_current_bid = last_bid.max(start_bid);
    if body.expected_current_bid != displayed_current_bid || body.expected_buyout != buyout {
        return Err(ApiError::conflict(
            "El precio de la subasta cambió. Actualiza el catálogo antes de continuar.",
        ));
    }
    if owner_guid == body.character_guid {
        return Err(ApiError::bad_request(
            "No puedes operar sobre una subasta de ese personaje.",
        ));
    }
    if action == "buyout" && buyout == 0 {
        return Err(ApiError::bad_request(
            "Esta subasta no tiene compra inmediata.",
        ));
    }
    let inserted = sqlx::query(
        "INSERT INTO market_auction_commands \
         (idempotency_key, request_hash, account_id, character_guid, action, auction_id, house_id, \
          amount_copper, expected_current_bid, expected_buyout, status) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
    )
    .bind(&body.idempotency_key)
    .bind(&hash)
    .bind(account.id)
    .bind(body.character_guid)
    .bind(action)
    .bind(auction_id)
    .bind(house_id.min(255) as u8)
    .bind(body.amount_copper)
    .bind(body.expected_current_bid)
    .bind(body.expected_buyout)
    .execute(pool)
    .await;
    match inserted {
        Ok(result) => {
            let id = result.last_insert_id();
            let select_sql = format!("{OPERATION_SELECT} WHERE id = ? LIMIT 1");
            let row = sqlx::query(&select_sql)
                .bind(id)
                .fetch_one(pool)
                .await
                .map_err(|err| {
                    error!("market operation read error: {err}");
                    ApiError::internal("La operación se encoló, pero no se pudo leer su recibo.")
                })?;
            Ok((StatusCode::ACCEPTED, Json(operation_json(&row))))
        }
        Err(insert_error) => {
            // Otra petición idéntica puede haber ganado la carrera de la clave única.
            match existing(pool, account.id, &body.idempotency_key).await {
                Ok(Some((_, old_hash, row))) if old_hash == hash => {
                    Ok((StatusCode::OK, Json(operation_json(&row))))
                }
                Ok(Some(_)) => Err(ApiError::conflict(
                    "La clave de idempotencia ya se usó con otros datos de operación.",
                )),
                _ => {
                    error!("market enqueue error: {insert_error}");
                    Err(ApiError::internal("No se pudo encolar la operación."))
                }
            }
        }
    }
}

pub(crate) async fn bid(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(auction_id): Path<u32>,
    Json(body): Json<MarketOrderRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    enqueue_at(&state, &headers, auction_id, body, "bid").await
}

pub(crate) async fn buyout(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(auction_id): Path<u32>,
    Json(body): Json<MarketOrderRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    enqueue_at(&state, &headers, auction_id, body, "buyout").await
}

pub(crate) async fn operation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u64>,
) -> Result<Json<Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let row = sqlx::query(
        "SELECT id, action, auction_id, character_guid, amount_copper, status, error_code, error_message, \
         result_bid_copper, attempts, CAST(created_at AS CHAR) AS created_at_text, \
         CAST(finished_at AS CHAR) AS finished_at_text \
         FROM market_auction_commands WHERE id = ? AND account_id = ? LIMIT 1",
    )
    .bind(id)
    .bind(account.id)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("market operation lookup error: {err}");
        ApiError::internal("No se pudo consultar la operación.")
    })?
    .ok_or_else(|| ApiError::not_found("Operación no encontrada."))?;
    Ok(Json(operation_json(&row)))
}

pub(crate) async fn status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let (write_enabled, account_allowed) =
        market_access(pool, account.id).await.map_err(|err| {
            error!("market status lookup error: {err}");
            ApiError::internal("No se pudo consultar el estado del mercado.")
        })?;
    Ok(Json(json!({
        "writeEnabled": write_enabled,
        "accountAllowed": account_allowed,
        "canTrade": write_enabled && account_allowed,
    })))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(key: &str) -> MarketOrderRequest {
        MarketOrderRequest {
            character_guid: 7,
            amount_copper: 100,
            expected_current_bid: 0,
            expected_buyout: 500,
            idempotency_key: key.to_string(),
        }
    }

    #[test]
    fn validates_idempotency_keys() {
        assert!(valid_key("bid-123_abc.def:1"));
        assert!(!valid_key(""));
        assert!(!valid_key("con espacios"));
        assert!(!valid_key("comilla'"));
        assert!(!valid_key(&"x".repeat(MAX_KEY + 1)));
    }

    #[test]
    fn hash_binds_action_and_payload() {
        let original = request("retry-1");
        let same = request("retry-1");
        assert_eq!(request_hash("bid", &original), request_hash("bid", &same));
        assert_ne!(
            request_hash("bid", &original),
            request_hash("buyout", &original)
        );
        let mut changed = request("retry-1");
        changed.amount_copper += 1;
        assert_ne!(
            request_hash("bid", &original),
            request_hash("bid", &changed)
        );
        let mut reused_key = request("retry-1");
        reused_key.expected_current_bid += 1;
        assert_ne!(
            request_hash("bid", &original),
            request_hash("bid", &reused_key)
        );
    }
}
