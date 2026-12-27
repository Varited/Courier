mod shell;
mod updater;

#[cfg(target_os = "macos")]
mod macos;
#[cfg(target_os = "windows")]
mod taskbar;

#[cfg(any(target_os = "android", target_os = "ios"))]
mod mobile;
#[cfg(any(target_os = "android", target_os = "ios"))]
pub use mobile::run;

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop {
    #[cfg(target_os = "macos")]
    use crate::macos;
    #[cfg(target_os = "windows")]
    use crate::taskbar;
    use crate::{shell, updater};

use std::collections::HashSet;
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use shell::{Anchor, Material, PillShell, PillStyle, Rect, ShellInfo, Side};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{
    AppHandle, DragDropEvent, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindow,
    WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_autostart::ManagerExt as _;
use tauri_plugin_notification::NotificationExt as _;

/// The widest the pill window gets, in logical pixels (see `geometry.ts`).
const OPEN_WIDTH: f64 = 432.0;
/// The collapsed pill window, in logical pixels, as in `tauri.conf.json`.
const RESTING_SIZE: (f64, f64) = (212.0, 92.0);
/// A pill window this thin one way or the other is collapsed, in logical pixels.
/// It lies flat or stands upright, and an open one is thicker both ways.
const COLLAPSED_THICKNESS: f64 = 100.0;
/// The window the welcome plays in. It exists only while it plays.
const WELCOME: &str = "welcome";
/// The welcome where windows cannot be see-through, in logical pixels.
const WELCOME_SIZE: (f64, f64) = (1080.0, 740.0);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppInfo {
    pub name: String,
    pub version: String,
}

/// Top-left of the collapsed pill window, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct PillPosition {
    pub x: f64,
    pub y: f64,
}

/// The resting pill window as it is kept on disk. Files from before the pill
/// could stand upright have no size.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
struct RestingPlace {
    x: f64,
    y: f64,
    #[serde(default)]
    width: Option<f64>,
    #[serde(default)]
    height: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FileMeta {
    pub path: String,
    pub name: String,
    pub size: u64,
}

struct ShellState(Mutex<PillState>);

/// Files the user has dropped on a Courier window. The webview may read these
/// and nothing else on disk.
#[derive(Default)]
struct DroppedFiles(Mutex<HashSet<PathBuf>>);

struct PillState {
    info: ShellInfo,
    /// Where the collapsed pill was last seen.
    resting: Option<Rect>,
    /// Where the pill window should be. Kept here because GTK applies sizes
    /// later than it is asked to, and reports the old one until then.
    rect: Rect,
    /// Where the user left the right edge of a docked pill.
    #[cfg(target_os = "windows")]
    dock_right: Option<f64>,
    /// The user took the pill off the taskbar and left it somewhere else.
    #[cfg(target_os = "windows")]
    lifted: bool,
    /// The user has hold of the pill, so its moves are theirs and not ours.
    #[cfg(target_os = "windows")]
    held: bool,
    /// Out of the way of something full screen.
    #[cfg(target_os = "windows")]
    stepped_aside: bool,
    /// When true, restore the saved resting position on startup instead of
    /// aligning in the upper-middle of the screen.
    remember_pill_position: bool,
    /// Set during programmatic move/resize calls so Windows `Moved` events do
    /// not corrupt `resting` or `rect`.
    suppress_move: bool,
    /// Whether the main window is currently visible & maximized (pill docks
    /// cleanly into the empty middle of the titlebar).
    main_maximized: bool,
    /// Where the pill sat before the main window was maximized.
    #[cfg(target_os = "windows")]
    pre_max_rect: Option<Rect>,
    #[cfg(target_os = "windows")]
    pre_max_shell: Option<PillShell>,
}

impl Default for ShellState {
    fn default() -> Self {
        Self(Mutex::new(PillState {
            info: ShellInfo {
                os: std::env::consts::OS,
                material: Material::None,
                see_through: true,
                pill: PillShell {
                    style: PillStyle::Floating,
                    notch_width: 0.0,
                    notch_height: 0.0,
                    dock_height: 0.0,
                    anchor: Anchor::Top,
                    side: Side::Center,
                },
            },
            resting: None,
            rect: Rect {
                x: 0.0,
                y: 0.0,
                width: RESTING_SIZE.0,
                height: RESTING_SIZE.1,
            },
            #[cfg(target_os = "windows")]
            dock_right: None,
            #[cfg(target_os = "windows")]
            lifted: false,
            #[cfg(target_os = "windows")]
            held: false,
            #[cfg(target_os = "windows")]
            stepped_aside: false,
            remember_pill_position: false,
            suppress_move: false,
            main_maximized: false,
            #[cfg(target_os = "windows")]
            pre_max_rect: None,
            #[cfg(target_os = "windows")]
            pre_max_shell: None,
        }))
    }
}

fn text(err: impl std::fmt::Display) -> String {
    err.to_string()
}

fn with_pill<T>(app: &AppHandle, read: impl FnOnce(&mut PillState) -> T) -> Result<T, String> {
    let state = app.state::<ShellState>();
    let mut pill = state.0.lock().map_err(text)?;
    Ok(read(&mut pill))
}

fn window(app: &AppHandle, label: &str) -> Result<WebviewWindow, String> {
    app.get_webview_window(label)
        .ok_or_else(|| format!("{label} window is missing"))
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

fn app_info_for_version(version: &str) -> AppInfo {
    AppInfo {
        name: "Courier".to_string(),
        version: version.to_string(),
    }
}

#[tauri::command]
fn get_app_info(app: AppHandle) -> AppInfo {
    app_info_for_version(&app.package_info().version.to_string())
}

#[tauri::command]
fn get_platform() -> String {
    std::env::consts::OS.to_string()
}

#[tauri::command]
fn get_shell_info(app: AppHandle) -> Result<ShellInfo, String> {
    with_pill(&app, |pill| pill.info.clone())
}

#[tauri::command]
fn toggle_main_window(app: AppHandle) -> Result<(), String> {
    let main = window(&app, "main")?;
    if main.is_visible().map_err(text)? && main.is_focused().map_err(text)? {
        hide_main_window(&main)
    } else {
        show_main_window(&app)
    }
}

/// Opens the welcome: a see-through window over the whole desktop, so what it
/// draws seems to happen on the desktop itself. The page shows it once painted.
///
/// Async, because on Windows a window cannot be made while a command holds the
/// main thread.
#[tauri::command]
async fn open_welcome(app: AppHandle) -> Result<(), String> {
    if let Some(open) = app.get_webview_window(WELCOME) {
        return open.set_focus().map_err(text);
    }
    let pill = window(&app, "pill")?;
    let (rect, see_through) = with_pill(&app, |state| (state.rect, state.info.see_through))?;
    let scale = pill.scale_factor().map_err(text)?;
    // The work area and not the screen: Windows takes its taskbar away from a
    // window that covers everything, and the pill is on it.
    let area = area_for(&pill, rect)?;
    let place = if see_through {
        area
    } else {
        shell::centered(area, WELCOME_SIZE.0 * scale, WELCOME_SIZE.1 * scale)
    };
    let builder = WebviewWindowBuilder::new(&app, WELCOME, WebviewUrl::App("index.html".into()))
        .title("Courier")
        .inner_size(place.width / scale, place.height / scale)
        .position(place.x / scale, place.y / scale)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .maximizable(false)
        .visible(false)
        .disable_drag_drop_handler();
    let welcome = builder.build().map_err(text)?;
    let handle = app.clone();
    welcome.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            let _ = handle.emit("welcome:closed", ());
        }
    });
    hide_main_window(&window(&app, "main")?)
}

