//! The Windows taskbar, as the pill sees it. Windows has no API for placing
//! something on the taskbar, so the pill is an ordinary topmost window that
//! keeps itself lined up with it. All decisions about where are in `shell.rs`.

use windows_sys::core::w;
use windows_sys::Win32::Foundation::{HWND, RECT};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
use windows_sys::Win32::UI::Shell::{
    SHAppBarMessage, SHQueryUserNotificationState, ABM_GETSTATE, ABS_AUTOHIDE, APPBARDATA,
    QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    FindWindowExW, FindWindowW, GetSystemMetrics, GetWindow, GetWindowRect, IsWindowVisible,
    SetWindowPos, GW_HWNDPREV, HWND_TOPMOST, SM_CXSCREEN, SM_CYSCREEN, SM_SWAPBUTTON,
    SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
};

use crate::shell::{Dock, Rect};

fn rect_of(window: HWND) -> Option<Rect> {
    let mut rect = RECT {
        left: 0,
        top: 0,
        right: 0,
        bottom: 0,
    };
    // SAFETY: `rect` outlives the call, and a stale handle only makes it fail.
    let found = unsafe { GetWindowRect(window, &mut rect) } != 0;
    found.then(|| Rect {
        x: rect.left as f64,
        y: rect.top as f64,
        width: (rect.right - rect.left) as f64,
        height: (rect.bottom - rect.top) as f64,
    })
}

fn main_taskbar() -> Option<HWND> {
    // SAFETY: a search by class name with no pointers of ours beyond the literal.
    let bar = unsafe { FindWindowW(w!("Shell_TrayWnd"), std::ptr::null()) };
    (!bar.is_null()).then_some(bar)
}

/// The main taskbar, if the pill can live on it: along the top or bottom of the
/// screen, and always there.
pub fn find() -> Option<Dock> {
    let bar = main_taskbar()?;
    // SAFETY: APPBARDATA is plain data, for which all zeroes is a valid value.
    let hides = unsafe {
        let mut data: APPBARDATA = std::mem::zeroed();
        data.cbSize = std::mem::size_of::<APPBARDATA>() as u32;
        SHAppBarMessage(ABM_GETSTATE, &mut data) as u32 & ABS_AUTOHIDE != 0
    };
    if hides {
        return None;
    }
    let area = rect_of(bar)?;
    // SAFETY: both calls only read; a missing tray comes back as null.
    let (tray, screen) = unsafe {
        (
            FindWindowExW(
                bar,
                std::ptr::null_mut(),
                w!("TrayNotifyWnd"),
                std::ptr::null(),
            ),
            (
                GetSystemMetrics(SM_CXSCREEN) as f64,
                GetSystemMetrics(SM_CYSCREEN) as f64,
            ),
        )
    };
    let tray = (!tray.is_null()).then(|| rect_of(tray)).flatten();
    Dock::new(area, tray, screen)
}

/// Whether the mouse button that drags things is down.
pub fn dragging() -> bool {
    // SAFETY: neither call takes a pointer. The key state is physical, so left
    // and right trade places for people who swapped them.
    unsafe {
        let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 {
            VK_RBUTTON
        } else {
            VK_LBUTTON
        };
        GetAsyncKeyState(key.into()) < 0
    }
}

/// Whether a game, a film or a presentation has the screen to itself.
/// Note: intentionally omits `QUNS_BUSY`, which Windows reports for ordinary
/// maximized windows and Start menu interactions.
pub fn covered_by_full_screen() -> bool {
    let mut state = 0;
    // SAFETY: `state` outlives the call.
    let ok = unsafe { SHQueryUserNotificationState(&mut state) } >= 0;
    ok && matches!(state, QUNS_RUNNING_D3D_FULL_SCREEN | QUNS_PRESENTATION_MODE)
}

/// Moves and resizes the pill window atomically so Windows never paints an
/// intermediate frame with the new size at the old position (or vice versa).
pub fn set_bounds(pill: HWND, rect: Rect) -> bool {
    // SAFETY: window handle is valid for the live pill window; flags preserve z-order and focus.
    unsafe {
        SetWindowPos(
            pill,
            std::ptr::null_mut(),
            rect.x.round() as i32,
            rect.y.round() as i32,
            rect.width.round().max(1.0) as i32,
            rect.height.round().max(1.0) as i32,
            SWP_NOZORDER | SWP_NOACTIVATE,
        ) != 0
    }
}

/// Re-asserts topmost z-order without stealing focus or moving the pill, so it
/// does not stay stuck behind the taskbar or Start menu after they are clicked.
pub fn ensure_topmost(pill: HWND) {
    // SAFETY: window handle is valid for the live pill window; flags prevent move/resize/focus.
    unsafe {
        SetWindowPos(
            pill,
            HWND_TOPMOST,
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
        );
    }
}

/// Clicking the taskbar lifts it over the pill. This lifts the pill back, and
/// does nothing while the pill is already on top.
pub fn raise_above(pill: HWND) {
    let Some(bar) = main_taskbar() else { return };
    // SAFETY: window handles are only compared or passed on, and a stale one
    // makes a call fail. The walk is bounded in case the order changes under it.
    unsafe {
        let mut above = GetWindow(pill, GW_HWNDPREV);
        for _ in 0..512 {
            if above.is_null() {
                return;
            }
            if above == bar && IsWindowVisible(bar) != 0 {
                ensure_topmost(pill);
                return;
            }
            above = GetWindow(above, GW_HWNDPREV);
        }
    }
}
