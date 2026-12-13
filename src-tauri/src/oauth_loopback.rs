//! Temporary loopback listener that receives the OAuth `code` (ADR-0004, ADR-0009).
//!
//! The desktop sign-in opens Google in the *system* browser. Convex Auth finishes
//! the Google exchange inside the deployment and then 302s the browser to the
//! `redirectTo` we gave `signIn` — `http://127.0.0.1:<port>/callback?code=…`.
//! This module owns that socket: it binds an OS-chosen port, waits for exactly
//! one `GET /callback`, answers the browser with a short page, hands the outcome
//! to the caller and closes the socket by returning.
//!
//! Self-implemented with `std::net` rather than `tauri-plugin-oauth`; ADR-0009
//! records why. Nothing here talks to the WebView: the caller turns the outcome
//! into a Tauri event, so the CSP never has to allow `http:`.

use std::io::{self, BufRead, BufReader, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::{Duration, Instant};

use tauri::Url;

/// The only path that ends the wait. Must match `LOOPBACK_CALLBACK_PATH` in
/// `convex/authRedirect.ts` — the deployment refuses any other loopback path.
pub const CALLBACK_PATH: &str = "/callback";

/// How often the accept loop wakes to check for cancellation and the deadline.
const POLL_INTERVAL: Duration = Duration::from_millis(50);

/// How long a single connection may take to send its request line. Keeps a
/// half-open connection (a port scanner, a stalled pre-connect) from pinning
/// the listener until the overall deadline.
const READ_TIMEOUT: Duration = Duration::from_secs(5);

/// How the wait ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Outcome {
    /// The browser came back with `?code=`.
    Code(String),
    /// The browser came back to `/callback` without a code (`?error=` or nothing).
    Failed(String),
    /// Nobody came back before the deadline.
    TimedOut,
    /// The app gave up on this flow (user cancelled, or a newer flow replaced it).
    Cancelled,
}

/// Handle to a running listener. Dropping it does **not** stop the thread —
/// call [`Listener::cancel`] — so the handle can be parked in app state.
pub struct Listener {
    port: u16,
    cancelled: Arc<AtomicBool>,
}

impl Listener {
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Ask the listener to stop. It reports [`Outcome::Cancelled`] and closes
    /// within one poll interval. A listener that already finished ignores this.
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
    }
}

/// Bind `127.0.0.1:0` and wait on a background thread.
///
/// `on_done` is called exactly once, with the port and the outcome, after the
/// socket is closed — so by the time anyone hears about the code, the port is
/// already free again.
///
/// IPv4 only, on purpose: the redirect names the literal `127.0.0.1`, so the
/// browser never resolves a name and never tries `::1` (RFC 8252 §8.3 prefers
/// the literal over `localhost` for exactly this reason).
pub fn start<F>(timeout: Duration, on_done: F) -> io::Result<Listener>
where
    F: FnOnce(u16, Outcome) + Send + 'static,
{
    let listener = TcpListener::bind(SocketAddr::from((Ipv4Addr::LOCALHOST, 0)))?;
    listener.set_nonblocking(true)?;
    let port = listener.local_addr()?.port();
    let cancelled = Arc::new(AtomicBool::new(false));

    let flag = Arc::clone(&cancelled);
    thread::Builder::new()
        .name(format!("oauth-loopback-{port}"))
        .spawn(move || {
            let outcome = serve(&listener, timeout, &flag);
            drop(listener); // close the port before anyone hears the result
            on_done(port, outcome);
        })?;

    Ok(Listener { port, cancelled })
}

fn serve(listener: &TcpListener, timeout: Duration, cancelled: &AtomicBool) -> Outcome {
    let deadline = Instant::now() + timeout;
    loop {
        if cancelled.load(Ordering::SeqCst) {
            return Outcome::Cancelled;
        }
        if Instant::now() >= deadline {
            return Outcome::TimedOut;
        }
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(outcome) = handle(stream) {
                    return outcome;
                }
            }
            Err(e) if e.kind() == io::ErrorKind::WouldBlock => thread::sleep(POLL_INTERVAL),
            // A failed accept (e.g. the peer reset before we got to it) is about
            // that one connection, not the listener — keep waiting.
            Err(_) => thread::sleep(POLL_INTERVAL),
        }
    }
}

/// Answer one connection. `Some` ends the wait; `None` means "not the
/// callback" (a favicon request, a probe) and the listener keeps going.
fn handle(stream: TcpStream) -> Option<Outcome> {
    // accept() inherits non-blocking from the listener on some platforms.
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(READ_TIMEOUT)).ok()?;

    let mut request_line = String::new();
    BufReader::new(&stream).read_line(&mut request_line).ok()?;

    let outcome = parse_request_line(&request_line);
    let (status, body) = match &outcome {
        Some(Outcome::Code(_)) => ("200 OK", SUCCESS_PAGE),
        Some(_) => ("400 Bad Request", FAILURE_PAGE),
        None => ("404 Not Found", NOT_FOUND_PAGE),
    };
    respond(stream, status, body);
    outcome
}

