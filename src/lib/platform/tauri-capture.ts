/** 빠른 캡처 through the app's own commands (src-tauri/src/capture). The window's need of `core:event:default` is in capabilities/capture.json. */

import { call, on } from "./tauri-app.ts";
import type { Capture, QuickCapture, UnsavedCapture } from "./types.ts";

/** These must match those of the same names in src-tauri/src/capture/mod.rs. */
export const OPENED_EVENT = "capture-opened";
export const SAVED_EVENT = "capture-saved";
export const OWNER_EVENT = "capture-owner";

const isTarget = (to: unknown) => to === "daily" || to === "task";

/** Null for one this version cannot read, which stays where it is. */
function parseCapture(id: string, value: string): Capture | null {
  try {
    const raw = JSON.parse(value) as Partial<Capture>;
    const isWhole = typeof raw.text === "string" && isTarget(raw.to) && typeof raw.date === "string";
    if (isWhole && typeof raw.at === "number") {
      return { ...(raw as Capture), id };
    }
  } catch {
    // Told of below.
  }
  console.error("읽을 수 없는 빠른 캡처를 그대로 둡니다:", id);
  return null;
}

export const tauriCapture: QuickCapture = {
  shortcut: () => call("capture_shortcut"),
  setShortcut: (keys) => call("capture_set_shortcut", { keys }),
  pauseShortcut: () => call("capture_pause_shortcut"),
  resumeShortcut: () => call("capture_resume_shortcut"),

  async waiting(userId) {
    const rows = await call<[id: string, value: string][]>("captures_waiting", { userId });
    return rows.flatMap(([id, value]) => parseCapture(id, value) ?? []).sort((a, b) => a.at - b.at);
  },
  remove: (userId, id) => call("captures_remove", { userId, id }),
  onSaved: (listener) => on(SAVED_EVENT, listener),

  async unsaved() {
    const unsaved = await call<Partial<UnsavedCapture> | null>("capture_unsaved");
    return unsaved && typeof unsaved.text === "string" && isTarget(unsaved.to) ? (unsaved as UnsavedCapture) : null;
  },
  keepUnsaved: (unsaved) => call("capture_keep_unsaved", { unsaved }),
  save: ({ id, ...capture }) => call("capture_save", { id, value: JSON.stringify(capture) }),
  close: () => call("capture_close"),
  onOpened: (listener) => on(OPENED_EVENT, listener),
  onOwnerChanged: (listener) => on(OWNER_EVENT, listener),
};
