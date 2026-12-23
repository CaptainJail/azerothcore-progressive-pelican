use std::{
    path::{Path as FsPath, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Body,
    extract::{Path as AxumPath, Query, State},
    http::{header, HeaderMap, StatusCode},
    response::Response,
    Json,
};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};
use tokio_util::io::ReaderStream;
use tracing::{info, warn};
use uuid::Uuid;

use super::{ApiError, AppState};

const SCHEMA_VERSION: u8 = 1;

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseFile {
    pub path: String,
    pub sha256: String,
    pub size: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ReleaseManifest {
    #[serde(default = "default_schema_version")]
    pub schema_version: u8,
    pub kind: String,
    pub profile: String,
    pub version: String,
    #[serde(default)]
    pub base_version: Option<String>,
    #[serde(default)]
    pub created_at: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    pub files: Vec<ReleaseFile>,
    #[serde(default)]
    pub delete: Vec<String>,
}

fn default_schema_version() -> u8 {
    SCHEMA_VERSION
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

fn safe_segment(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 96
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '+'))
        && value != "."
        && value != ".."
}

fn valid_sha(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

fn validate_relative_path(path: &str) -> Result<(), ApiError> {
    if path.is_empty() || path.len() > 1024 {
        return Err(ApiError::bad_request(
            "El manifiesto contiene una ruta de archivo vacía o demasiado larga.",
        ));
    }
    if path.starts_with('/')
        || path.contains('\\')
        || path.contains(':')
        || path.chars().any(char::is_control)
    {
        return Err(ApiError::bad_request(format!(
            "Ruta de archivo no permitida: {path}"
        )));
    }
    for segment in path.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.len() > 255 {
            return Err(ApiError::bad_request(format!(
                "Ruta de archivo no permitida: {path}"
            )));
        }
    }
    Ok(())
}

fn constant_time_equal(left: &[u8], right: &[u8]) -> bool {
    let mut difference = left.len() ^ right.len();
    for (index, byte) in left.iter().enumerate() {
        difference |= (*byte ^ right.get(index).copied().unwrap_or(0)) as usize;
    }
    difference == 0
}

fn require_admin(state: &AppState, headers: &HeaderMap) -> Result<(), ApiError> {
    let expected = state.admin_token.as_ref().ok_or_else(|| {
        ApiError::unavailable("La publicación de archivos está deshabilitada en este servidor.")
    })?;
    let header = headers
        .get("x-admin-token")
        .or_else(|| headers.get(header::AUTHORIZATION))
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .unwrap_or_default();
    let provided = header
        .strip_prefix("Bearer ")
        .map(str::trim)
        .unwrap_or(header);
    if provided.is_empty() || !constant_time_equal(provided.as_bytes(), expected.as_bytes()) {
        return Err(ApiError::unauthorized("Token de administración inválido."));
    }
    Ok(())
}

fn files_dir(state: &AppState) -> PathBuf {
    state.data_dir.join("files")
}

fn profile_releases_dir(state: &AppState, profile: &str) -> PathBuf {
    state
        .data_dir
        .join("profiles")
        .join(profile)
        .join("releases")
}

fn profile_latest_game_path(state: &AppState, profile: &str) -> PathBuf {
    state
        .data_dir
        .join("profiles")
        .join(profile)
        .join("latest-game.json")
}

async fn write_atomic(path: &FsPath, bytes: &[u8]) -> Result<(), ApiError> {
    if let Some(parent) = path.parent() {
        tokio::fs::create_dir_all(parent).await.map_err(|error| {
            ApiError::internal(format!(
                "No se pudo crear el directorio de distribución: {error}"
            ))
        })?;
    }
    let temporary = path.with_extension(format!("json.tmp-{}", Uuid::new_v4().simple()));
    tokio::fs::write(&temporary, bytes).await.map_err(|error| {
        ApiError::internal(format!("No se pudo escribir el manifiesto: {error}"))
    })?;
    tokio::fs::rename(&temporary, path).await.map_err(|error| {
        ApiError::internal(format!("No se pudo publicar el manifiesto: {error}"))
    })?;
    Ok(())
}

