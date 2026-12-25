/**
 * The desktop CSP stays closed to plain HTTP (ADR-0004, ADR-0009).
 *
 * The OAuth loopback listener is owned by Rust and reports through a Tauri
 * event, so the WebView never needs to reach `http://127.0.0.1`. The tempting
 * "fix" when something about sign-in misbehaves is to widen `connect-src` and
 * fetch the listener from the page; this is what says no.
 */
import { describe, expect, it } from "vitest";
import tauriConf from "../../../../src-tauri/tauri.conf.json" with { type: "json" };

const csp: string = tauriConf.app.security.csp;

function directive(name: string): string[] {
  const found = csp
    .split(";")
    .map((d) => d.trim().split(/\s+/u))
    .find(([head]) => head === name);
  return found ? found.slice(1) : [];
}

describe("tauri.conf.json CSP", () => {
  it("does not allow the http: scheme wholesale", () => {
    for (const d of csp.split(";")) {
      expect(d.trim().split(/\s+/u)).not.toContain("http:");
    }
  });

  it("does not allow the page to reach a loopback listener", () => {
    for (const source of directive("connect-src")) {
      expect(source).not.toMatch(/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])/u);
    }
  });
});
