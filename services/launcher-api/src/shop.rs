use axum::{
    extract::{Path as AxumPath, Query, State},
    http::HeaderMap,
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, MySqlPool};
use tracing::info;

use super::{ApiError, AppState};

/// MySQL devuelve 1062 cuando colisiona el índice único de pedidos activos.
pub(crate) fn is_unique_violation(error: &sqlx::Error) -> bool {
    error
        .as_database_error()
        .map(|database| database.is_unique_violation())
        .unwrap_or(false)
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CharacterSummary {
    pub guid: u32,
    pub name: String,
    pub level: u8,
    pub race: u8,
    #[serde(rename = "class")]
    pub class_id: u8,
    pub online: bool,
    pub money: u64,
    pub xp: u32,
    #[serde(rename = "xpIntoLevel")]
    pub xp_into_level: u32,
    #[serde(rename = "xpForNextLevel")]
    pub xp_for_next_level: u32,
}

const XP_FOR_LEVEL: [u32; 80] = [
    0, 400, 900, 1400, 2100, 2800, 3600, 4500, 5400, 6500, 7600, 8700, 9800, 11000, 12300, 13600,
    15000, 16400, 17800, 19300, 20800, 22400, 24000, 25500, 27200, 28900, 30500, 32200, 33900,
    36300, 38800, 41600, 44600, 48000, 51400, 55000, 58700, 62400, 66200, 70200, 74300, 78500,
    82800, 87100, 91600, 96300, 101000, 105800, 110700, 115700, 120900, 126100, 131500, 137000,
    142500, 148200, 154000, 159900, 165800, 172000, 290000, 317000, 349000, 386000, 428000, 475000,
    527000, 585000, 648000, 717000, 1523800, 1539600, 1555700, 1571800, 1587900, 1604200, 1620700,
    1637400, 1653900, 1670800,
];

fn xp_progress(level: u8, xp: u32) -> (u32, u32) {
    if level >= 80 {
        return (0, 0);
    }
    let needed = XP_FOR_LEVEL[level as usize];
    (xp.min(needed), needed)
}

#[derive(FromRow)]
struct CharacterListRow {
    guid: u32,
    name: String,
    level: i64,
    race: i64,
    class: i64,
    online: i64,
    money: i64,
    xp: i64,
}

#[derive(FromRow)]
struct CharacterInfoRow {
    guid: u32,
    name: String,
    level: i64,
    race: i64,
    class_id: i64,
    online: i64,
    money: i64,
    riding: i64,
    account: u32,
}

#[derive(FromRow, Clone)]
pub(crate) struct CharacterInfo {
    pub guid: u32,
    pub name: String,
    pub level: u8,
    pub race: u8,
    pub class_id: u8,
    pub online: i64,
    pub money: u64,
    pub riding: u16,
    account: u32,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Requirements {
    pub level: u8,
    pub riding: u16,
    pub race_mask: u64,
    pub class_mask: u64,
    pub prof_skill: u16,
    pub prof_rank: u16,
    pub req_kind: String,
    pub req_ids: Vec<u32>,
    pub req_label: String,
}

pub(crate) fn parse_requirements(raw: Option<&str>) -> Requirements {
    raw.and_then(|value| serde_json::from_str::<Requirements>(value).ok())
        .unwrap_or_default()
}

#[derive(FromRow, Clone, Debug)]
pub(crate) struct CatalogRow {
    pub sku: String,
    pub kind: String,
    pub name: String,
    pub description: Option<String>,
    pub category: String,
    pub icon: String,
    pub preview_entry: Option<u32>,
    pub preview_display_id: Option<u32>,
    pub price_copper: u64,
    pub allow_gold: i64,
    pub allow_foc: i64,
    pub ref_id: u32,
    pub quantity: u32,
    pub requirements: Option<String>,
    pub enabled: i64,
    pub sort_order: i32,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ShopItemView {
    pub sku: String,
    pub kind: String,
    pub name: String,
    pub description: Option<String>,
    pub category: String,
    pub icon: String,
    pub preview_display_id: Option<u32>,
    pub display_id: Option<u32>,
    pub icon_name: Option<String>,
    pub price_copper: u64,
    pub allow_gold: bool,
    pub allow_foc: bool,
    #[serde(
        rename = "priceFoc",
        serialize_with = "crate::foc::serialize_centi_as_foc"
    )]
    pub price_foc_centi: i64,
    pub ref_id: u32,
    pub quantity: u32,
    pub requirements: Requirements,
    pub enabled: bool,
    pub sort_order: i32,
    pub owned: bool,
    pub available: bool,
    pub reason: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogResponse {
    pub items: Vec<ShopItemView>,
    pub categories: Vec<String>,
    pub character: Option<CharacterSummary>,
    pub shop_enabled: bool,
    pub bridge_online: bool,
    pub foc_enabled: bool,
    pub foc_name: String,
    pub foc_buy_rate_copper: u64,
}

#[derive(FromRow, Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct OrderView {
    pub id: u64,
    pub guid: u32,
    pub character_name: String,
    pub sku: String,
    pub item_name: String,
    pub kind: String,
    pub ref_id: u32,
    pub quantity: u32,
    pub price_copper: u64,
    pub currency: String,
    #[serde(
        rename = "priceFoc",
        serialize_with = "crate::foc::serialize_centi_as_foc"
    )]
    pub price_foc_centi: i64,
    pub status: String,
    pub error: Option<String>,
    #[serde(rename = "createdAt")]
    pub created_at: Option<String>,
    #[serde(rename = "processedAt")]
    pub processed_at: Option<String>,
}

