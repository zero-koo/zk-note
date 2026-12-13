//! Keeps the main WebView on the app's own pages (ADR-0004, ADR-0007, ADR-0009).
//!
//! `signIn` from `@convex-dev/auth/react` assigns `window.location.href` to the
//! Google authorization URL itself, unless `navigator.product === "ReactNative"`
//! (verified in 0.0.95, react/client.js). Inside WKWebView that opens Google's
//! login *in the WebView* — `disallowed_useragent`, and an embedded user-agent
//! RFC 8252 §8.12 forbids. The adapter opens the same URL in the system browser
//! a moment later, so the WebView navigation must simply not happen.
//!
//! Refusing it here, in the host, rather than by spoofing `navigator.product`
//! in JS: the spoof would change what every other library sees too, and it
//! would leave the next code path that sets `location.href` unguarded. This
//! guard says the rule once — the app window never leaves the app — and
//! holds it for any caller.
//!
//! Only `http`/`https` navigations are judged. The app's own schemes (`tauri:`,
//! `about:`, `data:`, `blob:`) pass untouched, so the guard cannot break the
//! app's own loading.

use tauri::Url;

/// Should this navigation be refused?
///
/// `dev_url` is the dev server origin (`build.devUrl`), passed only in dev
/// builds — a release build has no business going back to localhost:3000.
pub fn is_blocked(url: &Url, dev_url: Option<&Url>) -> bool {
    if !matches!(url.scheme(), "http" | "https") {
        return false;
    }
    // Windows/Linux serve the bundled frontend from http(s)://tauri.localhost.
    if url.host_str() == Some("tauri.localhost") {
        return false;
    }
    if let Some(dev) = dev_url {
        if url.origin() == dev.origin() {
            return false;
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }

    #[test]
    fn refuses_google_and_any_other_site() {
        for url in [
            "https://accounts.google.com/o/oauth2/v2/auth?client_id=x",
            "https://elated-chipmunk-307.convex.site/api/auth/signin/google",
            "http://127.0.0.1:51004/callback?code=x",
            "https://evil.example/",
        ] {
            assert!(is_blocked(&u(url), None), "{url}");
        }
    }

    #[test]
    fn lets_the_bundled_app_load() {
        for url in ["tauri://localhost/", "tauri://localhost/daily", "http://tauri.localhost/", "about:blank"] {
            assert!(!is_blocked(&u(url), None), "{url}");
        }
    }

    #[test]
    fn allows_the_dev_server_only_when_given() {
        let dev = u("http://localhost:3000");
        assert!(!is_blocked(&u("http://localhost:3000/auth/callback"), Some(&dev)));
        assert!(is_blocked(&u("http://localhost:3000/"), None));
        // Same host, different port is a different origin.
        assert!(is_blocked(&u("http://localhost:3001/"), Some(&dev)));
    }
}
