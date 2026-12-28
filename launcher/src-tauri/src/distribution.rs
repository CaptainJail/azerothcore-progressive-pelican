use std::{
    collections::{BTreeMap, HashSet},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use reqwest::{Client, StatusCode};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

pub const PROGRESS_EVENT: &str = "distribution-progress";
const STATE_FILE: &str = ".forja-state.json";

const PROGRESS_INTERVAL: Duration = Duration::from_millis(160);
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const MAX_MANIFEST_BYTES: usize = 8 * 1024 * 1024;
const MAX_MANIFEST_FILES: usize = 50_000;
const MAX_TOTAL_BYTES: u64 = 200 * 1024 * 1024 * 1024;

// Una sola instalación/actualización a la vez; la bandera permite cancelar la descarga en curso.
static OPERATION_LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static CANCEL_REQUESTED: AtomicBool = AtomicBool::new(false);

/// Solicita cancelar la operación de distribución en curso (se atiende en el siguiente paso).
pub fn cancel_operation() {
    CANCEL_REQUESTED.store(true, Ordering::SeqCst);
}

fn reset_cancel() {
    CANCEL_REQUESTED.store(false, Ordering::SeqCst);
}

fn cancel_requested() -> bool {
    CANCEL_REQUESTED.load(Ordering::SeqCst)
}

fn check_cancel() -> Result<(), String> {
    if cancel_requested() {
        Err("Operación cancelada.".to_string())
    } else {
        Ok(())
    }
}

async fn read_limited(mut response: reqwest::Response, max: usize, context: &str) -> Result<Vec<u8>, String> {
    if let Some(length) = response.content_length() {
        if length > max as u64 {
            return Err(format!("{context}: la respuesta supera el tamaño máximo permitido."));
        }
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| format!("{context}: {error}"))? {
        if body.len() + chunk.len() > max {
            return Err(format!("{context}: la respuesta supera el tamaño máximo permitido."));
        }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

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
    #[serde(default)]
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
    #[serde(default)]
    pub files: Vec<ReleaseFile>,
    #[serde(default)]
    pub delete: Vec<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LocalState {
    pub profile: String,
    pub version: String,
    pub installed_at: u64,
    #[serde(default)]
    pub files: BTreeMap<String, String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub version: String,
    pub downloaded_files: u32,
    pub network_bytes: u64,
    pub skipped_files: u32,
    pub patches_applied: Vec<String>,
    pub up_to_date: bool,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub phase: String,
    pub message: String,
    pub version: String,
    pub current_file: Option<String>,
    pub file_index: u32,
    pub file_total: u32,
    pub bytes_done: u64,
    pub total_bytes: u64,
    pub percent: f64,
    pub bytes_per_second: f64,
    pub eta_seconds: u64,
}

fn now_seconds() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or_default()
}

fn http_client() -> &'static Client {
    static CLIENT: OnceLock<Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        Client::builder()
            .connect_timeout(Duration::from_secs(12))
            // Las descargas del cliente pueden tardar; el progreso y la cancelación de la ventana las cortan.
            .timeout(Duration::from_secs(6 * 60 * 60))
            .user_agent("ForgeOfAzerothLauncher/0.8.0")
            .build()
            .expect("no se pudo crear el cliente HTTP de distribución")
    })
}

fn api_base(base_url: &str) -> String {
    base_url.trim().trim_end_matches('/').to_string()
}

async fn api_error(response: reqwest::Response, context: &str) -> String {
    let status = response.status();
    let text = response.text().await.unwrap_or_default();
    let message = serde_json::from_str::<serde_json::Value>(&text)
        .ok()
        .and_then(|value| value.get("error").and_then(|inner| inner.as_str()).map(str::to_string))
        .filter(|inner| !inner.is_empty())
        .unwrap_or_else(|| format!("HTTP {}", status.as_u16()));
    format!("{context}: {message}")
}

fn validate_relative_path(value: &str) -> Result<(), String> {
    if value.is_empty() || value.len() > 1024 {
        return Err("El manifiesto contiene una ruta de archivo no válida.".to_string());
    }
    if value.starts_with('/') || value.contains('\\') || value.contains(':') || value.chars().any(char::is_control) {
        return Err(format!("El manifiesto contiene una ruta no permitida: {value}"));
    }
    if value.chars().any(|ch| matches!(ch, '<' | '>' | '"' | '|' | '?' | '*')) {
        return Err(format!("El manifiesto contiene una ruta no permitida: {value}"));
    }
    for segment in value.split('/') {
        if segment.is_empty() || segment == "." || segment == ".." || segment.len() > 255 || segment.ends_with('.') || segment.ends_with(' ') {
            return Err(format!("El manifiesto contiene una ruta no permitida: {value}"));
        }
        // Nombres de dispositivo reservados de Windows (CON, NUL, COM1, LPT1...).
        let stem = segment.split('.').next().unwrap_or("").trim_end().to_ascii_uppercase();
        let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
            || ((stem.starts_with("COM") || stem.starts_with("LPT")) && stem.len() == 4 && stem.as_bytes()[3].is_ascii_digit());
        if reserved {
            return Err(format!("El manifiesto contiene un nombre reservado de Windows: {value}"));
        }
    }
    Ok(())
}

