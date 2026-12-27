/**
 * Convex client bootstrap.
 *
 * Reads the deployment URL from `VITE_CONVEX_URL` (inlined by Vite at build
 * time, so the packaged desktop build carries it too). When the URL is
 * missing or malformed the provider renders a visible diagnostic instead of
 * mounting the app — the app must never die silently without a backend
 * (issue #1 AC #5).
 *
 * AUTH (ADR-0007): this mounts `ConvexAuthProvider`, which wraps Convex's own
 * `ConvexProviderWithAuth` and additionally owns the token lifecycle — it
 * stores the access/refresh token pair in `localStorage` (login-copy.ts has a
 * second copy of it in a browser), renews it before it
 * expires, and consumes the `?code=` the OAuth redirect leaves in the URL on
 * the load right after sign-in. Downgrading this back to the plain
 * `ConvexProvider` would leave `ctx.auth.getUserIdentity()` null forever and
 * every wrapped backend function refusing.
 *
 * It provides state, not a gate. Deciding what to render for a signed-out
 * 사용자 belongs to `<AuthGate>`; this file's only failure mode is still the
 * missing/invalid deployment URL.
 */

import { ConvexAuthProvider, type TokenStorage } from "@convex-dev/auth/react";
import type { ConvexReactClient } from "convex/react";
import type { ReactElement, ReactNode } from "react";
import { loginStorage } from "./login-copy.ts";
import { isTauri } from "./platform/index.tsx";
import { createWebSocketForScreen, reconnectOnReturn } from "./return-to-screen.ts";
import { SessionClient } from "./session-client.ts";
import { finishSignOut, followSignOut } from "./sign-out.ts";

/**
 * Module-level singleton — one WebSocket per app, survives React remounts.
 * Created lazily so that a missing URL renders a diagnostic instead of
 * throwing during module evaluation (which would be a silent white screen).
 *
 * The `url` argument is only honoured on the first call; that is safe because
 * it always comes from `import.meta.env`, which is constant per build.
 */
let _client: ConvexReactClient | null = null;
/** Where the auth library keeps the tokens. In the desktop app its own choice, localStorage (ADR-0007). */
let _storage: TokenStorage | undefined;

function getOrCreateClient(url: string): ConvexReactClient {
  if (_client === null) {
    if (typeof globalThis.window === "undefined") {
      _client = new SessionClient(url);
      return _client;
    }
    finishSignOut(url);
    followSignOut();
    const client = new SessionClient(url, { webSocketConstructor: createWebSocketForScreen() });
    reconnectOnReturn(client);
    _storage = isTauri() ? undefined : loginStorage(url);
    _client = client;
  }
  return _client;
}

function ConfigError({ children }: { children: ReactNode }): ReactElement {
  return (
    <div role="alert" className="p-4 text-danger">
      {children}
    </div>
  );
}

interface ConvexClientProviderProps {
  children: ReactNode;
}

/**
 * Mounts the Convex React client for the whole app.
 * Mount this once near the application root, wrapping all components that
 * use Convex hooks (`useMutation`, `~/lib/query-cache`'s `useQuery`, …).
 */
export function ConvexClientProvider({ children }: ConvexClientProviderProps): ReactElement {
  const url = import.meta.env.VITE_CONVEX_URL;

  if (!url) {
    return (
      <ConfigError>
        Convex deployment URL is not configured: set VITE_CONVEX_URL in .env.local (see the value in the Convex dashboard) and
        rebuild.
      </ConfigError>
    );
  }

  let client: ConvexReactClient;
  try {
    client = getOrCreateClient(url);
  } catch (err) {
    // e.g. "Provided address was not an absolute URL." — surface the cause
    // instead of letting the render crash into a white screen.
    return (
      <ConfigError>
        Convex deployment URL is invalid ({url}): {err instanceof Error ? err.message : String(err)}
      </ConfigError>
    );
  }

  return (
    <ConvexAuthProvider client={client} storage={_storage}>
      {children}
    </ConvexAuthProvider>
  );
}
