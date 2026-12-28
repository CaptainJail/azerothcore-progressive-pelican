#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::{
    net::{TcpStream, ToSocketAddrs},
    sync::OnceLock,
    time::Duration,
};

use reqwest::Method;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::Value;

mod distribution;
mod game_launch;
mod shop_thumbs;
mod viewer;

#[derive(Serialize, Deserialize)]
struct Health {
    ok: bool,
    service: String,
    version: String,
    game: String,
    realm: String,
}

#[derive(Serialize, Deserialize)]
struct Account {
    id: u32,
    username: String,
    expansion: u8,
    email: Option<String>,
}

#[derive(Serialize, Deserialize)]
struct AuthSession {
    token: String,
    #[serde(rename = "expiresAt")]
    expires_at: u64,
    account: Account,
}

#[derive(Serialize, Deserialize)]
struct CharacterSummary {
    guid: u32,
    name: String,
    level: u8,
    race: u8,
    #[serde(rename = "class")]
    class_id: u8,
    online: bool,
    money: u64,
    xp: u32,
    #[serde(rename = "xpIntoLevel")]
    xp_into_level: u32,
    #[serde(rename = "xpForNextLevel")]
    xp_for_next_level: u32,
}

#[derive(Serialize, Deserialize)]
struct RealmStatus {
    auth: bool,
    world: bool,
    host: String,
}

fn http_client() -> &'static reqwest::Client {
    static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
    CLIENT.get_or_init(|| {
        reqwest::Client::builder()
            .timeout(Duration::from_secs(15))
            .connect_timeout(Duration::from_secs(6))
            .user_agent("ForjaDelReinoLauncher/0.1.0")
            .build()
            .expect("no se pudo crear el cliente HTTP")
    })
}

fn endpoint(base_url: &str, path: &str) -> String {
    format!("{}/{}", base_url.trim().trim_end_matches('/'), path.trim_start_matches('/'))
}

async fn request<T: DeserializeOwned>(
    method: Method,
    base_url: &str,
    path: &str,
    token: Option<&str>,
    body: Option<&Value>,
) -> Result<T, String> {
    let url = endpoint(base_url, path);
    let mut request = http_client().request(method, &url);
    if let Some(token) = token {
        request = request.bearer_auth(token);
    }
    if let Some(body) = body {
        request = request.json(body);
    }

    let response = request
        .send()
        .await
        .map_err(|error| format!("No se pudo contactar con la API del launcher: {error}"))?;
    let status = response.status();
    let text = response
        .text()
        .await
        .map_err(|error| format!("Respuesta inválida de la API: {error}"))?;

    if !status.is_success() {
        let message = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|value| value.get("error").and_then(Value::as_str).map(str::to_string))
            .filter(|message| !message.is_empty())
            .unwrap_or_else(|| format!("La API respondió con error {}.", status.as_u16()));
        return Err(message);
    }

    serde_json::from_str::<T>(&text).map_err(|error| format!("La API devolvió datos inesperados: {error}"))
}

#[tauri::command]
async fn api_health(base_url: String) -> Result<Health, String> {
    request(Method::GET, &base_url, "/api/v1/health", None, None).await
}

#[tauri::command]
async fn register_account(
    base_url: String,
    username: String,
    password: String,
    email: Option<String>,
) -> Result<Account, String> {
    let body = serde_json::json!({
        "username": username,
        "password": password,
        "email": email,
    });
    request(Method::POST, &base_url, "/api/v1/accounts/register", None, Some(&body)).await
}

#[tauri::command]
async fn login_account(base_url: String, username: String, password: String) -> Result<AuthSession, String> {
    let body = serde_json::json!({ "username": username, "password": password });
    request(Method::POST, &base_url, "/api/v1/accounts/login", None, Some(&body)).await
}

#[tauri::command]
async fn logout_account(base_url: String, token: String) -> Result<Value, String> {
    request(Method::POST, &base_url, "/api/v1/accounts/logout", Some(&token), None).await
}

#[tauri::command]
async fn save_session_token(token: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || game_launch::save_session_token(&token))
        .await
        .map_err(|error| format!("No se pudo guardar la sesión: {error}"))?
}

#[tauri::command]
async fn load_session_token() -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(game_launch::load_session_token)
        .await
        .map_err(|error| format!("No se pudo leer la sesión: {error}"))?
}

