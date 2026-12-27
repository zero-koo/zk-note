/**
 * PlatformAdapter — the single seam between platform-agnostic React code and
 * OS/browser capabilities. UI components never touch `window.__TAURI__` or
 * platform-specific APIs directly; they go through this interface via
 * `usePlatform()`.
 *
 * The interface carries only what BOTH adapters actually implement today. One
 * that is of no use on the other, as `capture`, is null there.
 * Future capabilities (window title, menus, embedded terminal — see ARCHITECTURE §8 and Phase 2/3) are added by the
 * ticket that first consumes them, together with their real implementations.
 */

import type { Notice } from "../../../convex/dueReminder.ts";
import type { PushTarget } from "../../../convex/webPush.ts";
import type { Theme } from "../appearance.ts";
import type { DraftStorage } from "../drafts/storage.ts";

/**
 * A newer version found on the update channel, plus the action that applies it.
 *
 * Modelled as a handle rather than a plain data object so the adapter doesn't
 * have to stash the in-flight update between two calls.
 */
export interface PendingUpdate {
  /** Semver of the available update, e.g. `"0.1.2"`. A web deployment has none. */
  version?: string;
  /** Release notes from the manifest, when present. */
  notes?: string;
  /** Publish date from the manifest, when present. */
  date?: string;
  /** Get the version onto this device, which can take minutes. On the web it already is. */
  download?: () => Promise<void>;
  /**
   * Install what `download` got and relaunch into it. On the web, reload into it.
   *
   * The running process is replaced, so this normally does not return — treat
   * any code after the await as unreachable. Callers MUST NOT invoke this
   * without user consent: a note editor that restarts mid-edit is interrupted,
   * even though its unsaved edits survive as drafts (ADR-0015).
   */
  installAndRelaunch: () => Promise<void>;
  /** What the button that does so says. */
  installLabel: string;
}

/** One trip to Google and back, to sign in or to connect the calendars (ADR-0049). See {@link PlatformAdapter.beginOAuthFlow}. */
export interface OAuthFlow {
  /** Pass to `signIn(provider, { redirectTo })`. */
  redirectTo: string;
  /**
   * Carry the user through the authorization URL `signIn` handed back and
   * bring the code home, if this platform is the one that has to.
   * `null` means "nothing left for the caller to do" — not "failed".
   * Rejects with {@link OAuthCancelledError} after {@link OAuthFlow.cancel}.
   */
  finish: (authorizationUrl: URL) => Promise<string | null>;
  /**
   * Give up on this flow: release whatever it holds (the desktop listener's
   * port) and make a pending `finish` reject with {@link OAuthCancelledError}.
   * Safe to call at any point, any number of times, including after `finish`
   * settled.
   */
  cancel: () => void;
}

/** A flow ended because someone called {@link OAuthFlow.cancel}, not because it broke. */
export class OAuthCancelledError extends Error {
  constructor() {
    super("Sign-in was cancelled.");
    this.name = "OAuthCancelledError";
  }
}

/**
 * {@link PlatformAdapter.saveFile} was called too long after the 사용자 pressed
 * for the browser to allow it. Called again from a new press, it works.
 */
export class PressExpiredError extends Error {
  constructor() {
    super("The browser takes this only right after a press.");
    this.name = "PressExpiredError";
  }
}

/** Where the page of the 빠른 캡처 window is. Must match `PATH` in src-tauri/src/capture/panel.rs. */
export const CAPTURE_PATH = "/capture";

/** Why a shortcut for every app cannot be had: macOS has it, another app does, or it is none. */
export type ShortcutProblem = "system" | "otherApp" | "unsupported";

export type CaptureTarget = "daily" | "task";

export interface UnsavedCapture {
  text: string;
  to: CaptureTarget;
  /** The words of its first line that are not to be read as a 기한. */
  asTyped: readonly string[];
}