pub(crate) fn characters_pool(state: &AppState) -> Result<&MySqlPool, ApiError> {
    state.characters_pool.as_ref().ok_or_else(|| {
        ApiError::unavailable("La base de personajes no está configurada en la API.")
    })
}

#[derive(FromRow, Clone)]
pub(crate) struct ShopSettings {
    pub enabled: i64,
    pub mail_subject: String,
    pub mail_body: String,
}

pub(crate) async fn load_settings(state: &AppState) -> Result<ShopSettings, ApiError> {
    let pool = characters_pool(state)?;
    let row = sqlx::query_as::<_, ShopSettings>(
        "SELECT enabled, mail_subject, mail_body FROM shop_settings WHERE id = 1 LIMIT 1",
    )
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        ApiError::internal(format!(
            "No se pudo consultar la configuración de la tienda: {error}"
        ))
    })?;
    Ok(row.unwrap_or_else(|| ShopSettings {
        enabled: 1,
        mail_subject: "Compra en Forja del Reino".to_string(),
        mail_body:
            "Has comprado {item} x{quantity}. El artículo llega por correo del reino. ¡Disfrútalo!"
                .to_string(),
    }))
}

#[derive(Clone, Copy)]
pub(crate) struct BridgeStatus {
    pub online: bool,
    pub last_seen: u64,
    pub online_players: u32,
}

pub(crate) async fn bridge_status(state: &AppState) -> Result<BridgeStatus, ApiError> {
    let pool = characters_pool(state)?;
    let row: Option<(u64, u32)> = sqlx::query_as(
        "SELECT last_seen, online_players FROM shop_bridge_heartbeat WHERE id = 1 LIMIT 1",
    )
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        ApiError::internal(format!(
            "No se pudo consultar el puente de la tienda: {error}"
        ))
    })?;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0);
    let (last_seen, online_players) = row.unwrap_or((0, 0));
    Ok(BridgeStatus {
        online: last_seen > 0 && now.saturating_sub(last_seen) <= 15,
        last_seen,
        online_players,
    })
}

