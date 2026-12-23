use std::{
    env,
    fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
    thread,
    time::{Duration, Instant},
};

use serde::Serialize;

const KEYRING_SERVICE: &str = "ForjaDelReino";
const REALM_HOST: &str = "5.252.52.67";
const WINDOW_WAIT: Duration = Duration::from_secs(50);
const LOGIN_SCREEN_WAIT: Duration = Duration::from_secs(8);

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct GameStatus {
    pub installed: bool,
    pub executable: Option<String>,
    pub version: Option<String>,
    pub profile: Option<String>,
    pub game_path: String,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LaunchResult {
    pub pid: u32,
    pub auto_login: bool,
    pub message: String,
}

fn is_wow_executable(name: &str) -> bool {
    matches!(name.to_ascii_lowercase().as_str(), "wow.exe" | "wow-64.exe")
}

/// Busca el ejecutable principal del cliente sin confundirlo con `patchmenu.exe`.
pub fn find_executable(game_dir: &Path) -> Option<PathBuf> {
    let entries = fs::read_dir(game_dir).ok()?;
    let mut candidates: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| entry.file_type().map(|kind| kind.is_file()).unwrap_or(false))
        .filter(|entry| is_wow_executable(&entry.file_name().to_string_lossy()))
        .map(|entry| entry.path())
        .collect();
    candidates.sort_by_key(|path| {
        let name = path.file_name().map(|name| name.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        if name == "wow.exe" { 0 } else { 1 }
    });
    candidates.into_iter().next()
}

pub async fn status(game_path: String) -> GameStatus {
    let directory = PathBuf::from(&game_path);
    let executable = find_executable(&directory);
    if executable.is_none() {
        return GameStatus {
            installed: false,
            executable: None,
            version: None,
            profile: None,
            game_path,
        };
    }
    let state = crate::distribution::local_state(&game_path).await.ok().flatten();
    GameStatus {
        installed: true,
        executable: executable.map(|path| path.to_string_lossy().to_string()),
        version: state.as_ref().map(|value| value.version.clone()),
        profile: state.map(|value| value.profile),
        game_path,
    }
}

fn directory_is_writable(path: &Path) -> bool {
    let probe = path.join(format!(".forja-write-test-{}", std::process::id()));
    match std::fs::OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = std::fs::remove_file(&probe);
            true
        }
        Err(_) => false,
    }
}
/// Rutas habituales del cliente; devuelve la primera que contenga `wow.exe`.
pub fn default_game_path() -> Option<String> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    candidates.push(PathBuf::from(r"C:\Program Files\WoW 3.3.5a HD (esMX)"));
    if let Ok(program_files) = env::var("ProgramFiles") {
        candidates.push(PathBuf::from(program_files).join("WoW 3.3.5a HD (esMX)"));
        candidates.push(PathBuf::from(env::var("ProgramFiles").unwrap_or_default()).join("World of Warcraft"));
    }
    if let Ok(program_files_x86) = env::var("ProgramFiles(x86)") {
        candidates.push(PathBuf::from(&program_files_x86).join("WoW 3.3.5a HD (esMX)"));
        candidates.push(PathBuf::from(program_files_x86).join("World of Warcraft"));
    }
    for path in candidates {
        if find_executable(&path).is_some() && directory_is_writable(&path) {
            return Some(path.to_string_lossy().to_string());
        }
    }
    // Para instalaciones nuevas se propone una carpeta escribible por el usuario.
    // Program Files queda reservado para detectar clientes ya existentes.
    env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .map(|base| base.join("ForjaDelReino").join("Juego"))
        .map(|path| path.to_string_lossy().to_string())
}

fn credential_entry(username: &str) -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, &username.to_ascii_uppercase())
        .map_err(|error| format!("No se pudo acceder al Administrador de credenciales de Windows: {error}"))
}

/// Guarda la contraseña en el Administrador de credenciales de Windows.
pub fn save_credentials(username: &str, password: &str) -> Result<(), String> {
    if username.trim().is_empty() || password.is_empty() {
        return Err("No hay usuario o contraseña para guardar.".to_string());
    }
    credential_entry(username)?
        .set_password(password)
        .map_err(|error| format!("No se pudo guardar la contraseña en Windows: {error}"))
}

