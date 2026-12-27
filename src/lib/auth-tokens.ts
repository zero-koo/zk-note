/**
 * The auth library's tokens in localStorage. It has no way to drop them but
 * `signOut`, nor to say whose they are, so this repeats how it names them.
 */

export const tokenKey = (kind: "JWT" | "RefreshToken", url: string): string =>
  `__convexAuth${kind}_${url.replace(/[^a-zA-Z0-9]/gu, "")}`;

/** There from when a logout begins until the app has started again (sign-out.ts). */
export const SIGNING_OUT_KEY = "zk-note.signing-out";

export function dropTokens(url: string): void {
  localStorage.removeItem(tokenKey("JWT", url));
  localStorage.removeItem(tokenKey("RefreshToken", url));
}

/** The 사용자 and session the stored token is for, or null without one. The server has not vouched for it. */
export function storedSession(url: string): string | null {
  const token = localStorage.getItem(tokenKey("JWT", url));
  if (token === null) {
    return null;
  }
  try {
    const claims = JSON.parse(atob(token.split(".")[1].replace(/-/gu, "+").replace(/_/gu, "/"))) as { sub?: unknown };
    return typeof claims.sub === "string" ? claims.sub : null;
  } catch {
    return null;
  }
}
