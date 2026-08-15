/**
 * The desktop adapter's OAuth seat is empty until issue #5, and this pins the
 * shape of "empty".
 *
 * Every other method here reaches for a Tauri plugin and so cannot be
 * meaningfully exercised outside a WebView; `startOAuthFlow` is the exception,
 * because its whole current behaviour is to refuse. That refusal is load-bearing
 * — a silent no-op would leave the desktop build showing a login button that
 * does nothing, which is the failure mode this codebase keeps designing against.
 */
import { describe, it, expect } from "vitest";
import { createTauriAdapter } from "../tauri";

describe("createTauriAdapter", () => {
  it('returns an adapter with kind === "tauri"', () => {
    expect(createTauriAdapter().kind).toBe("tauri");
  });

  describe("startOAuthFlow", () => {
    it("rejects rather than pretending the flow completed", async () => {
      const adapter = createTauriAdapter();

      await expect(
        adapter.startOAuthFlow(new URL("https://accounts.google.com/o/oauth2")),
      ).rejects.toThrow(/not implemented on desktop/i);
    });

    it("names the ticket that fills it in, so the error is actionable", async () => {
      const adapter = createTauriAdapter();

      await expect(
        adapter.startOAuthFlow(new URL("https://accounts.google.com/o/oauth2")),
      ).rejects.toThrow(/#5/);
    });
  });
});