pub(crate) async fn write_audit(
    state: &AppState,
    account_id: u32,
    action: &str,
    target: Option<&str>,
    detail: Option<&str>,
) -> Result<(), ApiError> {
    let pool = characters_pool(state)?;
    let detail = detail.map(|value| value.chars().take(500).collect::<String>());
    sqlx::query(
        "INSERT INTO shop_admin_audit (account_id, action, target, detail) VALUES (?, ?, ?, ?)",
    )
    .bind(account_id)
    .bind(action.chars().take(64).collect::<String>())
    .bind(target.map(|value| value.chars().take(128).collect::<String>()))
    .bind(detail)
    .execute(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo guardar la auditoría: {error}")))?;
    Ok(())
}

fn pool_for_catalog(state: &AppState) -> Result<&MySqlPool, ApiError> {
    characters_pool(state)
}

pub(crate) async fn character_info(
    state: &AppState,
    account_id: u32,
    guid: u32,
) -> Result<CharacterInfo, ApiError> {
    let pool = characters_pool(state)?;
    let row = sqlx::query_as::<_, CharacterInfoRow>(
        "SELECT c.guid, CAST(c.name AS CHAR) AS name, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.level ELSE c.level END AS SIGNED) AS level, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.race ELSE c.race END AS SIGNED) AS race, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.class ELSE c.class END AS SIGNED) AS class_id, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN 1 ELSE 0 END AS SIGNED) AS online, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.money ELSE c.money END AS SIGNED) AS money, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.riding ELSE COALESCE((SELECT value FROM character_skills WHERE guid = c.guid AND skill = 762 LIMIT 1), 0) END AS SIGNED) AS riding, \
         c.account \
         FROM characters c LEFT JOIN shop_character_state s ON s.guid = c.guid \
         WHERE c.guid = ? AND c.account = ? LIMIT 1",
    )
    .bind(guid)
    .bind(account_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar el personaje: {error}")))?
    .ok_or_else(|| ApiError::not_found("El personaje no existe o no pertenece a esta cuenta."))?;
    if row.account != account_id {
        return Err(ApiError::not_found(
            "El personaje no existe o no pertenece a esta cuenta.",
        ));
    }
    Ok(CharacterInfo {
        guid: row.guid,
        name: row.name,
        level: row.level.clamp(0, u8::MAX as i64) as u8,
        race: row.race.clamp(0, u8::MAX as i64) as u8,
        class_id: row.class_id.clamp(0, u8::MAX as i64) as u8,
        online: row.online,
        money: row.money.max(0) as u64,
        riding: row.riding.clamp(0, u16::MAX as i64) as u16,
        account: row.account,
    })
}

fn summary_from_info(info: &CharacterInfo) -> CharacterSummary {
    CharacterSummary {
        guid: info.guid,
        name: info.name.clone(),
        level: info.level,
        race: info.race,
        class_id: info.class_id,
        online: info.online != 0,
        money: info.money,
        xp: 0,
        xp_into_level: 0,
        xp_for_next_level: 0,
    }
}

pub(crate) async fn characters(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Result<Json<Vec<CharacterSummary>>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = characters_pool(&state)?;
    let rows = sqlx::query_as::<_, CharacterListRow>(
        "SELECT c.guid, CAST(c.name AS CHAR) AS name, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.level ELSE c.level END AS SIGNED) AS level, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.race ELSE c.race END AS SIGNED) AS race, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.class ELSE c.class END AS SIGNED) AS class, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN 1 ELSE c.online END AS SIGNED) AS online, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.money ELSE c.money END AS SIGNED) AS money, \
         CAST(c.xp AS SIGNED) AS xp \
         FROM characters c LEFT JOIN shop_character_state s ON s.guid = c.guid \
         WHERE c.account = ? ORDER BY c.level DESC, c.name ASC",
    )
    .bind(account.id)
    .fetch_all(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudieron consultar los personajes: {error}")))?;
    Ok(Json(
        rows.into_iter()
            .map(|row| {
                let level = row.level.clamp(0, u8::MAX as i64) as u8;
                let xp = row.xp.max(0) as u32;
                let (xp_into_level, xp_for_next_level) = xp_progress(level, xp);
                CharacterSummary {
                    guid: row.guid,
                    name: row.name,
                    level,
                    race: row.race.clamp(0, u8::MAX as i64) as u8,
                    class_id: row.class.clamp(0, u8::MAX as i64) as u8,
                    online: row.online != 0,
                    money: row.money.max(0) as u64,
                    xp,
                    xp_into_level,
                    xp_for_next_level,
                }
            })
            .collect(),
    ))
}

fn mask_allows(mask: u64, id: u8) -> bool {
    if mask == 0 {
        return true;
    }
    id >= 1 && id <= 64 && (mask & (1_u64 << (id - 1))) != 0
}

async fn has_any_achievement(state: &AppState, guid: u32, ids: &[u32]) -> Result<bool, ApiError> {
    if ids.is_empty() {
        return Ok(false);
    }
    let pool = characters_pool(state)?;
    for id in ids {
        let exists: Option<(u32,)> = sqlx::query_as(
            "SELECT achievement FROM character_achievement WHERE guid = ? AND achievement = ? LIMIT 1",
        )
        .bind(guid)
        .bind(*id)
        .fetch_optional(pool)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo comprobar el logro: {error}")))?;
        if exists.is_some() {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(crate) async fn evaluate_item(
    state: &AppState,
    info: &CharacterInfo,
    row: &CatalogRow,
    owned: bool,
    foc_balance_centi: i64,
    economy: &super::economy::EconomySettings,
) -> Result<(bool, Option<String>), ApiError> {
    let req = parse_requirements(row.requirements.as_deref());
    if owned {
        return Ok((false, Some("Ya tienes este artículo.".to_string())));
    }
    if let Some(reason) = requirement_text_with_state(state, info, &req).await? {
        return Ok((false, Some(reason)));
    }
    if req.req_kind == "achievement" && !has_any_achievement(state, info.guid, &req.req_ids).await?
    {
        return Ok((
            false,
            Some(if req.req_label.is_empty() {
                "Requiere completar un logro que aún no tienes.".to_string()
            } else {
                format!("Requiere el logro «{}».", req.req_label)
            }),
        ));
    }
    if req.req_kind == "hardcore" {
        let pool = characters_pool(state)?;
        let row: Option<(u32,)> = sqlx::query_as("SELECT guid FROM mod_challenges_character WHERE guid = ? AND challenge = 1 AND state = 2 LIMIT 1")
            .bind(info.guid)
            .fetch_optional(pool)
            .await
            .map_err(|error| ApiError::internal(format!("No se pudo comprobar el estado Hardcore: {error}")))?;
        if row.is_none() {
            return Ok((
                false,
                Some("Exclusivo de Hardcore: completa el desafío con vida.".to_string()),
            ));
        }
    }
    let allow_gold = row.allow_gold != 0;
    let allow_foc = row.allow_foc != 0;
    if !allow_gold && !allow_foc {
        return Ok((
            false,
            Some("Este producto no tiene una moneda de pago configurada.".to_string()),
        ));
    }
    let can_pay_gold = allow_gold && info.money >= row.price_copper;
    let foc_price =
        crate::foc::foc_price_centi_from_copper(row.price_copper, economy.buy_rate_copper);
    let can_pay_foc = allow_foc
        && economy.enabled
        && foc_price
            .map(|price| foc_balance_centi >= price)
            .unwrap_or(false);
    if can_pay_gold || can_pay_foc {
        return Ok((true, None));
    }
    let mut reasons: Vec<String> = Vec::new();
    if allow_gold && info.money < row.price_copper {
        reasons.push(format!(
            "Oro insuficiente: te faltan {}.",
            format_money(row.price_copper - info.money)
        ));
    }
    if allow_foc {
        if !economy.enabled {
            reasons.push(format!(
                "El pago con {} está desactivado temporalmente.",
                economy.name
            ));
        } else if let Some(price) = foc_price {
            if foc_balance_centi < price {
                reasons.push(format!(
                    "Saldo {} insuficiente: te faltan {} {}.",
                    economy.name,
                    crate::foc::format_centi(price - foc_balance_centi),
                    economy.name
                ));
            }
        } else {
            reasons.push(format!(
                "No se pudo calcular el precio en {}.",
                economy.name
            ));
        }
    }
    Ok((false, Some(reasons.join(" "))))
}

fn format_money(copper: u64) -> String {
    let gold = copper / 10_000;
    let silver = (copper / 100) % 100;
    let coppers = copper % 100;
    if gold > 0 {
        format!("{gold}g {silver}s {coppers}c")
    } else if silver > 0 {
        format!("{silver}s {coppers}c")
    } else {
        format!("{coppers}c")
    }
}

async fn requirement_text_with_state(
    state: &AppState,
    info: &CharacterInfo,
    req: &Requirements,
) -> Result<Option<String>, ApiError> {
    if info.level < req.level {
        return Ok(Some(format!(
            "Requiere nivel {} (tu personaje es nivel {}).",
            req.level, info.level
        )));
    }
    let pool = characters_pool(state)?;
    if info.riding < req.riding {
        return Ok(Some(format!(
            "Requiere jinete {} (actual {}).",
            req.riding, info.riding
        )));
    }
    if !mask_allows(req.race_mask, info.race) {
        return Ok(Some(
            "Esta montura no está disponible para la raza de tu personaje.".to_string(),
        ));
    }
    if !mask_allows(req.class_mask, info.class_id) {
        return Ok(Some(
            "Esta montura no está disponible para la clase de tu personaje.".to_string(),
        ));
    }
    if req.prof_skill > 0 {
        let row: Option<(u16,)> = sqlx::query_as(
            "SELECT value FROM character_skills WHERE guid = ? AND skill = ? LIMIT 1",
        )
        .bind(info.guid)
        .bind(req.prof_skill)
        .fetch_optional(pool)
        .await
        .map_err(|error| {
            ApiError::internal(format!("No se pudo comprobar la profesión: {error}"))
        })?;
        let value = row.map(|value| value.0).unwrap_or(0);
        if value < req.prof_rank {
            return Ok(Some(format!(
                "Requiere habilidad de profesión {} (actual {}).",
                req.prof_rank, value
            )));
        }
    }
    Ok(None)
}

async fn is_owned(state: &AppState, guid: u32, row: &CatalogRow) -> Result<bool, ApiError> {
    if row.kind != "mount" {
        return Ok(false);
    }
    let pool = characters_pool(state)?;
    let known: Option<(u32,)> =
        sqlx::query_as("SELECT spell FROM character_spell WHERE guid = ? AND spell = ? LIMIT 1")
            .bind(guid)
            .bind(row.ref_id)
            .fetch_optional(pool)
            .await
            .map_err(|error| {
                ApiError::internal(format!("No se pudo comprobar la montura: {error}"))
            })?;
    if known.is_some() {
        return Ok(true);
    }
    let bought: Option<(u64,)> = sqlx::query_as(
        "SELECT id FROM shop_orders WHERE guid = ? AND sku = ? AND status = 'completed' LIMIT 1",
    )
    .bind(guid)
    .bind(&row.sku)
    .fetch_optional(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo comprobar el historial: {error}")))?;
    Ok(bought.is_some())
}

#[derive(Deserialize)]
pub struct CatalogQuery {
    pub character_guid: Option<u32>,
}

pub(crate) async fn load_catalog_rows(
    state: &AppState,
    include_disabled: bool,
) -> Result<Vec<CatalogRow>, ApiError> {
    let pool = pool_for_catalog(state)?;
    let sql = if include_disabled {
        "SELECT sku, kind, name, description, category, icon, preview_entry, preview_display_id, price_copper, allow_gold, allow_foc, ref_id, quantity, requirements, enabled, sort_order FROM shop_items ORDER BY sort_order ASC, name ASC"
    } else {
        "SELECT sku, kind, name, description, category, icon, preview_entry, preview_display_id, price_copper, allow_gold, allow_foc, ref_id, quantity, requirements, enabled, sort_order FROM shop_items WHERE enabled = 1 ORDER BY sort_order ASC, name ASC"
    };
    sqlx::query_as::<_, CatalogRow>(sql)
        .fetch_all(pool)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo cargar el catálogo: {error}")))
}

pub(crate) fn view_for(
    row: &CatalogRow,
    owned: bool,
    available: bool,
    reason: Option<String>,
    buy_rate_copper: u64,
) -> ShopItemView {
    ShopItemView {
        sku: row.sku.clone(),
        kind: row.kind.clone(),
        name: row.name.clone(),
        description: row.description.clone(),
        category: row.category.clone(),
        icon: row.icon.clone(),
        preview_display_id: row.preview_display_id,
        display_id: None,
        icon_name: None,
        price_copper: row.price_copper,
        allow_gold: row.allow_gold != 0,
        allow_foc: row.allow_foc != 0,
        price_foc_centi: crate::foc::foc_price_centi_from_copper(row.price_copper, buy_rate_copper)
            .unwrap_or(0),
        ref_id: row.ref_id,
        quantity: row.quantity,
        requirements: parse_requirements(row.requirements.as_deref()),
        enabled: row.enabled != 0,
        sort_order: row.sort_order,
        owned,
        available,
        reason,
    }
}

pub(crate) async fn catalog(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CatalogQuery>,
) -> Result<Json<CatalogResponse>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let rows = load_catalog_rows(&state, false).await?;
    let item_entries: Vec<u32> = rows
        .iter()
        .filter(|row| row.kind == "item_mail")
        .map(|row| row.ref_id)
        .collect();
    let item_templates = super::inventory::templates(&state, &item_entries).await?;
    let mut mount_displays: Vec<u32> = rows
        .iter()
        .filter(|row| row.kind == "mount")
        .filter_map(|row| row.preview_display_id.filter(|id| *id > 0))
        .collect();
    mount_displays.sort_unstable();
    mount_displays.dedup();
    let mount_icons =
        super::inventory::display_icon_names(&state, &mount_displays).await?;
    let settings = load_settings(&state).await?;
    let pool = characters_pool(&state)?;
    let economy = super::economy::load_settings(pool).await?;
    let foc_balance_centi: i64 = sqlx::query_scalar(
        "SELECT CAST(COALESCE((SELECT foc_balance_centi FROM economy_wallets WHERE account_id = ?), 0) AS SIGNED)",
    )
    .bind(account.id)
    .fetch_one(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar la cartera FOC: {error}")))?;
    let bridge = bridge_status(&state).await?;
    let mut character_summary = None;
    let mut info = None;
    if let Some(guid) = query.character_guid {
        let found = character_info(&state, account.id, guid).await?;
        character_summary = Some(summary_from_info(&found));
        info = Some(found);
    }
    let mut items = Vec::with_capacity(rows.len());
    for row in &rows {
        let mut owned = false;
        let mut available = false;
        let mut reason = None;
        if let Some(info) = &info {
            owned = is_owned(&state, info.guid, row).await?;
            let (can, why) =
                evaluate_item(&state, info, row, owned, foc_balance_centi, &economy).await?;
            available = can;
            reason = why;
        } else {
            reason = Some("Selecciona un personaje en la barra superior.".to_string());
        }
        if settings.enabled == 0 {
            available = false;
            reason = Some("La tienda está temporalmente en mantenimiento.".to_string());
        }
        let (display_id, icon_name) = match row.kind.as_str() {
            "item_mail" => match item_templates.get(&row.ref_id) {
                Some(template) if template.display_id > 0 => {
                    (Some(template.display_id), template.icon_name.clone())
                }
                _ => (None, None),
            },
            "mount" => {
                let display_id = row.preview_display_id.filter(|id| *id > 0);
                let icon_name = display_id.and_then(|id| mount_icons.get(&id).cloned());
                (display_id, icon_name)
            }
            _ => (None, None),
        };
        let mut item = view_for(
            row,
            owned,
            available,
            reason,
            economy.buy_rate_copper,
        );
        item.display_id = display_id;
        item.icon_name = icon_name;
        items.push(item);
    }
    let mut categories: Vec<String> = items.iter().map(|item| item.category.clone()).collect();
    categories.sort();
    categories.dedup();
    Ok(Json(CatalogResponse {
        items,
        categories,
        character: character_summary,
        shop_enabled: settings.enabled != 0,
        bridge_online: bridge.online,
        foc_enabled: economy.enabled,
        foc_name: economy.name.clone(),
        foc_buy_rate_copper: economy.buy_rate_copper,
    }))
}

#[derive(Deserialize)]
pub struct CreateOrderRequest {
    pub guid: u32,
    pub sku: String,
    #[serde(default)]
    pub currency: Option<String>,
    #[serde(default, rename = "expectedPriceCopper")]
    pub expected_price_copper: Option<u64>,
    #[serde(default, rename = "expectedPriceFocCenti")]
    pub expected_price_foc_centi: Option<i64>,
}

#[derive(Deserialize)]
pub struct OrdersQuery {
    pub guid: Option<u32>,
}

pub(crate) async fn create_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<CreateOrderRequest>,
) -> Result<Json<OrderView>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = characters_pool(&state)?;
    let settings = load_settings(&state).await?;
    if settings.enabled == 0 {
        return Err(ApiError::unavailable(
            "La tienda está temporalmente en mantenimiento. Inténtalo más tarde.",
        ));
    }
    let bridge = bridge_status(&state).await?;
    if !bridge.online {
        return Err(ApiError::unavailable(
            "El puente de la tienda no responde en este momento. Inténtalo en unos segundos.",
        ));
    }
    let sku = payload.sku.trim();
    let row = sqlx::query_as::<_, CatalogRow>(
        "SELECT sku, kind, name, description, category, icon, preview_entry, preview_display_id, price_copper, allow_gold, allow_foc, ref_id, quantity, requirements, enabled, sort_order FROM shop_items WHERE sku = ? AND enabled = 1 LIMIT 1",
    )
    .bind(sku)
    .fetch_optional(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar el producto: {error}")))?
    .ok_or_else(|| ApiError::not_found("El producto no existe o está desactivado."))?;
    if !matches!(row.kind.as_str(), "mount" | "item_mail") {
        return Err(ApiError::bad_request("Tipo de producto no soportado."));
    }
    let info = character_info(&state, account.id, payload.guid).await?;
    let owned = is_owned(&state, info.guid, &row).await?;
    let economy = super::economy::load_settings(pool).await?;
    let wallet_balance: i64 = sqlx::query_scalar(
        "SELECT CAST(COALESCE((SELECT foc_balance_centi FROM economy_wallets WHERE account_id = ?), 0) AS SIGNED)",
    )
    .bind(account.id)
    .fetch_one(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar la cartera FOC: {error}")))?;
    let (available, reason) =
        evaluate_item(&state, &info, &row, owned, wallet_balance, &economy).await?;
    if !available {
        return Err(ApiError::bad_request(reason.unwrap_or_else(|| {
            "El personaje no puede comprar este producto.".to_string()
        })));
    }
    let requested = payload
        .currency
        .as_deref()
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty());
    let currency = match requested.as_deref() {
        None => {
            if row.allow_gold != 0 && row.allow_foc != 0 {
                return Err(ApiError::bad_request(
                    "Este artículo admite oro y FOC: elige una moneda de pago.",
                ));
            } else if row.allow_gold != 0 {
                "gold"
            } else if row.allow_foc != 0 {
                "foc"
            } else {
                return Err(ApiError::bad_request(
                    "Este producto no tiene una moneda de pago configurada.",
                ));
            }
        }
        Some("gold") if row.allow_gold != 0 => "gold",
        Some("gold") => {
            return Err(ApiError::bad_request(
                "Este artículo no se puede comprar con oro.",
            ));
        }
        Some("foc") if row.allow_foc != 0 => "foc",
        Some("foc") => {
            return Err(ApiError::bad_request(
                "Este artículo no se puede comprar con FOC.",
            ));
        }
        Some(_) => {
            return Err(ApiError::bad_request(
                "Moneda de pago no válida. Usa 'gold' o 'foc'.",
            ));
        }
    };
    let price_foc_centi = if currency == "foc" {
        if !economy.enabled {
            return Err(ApiError::bad_request(
                "El pago con FOC está desactivado temporalmente.",
            ));
        }
        let price =
            crate::foc::foc_price_centi_from_copper(row.price_copper, economy.buy_rate_copper)
                .ok_or_else(|| {
                    ApiError::bad_request("No se pudo calcular el precio del artículo en FOC.")
                })?;
        if price > crate::foc::MAX_WALLET_CENTI {
            return Err(ApiError::bad_request(
                "El precio en FOC del artículo supera el máximo seguro de la cartera.",
            ));
        }
        if wallet_balance < price {
            return Err(ApiError::bad_request(format!(
                "Saldo FOC insuficiente: necesitas {} FOC y tienes {} FOC disponibles.",
                crate::foc::format_centi(price),
                crate::foc::format_centi(wallet_balance.max(0))
            )));
        }
        price
    } else {
        if info.money < row.price_copper {
            return Err(ApiError::bad_request(format!(
                "Oro insuficiente: te faltan {}.",
                format_money(row.price_copper - info.money)
            )));
        }
        0
    };
    if let Some(expected) = payload.expected_price_copper {
        if expected != row.price_copper {
            return Err(ApiError::conflict(
                "El precio del producto cambió. Actualiza el catálogo y vuelve a confirmar.",
            ));
        }
    }
    if currency == "foc" {
        if let Some(expected) = payload.expected_price_foc_centi {
            if expected != price_foc_centi {
                return Err(ApiError::conflict(
                    "El precio en FOC cambió por la tasa de cambio vigente. Actualiza el catálogo y vuelve a confirmar.",
                ));
            }
        }
    }
    let pending: Option<(u64,)> = sqlx::query_as("SELECT id FROM shop_orders WHERE guid = ? AND sku = ? AND status IN ('pending','processing') LIMIT 1")
        .bind(info.guid)
        .bind(&row.sku)
        .fetch_optional(pool)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo comprobar el pedido pendiente: {error}")))?;
    if let Some((id,)) = pending {
        return Err(ApiError::conflict(format!(
            "Ya hay una compra en proceso para este artículo (pedido #{id})."
        )));
    }
    let mut transaction = pool
        .begin()
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo iniciar la compra: {error}")))?;
    if currency == "foc" && price_foc_centi > 0 {
        let reserved = sqlx::query(
            "UPDATE economy_wallets SET foc_balance_centi = foc_balance_centi - ?, foc_reserved_centi = foc_reserved_centi + ? WHERE account_id = ? AND foc_balance_centi >= ?",
        )
        .bind(price_foc_centi)
        .bind(price_foc_centi)
        .bind(account.id)
        .bind(price_foc_centi)
        .execute(&mut *transaction)
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo reservar el saldo FOC: {error}")))?;
        if reserved.rows_affected() == 0 {
            return Err(ApiError::bad_request(
                "Saldo FOC insuficiente para completar la compra.",
            ));
        }
    }
    let inserted = sqlx::query(
        "INSERT INTO shop_orders (account_id, guid, character_name, sku, item_name, kind, ref_id, quantity, price_copper, currency, price_foc_centi, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')",
    )
    .bind(account.id)
    .bind(info.guid)
    .bind(&info.name)
    .bind(&row.sku)
    .bind(&row.name)
    .bind(&row.kind)
    .bind(row.ref_id)
    .bind(row.quantity)
    .bind(row.price_copper)
    .bind(currency)
    .bind(price_foc_centi)
    .execute(&mut *transaction)
    .await;
    let result = match inserted {
        Ok(result) => result,
        Err(error) if is_unique_violation(&error) => {
            // La transacción se descarta y, con ella, cualquier reserva FOC recién hecha.
            return Err(ApiError::conflict(
                "Ya hay una compra en proceso para este artículo.",
            ));
        }
        Err(error) => {
            return Err(ApiError::internal(format!(
                "No se pudo crear el pedido: {error}"
            )));
        }
    };
    let id = result.last_insert_id();
    transaction
        .commit()
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo confirmar el pedido: {error}")))?;
    info!(
        "Pedido de tienda creado: #{id} cuenta {} personaje {} sku {} moneda {}",
        account.id, info.guid, row.sku, currency
    );
    let order = fetch_order_by_id(&state, account.id, id).await?;
    Ok(Json(order))
}

async fn fetch_order_by_id(
    state: &AppState,
    account_id: u32,
    id: u64,
) -> Result<OrderView, ApiError> {
    let pool = characters_pool(state)?;
    sqlx::query_as::<_, OrderView>(
        "SELECT id, guid, character_name, sku, item_name, kind, ref_id, quantity, price_copper, currency, CAST(price_foc_centi AS SIGNED) AS price_foc_centi, status, error, \
         DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, \
         DATE_FORMAT(processed_at, '%Y-%m-%dT%H:%i:%sZ') AS processed_at \
         FROM shop_orders WHERE id = ? AND account_id = ? LIMIT 1",
    )
    .bind(id)
    .bind(account_id)
    .fetch_optional(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudo consultar el pedido: {error}")))?
    .ok_or_else(|| ApiError::not_found("Pedido no encontrado."))
}

pub(crate) async fn get_order(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(id): AxumPath<u64>,
) -> Result<Json<OrderView>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    Ok(Json(fetch_order_by_id(&state, account.id, id).await?))
}

pub(crate) async fn list_orders(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<OrdersQuery>,
) -> Result<Json<Vec<OrderView>>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = characters_pool(&state)?;
    let rows = if let Some(guid) = query.guid {
        sqlx::query_as::<_, OrderView>(
            "SELECT id, guid, character_name, sku, item_name, kind, ref_id, quantity, price_copper, currency, CAST(price_foc_centi AS SIGNED) AS price_foc_centi, status, error, \
             DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, DATE_FORMAT(processed_at, '%Y-%m-%dT%H:%i:%sZ') AS processed_at \
             FROM shop_orders WHERE account_id = ? AND guid = ? ORDER BY id DESC LIMIT 50",
        )
        .bind(account.id)
        .bind(guid)
        .fetch_all(pool)
        .await
    } else {
        sqlx::query_as::<_, OrderView>(
            "SELECT id, guid, character_name, sku, item_name, kind, ref_id, quantity, price_copper, currency, CAST(price_foc_centi AS SIGNED) AS price_foc_centi, status, error, \
             DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, DATE_FORMAT(processed_at, '%Y-%m-%dT%H:%i:%sZ') AS processed_at \
             FROM shop_orders WHERE account_id = ? ORDER BY id DESC LIMIT 50",
        )
        .bind(account.id)
        .fetch_all(pool)
        .await
    }
    .map_err(|error| ApiError::internal(format!("No se pudo consultar el historial: {error}")))?;
    Ok(Json(rows))
}

pub(crate) async fn admin_orders(state: &AppState) -> Result<Vec<OrderView>, ApiError> {
    let pool = characters_pool(state)?;
    sqlx::query_as::<_, OrderView>(
        "SELECT id, guid, character_name, sku, item_name, kind, ref_id, quantity, price_copper, currency, CAST(price_foc_centi AS SIGNED) AS price_foc_centi, status, error, \
         DATE_FORMAT(created_at, '%Y-%m-%dT%H:%i:%sZ') AS created_at, DATE_FORMAT(processed_at, '%Y-%m-%dT%H:%i:%sZ') AS processed_at \
         FROM shop_orders ORDER BY id DESC LIMIT 100",
    )
    .fetch_all(pool)
    .await
    .map_err(|error| ApiError::internal(format!("No se pudieron consultar los pedidos: {error}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn catalog_row(kind: &str, icon: &str) -> CatalogRow {
        CatalogRow {
            sku: format!("{kind}_test"),
            kind: kind.to_string(),
            name: "Artículo de prueba".to_string(),
            description: None,
            category: "Pruebas".to_string(),
            icon: icon.to_string(),
            preview_entry: None,
            preview_display_id: (kind == "mount").then_some(2404),
            price_copper: 1234,
            allow_gold: 1,
            allow_foc: 0,
            ref_id: 458,
            quantity: 1,
            requirements: None,
            enabled: 1,
            sort_order: 0,
        }
    }

    #[test]
    fn shop_item_keeps_legacy_icon_and_exposes_optional_visual_fields() {
        let row = catalog_row("mount", "mount");
        let mut item = view_for(&row, false, true, None, 100);
        item.display_id = Some(2404);
        item.icon_name = Some("ability_mount_charger".to_string());
        let value = serde_json::to_value(item).unwrap();
        assert_eq!(value["displayId"], 2404);
        assert_eq!(value["iconName"], "ability_mount_charger");
        assert_eq!(value["icon"], "mount");
        assert_eq!(value["previewDisplayId"], 2404);
        assert_eq!(value["sku"], "mount_test");
        assert_eq!(value["available"], true);
    }

    #[test]
    fn shop_item_serializes_missing_visual_data_as_null() {
        let item = view_for(&catalog_row("item_mail", "item"), false, false, None, 100);
        let value = serde_json::to_value(item).unwrap();
        assert_eq!(value.get("displayId"), Some(&serde_json::Value::Null));
        assert_eq!(value.get("iconName"), Some(&serde_json::Value::Null));
        assert_eq!(value["icon"], "item");
        assert_eq!(value["previewDisplayId"], serde_json::Value::Null);
    }
}