fn safe_join(root: &Path, relative: &str) -> Result<PathBuf, String> {
    validate_relative_path(relative)?;
    let mut path = root.to_path_buf();
    for segment in relative.split('/') {
        path.push(segment);
    }
    Ok(path)
}

fn validate_sha(value: &str) -> Result<(), String> {
    if value.len() == 64 && value.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f')) {
        Ok(())
    } else {
        Err(format!("El manifiesto contiene un SHA-256 no válido: {value}"))
    }
}

fn validate_manifest(manifest: &ReleaseManifest, expected_kind: &str, profile: &str) -> Result<(), String> {
    if manifest.schema_version != 1 {
        return Err(format!("Versión de manifiesto no soportada: {}", manifest.schema_version));
    }
    if manifest.kind != expected_kind || manifest.profile != profile {
        return Err("El servidor devolvió un manifiesto para otro juego o tipo de release.".to_string());
    }
    if manifest.files.len() > MAX_MANIFEST_FILES {
        return Err("El manifiesto declara demasiados archivos.".to_string());
    }
    let mut seen: HashSet<String> = HashSet::new();
    let mut total: u64 = 0;
    for file in &manifest.files {
        validate_relative_path(&file.path)?;
        validate_sha(&file.sha256)?;
        if !seen.insert(file.path.to_ascii_lowercase()) {
            return Err(format!("El manifiesto repite la ruta: {}", file.path));
        }
        if file.size > MAX_TOTAL_BYTES {
            return Err(format!("El manifiesto declara un tamaño no soportado para {}", file.path));
        }
        total = total.saturating_add(file.size);
        if total > MAX_TOTAL_BYTES {
            return Err("El manifiesto declara un tamaño total no soportado.".to_string());
        }
    }
    let mut deleted: HashSet<String> = HashSet::new();
    for path in &manifest.delete {
        validate_relative_path(path)?;
        if !deleted.insert(path.to_ascii_lowercase()) {
            return Err(format!("El manifiesto repite la ruta a eliminar: {path}"));
        }
    }
    Ok(())
}

async fn latest_game_manifest(base_url: &str, profile: &str) -> Result<Option<ReleaseManifest>, String> {
    let url = format!("{}/api/v1/distribution/{profile}/latest-game", api_base(base_url));
    let response = http_client()
        .get(&url)
        .send()
        .await
        .map_err(|error| format!("No se pudo consultar el juego publicado: {error}"))?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !response.status().is_success() {
        return Err(api_error(response, "No se pudo consultar el juego publicado").await);
    }
    let body = read_limited(response, MAX_MANIFEST_BYTES, "El manifiesto del juego no es válido").await?;
    let manifest: ReleaseManifest = serde_json::from_slice(&body)
        .map_err(|error| format!("El manifiesto del juego no es válido: {error}"))?;
    validate_manifest(&manifest, "game", profile)?;
    Ok(Some(manifest))
}

async fn patches_manifest(base_url: &str, profile: &str) -> Result<Vec<ReleaseManifest>, String> {
    let url = format!("{}/api/v1/distribution/{profile}/patches", api_base(base_url));
    let response = http_client()
        .get(&url)
        .send()
        .await
        .map_err(|error| format!("No se pudo consultar los parches: {error}"))?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(Vec::new());
    }
    if !response.status().is_success() {
        return Err(api_error(response, "No se pudo consultar los parches").await);
    }
    let body = read_limited(response, MAX_MANIFEST_BYTES, "El índice de parches no es válido").await?;
    let mut patches: Vec<ReleaseManifest> = serde_json::from_slice(&body)
        .map_err(|error| format!("El índice de parches no es válido: {error}"))?;
    for patch in &patches {
        validate_manifest(patch, "patch", profile)?;
    }
    patches.sort_by(|left, right| {
        created_sort_key(left.created_at.as_deref())
            .cmp(&created_sort_key(right.created_at.as_deref()))
            .then_with(|| left.version.cmp(&right.version))
    });
    Ok(patches)
}

/// Clave de orden de parches: acepta segundos epoch o fecha ISO-8601 (comparada como texto).
fn created_sort_key(value: Option<&str>) -> (u8, u64, String) {
    match value.map(str::trim).filter(|text| !text.is_empty()) {
        Some(text) => match text.parse::<u64>() {
            Ok(number) => (0, number, String::new()),
            Err(_) => (1, 0, text.to_string()),
        },
        None => (2, 0, String::new()),
    }
}

