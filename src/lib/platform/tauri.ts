/**
 * Tauri desktop adapter — delegates OS-level operations to Tauri plugins.
 * Imported lazily by `index.ts` only when running inside a Tauri WebView
 * (see `isTauri()` there for the markers that decide this).
 *
 * CAPABILITY NOTICE: Each Tauri plugin call below requires the corresponding
 * capability to be granted in `src-tauri/capabilities/default.json` (and the matching
 * Rust plugin registered in `src-tauri/src/lib.rs`). Missing capabilities
 * will cause a runtime error rather than a TypeScript error. See Tauri docs:
 * https://v2.tauri.app/security/capabilities/
 *
 * Required plugins:
 *   - `@tauri-apps/plugin-opener`  → capability: `opener:default`
 *   - `@tauri-apps/plugin-dialog`  → capability: `dialog:allow-save`
 *   - `@tauri-apps/plugin-fs`      → capability: `fs:allow-write-file`
 *   - `@tauri-apps/plugin-updater` → capability: `updater:default`
 *   - `@tauri-apps/plugin-process` → capability: `process:default`
 */

import type { DraftFiles, DraftStorage } from "../drafts/storage.ts";
import { IS_APPLE } from "../keyboard.ts";
import { noop } from "../noop.ts";
import { tauriCapture } from "./tauri-capture.ts";
import { tauriNotices } from "./tauri-notices.ts";
import { CAPTURE_PATH, OAuthCancelledError, type OAuthFlow, type PlatformAdapter } from "./types.ts";

/** Must match `LOOPBACK_EVENT` in src-tauri/src/lib.rs. */
export const LOOPBACK_EVENT = "oauth-loopback";

/** Must match `QUIT_EVENT` in src-tauri/src/quit.rs. */
export const QUIT_EVENT = "quit-asked";

/**
 * Payload of {@link LOOPBACK_EVENT} — the serde shape of `LoopbackEvent` in
 * src-tauri/src/lib.rs.
 */
export type LoopbackEvent =
  | { kind: "code"; port: number; code: string }
  | { kind: "failed"; port: number; reason: string }
  | { kind: "timedOut"; port: number }
  | { kind: "cancelled"; port: number };

/** Asked for this often. Before macOS 14 WebKit stops the page of a window that does not show, so coming back asks too. */
const LOOK_EVERY_MS = 60 * 60 * 1000;
/** Going back and forth between windows does not ask each time. */
const LOOK_AGAIN_MS = 10 * 60 * 1000;
/** The plugin sets no limit of its own, and a request that hangs would never let the next one go. */
const LOOK_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * The return address the deployment's redirect whitelist accepts for desktop
 * (convex/authRedirect.ts). The literal IP, not `localhost`: the Rust listener
 * binds IPv4 only, and a name could resolve to `::1` first (RFC 8252 §8.3).
 */
export function loopbackRedirect(port: number): string {
  return `http://127.0.0.1:${port}/callback`;
}

function describeFailure(event: Extract<LoopbackEvent, { kind: "failed" | "timedOut" }>): string {
  return event.kind === "timedOut"
    ? "브라우저에서 끝나지 않아 기다리기를 멈췄습니다. 다시 시도하세요."
    : `브라우저가 답 없이 돌아왔습니다 (${event.reason}).`;
}

/**
 * Drafts as files under the app data directory (ADR-0015), through the app's
 * own commands in src-tauri/src/drafts.rs. App commands need no capability.
 */
function tauriDraftStorage(): DraftStorage {
  const call = async <T>(command: string, args: Record<string, string>) => {
    const { invoke } = await import("@tauri-apps/api/core");
    return invoke<T>(command, args);
  };
  return {
    list: (userId) => call<[string, string][]>("drafts_list", { userId }),
    put: (userId, key, value) => call<void>("drafts_put", { userId, key, value }),
    remove: (userId, key) => call<void>("drafts_remove", { userId, key }),
    files: tauriDraftFiles(call),
  };
}

/** Must match `MISSING` in src-tauri/src/drafts.rs. */
const MISSING_FILE = "missing";