/// Ends the welcome and opens the app proper.
#[tauri::command]
fn close_welcome(app: AppHandle) -> Result<(), String> {
    if let Some(welcome) = app.get_webview_window(WELCOME) {
        welcome.destroy().map_err(text)?;
    }
    reveal_main_window(&app)
}

/// The middle of the resting pill, in the welcome window's logical pixels.
#[tauri::command]
fn pill_spot(app: AppHandle) -> Result<PillPosition, String> {
    let (pill, welcome) = (window(&app, "pill")?, window(&app, WELCOME)?);
    let scale = welcome.scale_factor().map_err(text)?;
    let origin = welcome.outer_position().map_err(text)?;
    let (at, size) = (
        pill.outer_position().map_err(text)?,
        pill.outer_size().map_err(text)?,
    );
    let notch = with_pill(&app, |state| {
        let shell = state.info.pill;
        (shell.style == PillStyle::Notch).then_some(shell.notch_height * scale / 2.0)
    })?;
    // A notch pill hangs from the top of its window. The others sit in the middle.
    let down = notch.unwrap_or(size.height as f64 / 2.0);
    Ok(PillPosition {
        x: (at.x as f64 + size.width as f64 / 2.0 - origin.x as f64) / scale,
        y: (at.y as f64 + down - origin.y as f64) / scale,
    })
}

/// Hands the pill to the OS to be dragged by the pointer.
#[tauri::command]
fn drag_pill(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    with_pill(&app, |state| state.held = true)?;
    window(&app, "pill")?.start_dragging().map_err(text)
}

#[tauri::command]
fn get_pill_position(app: AppHandle) -> Result<Option<PillPosition>, String> {
    with_pill(&app, |pill| {
        pill.resting.map(|rect| PillPosition {
            x: rect.x,
            y: rect.y,
        })
    })
}

#[tauri::command]
fn set_pill_position(app: AppHandle, x: f64, y: f64) -> Result<PillPosition, String> {
    let pill = window(&app, "pill")?;
    let rect = with_pill(&app, |state| Rect { x, y, ..state.rect })?;
    let placed = rect.clamped_to(area_for(&pill, rect)?);
    with_pill(&app, |state| state.rect = placed)?;
    pill.set_position(PhysicalPosition::new(placed.x, placed.y))
        .map_err(text)?;
    pill_settled(&app)?;
    Ok(PillPosition {
        x: placed.x,
        y: placed.y,
    })
}

/// Takes the pill off the taskbar and leaves it just above, where there is room
/// for it to stand upright. Does nothing to a pill that is not on one.
#[tauri::command]
fn lift_pill(app: AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        let (shell, rect) = with_pill(&app, |state| (state.info.pill, state.rect))?;
        if shell.style == PillStyle::Taskbar {
            let pill = window(&app, "pill")?;
            return float_pill(&app, &pill, rect);
        }
    }
    let _ = app;
    Ok(())
}

#[tauri::command]
fn get_remember_pill_position(app: AppHandle) -> Result<bool, String> {
    with_pill(&app, |state| state.remember_pill_position)
}

#[tauri::command]
fn set_remember_pill_position(app: AppHandle, enabled: bool) -> Result<(), String> {
    with_pill(&app, |state| state.remember_pill_position = enabled)?;
    save_pill_settings(&app, enabled)?;
    Ok(())
}

