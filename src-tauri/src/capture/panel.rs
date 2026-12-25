//! The window of a 빠른 캡처: a panel that takes the keys while the app being used stays the active one. Closed, the keys
//! are back where they were, with nothing to bring forward. Neither the main window nor another Space comes along.
//!
//! Tauri has windows only, which cannot be that. So Tauri makes a window that is never shown, and its page moves into
//! the panel. Everything here is for the main thread.

use std::cell::RefCell;

use objc2::rc::Retained;
use objc2::runtime::NSObject;
use objc2::{define_class, msg_send, MainThreadMarker, MainThreadOnly};
use objc2_app_kit::{
    NSBackingStoreType, NSColor, NSEvent, NSFloatingWindowLevel, NSPanel, NSScreen, NSWindow, NSWindowCollectionBehavior,
    NSWindowStyleMask,
};
use objc2_foundation::{ns_string, NSPoint, NSRect, NSSize};
use tauri::{AppHandle, WebviewUrl, WebviewWindowBuilder};

/// Its label, which capabilities/capture.json names.
pub const LABEL: &str = "capture";
/// Must match `CAPTURE_PATH` in src/lib/platform/types.ts.
const PATH: &str = "capture";
const SIZE: NSSize = NSSize { width: 560.0, height: 156.0 };
/// `--radius-xl` in src/styles/globals.css.
const RADIUS: f64 = 10.0;

define_class!(
    #[unsafe(super(NSPanel))]
    #[name = "ZkCapturePanel"]
    struct CapturePanel;

    impl CapturePanel {
        /// One with no title bar takes no keys unless it says so.
        #[unsafe(method(canBecomeKeyWindow))]
        fn can_become_key_window(&self) -> bool {
            true
        }
    }
);

thread_local! {
    static PANEL: RefCell<Option<Retained<CapturePanel>>> = const { RefCell::new(None) };
}

/// Made as the app starts: making a page takes a moment, and brings the app forward.
pub fn make(app: &AppHandle) -> tauri::Result<()> {
    let mtm = MainThreadMarker::new().expect("the panel is made on the main thread");
    let window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App(PATH.into()))
        .title("빠른 캡처")
        .inner_size(SIZE.width, SIZE.height)
        .visible(false)
        .focused(false)
        .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled)
        .build()?;
    let style = NSWindowStyleMask::Borderless | NSWindowStyleMask::NonactivatingPanel;
    let rect = NSRect::new(NSPoint::new(0.0, 0.0), SIZE);
    // SAFETY: `ns_window` is an NSWindow, alive as long as `window` is, which is never closed.
    let source = unsafe { &*window.ns_window()?.cast::<NSWindow>() };
    let panel: Retained<CapturePanel> = unsafe {
        msg_send![CapturePanel::alloc(mtm), initWithContentRect: rect, styleMask: style, backing: NSBackingStoreType::Buffered, defer: false]
    };
    // SAFETY: `PANEL` owns it, and AppKit must not let go of it as well.
    unsafe { panel.setReleasedWhenClosed(false) };
    panel.setTitle(ns_string!("빠른 캡처"));
    panel.setLevel(NSFloatingWindowLevel);
    panel.setCollectionBehavior(
        NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary,
    );
    // Shown with the app hidden too, and while another app is active.
    panel.setCanHide(false);
    panel.setHidesOnDeactivate(false);
    panel.setOpaque(false);
    panel.setBackgroundColor(Some(&NSColor::clearColor()));
    panel.setHasShadow(true);
    if let Some(page) = source.contentView() {
        page.setWantsLayer(true);
        panel.setContentView(Some(&page));
        // SAFETY: A view that wants a layer has one, a CALayer, which has both properties.
        unsafe {
            let layer: *mut NSObject = msg_send![&page, layer];
            if let Some(layer) = layer.as_ref() {
                let _: () = msg_send![layer, setCornerRadius: RADIUS];
                let _: () = msg_send![layer, setMasksToBounds: true];
            }
        }
        if let Some(web_view) = page.subviews().firstObject() {
            panel.makeFirstResponder(Some(&web_view));
        }
    }
    PANEL.with_borrow_mut(|slot| *slot = Some(panel));
    Ok(())
}

fn with<T>(act: impl FnOnce(&CapturePanel) -> T) -> Option<T> {
    PANEL.with_borrow(|panel| panel.as_deref().map(act))
}

/// Whether what is typed goes into it.
pub fn has_keys() -> bool {
    with(|panel| panel.isKeyWindow()).unwrap_or(false)
}

/// On the screen the pointer is on.
pub fn open() {
    with(|panel| {
        let mtm = MainThreadMarker::from(panel);
        let pointer = NSEvent::mouseLocation();
        let holds = |frame: NSRect| {
            (frame.origin.x..=frame.origin.x + frame.size.width).contains(&pointer.x)
                && (frame.origin.y..=frame.origin.y + frame.size.height).contains(&pointer.y)
        };
        let screen = NSScreen::screens(mtm).iter().find(|screen| holds(screen.frame()));
        if let Some(screen) = screen.or_else(|| NSScreen::mainScreen(mtm)) {
            let area = screen.visibleFrame();
            panel.setFrameOrigin(NSPoint::new(
                area.origin.x + (area.size.width - SIZE.width) / 2.0,
                area.origin.y + area.size.height * 0.75 - SIZE.height,
            ));
        }
        panel.orderFrontRegardless();
        panel.makeKeyWindow();
    });
}

pub fn close() {
    with(|panel| panel.orderOut(None));
}
