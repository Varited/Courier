//! The Mac-only half of the shell: finding the notch, sitting above the menu
//! bar beside it, and real Liquid Glass behind the web content.
//!
//! Every function here must run on the main thread. Tauri runs synchronous
//! commands and `setup` there, and each one checks.

use std::cell::RefCell;

use block2::RcBlock;
use objc2::{rc::Retained, runtime::AnyClass, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSAnimatablePropertyContainer, NSAnimationContext,
    NSApplicationDidChangeScreenParametersNotification, NSAutoresizingMaskOptions,
    NSGlassEffectView, NSGlassEffectViewStyle, NSMainMenuWindowLevel, NSScreen, NSView,
    NSVisualEffectBlendingMode, NSVisualEffectMaterial, NSVisualEffectState, NSVisualEffectView,
    NSWindow, NSWindowCollectionBehavior, NSWindowOrderingMode,
};
use objc2_foundation::{NSNotification, NSNotificationCenter, NSPoint, NSRect, NSSize};
use objc2_quartz_core::CAMediaTimingFunction;
use tauri::WebviewWindow;

use crate::shell::{Anchor, Material, Side};

/// Kept in step with `WINDOW_MARGIN` in `src/components/pill/geometry.ts`.
const WINDOW_MARGIN: f64 = 24.0;

/// A camera housing, in points. Screen coordinates have y pointing up.
#[derive(Debug, Clone, Copy)]
pub struct Notch {
    middle: f64,
    top: f64,
    pub width: f64,
    pub height: f64,
}

enum Backdrop {
    Glass(Retained<NSGlassEffectView>),
    Blur(Retained<NSVisualEffectView>),
}

impl Backdrop {
    fn view(&self) -> &NSView {
        match self {
            Self::Glass(view) => view,
            Self::Blur(view) => view,
        }
    }
}

thread_local! {
    static PILL_BACKDROP: RefCell<Option<Backdrop>> = const { RefCell::new(None) };
}

fn main_thread() -> Result<MainThreadMarker, String> {
    MainThreadMarker::new().ok_or_else(|| "AppKit must be used on the main thread".to_string())
}

fn native_window(window: &WebviewWindow) -> Result<Retained<NSWindow>, String> {
    let pointer = window.ns_window().map_err(|err| err.to_string())?;
    // SAFETY: Tauri returns a live NSWindow, and retaining it keeps it alive.
    unsafe { Retained::retain(pointer.cast::<NSWindow>()) }
        .ok_or_else(|| "the window has no NSWindow".to_string())
}

/// Liquid Glass arrived in macOS 26. Asking for the class is exact, where a
/// version check is not: the reported version depends on the SDK we link.
fn has_liquid_glass() -> bool {
    AnyClass::get(c"NSGlassEffectView").is_some()
}

pub fn material() -> Material {
    if has_liquid_glass() {
        Material::LiquidGlass
    } else {
        Material::Vibrancy
    }
}

/// The notch of whichever attached screen has one. `None` with the lid shut.
pub fn find_notch() -> Option<Notch> {
    let mtm = MainThreadMarker::new()?;
    NSScreen::screens(mtm).iter().find_map(|screen| {
        let height = screen.safeAreaInsets().top;
        if height <= 0.0 {
            return None;
        }
        let frame = screen.frame();
        let left = screen.auxiliaryTopLeftArea();
        let right = screen.auxiliaryTopRightArea();
        let width = frame.size.width - left.size.width - right.size.width;
        if width <= 0.0 || width >= frame.size.width {
            return None;
        }
        Some(Notch {
            middle: frame.origin.x + left.size.width + width / 2.0,
            top: frame.origin.y + frame.size.height,
            width,
            height,
        })
    })
}

/// Lifts the pill over the menu bar and onto every Space, full-screen included.
pub fn raise_above_menu_bar(window: &WebviewWindow) -> Result<(), String> {
    main_thread()?;
    let native = native_window(window)?;
    native.setLevel(NSMainMenuWindowLevel + 3);
    native.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces
            | NSWindowCollectionBehavior::Stationary
            | NSWindowCollectionBehavior::FullScreenAuxiliary
            | NSWindowCollectionBehavior::IgnoresCycle,
    );
    Ok(())
}

/// Hangs the window from the top edge of the screen, centred on the notch.
pub fn hang_from_notch(
    window: &WebviewWindow,
    notch: Notch,
    width: f64,
    height: f64,
) -> Result<(), String> {
    main_thread()?;
    native_window(window)?.setFrame_display(
        NSRect::new(
            NSPoint::new(notch.middle - width / 2.0, notch.top - height),
            NSSize::new(width, height),
        ),
        true,
    );
    Ok(())
}

/// Resizes in one step, so the anchored edges never flicker.
pub fn resize_from(
    window: &WebviewWindow,
    width: f64,
    height: f64,
    anchor: Anchor,
    side: Side,
) -> Result<(), String> {
    main_thread()?;
    let native = native_window(window)?;
    let from = native.frame();
    let x = match side {
        Side::Left => from.origin.x,
        Side::Center => from.origin.x + (from.size.width - width) / 2.0,
        Side::Right => from.origin.x + from.size.width - width,
    };
    let y = match anchor {
        Anchor::Top => from.origin.y + from.size.height - height,
        Anchor::Bottom => from.origin.y,
    };
    native.setFrame_display(
        NSRect::new(NSPoint::new(x, y), NSSize::new(width, height)),
        true,
    );
    Ok(())
}

