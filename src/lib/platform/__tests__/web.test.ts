import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createWebAdapter } from "../web";

describe("createWebAdapter", () => {
  it('returns an adapter with kind === "web"', () => {
    const adapter = createWebAdapter();
    expect(adapter.kind).toBe("web");
  });

  describe("openExternal", () => {
    beforeEach(() => {
      vi.spyOn(window, "open").mockReturnValue(null);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("calls window.open with the correct arguments", async () => {
      const adapter = createWebAdapter();
      await adapter.openExternal("https://example.com");
      expect(window.open).toHaveBeenCalledOnce();
      expect(window.open).toHaveBeenCalledWith(
        "https://example.com",
        "_blank",
        "noopener",
      );
    });
  });

  describe("saveFile", () => {
    let createdUrl: string;
    let anchor: HTMLAnchorElement;

    beforeEach(() => {
      createdUrl = "blob:http://localhost/fake-object-url";

      // Stub URL methods.
      vi.spyOn(URL, "createObjectURL").mockReturnValue(createdUrl);
      vi.spyOn(URL, "revokeObjectURL").mockReturnValue(undefined);

      // Capture the anchor element created inside saveFile.
      anchor = document.createElement("a");
      vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
        if (tag === "a") return anchor;
        // Fall through for any other tags.
        return document.createElement.call(document, tag);
      });
      vi.spyOn(anchor, "click").mockReturnValue(undefined);
      vi.spyOn(document.body, "appendChild").mockReturnValue(anchor);
      vi.spyOn(document.body, "removeChild").mockReturnValue(anchor);
    });

    afterEach(() => {
      vi.restoreAllMocks();
      vi.useRealTimers();
    });

    it("creates an object URL from the Blob", async () => {
      const adapter = createWebAdapter();
      const blob = new Blob(["hello"], { type: "text/plain" });
      await adapter.saveFile("note.md", blob);
      expect(URL.createObjectURL).toHaveBeenCalledWith(blob);
    });

    it("sets anchor href to the object URL and download to the file name", async () => {
      const adapter = createWebAdapter();
      const blob = new Blob(["hello"], { type: "text/plain" });
      await adapter.saveFile("export.md", blob);
      expect(anchor.href).toBe(createdUrl);
      expect(anchor.download).toBe("export.md");
    });

    it("clicks the anchor to trigger the download", async () => {
      const adapter = createWebAdapter();
      const blob = new Blob(["hello"], { type: "text/plain" });
      await adapter.saveFile("note.md", blob);
      expect(anchor.click).toHaveBeenCalledOnce();
    });

    it("revokes the object URL after the download is initiated", async () => {
      vi.useFakeTimers();
      const adapter = createWebAdapter();
      const blob = new Blob(["hello"], { type: "text/plain" });
      await adapter.saveFile("note.md", blob);
      // revokeObjectURL is called inside a setTimeout(100).
      expect(URL.revokeObjectURL).not.toHaveBeenCalled();
      await vi.runAllTimersAsync();
      expect(URL.revokeObjectURL).toHaveBeenCalledWith(createdUrl);
    });
  });

  describe("beginOAuthFlow", () => {
    // Relative, so the deployment resolves it against SITE_URL — the web flow
    // #4 shipped, unchanged.
    it("comes back to the app's own callback route", async () => {
      const flow = await createWebAdapter().beginOAuthFlow();
      expect(flow.redirectTo).toBe("/auth/callback");
    });

    // The browser's whole side of ADR-0004's split: `signIn` already moved this
    // tab, and the code returns as `?code=` on the next load. Answering null
    // says "nothing left to do" — if this ever resolved with a code, the caller
    // would redeem a code the provider is already redeeming.
    it("reports that there is no code for the caller to redeem", async () => {
      const flow = await createWebAdapter().beginOAuthFlow();

      await expect(
        flow.finish(new URL("https://accounts.google.com/o/oauth2")),
      ).resolves.toBeNull();
    });

    it("does not open a second window for the authorization URL", async () => {
      const openSpy = vi.spyOn(window, "open").mockReturnValue(null);
      const flow = await createWebAdapter().beginOAuthFlow();

      await flow.finish(new URL("https://accounts.google.com/o"));

      expect(openSpy).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });
  });

  describe("checkForUpdate", () => {
    // The web build must never self-update. Answering null (rather than
    // omitting the method) is what lets UpdatePrompt ask every platform the
    // same question — if this ever returns an update, the browser would start
    // offering to install one.
    it("always reports no update available", async () => {
      const adapter = createWebAdapter();
      await expect(adapter.checkForUpdate()).resolves.toBeNull();
    });
  });
});