pub async fn latest_manifest(base_url: &str, profile: &str) -> Result<Option<ReleaseManifest>, String> {
    latest_game_manifest(base_url, profile).await
}

pub async fn patches_list(base_url: &str, profile: &str) -> Result<Vec<ReleaseManifest>, String> {
    patches_manifest(base_url, profile).await
}

fn state_path(root: &Path) -> PathBuf {
    root.join(STATE_FILE)
}

async fn download_cache_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    let directory = base.join("ForjaDelReino").join("downloads");
    tokio::fs::create_dir_all(&directory)
        .await
        .map_err(|error| format!("No se pudo crear la carpeta de descargas del launcher: {error}"))?;
    Ok(directory)
}

async fn ensure_writable_directory(root: &Path) -> Result<(), String> {
    tokio::fs::create_dir_all(root)
        .await
        .map_err(|error| format!(
            "No se pudo crear la carpeta de instalación {}: {error}. Elige una carpeta con permisos de escritura, por ejemplo dentro de Documentos.",
            root.display()
        ))?;
    let probe = root.join(format!(".forja-write-test-{}", std::process::id()));
    match tokio::fs::write(&probe, b"ok").await {
        Ok(_) => {
            let _ = tokio::fs::remove_file(&probe).await;
            Ok(())
        }
        Err(error) => Err(format!(
            "No se puede escribir en la carpeta de instalación {}: {error}. Elige una carpeta con permisos de escritura, por ejemplo dentro de Documentos, o ejecuta el launcher como administrador.",
            root.display()
        )),
    }
}

pub async fn local_state(target_dir: &str) -> Result<Option<LocalState>, String> {
    if target_dir.trim().is_empty() {
        return Ok(None);
    }
    let path = state_path(Path::new(target_dir));
    match tokio::fs::read(&path).await {
        Ok(bytes) => serde_json::from_slice::<LocalState>(&bytes)
            .map(Some)
            .map_err(|error| format!("El estado local de Forja está dañado ({STATE_FILE}): {error}")),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(format!("No se pudo leer el estado local: {error}")),
    }
}

async fn write_local_state(root: &Path, state: &LocalState) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(state).map_err(|error| format!("No se pudo serializar el estado local: {error}"))?;
    let temporary = root.join(format!("{STATE_FILE}.tmp"));
    tokio::fs::write(&temporary, bytes)
        .await
        .map_err(|error| format!("No se pudo escribir el estado local: {error}"))?;
    // En Windows el rename reemplaza el destino de forma atómica; no se borra antes para no perder el estado.
    if let Err(error) = tokio::fs::rename(&temporary, state_path(root)).await {
        let _ = tokio::fs::remove_file(&temporary).await;
        return Err(format!("No se pudo guardar el estado local: {error}"));
    }
    Ok(())
}

