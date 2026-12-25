//! The shortcut that works in every app, through Carbon's hot keys: the one way that needs no 손쉬운 사용 permission.
//!
//! macOS says little of who else has a shortcut. Its own (System Settings › Keyboard) can be listed. Another app's can
//! be found only when that app asked to be the only one. One that did not hears the press along with us.

use std::ffi::c_void;
use std::ptr::null_mut;

use objc2::rc::Retained;
use objc2_foundation::{ns_string, NSArray, NSDictionary, NSNumber, NSString};
use serde::Serialize;

const COMMAND: u32 = 1 << 8;
const SHIFT: u32 = 1 << 9;
const OPTION: u32 = 1 << 11;
const CONTROL: u32 = 1 << 12;
/// 🌐. The system's list has it on every F key, pressed or not.
const FN: u32 = 1 << 17;

/// By `KeyboardEvent.code`, which is the place of a key whatever the keyboard writes with it.
#[rustfmt::skip]
const KEYS: &[(&str, u32)] = &[
    ("KeyA", 0), ("KeyS", 1), ("KeyD", 2), ("KeyF", 3), ("KeyH", 4), ("KeyG", 5), ("KeyZ", 6), ("KeyX", 7), ("KeyC", 8),
    ("KeyV", 9), ("KeyB", 11), ("KeyQ", 12), ("KeyW", 13), ("KeyE", 14), ("KeyR", 15), ("KeyY", 16), ("KeyT", 17),
    ("KeyO", 31), ("KeyU", 32), ("KeyI", 34), ("KeyP", 35), ("KeyL", 37), ("KeyJ", 38), ("KeyK", 40), ("KeyN", 45),
    ("KeyM", 46), ("Digit1", 18), ("Digit2", 19), ("Digit3", 20), ("Digit4", 21), ("Digit5", 23), ("Digit6", 22),
    ("Digit7", 26), ("Digit8", 28), ("Digit9", 25), ("Digit0", 29), ("Equal", 24), ("Minus", 27), ("BracketRight", 30),
    ("BracketLeft", 33), ("Quote", 39), ("Semicolon", 41), ("Backslash", 42), ("Comma", 43), ("Slash", 44),
    ("Period", 47), ("Backquote", 50), ("Space", 49), ("F1", 122), ("F2", 120), ("F3", 99), ("F4", 118), ("F5", 96),
    ("F6", 97), ("F7", 98), ("F8", 100), ("F9", 101), ("F10", 109), ("F11", 103), ("F12", 111), ("F13", 105),
    ("F14", 107), ("F15", 113), ("F16", 106), ("F17", 64), ("F18", 79), ("F19", 80), ("F20", 90),
];

/// Why a shortcut cannot be had. Must match `ShortcutProblem` in src/lib/platform/types.ts.
#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Problem {
    /// macOS does something else with it.
    System,
    OtherApp,
    /// It has no key that can be one, or macOS refused it.
    Unsupported,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Keys {
    code: u32,
    modifiers: u32,
}

impl Keys {
    /// Of "Ctrl-Alt-KeyN", as src/lib/global-shortcut.ts writes them.
    pub fn parse(text: &str) -> Option<Self> {
        let mut parts: Vec<&str> = text.split('-').collect();
        let key = parts.pop()?;
        let &(_, code) = KEYS.iter().find(|(name, _)| *name == key)?;
        let mut modifiers = 0;
        for part in parts {
            modifiers |= match part {
                "Ctrl" => CONTROL,
                "Alt" => OPTION,
                "Shift" => SHIFT,
                "Meta" => COMMAND,
                _ => return None,
            };
        }
        let is_f_key = key.starts_with('F');
        (is_f_key || modifiers & !SHIFT != 0).then_some(Self { code, modifiers })
    }

    fn is_same_press(self, code: u32, modifiers: u32) -> bool {
        let is_f_key = KEYS.iter().any(|(name, other)| *other == self.code && name.starts_with('F'));
        self.code == code && self.modifiers == if is_f_key { modifiers & !FN } else { modifiers }
    }
}

type Handler = extern "C" fn(*mut c_void, *mut c_void, *mut c_void) -> i32;

#[repr(C)]
struct EventHotKeyId {
    signature: u32,
    id: u32,
}

#[repr(C)]
struct EventTypeSpec {
    class: u32,
    kind: u32,
}

#[link(name = "Carbon", kind = "framework")]
extern "C" {
    fn GetApplicationEventTarget() -> *mut c_void;
    fn InstallEventHandler(
        target: *mut c_void,
        handler: Handler,
        count: usize,
        types: *const EventTypeSpec,
        data: *mut c_void,
        out: *mut *mut c_void,
    ) -> i32;
    fn RegisterEventHotKey(
        code: u32,
        modifiers: u32,
        id: EventHotKeyId,
        target: *mut c_void,
        options: u32,
        out: *mut *mut c_void,
    ) -> i32;
    fn UnregisterEventHotKey(hot_key: *mut c_void) -> i32;
    fn CopySymbolicHotKeys(out: *mut *mut c_void) -> i32;
}

const HOT_KEY_PRESSED: EventTypeSpec = EventTypeSpec { class: u32::from_be_bytes(*b"keyb"), kind: 5 };
const EXCLUSIVE: u32 = 1;
/// `eventHotKeyExistsErr`.
const EXISTS: i32 = -9878;