/// Moves and sizes the pill window while ignoring the synthetic `Moved` event.
#[cfg(not(target_os = "macos"))]
fn put_pill_for(app: &AppHandle, pill: &WebviewWindow, rect: Rect) -> Result<(), String> {
    let _ = with_pill(app, |state| state.suppress_move = true);
    let result = put_pill(pill, rect);
    let _ = with_pill(app, |state| state.suppress_move = false);
    result
}

#[tauri::command]
fn resize_pill(app: AppHandle, width: f64, height: f64) -> Result<(), String> {
    let pill = window(&app, "pill")?;
    // A click can follow a drag before anything else has noticed it is over.
    #[cfg(target_os = "windows")]
    land_pill(&app, &pill)?;
    let scale = pill.scale_factor().map_err(text)?;
    let (shell, next) = with_pill(&app, |state| {
        let shell = state.info.pill;
        state.rect = shell::resized(
            state.rect,
            (width * scale).round(),
            (height * scale).round(),
            shell.anchor,
            shell.side,
        );
        (shell, state.rect)
    })?;

    #[cfg(target_os = "macos")]
    {
        let _ = next;
        match (shell.style, macos::find_notch()) {
            (PillStyle::Notch, Some(notch)) => macos::hang_from_notch(&pill, notch, width, height)?,
            _ => macos::resize_from(&pill, width, height, shell.anchor, shell.side)?,
        }
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = shell;
        put_pill_for(&app, &pill, next)?;
    }

    pill_settled(&app)
}

/// Moves and sizes the pill window.
#[cfg(not(target_os = "macos"))]
fn put_pill(pill: &WebviewWindow, rect: Rect) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        if taskbar::set_bounds(pill.hwnd().map_err(text)?.0, rect) {
            return Ok(());
        }
    }
    let size = tauri::PhysicalSize::new(rect.width, rect.height);
    // GTK never shrinks a fixed-size window below its content's natural size,
    // so on Linux the pill is resizable and pinned by equal limits instead.
    #[cfg(target_os = "linux")]
    {
        pill.set_min_size(Some(size)).map_err(text)?;
        pill.set_max_size(Some(size)).map_err(text)?;
    }
    pill.set_size(size).map_err(text)?;
    pill.set_position(PhysicalPosition::new(rect.x, rect.y))
        .map_err(text)
}

#[tauri::command]
#[cfg_attr(not(target_os = "macos"), allow(unused_variables))]
fn shape_pill_glass(
    app: AppHandle,
    width: f64,
    height: f64,
    radius: f64,
    duration_ms: f64,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let shell = with_pill(&app, |pill| pill.info.pill)?;
        if shell.style == PillStyle::Glass {
            macos::shape_pill_glass(
                &window(&app, "pill")?,
                width,
                height,
                radius,
                duration_ms,
                shell.anchor,
                shell.side,
            )?;
        }
    }
    Ok(())
}

/// Native materials follow the window's theme, not the page's.
#[tauri::command]
fn set_app_theme(app: AppHandle, theme: String) {
    app.set_theme(match theme.as_str() {
        "dark" => Some(tauri::Theme::Dark),
        "light" => Some(tauri::Theme::Light),
        _ => None,
    });
}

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
fn get_launch_at_login(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(text)
}

#[tauri::command]
fn set_launch_at_login(app: AppHandle, enabled: bool) -> Result<(), String> {
    let launcher = app.autolaunch();
    if enabled {
        launcher.enable().map_err(text)
    } else {
        launcher.disable().map_err(text)
    }
}

/// Writes a received file to Downloads. The bytes are the raw request body, and
/// the sender's name for the file is percent-encoded in `x-file-name`.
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
    // Linux only knows this folder when the desktop has set up its user folders.
    let folder = app
        .path()
        .download_dir()
        .or_else(|_| app.path().home_dir().map(|home| home.join("Downloads")))
        .map_err(text)?;
    fs::create_dir_all(&folder).map_err(text)?;
    let path = write_new_file(&folder, &shell::safe_file_name(&name), data).map_err(text)?;
    Ok(path.to_string_lossy().into_owned())
}

