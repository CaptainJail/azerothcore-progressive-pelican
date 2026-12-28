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
    display_id: i64,
    icon_name: Option<String>,
}

#[derive(Clone)]
pub(crate) struct TemplateInfo {
    pub(crate) name: String,
    pub(crate) quality: u8,
    pub(crate) item_level: u16,
    pub(crate) display_id: u32,
    pub(crate) icon_name: Option<String>,
}

/// Deja solo el nombre seguro del BLP: sin ruta, extensión ni mayúsculas.
/// Es la misma normalización que `normalizeIconName` del visor del launcher.
pub(crate) fn normalize_icon_name(raw: Option<&str>) -> Option<String> {
    let raw = raw?.trim().replace('\\', "/");
    let mut name = raw.rsplit('/').next()?.to_ascii_lowercase();
    if name.ends_with(".blp") {
        name.truncate(name.len() - 4);
    }
    (!name.is_empty()
        && name.len() <= 80
        && name
            .bytes()
            .all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_'))
    .then_some(name)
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
    display_id: u32,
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
        "SELECT t.entry AS entry, t.name AS name, CAST(t.quality AS SIGNED) AS quality, \
         CAST(t.ItemLevel AS SIGNED) AS item_level, CAST(t.displayid AS SIGNED) AS display_id, \
         d.InventoryIcon_1 AS icon_name \
         FROM item_template t LEFT JOIN itemdisplayinfo_dbc d ON d.ID = t.displayid \
         WHERE t.entry IN ({placeholders})"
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
                    display_id: row.display_id.max(0) as u32,
                    icon_name: normalize_icon_name(row.icon_name.as_deref()),
                },
            )
        })
        .collect())
}

/// Resuelve el icono de un `ItemDisplayInfo` por su ID (por ejemplo la vista
/// previa de una montura). Los IDs ausentes o los nombres inválidos se omiten
/// para que el llamador pueda devolver `null` y el launcher use su fallback.
pub(crate) async fn display_icon_names(
    state: &AppState,
    display_ids: &[u32],
) -> Result<HashMap<u32, String>, ApiError> {
    if display_ids.is_empty() {
        return Ok(HashMap::new());
    }
    let Some(world_pool) = state.world_pool.as_ref() else {
        return Ok(HashMap::new());
    };
    let placeholders = vec!["?"; display_ids.len()].join(",");
    let sql = format!(
        "SELECT d.ID AS display_id, d.InventoryIcon_1 AS icon_name \
         FROM itemdisplayinfo_dbc d WHERE d.ID IN ({placeholders})"
    );
    let mut query = sqlx::query_as::<_, (u32, Option<String>)>(&sql);
    for id in display_ids {
        query = query.bind(id);
    }
    let rows = query.fetch_all(world_pool).await.map_err(|err| {
        error!("display icon lookup error: {err}");
        ApiError::internal("No se pudo consultar el catálogo de iconos de objetos.")
    })?;
    Ok(rows
        .into_iter()
        .filter_map(|(display_id, icon_name)| {
            normalize_icon_name(icon_name.as_deref()).map(|name| (display_id, name))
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
                display_id: template.map(|value| value.display_id).unwrap_or(0),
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
    display_id: Option<u32>,
    icon_name: Option<String>,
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
                display_id: template.and_then(|value| (value.display_id > 0).then_some(value.display_id)),
                icon_name: template.and_then(|value| value.icon_name.clone()),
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_blp_icon_names_like_the_launcher_viewer() {
        assert_eq!(
            normalize_icon_name(Some(r"Interface\Icons\INV_Misc_QuestionMark.blp")),
            Some("inv_misc_questionmark".to_string())
        );
        assert_eq!(
            normalize_icon_name(Some("Interface/Icons/Ability_Mount_Charger.BLP")),
            Some("ability_mount_charger".to_string())
        );
        assert_eq!(
            normalize_icon_name(Some("  INV_Sword_04  ")),
            Some("inv_sword_04".to_string())
        );
        assert_eq!(normalize_icon_name(None), None);
        assert_eq!(normalize_icon_name(Some("   ")), None);
        assert_eq!(normalize_icon_name(Some(r"Interface\Icons\.blp")), None);
        assert_eq!(normalize_icon_name(Some("bad-name.blp")), None);
        assert_eq!(normalize_icon_name(Some("icono con espacio")), None);
        assert_eq!(normalize_icon_name(Some("icono.png")), None);
        assert_eq!(normalize_icon_name(Some(&"a".repeat(81))), None);
        assert_eq!(
            normalize_icon_name(Some(&format!("{}.blp", "a".repeat(80)))),
            Some("a".repeat(80))
        );
    }

    #[test]
    fn auction_items_expose_optional_visual_fields_without_changing_existing_shape() {
        let with_visual = AuctionItem {
            id: 11,
            house_id: 2,
            item_guid: 22,
            item_entry: 19019,
            count: 1,
            name: "Thunderfury".to_string(),
            quality: 5,
            item_level: 80,
            display_id: Some(30606),
            icon_name: Some("inv_sword_39".to_string()),
            buyout_price: 1000,
            start_bid: 500,
            current_bid: 500,
            ends_at: 1_900_000_000,
            mine: false,
        };
        let value = serde_json::to_value(&with_visual).unwrap();
        assert_eq!(value["displayId"], 30606);
        assert_eq!(value["iconName"], "inv_sword_39");
        assert_eq!(value["itemEntry"], 19019);
        assert_eq!(value["itemGuid"], 22);
        assert_eq!(value["currentBid"], 500);
        assert_eq!(value["mine"], false);

        let without_visual = AuctionItem {
            display_id: None,
            icon_name: None,
            ..with_visual
        };
        let value = serde_json::to_value(&without_visual).unwrap();
        assert_eq!(value.get("displayId"), Some(&serde_json::Value::Null));
        assert_eq!(value.get("iconName"), Some(&serde_json::Value::Null));
        assert_eq!(value["name"], "Thunderfury");
    }
}
