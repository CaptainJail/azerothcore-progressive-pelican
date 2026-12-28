//! Mercado de personajes: cola de intenciones y lectura.
//!
//! Esta API NUNCA cambia `characters.account` ni saldos. Solo valida la forma
//! de la petición, encola una orden y muestra el recibo. El módulo C++
//! `mod-forja-character-market` llama al PROCEDURE atómico que mueve custodia,
//! propiedad, FOC y auditoría dentro de una única transacción MySQL.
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

const MAX_KEY: usize = 128;
// Límite duro en centiFOC (100 = 1 FOC). El runtime puede restringir más.
const MAX_PRICE_CENTI: u64 = 1_000_000_000;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateListingRequest {
    character_guid: u32,
    price_foc_centi: u64,
    idempotency_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CancelListingRequest {
    idempotency_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct BuyListingRequest {
    expected_price_centi: u64,
    idempotency_key: String,
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= MAX_KEY
        && key
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

fn request_hash(action: &str, character_guid: u32, listing_id: u64, price: u64, key: &str) -> String {
    let canonical = format!(
        "forja-character-market-v1\0{action}\0{character_guid}\0{listing_id}\0{price}\0{key}"
    );
    hex::encode(Sha256::digest(canonical.as_bytes()))
}

const COMMAND_SELECT: &str =
    "SELECT id,CAST(request_hash AS CHAR) AS request_hash,action,character_guid,listing_id,price_foc_centi,status,result_code,result_message,\
     attempts,CAST(created_at AS CHAR) AS created_at_text,CAST(finished_at AS CHAR) AS finished_at_text \
     FROM character_market_commands";

fn command_json(row: &sqlx::mysql::MySqlRow) -> Value {
    json!({
        "id": row.get::<u64, _>("id"),
        "action": row.get::<String, _>("action"),
        "characterGuid": row.get::<u32, _>("character_guid"),
        "listingId": row.get::<Option<u64>, _>("listing_id"),
        "priceFocCenti": row.get::<u64, _>("price_foc_centi"),
        "status": row.get::<String, _>("status"),
        "resultCode": row.get::<Option<String>, _>("result_code"),
        "resultMessage": row.get::<Option<String>, _>("result_message"),
        "attempts": row.get::<u16, _>("attempts"),
        "createdAt": row.get::<Option<String>, _>("created_at_text"),
        "finishedAt": row.get::<Option<String>, _>("finished_at_text"),
    })
}

async fn existing_command(
    pool: &MySqlPool,
    account_id: u32,
    key: &str,
) -> Result<Option<(String, sqlx::mysql::MySqlRow)>, sqlx::Error> {
    let sql = format!("{COMMAND_SELECT} WHERE account_id=? AND idempotency_key=? LIMIT 1");
    let row = sqlx::query(&sql)
        .bind(account_id)
        .bind(key)
        .fetch_optional(pool)
        .await?;
    Ok(row.map(|row| (row.get::<String, _>("request_hash"), row)))
}

struct Access {
    enabled: bool,
    allowed: bool,
    economy_enabled: bool,
    commission_bps: u64,
    min_price: u64,
    max_price: u64,
    min_level: u32,
    max_characters: u32,
}

async fn access(pool: &MySqlPool, account_id: u32) -> Result<Access, sqlx::Error> {
    let row = sqlx::query(
        "SELECT CAST(COALESCE(r.enabled,0) AS UNSIGNED) AS enabled,\
         CAST(COALESCE(r.commission_bps,0) AS UNSIGNED) AS commission_bps,\
         CAST(COALESCE(r.min_price_foc_centi,0) AS UNSIGNED) AS min_price,\
         CAST(COALESCE(r.max_price_foc_centi,0) AS UNSIGNED) AS max_price,\
         CAST(COALESCE(r.min_level,1) AS UNSIGNED) AS min_level,\
         CAST(COALESCE(r.max_characters_per_account,1) AS UNSIGNED) AS max_characters,\
         CAST(COALESCE(e.enabled,0) AS UNSIGNED) AS economy_enabled,\
         CAST(EXISTS(SELECT 1 FROM character_market_allowlist a WHERE a.account_id=? AND a.enabled=1) AS UNSIGNED) AS allowed \
         FROM (SELECT 1) AS seed \
         LEFT JOIN character_market_runtime_settings r ON r.id=1 \
         LEFT JOIN economy_settings e ON e.id=1",
    )
    .bind(account_id)
    .fetch_one(pool)
    .await?;
    Ok(Access {
        enabled: row.get::<u64, _>("enabled") == 1,
        allowed: row.get::<u64, _>("allowed") == 1,
        economy_enabled: row.get::<u64, _>("economy_enabled") == 1,
        commission_bps: row.get::<u64, _>("commission_bps"),
        min_price: row.get::<u64, _>("min_price"),
        max_price: row.get::<u64, _>("max_price"),
        min_level: row.get::<u32, _>("min_level"),
        max_characters: row.get::<u32, _>("max_characters"),
    })
}

fn require_enabled(access: &Access) -> Result<(), ApiError> {
    if !access.enabled || !access.economy_enabled {
        return Err(ApiError::conflict(
            "El mercado de personajes todavía no está habilitado.",
        ));
    }
    if !access.allowed {
        return Err(ApiError::forbidden(
            "Tu cuenta todavía no está incluida en el mercado de personajes.",
        ));
    }
    Ok(())
}

async fn insert_command(
    pool: &MySqlPool,
    account_id: u32,
    key: &str,
    hash: &str,
    action: &str,
    character_guid: u32,
    listing_id: Option<u64>,
    price: u64,
) -> Result<(String, sqlx::mysql::MySqlRow), ApiError> {
    let inserted = sqlx::query(
        "INSERT INTO character_market_commands \
         (account_id,idempotency_key,request_hash,action,character_guid,listing_id,price_foc_centi,status) \
         VALUES (?,?,?,?,?,?,?,'pending')",
    )
    .bind(account_id)
    .bind(key)
    .bind(hash)
    .bind(action)
    .bind(character_guid)
    .bind(listing_id)
    .bind(price)
    .execute(pool)
    .await;
    match inserted {
        Ok(result) => {
            let sql = format!("{COMMAND_SELECT} WHERE id=? LIMIT 1");
            let row = sqlx::query(&sql)
                .bind(result.last_insert_id())
                .fetch_one(pool)
                .await
                .map_err(|err| {
                    error!("character market receipt read error: {err}");
                    ApiError::internal("La operación se encoló, pero no se pudo leer su recibo.")
                })?;
            Ok((hash.to_string(), row))
        }
        Err(insert_error) => match existing_command(pool, account_id, key).await {
            Ok(Some((old_hash, row))) if old_hash == hash => Ok((old_hash, row)),
            Ok(Some(_)) => Err(ApiError::conflict(
                "La clave de idempotencia ya se usó con otros datos de operación.",
            )),
            _ => {
                error!("character market enqueue error: {insert_error}");
                Err(ApiError::internal("No se pudo encolar la operación."))
            }
        },
    }
}

/// Motivos que dependen del estado del personaje. El PROCEDURE repite todas
/// las comprobaciones bajo bloqueo; esto es solo para explicar la UI.
async fn seller_blocker(
    pool: &MySqlPool,
    account_id: u32,
    guid: u32,
    min_level: u32,
) -> Result<Option<String>, sqlx::Error> {
    let row = sqlx::query(
        "SELECT c.guid,CAST(c.online AS UNSIGNED) AS online,CAST(c.level AS UNSIGNED) AS level,\
         CAST(EXISTS(SELECT 1 FROM mail m WHERE m.receiver=c.guid) AS UNSIGNED) AS has_mail,\
         CAST(EXISTS(SELECT 1 FROM auctionhouse a WHERE a.itemowner=c.guid OR a.buyguid=c.guid) AS UNSIGNED) AS has_auctions,\
         CAST(EXISTS(SELECT 1 FROM guild_member g WHERE g.guid=c.guid) AS UNSIGNED) AS has_guild,\
         CAST(EXISTS(SELECT 1 FROM arena_team_member t WHERE t.guid=c.guid) AS UNSIGNED) AS has_arena,\
         CAST(EXISTS(SELECT 1 FROM shop_orders o WHERE o.guid=c.guid AND o.status IN ('pending','processing')) AS UNSIGNED) AS has_shop,\
         CAST(EXISTS(SELECT 1 FROM economy_operations e WHERE (e.character_guid=c.guid OR e.target_guid=c.guid) AND e.status IN ('pending','processing')) AS UNSIGNED) AS has_economy \
         FROM characters c WHERE c.guid=? AND c.account=? LIMIT 1",
    )
    .bind(guid)
    .bind(account_id)
    .fetch_optional(pool)
    .await?;
    let Some(row) = row else {
        return Ok(Some("El personaje no pertenece a tu cuenta.".to_string()));
    };
    if row.get::<u64, _>("online") != 0 {
        return Ok(Some("Debe estar desconectado.".to_string()));
    }
    let level: u32 = row.get("level");
    if level < min_level {
        return Ok(Some(format!("Debe alcanzar como mínimo el nivel {min_level}.")));
    }
    for (column, message) in [
        ("has_mail", "Vacía el buzón del personaje."),
        ("has_auctions", "Retira o resuelve sus subastas y pujas."),
        ("has_guild", "Debe salir de su gremio."),
        ("has_arena", "Debe salir de su equipo de arena."),
        ("has_shop", "Tiene una compra de tienda pendiente."),
        ("has_economy", "Tiene una operación económica pendiente."),
    ] {
        if row.get::<u64, _>(column) != 0 {
            return Ok(Some(message.to_string()));
        }
    }
    Ok(None)
}

pub(crate) async fn status(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let a = access(pool, account.id).await.map_err(|err| {
        error!("character market status lookup error: {err}");
        ApiError::internal("No se pudo consultar el estado del mercado de personajes.")
    })?;
    Ok(Json(json!({
        "enabled": a.enabled,
        "accountAllowed": a.allowed,
        "economyEnabled": a.economy_enabled,
        "canTrade": a.enabled && a.allowed && a.economy_enabled,
        "commissionBps": a.commission_bps,
        "minPriceFocCenti": a.min_price,
        "maxPriceFocCenti": a.max_price,
        "minLevel": a.min_level,
        "maxCharactersPerAccount": a.max_characters,
    })))
}

pub(crate) async fn seller_characters(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let a = access(pool, account.id).await.map_err(|err| {
        error!("character market access lookup error: {err}");
        ApiError::internal("No se pudo consultar el mercado de personajes.")
    })?;
    let rows = sqlx::query(
        "SELECT guid,CAST(name AS CHAR) AS name,CAST(level AS UNSIGNED) AS level,CAST(race AS UNSIGNED) AS race,\
         CAST(class AS UNSIGNED) AS class,CAST(money AS UNSIGNED) AS money \
         FROM characters WHERE account=? ORDER BY level DESC,guid LIMIT 100",
    )
    .bind(account.id)
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("character market seller list error: {err}");
        ApiError::internal("No se pudieron consultar tus personajes.")
    })?;
    let mut characters = Vec::with_capacity(rows.len());
    for row in rows {
        let guid: u32 = row.get("guid");
        let blocker = seller_blocker(pool, account.id, guid, a.min_level)
            .await
            .map_err(|err| {
                error!("character market eligibility error: {err}");
                ApiError::internal("No se pudo comprobar la elegibilidad del personaje.")
            })?;
        characters.push(json!({
            "guid": guid,
            "name": row.get::<String, _>("name"),
            "level": row.get::<u32, _>("level"),
            "race": row.get::<u32, _>("race"),
            "class": row.get::<u32, _>("class"),
            "money": row.get::<u64, _>("money"),
            "eligible": blocker.is_none(),
            "blocker": blocker,
        }));
    }
    Ok(Json(json!({ "characters": characters })))
}

pub(crate) async fn listings(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let rows = sqlx::query(
        "SELECT id,character_guid,character_name,CAST(character_level AS UNSIGNED) AS character_level,\
         CAST(seller_account_id AS UNSIGNED) AS seller_account_id,CAST(price_foc_centi AS UNSIGNED) AS price_foc_centi,\
         CAST(commission_bps AS UNSIGNED) AS commission_bps,CAST(created_at AS CHAR) AS created_at_text \
         FROM character_market_listings WHERE status='active' ORDER BY created_at DESC,id DESC LIMIT 100",
    )
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("character market listings error: {err}");
        ApiError::internal("No se pudo consultar el mercado de personajes.")
    })?;
    let items: Vec<Value> = rows
        .iter()
        .map(|row| {
            let seller: u32 = row.get("seller_account_id");
            let price: u64 = row.get("price_foc_centi");
            let bps: u64 = row.get("commission_bps");
            let fee = price.saturating_mul(bps) / 10_000;
            json!({
                "id": row.get::<u64, _>("id"),
                "characterGuid": row.get::<u32, _>("character_guid"),
                "characterName": row.get::<String, _>("character_name"),
                "characterLevel": row.get::<u32, _>("character_level"),
                "priceFocCenti": price,
                "commissionBps": bps,
                "feeFocCenti": fee,
                "sellerNetFocCenti": price.saturating_sub(fee),
                "mine": seller == account.id,
                "createdAt": row.get::<Option<String>, _>("created_at_text"),
            })
        })
        .collect();
    Ok(Json(json!({ "listings": items })))
}