/// Creates a file without ever replacing one that is already there.
fn write_new_file(folder: &Path, name: &str, data: &[u8]) -> std::io::Result<PathBuf> {
    let mut attempt = 0;
    loop {
        let path = folder.join(shell::numbered_name(name, attempt));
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

#[cfg(any(target_os = "windows", test))]
fn format_windows_select_arg(path: &str) -> String {
    let normalized = path
        .strip_prefix(r"\\?\")
        .unwrap_or(path)
        .replace('/', "\\");
    format!("/select,\"{normalized}\"")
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
            .arg("-R")
            .arg(&target)
            .spawn()
            .map_err(text)?;
        Ok(())
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        // Explorer expects `/select,"C:\path with spaces\file.ext"`, not a single quoted token.
        std::process::Command::new("explorer")
            .raw_arg(format_windows_select_arg(&path))
            .spawn()
            .map_err(text)?;
        Ok(())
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

/// Bytes `start..end` of a file the user dropped, as an `ArrayBuffer`.
#[tauri::command(async)]
fn read_dropped_file(
    dropped: tauri::State<'_, DroppedFiles>,
    path: PathBuf,
    start: u64,
    end: u64,
) -> Result<tauri::ipc::Response, String> {
    if !dropped.0.lock().map_err(text)?.contains(&path) {
        return Err("that file was not dropped on Courier".to_string());
    }
    read_range(&path, start, end)
        .map(tauri::ipc::Response::new)
        .map_err(text)
}

fn read_range(path: &Path, start: u64, end: u64) -> std::io::Result<Vec<u8>> {
    let mut file = fs::File::open(path)?;
    file.seek(SeekFrom::Start(start))?;
    let mut data = Vec::new();
    file.take(end.saturating_sub(start))
        .read_to_end(&mut data)?;
    Ok(data)
}

// ---------------------------------------------------------------------------
// Pill placement
// ---------------------------------------------------------------------------

/// The usable area of the monitor under `rect`, or of the primary one when that
/// monitor is gone.
fn area_for(window: &WebviewWindow, rect: Rect) -> Result<Rect, String> {
    let to_rect = |monitor: &tauri::Monitor| {
        let area = monitor.work_area();
        Rect {
            x: area.position.x as f64,
            y: area.position.y as f64,
            width: area.size.width as f64,
            height: area.size.height as f64,
        }
    };
    let (x, y) = (rect.x + rect.width / 2.0, rect.y + rect.height / 2.0);
    let monitors = window.available_monitors().map_err(text)?;
    if let Some(area) = monitors
        .iter()
        .map(to_rect)
        .find(|area| area.contains(x, y))
    {
        return Ok(area);
    }
    let primary = window.primary_monitor().map_err(text)?;
    primary
        .as_ref()
        .or(monitors.first())
        .map(to_rect)
        .ok_or_else(|| "no monitor is attached".to_string())
}

/// Where Courier keeps its own small files. Made here, because on a new
/// computer nothing else has made it yet.
fn config_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(text)?;
    fs::create_dir_all(&dir).map_err(text)?;
    Ok(dir)
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize)]
struct PillSettings {
    #[serde(default)]
    remember_pill_position: bool,
}

fn settings_store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("pill-settings.json"))
}

fn load_pill_settings(app: &AppHandle) -> PillSettings {
    settings_store_path(app)
        .ok()
        .and_then(|path| fs::read(path).ok())
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default()
}

fn save_pill_settings(app: &AppHandle, remember_pill_position: bool) -> Result<(), String> {
    let payload = serde_json::to_vec_pretty(&PillSettings {
        remember_pill_position,
    })
    .map_err(text)?;
    fs::write(settings_store_path(app)?, payload).map_err(text)
}

fn position_store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("pill-position.json"))
}

fn remember_position(app: &AppHandle, rect: Rect) -> Result<(), String> {
    let changed = with_pill(app, |pill| {
        if pill.main_maximized {
            return false;
        }
        let changed = pill.resting.replace(rect) != Some(rect);
        // Off the taskbar because there is none is not a choice to remember.
        #[cfg(target_os = "windows")]
        let changed = changed && pill.lifted;
        changed
    })?;
    if changed {
        let payload = serde_json::to_vec_pretty(&RestingPlace {
            x: rect.x,
            y: rect.y,
            width: Some(rect.width),
            height: Some(rect.height),
        })
        .map_err(text)?;
        fs::write(position_store_path(app)?, payload).map_err(text)?;
    }
    Ok(())
}

fn load_resting_place(app: &AppHandle) -> Option<RestingPlace> {
    let raw = fs::read(position_store_path(app).ok()?).ok()?;
    serde_json::from_slice(&raw).ok()
}

fn default_pill_position(
    window: &WebviewWindow,
    size: Rect,
    _style: PillStyle,
) -> Result<PillPosition, String> {
    let monitor = window
        .primary_monitor()
        .map_err(text)?
        .ok_or_else(|| "no primary monitor".to_string())?;
    let area = monitor.work_area();
    let (x, y) = (area.position.x as f64, area.position.y as f64);
    let spare_x = area.size.width as f64 - size.width;
    // Always align newly launched pills in the upper-middle section of the screen.
    Ok(PillPosition {
        x: x + spare_x / 2.0,
        y,
    })
}

fn is_collapsed(rect: Rect, scale: f64) -> bool {
    rect.width.min(rect.height) <= (COLLAPSED_THICKNESS * scale).ceil()
}

/// Looks again at where a resting pill is: remembers it, and tells the page if
/// it should now open in another direction.
fn pill_settled(app: &AppHandle) -> Result<(), String> {
    let pill = window(app, "pill")?;
    let scale = pill.scale_factor().map_err(text)?;
    let (style, rect, main_maximized) =
        with_pill(app, |state| (state.info.pill.style, state.rect, state.main_maximized))?;
    // Only a collapsed pill has a resting place worth remembering.
    if style == PillStyle::Notch || !is_collapsed(rect, scale) {
        return Ok(());
    }
    let docked = style == PillStyle::Taskbar;
    if !docked && !main_maximized {
        remember_position(app, rect)?;
    }
    let (anchor, side) = shell::anchors_for(rect, area_for(&pill, rect)?, OPEN_WIDTH * scale);
    let changed = with_pill(app, |state| {
        let before = state.info.clone();
        // A docked pill always opens away from its taskbar.
        if !docked {
            state.info.pill.anchor = anchor;
        }
        state.info.pill.side = side;
        (state.info != before).then(|| state.info.clone())
    })?;
    if let Some(info) = changed {
        app.emit("shell:changed", info).map_err(text)?;
    }
    Ok(())
}

