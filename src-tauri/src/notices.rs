//! Notices of macOS, for the 마감 알림 (ADR-0047). When there is one to show, and what it says, is the page's to know
//! (src/components/reminders/KeepDueReminder.tsx).
//!
//! macOS takes them only from an app whose bundle is signed, if by nobody (`signingIdentity` in tauri.conf.json).

use std::path::Path;
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering};

use block2::{DynBlock, RcBlock};
use objc2::rc::Retained;
use objc2::runtime::{Bool, NSObject, NSObjectProtocol, ProtocolObject};
use objc2::{define_class, msg_send, AnyThread, DefinedClass};
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_user_notifications::{
    UNAuthorizationOptions, UNAuthorizationStatus, UNMutableNotificationContent, UNNotification,
    UNNotificationPresentationOptions, UNNotificationRequest, UNNotificationResponse, UNNotificationSettings,
    UNNotificationSound, UNUserNotificationCenter, UNUserNotificationCenterDelegate,
};
use serde::Serialize;
use tauri::async_runtime::{channel, Receiver};
use tauri::{AppHandle, Emitter, Manager, State};

/// Must match `NOTICE_OPENED_EVENT` in src/lib/platform/tauri-notices.ts.
const OPENED_EVENT: &str = "notice-opened";

/// The next one takes the place of the last.
const NOTICE_ID: &str = "due";

/// Whether one was pressed that the page has not asked about yet: it may have opened the app.
#[derive(Default)]
pub struct Notices {
    is_opened: AtomicBool,
}

/// As `NoticePermission` in src/lib/platform/types.ts.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Permission {
    Granted,
    NotAsked,
    Denied,
    Unsupported,
}

impl From<UNAuthorizationStatus> for Permission {
    fn from(status: UNAuthorizationStatus) -> Self {
        match status {
            UNAuthorizationStatus::NotDetermined => Self::NotAsked,
            UNAuthorizationStatus::Denied => Self::Denied,
            _ => Self::Granted,
        }
    }
}

define_class!(
    // SAFETY: NSObject asks nothing of its subclasses, and there is no Drop.
    #[unsafe(super(NSObject))]
    #[thread_kind = AnyThread]
    #[ivars = AppHandle]
    struct Delegate;

    unsafe impl NSObjectProtocol for Delegate {}

    unsafe impl UNUserNotificationCenterDelegate for Delegate {
        /// Without this none shows while the app is in front.
        #[unsafe(method(userNotificationCenter:willPresentNotification:withCompletionHandler:))]
        fn will_present(
            &self,
            _center: &UNUserNotificationCenter,
            _notice: &UNNotification,
            done: &DynBlock<dyn Fn(UNNotificationPresentationOptions)>,
        ) {
            use UNNotificationPresentationOptions as Show;
            done.call((Show::Banner | Show::List | Show::Sound,));
        }

        #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
        fn did_receive(
            &self,
            _center: &UNUserNotificationCenter,
            _response: &UNNotificationResponse,
            done: &DynBlock<dyn Fn()>,
        ) {
            opened(self.ivars());
            done.call(());
        }
    }
);

fn opened(app: &AppHandle) {
    app.state::<Notices>().is_opened.store(true, Ordering::Relaxed);
    crate::show_main(app);
    if let Err(e) = app.emit_to(crate::MAIN, OPENED_EVENT, ()) {
        eprintln!("notices: the page does not know one was pressed: {e}");
    }
}

/// `None` outside of an app bundle, as under `tauri dev`, where asking for it ends the process.
fn center() -> Option<Retained<UNUserNotificationCenter>> {
    let path = NSBundle::mainBundle().bundlePath().to_string();
    is_app(Path::new(&path)).then(UNUserNotificationCenter::currentNotificationCenter)
}

fn is_app(bundle: &Path) -> bool {
    bundle.extension().is_some_and(|extension| extension == "app")
}

