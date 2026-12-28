use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicU16, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};
#[cfg(target_os = "windows")]
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};

const CACHE_VERSION: u64 = 2;
static SERVER: OnceLock<Mutex<Option<Child>>> = OnceLock::new();
#[cfg(target_os = "windows")]
// Job Object con KILL_ON_JOB_CLOSE: si el launcher muere, Windows termina también el node.exe del visor.
static JOB_OBJECT: OnceLock<Mutex<Option<OwnedHandle>>> = OnceLock::new();
static PORT: AtomicU16 = AtomicU16::new(0);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerStatus {
    state: String,
    base_url: Option<String>,
    message: Option<String>,
    cache_dir: String,
    fingerprint: Option<String>,
    cache_version: u64,
}

fn strip_extended_prefix(path: PathBuf) -> PathBuf {
    let text = path.to_string_lossy();
    if let Some(rest) = text.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{}", rest));
    }
    if let Some(rest) = text.strip_prefix(r"\\?\") {
        return PathBuf::from(rest);
    }
    path
}
fn viewer_root(app: &AppHandle) -> Result<PathBuf, String> {
    let resources = app
        .path()
        .resource_dir()
        .map_err(|error| format!("No se pudo resolver el directorio de recursos: {error}"))?;
    for candidate in [
        resources.join("resources").join("viewer"),
        resources.join("viewer"),
        resources.join("resources").join("viewer").join("resources").join("viewer"),
    ] {
        if candidate.join("server.mjs").is_file() && candidate.join("mpqSource.mjs").is_file() {
            return Ok(strip_extended_prefix(candidate));
        }
    }
    Err("No se encontraron los recursos del visor 3D en la instalación.".to_string())
}