async fn hash_and_size(path: &Path) -> Result<(String, u64), String> {
    let mut file = tokio::fs::File::open(path).await.map_err(|error| format!("No se pudo abrir {}: {error}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0_u8; 256 * 1024];
    let mut size = 0_u64;
    loop {
        check_cancel()?;
        let read = file.read(&mut buffer).await.map_err(|error| format!("No se pudo leer {}: {error}", path.display()))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
        size += read as u64;
    }
    Ok((hex::encode(hasher.finalize()), size))
}

struct Counters {
    bytes_done: u64,
    total_bytes: u64,
    network_bytes: u64,
    downloaded_files: u32,
    skipped_files: u32,
    file_index: u32,
    file_total: u32,
    last_emit: Instant,
    started: Instant,
}

impl Counters {
    fn new(total_bytes: u64, file_total: u32) -> Self {
        Self {
            bytes_done: 0,
            total_bytes,
            network_bytes: 0,
            downloaded_files: 0,
            skipped_files: 0,
            file_index: 0,
            file_total,
            last_emit: Instant::now() - PROGRESS_INTERVAL,
            started: Instant::now(),
        }
    }

    fn percent(&self) -> f64 {
        if self.total_bytes == 0 {
            0.0
        } else {
            ((self.bytes_done as f64 / self.total_bytes as f64) * 100.0).clamp(0.0, 100.0)
        }
    }

    fn speed(&self) -> f64 {
        let elapsed = self.started.elapsed().as_secs_f64();
        if elapsed > 0.5 { self.network_bytes as f64 / elapsed } else { 0.0 }
    }

    fn eta_seconds(&self) -> u64 {
        let speed = self.speed();
        if speed <= 0.0 { return 0; }
        let remaining = self.total_bytes.saturating_sub(self.bytes_done) as f64;
        (remaining / speed).round() as u64
    }

    fn emit(&mut self, app: &AppHandle, phase: &str, message: &str, version: &str, current_file: Option<&str>, force: bool) {
        if !force && self.last_emit.elapsed() < PROGRESS_INTERVAL {
            return;
        }
        let _ = app.emit(
            PROGRESS_EVENT,
            Progress {
                phase: phase.to_string(),
                message: message.to_string(),
                version: version.to_string(),
                current_file: current_file.map(str::to_string),
                file_index: self.file_index,
                file_total: self.file_total,
                bytes_done: self.bytes_done,
                total_bytes: self.total_bytes,
                percent: self.percent(),
                bytes_per_second: self.speed(),
                eta_seconds: self.eta_seconds(),
            },
        );
        self.last_emit = Instant::now();
    }
}

#[allow(clippy::too_many_arguments)]
async fn download_verified(
    app: &AppHandle,
    file: &ReleaseFile,
    destination: &Path,
    temporary_dir: &Path,
    base_url: &str,
    phase: &str,
    version: &str,
    file_index: u32,
    counters: &mut Counters,
) -> Result<(), String> {
    counters.file_index = file_index;
    check_cancel()?;

    // Reparación: si el archivo instalado ya es idéntico, no se vuelve a descargar.
    if let Ok(metadata) = tokio::fs::metadata(destination).await {
        if metadata.is_file() && metadata.len() == file.size {
            if let Ok((existing_hash, _)) = hash_and_size(destination).await {
                if existing_hash == file.sha256 {
                    counters.skipped_files += 1;
                    counters.bytes_done = (counters.bytes_done + file.size).min(counters.total_bytes);
                    counters.emit(app, "verifying", &format!("Verificado {}", file.path), version, Some(&file.path), true);
                    return Ok(());
                }
            }
        }
    }

    if file.size == 0 {
        let empty_digest = hex::encode(Sha256::new().finalize());
        if file.sha256 != empty_digest {
            return Err(format!("El manifiesto declara un archivo vacío con SHA-256 inválido: {}", file.path));
        }
        if let Some(parent) = destination.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|error| format!("No se pudo crear la carpeta de {}: {error}", file.path))?;
        }
        let staging = destination
            .parent()
            .unwrap_or_else(|| Path::new("."))
            .join(format!(".forja-empty-{}-{}", file.sha256, std::process::id()));
        tokio::fs::write(&staging, b"")
            .await
            .map_err(|error| format!("No se pudo crear el archivo vacío {}: {error}", file.path))?;
        if let Err(error) = tokio::fs::rename(&staging, destination).await {
            let _ = tokio::fs::remove_file(&staging).await;
            return Err(format!("No se pudo reemplazar {}: {error}", file.path));
        }
        counters.downloaded_files += 1;
        counters.bytes_done = (counters.bytes_done + file.size).min(counters.total_bytes);
        counters.emit(app, "verifying", &format!("Verificado {}", file.path), version, Some(&file.path), true);
        return Ok(());
    }
    tokio::fs::create_dir_all(temporary_dir)
        .await
        .map_err(|error| format!("No se pudo crear la carpeta temporal de descargas: {error}"))?;
    let temporary_file = temporary_dir.join(format!("{}.part", file.sha256));
    let mut hasher = Sha256::new();
    let mut received = 0_u64;
    if let Ok(metadata) = tokio::fs::metadata(&temporary_file).await {
        if metadata.is_file() && metadata.len() <= file.size {
            let mut existing = tokio::fs::File::open(&temporary_file)
                .await
                .map_err(|error| format!("No se pudo abrir la descarga parcial de {}: {error}", file.path))?;
            let mut buffer = vec![0_u8; 256 * 1024];
            loop {
                let read = existing.read(&mut buffer).await.map_err(|error| format!("No se pudo leer la descarga parcial de {}: {error}", file.path))?;
                if read == 0 { break; }
                hasher.update(&buffer[..read]);
                received += read as u64;
            }
            if received > 0 {
                counters.bytes_done = (counters.bytes_done + received).min(counters.total_bytes);
            }
        } else {
            let _ = tokio::fs::remove_file(&temporary_file).await;
        }
    }
    if received == file.size {
        if hex::encode(hasher.clone().finalize()) == file.sha256 {
            place_verified_file(&temporary_file, destination, file).await?;
            counters.downloaded_files += 1;
            counters.emit(app, "verifying", &format!("Verificado {}", file.path), version, Some(&file.path), true);
            return Ok(());
        }
        let _ = tokio::fs::remove_file(&temporary_file).await;
        hasher = Sha256::new();
        received = 0;
        counters.bytes_done = counters.bytes_done.saturating_sub(file.size);
    }

    let url = format!("{}/api/v1/files/{}", api_base(base_url), file.sha256);
    counters.emit(app, phase, &format!("Descargando {}", file.path), version, Some(&file.path), true);
    let mut request = http_client().get(&url);
    if received > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={received}-"));
    }
    let response = request
        .send()
        .await
        .map_err(|error| format!("No se pudo descargar {}: {error}", file.path))?;
    let status = response.status();
    if status == StatusCode::PARTIAL_CONTENT && received == 0 {
        // Algunos proxies devuelven 206 aunque no se pidió un rango; se trata como respuesta completa.
    } else if status == StatusCode::OK && received > 0 {
        // El servidor ignoró Range: se reinicia el archivo desde cero.
        counters.bytes_done = counters.bytes_done.saturating_sub(received);
        received = 0;
        hasher = Sha256::new();
    } else if !status.is_success() {
        return Err(api_error(response, &format!("No se pudo descargar {}", file.path)).await);
    }

    let mut output = if received > 0 {
        tokio::fs::OpenOptions::new()
            .append(true)
            .open(&temporary_file)
            .await
            .map_err(|error| format!("No se pudo reanudar la descarga de {}: {error}", file.path))?
    } else {
        tokio::fs::File::create(&temporary_file)
            .await
            .map_err(|error| format!("No se pudo crear el archivo temporal de {}: {error}", file.path))?
    };
    let mut response = response;
    loop {
        check_cancel()?;
        let chunk = match tokio::time::timeout(IDLE_TIMEOUT, response.chunk()).await {
            Err(_) => {
                return Err(format!(
                    "La descarga de {} se quedó sin datos durante {} s. Se reanudará en la próxima descarga.",
                    file.path,
                    IDLE_TIMEOUT.as_secs()
                ));
            }
            Ok(Err(error)) => {
                return Err(format!("Se interrumpió la descarga de {}: {error}. Se reanudará en la próxima descarga.", file.path));
            }
            Ok(Ok(None)) => break,
            Ok(Ok(Some(chunk))) => chunk,
        };
        received += chunk.len() as u64;
        if received > file.size {
            drop(output);
            let _ = tokio::fs::remove_file(&temporary_file).await;
            return Err(format!("El servidor envió más bytes de los declarados para {}.", file.path));
        }
        hasher.update(&chunk);
        if let Err(error) = output.write_all(&chunk).await {
            drop(output);
            let _ = tokio::fs::remove_file(&temporary_file).await;
            return Err(format!("No se pudo escribir {}: {error}", file.path));
        }
        counters.bytes_done = (counters.bytes_done + chunk.len() as u64).min(counters.total_bytes);
        counters.network_bytes += chunk.len() as u64;
        counters.emit(app, phase, &format!("Descargando {}", file.path), version, Some(&file.path), false);
    }
    output
        .flush()
        .await
        .map_err(|error| format!("No se pudo cerrar {}: {error}", file.path))?;
    drop(output);
    let digest = hex::encode(hasher.finalize());
    if received != file.size || digest != file.sha256 {
        let _ = tokio::fs::remove_file(&temporary_file).await;
        counters.bytes_done = counters.bytes_done.saturating_sub(received);
        return Err(format!(
            "La verificación SHA-256 falló para {} (recibidos {received} de {} bytes). Se volverá a intentar en la próxima descarga.",
            file.path, file.size
        ));
    }
    place_verified_file(&temporary_file, destination, file).await?;
    counters.downloaded_files += 1;
    counters.emit(app, "verifying", &format!("Verificado {}", file.path), version, Some(&file.path), true);
    Ok(())
}

