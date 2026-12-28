use std::{
    env, fs,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

use serde::Serialize;

const KEYRING_SERVICE: &str = "ForjaDelReino";
const SESSION_TOKEN_ACCOUNT: &str = "launcher-session-token";
const REALM_HOST: &str = "5.252.52.67";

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
    match fs::OpenOptions::new().write(true).create_new(true).open(&probe) {
        Ok(_) => {
            let _ = fs::remove_file(&probe);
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

fn session_entry() -> Result<keyring::Entry, String> {
    keyring::Entry::new(KEYRING_SERVICE, SESSION_TOKEN_ACCOUNT)
        .map_err(|error| format!("No se pudo acceder al Administrador de credenciales de Windows: {error}"))
}

/// Guarda el token de sesión en el almacén seguro del sistema (no en localStorage).
pub fn save_session_token(token: &str) -> Result<(), String> {
    if token.trim().is_empty() {
        return Err("El token de sesión está vacío.".to_string());
    }
    session_entry()?
        .set_password(token)
        .map_err(|error| format!("No se pudo guardar la sesión en Windows: {error}"))
}

pub fn load_session_token() -> Result<Option<String>, String> {
    Ok(session_entry()?.get_password().ok().filter(|value| !value.is_empty()))
}

pub fn clear_session_token() -> Result<(), String> {
    let _ = session_entry()?.delete_credential();
    Ok(())
}

/// Solo se permiten caracteres de cuenta del juego; evita inyectar comillas o saltos en Config.wtf.
fn sanitize_account_name(username: &str) -> String {
    username
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_')
        .collect::<String>()
        .to_ascii_uppercase()
}

/// Elimina comillas y saltos de línea para que un valor no rompa el formato de Config.wtf.
fn sanitize_set_value(value: &str) -> String {
    value.chars().filter(|ch| !matches!(ch, '"' | '\r' | '\n')).collect()
}

fn upsert_set(content: &str, key: &str, value: &str) -> String {
    let value = sanitize_set_value(value);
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

/// Escribe realmlist.wtf conservando una copia `.bak` la primera vez que se modifica.
fn write_realmlist(path: &Path) -> Result<(), String> {
    let backup = path.with_extension("wtf.bak");
    if path.is_file() && !backup.is_file() {
        let _ = fs::copy(path, &backup);
    }
    fs::write(path, format!("set realmlist {REALM_HOST}\n"))
        .map_err(|error| format!("No se pudo actualizar {}: {error}", path.display()))
}

fn prepare_realmlist(game_dir: &Path) -> Result<(), String> {
    let mut updated = false;
    if let Ok(entries) = fs::read_dir(game_dir.join("Data")) {
        for entry in entries.flatten() {
            if entry.file_type().map(|kind| kind.is_dir()).unwrap_or(false) {
                let realmlist = entry.path().join("realmlist.wtf");
                if realmlist.is_file() {
                    write_realmlist(&realmlist)?;
                    updated = true;
                }
            }
        }
    }
    let root_realmlist = game_dir.join("realmlist.wtf");
    if root_realmlist.is_file() {
        write_realmlist(&root_realmlist)?;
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
    config = upsert_set(&config, "accountName", username);
    config = upsert_set(&config, "realmList", REALM_HOST);
    fs::write(&config_path, config).map_err(|error| {
        format!("No se pudo preparar WTF/Config.wtf: {error}. Ejecuta el launcher con permisos sobre la carpeta del juego.")
    })?;
    prepare_realmlist(game_dir)
}

pub async fn launch(game_path: String, username: String, _password: Option<String>) -> Result<LaunchResult, String> {
    if game_path.trim().is_empty() {
        return Err("Elige primero la carpeta del juego.".to_string());
    }
    let username = sanitize_account_name(&username);
    if username.is_empty() {
        return Err("No hay una cuenta iniciada en el launcher.".to_string());
    }
    let game_dir = PathBuf::from(&game_path);
    let executable = find_executable(&game_dir).ok_or_else(|| {
        format!("No se encontró wow.exe en la carpeta del juego ({}).", game_dir.display())
    })?;
    tauri::async_runtime::spawn_blocking(move || launch_blocking(game_dir, executable, username))
        .await
        .map_err(|error| format!("No se pudo iniciar el juego: {error}"))?
}

fn launch_blocking(game_dir: PathBuf, executable: PathBuf, username: String) -> Result<LaunchResult, String> {
    prepare_client(&game_dir, &username)?;
    let child = Command::new(&executable)
        .current_dir(&game_dir)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("No se pudo ejecutar {}: {error}", executable.display()))?;
    // El auto-login por teclado está desactivado: enviar la contraseña con SendInput podía
    // acabar en otra ventana si el foco cambiaba. El cliente abre con la cuenta ya escrita.
    Ok(LaunchResult {
        pid: child.id(),
        auto_login: false,
        message: "El juego se abrió con tu cuenta preparada. Escribe tu contraseña en el cliente.".to_string(),
    })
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

    #[test]
    fn account_name_cannot_inject_config_lines() {
        assert_eq!(sanitize_account_name("forjador_1"), "FORJADOR_1");
        assert_eq!(sanitize_account_name("a\"\nSET evil \"1"), "ASETEVIL1");
        let updated = upsert_set("SET locale \"esMX\"\n", "accountName", "bad\"\nSET x \"y");
        assert_eq!(updated.matches("SET accountName").count(), 1);
        assert_eq!(updated.matches('\n').count(), 2);
    }

    #[test]
    fn realmlist_write_creates_backup_once() {
        let dir = std::env::temp_dir().join(format!("forja-realmlist-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("realmlist.wtf");
        fs::write(&file, "set realmlist old.example\n").unwrap();
        write_realmlist(&file).unwrap();
        let backup = file.with_extension("wtf.bak");
        assert_eq!(fs::read_to_string(&backup).unwrap(), "set realmlist old.example\n");
        write_realmlist(&file).unwrap();
        assert_eq!(fs::read_to_string(&backup).unwrap(), "set realmlist old.example\n");
        let _ = fs::remove_dir_all(&dir);
    }
}
