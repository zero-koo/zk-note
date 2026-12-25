/**
 * The auth library's tokens in localStorage. It has no way to drop them but
 * `signOut`, nor to say whose they are, so this repeats how it names them.
 */

const key = (kind: "JWT" | "RefreshToken", url: string) => `__convexAuth${kind}_${url.replace(/[^a-zA-Z0-9]/gu, "")}`;

export function dropTokens(url: string): void {
  localStorage.removeItem(key("JWT", url));
  localStorage.removeItem(key("RefreshToken", url));
}

/** The 사용자 and session the stored token is for, or null without one. The server has not vouched for it. */
export function storedSession(url: string): string | null {
  const token = localStorage.getItem(key("JWT", url));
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