pub(crate) async fn create_listing(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(body): Json<CreateListingRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    if !valid_key(&body.idempotency_key) {
        return Err(ApiError::bad_request("La clave de operación no es válida."));
    }
    let hash = request_hash(
        "create",
        body.character_guid,
        0,
        body.price_foc_centi,
        &body.idempotency_key,
    );
    if let Some((old_hash, row)) = existing_command(pool, account.id, &body.idempotency_key)
        .await
        .map_err(|err| {
            error!("character market idempotency error: {err}");
            ApiError::internal("No se pudo comprobar la operación.")
        })?
    {
        if old_hash != hash {
            return Err(ApiError::conflict(
                "La clave de idempotencia ya se usó con otros datos de operación.",
            ));
        }
        return Ok((StatusCode::OK, Json(command_json(&row))));
    }
    let a = access(pool, account.id).await.map_err(|err| {
        error!("character market access lookup error: {err}");
        ApiError::internal("No se pudo consultar la configuración del mercado.")
    })?;
    require_enabled(&a)?;
    if body.price_foc_centi < a.min_price
        || body.price_foc_centi > a.max_price
        || body.price_foc_centi > MAX_PRICE_CENTI
    {
        return Err(ApiError::bad_request(
            "El precio no está dentro de los límites permitidos.",
        ));
    }
    if let Some(blocker) = seller_blocker(pool, account.id, body.character_guid, a.min_level)
        .await
        .map_err(|err| {
            error!("character market eligibility error: {err}");
            ApiError::internal("No se pudo comprobar el personaje.")
        })?
    {
        return Err(ApiError::conflict(blocker));
    }
    let (_, row) = insert_command(
        pool,
        account.id,
        &body.idempotency_key,
        &hash,
        "create",
        body.character_guid,
        None,
        body.price_foc_centi,
    )
    .await?;
    Ok((StatusCode::ACCEPTED, Json(command_json(&row))))
}

