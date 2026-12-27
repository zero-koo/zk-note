//! 빠른 캡처: a shortcut opens a small window over any app, and what is written there is on disk before it closes
//! (ADR-0045). This half knows no 노트. The main window's page puts what waits here into the 노트 and 태스크, as the one
//! that writes them (src/components/drafts/PutCapturesIn.tsx).
//!
//! `<app data>/captures/<user id>/<id>.json` holds what waits, and `<app data>/capture.json` the rest.

mod hotkey;
mod panel;

use std::cell::RefCell;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::drafts::{list, put, remove, replace, DRAFT};
use hotkey::{HotKey, Keys, Problem};
use panel::LABEL;

/// These must match those of the same names in src/lib/platform/tauri-capture.ts.
const OPENED_EVENT: &str = "capture-opened";
const SAVED_EVENT: &str = "capture-saved";
const OWNER_EVENT: &str = "capture-owner";

/// Nothing of macOS is on it, nor the usual shortcuts of launchers (⌥Space, ⌃Space, ⌘⇧Space) and window managers.
const DEFAULT_SHORTCUT: &str = "Ctrl-Alt-KeyN";

/// Whose a capture is that was written before anyone ever logged in. No user id looks like it.
const NOBODY: &str = "nobody";

#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(default)]
struct Kept {
    /// `None` when it is turned off.
    shortcut: Option<String>,
    /// Who logged in last. What is written while nobody is logged in is theirs.
    owner: Option<String>,
    /// By whose it is.
    unsaved: BTreeMap<String, Unsaved>,
}

/// What was written last and not saved, and where it was to go, which is the page's to know.
#[derive(Clone, Debug, Deserialize, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Unsaved {
    text: String,
    to: String,
    /// Words in it the page is not to read as a day. The files of older versions have none.
    #[serde(default)]
    as_typed: Vec<String>,
}

impl Default for Kept {
    fn default() -> Self {
        Self { shortcut: Some(DEFAULT_SHORTCUT.into()), owner: None, unsaved: BTreeMap::new() }
    }
}

impl Kept {
    /// Whose it is what is written now.
    fn writer(&self) -> &str {
        self.owner.as_deref().unwrap_or(NOBODY)
    }

    /// The first to log in has what nobody was writing.
    fn log_in(&mut self, user_id: &str) {
        self.owner = Some(user_id.into());
        if let Some(unsaved) = self.unsaved.remove(NOBODY) {
            self.unsaved.entry(user_id.into()).or_insert(unsaved);
        }
    }

    /// Whose it is what the page has from `writer`, who may not be the one logged in by the time it gets here.
    fn owner_of(&self, writer: Option<String>) -> String {
        writer.unwrap_or_else(|| self.writer().into())
    }

    fn keep_unsaved(&mut self, writer: Option<String>, unsaved: Unsaved) {
        self.unsaved.insert(self.owner_of(writer), unsaved);
    }

    fn unsaved(&self) -> Option<&Unsaved> {
        self.unsaved.get(self.writer())
    }

    /// Where it went is kept for the next one.
    fn clear_unsaved_text(&mut self, writer: &str) {
        if let Some(unsaved) = self.unsaved.get_mut(writer) {
            unsaved.text.clear();
            unsaved.as_typed.clear();
        }
    }
}

/// What the page is to show, and whose what is written there from then on is.
#[derive(Serialize)]
pub struct Showing {
    /// `None` where nobody ever logged in.
    writer: Option<String>,
    unsaved: Option<Unsaved>,
}

#[derive(Default)]
struct Memory {
    kept: Kept,
    /// What `capture.json` has. It is behind when the disk had no room, and the next change writes all of it.
    on_disk: Kept,
}

impl Memory {
    fn write(&mut self, dir: &Path) -> Result<(), String> {
        if self.kept != self.on_disk {
            write(dir, &self.kept)?;
            self.on_disk = self.kept.clone();
        }
        Ok(())
    }
}

#[derive(Default)]
pub struct Capture(Mutex<Memory>);

thread_local! {
    /// The shortcut in force, on the main thread.
    static HOT_KEY: RefCell<Option<HotKey>> = const { RefCell::new(None) };
}

#[derive(Serialize)]
pub struct Shortcut {
    keys: Option<String>,
    problem: Option<Problem>,
}

impl Capture {
    /// In force even where it cannot be written: the next 사용자 is not to see what the one before was writing.
    fn change(&self, dir: &Path, change: impl FnOnce(&mut Kept)) -> Result<(), String> {
        let mut memory = self.0.lock().map_err(|e| e.to_string())?;
        change(&mut memory.kept);
        memory.write(dir)
    }

