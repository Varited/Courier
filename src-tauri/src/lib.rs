use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PillPosition {
    pub x: f64,
    pub y: f64,
}

impl PillPosition {
    /// Clamps pill coordinates to non-negative screen bounds.
    pub fn clamped(self, max_x: f64, max_y: f64) -> Self {
        Self {
            x: self.x.clamp(0.0, max_x.max(0.0)),
            y: self.y.clamp(0.0, max_y.max(0.0)),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileMeta {
    pub path: String,
    pub name: String,
    pub size: u64,
}

#[derive(Default)]
struct PillPositionState(Mutex<Option<PillPosition>>);

#[tauri::command]
fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Courier".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[tauri::command]
fn get_platform() -> String {
    std::env::consts::OS.to_string()
}

#[tauri::command]
fn toggle_main_window(app: AppHandle) -> Result<(), String> {
    let main = app
        .get_webview_window("main")
        .ok_or_else(|| "main window is missing".to_string())?;
    let visible = main.is_visible().map_err(|err| err.to_string())?;
    if visible {
        main.hide().map_err(|err| err.to_string())?;
    } else {
        main.show().map_err(|err| err.to_string())?;
        main.set_focus().map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[tauri::command]
fn get_pill_position(app: AppHandle) -> Result<Option<PillPosition>, String> {
    let state = app.state::<PillPositionState>();
    let stored = state.0.lock().map_err(|err| err.to_string())?;
    Ok(*stored)
}

#[tauri::command]
fn set_pill_position(app: AppHandle, x: f64, y: f64) -> Result<PillPosition, String> {
    let pill = app
        .get_webview_window("pill")
        .ok_or_else(|| "pill window is missing".to_string())?;
    let position = clamp_to_monitor(&pill, PillPosition { x, y })?;
    pill.set_position(PhysicalPosition::new(position.x, position.y))
        .map_err(|err| err.to_string())?;
    persist_pill_position(&app, position)?;
    Ok(position)
}

#[tauri::command]
fn resize_pill(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let pill = app
        .get_webview_window("pill")
        .ok_or_else(|| "pill window is missing".to_string())?;
    let old_position = pill.outer_position().map_err(|err| err.to_string())?;
    let old_size = pill.outer_size().map_err(|err| err.to_string())?;
    let next_height = height.max(64.0);
    pill.set_size(tauri::LogicalSize::new(width.max(240.0), next_height))
        .map_err(|err| err.to_string())?;
    apply_pill_glass(&pill, next_height);
    let new_size = pill.outer_size().map_err(|err| err.to_string())?;
    // Keep the right edge planted. Grow downward near the top of the screen and upward near the bottom.
    let next = PillPosition {
        x: old_position.x as f64 + old_size.width as f64 - new_size.width as f64,
        y: anchored_pill_y(&pill, old_position.y as f64, old_size.height as f64, new_size.height as f64)?,
    };
    let clamped = clamp_to_monitor(&pill, next)?;
    pill.set_position(PhysicalPosition::new(clamped.x, clamped.y))
        .map_err(|err| err.to_string())?;
    persist_pill_position(&app, clamped)?;
    Ok(())
}

#[tauri::command]
fn open_file_location(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("path does not exist: {path}"));
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .args(["-R", &path])
            .spawn()
            .map_err(|err| err.to_string())?;
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        let normalized = path.replace('/', "\\");
        std::process::Command::new("explorer")
            .arg(format!("/select,{normalized}"))
            .spawn()
            .map_err(|err| err.to_string())?;
        return Ok(());
    }

    #[cfg(all(not(target_os = "macos"), not(target_os = "windows")))]
    {
        let parent = target
            .parent()
            .map(std::path::Path::to_path_buf)
            .unwrap_or_else(|| target.clone());
        std::process::Command::new("xdg-open")
            .arg(parent)
            .spawn()
            .map_err(|err| err.to_string())?;
        Ok(())
    }
}

#[tauri::command]
fn get_file_meta(path: String) -> Result<FileMeta, String> {
    let target = PathBuf::from(&path);
    let metadata = fs::metadata(&target).map_err(|err| err.to_string())?;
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

fn position_store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|err| err.to_string())?;
    fs::create_dir_all(&dir).map_err(|err| err.to_string())?;
    Ok(dir.join("pill-position.json"))
}

fn persist_pill_position(app: &AppHandle, position: PillPosition) -> Result<(), String> {
    {
        let state = app.state::<PillPositionState>();
        let mut stored = state.0.lock().map_err(|err| err.to_string())?;
        *stored = Some(position);
    }
    let path = position_store_path(app)?;
    let payload = serde_json::to_vec_pretty(&position).map_err(|err| err.to_string())?;
    fs::write(path, payload).map_err(|err| err.to_string())?;
    Ok(())
}

fn load_pill_position(app: &AppHandle) -> Option<PillPosition> {
    let path = position_store_path(app).ok()?;
    let raw = fs::read(path).ok()?;
    serde_json::from_slice(&raw).ok()
}

fn clamp_to_monitor(window: &WebviewWindow, position: PillPosition) -> Result<PillPosition, String> {
    let monitor = window
        .current_monitor()
        .map_err(|err| err.to_string())?
        .or(window.primary_monitor().map_err(|err| err.to_string())?);
    let Some(monitor) = monitor else {
        return Ok(position.clamped(10_000.0, 10_000.0));
    };
    let size = monitor.size();
    let window_size = window.outer_size().map_err(|err| err.to_string())?;
    let max_x = (size.width as f64 - window_size.width as f64).max(0.0);
    let max_y = (size.height as f64 - window_size.height as f64).max(0.0);
    Ok(position.clamped(max_x, max_y))
}

fn default_pill_position(window: &WebviewWindow) -> Result<PillPosition, String> {
    let monitor = window
        .primary_monitor()
        .map_err(|err| err.to_string())?
        .ok_or_else(|| "no primary monitor".to_string())?;
    let size = monitor.size();
    let window_size = window.outer_size().unwrap_or(tauri::PhysicalSize::new(360, 88));
    let margin = 28.0 * monitor.scale_factor();
    Ok(PillPosition {
        x: (size.width as f64 - window_size.width as f64 - margin).max(0.0),
        y: (size.height as f64 - window_size.height as f64 - margin * 3.0).max(0.0),
    })
}

fn apply_main_glass(window: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    {
        use tauri::window::{Effect, EffectState, EffectsBuilder};
        let _ = window.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
        let _ = window.set_effects(
            EffectsBuilder::new()
                .effects([Effect::LiquidGlassRegular, Effect::Sidebar])
                .state(EffectState::Active)
                .radius(12.0)
                .build(),
        );
        clip_macos_window(window, 12.0);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = window.set_background_color(Some(tauri::window::Color(18, 18, 18, 255)));
    }
}

fn apply_pill_glass(window: &WebviewWindow, height: f64) {
    #[cfg(target_os = "macos")]
    {
        use tauri::window::{Effect, EffectState, EffectsBuilder};
        let radius = if height < 110.0 { height / 2.0 } else { 28.0 };
        let _ = window.set_effects(
            EffectsBuilder::new()
                .effects([Effect::LiquidGlassRegular, Effect::HudWindow])
                .state(EffectState::Active)
                .radius(radius)
                .build(),
        );
        clip_macos_window(window, radius);
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = (window, height);
    }
}

fn anchored_pill_y(
    window: &WebviewWindow,
    old_y: f64,
    old_height: f64,
    new_height: f64,
) -> Result<f64, String> {
    let monitor = window
        .current_monitor()
        .map_err(|err| err.to_string())?
        .or(window.primary_monitor().map_err(|err| err.to_string())?);
    let Some(monitor) = monitor else {
        return Ok(old_y + old_height - new_height);
    };
    Ok(anchored_y(
        old_y,
        old_height,
        new_height,
        monitor.position().y as f64,
        monitor.size().height as f64,
    ))
}

fn anchored_y(old_y: f64, old_height: f64, new_height: f64, monitor_top: f64, monitor_height: f64) -> f64 {
    let monitor_mid = monitor_top + monitor_height / 2.0;
    // Use the planted edge, not the current midpoint. Expanding changes the midpoint,
    // which would otherwise make collapse land somewhere else.
    if old_y + old_height > monitor_mid {
        old_y + old_height - new_height
    } else {
        old_y
    }
}

#[cfg(target_os = "macos")]
fn clip_macos_window(window: &WebviewWindow, radius: f64) {
    let window = window.clone();
    let _ = window.clone().run_on_main_thread(move || {
        let Ok(ns_window) = window.ns_window() else {
            return;
        };
        unsafe {
            let ns_window = &*(ns_window as *const objc2_app_kit::NSWindow);
            ns_window.setOpaque(false);
            ns_window.setBackgroundColor(Some(&objc2_app_kit::NSColor::clearColor()));
            ns_window.setHasShadow(false);
            if let Some(view) = ns_window.contentView() {
                view.setWantsLayer(true);
                if let Some(layer) = view.layer() {
                    layer.setCornerRadius(radius);
                    layer.setMasksToBounds(true);
                }
            }
        }
    });
}

fn prepare_pill_window(app: &AppHandle) -> Result<(), String> {
    let pill = app
        .get_webview_window("pill")
        .ok_or_else(|| "pill window is missing".to_string())?;

    let _ = pill.set_background_color(Some(tauri::window::Color(0, 0, 0, 0)));
    apply_pill_glass(&pill, 76.0);

    let restored = load_pill_position(app)
        .or_else(|| default_pill_position(&pill).ok())
        .unwrap_or(PillPosition { x: 48.0, y: 48.0 });
    let clamped = clamp_to_monitor(&pill, restored)?;
    pill.set_position(PhysicalPosition::new(clamped.x, clamped.y))
        .map_err(|err| err.to_string())?;
    persist_pill_position(app, clamped)?;

    let handle = app.clone();
    pill.on_window_event(move |event| {
        if let tauri::WindowEvent::Moved(position) = event {
            let next = PillPosition {
                x: position.x as f64,
                y: position.y as f64,
            };
            let _ = persist_pill_position(&handle, next);
        }
    });

    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(PillPositionState::default())
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            get_platform,
            toggle_main_window,
            get_pill_position,
            set_pill_position,
            resize_pill,
            open_file_location,
            get_file_meta
        ])
        .setup(|app| {
            prepare_pill_window(app.handle())?;
            if let Some(main) = app.get_webview_window("main") {
                apply_main_glass(&main);
            }
            let _ = app.emit("courier:ready", ());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Courier Tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn get_app_info_returns_courier_metadata() {
        let info = get_app_info();
        assert_eq!(info.name, "Courier");
        assert!(!info.version.is_empty());
    }

    #[test]
    fn get_platform_returns_a_desktop_os() {
        let platform = get_platform();
        assert!(matches!(platform.as_str(), "macos" | "windows" | "linux"));
    }

    #[test]
    fn pill_position_clamps_to_screen_bounds() {
        let pos = PillPosition { x: -40.0, y: 2000.0 }.clamped(1920.0, 1080.0);
        assert_eq!(pos, PillPosition { x: 0.0, y: 1080.0 });
    }

    #[test]
    fn pill_resize_keeps_the_bottom_edge_when_the_pill_sits_low() {
        let expanded = anchored_y(428.0, 64.0, 322.0, 0.0, 800.0);
        assert_eq!(expanded, 170.0);
        let collapsed = anchored_y(expanded, 322.0, 64.0, 0.0, 800.0);
        assert_eq!(collapsed, 428.0);
    }

    #[test]
    fn pill_resize_keeps_the_top_edge_when_the_pill_sits_high() {
        let expanded = anchored_y(54.0, 64.0, 322.0, 0.0, 800.0);
        assert_eq!(expanded, 54.0);
        let collapsed = anchored_y(expanded, 322.0, 64.0, 0.0, 800.0);
        assert_eq!(collapsed, 54.0);
    }

    #[test]
    fn file_meta_reads_existing_path() {
        let path = std::env::temp_dir().join("courier-file-meta-test.txt");
        fs::write(&path, b"courier").unwrap();
        let meta = get_file_meta(path.to_string_lossy().to_string()).unwrap();
        assert_eq!(meta.name, "courier-file-meta-test.txt");
        assert_eq!(meta.size, 7);
        let _ = fs::remove_file(path);
    }
}