pub fn forget_credentials(username: &str) -> Result<(), String> {
    if username.trim().is_empty() {
        return Ok(());
    }
    let _ = credential_entry(username)?.delete_credential();
    Ok(())
}

fn load_password(username: &str) -> Option<String> {
    credential_entry(username).ok()?.get_password().ok().filter(|password| !password.is_empty())
}

fn upsert_set(content: &str, key: &str, value: &str) -> String {
    let mut output = String::with_capacity(content.len() + 64);
    let mut found = false;
    let prefix_dot = format!("{key}.");
    for line in content.lines() {
        let trimmed = line.trim_start();
        let lower = trimmed.to_ascii_lowercase();
        if lower.starts_with("set ") {
            let rest = &trimmed[4..];
            let mut chars = rest.splitn(2, char::is_whitespace);
            let name = chars.next().unwrap_or("");
            if name.eq_ignore_ascii_case(key) && !name.eq_ignore_ascii_case(&prefix_dot) {
                output.push_str(&format!("SET {key} \"{value}\"\n"));
                found = true;
                continue;
            }
        }
        output.push_str(line);
        output.push('\n');
    }
    if !found {
        output.push_str(&format!("SET {key} \"{value}\"\n"));
    }
    output
}

fn prepare_realmlist(game_dir: &Path) -> Result<(), String> {
    let mut updated = false;
    if let Ok(entries) = fs::read_dir(game_dir.join("Data")) {
        for entry in entries.flatten() {
            if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                let locale_dir = entry.path();
                let realmlist = locale_dir.join("realmlist.wtf");
                if realmlist.is_file() {
                    fs::write(&realmlist, format!("set realmlist {REALM_HOST}\n"))
                        .map_err(|error| format!("No se pudo actualizar data/realmlist.wtf: {error}"))?;
                    updated = true;
                }
            }
        }
    }
    let root_realmlist = game_dir.join("realmlist.wtf");
    if root_realmlist.is_file() {
        fs::write(&root_realmlist, format!("set realmlist {REALM_HOST}\n"))
            .map_err(|error| format!("No se pudo actualizar realmlist.wtf: {error}"))?;
        updated = true;
    }
    if !updated {
        let esmx_dir = game_dir.join("Data").join("esMX");
        if esmx_dir.is_dir() {
            fs::write(esmx_dir.join("realmlist.wtf"), format!("set realmlist {REALM_HOST}\n"))
                .map_err(|error| format!("No se pudo crear data/esMX/realmlist.wtf: {error}"))?;
        } else {
            fs::write(&root_realmlist, format!("set realmlist {REALM_HOST}\n"))
                .map_err(|error| format!("No se pudo crear realmlist.wtf: {error}"))?;
        }
    }
    Ok(())
}

/// Deja el cliente apuntando al reino y con el nombre de cuenta correcto antes de abrirlo.
fn prepare_client(game_dir: &Path, username: &str) -> Result<(), String> {
    let wtf_dir = game_dir.join("WTF");
    fs::create_dir_all(&wtf_dir).map_err(|error| format!("No se pudo crear la carpeta WTF: {error}"))?;
    let config_path = wtf_dir.join("Config.wtf");
    let mut config = fs::read(&config_path).map(|bytes| String::from_utf8_lossy(&bytes).to_string()).unwrap_or_default();
    if config.trim().is_empty() {
        config.push_str("SET locale \"esMX\"\nSET portal \"esMX\"\n");
    }
    config = upsert_set(&config, "accountName", &username.to_ascii_uppercase());
    config = upsert_set(&config, "realmList", REALM_HOST);
    fs::write(&config_path, config).map_err(|error| {
        format!("No se pudo preparar WTF/Config.wtf: {error}. Ejecuta el launcher con permisos sobre la carpeta del juego.")
    })?;
    prepare_realmlist(game_dir)
}