/// Decides how the pill sits on this machine and puts it there. Runs at start
/// and, on a Mac, whenever the attached screens change.
fn place_pill(app: &AppHandle) -> Result<(), String> {
    let pill = window(app, "pill")?;

    let remember = with_pill(app, |state| state.remember_pill_position)?;

    #[cfg(target_os = "windows")]
    if remember && !with_pill(app, |state| state.lifted)? {
        if let Some(dock) = taskbar::find() {
            return dock_pill(app, &pill, dock);
        }
    }

    #[cfg(target_os = "macos")]
    let (style, notch_width, notch_height) = {
        macos::raise_above_menu_bar(&pill)?;
        match macos::find_notch() {
            Some(notch) => {
                macos::remove_pill_glass();
                macos::hang_from_notch(&pill, notch, RESTING_SIZE.0, RESTING_SIZE.1)?;
                (PillStyle::Notch, notch.width, notch.height)
            }
            None => (PillStyle::Glass, 0.0, 0.0),
        }
    };
    #[cfg(not(target_os = "macos"))]
    let (style, notch_width, notch_height) = (PillStyle::Floating, 0.0, 0.0);

    let info = with_pill(app, |state| {
        state.info.pill = PillShell {
            style,
            notch_width,
            notch_height,
            dock_height: 0.0,
            anchor: Anchor::Top,
            side: Side::Center,
        };
        state.info.clone()
    })?;

    if style != PillStyle::Notch {
        let scale = pill.scale_factor().map_err(text)?;
        let size = Rect {
            x: 0.0,
            y: 0.0,
            width: (RESTING_SIZE.0 * scale).round(),
            height: (RESTING_SIZE.1 * scale).round(),
        };
        let saved = if remember {
            load_resting_place(app)
        } else {
            None
        };
        let rect = match saved {
            Some(place) => Rect {
                x: place.x,
                y: place.y,
                width: place.width.unwrap_or(size.width),
                height: place.height.unwrap_or(size.height),
            },
            None => {
                let wanted = default_pill_position(&pill, size, style)?;
                Rect {
                    x: wanted.x,
                    y: wanted.y,
                    ..size
                }
            }
        };
        let area = area_for(&pill, rect)?;
        let placed = rect.clamped_to(area);
        let (anchor, side) = shell::anchors_for(placed, area, OPEN_WIDTH * scale);
        let info = with_pill(app, |state| {
            state.rect = placed;
            state.info.pill.anchor = anchor;
            state.info.pill.side = side;
            state.info.clone()
        })?;
        #[cfg(target_os = "macos")]
        pill.set_position(PhysicalPosition::new(placed.x, placed.y))
            .map_err(text)?;
        #[cfg(not(target_os = "macos"))]
        put_pill_for(app, &pill, placed)?;
        app.emit("shell:changed", info).map_err(text)?;
        return pill_settled(app);
    }
    app.emit("shell:changed", info).map_err(text)?;
    pill_settled(app)
}

/// Lines the resting pill up with the taskbar. An open one is left alone: it is
/// anchored there already and comes back to the same spot.
#[cfg(target_os = "windows")]
fn dock_pill(app: &AppHandle, pill: &WebviewWindow, dock: shell::Dock) -> Result<(), String> {
    let scale = pill.scale_factor().map_err(text)?;
    let (info, moved) = with_pill(app, |state| {
        let before = (state.info.clone(), state.rect);
        let arriving = state.info.pill.style != PillStyle::Taskbar;
        state.info.pill = PillShell {
            style: PillStyle::Taskbar,
            notch_width: 0.0,
            notch_height: 0.0,
            dock_height: dock.bar.height / scale,
            anchor: dock.anchor,
            side: state.info.pill.side,
        };
        if arriving || is_collapsed(state.rect, scale) {
            let height = if arriving {
                dock.bar.height
            } else {
                state.rect.height
            };
            state.rect = dock.place(state.rect.width, height, state.dock_right);
        }
        (
            (state.info != before.0).then(|| state.info.clone()),
            (state.rect != before.1).then_some(state.rect),
        )
    })?;
    if let Some(rect) = moved {
        put_pill(pill, rect)?;
    }
    if let Some(info) = info {
        app.emit("shell:changed", info).map_err(text)?;
    }
    pill_settled(app)
}

/// Lets the pill stay where the user put it, away from the taskbar. `from` is
/// the docked pill's window as it was let go, open or not.
#[cfg(target_os = "windows")]
fn float_pill(app: &AppHandle, pill: &WebviewWindow, from: Rect) -> Result<(), String> {
    let scale = pill.scale_factor().map_err(text)?;
    let shell = with_pill(app, |state| state.info.pill)?;
    let bar = shell::resized(
        from,
        from.width,
        (shell.dock_height * scale).round(),
        shell.anchor,
        Side::Center,
    );
    let rest = shell::recentred(
        bar,
        (RESTING_SIZE.0 * scale).round(),
        (RESTING_SIZE.1 * scale).round(),
    );
    let area = area_for(pill, rest)?;
    let rest = rest.clamped_to(area);
    let (anchor, side) = shell::anchors_for(rest, area, OPEN_WIDTH * scale);
    // An open pill stays open. The page fits its window again once it is told.
    let rect = if is_collapsed(from, scale) {
        rest
    } else {
        shell::resized(rest, from.width, from.height, anchor, side)
    };
    let info = with_pill(app, |state| {
        state.lifted = true;
        state.rect = rect;
        state.info.pill = PillShell {
            style: PillStyle::Floating,
            dock_height: 0.0,
            anchor,
            side,
            ..state.info.pill
        };
        state.info.clone()
    })?;
    put_pill(pill, rect)?;
    app.emit("shell:changed", info).map_err(text)?;
    remember_position(app, rest)
}

