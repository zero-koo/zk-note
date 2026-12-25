//! Unsaved edits kept on disk so closing the app offline does not lose them
//! (issue #31, ADR-0015). One file per draft at
//! `<app data>/drafts/<user id>/<key>.json`; the contents are opaque here.
//! A file waiting to be uploaded (ADR-0026) lies next to them as `<id>.bin`.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{AppHandle, Manager};

/// Extensions of the two kinds of file in a user's directory.
pub const DRAFT: &str = "json";
const FILE: &str = "bin";

/// User ids and draft keys become path segments, so only plain names pass.
fn segment(name: &str) -> Result<&str, String> {
    let ok = !name.is_empty()
        && name.len() <= 128
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if ok {
        Ok(name)
    } else {
        Err(format!("invalid draft name: {name:?}"))
    }
}

fn drafts_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("drafts"))
}

#[tauri::command]
pub fn drafts_list(app: AppHandle, user_id: String) -> Result<Vec<(String, String)>, String> {
    list(&drafts_dir(&app)?, &user_id)
}

#[tauri::command]
pub fn drafts_put(app: AppHandle, user_id: String, key: String, value: String) -> Result<(), String> {
    put(&drafts_dir(&app)?, &user_id, &key, DRAFT, &value)
}

#[tauri::command]
pub fn drafts_remove(app: AppHandle, user_id: String, key: String) -> Result<(), String> {
    remove(&drafts_dir(&app)?, &user_id, &key, DRAFT)
}

/// What `draft_file_read` rejects with when there is no such file. Must match
/// `MISSING_FILE` in src/lib/platform/tauri.ts.
const MISSING: &str = "missing";

#[tauri::command]
pub fn draft_files_ids(app: AppHandle, user_id: String) -> Result<Vec<String>, String> {
    let paths = paths(&drafts_dir(&app)?, &user_id, FILE)?;
    Ok(paths.into_iter().map(|(id, _)| id).collect())
}

/// The file is the body of the request as it is, and its name is in the
/// headers: as an argument it would be written out as JSON. Off the main
/// thread, as a large one would hold up the window.
#[tauri::command(async)]
pub fn draft_file_put(app: AppHandle, request: Request<'_>) -> Result<(), String> {
    let header = |name: &str| {
        let value = request.headers().get(name).and_then(|value| value.to_str().ok());
        value.ok_or_else(|| format!("no {name} header"))
    };
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("the file is not raw bytes".into());
    };
    put(&drafts_dir(&app)?, header("user-id")?, header("file-id")?, FILE, bytes)
}

#[tauri::command(async)]
pub fn draft_file_read(app: AppHandle, user_id: String, id: String) -> Result<Response, String> {
    read(&drafts_dir(&app)?, &user_id, &id).map(Response::new)
}

#[tauri::command]
pub fn draft_file_remove(app: AppHandle, user_id: String, id: String) -> Result<(), String> {
    remove(&drafts_dir(&app)?, &user_id, &id, FILE)
}

/// Every file in the user's directory with the extension `ext`, with its name less that.
fn paths(root: &Path, user_id: &str, ext: &str) -> Result<Vec<(String, PathBuf)>, String> {
    let dir = root.join(segment(user_id)?);
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut found = Vec::new();
    for entry in entries {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().is_some_and(|other| other == ext) {
            if let Some(name) = path.file_stem().and_then(|s| s.to_str()) {
                found.push((name.to_owned(), path.clone()));
            }
        }
    }
    Ok(found)
}

pub fn list(root: &Path, user_id: &str) -> Result<Vec<(String, String)>, String> {
    let mut drafts = Vec::new();
    for (key, path) in paths(root, user_id, DRAFT)? {
        // One that cannot be read stays where it is, and does not hold back the others.
        match fs::read_to_string(&path) {
            Ok(value) => drafts.push((key, value)),
            Err(e) => eprintln!("could not read draft {key}: {e}"),
        }
    }
    Ok(drafts)
}