export interface Capture {
  id: string;
  text: string;
  to: CaptureTarget;
  /** The 사용자's day it was written on, whose 데일리 노트 it is for. */
  date: string;
  at: number;
  /** Of a 태스크 whose title said it. */
  dueDate?: string;
  dueTime?: string;
}

/** What was written to go into a 노트 or 태스크, and is not in it yet. */
export interface WaitingCaptures {
  /** Those this page is to put in, oldest first. */
  waiting: (userId: string) => Promise<Capture[]>;
  /** Every one on this device, another tab's too, oldest first. */
  all: (userId: string) => Promise<Capture[]>;
  remove: (userId: string, id: string) => Promise<void>;
  /** When one is saved, or another tab has removed one. */
  onChanged: (listener: () => void) => () => void;
}

/** What the 빠른 캡처 is to show, and whose what is written there from then on is. */
export interface KeptUnsaved {
  /** Null where nobody ever logged in, or it could not be read: it is of whoever is logged in when it is kept. */
  writer: string | null;
  unsaved: UnsavedCapture | null;
}

/**
 * 빠른 캡처 (ADR-0045): a small window over any app, opened by a shortcut. It
 * only keeps what is written on this device. The main window puts that into
 * the 노트 and 태스크, so that one page alone writes them.
 */
export interface QuickCapture extends WaitingCaptures {
  /** From here on what is written while logged out is this 사용자's. */
  waiting: WaitingCaptures["waiting"];

  /** As `src/lib/global-shortcut.ts` writes keys. Null when it is off. */
  shortcut: () => Promise<{ keys: string | null; problem: ShortcutProblem | null }>;
  /** Null turns it off. With a problem, the one before stays. */
  setShortcut: (keys: string | null) => Promise<ShortcutProblem | null>;
  /** Pressing it does nothing until it is resumed. */
  pauseShortcut: () => Promise<void>;
  resumeShortcut: () => Promise<void>;

  /** For the window itself. What this 사용자 wrote there and has not saved, with where the last one went. */
  unsaved: () => Promise<KeptUnsaved>;
  /** `writer` as `unsaved` last said: another 사용자 may have logged in since, whose this is not. */
  keepUnsaved: (writer: KeptUnsaved["writer"], unsaved: UnsavedCapture) => Promise<void>;
  /** Closes the window once `capture` is on this device, and leaves no text in `unsaved`. */
  save: (writer: KeptUnsaved["writer"], capture: Capture) => Promise<void>;
  close: () => Promise<void>;
  onOpened: (listener: () => void) => () => void;
  /** Another 사용자 logged in, whose `unsaved` is another. */
  onOwnerChanged: (listener: () => void) => () => void;
}

export type NoticePermission =
  | "granted"
  /** Not asked yet, or the question was closed without an answer. */
  | "notAsked"
  | "denied"
  /** Only the installed app may ask, as on an iPhone. */
  | "notInstalled"
  | "unsupported";

interface AnyNotices {
  permission: () => Promise<NoticePermission>;
  /** Asks the 사용자 where it has to. Call it in the press itself, before anything is awaited. */
  ask: () => Promise<NoticePermission>;
  /** Tells of a notice pressed, one that opened the app too, and of which 태스크 if it told of one. */
  onOpened: (listener: (taskId?: string) => void) => () => void;
}

/** The server pushes them, so the app need not run. */
export interface PushedNotices extends AnyNotices {
  by: "server";
  /** Where this browser is reached by the holder of `serverKey`. Rejects when its push service does not answer. */
  subscribe: (serverKey: string) => Promise<PushTarget>;
  /** The browser may drop a subscription on its own, as when notices are blocked. */
  isSubscribed: () => Promise<boolean>;
  /** From here on this browser takes none. Resolves to the address it had. */
  unsubscribe: () => Promise<string | null>;
}

/** The app shows them itself, while it runs. */
export interface OwnNotices extends AnyNotices {
  by: "app";
  show: (notice: Notice) => Promise<void>;
}