/// Takes in where the pill was let go, if it has been. On the taskbar it docks,
/// and anywhere else it stays put. Safe to call at any time.
#[cfg(target_os = "windows")]
fn land_pill(app: &AppHandle, pill: &WebviewWindow) -> Result<(), String> {
    if !with_pill(app, |state| state.held)? {
        return Ok(());
    }
    let scale = pill.scale_factor().map_err(text)?;
    let position = pill.outer_position().map_err(text)?;
    let still_held = taskbar::dragging();
    let (shell, rect) = with_pill(app, |state| {
        state.held = still_held;
        state.rect.x = position.x as f64;
        state.rect.y = position.y as f64;
        (state.info.pill, state.rect)
    })?;
    if still_held {
        return Ok(());
    }
    // An open pill is judged by the bar it hangs from, not by its middle.
    let thickness = if shell.style == PillStyle::Taskbar {
        shell.dock_height
    } else {
        RESTING_SIZE.1
    };
    let rest = if is_collapsed(rect, scale) {
        rect
    } else {
        shell::resized(
            rect,
            rect.width,
            thickness * scale,
            shell.anchor,
            Side::Center,
        )
    };
    match taskbar::find() {
        Some(dock) if dock.catches(rest) => {
            let right = rect.x + rect.width;
            with_pill(app, |state| {
                state.lifted = false;
                state.dock_right = Some(right);
            })?;
            let _ = fs::remove_file(position_store_path(app)?);
            let payload = serde_json::to_vec(&right).map_err(text)?;
            fs::write(dock_store_path(app)?, payload).map_err(text)?;
            if shell.style != PillStyle::Taskbar {
                return dock_pill(app, pill, dock);
            }
            // One that never left drops back onto the bar, open or not.
            let rect = with_pill(app, |state| {
                state.rect = dock.place(state.rect.width, state.rect.height, Some(right));
                state.rect
            })?;
            put_pill(pill, rect)
        }
        _ if shell.style == PillStyle::Taskbar => float_pill(app, pill, rect),
        _ => {
            with_pill(app, |state| state.lifted = true)?;
            // Forgotten first, so that this place is written even if the pill
            // has rested here before.
            with_pill(app, |state| state.resting = None)?;
            pill_settled(app)
        }
    }
}

#[cfg(target_os = "windows")]
fn dock_store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(config_dir(app)?.join("pill-dock.json"))
}

/// Centers the pill nicely inside the empty middle of the titlebar when the
/// main window is maximized, and restores it when leaving maximize/hide.
#[cfg(target_os = "windows")]
fn sync_pill_with_main(app: &AppHandle) -> Result<(), String> {
    let main = window(app, "main")?;
    let pill = window(app, "pill")?;
    let visible = main.is_visible().unwrap_or(false);
    let minimized = main.is_minimized().unwrap_or(false);
    let maximized = visible && !minimized && main.is_maximized().unwrap_or(false);
    let (was_maximized, held) = with_pill(app, |state| (state.main_maximized, state.held))?;
    if held {
        return Ok(());
    }
    let scale = pill.scale_factor().map_err(text)?;
    if maximized {
        if !was_maximized {
            with_pill(app, |state| {
                state.main_maximized = true;
                state.pre_max_rect = Some(state.rect);
                state.pre_max_shell = Some(state.info.pill);
            })?;
        }
        // Only snap while collapsed so an open panel stays steady under the pointer.
        let (style, current) = with_pill(app, |state| (state.info.pill.style, state.rect))?;
        if style == PillStyle::Notch || !is_collapsed(current, scale) {
            return Ok(());
        }
        let area = area_for(&main, current)?;
        let width = (RESTING_SIZE.0 * scale).round();
        let height = (RESTING_SIZE.1 * scale).round();
        // Titlebar is `h-13` = 52 logical px; center the 44px capsule inside it.
        let centered = Rect {
            x: (area.x + (area.width - width) / 2.0).round(),
            y: (area.y + (26.0 * scale) - height / 2.0).round(),
            width,
            height,
        };
        let info = with_pill(app, |state| {
            let before = state.info.clone();
            state.rect = centered;
            state.info.pill = PillShell {
                style: PillStyle::Floating,
                notch_width: 0.0,
                notch_height: 0.0,
                dock_height: 0.0,
                anchor: Anchor::Top,
                side: Side::Center,
            };
            (state.info != before).then(|| state.info.clone())
        })?;
        put_pill_for(app, &pill, centered)?;
        if let Some(info) = info {
            app.emit("shell:changed", info).map_err(text)?;
        }
    } else if was_maximized {
        let (restore_rect, restore_shell) = with_pill(app, |state| {
            state.main_maximized = false;
            (state.pre_max_rect.take(), state.pre_max_shell.take())
        })?;
        let target = match (restore_rect, restore_shell) {
            (Some(rect), Some(shell)) => {
                let area = area_for(&pill, rect)?;
                (rect.clamped_to(area), shell)
            }
            _ => {
                let size = Rect {
                    x: 0.0,
                    y: 0.0,
                    width: (RESTING_SIZE.0 * scale).round(),
                    height: (RESTING_SIZE.1 * scale).round(),
                };
                let wanted = default_pill_position(&pill, size, PillStyle::Floating)?;
                let rect = Rect {
                    x: wanted.x,
                    y: wanted.y,
                    ..size
                };
                let area = area_for(&pill, rect)?;
                let (anchor, side) = shell::anchors_for(rect, area, OPEN_WIDTH * scale);
                (
                    rect.clamped_to(area),
                    PillShell {
                        style: PillStyle::Floating,
                        notch_width: 0.0,
                        notch_height: 0.0,
                        dock_height: 0.0,
                        anchor,
                        side,
                    },
                )
            }
        };
        let info = with_pill(app, |state| {
            state.rect = target.0;
            state.info.pill = target.1;
            state.info.clone()
        })?;
        put_pill_for(app, &pill, target.0)?;
        app.emit("shell:changed", info).map_err(text)?;
    }
    Ok(())
}