#[tauri::command]
async fn clear_session_token() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(game_launch::clear_session_token)
        .await
        .map_err(|error| format!("No se pudo borrar la sesión: {error}"))?
}

#[tauri::command]
async fn list_characters(base_url: String, token: String) -> Result<Vec<CharacterSummary>, String> {
    request(Method::GET, &base_url, "/api/v1/characters", Some(&token), None).await
}

fn can_connect(host: &str, port: u16) -> bool {
    let address = format!("{host}:{port}");
    let Ok(mut addresses) = address.to_socket_addrs() else { return false };
    let Some(socket) = addresses.next() else { return false };
    TcpStream::connect_timeout(&socket, Duration::from_millis(1400)).is_ok()
}

#[tauri::command]
async fn check_realm(host: String) -> Result<RealmStatus, String> {
    let checked_host = host.clone();
    tauri::async_runtime::spawn_blocking(move || RealmStatus {
        auth: can_connect(&checked_host, 3724),
        world: can_connect(&checked_host, 8085),
        host: checked_host,
    })
    .await
    .map_err(|error| format!("No se pudo comprobar el reino: {error}"))
}

#[tauri::command]
async fn game_latest(base_url: String, profile: String) -> Result<Option<distribution::ReleaseManifest>, String> {
    distribution::latest_manifest(&base_url, &profile).await
}

#[tauri::command]
async fn game_patches(base_url: String, profile: String) -> Result<Vec<distribution::ReleaseManifest>, String> {
    distribution::patches_list(&base_url, &profile).await
}

#[tauri::command]
async fn game_state(target_dir: String) -> Result<Option<distribution::LocalState>, String> {
    distribution::local_state(&target_dir).await
}

#[tauri::command]
async fn install_game(
    app: tauri::AppHandle,
    base_url: String,
    profile: String,
    target_dir: String,
) -> Result<distribution::SyncReport, String> {
    distribution::install_game(&app, &base_url, &profile, &target_dir).await
}

#[tauri::command]
async fn update_game(
    app: tauri::AppHandle,
    base_url: String,
    profile: String,
    target_dir: String,
) -> Result<distribution::SyncReport, String> {
    distribution::update_game(&app, &base_url, &profile, &target_dir).await
}

#[tauri::command]
async fn game_status(game_path: String) -> game_launch::GameStatus {
    game_launch::status(game_path).await
}

#[tauri::command]
async fn cancel_game_operation() -> Result<(), String> {
    distribution::cancel_operation();
    Ok(())
}

#[tauri::command]
async fn game_default_path() -> Option<String> {
    tauri::async_runtime::spawn_blocking(game_launch::default_game_path)
        .await
        .ok()
        .flatten()
}

#[tauri::command]
async fn save_game_credentials(username: String, password: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || game_launch::save_credentials(&username, &password))
        .await
        .map_err(|error| format!("No se pudo guardar la contraseña: {error}"))?
}

#[tauri::command]
async fn forget_game_credentials(username: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || game_launch::forget_credentials(&username))
        .await
        .map_err(|error| format!("No se pudo borrar la contraseña: {error}"))?
}

#[tauri::command]
async fn launch_game(
    game_path: String,
    username: String,
    password: Option<String>,
) -> Result<game_launch::LaunchResult, String> {
    game_launch::launch(game_path, username, password).await
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .invoke_handler(tauri::generate_handler![
            api_health,
            register_account,
            login_account,
            logout_account,
            save_session_token,
            load_session_token,
            clear_session_token,
            list_characters,
            check_realm,
            game_latest,
            game_patches,
            game_state,
            install_game,
            update_game,
            cancel_game_operation,
            game_status,
            game_default_path,
            save_game_credentials,
            forget_game_credentials,
            launch_game,
            viewer::viewer_status,
            viewer::viewer_prepare,
            viewer::viewer_stop,
            shop_thumbs::shop_thumb_get,
            shop_thumbs::shop_thumb_put,
            shop_thumbs::shop_thumb_stats,
            shop_thumbs::shop_thumb_clear
        ])
        .build(tauri::generate_context!())
        .expect("error al iniciar Forge of Azeroth");
    app.run(|_app_handle, event| {
        if let tauri::RunEvent::Exit = event {
            viewer::shutdown();
        }
    });
}