fn make_backdrop(mtm: MainThreadMarker, frame: NSRect) -> Backdrop {
    if has_liquid_glass() {
        let glass = NSGlassEffectView::initWithFrame(NSGlassEffectView::alloc(mtm), frame);
        glass.setStyle(NSGlassEffectViewStyle::Regular);
        return Backdrop::Glass(glass);
    }
    let blur = NSVisualEffectView::initWithFrame(NSVisualEffectView::alloc(mtm), frame);
    blur.setMaterial(NSVisualEffectMaterial::HUDWindow);
    blur.setBlendingMode(NSVisualEffectBlendingMode::BehindWindow);
    blur.setState(NSVisualEffectState::Active);
    blur.setWantsLayer(true);
    if let Some(layer) = blur.layer() {
        layer.setMasksToBounds(true);
    }
    Backdrop::Blur(blur)
}

/// Fills the main window with glass. The web page leaves its frame transparent
/// so the material shows around the content sheet.
pub fn fill_with_glass(window: &WebviewWindow) -> Result<(), String> {
    let mtm = main_thread()?;
    let content = native_window(window)?
        .contentView()
        .ok_or_else(|| "the window has no content view".to_string())?;
    let backdrop = make_backdrop(mtm, content.bounds());
    if let Backdrop::Blur(blur) = &backdrop {
        blur.setMaterial(NSVisualEffectMaterial::Sidebar);
        blur.setState(NSVisualEffectState::FollowsWindowActiveState);
    }
    let view = backdrop.view();
    view.setAutoresizingMask(
        NSAutoresizingMaskOptions::ViewWidthSizable | NSAutoresizingMaskOptions::ViewHeightSizable,
    );
    content.addSubview_positioned_relativeTo(view, NSWindowOrderingMode::Below, None);
    Ok(())
}

/// Morphs the pill's glass to a new shape. The web content animates on the same
/// curve and duration, so the two read as one object.
#[allow(clippy::too_many_arguments)]
pub fn shape_pill_glass(
    window: &WebviewWindow,
    width: f64,
    height: f64,
    radius: f64,
    duration_ms: f64,
    anchor: Anchor,
    side: Side,
) -> Result<(), String> {
    let mtm = main_thread()?;
    let content = native_window(window)?
        .contentView()
        .ok_or_else(|| "the window has no content view".to_string())?;
    let bounds = content.bounds();
    let flipped = content.isFlipped();

    let x = match side {
        Side::Left => WINDOW_MARGIN,
        Side::Center => (bounds.size.width - width) / 2.0,
        Side::Right => bounds.size.width - width - WINDOW_MARGIN,
    };
    // Distance from the origin edge, which is the top only in flipped views.
    let from_origin = (anchor == Anchor::Top) == flipped;
    let y = if from_origin {
        WINDOW_MARGIN
    } else {
        bounds.size.height - height - WINDOW_MARGIN
    };
    let frame = NSRect::new(NSPoint::new(x, y), NSSize::new(width, height));

    PILL_BACKDROP.with_borrow_mut(|slot| {
        let fresh = slot.is_none();
        let backdrop = slot.get_or_insert_with(|| make_backdrop(mtm, frame));
        let view = backdrop.view();
        if fresh {
            content.addSubview_positioned_relativeTo(view, NSWindowOrderingMode::Below, None);
        }

        // Hold the anchored edges when the window itself is resized around us.
        let mut mask = match side {
            Side::Left => NSAutoresizingMaskOptions::ViewMaxXMargin,
            Side::Center => {
                NSAutoresizingMaskOptions::ViewMinXMargin
                    | NSAutoresizingMaskOptions::ViewMaxXMargin
            }
            Side::Right => NSAutoresizingMaskOptions::ViewMinXMargin,
        };
        mask |= if from_origin {
            NSAutoresizingMaskOptions::ViewMaxYMargin
        } else {
            NSAutoresizingMaskOptions::ViewMinYMargin
        };
        view.setAutoresizingMask(mask);

        let duration = if fresh {
            0.0
        } else {
            duration_ms.max(0.0) / 1000.0
        };
        NSAnimationContext::beginGrouping();
        let context = NSAnimationContext::currentContext();
        context.setDuration(duration);
        // Same control points as MORPH.ease in geometry.ts.
        context.setTimingFunction(Some(&CAMediaTimingFunction::functionWithControlPoints(
            0.32, 0.72, 0.0, 1.0,
        )));
        match backdrop {
            Backdrop::Glass(glass) => {
                let animated = glass.animator();
                animated.setFrame(frame);
                animated.setCornerRadius(radius);
            }
            Backdrop::Blur(blur) => {
                blur.animator().setFrame(frame);
                if let Some(layer) = blur.layer() {
                    layer.setCornerRadius(radius);
                }
            }
        }
        NSAnimationContext::endGrouping();
    });
    Ok(())
}

/// Removes the pill's glass, for when it moves into a notch.
pub fn remove_pill_glass() {
    PILL_BACKDROP.with_borrow_mut(|slot| {
        if let Some(backdrop) = slot.take() {
            backdrop.view().removeFromSuperview();
        }
    });
}

/// Calls back when screens are attached, removed or rearranged: shutting the
/// lid takes the notch away, opening it brings the notch back.
pub fn on_screens_changed(callback: impl Fn() + 'static) {
    let block = RcBlock::new(move |_: std::ptr::NonNull<NSNotification>| callback());
    // SAFETY: AppKit posts this on the main thread, where the callback belongs.
    // The observer lasts as long as the app, so its token is never removed.
    unsafe {
        let token = NSNotificationCenter::defaultCenter()
            .addObserverForName_object_queue_usingBlock(
                Some(NSApplicationDidChangeScreenParametersNotification),
                None,
                None,
                &block,
            );
        std::mem::forget(token);
    }
}