async fn place_verified_file(temporary_file: &Path, destination: &Path, file: &ReleaseFile) -> Result<(), String> {
    if let Some(parent) = destination.parent() {
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|error| format!("No se pudo crear la carpeta de {}: {error}", file.path))?;
    }
    // Rename directo sobre el destino (atómico en Windows); el destino solo se toca al tener el archivo completo.
    match tokio::fs::rename(temporary_file, destination).await {
        Ok(()) => Ok(()),
        Err(rename_error) => {
            // La caché de descargas puede estar en otro disco que el juego.
            let staging = destination
                .parent()
                .unwrap_or_else(|| Path::new("."))
                .join(format!(".forja-new-{}-{}", file.sha256, std::process::id()));
            if let Err(copy_error) = tokio::fs::copy(temporary_file, &staging).await {
                return Err(format!("No se pudo colocar {} en el destino: {rename_error}; copia falló: {copy_error}", file.path));
            }
            if let Err(error) = tokio::fs::rename(&staging, destination).await {
                let _ = tokio::fs::remove_file(&staging).await;
                return Err(format!("No se pudo colocar {}: {error}", file.path));
            }
            let _ = tokio::fs::remove_file(temporary_file).await;
            Ok(())
        }
    }
}
pub async fn install_game(app: &AppHandle, base_url: &str, profile: &str, target_dir: &str) -> Result<SyncReport, String> {
    if target_dir.trim().is_empty() {
        return Err("Elige primero una carpeta para instalar el juego.".to_string());
    }
    let _operation = OPERATION_LOCK
        .try_lock()
        .map_err(|_| "Ya hay una instalación o actualización en curso.".to_string())?;
    reset_cancel();
    let manifest = latest_game_manifest(base_url, profile)
        .await?
        .ok_or_else(|| "Todavía no hay un release del juego publicado en el servidor.".to_string())?;
    let root = PathBuf::from(target_dir);
    ensure_writable_directory(&root).await?;
    let temporary = download_cache_dir().await?;
    let total_bytes: u64 = manifest.files.iter().map(|file| file.size).sum();
    let mut counters = Counters::new(total_bytes, manifest.files.len() as u32);
    for (index, file) in manifest.files.iter().enumerate() {
        let destination = safe_join(&root, &file.path)?;
        if let Err(error) = download_verified(
            app,
            file,
            &destination,
            &temporary,
            base_url,
            "downloading",
            &manifest.version,
            index as u32 + 1,
            &mut counters,
        )
        .await
        {
            counters.emit(app, "error", &error, &manifest.version, Some(&file.path), true);
            return Err(error);
        }
    }
    check_cancel().map_err(|error| {
        counters.emit(app, "error", &error, &manifest.version, None, true);
        error
    })?;
    let state = LocalState {
        profile: profile.to_string(),
        version: manifest.version.clone(),
        installed_at: now_seconds(),
        files: manifest.files.iter().map(|file| (file.path.clone(), file.sha256.clone())).collect(),
    };
    write_local_state(&root, &state).await?;
    let _ = tokio::fs::remove_dir_all(root.join(".forja-download")).await;
    counters.bytes_done = total_bytes;
    let message = format!("{} instalado y verificado.", manifest.version);
    counters.emit(app, "done", &message, &manifest.version, None, true);
    Ok(SyncReport {
        version: manifest.version,
        downloaded_files: counters.downloaded_files,
        network_bytes: counters.network_bytes,
        skipped_files: counters.skipped_files,
        patches_applied: Vec::new(),
        up_to_date: false,
    })
}

