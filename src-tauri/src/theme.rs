//! The theme of the window's own parts: its title bar, and what shows in it before the page is drawn (ADR-0037).
//! The page keeps the choice in its localStorage, which cannot be read before there is a page, so the last one it
//! asked for is also at `<app data>/theme.json`. No file is the theme of the device.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager, Theme, Webview};

fn file(app: &AppHandle) -> tauri::Result<PathBuf> {
    Ok(app.path().app_data_dir()?.join("theme.json"))
}

/// Before the window is first drawn.
pub fn restore(app: &AppHandle) {
    match file(app) {
        Ok(path) => app.set_theme(read(&path)),
        Err(e) => eprintln!("no place for the theme: {e}"),
    }
    for window in app.webview_windows().values() {
        set_page_background(window.as_ref(), false);
    }
}

/// Until the page is drawn a WKWebView is white in any theme. Without a background of its own it shows the window's,
/// which has the theme. Once there is a page it needs one again: the title bar takes its color from it.
///
/// The key is private, and the one wry sets for a transparent window.
#[cfg(target_os = "macos")]
pub fn set_page_background(webview: &Webview, has_one: bool) {
    use objc2::{msg_send, runtime::NSObject};
    use objc2_foundation::{ns_string, NSNumber};
    let set = webview.with_webview(move |platform| {
        // SAFETY: `inner` is the WKWebView, alive during this call, which Tauri makes on the main thread.
        unsafe {
            let view = &*platform.inner().cast::<NSObject>();
            let value = NSNumber::new_bool(has_one);
            let _: () = msg_send![view, setValue: &*value, forKey: ns_string!("drawsBackground")];
        }
    });
    if let Err(e) = set {
        eprintln!("the page may start out white: {e}");
    }
}

#[cfg(not(target_os = "macos"))]
pub fn set_page_background(_: &Webview, _: bool) {}

/// `None` is the theme of the device.
#[tauri::command]
pub fn set_theme(app: AppHandle, theme: Option<Theme>) -> Result<(), String> {
    app.set_theme(theme);
    write(&file(&app).map_err(|e| e.to_string())?, theme)
}

fn read(path: &Path) -> Option<Theme> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn write(path: &Path, theme: Option<Theme>) -> Result<(), String> {
    let written = match theme {
        Some(theme) => {
            if let Some(dir) = path.parent() {
                fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            }
            fs::write(path, serde_json::to_vec(&theme).map_err(|e| e.to_string())?)
        }
        None => fs::remove_file(path),
    };
    match written {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::{read, write};
    use tauri::Theme;

    #[test]
    fn what_was_chosen_is_read_back_and_anything_else_is_the_device() {
        let dir = std::env::temp_dir().join(format!("zk-theme-{}", std::process::id()));
        let path = dir.join("theme.json");
        assert_eq!(read(&path), None);
        write(&path, None).unwrap();
        for theme in [Some(Theme::Dark), Some(Theme::Light), None] {
            write(&path, theme).unwrap();
            assert_eq!(read(&path), theme);
        }
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(&path, "\"sepi").unwrap();
        assert_eq!(read(&path), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