pub async fn launch(game_path: String, username: String, password: Option<String>) -> Result<LaunchResult, String> {
    if game_path.trim().is_empty() {
        return Err("Elige primero la carpeta del juego.".to_string());
    }
    if username.trim().is_empty() {
        return Err("No hay una cuenta iniciada en el launcher.".to_string());
    }
    let game_dir = PathBuf::from(&game_path);
    let executable = find_executable(&game_dir).ok_or_else(|| {
        format!("No se encontró wow.exe en la carpeta del juego ({}).", game_dir.display())
    })?;
    let password = password
        .filter(|value| !value.is_empty())
        .or_else(|| load_password(&username));
    let username = username.to_ascii_uppercase();
    tauri::async_runtime::spawn_blocking(move || launch_blocking(game_dir, executable, username, password))
        .await
        .map_err(|error| format!("No se pudo iniciar el juego: {error}"))?
}

fn launch_blocking(game_dir: PathBuf, executable: PathBuf, username: String, password: Option<String>) -> Result<LaunchResult, String> {
    prepare_client(&game_dir, &username)?;
    let child = Command::new(&executable)
        .current_dir(&game_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("No se pudo ejecutar {}: {error}", executable.display()))?;
    let pid = child.id();
    if password.is_none() {
        return Ok(LaunchResult {
            pid,
            auto_login: false,
            message: "El juego se abrió, pero no hay contraseña guardada para el inicio automático. Escríbela en el cliente.".to_string(),
        });
    }

    #[cfg(target_os = "windows")]
    {
        let hwnd = windows::wait_for_window(pid, WINDOW_WAIT)?;
        thread::sleep(LOGIN_SCREEN_WAIT);
        windows::focus_window(hwnd)?;
        windows::send_text(password.as_deref().unwrap_or_default())?;
        thread::sleep(Duration::from_millis(180));
        windows::send_enter()?;
        Ok(LaunchResult {
            pid,
            auto_login: true,
            message: "Juego iniciado con la cuenta del launcher.".to_string(),
        })
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = password;
        Ok(LaunchResult {
            pid,
            auto_login: false,
            message: "El inicio automático solo está disponible en Windows.".to_string(),
        })
    }
}