/// Decide what a request line means. Pure, so it is what the tests exercise.
///
/// Only `GET /callback…` counts. Query values are percent-decoded the way a URL
/// parser does it, so a code containing reserved characters round-trips.
pub fn parse_request_line(line: &str) -> Option<Outcome> {
    let mut parts = line.split_whitespace();
    let method = parts.next()?;
    let target = parts.next()?;
    if method != "GET" || !target.starts_with('/') {
        return None;
    }

    // The base only exists to give the URL parser something absolute to hang
    // the request target on; its host is never looked at.
    let url = Url::parse(&format!("http://127.0.0.1{target}")).ok()?;
    if url.path() != CALLBACK_PATH {
        return None;
    }

    let mut code = None;
    let mut error = None;
    for (key, value) in url.query_pairs() {
        match key.as_ref() {
            "code" if !value.is_empty() => code = Some(value.into_owned()),
            "error" => error = Some(value.into_owned()),
            _ => {}
        }
    }

    Some(match (code, error) {
        (Some(code), None) => Outcome::Code(code),
        (_, Some(error)) => Outcome::Failed(error),
        (None, None) => Outcome::Failed("callback carried no code".into()),
    })
}

fn respond(mut stream: TcpStream, status: &str, body: &str) {
    let response = format!(
        "HTTP/1.1 {status}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {}\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\
         \r\n\
         {body}",
        body.len()
    );
    // The browser hanging up early is not our problem to report: the outcome
    // was decided from the request line, not from whether this write landed.
    let _ = stream.write_all(response.as_bytes());
    let _ = stream.flush();
}

const SUCCESS_PAGE: &str = "<!doctype html><html lang=\"ko\"><meta charset=\"utf-8\">\
<title>ZK-Note 로그인</title>\
<body style=\"font-family:system-ui,sans-serif;padding:3rem;text-align:center\">\
<h1>로그인을 마쳤습니다</h1><p>이 탭을 닫고 ZK-Note 로 돌아가세요.</p></body></html>";

const FAILURE_PAGE: &str = "<!doctype html><html lang=\"ko\"><meta charset=\"utf-8\">\
<title>ZK-Note 로그인</title>\
<body style=\"font-family:system-ui,sans-serif;padding:3rem;text-align:center\">\
<h1>로그인하지 못했습니다</h1><p>ZK-Note 로 돌아가 다시 시도하세요.</p></body></html>";

const NOT_FOUND_PAGE: &str = "<!doctype html><html><meta charset=\"utf-8\"><title>404</title></html>";

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use std::sync::mpsc;

    #[test]
    fn reads_the_code_from_the_callback() {
        assert_eq!(
            parse_request_line("GET /callback?code=abc123 HTTP/1.1\r\n"),
            Some(Outcome::Code("abc123".into()))
        );
    }

    #[test]
    fn percent_decodes_the_code() {
        assert_eq!(
            parse_request_line("GET /callback?code=a%2Bb%20c&state=x HTTP/1.1"),
            Some(Outcome::Code("a+b c".into()))
        );
    }

    #[test]
    fn an_error_parameter_fails_the_flow() {
        assert_eq!(
            parse_request_line("GET /callback?error=access_denied HTTP/1.1"),
            Some(Outcome::Failed("access_denied".into()))
        );
    }

    #[test]
    fn a_bare_callback_fails_rather_than_hangs() {
        assert!(matches!(
            parse_request_line("GET /callback HTTP/1.1"),
            Some(Outcome::Failed(_))
        ));
    }

    #[test]
    fn ignores_everything_that_is_not_the_callback() {
        for line in [
            "GET /favicon.ico HTTP/1.1",
            "GET / HTTP/1.1",
            "GET /callback/extra?code=x HTTP/1.1",
            "GET /callbackx?code=x HTTP/1.1",
            "POST /callback?code=x HTTP/1.1",
            "GET http://evil.example/callback?code=x HTTP/1.1",
            "",
            "garbage",
        ] {
            assert_eq!(parse_request_line(line), None, "{line:?}");
        }
    }

    fn get(port: u16, target: &str) -> String {
        let mut stream = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        write!(stream, "GET {target} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\n\r\n").unwrap();
        let mut response = String::new();
        stream.read_to_string(&mut response).unwrap();
        response
    }

    fn start_collecting(timeout: Duration) -> (Listener, mpsc::Receiver<(u16, Outcome)>) {
        let (tx, rx) = mpsc::channel();
        let listener = start(timeout, move |port, outcome| {
            tx.send((port, outcome)).unwrap();
        })
        .unwrap();
        (listener, rx)
    }

    #[test]
    fn delivers_the_code_and_closes_the_port() {
        let (listener, rx) = start_collecting(Duration::from_secs(10));
        let port = listener.port();

        // Noise first: the browser asks for a favicon, which must not end the wait.
        assert!(get(port, "/favicon.ico").starts_with("HTTP/1.1 404"));
        let response = get(port, "/callback?code=the-code");
        assert!(response.starts_with("HTTP/1.1 200"));
        assert!(response.contains("로그인을 마쳤습니다"));

        let (reported_port, outcome) = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(reported_port, port);
        assert_eq!(outcome, Outcome::Code("the-code".into()));

        // "콜백 수신 후 임시 서버가 닫힌다" — on_done runs after the drop.
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err());
    }

    #[test]
    fn cancel_stops_the_listener() {
        let (listener, rx) = start_collecting(Duration::from_secs(10));
        let port = listener.port();
        listener.cancel();

        let (_, outcome) = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(outcome, Outcome::Cancelled);
        assert!(TcpStream::connect((Ipv4Addr::LOCALHOST, port)).is_err());
    }

    #[test]
    fn gives_up_after_the_deadline() {
        let (_listener, rx) = start_collecting(Duration::from_millis(200));
        let (_, outcome) = rx.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(outcome, Outcome::TimedOut);
    }
}
