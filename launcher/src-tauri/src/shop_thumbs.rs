use std::{
    collections::{HashMap, HashSet},
    fs,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, OnceLock},
    time::{SystemTime, UNIX_EPOCH},
};

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

pub const MAX_BYTES: u64 = 150 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 500;
const MAX_IMAGE_BYTES: usize = 4 * 1024 * 1024;
const INDEX_FILE: &str = "index.json";
const FLUSH_INTERVAL_MS: u64 = 60_000;

#[derive(Serialize, Deserialize, Clone)]
struct Entry {
    bytes: u64,
    used: u64,
}

#[derive(Default)]
struct CacheState {
    loaded: bool,
    index: HashMap<String, Entry>,
    last_flush: u64,
}

// El índice vive en memoria y solo se vuelca a disco en escrituras o cada minuto al tocarse por lectura.
static STATE: OnceLock<Mutex<CacheState>> = OnceLock::new();

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ThumbStats {
    count: usize,
    bytes: u64,
    max_bytes: u64,
    max_entries: usize,
}

fn base_dir() -> Result<PathBuf, String> {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    Ok(base.join("ForjaDelReino").join("shop-thumbs"))
}

fn ensure_dir() -> Result<PathBuf, String> {
    let dir = base_dir()?;
    fs::create_dir_all(&dir).map_err(|error| format!("No se pudo crear la caché de miniaturas: {error}"))?;
    Ok(dir)
}

fn lock_state() -> Result<MutexGuard<'static, CacheState>, String> {
    STATE
        .get_or_init(|| Mutex::new(CacheState::default()))
        .lock()
        .map_err(|_| "La caché de miniaturas está bloqueada.".to_string())
}

/// Acepta PNG y WebP (retratos propios en WebP, miniaturas y retratos del mercado en PNG).
fn supported_image(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0x89, b'P', b'N', b'G'])
        || (bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP")
}

/// Solo se aceptan claves del generador del launcher: sin rutas ni separadores.
fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 200
        && key.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b':' | b'.' | b'_' | b'-'))
}

fn file_name_for(key: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(key.as_bytes());
    format!("{}.png", hex::encode(hasher.finalize()))
}

fn index_path(dir: &Path) -> PathBuf {
    dir.join(INDEX_FILE)
}

fn load_index_from_disk(dir: &Path) -> HashMap<String, Entry> {
    fs::read_to_string(index_path(dir))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_index(dir: &Path, index: &HashMap<String, Entry>) -> Result<(), String> {
    let raw = serde_json::to_vec(index).map_err(|error| format!("No se pudo serializar el índice de miniaturas: {error}"))?;
    let temporary = dir.join(format!("{INDEX_FILE}.tmp"));
    fs::write(&temporary, raw).map_err(|error| format!("No se pudo escribir el índice de miniaturas: {error}"))?;
    fs::rename(&temporary, index_path(dir)).map_err(|error| format!("No se pudo guardar el índice de miniaturas: {error}"))
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|elapsed| elapsed.as_millis() as u64).unwrap_or(0)
}

/// Carga el índice de disco una sola vez por proceso.
fn ensure_loaded(state: &mut CacheState, dir: &Path) {
    if !state.loaded {
        state.index = load_index_from_disk(dir);
        state.loaded = true;
    }
}

/// Borra las miniaturas más antiguas hasta respetar los límites y limpia restos de escrituras fallidas.
fn prune(dir: &Path, index: &mut HashMap<String, Entry>) {
    let mut total: u64 = index.values().map(|entry| entry.bytes).sum();
    while !index.is_empty() && (total > MAX_BYTES || index.len() > MAX_ENTRIES) {
        let Some(oldest) = index.iter().min_by_key(|(_, entry)| entry.used).map(|(key, _)| key.clone()) else { break; };
        let Some(entry) = index.remove(&oldest) else { break; };
        let _ = fs::remove_file(dir.join(file_name_for(&oldest)));
        total = total.saturating_sub(entry.bytes);
    }
    let known: HashSet<String> = index.keys().map(|key| file_name_for(key)).collect();
    let Ok(entries) = fs::read_dir(dir) else { return; };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if (name.ends_with(".png") && !known.contains(&name)) || name.ends_with(".tmp") {
            let _ = fs::remove_file(entry.path());
        }
    }
}

#[tauri::command]
pub async fn shop_thumb_get(key: String) -> Result<Option<String>, String> {
    if !valid_key(&key) {
        return Ok(None);
    }
    let dir = base_dir()?;
    let mut state = lock_state()?;
    ensure_loaded(&mut state, &dir);
    if !state.index.contains_key(&key) {
        return Ok(None);
    }
    let bytes = match fs::read(dir.join(file_name_for(&key))) {
        Ok(bytes) => bytes,
        Err(_) => {
            state.index.remove(&key);
            let _ = save_index(&dir, &state.index);
            return Ok(None);
        }
    };
    let now = now_ms();
    if let Some(entry) = state.index.get_mut(&key) {
        entry.used = now;
    }
    // El toque de LRU se persiste como mucho una vez por minuto (antes se reescribía el índice en cada lectura).
    if now.saturating_sub(state.last_flush) >= FLUSH_INTERVAL_MS {
        if save_index(&dir, &state.index).is_ok() {
            state.last_flush = now;
        }
    }
    Ok(Some(STANDARD.encode(bytes)))
}