    /// One that cannot be written is not taken: the settings say it was not changed.
    fn choose_shortcut(&self, dir: &Path, keys: Option<String>) -> Result<(), String> {
        let mut memory = self.0.lock().map_err(|e| e.to_string())?;
        let before = std::mem::replace(&mut memory.kept.shortcut, keys);
        let written = memory.write(dir);
        if written.is_err() {
            memory.kept.shortcut = before;
        }
        written
    }

    fn get<T>(&self, read: impl FnOnce(&Kept) -> T) -> Result<T, String> {
        Ok(read(&self.0.lock().map_err(|e| e.to_string())?.kept))
    }

    /// What waits for `user_id`, who from here on is the one logged in. `tell` is called when it was another until now.
    fn waiting(&self, dir: &Path, user_id: &str, tell: impl FnOnce()) -> Result<Vec<(String, String)>, String> {
        let is_another = self.get(|kept| kept.owner.as_deref() != Some(user_id))?;
        if let Err(e) = self.change(dir, |kept| kept.log_in(user_id)) {
            eprintln!("capture: who logged in is not on disk: {e}");
        }
        if is_another {
            tell();
        }
        let captures = dir.join("captures");
        // Their own are not held back by it.
        if let Err(e) = adopt(&captures, user_id) {
            eprintln!("capture: what nobody wrote stays where it is: {e}");
        }
        list(&captures, user_id)
    }
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn captures_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("captures"))
}

