//! Android & iOS single-window Tauri entrypoint and IPC commands.
//!
//! Desktop platforms keep their multi-window floating pill shell in `lib.rs`.
//! On mobile there is one full-screen `main` webview, no OS pill overlay,
//! no system tray, and no launch-at-login.

use std::collections::HashSet;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_notification::NotificationExt as _;

use crate::shell::{Anchor, Material, PillShell, PillStyle, ShellInfo, Side};
use crate::updater;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PillPosition {
    pub x: f64,
    pub y: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileMeta {
    pub path: String,
    pub name: String,
    pub size: u64,
}

#[derive(Default)]
struct DroppedFiles(Mutex<HashSet<PathBuf>>);

fn text(err: impl std::fmt::Display) -> String {
    err.to_string()
}

#[tauri::command]
fn get_app_info(app: AppHandle) -> AppInfo {
    AppInfo {
        name: "Courier".to_string(),
        version: app.package_info().version.to_string(),
    }
}

#[tauri::command]
fn get_platform() -> String {
    std::env::consts::OS.to_string()
}

#[tauri::command]
fn get_shell_info() -> ShellInfo {
    ShellInfo {
        os: std::env::consts::OS,
        material: Material::None,
        see_through: false,
        pill: PillShell {
            style: PillStyle::Mobile,
            notch_width: 0.0,
            notch_height: 0.0,
            dock_height: 0.0,
            anchor: Anchor::Bottom,
            side: Side::Center,
        },
    }
}

#[tauri::command]
fn toggle_main_window() {}

#[tauri::command]
fn open_welcome() {}

#[tauri::command]
fn close_welcome() {}

#[tauri::command]
fn pill_spot() -> Option<PillPosition> {
    None
}

#[tauri::command]
fn drag_pill() {}

#[tauri::command]
fn lift_pill() {}

#[tauri::command]
fn get_pill_position() -> Option<PillPosition> {
    None
}

#[tauri::command]
fn set_pill_position(x: f64, y: f64) -> PillPosition {
    PillPosition { x, y }
}

#[tauri::command]
fn get_remember_pill_position() -> bool {
    false
}

#[tauri::command]
fn set_remember_pill_position(_enabled: bool) {}

#[tauri::command]
fn resize_pill(_width: f64, _height: f64) {}

#[tauri::command]
fn shape_pill_glass(_width: f64, _height: f64, _radius: f64, _duration_ms: f64) {}

#[tauri::command]
fn set_app_theme(_theme: String) {}

#[tauri::command]
fn notify(app: AppHandle, title: String, body: String) -> Result<(), String> {
    app.notification()
        .builder()
        .title(title)
        .body(body)
        .show()
        .map_err(text)
}

#[tauri::command]
fn get_launch_at_login() -> Result<bool, String> {
    Err("Launch at login is not available on mobile.".to_string())
}

#[tauri::command]
fn set_launch_at_login(_enabled: bool) -> Result<(), String> {
    Err("Launch at login is not available on mobile.".to_string())
}

fn write_new_file(folder: &Path, name: &str, data: &[u8]) -> std::io::Result<PathBuf> {
    let mut attempt = 0;
    loop {
        let path = folder.join(crate::shell::numbered_name(name, attempt));
        match fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
        {
            Ok(mut file) => {
                if let Err(err) = file.write_all(data) {
                    let _ = fs::remove_file(&path);
                    return Err(err);
                }
                return Ok(path);
            }
            Err(err) if err.kind() == std::io::ErrorKind::AlreadyExists && attempt < 999 => {
                attempt += 1;
            }
            Err(err) => return Err(err),
        }
    }
}

#[tauri::command(async)]
fn save_received_file(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(data) = request.body() else {
        return Err("expected the file as a binary body".to_string());
    };
    let raw_name = request
        .headers()
        .get("x-file-name")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default();
    let name = percent_encoding::percent_decode_str(raw_name).decode_utf8_lossy();
    let safe_name = crate::shell::safe_file_name(&name);

    let candidates = [
        app.path().download_dir().ok(),
        app.path().app_data_dir().ok().map(|dir| dir.join("Downloads")),
        app.path().app_cache_dir().ok().map(|dir| dir.join("Downloads")),
    ];

    let mut last_err = "no writable storage folder available".to_string();
    for folder in candidates.into_iter().flatten() {
        if let Err(err) = fs::create_dir_all(&folder) {
            last_err = err.to_string();
            continue;
        }
        match write_new_file(&folder, &safe_name, data) {
            Ok(path) => return Ok(path.to_string_lossy().into_owned()),
            Err(err) => last_err = err.to_string(),
        }
    }
    Err(last_err)
}

#[tauri::command]
fn open_file_location(path: String) -> Result<(), String> {
    if !Path::new(&path).exists() {
        return Err(format!("path does not exist: {path}"));
    }
    Ok(())
}

#[tauri::command]
fn get_file_meta(path: String) -> Result<FileMeta, String> {
    let target = PathBuf::from(&path);
    let metadata = fs::metadata(&target).map_err(text)?;
    if !metadata.is_file() {
        return Err("not a file".to_string());
    }
    let name = target
        .file_name()
        .and_then(|value| value.to_str())
        .unwrap_or("untitled")
        .to_string();
    Ok(FileMeta {
        path,
        name,
        size: metadata.len(),
    })
}

fn read_range(path: &Path, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let mut file = fs::File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut data = Vec::new();
    file.take(end.saturating_sub(start))
        .read_to_end(&mut data)?;
    Ok(data)
}

#[tauri::command(async)]
fn read_dropped_file(
    dropped: tauri::State<'_, DroppedFiles>,
    path: PathBuf,
    start: u64,
    end: u64,
) -> Result<tauri::ipc::Response, String> {
    if !dropped.0.lock().map_err(text)?.contains(&path) {
        return Err("that file was not selected in Courier".to_string());
    }
    read_range(&path, start, end)
        .map(tauri::ipc::Response::new)
        .map_err(text)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .manage(DroppedFiles::default())
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_platform,
            get_shell_info,
            toggle_main_window,
            open_welcome,
            close_welcome,
            pill_spot,
            drag_pill,
            lift_pill,
            get_pill_position,
            set_pill_position,
            get_remember_pill_position,
            set_remember_pill_position,
            resize_pill,
            shape_pill_glass,
            set_app_theme,
            notify,
            get_launch_at_login,
            set_launch_at_login,
            save_received_file,
            open_file_location,
            get_file_meta,
            read_dropped_file,
            updater::check_for_update,
            updater::install_update
        ])
        .build(tauri::generate_context!())
        .expect("error while building the Courier mobile app")
        .run(|_app, _event| {});
}
