/**
 * Web / PWA adapter — uses standard browser APIs only, no Tauri dependencies.
 * Imported lazily by `index.tsx` when `window.__TAURI__` is absent.
 */

import { isIos } from "../ios.ts";
import { noop } from "../noop.ts";
import { CANVAS } from "../startup-images.ts";
import { watchServiceWorker } from "./service-worker.ts";
import { androidCapture } from "./trial-android-capture.ts";
import { type OAuthFlow, type PlatformAdapter, PressExpiredError } from "./types.ts";
import { createWebDraftStorage } from "./web-drafts.ts";
import { webNotices } from "./web-notices.ts";

/** Where the deployment sends the browser back to after Google (routes/auth/callback.tsx). */
export const WEB_RETURN_TO = "/auth/callback";

export function createWebAdapter(): PlatformAdapter {
  return {
    kind: "web",

    isInstallable: true,

    capture: androidCapture,

    notices: webNotices,

    drafts: createWebDraftStorage(),

    /** Open a URL in a new browser tab without opener access. */
    async openExternal(url: string): Promise<void> {
      window.open(url, "_blank", "noopener");
    },

    /**
     * The browser's whole side of ADR-0004's two-way split.
     *
     * `redirectTo` is relative on purpose: Convex Auth resolves a leading-slash
     * path against the deployment's `SITE_URL`, so it works unchanged across
     * local dev and any deployed origin and cannot point off-site.
     *
     * `finish` has nothing to do: `signIn` already pointed this tab at Google,
     * and the code returns as `?code=` on the next load, where
     * `ConvexAuthProvider` consumes it before the app renders. Doing anything
     * with the URL here would open a *second* copy of the login screen.
     */
    async beginOAuthFlow(): Promise<OAuthFlow> {
      return {
        redirectTo: WEB_RETURN_TO,
        async finish(): Promise<null> {
          return null;
        },
        cancel: noop,
      };
    },

    /**
     * Trigger a file download using a temporary anchor element.
     * Creates an object URL, clicks the link, then immediately revokes to
     * avoid holding the Blob in memory beyond the download initiation.
     */
    async saveFile(name: string, data: Blob): Promise<void> {
      // There a download opens as a preview over the whole app.
      const file = new File([data], name, { type: data.type });
      if (isIos() && navigator.canShare?.({ files: [file] })) {
        return share(file);
      }

      const url = URL.createObjectURL(data);
      try {
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = name;
        // Append to body so Firefox triggers the download correctly.
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
      } finally {
        // Revoke async to give the browser time to start the download.
        setTimeout(() => URL.revokeObjectURL(url), 100);
      }
    },

    /**
     * The first `theme-color` that fits counts, so the chosen one stands before those of the device (routes/__root.tsx).
     * It is turned off but never taken out: React may have taken the one of the script in <head> for its own.
     */
    async setFrameTheme(theme): Promise<void> {
      let meta = document.querySelector<HTMLMetaElement>("meta[data-chosen-theme]");
      if (meta === null) {
        meta = document.createElement("meta");
        meta.name = "theme-color";
        meta.dataset.chosenTheme = "";
        document.head.prepend(meta);
      }
      meta.media = theme === "system" ? "not all" : "all";
      if (theme !== "system") {
        meta.content = CANVAS[theme];
      }
    },

    onQuit: () => noop,

    // The dev server has no /sw.js, and its files must not be kept.
    watchForUpdate: (onFound) => (import.meta.env.PROD ? watchServiceWorker(onFound) : noop),
  };
}

async function share(file: File): Promise<void> {
  try {
    // A title or text would be saved as a file of its own.
    await navigator.share({ files: [file] });
  } catch (error) {
    const name = error instanceof DOMException ? error.name : "";
    if (name === "AbortError") {
      return;
    }
    throw name === "NotAllowedError" ? new PressExpiredError() : error;
  }
}