function tauriDraftFiles(call: <T>(command: string, args: Record<string, string>) => Promise<T>): DraftFiles {
  return {
    ids: (userId) => call<string[]>("draft_files_ids", { userId }),
    async put(userId, id, file) {
      const { invoke } = await import("@tauri-apps/api/core");
      const headers = { "user-id": userId, "file-id": id };
      await invoke("draft_file_put", new Uint8Array(await file.arrayBuffer()), { headers });
    },
    read: (userId, id) =>
      call<ArrayBuffer>("draft_file_read", { userId, id }).then(
        (bytes) => new Blob([bytes]),
        (error: unknown): Blob | undefined => {
          if (error === MISSING_FILE) {
            return undefined;
          }
          throw error;
        },
      ),
    remove: (userId, id) => call<void>("draft_file_remove", { userId, id }),
  };
}

const quitSavers = new Set<() => Promise<void>>();

/** Has Rust ask this page before the app quits, for as long as the page is there (src-tauri/src/quit.rs). */
async function listenForQuit(): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  const { listen } = await import("@tauri-apps/api/event");
  await listen(QUIT_EVENT, async () => {
    for (const saved of await Promise.allSettled([...quitSavers].map((save) => save()))) {
      if (saved.status === "rejected") {
        console.error("끄기 전에 저장하지 못했습니다:", saved.reason);
      }
    }
    await invoke("quit_now");
  });
  await invoke("listen_for_quit");
}

/**
 * The adapter once Rust knows to ask before it quits. Until then it ends the app at once, so there must be nothing to type in.
 * If it cannot be told, the app opens all the same and ends unasked.
 */
export async function openTauriAdapter(): Promise<PlatformAdapter> {
  // Rust asks one page. That of the 빠른 캡처 window has all it holds on disk.
  if (globalThis.location.pathname === CAPTURE_PATH) {
    return createTauriAdapter();
  }
  await listenForQuit().catch((error: unknown) => console.error("앱이 꺼지는 것을 들을 수 없습니다:", error));
  return createTauriAdapter();
}

