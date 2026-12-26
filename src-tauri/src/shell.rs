//! What the frontend needs to know about the desktop it is drawn on, and the
//! geometry of the pill window. Everything here is plain data, so it is tested
//! on every platform.

// Each platform builds only some of these variants.
#![allow(dead_code)]

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum PillStyle {
    /// Black, fused to a MacBook's camera housing.
    Notch,
    /// A Liquid Glass capsule, for Macs without a notch.
    Glass,
    /// A capsule on the Windows taskbar, which opens away from it.
    Taskbar,
    /// A solid capsule that can be moved anywhere (Linux, and Windows when the
    /// taskbar hides itself or stands on its side).
    Floating,
    /// In-app floating pill on mobile (Android / iOS), since there is no
    /// separate OS-level overlay window.
    Mobile,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Material {
    LiquidGlass,
    Vibrancy,
    Mica,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Anchor {
    Top,
    Bottom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Side {
    Left,
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PillShell {
    pub style: PillStyle,
    pub notch_width: f64,
    pub notch_height: f64,
    /// Taskbar thickness in logical pixels, or 0 off a taskbar.
    pub dock_height: f64,
    pub anchor: Anchor,
    pub side: Side,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShellInfo {
    pub os: &'static str,
    pub material: Material,
    /// Whether windows can be see-through. False on a Linux desktop without a
    /// compositor, where they would come out black.
    pub see_through: bool,
    pub pill: PillShell,
}

/// A rectangle in physical pixels, y pointing down.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

impl Rect {
    pub fn contains(&self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.width && y >= self.y && y < self.y + self.height
    }

    /// Moves `self` the least distance that puts it inside `area`.
    pub fn clamped_to(self, area: Rect) -> Self {
        let max_x = (area.x + area.width - self.width).max(area.x);
        let max_y = (area.y + area.height - self.height).max(area.y);
        Self {
            x: self.x.clamp(area.x, max_x),
            y: self.y.clamp(area.y, max_y),
            ..self
        }
    }
}

/// A taskbar the pill can rest on, in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Dock {
    pub bar: Rect,
    /// The pill stays left of this: where the tray and clock begin.
    pub limit: f64,
    pub anchor: Anchor,
}

impl Dock {
    /// `None` for a taskbar down the side of the screen, or one with no height.
    pub fn new(bar: Rect, tray: Option<Rect>, screen: (f64, f64)) -> Option<Self> {
        if bar.width <= bar.height || bar.height < 1.0 {
            return None;
        }
        let end = bar.x + bar.width;
        Some(Self {
            bar,
            limit: tray
                .map(|tray| tray.x)
                .filter(|x| *x > bar.x + bar.width / 2.0 && *x < end)
                .unwrap_or(end),
            anchor: if bar.y + bar.height / 2.0 < screen.1 / 2.0 {
                Anchor::Top
            } else {
                Anchor::Bottom
            },
        })
    }

    /// Whether a pill let go here belongs on the bar: its middle is on it, or
    /// within half a bar of it.
    pub fn catches(&self, rest: Rect) -> bool {
        let reach = self.bar.height / 2.0;
        Rect {
            y: self.bar.y - reach,
            height: self.bar.height + reach * 2.0,
            ..self.bar
        }
        .contains(rest.x + rest.width / 2.0, rest.y + rest.height / 2.0)
    }

    /// Where a pill window of this size rests. `right` is where the user left
    /// its right edge; without one it sits beside the tray.
    pub fn place(&self, width: f64, height: f64, right: Option<f64>) -> Rect {
        let furthest = (self.bar.x + width).min(self.limit);
        let right = right.unwrap_or(self.limit).clamp(furthest, self.limit);
        Rect {
            x: right - width,
            y: match self.anchor {
                Anchor::Top => self.bar.y,
                Anchor::Bottom => self.bar.y + self.bar.height - height,
            },
            width,
            height,
        }
    }
}

/// A rectangle of up to this size in the middle of `area`, with some room around.
pub fn centered(area: Rect, width: f64, height: f64) -> Rect {
    let width = width.min(area.width * 0.94).round();
    let height = height.min(area.height * 0.94).round();
    Rect {
        x: (area.x + (area.width - width) / 2.0).round(),
        y: (area.y + (area.height - height) / 2.0).round(),
        width,
        height,
    }
}

/// Picks the edges that stay planted while the pill opens, so that a pill
/// resting near an edge grows away from it. `open_width` is the widest it gets.
pub fn anchors_for(idle: Rect, area: Rect, open_width: f64) -> (Anchor, Side) {
    let middle_x = idle.x + idle.width / 2.0;
    let middle_y = idle.y + idle.height / 2.0;
    let anchor = if middle_y <= area.y + area.height / 2.0 {
        Anchor::Top
    } else {
        Anchor::Bottom
    };
    let side = if middle_x - open_width / 2.0 < area.x {
        Side::Left
    } else if middle_x + open_width / 2.0 > area.x + area.width {
        Side::Right
    } else {
        Side::Center
    };
    (anchor, side)
}

/// Resizes `from` while its anchored edges stay where they are.
pub fn resized(from: Rect, width: f64, height: f64, anchor: Anchor, side: Side) -> Rect {
    let x = match side {
        Side::Left => from.x,
        Side::Center => from.x + (from.width - width) / 2.0,
        Side::Right => from.x + from.width - width,
    };
    let y = match anchor {
        Anchor::Top => from.y,
        Anchor::Bottom => from.y + from.height - height,
    };
    Rect {
        x,
        y,
        width,
        height,
    }
}

/// The same middle, another size.
pub fn recentred(from: Rect, width: f64, height: f64) -> Rect {
    Rect {
        x: (from.x + (from.width - width) / 2.0).round(),
        y: (from.y + (from.height - height) / 2.0).round(),
        width,
        height,
    }
}

/// Reduces a name sent by another person to something safe to create in
/// Downloads: no folders, no reserved characters, no hidden or empty names.
pub fn safe_file_name(raw: &str) -> String {
    let base = raw.rsplit(['/', '\\']).next().unwrap_or_default();
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let trimmed = cleaned.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        return "file".to_string();
    }
    // Windows treats these as devices whatever the extension.
    let stem = trimmed.split('.').next().unwrap_or_default().to_uppercase();
    let numbered = |prefix: &str| {
        stem.strip_prefix(prefix)
            .is_some_and(|rest| rest.len() == 1 && rest.chars().all(|c| c.is_ascii_digit()))
    };
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || numbered("COM") || numbered("LPT")
    {
        return format!("_{trimmed}");
    }
    trimmed.to_string()
}

/// `report.pdf`, then `report (1).pdf`, and so on.
pub fn numbered_name(name: &str, attempt: u32) -> String {
    if attempt == 0 {
        return name.to_string();
    }
    match name.rsplit_once('.') {
        Some((stem, extension)) if !stem.is_empty() => format!("{stem} ({attempt}).{extension}"),
        _ => format!("{name} ({attempt})"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Rect = Rect {
        x: 0.0,
        y: 0.0,
        width: 1920.0,
        height: 1040.0,
    };

    fn idle(x: f64, y: f64) -> Rect {
        Rect {
            x,
            y,
            width: 212.0,
            height: 92.0,
        }
    }

    #[test]
    fn a_pill_in_the_corner_grows_up_and_left() {
        let rest = idle(1680.0, 940.0);
        let (anchor, side) = anchors_for(rest, SCREEN, 432.0);
        assert_eq!((anchor, side), (Anchor::Bottom, Side::Right));
        let open = resized(rest, 432.0, 340.0, anchor, side);
        assert_eq!(open.x + open.width, rest.x + rest.width);
        assert_eq!(open.y + open.height, rest.y + rest.height);
    }

    #[test]
    fn opening_and_closing_returns_to_the_same_place() {
        for rest in [idle(4.0, 10.0), idle(800.0, 500.0), idle(1700.0, 940.0)] {
            let (anchor, side) = anchors_for(rest, SCREEN, 432.0);
            let open = resized(rest, 432.0, 340.0, anchor, side);
            assert_eq!(resized(open, rest.width, rest.height, anchor, side), rest);
        }
    }

    const TASKBAR: Rect = Rect {
        x: 0.0,
        y: 1032.0,
        width: 1920.0,
        height: 48.0,
    };
    const TRAY: Rect = Rect {
        x: 1700.0,
        y: 1032.0,
        width: 220.0,
        height: 48.0,
    };

    #[test]
    fn a_docked_pill_sits_beside_the_tray_and_opens_upwards() {
        let dock = Dock::new(TASKBAR, Some(TRAY), (1920.0, 1080.0)).unwrap();
        let rest = dock.place(128.0, 48.0, None);
        assert_eq!((rest.x, rest.y), (1572.0, 1032.0));

        let (_, side) = anchors_for(rest, SCREEN, 400.0);
        let open = resized(rest, 400.0, 300.0, dock.anchor, side);
        assert_eq!(open.y + open.height, 1080.0);
        assert!(open.x + open.width <= 1920.0);
        assert_eq!(resized(open, 128.0, 48.0, dock.anchor, side), rest);
    }

    #[test]
    fn a_docked_pill_stays_where_it_is_dragged_but_never_over_the_tray() {
        let dock = Dock::new(TASKBAR, Some(TRAY), (1920.0, 1080.0)).unwrap();
        assert_eq!(dock.place(128.0, 48.0, Some(600.0)).x, 472.0);
        assert_eq!(dock.place(128.0, 48.0, Some(1900.0)).x, 1572.0);
        assert_eq!(dock.place(128.0, 48.0, Some(-50.0)).x, 0.0);
    }

    #[test]
    fn a_pill_dropped_near_the_taskbar_docks_and_anywhere_else_stays() {
        let dock = Dock::new(TASKBAR, Some(TRAY), (1920.0, 1080.0)).unwrap();
        let dropped = |x, y| Rect {
            x,
            y,
            width: 128.0,
            height: 48.0,
        };
        assert!(dock.catches(dropped(400.0, 1032.0)));
        assert!(dock.catches(dropped(400.0, 1000.0)));
        assert!(!dock.catches(dropped(400.0, 960.0)));
        assert!(!dock.catches(dropped(400.0, 300.0)));
        // Below the bar of another screen is not on this one.
        assert!(!dock.catches(dropped(2500.0, 1032.0)));
    }

    #[test]
    fn leaving_the_taskbar_keeps_the_pill_under_the_pointer() {
        let free = recentred(idle(400.0, 300.0), 128.0, 48.0);
        assert_eq!((free.x, free.y), (442.0, 322.0));
        assert_eq!(recentred(free, 212.0, 92.0), idle(400.0, 300.0));
    }

    #[test]
    fn only_a_level_taskbar_can_hold_the_pill() {
        let side = Rect {
            x: 0.0,
            y: 0.0,
            width: 60.0,
            height: 1080.0,
        };
        assert_eq!(Dock::new(side, None, (1920.0, 1080.0)), None);

        let top = Rect { y: 0.0, ..TASKBAR };
        let dock = Dock::new(top, None, (1920.0, 1080.0)).unwrap();
        assert_eq!(dock.anchor, Anchor::Top);
        // With no tray to be found, the end of the bar will do.
        assert_eq!(dock.place(128.0, 48.0, None).x, 1792.0);
    }

    #[test]
    fn a_centered_window_always_fits() {
        let roomy = centered(SCREEN, 1000.0, 700.0);
        assert_eq!((roomy.width, roomy.height), (1000.0, 700.0));
        assert_eq!(roomy.x - SCREEN.x, (SCREEN.width - 1000.0) / 2.0);
        let tight = centered(SCREEN, 9000.0, 9000.0);
        assert!(tight.width < SCREEN.width && tight.height < SCREEN.height);
        assert!(tight.x > SCREEN.x && tight.y > SCREEN.y);
    }

    #[test]
    fn clamping_respects_a_second_monitor() {
        let second = Rect {
            x: 1920.0,
            y: -200.0,
            width: 1280.0,
            height: 1000.0,
        };
        let inside = idle(2500.0, -100.0);
        assert_eq!(inside.clamped_to(second), inside);
        assert_eq!(idle(5000.0, 5000.0).clamped_to(second), idle(2988.0, 708.0));
    }

    #[test]
    fn received_names_cannot_leave_downloads() {
        assert_eq!(
            safe_file_name("../../.ssh/authorized_keys"),
            "authorized_keys"
        );
        assert_eq!(safe_file_name("C:\\Windows\\evil.exe"), "evil.exe");
        assert_eq!(safe_file_name("..."), "file");
        assert_eq!(safe_file_name(".bashrc"), "bashrc");
        assert_eq!(safe_file_name("a<b>:c?.txt"), "a_b__c_.txt");
        assert_eq!(safe_file_name("con.txt"), "_con.txt");
        assert_eq!(safe_file_name("console.txt"), "console.txt");
        assert_eq!(safe_file_name("naïve résumé.pdf"), "naïve résumé.pdf");
    }

    #[test]
    fn repeated_names_are_numbered() {
        assert_eq!(numbered_name("a.tar.gz", 0), "a.tar.gz");
        assert_eq!(numbered_name("report.pdf", 2), "report (2).pdf");
        assert_eq!(numbered_name("Makefile", 1), "Makefile (1)");
    }

    #[test]
    fn shell_info_matches_the_typescript_contract() {
        let info = ShellInfo {
            os: "macos",
            material: Material::LiquidGlass,
            see_through: true,
            pill: PillShell {
                style: PillStyle::Notch,
                notch_width: 185.0,
                notch_height: 32.0,
                dock_height: 0.0,
                anchor: Anchor::Top,
                side: Side::Center,
            },
        };
        assert_eq!(
            serde_json::to_value(info).unwrap(),
            serde_json::json!({
                "os": "macos",
                "material": "liquid-glass",
                "seeThrough": true,
                "pill": {
                    "style": "notch",
                    "notchWidth": 185.0,
                    "notchHeight": 32.0,
                    "dockHeight": 0.0,
                    "anchor": "top",
                    "side": "center",
                }
            })
        );
    }
}