#[cfg(target_os = "windows")]
mod windows {
    use super::*;
    use windows_sys::core::BOOL;
    use windows_sys::Win32::Foundation::{GetLastError, HWND, LPARAM};
    use windows_sys::Win32::System::Threading::{AttachThreadInput, GetCurrentThreadId};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
        SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_UNICODE, VK_RETURN,
    };
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        BringWindowToTop, EnumWindows, GetForegroundWindow, GetWindowTextLengthW, GetWindowThreadProcessId,
        IsWindowVisible, SetForegroundWindow, ShowWindow, SwitchToThisWindow, SW_RESTORE,
    };

    struct Search {
        pid: u32,
        found: Option<HWND>,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
        let search = &mut *(lparam as *mut Search);
        let mut pid = 0_u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid == search.pid && IsWindowVisible(hwnd) != 0 && GetWindowTextLengthW(hwnd) > 0 {
            search.found = Some(hwnd);
            return 0;
        }
        1
    }

    fn find_window(pid: u32) -> Option<HWND> {
        let mut search = Search { pid, found: None };
        unsafe {
            EnumWindows(Some(enum_proc), &mut search as *mut Search as LPARAM);
        }
        search.found
    }

    pub fn wait_for_window(pid: u32, timeout: Duration) -> Result<HWND, String> {
        let deadline = Instant::now() + timeout;
        loop {
            if let Some(hwnd) = find_window(pid) {
                return Ok(hwnd);
            }
            if Instant::now() >= deadline {
                return Err("El juego se lanzó pero no se encontró su ventana. Puede estar cargando o haber mostrado un aviso.".to_string());
            }
            thread::sleep(Duration::from_millis(250));
        }
    }

    pub fn focus_window(hwnd: HWND) -> Result<(), String> {
        unsafe {
            ShowWindow(hwnd, SW_RESTORE);
            SwitchToThisWindow(hwnd, 1);
            SetForegroundWindow(hwnd);
            BringWindowToTop(hwnd);
        }
        for _ in 0..10 {
            if unsafe { GetForegroundWindow() } == hwnd {
                return Ok(());
            }
            unsafe {
                // Windows puede bloquear SetForegroundWindow si otra app tiene el foco.
                // Adjuntamos temporalmente la cola de entrada del hilo en primer plano.
                let foreground = GetForegroundWindow();
                let foreground_thread = if foreground.is_null() { 0 } else { GetWindowThreadProcessId(foreground, std::ptr::null_mut()) };
                let current_thread = GetCurrentThreadId();
                let target_thread = GetWindowThreadProcessId(hwnd, std::ptr::null_mut());
                if foreground_thread != 0 {
                    AttachThreadInput(current_thread, foreground_thread, 1);
                }
                if target_thread != 0 {
                    AttachThreadInput(current_thread, target_thread, 1);
                }
                BringWindowToTop(hwnd);
                SetForegroundWindow(hwnd);
                SwitchToThisWindow(hwnd, 1);
                if target_thread != 0 {
                    AttachThreadInput(current_thread, target_thread, 0);
                }
                if foreground_thread != 0 {
                    AttachThreadInput(current_thread, foreground_thread, 0);
                }
            }
            thread::sleep(Duration::from_millis(150));
        }
        Err("No se pudo poner el juego en primer plano; no se escribió la contraseña para evitar enviarla a otra ventana.".to_string())
    }

    fn keyboard_input(vk: u16, scan: u16, flags: u32) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT { wVk: vk, wScan: scan, dwFlags: flags, time: 0, dwExtraInfo: 0 },
            },
        }
    }

    fn send_inputs(inputs: &[INPUT]) -> Result<(), String> {
        if inputs.is_empty() {
            return Ok(());
        }
        let sent = unsafe {
            SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32)
        };
        if sent as usize != inputs.len() {
            let code = unsafe { GetLastError() };
            return Err(format!("Windows rechazó la entrada de teclado para el auto-login (código {code})."));
        }
        Ok(())
    }

    /// Escribe texto Unicode con pulsaciones y liberaciones individuales para que el cliente las procese.
    pub fn send_text(text: &str) -> Result<(), String> {
        for unit in text.encode_utf16() {
            let down = keyboard_input(0, unit, KEYEVENTF_UNICODE);
            let up = keyboard_input(0, unit, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP);
            send_inputs(&[down, up])?;
            thread::sleep(Duration::from_millis(28));
        }
        Ok(())
    }

    pub fn send_key(vk: u16) -> Result<(), String> {
        let down = keyboard_input(vk, 0, 0);
        let up = keyboard_input(vk, 0, KEYEVENTF_KEYUP);
        send_inputs(&[down, up])
    }

    pub fn send_enter() -> Result<(), String> {
        send_key(VK_RETURN)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn upsert_replaces_existing_key_and_preserves_other_settings() {
        let original = "SET locale \"esMX\"\nSET accountName \"OLDUSER\"\nSET gxWindow \"1\"\n";
        let updated = upsert_set(original, "accountName", "NEWUSER");
        assert!(updated.contains("SET accountName \"NEWUSER\""));
        assert!(!updated.contains("OLDUSER"));
        assert!(updated.contains("SET locale \"esMX\""));
        assert!(updated.contains("SET gxWindow \"1\""));
    }

    #[test]
    fn upsert_appends_missing_key_once() {
        let original = "SET locale \"esMX\"\n";
        let once = upsert_set(original, "realmList", REALM_HOST);
        let twice = upsert_set(&once, "realmList", REALM_HOST);
        assert_eq!(twice.matches("SET realmList").count(), 1);
        assert!(twice.contains("SET realmList \"5.252.52.67\""));
    }

    #[test]
    fn only_main_wow_executables_are_candidates() {
        assert!(is_wow_executable("wow.exe"));
        assert!(is_wow_executable("Wow.exe"));
        assert!(is_wow_executable("wow-64.exe"));
        assert!(!is_wow_executable("patchmenu.exe"));
        assert!(!is_wow_executable("wow_original.exe"));
    }
}