async fn listing_for_actor(
    pool: &MySqlPool,
    listing_id: u64,
) -> Result<Option<sqlx::mysql::MySqlRow>, sqlx::Error> {
    sqlx::query(
        "SELECT id,character_guid,CAST(seller_account_id AS UNSIGNED) AS seller_account_id,\
         CAST(price_foc_centi AS UNSIGNED) AS price_foc_centi,status \
         FROM character_market_listings WHERE id=? LIMIT 1",
    )
    .bind(listing_id)
    .fetch_optional(pool)
    .await
}

pub(crate) async fn cancel_listing(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(listing_id): Path<u64>,
    Json(body): Json<CancelListingRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    if !valid_key(&body.idempotency_key) {
        return Err(ApiError::bad_request("La clave de operación no es válida."));
    }
    let listing = listing_for_actor(pool, listing_id)
        .await
        .map_err(|err| {
            error!("character market cancel lookup error: {err}");
            ApiError::internal("No se pudo consultar la publicación.")
        })?
        .ok_or_else(|| ApiError::not_found("La publicación no existe."))?;
    let guid: u32 = listing.get("character_guid");
    let seller: u32 = listing.get("seller_account_id");
    let price: u64 = listing.get("price_foc_centi");
    let hash = request_hash("cancel", guid, listing_id, price, &body.idempotency_key);
    if let Some((old_hash, row)) = existing_command(pool, account.id, &body.idempotency_key)
        .await
        .map_err(|err| {
            error!("character market idempotency error: {err}");
            ApiError::internal("No se pudo comprobar la operación.")
        })?
    {
        if old_hash != hash {
            return Err(ApiError::conflict(
                "La clave de idempotencia ya se usó con otros datos de operación.",
            ));
        }
        return Ok((StatusCode::OK, Json(command_json(&row))));
    }
    if seller != account.id {
        return Err(ApiError::forbidden(
            "La publicación no pertenece a tu cuenta.",
        ));
    }
    if listing.get::<String, _>("status") != "active" {
        return Err(ApiError::conflict("La publicación ya no está activa."));
    }
    let (_, row) = insert_command(
        pool,
        account.id,
        &body.idempotency_key,
        &hash,
        "cancel",
        guid,
        Some(listing_id),
        price,
    )
    .await?;
    Ok((StatusCode::ACCEPTED, Json(command_json(&row))))
}

