/**
 * Web / PWA adapter — uses standard browser APIs only, no Tauri dependencies.
 * Imported lazily by `index.tsx` when `window.__TAURI__` is absent.
 */

import type { OAuthFlow, PlatformAdapter } from "./types";
import { createWebDraftStorage } from "./web-drafts";

/** Where the deployment sends the browser back to after Google (routes/auth/callback.tsx). */
export const WEB_RETURN_TO = "/auth/callback";

export function createWebAdapter(): PlatformAdapter {
  return {
    kind: "web",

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
        cancel(): void {},
      };
    },

    /**
     * Trigger a file download using a temporary anchor element.
     * Creates an object URL, clicks the link, then immediately revokes to
     * avoid holding the Blob in memory beyond the download initiation.
     */
    async saveFile(name: string, data: Blob): Promise<void> {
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
     * The browser has nothing to self-update — the page is always whatever the
     * server last served. Answering `null` (rather than omitting the method or
     * throwing) is what keeps `UpdatePrompt` free of platform branches: it asks
     * every platform the same question and simply gets "no" here.
     */
    async checkForUpdate(): Promise<null> {
      return null;
    },
  };
}
