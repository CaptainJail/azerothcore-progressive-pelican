use axum::{
    extract::{Query, State},
    http::HeaderMap,
    Json,
};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, MySqlPool};
use tracing::error;

use super::{ApiError, AppState};

#[derive(Deserialize)]
pub(crate) struct CharacterQuery {
    character_guid: u32,
}

#[derive(Deserialize)]
pub(crate) struct MessagesQuery {
    character_guid: u32,
    friend_guid: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SendMessageRequest {
    character_guid: u32,
    friend_guid: u32,
    message: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FriendSummary {
    guid: u32,
    name: String,
    level: u8,
    race: u8,
    #[serde(rename = "class")]
    class_id: u8,
    online: bool,
    note: String,
}

#[derive(FromRow)]
struct FriendRow {
    guid: u32,
    name: String,
    level: i64,
    race: i64,
    class_id: i64,
    online: i64,
    note: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct FriendMessage {
    id: u64,
    from_guid: u32,
    to_guid: u32,
    from_name: String,
    message: String,
    status: String,
    created_at: u64,
    delivered_at: Option<u64>,
}

#[derive(FromRow)]
struct MessageRow {
    id: u64,
    from_guid: u32,
    to_guid: u32,
    from_name: String,
    message: String,
    status: String,
    created_at: i64,
    delivered_at: Option<i64>,
}

#[derive(Serialize)]
pub(crate) struct SendMessageResponse {
    id: u64,
    status: String,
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
    .map_err(|error| {
        error!("friends owner lookup error: {error}");
        ApiError::internal("No se pudo comprobar el personaje.")
    })?
    .ok_or_else(|| ApiError::forbidden("El personaje no pertenece a tu cuenta."))
}

async fn ensure_friend(
    pool: &MySqlPool,
    character_guid: u32,
    friend_guid: u32,
) -> Result<(), ApiError> {
    let is_friend: Option<(i64,)> = sqlx::query_as(
        "SELECT 1 FROM character_social WHERE guid = ? AND friend = ? AND (flags & 1) <> 0 LIMIT 1",
    )
    .bind(character_guid)
    .bind(friend_guid)
    .fetch_optional(pool)
    .await
    .map_err(|error| {
        error!("friends relation lookup error: {error}");
        ApiError::internal("No se pudo comprobar la amistad.")
    })?;
    if is_friend.is_none() {
        return Err(ApiError::forbidden(
            "Ese personaje no está en tu lista de amigos.",
        ));
    }
    Ok(())
}

pub(crate) async fn list(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<CharacterQuery>,
) -> Result<Json<Vec<FriendSummary>>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let owner = owned_character(pool, account.id, query.character_guid).await?;
    let rows = sqlx::query_as::<_, FriendRow>(
        "SELECT c.guid, CAST(c.name AS CHAR) AS name, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.level ELSE c.level END AS SIGNED) AS level, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.race ELSE c.race END AS SIGNED) AS race, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN s.class ELSE c.class END AS SIGNED) AS class_id, \
         CAST(CASE WHEN s.online = 1 AND s.updated_at >= UNIX_TIMESTAMP() - 12 THEN 1 ELSE c.online END AS SIGNED) AS online, \
         COALESCE(cs.note, '') AS note \
         FROM character_social cs JOIN characters c ON c.guid = cs.friend \
         LEFT JOIN shop_character_state s ON s.guid = c.guid \
         WHERE cs.guid = ? AND (cs.flags & 1) <> 0 \
         ORDER BY online DESC, c.name ASC",
    )
    .bind(owner.guid)
    .fetch_all(pool)
    .await
    .map_err(|error| {
        error!("friends list error: {error}");
        ApiError::internal("No se pudo consultar la lista de amigos.")
    })?;
    Ok(Json(
        rows.into_iter()
            .map(|row| FriendSummary {
                guid: row.guid,
                name: row.name,
                level: row.level.clamp(0, u8::MAX as i64) as u8,
                race: row.race.clamp(0, u8::MAX as i64) as u8,
                class_id: row.class_id.clamp(0, u8::MAX as i64) as u8,
                online: row.online != 0,
                note: row.note,
            })
            .collect(),
    ))
}

pub(crate) async fn messages(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<MessagesQuery>,
) -> Result<Json<Vec<FriendMessage>>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let owner = owned_character(pool, account.id, query.character_guid).await?;
    ensure_friend(pool, owner.guid, query.friend_guid).await?;
    let mut rows = sqlx::query_as::<_, MessageRow>(
        "SELECT id, from_guid, to_guid, from_name, message, status, \
         CAST(UNIX_TIMESTAMP(created_at) AS SIGNED) AS created_at, \
         CAST(UNIX_TIMESTAMP(delivered_at) AS SIGNED) AS delivered_at \
         FROM launcher_friend_messages \
         WHERE (from_guid = ? AND to_guid = ?) OR (from_guid = ? AND to_guid = ?) \
         ORDER BY id DESC LIMIT 100",
    )
    .bind(owner.guid)
    .bind(query.friend_guid)
    .bind(query.friend_guid)
    .bind(owner.guid)
    .fetch_all(pool)
    .await
    .map_err(|error| {
        error!("friends messages error: {error}");
        ApiError::internal("No se pudo consultar la conversación.")
    })?;
    rows.reverse();
    Ok(Json(
        rows.into_iter()
            .map(|row| FriendMessage {
                id: row.id,
                from_guid: row.from_guid,
                to_guid: row.to_guid,
                from_name: row.from_name,
                message: row.message,
                status: row.status,
                created_at: row.created_at.max(0) as u64,
                delivered_at: row.delivered_at.map(|value| value.max(0) as u64),
            })
            .collect(),
    ))
}

pub(crate) async fn send(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(payload): Json<SendMessageRequest>,
) -> Result<Json<SendMessageResponse>, ApiError> {
    let (_, account) = super::session_account(&state, &headers).await?;
    let pool = super::shop::characters_pool(&state)?;
    let owner = owned_character(pool, account.id, payload.character_guid).await?;
    ensure_friend(pool, owner.guid, payload.friend_guid).await?;
    let message = payload.message.trim();
    if message.is_empty() {
        return Err(ApiError::bad_request("El mensaje está vacío."));
    }
    if message.chars().count() > 240 {
        return Err(ApiError::bad_request(
            "El mensaje no puede superar los 240 caracteres.",
        ));
    }
    let friend_name: Option<(String,)> =
        sqlx::query_as("SELECT CAST(name AS CHAR) AS name FROM characters WHERE guid = ? LIMIT 1")
            .bind(payload.friend_guid)
            .fetch_optional(pool)
            .await
            .map_err(|error| {
                error!("friends recipient lookup error: {error}");
                ApiError::internal("No se pudo comprobar el destinatario.")
            })?;
    if friend_name.is_none() {
        return Err(ApiError::not_found(
            "El personaje destinatario ya no existe.",
        ));
    }
    let result = sqlx::query(
        "INSERT INTO launcher_friend_messages (from_guid, from_name, to_guid, message, status) VALUES (?, ?, ?, ?, 'pending')",
    )
    .bind(owner.guid)
    .bind(&owner.name)
    .bind(payload.friend_guid)
    .bind(message)
    .execute(pool)
    .await
    .map_err(|error| {
        error!("friends send error: {error}");
        ApiError::internal("No se pudo enviar el mensaje.")
    })?;
    Ok(Json(SendMessageResponse {
        id: result.last_insert_id(),
        status: "pending".to_string(),
    }))
}