fn rollback_patch(root: &Path, backup: &Path, applied: &[(PathBuf, Option<PathBuf>)]) -> Vec<String> {
    let mut failures = Vec::new();
    for (destination, backup_path) in applied.iter().rev() {
        if let Ok(metadata) = std::fs::metadata(destination) {
            if metadata.is_file() && std::fs::remove_file(destination).is_err() {
                failures.push(format!("No se pudo retirar {}", destination.display()));
                continue;
            }
        }
        if let Some(backup_path) = backup_path {
            if let Some(parent) = destination.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            if let Err(error) = std::fs::rename(backup_path, destination) {
                failures.push(format!("No se pudo restaurar {}: {error}", destination.display()));
            }
        }
    }
    let _ = backup;
    let _ = root;
    failures
}

async fn apply_patch(
    root: &Path,
    temp: &Path,
    patch: &ReleaseManifest,
    backup: &Path,
) -> Result<(), String> {
    let mut applied: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    let mut result: Result<(), String> = Ok(());

    for (index, file) in patch.files.iter().enumerate() {
        let source = safe_join(temp, &file.path)?;
        let destination = safe_join(root, &file.path)?;
        if !source.is_file() {
            return Err(format!("Falta el archivo descargado para {}.", file.path));
        }
        let backup_path = safe_join(backup, &file.path)?;
        let had_backup = destination.is_file();
        if had_backup {
            if let Some(parent) = backup_path.parent() {
                if let Err(error) = tokio::fs::create_dir_all(parent).await {
                    result = Err(format!("No se pudo crear la copia de seguridad de {}: {error}", file.path));
                    break;
                }
            }
            if let Err(error) = tokio::fs::rename(&destination, &backup_path).await {
                result = Err(format!("No se pudo respaldar {} antes de aplicar el parche: {error}", file.path));
                break;
            }
        }
        if let Some(parent) = destination.parent() {
            if let Err(error) = tokio::fs::create_dir_all(parent).await {
                result = Err(format!("No se pudo crear la carpeta de {}: {error}", file.path));
                // El backup ya se movió; lo restauramos enseguida.
                if had_backup {
                    let _ = tokio::fs::rename(&backup_path, &destination).await;
                }
                break;
            }
        }
        if let Err(error) = tokio::fs::rename(&source, &destination).await {
            result = Err(format!("No se pudo aplicar {} (archivo {}/{}): {error}", file.path, index + 1, patch.files.len()));
            if had_backup {
                let _ = tokio::fs::rename(&backup_path, &destination).await;
            }
            break;
        }
        applied.push((destination, had_backup.then_some(backup_path)));
    }

    if result.is_ok() {
        for path in &patch.delete {
            let destination = safe_join(root, path)?;
            if !destination.is_file() {
                continue;
            }
            let backup_path = safe_join(backup, path)?;
            if let Some(parent) = backup_path.parent() {
                if let Err(error) = tokio::fs::create_dir_all(parent).await {
                    result = Err(format!("No se pudo crear la copia de seguridad de {}: {error}", path));
                    break;
                }
            }
            if let Err(error) = tokio::fs::rename(&destination, &backup_path).await {
                result = Err(format!("No se pudo eliminar {} como parte del parche: {error}", path));
                break;
            }
            applied.push((destination, Some(backup_path)));
        }
    }

    if let Err(error) = result {
        let rollback_errors = rollback_patch(root, backup, &applied);
        if rollback_errors.is_empty() {
            return Err(format!("{error} Se restauraron los archivos anteriores."));
        }
        return Err(format!("{error} Además falló la restauración: {}", rollback_errors.join("; ")));
    }
    Ok(())
}