/** The app opens with `openTauriAdapter`: without it nothing calls what `onQuit` is given. */
export function createTauriAdapter(): PlatformAdapter {
  return {
    kind: "tauri",

    isInstallable: false,

    capture: IS_APPLE ? tauriCapture : null,

    notices: IS_APPLE ? tauriNotices : null,

    drafts: tauriDraftStorage(),

    /**
     * Open a URL in the OS default browser.
     * CAPABILITY: `opener:default` must be in the app's capability list.
     */
    async openExternal(url: string): Promise<void> {
      // NOTE: Requires `@tauri-apps/plugin-opener` to be registered in Rust.
      const { openUrl } = await import("@tauri-apps/plugin-opener");
      await openUrl(url);
    },

    /**
     * Desktop sign-in through a loopback listener (ADR-0004, ADR-0009).
     *
     * 1. Rust opens `127.0.0.1:<port>` (`start_oauth_listener`) and we
     *    subscribe to its result *before* anything can produce one.
     * 2. The caller passes `redirectTo` to `signIn`. `signIn` then tries to
     *    navigate this WebView to Google itself; the navigation guard in
     *    `src-tauri/src/navigation_guard.rs` refuses that, so the window stays
     *    put (ADR-0007's first trap).
     * 3. `finish` opens the authorization URL in the *system* browser and waits
     *    for the listener's event. Rust closes the socket before emitting, and
     *    brings the window forward when a code arrives.
     *
     * The WebView never talks to the listener over HTTP — the result arrives
     * as a Tauri event — so the CSP keeps `http:` closed.
     *
     * CAPABILITIES: app commands need no grant; `core:default` covers event
     * listening; `opener:default` covers `openUrl` for https.
     */
    async beginOAuthFlow(): Promise<OAuthFlow> {
      const { invoke } = await import("@tauri-apps/api/core");
      const { listen } = await import("@tauri-apps/api/event");

      const port = await invoke<number>("start_oauth_listener");

      let settle!: { resolve: (code: string) => void; reject: (err: Error) => void };
      const outcome = new Promise<string>((resolve, reject) => {
        settle = { resolve, reject };
      });
      // `cancel` can reject before anyone awaits `finish`; that must not
      // surface as an unhandled rejection.
      outcome.catch(noop);

      let unlisten: (() => void) | null = await listen<LoopbackEvent>(LOOPBACK_EVENT, (event) => {
        const result = event.payload;
        // A replaced flow's listener reports too (as cancelled); not ours.
        if (result.port !== port) {
          return;
        }
        release();
        if (result.kind === "code") {
          settle.resolve(result.code);
        } else if (result.kind === "cancelled") {
          settle.reject(new OAuthCancelledError());
        } else {
          settle.reject(new Error(describeFailure(result)));
        }
      });

      function release(): void {
        unlisten?.();
        unlisten = null;
      }

      return {
        redirectTo: loopbackRedirect(port),

        async finish(authorizationUrl: URL): Promise<string> {
          const { openUrl } = await import("@tauri-apps/plugin-opener");
          await openUrl(authorizationUrl.toString());
          return await outcome;
        },

        cancel(): void {
          if (unlisten === null) {
            return; // already settled
          }
          release();
          settle.reject(new OAuthCancelledError());
          void invoke("cancel_oauth_listener", { port }).catch(noop);
        },
      };
    },

    /**
     * Show an OS native save-file dialog and write the Blob to the chosen path.
     * CAPABILITIES: `dialog:allow-save` + `fs:allow-write-file`. No fs scope
     * is granted: `save` lets the app write the one path the 사용자 chose.
     */
    async saveFile(name: string, data: Blob): Promise<void> {
      // NOTE: Requires `@tauri-apps/plugin-dialog` and `@tauri-apps/plugin-fs`.
      const { save } = await import("@tauri-apps/plugin-dialog");
      const { writeFile } = await import("@tauri-apps/plugin-fs");

      const filePath = await save({
        defaultPath: name,
      });

      if (filePath === null) {
        // User cancelled the dialog — treat as a no-op.
        return;
      }

      const buffer = await data.arrayBuffer();
      await writeFile(filePath, new Uint8Array(buffer));
    },

    /** An app command, so no capability is needed (src-tauri/src/theme.rs). */
    async setFrameTheme(theme): Promise<void> {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("set_theme", { theme: theme === "system" ? null : theme });
    },

    onQuit(save) {
      quitSavers.add(save);
      return () => quitSavers.delete(save);
    },

    /**
     * Ask the update channel for a newer version while the app runs (ADR-0006).
     * CAPABILITIES: `updater:default` (check/download) + `process:default`
     * (relaunch). Both are granted in `src-tauri/capabilities/default.json`.
     *
     * The endpoint and public key live in `tauri.conf.json` under
     * `plugins.updater` — this call carries no configuration of its own.
     */
    watchForUpdate(onFound) {
      const watching = new AbortController();
      const { signal } = watching;
      let lookedAt = 0;
      const look = async () => {
        lookedAt = Date.now();
        const { check } = await import("@tauri-apps/plugin-updater");
        const update = await check({ timeout: LOOK_TIMEOUT_MS });
        if (update === null || signal.aborted) {
          return;
        }
        onFound({
          version: update.version,
          notes: update.body,
          date: update.date,
          installLabel: "지금 설치",
          download: () => update.download(undefined, { timeout: DOWNLOAD_TIMEOUT_MS }),
          async installAndRelaunch(): Promise<void> {
            await update.install();
            const { relaunch } = await import("@tauri-apps/plugin-process");
            await relaunch();
          },
        });
      };
      const tryLook = () => void look().catch((error: unknown) => console.warn("업데이트 확인 실패:", error));
      tryLook();
      const timer = setInterval(tryLook, LOOK_EVERY_MS);
      signal.addEventListener("abort", () => clearInterval(timer));
      const comeBack = () => {
        if (document.visibilityState === "visible" && Date.now() - lookedAt >= LOOK_AGAIN_MS) {
          tryLook();
        }
      };
      window.addEventListener("focus", comeBack, { signal });
      document.addEventListener("visibilitychange", comeBack, { signal });
      return () => watching.abort();
    },
  };
}
