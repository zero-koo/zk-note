// convex/authRedirect.ts
//
// Where Convex Auth may send the browser after Google — the `callbacks.redirect`
// override ADR-0004 requires and ADR-0007 deferred to issue #5.
//
// This is an OPEN-REDIRECT SURFACE: `redirectTo` arrives from an unauthenticated
// `auth:signIn` call, and the authorization code is appended to whatever this
// returns. Anything accepted here is a place a code can be sent. So it is a
// whitelist of exactly two shapes and nothing looser:
//
//   1. The library's own default, unchanged — a relative path or query
//      (resolved against SITE_URL), or an absolute URL under SITE_URL with a
//      clean boundary. This is the web flow (#4).
//   2. The desktop loopback callback (ADR-0004) — `http://127.0.0.1:<port>/callback`
//      or the same on `localhost`, any non-privileged port, that exact path,
//      no userinfo, no query, no fragment. Matched on the raw string, so a URL
//      parser's normalisation (`http://127.0.0.1:1@evil.example/…`,
//      backslashes, percent-escapes in the host) never gets a say.
//
// Pure on purpose: no `_generated/server` import, no env read. `auth.ts` passes
// SITE_URL in, which keeps every rule testable without a deployment.

/** The one loopback path the desktop listener serves (src-tauri/src/oauth_loopback.rs). */
export const LOOPBACK_CALLBACK_PATH = "/callback";

const LOOPBACK = /^http:\/\/(?<host>127\.0\.0\.1|localhost):(?<port>[0-9]{1,5})\/callback$/u;

const LAST_SLASH = /\/$/u;

/** Ports below this need root to bind; the OS never hands them out as ephemeral. */
const MIN_PORT = 1024;
const MAX_PORT = 65_535;

/**
 * Resolve `redirectTo` to the absolute URL Convex Auth will send the browser
 * to, or throw if it is not on the whitelist.
 */
export function resolveRedirect(redirectTo: string, siteUrl: string): string {
  const base = siteUrl.replace(LAST_SLASH, "");

  // 1. Library default (redirects.js in @convex-dev/auth 0.0.95), verbatim.
  if (redirectTo.startsWith("?") || redirectTo.startsWith("/")) {
    return `${base}${redirectTo}`;
  }
  if (redirectTo.startsWith(base)) {
    const after = redirectTo[base.length];
    if (after === undefined || after === "?" || after === "/") {
      return redirectTo;
    }
  }

  // 2. Desktop loopback.
  const loopback = loopbackCallback(redirectTo);
  if (loopback !== null) {
    return loopback;
  }

  throw new Error(
    `Invalid \`redirectTo\` ${redirectTo}: not under SITE_URL and not a ` +
      `loopback callback (http://127.0.0.1:<port>${LOOPBACK_CALLBACK_PATH}).`,
  );
}

function loopbackCallback(redirectTo: string): string | null {
  const match = LOOPBACK.exec(redirectTo);
  if (match === null) {
    return null;
  }

  const port = Number(match[2]);
  if (port < MIN_PORT || port > MAX_PORT) {
    return null;
  }

  // Rebuilt rather than echoed, so a leading-zero port comes out canonical.
  return `http://${match[1]}:${port}${LOOPBACK_CALLBACK_PATH}`;
}
