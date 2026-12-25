// ZK-Note Tauri library entry point.
// App logic lives in the React frontend (src/).
// This shell exposes only OS-level features via IPC commands.

#[cfg(target_os = "macos")]
mod capture;
mod drafts;
mod navigation_guard;
#[cfg(target_os = "macos")]
mod notices;
mod oauth_loopback;
mod quit;
mod theme;

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Emitter, Manager, State};

/// The label Tauri gives the window of tauri.conf.json.
const MAIN: &str = "main";

/// Event the frontend listens on for the loopback result. Must match
/// `LOOPBACK_EVENT` in `src/lib/platform/tauri.ts`.
const LOOPBACK_EVENT: &str = "oauth-loopback";

/// How long a sign-in may sit in the browser before the listener gives up.
/// Long enough to type a password and pass 2FA; short enough that an abandoned
/// attempt does not hold a port for the rest of the session.
const LOOPBACK_TIMEOUT: Duration = Duration::from_secs(5 * 60);

/// The one listener that may be running. A new sign-in replaces (cancels) the
/// previous one, so at most one port is ever open.
#[derive(Default)]
struct LoopbackSlot(Mutex<Option<oauth_loopback::Listener>>);

/// Payload of `LOOPBACK_EVENT`. `port` lets the frontend ignore the result of
/// a flow it has already replaced.
#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum LoopbackEvent {
    Code { port: u16, code: String },
    Failed { port: u16, reason: String },
    TimedOut { port: u16 },
    Cancelled { port: u16 },
}

impl LoopbackEvent {
    fn new(port: u16, outcome: oauth_loopback::Outcome) -> Self {
        use oauth_loopback::Outcome;
        match outcome {
            Outcome::Code(code) => Self::Code { port, code },
            Outcome::Failed(reason) => Self::Failed { port, reason },
            Outcome::TimedOut => Self::TimedOut { port },
            Outcome::Cancelled => Self::Cancelled { port },
        }
    }
}

/// Open a loopback listener and return its port. The frontend builds the
/// `redirectTo` from it and hears the outcome as `LOOPBACK_EVENT`.
#[tauri::command]
fn start_oauth_listener(app: AppHandle, slot: State<'_, LoopbackSlot>) -> Result<u16, String> {
    let mut slot = slot.0.lock().map_err(|e| e.to_string())?;
    if let Some(previous) = slot.take() {
        previous.cancel();
    }

    let handle = app.clone();
    let listener = oauth_loopback::start(LOOPBACK_TIMEOUT, move |port, outcome| {
        let got_code = matches!(outcome, oauth_loopback::Outcome::Code(_));
        if let Err(e) = handle.emit(LOOPBACK_EVENT, LoopbackEvent::new(port, outcome)) {
            eprintln!("oauth loopback: could not deliver result: {e}");
        }
        // The user is in the browser; bring them back to where the session lands.
        if got_code {
            show_main(&handle);
        }
    })
    .map_err(|e| format!("could not open the loopback listener: {e}"))?;

    let port = listener.port();
    *slot = Some(listener);
    Ok(port)
}

/// Stop the listener on `port`, if it is still the current one. Naming the port
/// keeps a late cancel from an old flow from killing a newer one.
#[tauri::command]
fn cancel_oauth_listener(port: u16, slot: State<'_, LoopbackSlot>) -> Result<(), String> {
    let mut slot = slot.0.lock().map_err(|e| e.to_string())?;
    if slot.as_ref().is_some_and(|l| l.port() == port) {
        if let Some(listener) = slot.take() {
            listener.cancel();
        }
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let guard = tauri::plugin::Builder::<tauri::Wry>::new("navigation-guard")
        .on_navigation(|webview, url| {
            let config = webview.app_handle().config();
            let dev_url = if tauri::is_dev() { config.build.dev_url.as_ref() } else { None };
            let blocked = navigation_guard::is_blocked(url, dev_url);
            if blocked {
                eprintln!("navigation guard: refused to leave the app for {url}");
            }
            !blocked
        })
        .build();

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(quit::menu).on_menu_event(|app, event| {
        if event.id() == quit::QUIT_ITEM {
            quit::ask(app);
        }
    });

    #[cfg(target_os = "macos")]
    let builder = builder.manage(capture::Capture::default()).manage(notices::Notices::default());

    builder
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                close(window);
            }
        })
        .plugin(guard)
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_shell::init())
        .manage(LoopbackSlot::default())
        .manage(quit::Quit::default())
        .invoke_handler(tauri::generate_handler![
            start_oauth_listener,
            cancel_oauth_listener,
            quit::listen_for_quit,
            quit::quit_now,
            #[cfg(target_os = "macos")]
            capture::capture_shortcut,
            #[cfg(target_os = "macos")]
            capture::capture_set_shortcut,
            #[cfg(target_os = "macos")]
            capture::capture_pause_shortcut,
            #[cfg(target_os = "macos")]
            capture::capture_resume_shortcut,
            #[cfg(target_os = "macos")]
            capture::capture_unsaved,
            #[cfg(target_os = "macos")]
            capture::capture_keep_unsaved,
            #[cfg(target_os = "macos")]
            capture::capture_save,
            #[cfg(target_os = "macos")]
            capture::capture_close,
            #[cfg(target_os = "macos")]
            capture::captures_waiting,
            #[cfg(target_os = "macos")]
            capture::captures_remove,
            #[cfg(target_os = "macos")]
            notices::notice_permission,
            #[cfg(target_os = "macos")]
            notices::notice_ask,
            #[cfg(target_os = "macos")]
            notices::notice_show,
            #[cfg(target_os = "macos")]
            notices::notice_take_opened,
            drafts::drafts_list,
            drafts::drafts_put,
            drafts::drafts_remove,
            drafts::draft_files_ids,
            drafts::draft_file_put,
            drafts::draft_file_read,
            drafts::draft_file_remove,
            theme::set_theme,
        ])
        .on_page_load(|webview, page| {
            match page.event() {
                PageLoadEvent::Started if webview.label() == MAIN => quit::forget_page(webview.app_handle()),
                PageLoadEvent::Started => {}
                PageLoadEvent::Finished => theme::set_page_background(webview, true),
            }
        })
        .setup(|app| {
            #[cfg(target_os = "macos")]
            {
                notices::start(app.handle());
                capture::start(app.handle());
            }
            theme::restore(app.handle());
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|_app, _event| {
            // The app in the Dock, clicked.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                show_main(_app);
            }
        });
}

/// On a Mac the app stays without its window, for the 빠른 캡처 shortcut to be heard (ADR-0045). The Dock opens it again.
#[cfg(target_os = "macos")]
fn close(window: &tauri::Window) {
    // Hidden while it fills the screen, it would leave an empty one behind.
    let closed = match window.is_fullscreen() {
        Ok(true) => window.set_fullscreen(false),
        _ => window.hide(),
    };
    if let Err(e) = closed {
        eprintln!("the window stays open: {e}");
    }
}

#[cfg(not(target_os = "macos"))]
fn close(window: &tauri::Window) {
    quit::ask(window.app_handle());
}

fn show_main(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN) {
        let _ = window.show();
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}