/// Has `on_press` called for as long as the app runs, on the main thread. There is one shortcut, so it says not which.
pub fn listen(on_press: Box<dyn Fn()>) -> Result<(), i32> {
    extern "C" fn pressed(_: *mut c_void, _: *mut c_void, data: *mut c_void) -> i32 {
        // SAFETY: `data` is the box leaked below.
        let on_press = unsafe { &*data.cast::<Box<dyn Fn()>>() };
        on_press();
        0
    }
    let data = Box::into_raw(Box::new(on_press)).cast();
    // SAFETY: Called on the main thread. The handler and its data are never let go of.
    let status = unsafe {
        InstallEventHandler(GetApplicationEventTarget(), pressed, 1, &HOT_KEY_PRESSED, data, null_mut())
    };
    if status == 0 {
        Ok(())
    } else {
        Err(status)
    }
}

/// A shortcut in force until this is dropped, which like all here is for the main thread.
pub struct HotKey(*mut c_void);

impl HotKey {
    pub fn new(keys: Keys) -> Result<Self, Problem> {
        Self::register(keys, 0)
    }

    fn register(keys: Keys, options: u32) -> Result<Self, Problem> {
        let mut hot_key = null_mut();
        let id = EventHotKeyId { signature: u32::from_be_bytes(*b"zknt"), id: 1 };
        // SAFETY: Called on the main thread, with an `out` that outlives the call.
        let status = unsafe {
            RegisterEventHotKey(keys.code, keys.modifiers, id, GetApplicationEventTarget(), options, &mut hot_key)
        };
        if status == 0 {
            Ok(Self(hot_key))
        } else {
            Err(if status == EXISTS { Problem::OtherApp } else { Problem::Unsupported })
        }
    }
}

impl Drop for HotKey {
    fn drop(&mut self) {
        // SAFETY: `register` made it, and nothing else lets go of it.
        unsafe { UnregisterEventHotKey(self.0) };
    }
}

/// Who has `keys` already, as far as macOS tells. Not to be asked while this app has them itself.
pub fn taken_by(keys: Keys) -> Option<Problem> {
    if system_hot_keys().iter().any(|&(code, modifiers)| keys.is_same_press(code, modifiers)) {
        return Some(Problem::System);
    }
    // Asked for as the only one just to see: kept like that, it would silence an app that shares its own.
    HotKey::register(keys, EXCLUSIVE).err()
}

/// The code and modifiers of each shortcut of macOS that is on.
fn system_hot_keys() -> Vec<(u32, u32)> {
    let mut list = null_mut();
    // SAFETY: It answers with an array this has to release, which `Retained` does. A CFArray of CFDictionary is an
    // NSArray of NSDictionary, and a CFBoolean an NSNumber.
    let list = unsafe {
        if CopySymbolicHotKeys(&mut list) != 0 {
            return Vec::new();
        }
        Retained::from_raw(list.cast::<NSArray<NSDictionary<NSString, NSNumber>>>())
    };
    let Some(list) = list else { return Vec::new() };
    let read = |hot_key: Retained<NSDictionary<NSString, NSNumber>>| {
        let is_on = hot_key.objectForKey(ns_string!("kHISymbolicHotKeyEnabled"))?.boolValue();
        let code = hot_key.objectForKey(ns_string!("kHISymbolicHotKeyCode"))?.unsignedIntValue();
        let modifiers = hot_key.objectForKey(ns_string!("kHISymbolicHotKeyModifiers"))?.unsignedIntValue();
        is_on.then_some((code, modifiers))
    };
    list.iter().filter_map(read).collect()
}

#[cfg(test)]
mod tests {
    use super::{Keys, COMMAND, CONTROL, FN, KEYS, OPTION, SHIFT};

    #[test]
    fn reads_what_the_page_writes() {
        assert_eq!(Keys::parse("Ctrl-Alt-KeyN"), Some(Keys { code: 45, modifiers: CONTROL | OPTION }));
        assert_eq!(Keys::parse("Shift-Meta-Space"), Some(Keys { code: 49, modifiers: SHIFT | COMMAND }));
        assert_eq!(Keys::parse("F19"), Some(Keys { code: 80, modifiers: 0 }));
    }

    #[test]
    fn refuses_what_would_take_a_key_from_typing() {
        for text in ["", "KeyN", "Shift-KeyN", "Ctrl", "Ctrl-Enter", "Hyper-KeyN"] {
            assert_eq!(Keys::parse(text), None, "{text:?} passed");
        }
    }

    #[test]
    fn has_each_key_once() {
        for (i, (name, code)) in KEYS.iter().enumerate() {
            assert!(KEYS[i + 1..].iter().all(|other| other.0 != *name && other.1 != *code), "{name}");
        }
    }

    #[test]
    fn an_f_key_is_the_same_however_the_system_lists_it() {
        let f5 = Keys::parse("Meta-F5").unwrap();
        assert!(f5.is_same_press(96, COMMAND | FN));
        // 🌐⌃N is another press than ⌃N.
        assert!(!Keys::parse("Ctrl-KeyN").unwrap().is_same_press(45, CONTROL | FN));
    }
}