/** What the OS shows over other apps (ADR-0048). */
export type Notices = PushedNotices | OwnNotices;

export interface PlatformAdapter {
  /** Null in the desktop app but on a Mac. */
  notices: Notices | null;

  /** Null but in the desktop app on a Mac. */
  capture: QuickCapture | null;

  /**
   * Where unsaved edits, and files not uploaded yet, are kept on this device (issue #31, ADR-0015, ADR-0026).
   * - Desktop: one file per draft under the app data directory, through
   *   the app's own commands.
   * - Web: IndexedDB.
   */
  drafts: DraftStorage;

  /** Discriminator — lets call-sites branch without `instanceof`. */
  kind: "tauri" | "web";

  /** Whether the app can be installed from here: from the browser, but not from the desktop app. */
  isInstallable: boolean;

  /**
   * Prepare an OAuth sign-in on this platform (ADR-0004, ADR-0007, ADR-0009).
   *
   * ADR-0004 found that web and desktop diverge in exactly two places — where
   * the browser comes back to, and who picks up `?code=` there — and both are
   * behind the {@link OAuthFlow} this returns. It is two-phase because the
   * first answer is needed *before* `signIn`: the return address goes into
   * `signIn`'s `redirectTo`, and on desktop that address is a port that does
   * not exist until a listener is opened.
   *
   * - **Web**: `redirectTo` is the app's own `/auth/callback`; `finish`
   *   resolves `null` because `signIn` has already navigated the tab and
   *   `ConvexAuthProvider` redeems `?code=` on the next load.
   * - **Desktop**: opens a loopback listener in Rust; `redirectTo` is
   *   `http://127.0.0.1:<port>/callback`; `finish` opens the system browser
   *   (never the WebView — Google refuses WKWebView with
   *   `disallowed_useragent`) and resolves with the code the listener
   *   received, so the caller can redeem it with `signIn(undefined, { code })`.
   */
  beginOAuthFlow: () => Promise<OAuthFlow>;

  /**
   * Open a URL in the user's default browser.
   * - Desktop: delegates to the OS via `@tauri-apps/plugin-opener`.
   * - Web: `window.open(url, "_blank", "noopener")`.
   */
  openExternal: (url: string) => Promise<void>;

  /**
   * Save a file to disk. Resolves too when the 사용자 closes the dialog or sheet.
   * - Desktop: shows an OS native save-dialog via Tauri plugins.
   * - Web: triggers an anchor-download in the browser.
   * - Web on iPhone and iPad: opens the share sheet, which can save to Files.
   *   Rejects with {@link PressExpiredError} when the press was too long ago.
   */
  saveFile: (name: string, data: Blob) => Promise<void>;

  /**
   * Have what is around the page in `theme` too (ADR-0037).
   * - Desktop: the window's title bar, from the next start on before the page is there.
   * - Web: the browser's bar or the phone's status bar.
   */
  setFrameTheme: (theme: Theme) => Promise<void>;

  /**
   * Has the app wait for `save` before it quits, though not for long, until the returned function is called.
   * - Desktop: the app menu, and but on a Mac the window's close button, which end the app without a word to the page.
   * - Web: nothing. The page hears of it itself (`beforeunload`).
   */
  onQuit: (save: () => Promise<void>) => () => void;

  /**
   * Look for newer versions until the returned function is called, telling `onFound` of each.
   *
   * - Desktop: asks the manifest at `plugins.updater.endpoints` now, every hour, and as the 사용자 comes back (ADR-0006).
   * - Web: a deployment, through the service worker, which this registers (ADR-0031).
   *
   * Never apply one before the 사용자 accepts it. Failures are logged and
   * nothing more: the next start tries again, and the 사용자 can do nothing.
   */
  watchForUpdate: (onFound: (update: PendingUpdate) => void) => () => void;
}