fn validate_profile(profile: &str) -> Result<(), ApiError> {
    if safe_segment(profile) {
        Ok(())
    } else {
        Err(ApiError::bad_request("Perfil de juego no válido."))
    }
}

pub async fn latest_game(
    State(state): State<AppState>,
    AxumPath(profile): AxumPath<String>,
) -> Result<Json<ReleaseManifest>, ApiError> {
    validate_profile(&profile)?;
    let path = profile_latest_game_path(&state, &profile);
    let bytes = match tokio::fs::read(&path).await {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Err(ApiError::not_found(
                "Todavía no hay un release del juego publicado.",
            ));
        }
        Err(error) => {
            return Err(ApiError::internal(format!(
                "No se pudo leer el manifiesto del juego: {error}"
            )))
        }
    };
    serde_json::from_slice(&bytes).map(Json).map_err(|error| {
        ApiError::internal(format!("El manifiesto del juego está dañado: {error}"))
    })
}

pub async fn list_patches(
    State(state): State<AppState>,
    AxumPath(profile): AxumPath<String>,
) -> Result<Json<Vec<ReleaseManifest>>, ApiError> {
    validate_profile(&profile)?;
    let dir = profile_releases_dir(&state, &profile);
    let mut manifests: Vec<ReleaseManifest> = Vec::new();
    let mut entries = match tokio::fs::read_dir(&dir).await {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Json(manifests)),
        Err(error) => {
            return Err(ApiError::internal(format!(
                "No se pudo leer el índice de parches: {error}"
            )))
        }
    };
    while let Some(entry) = entries.next_entry().await.map_err(|error| {
        ApiError::internal(format!("No se pudo recorrer el índice de parches: {error}"))
    })? {
        let name = entry.file_name().to_string_lossy().to_string();
        if !name.starts_with("patch-") || !name.ends_with(".json") {
            continue;
        }
        match tokio::fs::read(entry.path()).await {
            Ok(bytes) => match serde_json::from_slice::<ReleaseManifest>(&bytes) {
                Ok(manifest) if manifest.profile == profile && manifest.kind == "patch" => {
                    manifests.push(manifest)
                }
                Ok(_) => {}
                Err(error) => warn!("Manifiesto de parche ignorado ({name}): {error}"),
            },
            Err(error) => warn!("No se pudo leer el manifiesto de parche {name}: {error}"),
        }
    }
    manifests.sort_by(|left, right| {
        let left_key = left
            .created_at
            .as_deref()
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0);
        let right_key = right
            .created_at
            .as_deref()
            .and_then(|value| value.parse::<u64>().ok())
            .unwrap_or(0);
        left_key
            .cmp(&right_key)
            .then_with(|| left.version.cmp(&right.version))
    });
    Ok(Json(manifests))
}

fn file_response(state: &AppState, sha: &str, include_body: bool) -> Result<Response, ApiError> {
    if !valid_sha(sha) {
        return Err(ApiError::bad_request("Identificador de archivo no válido."));
    }
    let path = files_dir(state).join(sha);
    let metadata = std::fs::metadata(&path).map_err(|error| {
        if error.kind() == std::io::ErrorKind::NotFound {
            ApiError::not_found("El archivo solicitado no está en el servidor.")
        } else {
            ApiError::internal(format!("No se pudo consultar el archivo: {error}"))
        }
    })?;
    let builder = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, "application/octet-stream")
        .header(header::CONTENT_LENGTH, metadata.len().to_string())
        .header(header::CACHE_CONTROL, "public, max-age=31536000, immutable")
        .header(header::ACCEPT_RANGES, "none");
    if !include_body {
        return builder.body(Body::empty()).map_err(|error| {
            ApiError::internal(format!("No se pudo preparar la respuesta: {error}"))
        });
    }
    let file = std::fs::File::open(&path)
        .map_err(|error| ApiError::internal(format!("No se pudo abrir el archivo: {error}")))?;
    let stream = ReaderStream::new(tokio::fs::File::from_std(file));
    builder
        .body(Body::from_stream(stream))
        .map_err(|error| ApiError::internal(format!("No se pudo preparar la descarga: {error}")))
}

