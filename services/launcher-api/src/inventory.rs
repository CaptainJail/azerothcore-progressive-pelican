use std::collections::HashMap;

use axum::{
    extract::{Path as AxumPath, Query, State},
    http::HeaderMap,
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, MySqlPool};
use tracing::error;

use super::{ApiError, AppState};

#[derive(Deserialize)]
pub(crate) struct InventoryQuery {
    #[serde(default)]
    q: Option<String>,
}

#[derive(FromRow)]
struct InventoryRow {
    item_guid: u32,
    item_entry: u32,
    count: i64,
    bag: u32,
    slot: i64,
    bag_slot: Option<i64>,
}

#[derive(FromRow)]
struct TemplateRow {
    entry: u32,
    name: String,
    quality: i64,
    item_level: i64,
    icon: Option<String>,
}

#[derive(Clone)]
pub(crate) struct TemplateInfo {
    pub(crate) name: String,
    pub(crate) quality: u8,
    pub(crate) item_level: u16,
    pub(crate) icon: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InventoryItem {
    item_guid: u32,
    item_entry: u32,
    count: u32,
    bag: u32,
    slot: u32,
    location: String,
    name: String,
    quality: u8,
    item_level: u16,
    icon: Option<String>,
    known: bool,
}

#[derive(FromRow)]
struct OwnedCharacter {
    guid: u32,
    name: String,
}

async fn owned_character(
    pool: &MySqlPool,
    account_id: u32,
    guid: u32,
) -> Result<OwnedCharacter, ApiError> {
    sqlx::query_as::<_, OwnedCharacter>(
        "SELECT guid, CAST(name AS CHAR) AS name FROM characters WHERE guid = ? AND account = ? LIMIT 1",
    )
    .bind(guid)
    .bind(account_id)
    .fetch_optional(pool)
    .await
    .map_err(|err| {
        error!("inventory owner lookup error: {err}");
        ApiError::internal("No se pudo comprobar el personaje.")
    })?
    .ok_or_else(|| ApiError::forbidden("El personaje no pertenece a tu cuenta."))
}

pub(crate) async fn templates(
    state: &AppState,
    entries: &[u32],
) -> Result<HashMap<u32, TemplateInfo>, ApiError> {
    if entries.is_empty() {
        return Ok(HashMap::new());
    }
    let Some(world_pool) = state.world_pool.as_ref() else {
        return Ok(HashMap::new());
    };
    let placeholders = vec!["?"; entries.len()].join(",");
    let sql = format!(
        "SELECT t.entry AS entry, t.name AS name, CAST(t.quality AS SIGNED) AS quality, CAST(t.ItemLevel AS SIGNED) AS item_level, d.InventoryIcon_1 AS icon FROM item_template t LEFT JOIN itemdisplayinfo_dbc d ON d.ID = t.displayid WHERE t.entry IN ({placeholders})"
    );
    let mut query = sqlx::query_as::<_, TemplateRow>(&sql);
    for entry in entries {
        query = query.bind(entry);
    }
    let rows = query.fetch_all(world_pool).await.map_err(|err| {
        error!("inventory template lookup error: {err}");
        ApiError::internal("No se pudo consultar el catálogo de objetos.")
    })?;
    Ok(rows
        .into_iter()
        .map(|row| {
            (
                row.entry,
                TemplateInfo {
                    name: row.name,
                    quality: row.quality.clamp(0, 6) as u8,
                    item_level: row.item_level.clamp(0, u16::MAX as i64) as u16,
                    icon: row.icon,
                },
            )
        })
        .collect())
}

pub(crate) async fn inventory(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(guid): AxumPath<u32>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let character = owned_character(pool, account.id, guid).await?;
    let rows = sqlx::query_as::<_, InventoryRow>(
        "SELECT ii.guid AS item_guid, ii.itemEntry AS item_entry, CAST(ii.count AS SIGNED) AS count, \
         ci.bag AS bag, CAST(ci.slot AS SIGNED) AS slot, CAST(b.slot AS SIGNED) AS bag_slot \
         FROM character_inventory ci JOIN item_instance ii ON ii.guid = ci.item \
         LEFT JOIN character_inventory b ON b.guid = ci.guid AND b.item = ci.bag AND b.bag = 0 \
         WHERE ci.guid = ? ORDER BY ci.bag, ci.slot",
    )
    .bind(character.guid)
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("inventory lookup error: {err}");
        ApiError::internal("No se pudo consultar el inventario del personaje.")
    })?;

    let mut classified = Vec::new();
    for row in rows {
        let location = if row.bag == 0 {
            match row.slot {
                0..=18 => Some("Equipo"),
                23..=38 => Some("Mochila"),
                39..=62 => Some("Banco"),
                69..=86 => Some("Llavero"),
                _ => None,
            }
        } else {
            match row.bag_slot {
                Some(19..=22) => Some("Bolsa"),
                Some(63..=68) => Some("Banco"),
                _ => None,
            }
        };
        if let Some(location) = location {
            classified.push((row, location));
        }
    }
    let mut entries: Vec<u32> = classified.iter().map(|(row, _)| row.item_entry).collect();
    entries.sort_unstable();
    entries.dedup();
    let info = templates(&state, &entries).await?;
    let items: Vec<InventoryItem> = classified
        .into_iter()
        .map(|(row, location)| {
            let template = info.get(&row.item_entry);
            InventoryItem {
                item_guid: row.item_guid,
                item_entry: row.item_entry,
                count: row.count.clamp(1, u32::MAX as i64) as u32,
                bag: row.bag,
                slot: row.slot.clamp(0, u32::MAX as i64) as u32,
                location: location.to_string(),
                name: template
                    .map(|value| value.name.clone())
                    .unwrap_or_else(|| format!("Objeto #{}", row.item_entry)),
                quality: template.map(|value| value.quality).unwrap_or(0),
                item_level: template.map(|value| value.item_level).unwrap_or(0),
                icon: template.and_then(|value| value.icon.clone()),
                known: template.is_some(),
            }
        })
        .collect();
    Ok(Json(serde_json::json!({
        "character": { "guid": character.guid, "name": character.name },
        "items": items,
    })))
}

