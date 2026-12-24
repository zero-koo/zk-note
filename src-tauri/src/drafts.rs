//! Unsaved edits kept on disk so closing the app offline does not lose them
//! (issue #31, ADR-0015). One file per draft at
//! `<app data>/drafts/<user id>/<key>.json`; the contents are opaque here.

use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};

use tauri::{AppHandle, Manager};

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
    put(&drafts_dir(&app)?, &user_id, &key, &value)
}

#[tauri::command]
pub fn drafts_remove(app: AppHandle, user_id: String, key: String) -> Result<(), String> {
    remove(&drafts_dir(&app)?, &user_id, &key)
}

fn list(root: &Path, user_id: &str) -> Result<Vec<(String, String)>, String> {
    let dir = root.join(segment(user_id)?);
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(e.to_string()),
    };
    let mut drafts = Vec::new();
    for entry in entries {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().is_some_and(|ext| ext == "json") {
            if let Some(key) = path.file_stem().and_then(|s| s.to_str()) {
                // One that cannot be read stays where it is, and does not hold back the others.
                match fs::read_to_string(&path) {
                    Ok(value) => drafts.push((key.to_owned(), value)),
                    Err(e) => eprintln!("could not read draft {key}: {e}"),
                }
            }
        }
    }
    Ok(drafts)
}

/// Written to a temporary file and renamed over the old one, so a crash
/// mid-write leaves the previous draft rather than half of the new one.
fn put(root: &Path, user_id: &str, key: &str, value: &str) -> Result<(), String> {
    let dir = root.join(segment(user_id)?);
    let key = segment(key)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let tmp = dir.join(format!("{key}.tmp"));
    fs::write(&tmp, value).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join(format!("{key}.json"))).map_err(|e| e.to_string())
}

fn remove(root: &Path, user_id: &str, key: &str) -> Result<(), String> {
    let path = root.join(segment(user_id)?).join(format!("{}.json", segment(key)?));
    match fs::remove_file(path) {
        Err(e) if e.kind() != ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::{list, put, remove, segment};

    #[test]
    fn one_that_cannot_be_read_does_not_hide_the_others() {
        let root = std::env::temp_dir().join(format!("zk-drafts-unreadable-{}", std::process::id()));
        put(&root, "u1", "edit-k1", "kept").unwrap();
        std::fs::write(root.join("u1/edit-k2.json"), [0xff, 0xfe]).unwrap();
        assert_eq!(list(&root, "u1").unwrap(), [("edit-k1".to_owned(), "kept".to_owned())]);
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn a_draft_is_found_again_until_it_is_removed() {
        let root = std::env::temp_dir().join(format!("zk-drafts-{}", std::process::id()));
        put(&root, "u1", "note-k1", "first").unwrap();
        put(&root, "u1", "note-k1", "second").unwrap();
        put(&root, "u2", "task-t1", "other user").unwrap();

        assert_eq!(list(&root, "u1").unwrap(), vec![("note-k1".to_owned(), "second".to_owned())]);

        remove(&root, "u1", "note-k1").unwrap();
        remove(&root, "u1", "note-k1").unwrap();
        assert!(list(&root, "u1").unwrap().is_empty());
        assert!(list(&root, "nobody").unwrap().is_empty());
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