pub async fn download_file(
    State(state): State<AppState>,
    AxumPath(sha): AxumPath<String>,
) -> Result<Response, ApiError> {
    file_response(&state, &sha, true)
}

pub async fn head_file(
    State(state): State<AppState>,
    AxumPath(sha): AxumPath<String>,
) -> Result<Response, ApiError> {
    file_response(&state, &sha, false)
}

#[derive(Serialize)]
pub struct UploadResponse {
    sha256: String,
    size: u64,
    reused: bool,
}

async fn receive_to_file(
    body: Body,
    temporary: &FsPath,
    max_bytes: u64,
) -> Result<(String, u64), ApiError> {
    let mut file = tokio::fs::File::create(temporary).await.map_err(|error| {
        ApiError::internal(format!("No se pudo crear el archivo temporal: {error}"))
    })?;
    let mut stream = body.into_data_stream();
    let mut hasher = Sha256::new();
    let mut total: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk
            .map_err(|error| ApiError::bad_request(format!("La subida se interrumpió: {error}")))?;
        total = total.saturating_add(chunk.len() as u64);
        if total > max_bytes {
            drop(file);
            let _ = tokio::fs::remove_file(temporary).await;
            return Err(ApiError::bad_request(
                "El archivo supera el tamaño máximo permitido por el servidor.",
            ));
        }
        hasher.update(&chunk);
        if let Err(error) = file.write_all(&chunk).await {
            drop(file);
            let _ = tokio::fs::remove_file(temporary).await;
            return Err(ApiError::internal(format!(
                "No se pudo escribir el archivo: {error}"
            )));
        }
    }
    file.flush()
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo cerrar el archivo: {error}")))?;
    Ok((hex::encode(hasher.finalize()), total))
}

