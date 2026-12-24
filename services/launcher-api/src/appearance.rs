use axum::{
    extract::{Path as AxumPath, State},
    http::HeaderMap,
    Json,
};
use serde::Serialize;
use sqlx::{FromRow, MySqlPool};
use tracing::error;

use super::{ApiError, AppState};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct EquippedItem {
    slot: u8,
    item_entry: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CharacterAppearanceResponse {
    guid: u32,
    race: u8,
    gender: u8,
    #[serde(rename = "class")]
    class_id: u8,
    skin: u8,
    face: u8,
    hair_style: u8,
    hair_color: u8,
    facial_style: u8,
    items: Vec<EquippedItem>,
    portrait_hash: String,
}

#[derive(FromRow)]
struct AppearanceRow {
    race: i64,
    gender: i64,
    class_id: i64,
    skin: i64,
    face: i64,
    hair_style: i64,
    hair_color: i64,
    facial_style: i64,
}

#[derive(FromRow)]
struct EquippedItemRow {
    slot: i64,
    item_entry: i64,
}

pub(crate) async fn get(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(guid): AxumPath<u32>,
) -> Result<Json<CharacterAppearanceResponse>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool: &MySqlPool = super::shop::characters_pool(&state)?;
    let appearance = sqlx::query_as::<_, AppearanceRow>(
        "SELECT CAST(race AS SIGNED) AS race, CAST(gender AS SIGNED) AS gender, \
         CAST(class AS SIGNED) AS class_id, CAST(skin AS SIGNED) AS skin, \
         CAST(face AS SIGNED) AS face, CAST(hairStyle AS SIGNED) AS hair_style, \
         CAST(hairColor AS SIGNED) AS hair_color, CAST(facialStyle AS SIGNED) AS facial_style \
         FROM characters WHERE guid = ? AND account = ? LIMIT 1",
    )
    .bind(guid)
    .bind(account.id)
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        error!("appearance lookup error: {error}");
        ApiError::internal("No se pudo consultar la apariencia del personaje.")
    })?
    .ok_or_else(|| ApiError::forbidden("El personaje no pertenece a tu cuenta."))?;

    let equipped = sqlx::query_as::<_, EquippedItemRow>(
        "SELECT CAST(ci.slot AS SIGNED) AS slot, CAST(ii.itemEntry AS SIGNED) AS item_entry \
         FROM character_inventory ci JOIN item_instance ii ON ii.guid = ci.item \
         WHERE ci.guid = ? AND ci.bag = 0 AND ci.slot BETWEEN 0 AND 18 \
         ORDER BY ci.slot",
    )
    .bind(guid)
    .fetch_all(pool)
    .await
    .map_err(|error| {
        error!("appearance equipment lookup error: {error}");
        ApiError::internal("No se pudo consultar el equipo del personaje.")
    })?;

    let race = appearance.race.clamp(0, u8::MAX as i64) as u8;
    let gender = appearance.gender.clamp(0, u8::MAX as i64) as u8;
    let class_id = appearance.class_id.clamp(0, u8::MAX as i64) as u8;
    let skin = appearance.skin.clamp(0, u8::MAX as i64) as u8;
    let face = appearance.face.clamp(0, u8::MAX as i64) as u8;
    let hair_style = appearance.hair_style.clamp(0, u8::MAX as i64) as u8;
    let hair_color = appearance.hair_color.clamp(0, u8::MAX as i64) as u8;
    let facial_style = appearance.facial_style.clamp(0, u8::MAX as i64) as u8;
    let items: Vec<EquippedItem> = equipped
        .into_iter()
        .map(|row| EquippedItem {
            slot: row.slot.clamp(0, u8::MAX as i64) as u8,
            item_entry: row.item_entry.max(0) as u32,
        })
        .collect();
    let mut material = format!(
        "portrait-v1|{race}|{gender}|{class_id}|{skin}|{face}|{hair_style}|{hair_color}|{facial_style}|"
    );
    for item in &items {
        material.push_str(&format!("{}:{};", item.slot, item.item_entry));
    }
    let portrait_hash = hex::encode(<sha2::Sha256 as sha2::Digest>::digest(material.as_bytes()));
    Ok(Json(CharacterAppearanceResponse {
        guid,
        race,
        gender,
        class_id,
        skin,
        face,
        hair_style,
        hair_color,
        facial_style,
        items,
        portrait_hash,
    }))
}