fn read(root: &Path, user_id: &str, id: &str) -> Result<Vec<u8>, String> {
    let path = root.join(segment(user_id)?).join(format!("{}.{FILE}", segment(id)?));
    fs::read(path).map_err(|e| if e.kind() == ErrorKind::NotFound { MISSING.into() } else { e.to_string() })
}

pub fn put(root: &Path, user_id: &str, key: &str, ext: &str, value: impl AsRef<[u8]>) -> Result<(), String> {
    replace(&root.join(segment(user_id)?), &format!("{}.{ext}", segment(key)?), value)
}

/// Written to a temporary file and renamed over the old one, so a crash
/// mid-write leaves the previous file rather than half of the new one.
pub fn replace(dir: &Path, name: &str, value: impl AsRef<[u8]>) -> Result<(), String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{name}.tmp"));
    fs::write(&tmp, value).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(name)).map_err(|e| e.to_string())
}

pub fn remove(root: &Path, user_id: &str, key: &str, ext: &str) -> Result<(), String> {
    let path = root.join(segment(user_id)?).join(format!("{}.{ext}", segment(key)?));
    match fs::remove_file(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::{list, paths, put, read, remove, segment, DRAFT, FILE, MISSING};

    #[test]
    fn one_that_cannot_be_read_does_not_hide_the_others() {
        let root = std::env::temp_dir().join(format!("zk-drafts-unreadable-{}", std::process::id()));
        put(&root, "u1", "edit-k1", DRAFT, "kept").unwrap();
        std::fs::write(root.join("u1/edit-k2.json"), [0xff, 0xfe]).unwrap();
        assert_eq!(list(&root, "u1").unwrap(), [("edit-k1".to_owned(), "kept".to_owned())]);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_draft_is_found_again_until_it_is_removed() {
        let root = std::env::temp_dir().join(format!("zk-drafts-{}", std::process::id()));
        put(&root, "u1", "note-k1", DRAFT, "first").unwrap();
        put(&root, "u1", "note-k1", DRAFT, "second").unwrap();
        put(&root, "u2", "task-t1", DRAFT, "other user").unwrap();

        assert_eq!(list(&root, "u1").unwrap(), vec![("note-k1".to_owned(), "second".to_owned())]);

        remove(&root, "u1", "note-k1", DRAFT).unwrap();
        remove(&root, "u1", "note-k1", DRAFT).unwrap();
        assert!(list(&root, "u1").unwrap().is_empty());
        assert!(list(&root, "nobody").unwrap().is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn a_file_to_upload_is_kept_byte_for_byte_and_is_no_draft() {
        let root = std::env::temp_dir().join(format!("zk-draft-files-{}", std::process::id()));
        let bytes = [0xff, 0x00, 0xfe];
        put(&root, "u1", "local-1", FILE, bytes).unwrap();
        put(&root, "u2", "local-2", FILE, "other user").unwrap();

        assert_eq!(read(&root, "u1", "local-1").unwrap(), bytes);
        assert_eq!(read(&root, "u1", "local-2"), Err(MISSING.to_owned()));
        assert_eq!(paths(&root, "u1", FILE).unwrap().len(), 1);
        assert!(list(&root, "u1").unwrap().is_empty());

        remove(&root, "u1", "local-1", FILE).unwrap();
        assert!(paths(&root, "u1", FILE).unwrap().is_empty());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn plain_names_pass() {
        assert!(segment("k57abc_12-x").is_ok());
        assert!(segment("note-0b6c2f4e-1d7a-4c4b-9a43-5f1f1c2d3e4f").is_ok());
    }

    #[test]
    fn names_that_could_leave_the_directory_are_refused() {
        for name in ["", "..", "../x", "a/b", "a\\b", "a.json"] {
            assert!(segment(name).is_err(), "{name:?} passed");
        }
    }
}
