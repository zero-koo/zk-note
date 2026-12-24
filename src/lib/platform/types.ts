/**
 * PlatformAdapter — the single seam between platform-agnostic React code and
 * OS/browser capabilities. UI components never touch `window.__TAURI__` or
 * platform-specific APIs directly; they go through this interface via
 * `usePlatform()`.
 *
 * The interface carries only what BOTH adapters actually implement today.
 * Future capabilities (window title, menus, global shortcuts,
 * embedded terminal — see ARCHITECTURE §8 and Phase 2/3) are added by the
 * ticket that first consumes them, together with their real implementations.
 */

import type { DraftStorage } from "../drafts/storage";

/**
 * A newer version found on the update channel, plus the action that applies it.
 *
 * Modelled as a handle rather than a plain data object so the adapter doesn't
 * have to stash the in-flight update between two calls.
 */
export interface PendingUpdate {
  /** Semver of the available update, e.g. `"0.1.2"`. */
  version: string;
  /** Release notes from the manifest, when present. */
  notes?: string;
  /** Publish date from the manifest, when present. */
  date?: string;
  /**
   * Download, install, and relaunch into the new version.
   *
   * The running process is replaced, so this normally does not return — treat
   * any code after the await as unreachable. Callers MUST NOT invoke this
   * without user consent: a note editor that restarts mid-edit is interrupted,
   * even though its unsaved edits survive as drafts (ADR-0015).
   */
  installAndRelaunch(): Promise<void>;
}

/** One OAuth sign-in in progress. See {@link PlatformAdapter.beginOAuthFlow}. */
export interface OAuthFlow {
  /** Pass to `signIn(provider, { redirectTo })`. */
  redirectTo: string;
  /**
   * Carry the user through the authorization URL `signIn` handed back and
   * bring the code home, if this platform is the one that has to.
   * `null` means "nothing left for the caller to do" — not "failed".
   * Rejects with {@link OAuthCancelledError} after {@link OAuthFlow.cancel}.
   */
  finish(authorizationUrl: URL): Promise<string | null>;
  /**
   * Give up on this flow: release whatever it holds (the desktop listener's
   * port) and make a pending `finish` reject with {@link OAuthCancelledError}.
   * Safe to call at any point, any number of times, including after `finish`
   * settled.
   */
  cancel(): void;
}

/** A flow ended because someone called {@link OAuthFlow.cancel}, not because it broke. */
export class OAuthCancelledError extends Error {
  constructor() {
    super("Sign-in was cancelled.");
    this.name = "OAuthCancelledError";
  }
}

export interface PlatformAdapter {
  /**
   * Where unsaved edits are kept on this device (issue #31, ADR-0015).
   * - Desktop: one file per draft under the app data directory, through
   *   the app's own commands.
   * - Web: IndexedDB.
   */
  drafts: DraftStorage;

  /** Discriminator — lets call-sites branch without `instanceof`. */
  kind: "tauri" | "web";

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
  beginOAuthFlow(): Promise<OAuthFlow>;

  /**
   * Open a URL in the user's default browser.
   * - Desktop: delegates to the OS via `@tauri-apps/plugin-opener`.
   * - Web: `window.open(url, "_blank", "noopener")`.
   */
  openExternal(url: string): Promise<void>;

  /**
   * Save a file to disk.
   * - Desktop: shows an OS native save-dialog via Tauri plugins.
   * - Web: triggers an anchor-download in the browser.
   */
  saveFile(name: string, data: Blob): Promise<void>;

  /**
   * Ask the update channel whether a newer version exists (ADR-0006).
   * Returns `null` when already up to date.
   *
   * - Desktop: queries the manifest at `plugins.updater.endpoints`.
   * - Web: always `null`. The browser has nothing to self-update, and saying so
   *   here keeps the caller free of platform branches.
   *
   * Rejects only on unexpected errors; routine failures (offline, endpoint
   * unreachable) are the caller's to swallow — see the UX contract below.
   *
   * UX contract:
   *   - Called once per app start, in the foreground. No polling timer.
   *   - On a hit, the UI announces the version and waits for the user to accept
   *     before calling `installAndRelaunch()`. Never auto-apply — a note editor
   *     that restarts mid-edit loses work.
   *   - On failure, log and carry on silently. The next app start retries, so
   *     there is nothing for the user to act on.
   */
  checkForUpdate(): Promise<PendingUpdate | null>;
}