pub(crate) async fn buy_listing(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(listing_id): Path<u64>,
    Json(body): Json<BuyListingRequest>,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    if !valid_key(&body.idempotency_key) {
        return Err(ApiError::bad_request("La clave de operación no es válida."));
    }
    if body.expected_price_centi == 0 || body.expected_price_centi > MAX_PRICE_CENTI {
        return Err(ApiError::bad_request("El precio no es válido."));
    }
    let listing = listing_for_actor(pool, listing_id)
        .await
        .map_err(|err| {
            error!("character market buy lookup error: {err}");
            ApiError::internal("No se pudo consultar la publicación.")
        })?
        .ok_or_else(|| ApiError::not_found("La publicación no existe."))?;
    let guid: u32 = listing.get("character_guid");
    let seller: u32 = listing.get("seller_account_id");
    let price: u64 = listing.get("price_foc_centi");
    let hash = request_hash(
        "buy",
        guid,
        listing_id,
        body.expected_price_centi,
        &body.idempotency_key,
    );
    if let Some((old_hash, row)) = existing_command(pool, account.id, &body.idempotency_key)
        .await
        .map_err(|err| {
            error!("character market idempotency error: {err}");
            ApiError::internal("No se pudo comprobar la operación.")
        })?
    {
        if old_hash != hash {
            return Err(ApiError::conflict(
                "La clave de idempotencia ya se usó con otros datos de operación.",
            ));
        }
        return Ok((StatusCode::OK, Json(command_json(&row))));
    }
    let a = access(pool, account.id).await.map_err(|err| {
        error!("character market access lookup error: {err}");
        ApiError::internal("No se pudo consultar la configuración del mercado.")
    })?;
    require_enabled(&a)?;
    if listing.get::<String, _>("status") != "active" {
        return Err(ApiError::conflict(
            "El personaje ya no está disponible para compra.",
        ));
    }
    if seller == account.id {
        return Err(ApiError::bad_request(
            "No puedes comprar un personaje de tu propia cuenta.",
        ));
    }
    if body.expected_price_centi != price {
        return Err(ApiError::conflict(
            "El precio cambió. Actualiza el mercado antes de continuar.",
        ));
    }
    let (_, row) = insert_command(
        pool,
        account.id,
        &body.idempotency_key,
        &hash,
        "buy",
        guid,
        Some(listing_id),
        price,
    )
    .await?;
    Ok((StatusCode::ACCEPTED, Json(command_json(&row))))
}

pub(crate) async fn operation(
    State(state): State<AppState>,
    headers: HeaderMap,
    Path(id): Path<u64>,
) -> Result<Json<Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let sql = format!("{COMMAND_SELECT} WHERE id=? AND account_id=? LIMIT 1");
    let row = sqlx::query(&sql)
        .bind(id)
        .bind(account.id)
        .fetch_optional(pool)
        .await
        .map_err(|err| {
            error!("character market receipt lookup error: {err}");
            ApiError::internal("No se pudo consultar la operación.")
        })?
        .ok_or_else(|| ApiError::not_found("Operación no encontrada."))?;
    Ok(Json(command_json(&row)))
}