/// As the app starts: macOS tells of the press that started it only to a delegate that is there by then.
pub fn start(app: &AppHandle) {
    let Some(center) = center() else { return };
    let delegate = Delegate::alloc().set_ivars(app.clone());
    let delegate: Retained<Delegate> = unsafe { msg_send![super(delegate), init] };
    center.setDelegate(Some(ProtocolObject::from_ref(&*delegate)));
    // The center does not hold on to it.
    std::mem::forget(delegate);
}

/// What macOS answers from a thread of its own.
async fn answer<T>(mut answers: Receiver<T>) -> Result<T, String> {
    answers.recv().await.ok_or_else(|| "macOS did not answer".into())
}

fn read_permission() -> Option<Receiver<Permission>> {
    let (tell, answers) = channel(1);
    let block = RcBlock::new(move |settings: NonNull<UNNotificationSettings>| {
        let status = unsafe { settings.as_ref() }.authorizationStatus();
        let _ = tell.try_send(status.into());
    });
    center()?.getNotificationSettingsWithCompletionHandler(&block);
    Some(answers)
}

#[tauri::command]
pub async fn notice_permission() -> Result<Permission, String> {
    match read_permission() {
        Some(answers) => answer(answers).await,
        None => Ok(Permission::Unsupported),
    }
}

fn ask() -> Option<Receiver<()>> {
    let (tell, answers) = channel(1);
    let block = RcBlock::new(move |_: Bool, error: *mut NSError| {
        if let Some(error) = unsafe { error.as_ref() } {
            eprintln!("notices: not allowed: {error}");
        }
        let _ = tell.try_send(());
    });
    let options = UNAuthorizationOptions::Alert | UNAuthorizationOptions::Sound;
    center()?.requestAuthorizationWithOptions_completionHandler(options, &block);
    Some(answers)
}

/// macOS asks the 사용자 only the first time.
#[tauri::command]
pub async fn notice_ask() -> Result<Permission, String> {
    if let Some(answers) = ask() {
        answer(answers).await?;
    }
    notice_permission().await
}

fn show(title: &str, body: &str) -> Option<Receiver<Result<(), String>>> {
    let (tell, answers) = channel(1);
    let block = RcBlock::new(move |error: *mut NSError| {
        let result = unsafe { error.as_ref() }.map_or(Ok(()), |error| Err(error.to_string()));
        let _ = tell.try_send(result);
    });
    let content = UNMutableNotificationContent::new();
    content.setTitle(&NSString::from_str(title));
    content.setBody(&NSString::from_str(body));
    content.setSound(Some(&UNNotificationSound::defaultSound()));
    let id = NSString::from_str(NOTICE_ID);
    let request = UNNotificationRequest::requestWithIdentifier_content_trigger(&id, &content, None);
    center()?.addNotificationRequest_withCompletionHandler(&request, Some(&block));
    Some(answers)
}

#[tauri::command]
pub async fn notice_show(title: String, body: String) -> Result<(), String> {
    match show(&title, &body) {
        Some(answers) => answer(answers).await?,
        None => Err("no notices outside of an app bundle".into()),
    }
}

/// Whether one was pressed since the last time the page asked.
#[tauri::command]
pub fn notice_take_opened(notices: State<'_, Notices>) -> bool {
    notices.is_opened.swap(false, Ordering::Relaxed)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_app_bundle_has_notices() {
        assert!(is_app(Path::new("/Applications/ZK-Note.app")));
        // Where the program is under `tauri dev` and in this test, which has not ended the process.
        assert!(!is_app(Path::new("/src-tauri/target/debug")));
        assert!(center().is_none());
    }

    #[test]
    fn the_page_reads_a_permission_by_its_own_words() {
        let told = |status: UNAuthorizationStatus| serde_json::to_value(Permission::from(status)).unwrap();
        assert_eq!(told(UNAuthorizationStatus::NotDetermined), "notAsked");
        assert_eq!(told(UNAuthorizationStatus::Denied), "denied");
        assert_eq!(told(UNAuthorizationStatus::Authorized), "granted");
        assert_eq!(told(UNAuthorizationStatus::Provisional), "granted");
    }
}