pub async fn upload_file(
    State(state): State<AppState>,
    AxumPath(sha): AxumPath<String>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<UploadResponse>, ApiError> {
    require_admin(&state, &headers)?;
    if !valid_sha(&sha) {
        return Err(ApiError::bad_request(
            "El SHA-256 debe ser hexadecimal en minúsculas de 64 caracteres.",
        ));
    }
    let directory = files_dir(&state);
    let final_path = directory.join(&sha);
    if let Ok(metadata) = tokio::fs::metadata(&final_path).await {
        return Ok(Json(UploadResponse {
            sha256: sha,
            size: metadata.len(),
            reused: true,
        }));
    }
    let temporary = directory.join(format!(".upload-{}.part", Uuid::new_v4().simple()));
    let (digest, size) = match receive_to_file(body, &temporary, state.max_upload_bytes).await {
        Ok(result) => result,
        Err(error) => {
            let _ = tokio::fs::remove_file(&temporary).await;
            return Err(error);
        }
    };
    if digest != sha {
        let _ = tokio::fs::remove_file(&temporary).await;
        return Err(ApiError::bad_request(
            "El SHA-256 recibido no coincide con el contenido del archivo.",
        ));
    }
    if let Err(error) = tokio::fs::rename(&temporary, &final_path).await {
        let _ = tokio::fs::remove_file(&temporary).await;
        return Err(ApiError::internal(format!(
            "No se pudo guardar el archivo: {error}"
        )));
    }
    info!("Archivo de distribución almacenado: {sha} ({size} bytes)");
    Ok(Json(UploadResponse {
        sha256: sha,
        size,
        reused: false,
    }))
}

#[derive(Deserialize)]
pub struct ChunkQuery {
    offset: u64,
    total: u64,
}

#[derive(Serialize)]
pub struct ChunkUploadResponse {
    sha256: String,
    size: u64,
    complete: bool,
    reused: bool,
}

/// Subida reanudable por bloques para evitar los límites de tiempo del proxy.
pub async fn upload_chunk(
    State(state): State<AppState>,
    AxumPath(sha): AxumPath<String>,
    Query(query): Query<ChunkQuery>,
    headers: HeaderMap,
    body: Body,
) -> Result<Json<ChunkUploadResponse>, ApiError> {
    require_admin(&state, &headers)?;
    if !valid_sha(&sha) {
        return Err(ApiError::bad_request(
            "El SHA-256 debe ser hexadecimal en minúsculas de 64 caracteres.",
        ));
    }
    if query.total > state.max_upload_bytes {
        return Err(ApiError::bad_request(
            "El archivo supera el tamaño máximo permitido por el servidor.",
        ));
    }
    if query.offset > query.total {
        return Err(ApiError::bad_request("El offset de subida no es válido."));
    }
    let directory = files_dir(&state);
    let final_path = directory.join(&sha);
    if let Ok(metadata) = tokio::fs::metadata(&final_path).await {
        return Ok(Json(ChunkUploadResponse {
            sha256: sha,
            size: metadata.len(),
            complete: true,
            reused: true,
        }));
    }
    let temporary = directory.join(format!(".chunk-{}.part", sha));
    let mut file = if query.offset == 0 {
        let _ = tokio::fs::remove_file(&temporary).await;
        tokio::fs::OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .read(true)
            .open(&temporary)
            .await
            .map_err(|error| {
                ApiError::internal(format!("No se pudo crear el archivo temporal: {error}"))
            })?
    } else {
        let mut file = tokio::fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&temporary)
            .await
            .map_err(|_| {
                ApiError::bad_request(
                    "La subida anterior no está disponible; reinicia este archivo desde offset 0.",
                )
            })?;
        let current = file
            .metadata()
            .await
            .map(|metadata| metadata.len())
            .unwrap_or(0);
        if query.offset > current {
            return Err(ApiError::bad_request(format!(
                "Offset inválido: el servidor tiene {} bytes y se pidió continuar en {}.",
                current, query.offset
            )));
        }
        if query.offset < current {
            file.set_len(query.offset).await.map_err(|error| {
                ApiError::internal(format!("No se pudo recortar la subida parcial: {error}"))
            })?;
        }
        file.seek(std::io::SeekFrom::Start(query.offset))
            .await
            .map_err(|error| {
                ApiError::internal(format!("No se pudo posicionar la subida parcial: {error}"))
            })?;
        file
    };
    let mut stream = body.into_data_stream();
    let mut written: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk
            .map_err(|error| ApiError::bad_request(format!("La subida se interrumpió: {error}")))?;
        written = written.saturating_add(chunk.len() as u64);
        if query.offset.saturating_add(written) > query.total {
            return Err(ApiError::bad_request(
                "El bloque recibido excede el tamaño total declarado.",
            ));
        }
        file.write_all(&chunk).await.map_err(|error| {
            ApiError::internal(format!("No se pudo escribir el bloque: {error}"))
        })?;
    }
    file.flush()
        .await
        .map_err(|error| ApiError::internal(format!("No se pudo guardar el bloque: {error}")))?;
    let size = query.offset + written;
    if size < query.total {
        return Ok(Json(ChunkUploadResponse {
            sha256: sha,
            size,
            complete: false,
            reused: false,
        }));
    }
    if size != query.total {
        let _ = tokio::fs::remove_file(&temporary).await;
        return Err(ApiError::bad_request(
            "La subida no coincide con el tamaño total declarado.",
        ));
    }
    drop(file);
    let mut verify = tokio::fs::File::open(&temporary).await.map_err(|error| {
        ApiError::internal(format!(
            "No se pudo abrir la subida para verificar: {error}"
        ))
    })?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 1024 * 1024];
    loop {
        let read = verify.read(&mut buffer).await.map_err(|error| {
            ApiError::internal(format!("No se pudo verificar la subida: {error}"))
        })?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    drop(verify);
    if hex::encode(hasher.finalize()) != sha {
        let _ = tokio::fs::remove_file(&temporary).await;
        return Err(ApiError::bad_request(
            "El SHA-256 recibido no coincide con el contenido del archivo.",
        ));
    }
    if let Err(error) = tokio::fs::rename(&temporary, &final_path).await {
        let _ = tokio::fs::remove_file(&temporary).await;
        return Err(ApiError::internal(format!(
            "No se pudo guardar el archivo: {error}"
        )));
    }
    info!("Archivo de distribución almacenado por bloques: {sha} ({size} bytes)");
    Ok(Json(ChunkUploadResponse {
        sha256: sha,
        size,
        complete: true,
        reused: false,
    }))
}