/// Revierte un parche ya aplicado usando su copia de seguridad (si falla el guardado del estado).
fn restore_patch_backup(root: &Path, backup: &Path, patch: &ReleaseManifest) {
    for file in &patch.files {
        let Ok(destination) = safe_join(root, &file.path) else { continue; };
        let Ok(backup_path) = safe_join(backup, &file.path) else { continue; };
        let _ = std::fs::remove_file(&destination);
        if backup_path.is_file() {
            if let Some(parent) = destination.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = std::fs::rename(&backup_path, &destination);
        }
    }
    for path in &patch.delete {
        let Ok(destination) = safe_join(root, path) else { continue; };
        let Ok(backup_path) = safe_join(backup, path) else { continue; };
        if backup_path.is_file() {
            if let Some(parent) = destination.parent() {
                let _ = std::fs::create_dir_all(parent);
            }
            let _ = std::fs::rename(&backup_path, &destination);
        }
    }
}

pub async fn update_game(app: &AppHandle, base_url: &str, profile: &str, target_dir: &str) -> Result<SyncReport, String> {
    if target_dir.trim().is_empty() {
        return Err("Elige primero la carpeta donde está instalado el juego.".to_string());
    }
    let _operation = OPERATION_LOCK
        .try_lock()
        .map_err(|_| "Ya hay una instalación o actualización en curso.".to_string())?;
    reset_cancel();
    let root = PathBuf::from(target_dir);
    ensure_writable_directory(&root).await?;
    let Some(mut state) = local_state(target_dir).await? else {
        return Err("Esta carpeta aún no tiene una instalación de Forge of Azeroth. Usa «Instalar o reparar juego» primero.".to_string());
    };
    if state.profile != profile {
        return Err(format!("La carpeta contiene una instalación del perfil {} y no de {profile}.", state.profile));
    }
    let patches = patches_manifest(base_url, profile).await?;
    let mut patches_applied = Vec::new();
    let mut downloaded_files = 0_u32;
    let mut network_bytes = 0_u64;
    let mut skipped_files = 0_u32;

    loop {
        let Some(patch) = patches
            .iter()
            .find(|patch| patch.base_version.as_deref() == Some(state.version.as_str()) && !patches_applied.contains(&patch.version))
            .cloned()
        else {
            break;
        };
        let identifier = format!("{}-{}-{}", now_seconds(), std::process::id(), patches_applied.len());
        let temp = root.join(format!(".forja-patch-{identifier}"));
        let partial = temp.join("_partial");
        let backup = root.join(format!(".forja-backup-{identifier}"));
        tokio::fs::create_dir_all(&temp)
            .await
            .map_err(|error| format!("No se pudo preparar la carpeta temporal del parche: {error}"))?;
        let total_bytes: u64 = patch.files.iter().map(|file| file.size).sum();
        let mut counters = Counters::new(total_bytes, patch.files.len() as u32);
        for (index, file) in patch.files.iter().enumerate() {
            let destination = safe_join(&temp, &file.path)?;
            if let Err(error) = download_verified(
                app,
                file,
                &destination,
                &partial,
                base_url,
                "downloading",
                &patch.version,
                index as u32 + 1,
                &mut counters,
            )
            .await
            {
                let _ = tokio::fs::remove_dir_all(&temp).await;
                counters.emit(app, "error", &error, &patch.version, Some(&file.path), true);
                return Err(error);
            }
        }
        downloaded_files += counters.downloaded_files;
        skipped_files += counters.skipped_files;
        network_bytes += counters.network_bytes;
        counters.emit(app, "applying", &format!("Aplicando parche {}", patch.version), &patch.version, None, true);
        if let Err(error) = apply_patch(&root, &temp, &patch, &backup).await {
            let _ = tokio::fs::remove_dir_all(&temp).await;
            counters.emit(app, "error", &error, &patch.version, None, true);
            return Err(error);
        }
        for file in &patch.files {
            state.files.insert(file.path.clone(), file.sha256.clone());
        }
        for path in &patch.delete {
            state.files.remove(path);
        }
        state.version = patch.version.clone();
        state.installed_at = now_seconds();
        if let Err(error) = write_local_state(&root, &state).await {
            // El parche ya estaba aplicado: se restaura la copia de seguridad para no dejar el cliente a medias.
            restore_patch_backup(&root, &backup, &patch);
            let _ = tokio::fs::remove_dir_all(&temp).await;
            let _ = tokio::fs::remove_dir_all(&backup).await;
            let message = format!("{error} Se restauraron los archivos anteriores del parche.");
            counters.emit(app, "error", &message, &patch.version, None, true);
            return Err(message);
        }
        let _ = tokio::fs::remove_dir_all(&temp).await;
        let _ = tokio::fs::remove_dir_all(&backup).await;
        patches_applied.push(patch.version);
    }

    let up_to_date = patches_applied.is_empty();
    let message = if up_to_date {
        format!("Tu instalación {} está al día.", state.version)
    } else {
        format!("Parches aplicados: {}. Versión instalada: {}.", patches_applied.join(", "), state.version)
    };
    let _ = app.emit(
        PROGRESS_EVENT,
        Progress {
            phase: "done".to_string(),
            message: message.clone(),
            version: state.version.clone(),
            current_file: None,
            file_index: 0,
            file_total: patches_applied.len() as u32,
            bytes_done: network_bytes,
            total_bytes: network_bytes,
            percent: 100.0,
            bytes_per_second: 0.0,
            eta_seconds: 0,
        },
    );
    Ok(SyncReport {
        version: state.version,
        downloaded_files,
        network_bytes,
        skipped_files,
        patches_applied,
        up_to_date,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unsafe_paths() {
        assert!(safe_join(Path::new("C:/juego"), "Data/patch.MPQ").is_ok());
        assert!(safe_join(Path::new("C:/juego"), "../fuera.txt").is_err());
        assert!(safe_join(Path::new("C:/juego"), "/etc/passwd").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data\\evil").is_err());
        assert!(safe_join(Path::new("C:/juego"), "C:/Windows/win.ini").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data//x").is_err());
    }

    #[test]
    fn rejects_reserved_and_illegal_windows_paths() {
        assert!(safe_join(Path::new("C:/juego"), "Data/CON").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data/nul.txt").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data/COM1.mpq").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data/aux").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data/file?.txt").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data/file.").is_err());
        assert!(safe_join(Path::new("C:/juego"), "Data/archivo normal.mpq").is_ok());
        assert!(safe_join(Path::new("C:/juego"), "Data/console.txt").is_ok());
    }

    #[test]
    fn manifest_rejects_duplicates_and_limits() {
        let sha = "a".repeat(64);
        let make = |files: Vec<ReleaseFile>| ReleaseManifest {
            schema_version: 1,
            kind: "game".to_string(),
            profile: "p".to_string(),
            version: "1".to_string(),
            base_version: None,
            created_at: None,
            notes: None,
            files,
            delete: Vec::new(),
        };
        let good = make(vec![ReleaseFile { path: "Data/A.mpq".to_string(), sha256: sha.clone(), size: 10 }]);
        assert!(validate_manifest(&good, "game", "p").is_ok());
        let duplicate = make(vec![
            ReleaseFile { path: "Data/A.mpq".to_string(), sha256: sha.clone(), size: 10 },
            ReleaseFile { path: "data/a.mpq".to_string(), sha256: sha.clone(), size: 10 },
        ]);
        assert!(validate_manifest(&duplicate, "game", "p").is_err());
        let huge = make(vec![ReleaseFile { path: "Data/A.mpq".to_string(), sha256: sha.clone(), size: MAX_TOTAL_BYTES + 1 }]);
        assert!(validate_manifest(&huge, "game", "p").is_err());
    }

    #[test]
    fn created_sort_key_orders_numbers_and_iso_dates() {
        assert!(created_sort_key(Some("100")) < created_sort_key(Some("200")));
        assert!(created_sort_key(Some("2026-01-02T00:00:00Z")) < created_sort_key(Some("2026-01-10T00:00:00Z")));
        assert!(created_sort_key(Some("999")) < created_sort_key(Some("2026-01-01T00:00:00Z")));
        assert!(created_sort_key(Some("2026-01-01T00:00:00Z")) < created_sort_key(None));
    }

    #[test]
    fn percent_is_bounded() {
        let mut counters = Counters::new(200, 2);
        counters.bytes_done = 50;
        assert_eq!(counters.percent(), 25.0);
        counters.bytes_done = 500;
        assert_eq!(counters.percent(), 100.0);
    }
}
