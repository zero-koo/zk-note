/**
 * The redirect whitelist is the open-redirect surface ADR-0004 warned about:
 * whatever `resolveRedirect` accepts is somewhere an authorization code can be
 * sent. These cases pin both halves — the web default still works, the desktop
 * loopback works — and, mostly, everything that must stay refused.
 */
import { describe, it, expect } from "vitest";
import { resolveRedirect } from "./authRedirect";

const SITE = "http://localhost:3000";

describe("resolveRedirect", () => {
  describe("web (library default, unchanged)", () => {
    it("resolves a relative path against SITE_URL", () => {
      expect(resolveRedirect("/auth/callback", SITE)).toBe(
        "http://localhost:3000/auth/callback",
      );
    });

    it("resolves a bare query against SITE_URL", () => {
      expect(resolveRedirect("?x=1", SITE)).toBe("http://localhost:3000?x=1");
    });

    it("tolerates a trailing slash on SITE_URL", () => {
      expect(resolveRedirect("/a", "https://zk.example/")).toBe(
        "https://zk.example/a",
      );
    });

    it("accepts an absolute URL under SITE_URL", () => {
      expect(resolveRedirect("http://localhost:3000/daily", SITE)).toBe(
        "http://localhost:3000/daily",
      );
      expect(resolveRedirect("http://localhost:3000", SITE)).toBe(
        "http://localhost:3000",
      );
    });

    it("refuses a host that merely starts with SITE_URL", () => {
      expect(() =>
        resolveRedirect("https://zk.example.evil.example/", "https://zk.example"),
      ).toThrow(/Invalid `redirectTo`/);
    });
  });

  describe("desktop loopback (ADR-0004)", () => {
    it("accepts 127.0.0.1 on any non-privileged port", () => {
      for (const port of [1024, 51004, 65535]) {
        const url = `http://127.0.0.1:${port}/callback`;
        expect(resolveRedirect(url, SITE)).toBe(url);
      }
    });

    it("accepts localhost on any non-privileged port", () => {
      expect(resolveRedirect("http://localhost:49152/callback", SITE)).toBe(
        "http://localhost:49152/callback",
      );
    });

    it("canonicalises a zero-padded port", () => {
      expect(resolveRedirect("http://127.0.0.1:05173/callback", SITE)).toBe(
        "http://127.0.0.1:5173/callback",
      );
    });

    it("still works when SITE_URL is a real web origin", () => {
      expect(
        resolveRedirect("http://127.0.0.1:51004/callback", "https://zk.example"),
      ).toBe("http://127.0.0.1:51004/callback");
    });
  });

  describe("refused — every one of these is a way to send the code elsewhere", () => {
    const refused = [
      // other hosts
      "https://evil.example/callback",
      "http://evil.example:51004/callback",
      "http://127.0.0.2:51004/callback",
      "http://0.0.0.0:51004/callback",
      "http://[::1]:51004/callback",
      "http://localhost.evil.example:51004/callback",
      "http://127.0.0.1.nip.io:51004/callback",
      // parser tricks that put a different host behind a loopback-looking prefix
      "http://127.0.0.1:51004@evil.example/callback",
      "http://127.0.0.1:51004\\@evil.example/callback",
      "http://127.0.0.1:51004/callback@evil.example",
      "http://127.0.0.1%2eevil.example:51004/callback",
      // wrong scheme
      "https://127.0.0.1:51004/callback",
      "javascript://127.0.0.1:51004/callback",
      "dev.zerokoo.zk-note://callback",
      // wrong path, extra query/fragment, missing or odd port
      "http://127.0.0.1:51004/",
      "http://127.0.0.1:51004/callback/",
      "http://127.0.0.1:51004/callback/../evil",
      "http://127.0.0.1:51004/callback?next=https://evil.example",
      "http://127.0.0.1:51004/callback#x",
      "http://127.0.0.1/callback",
      "http://127.0.0.1:80/callback",
      "http://127.0.0.1:1023/callback",
      "http://127.0.0.1:65536/callback",
      "http://127.0.0.1:99999/callback",
      "http://127.0.0.1:51004/callback\n",
      " http://127.0.0.1:51004/callback",
    ];

    it.each(refused)("%s", (redirectTo) => {
      expect(() => resolveRedirect(redirectTo, SITE)).toThrow(
        /Invalid `redirectTo`/,
      );
    });

    // Starts with "/", so the library default prefixes SITE_URL — the result is
    // a path on our own origin, not a protocol-relative hop to evil.example.
    it("keeps a protocol-relative value on our own origin", () => {
      expect(resolveRedirect("//evil.example/callback", SITE)).toBe(
        "http://localhost:3000//evil.example/callback",
      );
    });
  });
});