pub async fn publish_release(
    State(state): State<AppState>,
    headers: HeaderMap,
    Json(mut manifest): Json<ReleaseManifest>,
) -> Result<(StatusCode, Json<ReleaseManifest>), ApiError> {
    require_admin(&state, &headers)?;
    if !matches!(manifest.kind.as_str(), "game" | "patch") {
        return Err(ApiError::bad_request("kind debe ser 'game' o 'patch'."));
    }
    validate_profile(&manifest.profile)?;
    if !safe_segment(&manifest.version) {
        return Err(ApiError::bad_request("Versión de release no válida."));
    }
    if manifest.kind == "patch" {
        let base = manifest.base_version.as_deref().unwrap_or("");
        if !safe_segment(base) {
            return Err(ApiError::bad_request(
                "Un parche necesita baseVersion válida.",
            ));
        }
    } else {
        manifest.base_version = None;
        manifest.delete.clear();
        if manifest.files.is_empty() {
            return Err(ApiError::bad_request(
                "El juego completo necesita al menos un archivo.",
            ));
        }
    }
    manifest.schema_version = SCHEMA_VERSION;
    manifest.created_at = Some(now_seconds().to_string());

    let mut seen_paths = std::collections::HashSet::new();
    for file in &manifest.files {
        validate_relative_path(&file.path)?;
        if !valid_sha(&file.sha256) {
            return Err(ApiError::bad_request(format!(
                "SHA-256 no válido para {}",
                file.path
            )));
        }
        if !seen_paths.insert(file.path.clone()) {
            return Err(ApiError::bad_request(format!(
                "Archivo duplicado en el manifiesto: {}",
                file.path
            )));
        }
        let metadata = tokio::fs::metadata(files_dir(&state).join(&file.sha256))
            .await
            .map_err(|_| ApiError::bad_request(format!("Falta subir el archivo {}", file.path)))?;
        if metadata.len() != file.size {
            return Err(ApiError::bad_request(format!(
                "El tamaño declarado de {} no coincide con el almacenado.",
                file.path
            )));
        }
    }
    for path in &manifest.delete {
        validate_relative_path(path)?;
    }

    let serialized = serde_json::to_vec_pretty(&manifest).map_err(|error| {
        ApiError::internal(format!("No se pudo serializar el manifiesto: {error}"))
    })?;
    let file_name = format!("{}-{}.json", manifest.kind, manifest.version);
    let release_dir = profile_releases_dir(&state, &manifest.profile);
    write_atomic(&release_dir.join(&file_name), &serialized).await?;
    if manifest.kind == "game" {
        write_atomic(
            &profile_latest_game_path(&state, &manifest.profile),
            &serialized,
        )
        .await?;
    }
    info!(
        "Release publicado: {} {} {} ({} archivos)",
        manifest.profile,
        manifest.kind,
        manifest.version,
        manifest.files.len()
    );
    Ok((StatusCode::CREATED, Json(manifest)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_path_traversal_and_absolute_paths() {
        assert!(validate_relative_path("Data/patch-4.MPQ").is_ok());
        assert!(validate_relative_path("Interface/AddOns/Forja/Forja.toc").is_ok());
        assert!(validate_relative_path("../secret.txt").is_err());
        assert!(validate_relative_path("Data/../../secret.txt").is_err());
        assert!(validate_relative_path("/etc/passwd").is_err());
        assert!(validate_relative_path("C:/Windows/win.ini").is_err());
        assert!(validate_relative_path("Data\\evil").is_err());
    }

    #[test]
    fn validates_sha_and_segments() {
        assert!(valid_sha(&"a".repeat(64)));
        assert!(!valid_sha("abc"));
        assert!(!valid_sha(&"A".repeat(64)));
        assert!(safe_segment("wow-wotlk-3.3.5a"));
        assert!(safe_segment("1.0.0"));
        assert!(!safe_segment("../x"));
    }
}