#[derive(FromRow)]
struct AuctionRow {
    id: u32,
    houseid: u32,
    item_guid: u32,
    item_entry: u32,
    count: i64,
    buyout_price: i64,
    start_bid: i64,
    last_bid: i64,
    ends_at: i64,
    owner: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuctionItem {
    id: u32,
    house_id: u8,
    item_guid: u32,
    item_entry: u32,
    count: u32,
    pub(crate) name: String,
    pub(crate) quality: u8,
    pub(crate) item_level: u16,
    buyout_price: u64,
    start_bid: u64,
    current_bid: u64,
    ends_at: u64,
    mine: bool,
}

pub(crate) async fn auctions(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<InventoryQuery>,
) -> Result<Json<serde_json::Value>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let now = super::now_seconds();
    let rows = sqlx::query_as::<_, AuctionRow>(
        "SELECT a.id AS id, CAST(a.houseid AS SIGNED) AS houseid, a.itemguid AS item_guid, \
         ii.itemEntry AS item_entry, CAST(ii.count AS SIGNED) AS count, \
         CAST(a.buyoutprice AS SIGNED) AS buyout_price, CAST(a.startbid AS SIGNED) AS start_bid, \
         CAST(a.lastbid AS SIGNED) AS last_bid, CAST(a.time AS SIGNED) AS ends_at, a.itemowner AS owner \
         FROM auctionhouse a JOIN item_instance ii ON ii.guid = a.itemguid \
         ORDER BY a.buyoutprice ASC, a.id ASC LIMIT 500",
    )
    .fetch_all(pool)
    .await
    .map_err(|err| {
        error!("auction house lookup error: {err}");
        ApiError::internal("No se pudo consultar la Casa de Subastas.")
    })?;
    let owned: Vec<u32> =
        sqlx::query_as::<_, (u32,)>("SELECT guid FROM characters WHERE account = ?")
            .bind(account.id)
            .fetch_all(pool)
            .await
            .map_err(|err| {
                error!("auction owner lookup error: {err}");
                ApiError::internal("No se pudieron comprobar tus personajes.")
            })?
            .into_iter()
            .map(|(guid,)| guid)
            .collect();
    let mut entries: Vec<u32> = rows.iter().map(|row| row.item_entry).collect();
    entries.sort_unstable();
    entries.dedup();
    let info = templates(&state, &entries).await?;
    let search = query.q.unwrap_or_default().trim().to_lowercase();
    let mut items: Vec<AuctionItem> = rows
        .into_iter()
        .filter_map(|row| {
            let ends_at = if row.ends_at > 1_000_000_000 {
                row.ends_at.max(0) as u64
            } else {
                now.saturating_add(row.ends_at.max(0) as u64)
            };
            if ends_at <= now {
                return None;
            }
            let template = info.get(&row.item_entry);
            let name = template
                .map(|value| value.name.clone())
                .unwrap_or_else(|| format!("Objeto #{}", row.item_entry));
            if !search.is_empty() && !name.to_lowercase().contains(&search) {
                return None;
            }
            Some(AuctionItem {
                id: row.id,
                house_id: row.houseid.min(u8::MAX as u32) as u8,
                item_guid: row.item_guid,
                item_entry: row.item_entry,
                count: row.count.clamp(1, u32::MAX as i64) as u32,
                name,
                quality: template.map(|value| value.quality).unwrap_or(0),
                item_level: template.map(|value| value.item_level).unwrap_or(0),
                buyout_price: row.buyout_price.max(0) as u64,
                start_bid: row.start_bid.max(0) as u64,
                current_bid: row.last_bid.max(row.start_bid).max(0) as u64,
                ends_at,
                mine: owned.contains(&row.owner),
            })
        })
        .collect();
    items.sort_by_key(|item| item.ends_at);
    Ok(Json(serde_json::json!({
        "now": now,
        "items": items,
        "readOnly": true,
    })))
}