fn read(dir: &Path) -> Kept {
    fs::read(dir.join("capture.json")).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

fn write(dir: &Path, kept: &Kept) -> Result<(), String> {
    let bytes = serde_json::to_vec(kept).map_err(|e| e.to_string())?;
    replace(dir, "capture.json", bytes)
}

/// As the app starts. Without it the rest of the app is still of use, so a failure is only told of.
pub fn start(app: &AppHandle) {
    match data_dir(app) {
        Ok(dir) => {
            if let Ok(mut memory) = app.state::<Capture>().0.lock() {
                let kept = read(&dir);
                *memory = Memory { on_disk: kept.clone(), kept };
            }
        }
        Err(e) => eprintln!("capture: no place to keep anything: {e}"),
    }
    if let Err(e) = panel::make(app) {
        return eprintln!("capture: no window: {e}");
    }
    let handle = app.clone();
    if let Err(status) = hotkey::listen(Box::new(move || toggle(&handle))) {
        return eprintln!("capture: the shortcut cannot be heard: {status}");
    }
    if let Err(e) = take_up_shortcut(app) {
        eprintln!("capture: {e}");
    }
}

/// Has the shortcut chosen in force, even one that others have: it may well work, and the settings say so.
fn take_up_shortcut(app: &AppHandle) -> Result<(), String> {
    let chosen = app.state::<Capture>().get(|kept| kept.shortcut.clone())?;
    let hot_key = chosen.as_deref().and_then(Keys::parse).and_then(|keys| HotKey::new(keys).ok());
    HOT_KEY.set(hot_key);
    Ok(())
}

fn toggle(app: &AppHandle) {
    if panel::has_keys() {
        return panel::close();
    }
    panel::open();
    if let Err(e) = app.emit_to(LABEL, OPENED_EVENT, ()) {
        eprintln!("capture: the page does not know it is open: {e}");
    }
}

/// Why `keys` cannot be had. Lets go of the shortcut in force not to find itself: `take_up_shortcut` has it back.
fn problem_of(keys: Option<&str>) -> Option<Problem> {
    HOT_KEY.set(None);
    match Keys::parse(keys?) {
        Some(keys) => hotkey::taken_by(keys),
        None => Some(Problem::Unsupported),
    }
}

/// The commands below are not async, so Tauri runs them on the main thread, as the panel and the hot key need.
#[tauri::command]
pub fn capture_shortcut(app: AppHandle, capture: State<'_, Capture>) -> Result<Shortcut, String> {
    let keys = capture.get(|kept| kept.shortcut.clone())?;
    let problem = problem_of(keys.as_deref());
    take_up_shortcut(&app)?;
    Ok(Shortcut { keys, problem })
}

/// `None` turns it off. One that cannot be had is not taken, and the one before stays.
#[tauri::command]
pub fn capture_set_shortcut(
    app: AppHandle,
    capture: State<'_, Capture>,
    keys: Option<String>,
) -> Result<Option<Problem>, String> {
    let problem = problem_of(keys.as_deref());
    let kept = if problem.is_none() { data_dir(&app).and_then(|dir| capture.choose_shortcut(&dir, keys)) } else { Ok(()) };
    take_up_shortcut(&app)?;
    kept.map(|()| problem)
}

/// Lets go of the shortcut while the settings wait for a new one: pressed then, it is a choice.
#[tauri::command]
pub fn capture_pause_shortcut() {
    HOT_KEY.set(None);
}

#[tauri::command]
pub fn capture_resume_shortcut(app: AppHandle) -> Result<(), String> {
    take_up_shortcut(&app)
}

#[tauri::command]
pub fn capture_unsaved(capture: State<'_, Capture>) -> Result<Showing, String> {
    capture.get(|kept| Showing { writer: kept.owner.clone(), unsaved: kept.unsaved().cloned() })
}

#[tauri::command]
pub fn capture_keep_unsaved(
    app: AppHandle,
    capture: State<'_, Capture>,
    writer: Option<String>,
    unsaved: Unsaved,
) -> Result<(), String> {
    capture.change(&data_dir(&app)?, |kept| kept.keep_unsaved(writer, unsaved))
}

/// Puts `value` on disk under `id`, and closes the window once it is there.
#[tauri::command]
pub fn capture_save(
    app: AppHandle,
    capture: State<'_, Capture>,
    writer: Option<String>,
    id: String,
    value: String,
) -> Result<(), String> {
    let writer = capture.get(|kept| kept.owner_of(writer))?;
    put(&captures_dir(&app)?, &writer, &id, DRAFT, value)?;
    if let Err(e) = capture.change(&data_dir(&app)?, |kept| kept.clear_unsaved_text(&writer)) {
        eprintln!("capture: what was saved is kept as unsaved too: {e}");
    }
    panel::close();
    // It is safe by now. A page that missed this finds it when it next opens.
    if let Err(e) = app.emit_to(crate::MAIN, SAVED_EVENT, ()) {
        eprintln!("capture: the main window does not know of a new one: {e}");
    }
    Ok(())
}

#[tauri::command]
pub fn capture_close() {
    panel::close();
}

/// What waits for the 사용자 who is logged in, which from here on is `user_id`.
#[tauri::command]
pub fn captures_waiting(
    app: AppHandle,
    capture: State<'_, Capture>,
    user_id: String,
) -> Result<Vec<(String, String)>, String> {
    capture.waiting(&data_dir(&app)?, &user_id, || {
        // Its page may show what the one before was writing.
        if let Err(e) = app.emit_to(LABEL, OWNER_EVENT, ()) {
            eprintln!("capture: the page does not know who logged in: {e}");
        }
    })
}

#[tauri::command]
pub fn captures_remove(app: AppHandle, user_id: String, id: String) -> Result<(), String> {
    remove(&captures_dir(&app)?, &user_id, &id, DRAFT)
}

/// Gives `user_id` what was written before anyone logged in. Ended midway, one is there twice under the same id, and
/// the next time puts it in the same place.
fn adopt(dir: &Path, user_id: &str) -> Result<(), String> {
    for (id, value) in list(dir, NOBODY)? {
        put(dir, user_id, &id, DRAFT, value)?;
        remove(dir, NOBODY, &id, DRAFT)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("zk-capture-{name}-{}", std::process::id()))
    }

    #[test]
    fn what_was_chosen_and_written_is_read_back() {
        let dir = temp("kept");
        assert_eq!(read(&dir), Kept::default());
        let mut kept = Kept { shortcut: None, ..Kept::default() };
        kept.log_in("u1");
        kept.keep_unsaved(None, unsaved("우유"));
        write(&dir, &kept).unwrap();
        assert_eq!(read(&dir), kept);
        fs::write(dir.join("capture.json"), "{\"shortcut\":").unwrap();
        assert_eq!(read(&dir), Kept::default());
        fs::remove_dir_all(dir).unwrap();
    }

    fn unsaved(text: &str) -> Unsaved {
        Unsaved { text: text.into(), to: "task".into(), as_typed: vec![] }
    }

    #[test]
    fn what_an_older_version_was_writing_is_read() {
        let dir = temp("older");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("capture.json"), r#"{"owner":"u1","unsaved":{"u1":{"text":"우유","to":"task"}}}"#).unwrap();
        assert_eq!(read(&dir).unsaved(), Some(&unsaved("우유")));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn what_is_being_written_is_seen_by_its_writer_alone() {
        let mut kept = Kept::default();
        kept.keep_unsaved(None, unsaved("아무도"));
        kept.log_in("u1");
        assert_eq!(kept.unsaved(), Some(&unsaved("아무도")));
        kept.keep_unsaved(None, unsaved("우유"));
        kept.log_in("u2");
        assert_eq!((kept.writer(), kept.unsaved()), ("u2", None));
        kept.log_in("u1");
        assert_eq!(kept.unsaved(), Some(&unsaved("우유")));
        kept.clear_unsaved_text("u1");
        assert_eq!(kept.unsaved(), Some(&unsaved("")));
    }

    #[test]
    fn what_arrives_after_another_logged_in_is_still_its_writers() {
        let mut kept = Kept::default();
        kept.log_in("u1");
        kept.log_in("u2");
        kept.keep_unsaved(Some("u1".into()), unsaved("우유"));
        assert_eq!(kept.unsaved(), None);
        kept.log_in("u1");
        assert_eq!(kept.unsaved(), Some(&unsaved("우유")));
    }

    #[test]
    fn what_nobody_wrote_and_arrives_late_is_whose_the_rest_is() {
        let mut kept = Kept::default();
        kept.log_in("u1");
        kept.keep_unsaved(None, unsaved("우유"));
        assert_eq!(kept.unsaved(), Some(&unsaved("우유")));
    }

    /// Has nothing more written to `capture.json` in `dir`, as with the disk full.
    fn refuse_writes(dir: &Path) {
        fs::create_dir_all(dir.join("capture.json.tmp")).unwrap();
    }

    fn unsaved_text(capture: &Capture) -> Option<String> {
        capture.get(|kept| kept.unsaved().map(|unsaved| unsaved.text.clone())).unwrap()
    }

    #[test]
    fn with_no_room_on_the_disk_the_next_to_log_in_does_not_see_what_the_one_before_was_writing() {
        let dir = temp("full");
        let capture = Capture::default();
        capture.waiting(&dir, "u1", || ()).unwrap();
        capture.change(&dir, |kept| kept.keep_unsaved(Some("u1".into()), unsaved("우유"))).unwrap();
        let captures = dir.join("captures");
        put(&captures, "u2", "c1", DRAFT, "빵").unwrap();
        // One that cannot be moved to them either.
        put(&captures, NOBODY, "c2", DRAFT, "달걀").unwrap();
        fs::create_dir(captures.join("u2/c2.json.tmp")).unwrap();
        refuse_writes(&dir);

        let mut seen_when_told = None;
        let waiting = capture.waiting(&dir, "u2", || seen_when_told = Some(unsaved_text(&capture)));
        assert_eq!(seen_when_told, Some(None));
        assert_eq!(waiting.unwrap(), [("c1".to_owned(), "빵".to_owned())]);

        capture.waiting(&dir, "u1", || ()).unwrap();
        assert_eq!(unsaved_text(&capture).as_deref(), Some("우유"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn what_found_no_room_is_written_once_there_is() {
        let dir = temp("room-again");
        let capture = Capture::default();
        refuse_writes(&dir);
        capture.waiting(&dir, "u1", || ()).unwrap();
        assert!(capture.change(&dir, |kept| kept.keep_unsaved(Some("u1".into()), unsaved("우유"))).is_err());
        assert_eq!(read(&dir), Kept::default());

        fs::remove_dir(dir.join("capture.json.tmp")).unwrap();
        capture.waiting(&dir, "u1", || panic!("nobody else logged in")).unwrap();
        assert_eq!((read(&dir).writer(), read(&dir).unsaved()), ("u1", Some(&unsaved("우유"))));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn a_shortcut_that_cannot_be_written_is_not_taken() {
        let dir = temp("shortcut");
        let capture = Capture::default();
        refuse_writes(&dir);
        assert!(capture.choose_shortcut(&dir, None).is_err());
        assert_eq!(capture.get(|kept| kept.shortcut.clone()).unwrap().as_deref(), Some(DEFAULT_SHORTCUT));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_default_shortcut_is_one() {
        assert!(Keys::parse(DEFAULT_SHORTCUT).is_some());
    }

    #[test]
    fn what_nobody_wrote_goes_to_the_first_to_log_in() {
        let dir = temp("adopt");
        put(&dir, NOBODY, "c1", DRAFT, "우유").unwrap();
        adopt(&dir, "u1").unwrap();
        adopt(&dir, "u2").unwrap();
        assert_eq!(list(&dir, "u1").unwrap(), [("c1".to_owned(), "우유".to_owned())]);
        assert!(list(&dir, "u2").unwrap().is_empty());
        fs::remove_dir_all(dir).unwrap();
    }
}