/// Keeps the pill visible above the taskbar / Start menu and reacts to main
/// window maximize state.
#[cfg(target_os = "windows")]
fn tend_pill(app: &AppHandle) -> Result<(), String> {
    let pill = window(app, "pill")?;

    let covered = taskbar::covered_by_full_screen();
    let aside = with_pill(app, |state| state.stepped_aside)?;
    if covered && !aside && pill.is_visible().map_err(text)? {
        with_pill(app, |state| state.stepped_aside = true)?;
        return pill.hide().map_err(text);
    }
    if !covered && aside {
        with_pill(app, |state| state.stepped_aside = false)?;
        pill.show().map_err(text)?;
    }
    if covered {
        return Ok(());
    }

    // Re-assert topmost so clicking the Start menu or taskbar never buries the pill.
    if pill.is_visible().unwrap_or(false) {
        if let Ok(hwnd) = pill.hwnd() {
            taskbar::ensure_topmost(hwnd.0);
        }
    }

    land_pill(app, &pill)?;
    let _ = sync_pill_with_main(app);
    let (style, held, lifted, main_maximized) = with_pill(app, |state| {
        (state.info.pill.style, state.held, state.lifted, state.main_maximized)
    })?;
    if held || lifted || main_maximized {
        return Ok(());
    }
    match taskbar::find() {
        Some(dock) => {
            dock_pill(app, &pill, dock)?;
            taskbar::raise_above(pill.hwnd().map_err(text)?.0);
        }
        None if style == PillStyle::Taskbar => place_pill(app)?,
        None => {}
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Start-up
// ---------------------------------------------------------------------------

/// Opens the app, or the welcome if that is still playing.
fn show_main_window(app: &AppHandle) -> Result<(), String> {
    match app.get_webview_window(WELCOME) {
        Some(welcome) => welcome.set_focus().map_err(text),
        None => reveal_main_window(app),
    }
}

fn hide_main_window(main: &WebviewWindow) -> Result<(), String> {
    main.hide().map_err(text)
}

fn reveal_main_window(app: &AppHandle) -> Result<(), String> {
    let main = window(app, "main")?;
    if !main.is_visible().map_err(text)? {
        // Before showing it, so the page starts its entrance from the first frame.
        main.emit_to("main", "main:shown", ()).map_err(text)?;
    }
    main.show().map_err(text)?;
    main.unminimize().map_err(text)?;
    main.set_focus().map_err(text)
}

#[cfg(target_os = "linux")]
fn windows_can_be_see_through() -> bool {
    gtk::gdk::Screen::default().is_some_and(|screen| screen.is_composited())
}

#[cfg(not(target_os = "linux"))]
fn windows_can_be_see_through() -> bool {
    true
}

/// Asks the OS for a window material and reports what it gave us. The page
/// paints its own opaque background when the answer is `None`.
fn apply_window_material(main: &WebviewWindow) -> Material {
    #[cfg(target_os = "macos")]
    {
        match macos::fill_with_glass(main) {
            Ok(()) => macos::material(),
            Err(_) => Material::None,
        }
    }
    #[cfg(target_os = "windows")]
    {
        // Fails on Windows 10, which has no Mica.
        match window_vibrancy::apply_mica(main, None) {
            Ok(()) => Material::Mica,
            Err(_) => Material::None,
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        let _ = main;
        Material::None
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Courier", true, None::<&str>)?;
    let pill = MenuItem::with_id(app, "pill", "Show or Hide the Pill", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Courier", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&open, &pill, &PredefinedMenuItem::separator(app)?, &quit],
    )?;
    let mut tray = TrayIconBuilder::with_id("courier")
        .tooltip("Courier")
        .menu(&menu)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => {
                let _ = show_main_window(app);
            }
            "pill" => {
                if let Some(pill) = app.get_webview_window("pill") {
                    let _ = if pill.is_visible().unwrap_or(false) {
                        pill.hide()
                    } else {
                        pill.show()
                    };
                }
            }
            "quit" => app.exit(0),
            _ => {}
        });
    if let Some(icon) = app.default_window_icon() {
        tray = tray.icon(icon.clone());
    }
    tray.build(app)?;
    Ok(())
}

/// On the very first run of a release build, turns on launch at login. Settings
/// can turn that off again. The pill asks for the welcome itself, because only the
/// pages know who has seen it.
fn welcome_once(app: &AppHandle) -> Result<(), String> {
    let marker = config_dir(app)?.join("welcomed");
    if marker.exists() {
        return Ok(());
    }
    fs::write(marker, b"").map_err(text)?;
    #[cfg(not(debug_assertions))]
    {
        let _ = app.autolaunch().enable();
    }
    Ok(())
}

fn set_up(app: &AppHandle) -> Result<(), String> {
    let main = window(app, "main")?;
    let material = apply_window_material(&main);
    let see_through = windows_can_be_see_through();
    with_pill(app, |pill| {
        pill.info.material = material;
        pill.info.see_through = see_through;
    })?;

    // Courier lives in the pill, so closing the window only puts it away.
    let hidden = main.clone();
    main.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = hide_main_window(&hidden);
        }
    });

    let settings = load_pill_settings(app);
    with_pill(app, |state| {
        state.remember_pill_position = settings.remember_pill_position;
    })?;

    #[cfg(target_os = "windows")]
    {
        let saved = if settings.remember_pill_position {
            dock_store_path(app)
                .ok()
                .and_then(|path| fs::read(path).ok())
                .and_then(|raw| serde_json::from_slice(&raw).ok())
        } else {
            None
        };
        // Written only for a pill that was left somewhere else on purpose.
        let lifted = !settings.remember_pill_position
            || position_store_path(app).is_ok_and(|path| path.exists());
        with_pill(app, |state| {
            state.dock_right = saved;
            state.lifted = lifted;
        })?;
    }
    place_pill(app)?;
    let handle = app.clone();
    window(app, "pill")?.on_window_event(move |event| {
        if let WindowEvent::Moved(position) = event {
            // Ignore our own programmatic moves, taskbar-managed moves, and drags in progress.
            if with_pill(&handle, |state| {
                #[cfg(target_os = "windows")]
                let ignore = state.suppress_move
                    || state.main_maximized
                    || state.held
                    || state.info.pill.style == PillStyle::Taskbar;
                #[cfg(not(target_os = "windows"))]
                let ignore = state.suppress_move || state.main_maximized;
                ignore
            })
            .unwrap_or(true)
            {
                return;
            }
            let _ = with_pill(&handle, |state| {
                state.rect.x = position.x as f64;
                state.rect.y = position.y as f64;
            });
            let _ = pill_settled(&handle);
        }
    });

    #[cfg(target_os = "macos")]
    {
        let handle = app.clone();
        macos::on_screens_changed(move || {
            let _ = place_pill(&handle);
        });
    }

    #[cfg(target_os = "windows")]
    {
        let handle = app.clone();
        std::thread::spawn(move || loop {
            std::thread::sleep(std::time::Duration::from_millis(300));
            let app = handle.clone();
            let sent = handle.run_on_main_thread(move || {
                let _ = tend_pill(&app);
            });
            if sent.is_err() {
                return;
            }
        });
    }

    // Some Linux desktops have no tray. The pill still works without it.
    if let Err(err) = build_tray(app) {
        eprintln!("[courier] no system tray: {err}");
    }
    // An error returned from here ends the app without a word to anyone.
    if let Err(err) = welcome_once(app) {
        eprintln!("[courier] could not note the first run: {err}");
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // A Wayland window may neither place itself nor stay on top, and the pill
    // needs both. XWayland, where there is one, still allows them.
    #[cfg(target_os = "linux")]
    {
        let set = |name| std::env::var_os(name).is_some_and(|value| !value.is_empty());
        if set("WAYLAND_DISPLAY") && set("DISPLAY") && !set("GDK_BACKEND") {
            std::env::set_var("GDK_BACKEND", "x11");
        }
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(
            tauri_plugin_autostart::MacosLauncher::LaunchAgent,
            None,
        ))
        .manage(ShellState::default())
        .manage(DroppedFiles::default())
        .on_window_event(|window, event| {
            if let WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. }) = event {
                if let Ok(mut dropped) = window.state::<DroppedFiles>().0.lock() {
                    dropped.extend(paths.iter().cloned());
                }
            }
        })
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
        .setup(|app| {
            set_up(app.handle())?;
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building the Courier app")
        .run(|_app, _event| {
            // Clicking the Dock icon brings the window back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                let _ = show_main_window(_app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn get_app_info_returns_courier_metadata() {
        let info = app_info_for_version("0.3.1");
        assert_eq!(info.name, "Courier");
        assert_eq!(info.version, "0.3.1");
    }

    #[test]
    fn get_platform_returns_a_desktop_os() {
        let platform = get_platform();
        assert!(matches!(platform.as_str(), "macos" | "windows" | "linux"));
    }

    #[test]
    fn received_files_never_replace_existing_ones() {
        let folder = std::env::temp_dir().join(format!("courier-save-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let first = write_new_file(&folder, "note.txt", b"one").unwrap();
        let second = write_new_file(&folder, "note.txt", b"two").unwrap();
        assert_eq!(second.file_name().unwrap(), "note (1).txt");
        assert_eq!(fs::read(first).unwrap(), b"one");
        assert_eq!(fs::read(second).unwrap(), b"two");
        fs::remove_dir_all(folder).unwrap();
    }

    #[test]
    fn windows_select_arg_quotes_only_the_path_and_strips_verbatim_prefix() {
        assert_eq!(
            format_windows_select_arg(r"C:/Users/HP/Downloads/note (1).txt"),
            r#"/select,"C:\Users\HP\Downloads\note (1).txt""#
        );
        assert_eq!(
            format_windows_select_arg(r"\\?\C:\Users\HP\Downloads\my file.pdf"),
            r#"/select,"C:\Users\HP\Downloads\my file.pdf""#
        );
    }

    #[test]
    fn file_meta_reads_existing_path() {
        let path = std::env::temp_dir().join("courier-file-meta-test.txt");
        fs::write(&path, b"courier").unwrap();
        let meta = get_file_meta(path.to_string_lossy().to_string()).unwrap();
        assert_eq!(meta.name, "courier-file-meta-test.txt");
        assert_eq!(meta.size, 7);
        assert_eq!(read_range(&path, 2, 5).unwrap(), b"uri");
        assert_eq!(read_range(&path, 5, 99).unwrap(), b"er");
        assert!(get_file_meta(std::env::temp_dir().to_string_lossy().to_string()).is_err());
        let _ = fs::remove_file(path);
    }
}
} // mod desktop

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub use desktop::run;
