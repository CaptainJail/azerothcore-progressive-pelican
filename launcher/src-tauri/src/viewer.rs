use std::{
    fs::{self, File},
    io::{Read, Write},
    net::{TcpListener, TcpStream},
    path::{Path, PathBuf},
    process::{Child, Command, Stdio},
    sync::{
        atomic::{AtomicBool, AtomicU16, Ordering},
        Mutex, OnceLock,
    },
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager};

static PREPARING: AtomicBool = AtomicBool::new(false);
static SERVER: OnceLock<Mutex<Option<Child>>> = OnceLock::new();
static PORT: AtomicU16 = AtomicU16::new(0);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerStatus {
    state: String,
    base_url: Option<String>,
    message: Option<String>,
    cache_dir: String,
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
        if candidate.join("server.mjs").is_file() && candidate.join("extract.mjs").is_file() {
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
    ViewerStatus {
        state: state.to_string(),
        base_url: if state == "ready" && port != 0 { Some(format!("http://127.0.0.1:{port}")) } else { None },
        message,
        cache_dir: cache.to_string_lossy().to_string(),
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
    let port = (17893_u16..17920_u16)
        .find(|port| TcpListener::bind(("127.0.0.1", *port)).is_ok())
        .ok_or_else(|| "No hay ningún puerto local libre para el visor 3D.".to_string())?;
    let log_path = cache.join("server.log");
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
    let mut ready = false;
    while started.elapsed() < Duration::from_secs(8) {
        if TcpStream::connect_timeout(&std::net::SocketAddr::from(([127, 0, 0, 1], port)), Duration::from_millis(250)).is_ok() {
            ready = true;
            break;
        }
        if child.try_wait().ok().flatten().is_some() {
            break;
        }
        thread::sleep(Duration::from_millis(150));
    }
    if !ready {
        let _ = child.kill();
        let _ = child.wait();
        let tail = log_tail(&log_path, 900);
        return Err(format!("El servidor local del visor 3D no respondió. {}", tail));
    }
    PORT.store(port, Ordering::SeqCst);
    *guard = Some(child);
    Ok(())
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
    match marker.get("clientFingerprint").and_then(Value::as_str) {
        Some(saved) => client_fingerprint(Path::new(game_path)).map(|current| current == saved).unwrap_or(false),
        // Las cachés antiguas no tienen huella; se reutilizan para no repetir una extracción de decenas de minutos.
        None => true,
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
        return ViewerStatus { state: "error".to_string(), base_url: None, message: Some("No se pudo preparar la carpeta de caché del visor.".to_string()), cache_dir: String::new() };
    };
    if server_alive() {
        return status_from(&cache, "ready", None);
    }
    if PREPARING.load(Ordering::SeqCst) {
        return status_from(&cache, "preparing", Some("Extrayendo modelos y texturas del cliente por primera vez. Puede tardar unos minutos.".to_string()));
    }
    if let Some(error) = read_error(&cache) {
        return status_from(&cache, "error", Some(error));
    }
    if marker_path(&cache).is_file() {
        return status_after_ready(app, &cache, game_path);
    }
    status_from(&cache, "missing", Some("La vista previa 3D se prepara la primera vez que abres un artículo con modelo.".to_string()))
}

#[tauri::command]
pub async fn viewer_status(app: AppHandle, game_path: String) -> Result<ViewerStatus, String> {
    Ok(status_impl(&app, &game_path))
}

#[tauri::command]
pub async fn viewer_prepare(app: AppHandle, game_path: String) -> Result<ViewerStatus, String> {
    let game = PathBuf::from(game_path.trim());
    if !game.join("wow.exe").is_file() || !game.join("Data").is_dir() {
        return Ok(ViewerStatus {
            state: "unavailable".to_string(),
            base_url: None,
            message: Some("La carpeta del juego no contiene un cliente válido con wow.exe y Data/.".to_string()),
            cache_dir: cache_dir().map(|path| path.to_string_lossy().to_string()).unwrap_or_default(),
        });
    }
    let cache = cache_dir()?;
    if server_alive() {
        return Ok(status_from(&cache, "ready", None));
    }
    if PREPARING.load(Ordering::SeqCst) {
        return Ok(status_from(&cache, "preparing", Some("La extracción de modelos 3D ya está en curso.".to_string())));
    }
    if let Some(marker) = read_marker(&cache) {
        if marker_matches_client(&marker, &game_path) {
            return Ok(status_after_ready(&app, &cache, &game_path));
        }
    }
    let root = viewer_root(&app)?;
    let _ = fs::remove_file(cache.join(".forja-error"));
    let log_path = cache.join("extract.log");
    let log = File::create(&log_path).map_err(|error| format!("No se pudo crear el log de extracción: {error}"))?;
    let log_err = log.try_clone().map_err(|error| error.to_string())?;
    let mut child = node_command(&root)
        .arg(root.join("extract.mjs"))
        .arg(&game)
        .arg(&cache)
        .stdin(Stdio::null())
        .stdout(Stdio::from(log))
        .stderr(Stdio::from(log_err))
        .spawn()
        .map_err(|error| format!("No se pudo iniciar Node.js para extraer los modelos: {error}"))?;
    PREPARING.store(true, Ordering::SeqCst);
    let cache_for_thread = cache.clone();
    thread::spawn(move || {
        let status = child.wait();
        match status {
            Ok(exit) if exit.success() && marker_path(&cache_for_thread).is_file() => {
                let _ = fs::remove_file(cache_for_thread.join(".forja-error"));
            }
            Ok(exit) => {
                let tail = log_tail(&cache_for_thread.join("extract.log"), 1400);
                write_error(&cache_for_thread, format!("La extracción de modelos 3D falló (código {}). {}", exit.code().unwrap_or(-1), tail));
            }
            Err(error) => write_error(&cache_for_thread, format!("No se pudo esperar a la extracción de modelos 3D: {error}")),
        }
        PREPARING.store(false, Ordering::SeqCst);
    });
    Ok(status_from(&cache, "preparing", Some("Preparando modelos 3D por primera vez. Se extraen los archivos del cliente local; esto puede tardar unos minutos.".to_string())))
}

#[tauri::command]
pub async fn viewer_stop() -> Result<(), String> {
    if let Some(server) = SERVER.get() {
        if let Ok(mut guard) = server.lock() {
            if let Some(child) = guard.as_mut() {
                let _ = child.kill();
                let _ = child.wait();
            }
            *guard = None;
        }
    }
    PORT.store(0, Ordering::SeqCst);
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
