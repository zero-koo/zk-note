//! Quitting waits for the page to put on disk what is typed there: WebKit does
//! not tell the page that the app is going (ADR-0026).

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, State};

/// Must match `QUIT_EVENT` in src/lib/platform/tauri.ts.
const QUIT_EVENT: &str = "quit-asked";

/// The app goes after this, whatever the page is doing.
const PAGE_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Default)]
pub struct Quit {
    /// Whether the page listens for `QUIT_EVENT`.
    is_page_listening: AtomicBool,
    is_asked: AtomicBool,
}

pub fn ask(app: &AppHandle) {
    let quit = app.state::<Quit>();
    if !quit.is_page_listening.load(Ordering::Relaxed) {
        return app.exit(0);
    }
    if quit.is_asked.swap(true, Ordering::Relaxed) {
        return;
    }
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(PAGE_TIMEOUT);
        eprintln!("quit: the page did not answer in time");
        handle.exit(0);
    });
    if let Err(e) = app.emit(QUIT_EVENT, ()) {
        eprintln!("quit: could not ask the page: {e}");
        app.exit(0);
    }
}

#[tauri::command]
pub fn listen_for_quit(is_listening: bool, quit: State<'_, Quit>) {
    quit.is_page_listening.store(is_listening, Ordering::Relaxed);
}

/// The page that listened is gone, and the next one says so itself once it does.
pub fn forget_page(app: &AppHandle) {
    app.state::<Quit>().is_page_listening.store(false, Ordering::Relaxed);
}

/// The page has saved what it could.
#[tauri::command]
pub fn quit_now(app: AppHandle) {
    app.exit(0);
}

#[cfg(target_os = "macos")]
pub const QUIT_ITEM: &str = "quit";

/// The menu Tauri makes, with a quit item that asks. The system's own ends the
/// app with no event that could be held up.
#[cfg(target_os = "macos")]
pub fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{Menu, MenuItem};

    let menu = Menu::default(app)?;
    let items = menu.items()?;
    if let Some(app_menu) = items.first().and_then(|item| item.as_submenu()) {
        let last = app_menu.items()?.len() - 1;
        app_menu.remove_at(last)?;
        let title = format!("Quit {}", app.package_info().name);
        app_menu.append(&MenuItem::with_id(app, QUIT_ITEM, title, true, Some("Cmd+Q"))?)?;
    }
    Ok(menu)
}