fn cache_dir() -> Result<PathBuf, String> {
    let base = std::env::var("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(|_| std::env::temp_dir());
    let dir = base.join("ForjaDelReino").join("wow-viewer-data");
    fs::create_dir_all(&dir).map_err(|error| format!("No se pudo crear la caché del visor: {error}"))?;
    Ok(dir)
}

fn marker_path(cache: &Path) -> PathBuf {
    cache.join(".forja-ready")
}

fn read_marker(cache: &Path) -> Option<Value> {
    let raw = fs::read_to_string(marker_path(cache)).ok()?;
    serde_json::from_str(&raw).ok()
}

fn server_alive() -> bool {
    let Some(server) = SERVER.get() else { return false; };
    let Ok(mut guard) = server.lock() else { return false; };
    if let Some(child) = guard.as_mut() {
        match child.try_wait() {
            Ok(None) => return PORT.load(Ordering::SeqCst) != 0,
            _ => {
                *guard = None;
                PORT.store(0, Ordering::SeqCst);
            }
        }
    }
    false
}

fn node_command(viewer_root: &Path) -> Command {
    let bundled = viewer_root.join(if cfg!(windows) { "node.exe" } else { "node" });
    let executable = if bundled.is_file() { bundled } else { PathBuf::from("node") };
    let mut command = Command::new(executable);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    command
}

fn status_from(cache: &Path, state: &str, message: Option<String>) -> ViewerStatus {
    let port = PORT.load(Ordering::SeqCst);
    let fingerprint = read_marker(cache)
        .and_then(|marker| marker.get("clientFingerprint").and_then(Value::as_str).map(str::to_string));
    ViewerStatus {
        state: state.to_string(),
        base_url: if state == "ready" && port != 0 { Some(format!("http://127.0.0.1:{port}")) } else { None },
        message,
        cache_dir: cache.to_string_lossy().to_string(),
        fingerprint,
        cache_version: CACHE_VERSION,
    }
}

fn read_error(cache: &Path) -> Option<String> {
    fs::read_to_string(cache.join(".forja-error")).ok().filter(|value| !value.trim().is_empty())
}

fn write_error(cache: &Path, message: String) {
    let _ = fs::write(cache.join(".forja-error"), message);
}

fn log_tail(path: &Path, max_chars: usize) -> String {
    fs::read_to_string(path)
        .unwrap_or_default()
        .chars()
        .rev()
        .take(max_chars)
        .collect::<String>()
        .chars()
        .rev()
        .collect()
}

fn attach_child_to_job(child: &Child) {
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::JobObjects::{
            AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
            JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        };
        let slot = JOB_OBJECT.get_or_init(|| Mutex::new(None));
        let Ok(mut guard) = slot.lock() else { return; };
        if guard.is_none() {
            unsafe {
                let handle = CreateJobObjectW(std::ptr::null(), std::ptr::null());
                if handle.is_null() { return; }
                let owned = OwnedHandle::from_raw_handle(handle as _);
                let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = std::mem::zeroed();
                info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
                if SetInformationJobObject(
                    handle,
                    JobObjectExtendedLimitInformation,
                    &info as *const _ as *const _,
                    std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
                ) == 0
                {
                    return;
                }
                *guard = Some(owned);
            }
        }
        if let Some(job) = guard.as_ref() {
            unsafe {
                AssignProcessToJobObject(job.as_raw_handle() as _, child.as_raw_handle() as _);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    let _ = child;
}

fn start_server(app: &AppHandle, cache: &Path) -> Result<(), String> {
    if server_alive() {
        return Ok(());
    }
    let root = viewer_root(app)?;
    let mut guard = SERVER
        .get_or_init(|| Mutex::new(None))
        .lock()
        .map_err(|_| "No se pudo bloquear el visor 3D.".to_string())?;
    if let Some(child) = guard.as_mut() {
        if child.try_wait().map(|status| status.is_none()).unwrap_or(false) {
            return Ok(());
        }
        *guard = None;
    }
    let candidates: Vec<u16> = (17893_u16..17920_u16)
        .filter(|port| TcpListener::bind(("127.0.0.1", *port)).is_ok())
        .take(3)
        .collect();
    if candidates.is_empty() {
        return Err("No hay ningún puerto local libre para el visor 3D.".to_string());
    }
    let log_path = cache.join("server.log");
    let mut last_error = "El servidor local del visor 3D no respondió.".to_string();
    for port in candidates {
        let log = File::create(&log_path).map_err(|error| format!("No se pudo crear el log del visor: {error}"))?;
        let log_err = log.try_clone().map_err(|error| error.to_string())?;
        let mut child = node_command(&root)
            .arg(root.join("server.mjs"))
            .arg(cache)
            .arg(port.to_string())
            .stdin(Stdio::null())
            .stdout(Stdio::from(log))
            .stderr(Stdio::from(log_err))
            .spawn()
            .map_err(|error| format!("No se pudo iniciar Node.js para la vista 3D: {error}"))?;
        let started = Instant::now();
        let marker = format!("FORJA_VIEWER_SERVER_READY http://127.0.0.1:{port}");
        let mut ready = false;
        while started.elapsed() < Duration::from_secs(8) {
            if child.try_wait().ok().flatten().is_some() {
                break;
            }
            // Solo se acepta el puerto cuando nuestro servidor escribe su marcador tras escuchar:
            // si otro proceso ocupa el puerto, el hijo sale y se prueba el siguiente candidato.
            let announced = fs::read_to_string(&log_path).map(|text| text.contains(&marker)).unwrap_or(false);
            if announced && TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(250)).is_ok() {
                ready = true;
                break;
            }
            thread::sleep(Duration::from_millis(120));
        }
        if ready {
            attach_child_to_job(&child);
            PORT.store(port, Ordering::SeqCst);
            *guard = Some(child);
            let _ = fs::remove_file(cache.join(".forja-error"));
            return Ok(());
        }
        let _ = child.kill();
        let _ = child.wait();
        last_error = format!("El servidor local del visor 3D no respondió en el puerto {port}. {}", log_tail(&log_path, 900));
    }
    Err(last_error)
}

fn collect_client_files(root: &Path, current: &Path, files: &mut Vec<(String, u64)>) -> std::io::Result<()> {
    let mut entries: Vec<_> = fs::read_dir(current)?.filter_map(Result::ok).collect();
    entries.sort_by_key(|entry| entry.file_name());
    for entry in entries {
        let path = entry.path();
        let metadata = fs::metadata(&path)?;
        if metadata.is_dir() {
            collect_client_files(root, &path, files)?;
        } else if metadata.is_file() {
            let relative = path.strip_prefix(root).unwrap_or(&path).to_string_lossy().replace('\\', "/").to_lowercase();
            files.push((relative, metadata.len()));
        }
    }
    Ok(())
}

/// Huella ligera del cliente (wow.exe + nombres/tamaños de Data) para reutilizar la caché al cambiar de carpeta.
fn client_fingerprint(client: &Path) -> Option<String> {
    // Recorrer Data/ entero es costoso: se cachea 5 minutos por carpeta de cliente.
    let key = client.to_string_lossy().to_string();
    if let Ok(cache) = fingerprint_cache().lock() {
        if let Some((at, value)) = cache.get(&key) {
            if at.elapsed() < Duration::from_secs(300) {
                return value.clone();
            }
        }
    }
    let value = compute_client_fingerprint(client);
    if let Ok(mut cache) = fingerprint_cache().lock() {
        cache.insert(key, (Instant::now(), value.clone()));
    }
    value
}

fn fingerprint_cache() -> &'static Mutex<HashMap<String, (Instant, Option<String>)>> {
    static CACHE: OnceLock<Mutex<HashMap<String, (Instant, Option<String>)>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn compute_client_fingerprint(client: &Path) -> Option<String> {
    let wow = fs::metadata(client.join("wow.exe")).ok()?;
    if !wow.is_file() { return None; }
    let mut files = vec![("wow.exe".to_string(), wow.len())];
    let data = client.join("Data");
    if data.is_dir() {
        collect_client_files(client, &data, &mut files).ok()?;
    }
    files.sort_by(|left, right| left.0.cmp(&right.0).then(left.1.cmp(&right.1)));
    let mut hasher = Sha256::new();
    for (relative, size) in files {
        hasher.update(relative.as_bytes());
        hasher.update(b"\t");
        hasher.update(size.to_string().as_bytes());
        hasher.update(b"\n");
    }
    Some(hex::encode(hasher.finalize()))
}

fn marker_matches_client(marker: &Value, game_path: &str) -> bool {
    if marker.get("cacheVersion").and_then(Value::as_u64) != Some(CACHE_VERSION) {
        return false;
    }
    match marker.get("clientFingerprint").and_then(Value::as_str) {
        Some(saved) => client_fingerprint(Path::new(game_path)).map(|current| current == saved).unwrap_or(false),
        None => false,
    }
}

fn detect_locale(client: &Path) -> String {
    let data = client.join("Data");
    let Ok(entries) = fs::read_dir(&data) else { return "esMX".to_string(); };
    let mut names: Vec<String> = entries
        .flatten()
        .filter(|entry| entry.path().is_dir())
        .map(|entry| entry.file_name().to_string_lossy().to_string())
        .filter(|name| name.len() == 4 && name.chars().all(|ch| ch.is_ascii_alphabetic()))
        .collect();
    names.sort();
    for name in names {
        let wanted = format!("locale-{}.mpq", name.to_lowercase());
        let Ok(inner) = fs::read_dir(data.join(&name)) else { continue; };
        if inner.flatten().any(|entry| entry.file_name().to_string_lossy().to_lowercase() == wanted) {
            return name;
        }
    }
    "esMX".to_string()
}

/// Borra la caché de la extracción completa antigua; conserva iconos, marcador y LRU nueva.
fn cleanup_legacy_cache(cache: &Path) {
    let Ok(entries) = fs::read_dir(cache) else { return; };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(name.as_str(), ".forja-ready" | ".forja-error" | "server.log" | "lazy-cache" | "icons") {
            continue;
        }
        let path = entry.path();
        if path.is_dir() {
            let _ = fs::remove_dir_all(path);
        } else {
            let _ = fs::remove_file(path);
        }
    }
}
fn status_after_ready(app: &AppHandle, cache: &Path, game_path: &str) -> ViewerStatus {
    let Some(marker) = read_marker(cache) else {
        return status_from(cache, "missing", Some("La caché de modelos 3D aún no está preparada.".to_string()));
    };
    if !marker_matches_client(&marker, game_path) {
        return status_from(cache, "missing", Some("La caché 3D pertenece a otra versión del cliente. Vuelve a abrir la vista previa para regenerarla.".to_string()));
    }
    if let Err(error) = start_server(app, cache) {
        return status_from(cache, "error", Some(error));
    }
    status_from(cache, "ready", None)
}

fn status_impl(app: &AppHandle, game_path: &str) -> ViewerStatus {
    let Ok(cache) = cache_dir() else {
        return ViewerStatus { state: "error".to_string(), base_url: None, message: Some("No se pudo preparar la carpeta de caché del visor.".to_string()), cache_dir: String::new(), fingerprint: None, cache_version: CACHE_VERSION };
    };
    if server_alive() {
        return status_from(&cache, "ready", None);
    }
    // La caché preparada manda sobre un .forja-error antiguo de un intento anterior.
    if marker_path(&cache).is_file() {
        return status_after_ready(app, &cache, game_path);
    }
    if let Some(error) = read_error(&cache) {
        return status_from(&cache, "error", Some(error));
    }
    status_from(&cache, "missing", Some("La vista previa 3D se prepara la primera vez que abres un artículo con modelo.".to_string()))
}

#[tauri::command]
pub async fn viewer_status(app: AppHandle, game_path: String) -> Result<ViewerStatus, String> {
    // El estado recorre disco y puede arrancar el servidor: nunca en el hilo de interfaz.
    tauri::async_runtime::spawn_blocking(move || status_impl(&app, &game_path))
        .await
        .map_err(|error| format!("No se pudo consultar el visor 3D: {error}"))
}

#[tauri::command]
pub async fn viewer_prepare(app: AppHandle, game_path: String) -> Result<ViewerStatus, String> {
    tauri::async_runtime::spawn_blocking(move || prepare_impl(&app, &game_path))
        .await
        .map_err(|error| format!("No se pudo preparar el visor 3D: {error}"))?
}

fn prepare_impl(app: &AppHandle, game_path: &str) -> Result<ViewerStatus, String> {
    let game = PathBuf::from(game_path.trim());
    if !game.join("wow.exe").is_file() || !game.join("Data").is_dir() {
        return Ok(ViewerStatus {
            state: "unavailable".to_string(),
            base_url: None,
            message: Some("La carpeta del juego no contiene un cliente válido con wow.exe y Data/.".to_string()),
            cache_dir: cache_dir().map(|path| path.to_string_lossy().to_string()).unwrap_or_default(),
            fingerprint: None,
            cache_version: CACHE_VERSION,
        });
    }
    let cache = cache_dir()?;
    if server_alive() {
        return Ok(status_from(&cache, "ready", None));
    }
    if let Some(marker) = read_marker(&cache) {
        if marker_matches_client(&marker, game_path) {
            return Ok(status_after_ready(app, &cache, game_path));
        }
    }
    let _ = fs::remove_file(cache.join(".forja-error"));
    let previous = read_marker(&cache);
    let fingerprint = client_fingerprint(&game);
    let keep_icons = match (previous.as_ref().and_then(|marker| marker.get("clientFingerprint")).and_then(Value::as_str), fingerprint.as_deref()) {
        (Some(old), Some(new)) => old == new,
        _ => false,
    };
    if !keep_icons {
        let _ = fs::remove_dir_all(cache.join("icons"));
    }
    let locale = detect_locale(&game);
    let marker = serde_json::json!({
        "cacheVersion": CACHE_VERSION,
        "clientDir": game.to_string_lossy(),
        "locale": locale,
        "clientFingerprint": fingerprint,
    });
    fs::write(marker_path(&cache), serde_json::to_string(&marker).map_err(|error| format!("No se pudo escribir el marcador del visor: {error}"))?)
        .map_err(|error| format!("No se pudo escribir el marcador del visor: {error}"))?;
    let cleanup_cache = cache.clone();
    thread::spawn(move || cleanup_legacy_cache(&cleanup_cache));
    if let Err(error) = start_server(app, &cache) {
        write_error(&cache, error.clone());
        // Sin marcador, el siguiente estado vuelve a intentar la preparación en lugar de fallar siempre.
        let _ = fs::remove_file(marker_path(&cache));
        return Ok(status_from(&cache, "error", Some(error)));
    }
    Ok(status_from(&cache, "ready", None))
}

pub fn shutdown() {
    if let Some(server) = SERVER.get() {
        if let Ok(mut guard) = server.lock() {
            if let Some(child) = guard.as_mut() {
                let _ = child.kill();
                let _ = child.wait();
            }
            *guard = None;
        }
    }
    #[cfg(target_os = "windows")]
    if let Some(job) = JOB_OBJECT.get() {
        if let Ok(mut guard) = job.lock() {
            guard.take();
        }
    }
    if let Ok(cache) = cache_dir() {
        let _ = fs::remove_file(cache.join(".forja-error"));
    }
    PORT.store(0, Ordering::SeqCst);
}

#[tauri::command]
pub async fn viewer_stop() -> Result<(), String> {
    shutdown();
    Ok(())
}

#[allow(dead_code)]
fn _read_tail_for_debug(path: &Path) -> String {
    let mut file = match File::open(path) { Ok(file) => file, Err(_) => return String::new() };
    let mut data = Vec::new();
    let _ = file.read_to_end(&mut data);
    let _ = std::io::stderr().write_all(&[]);
    String::from_utf8_lossy(&data).into_owned()
}