#[tauri::command]
pub async fn shop_thumb_put(key: String, data_base64: String) -> Result<(), String> {
    if !valid_key(&key) {
        return Err("Clave de miniatura no válida.".to_string());
    }
    // Se rechaza por longitud antes de decodificar para no reservar memoria por un payload arbitrario.
    let max_encoded = (MAX_IMAGE_BYTES + 2) / 3 * 4 + 16;
    if data_base64.len() > max_encoded {
        return Err("La miniatura supera el tamaño máximo permitido.".to_string());
    }
    let bytes = STANDARD.decode(data_base64.as_bytes()).map_err(|_| "La miniatura no está codificada en base64 válido.".to_string())?;
    if bytes.len() < 64 || bytes.len() > MAX_IMAGE_BYTES || !supported_image(&bytes) {
        return Err("La imagen no es un PNG o WebP válido.".to_string());
    }
    let dir = ensure_dir()?;
    let mut state = lock_state()?;
    ensure_loaded(&mut state, &dir);
    let file_name = file_name_for(&key);
    let temporary = dir.join(format!("{file_name}.tmp"));
    fs::write(&temporary, &bytes).map_err(|error| format!("No se pudo escribir la miniatura: {error}"))?;
    fs::rename(&temporary, dir.join(&file_name)).map_err(|error| format!("No se pudo guardar la miniatura: {error}"))?;
    let now = now_ms();
    state.index.insert(key, Entry { bytes: bytes.len() as u64, used: now });
    prune(&dir, &mut state.index);
    save_index(&dir, &state.index)?;
    state.last_flush = now;
    Ok(())
}

#[tauri::command]
pub async fn shop_thumb_stats() -> Result<ThumbStats, String> {
    let dir = base_dir()?;
    let mut state = lock_state()?;
    ensure_loaded(&mut state, &dir);
    Ok(ThumbStats {
        count: state.index.len(),
        bytes: state.index.values().map(|entry| entry.bytes).sum(),
        max_bytes: MAX_BYTES,
        max_entries: MAX_ENTRIES,
    })
}

#[tauri::command]
pub async fn shop_thumb_clear() -> Result<u64, String> {
    let dir = base_dir()?;
    let mut state = lock_state()?;
    ensure_loaded(&mut state, &dir);
    let freed: u64 = state.index.values().map(|entry| entry.bytes).sum();
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.ends_with(".png") || name.ends_with(".tmp") || name == INDEX_FILE {
                let _ = fs::remove_file(entry.path());
            }
        }
    }
    state.index.clear();
    state.last_flush = 0;
    Ok(freed)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(label: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("forja-thumbs-{label}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn accepts_png_and_webp_only() {
        assert!(supported_image(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]));
        assert!(supported_image(b"RIFF\x10\x00\x00\x00WEBPVP8 "));
        assert!(!supported_image(b"RIFF\x10\x00\x00\x00WAVEfmt "));
        assert!(!supported_image(b"GIF89a"));
        assert!(!supported_image(b"RIFF"));
    }

    #[test]
    fn rejects_keys_with_paths() {
        assert!(valid_key("v1:123:abc:2"));
        assert!(!valid_key("../escape"));
        assert!(!valid_key("a/b"));
        assert!(!valid_key(""));
        assert!(!valid_key(&"x".repeat(201)));
    }

    #[test]
    fn file_name_is_stable_and_safe() {
        let first = file_name_for("v1:5:abc:2");
        assert_eq!(first, file_name_for("v1:5:abc:2"));
        assert_ne!(first, file_name_for("v1:6:abc:2"));
        assert!(first.ends_with(".png") && first.len() == 68);
    }

    #[test]
    fn prune_keeps_the_most_recent_entries() {
        let dir = temp_dir("prune");
        let mut index = HashMap::new();
        for number in 0..(MAX_ENTRIES + 25) {
            let key = format!("v1:{number}:scope:1");
            fs::write(dir.join(file_name_for(&key)), b"png").unwrap();
            index.insert(key, Entry { bytes: 3, used: number as u64 });
        }
        prune(&dir, &mut index);
        assert_eq!(index.len(), MAX_ENTRIES);
        assert!(index.contains_key(&format!("v1:{}:scope:1", MAX_ENTRIES + 24)));
        assert!(!index.contains_key("v1:0:scope:1"));
        assert!(!dir.join(file_name_for("v1:0:scope:1")).exists());
        let _ = fs::remove_dir_all(&dir);
    }
}
