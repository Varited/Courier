use serde::{Deserialize, Serialize};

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

#[tauri::command]
pub fn get_app_info() -> AppInfo {
    AppInfo {
        name: "Courier".to_string(),
        version: env!("CARGO_PKG_VERSION").to_string(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![get_app_info])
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
    fn pill_position_clamps_to_screen_bounds() {
        let pos = PillPosition { x: -40.0, y: 2000.0 }.clamped(1920.0, 1080.0);
        assert_eq!(pos, PillPosition { x: 0.0, y: 1080.0 });
    }
}
