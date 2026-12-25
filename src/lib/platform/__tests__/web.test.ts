import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PressExpiredError } from "../types.ts";
import { createWebAdapter } from "../web.ts";

describe("createWebAdapter", () => {
  it('returns an adapter with kind === "web"', () => {
    const adapter = createWebAdapter();
    expect(adapter.kind).toBe("web");
  });

  describe("openExternal", () => {
    beforeEach(() => {
      vi.spyOn(globalThis.window, "open").mockReturnValue(null);
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("calls window.open with the correct arguments", async () => {
      const adapter = createWebAdapter();
      await adapter.openExternal("https://example.com");
      expect(window.open).toHaveBeenCalledOnce();
      expect(window.open).toHaveBeenCalledWith("https://example.com", "_blank", "noopener");
    });
  });

  describe("setFrameTheme", () => {
    it("puts the chosen color before those of the device, once, and turns it off for the device's own without taking it out", async () => {
      document.head.innerHTML = '<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#17181C" />';
      const metas = () => [...document.querySelectorAll<HTMLMetaElement>("meta[name=theme-color]")];
      const colors = () => metas().flatMap(({ media, content }) => (media === "not all" ? [] : [content]));
      const adapter = createWebAdapter();
      await adapter.setFrameTheme("dark");
      const [chosen] = metas();
      await adapter.setFrameTheme("light");
      expect(colors()).toEqual(["#FFFFFF", "#17181C"]);
      await adapter.setFrameTheme("system");
      expect(colors()).toEqual(["#17181C"]);
      expect(chosen.isConnected).toBe(true);
      document.head.innerHTML = "";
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
        if (tag === "a") {
          return anchor;
        }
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

  describe("saveFile where the browser can share files", () => {
    const IPHONE = { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X)", maxTouchPoints: 5 };
    const IPAD = {
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/26.5 Safari/605.1.15",
      maxTouchPoints: 5,
    };
    const MAC = { ...IPAD, maxTouchPoints: 0 };
    const FOLD = { userAgent: "Mozilla/5.0 (Linux; Android 16; SM-F966N) Chrome/159.0.0.0 Mobile", maxTouchPoints: 5 };

    const share = vi.fn<(data: ShareData) => Promise<void>>();
    let downloads: string[];
    beforeEach(() => {
      share.mockReset().mockResolvedValue();
      downloads = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
        downloads.push(this.download);
      });
    });
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    function save(device: object, canShare = true) {
      vi.stubGlobal("navigator", { ...device, share, canShare: () => canShare });
      return createWebAdapter().saveFile("회의.md", new Blob(["# 회의"], { type: "text/markdown" }));
    }

    it.each([
      ["iPhone", IPHONE],
      ["iPad", IPAD],
    ])("opens the share sheet with the file alone on an %s", async (_, device) => {
      await save(device);
      const [data] = share.mock.calls[0];
      expect(Object.keys(data)).toEqual(["files"]);
      expect(data.files![0].name).toBe("회의.md");
      expect(await data.files![0].text()).toBe("# 회의");
      expect(downloads).toEqual([]);
    });

    it.each([
      ["a Mac", MAC],
      ["Android", FOLD],
    ])("downloads on %s as ever", async (_, device) => {
      await save(device);
      expect(downloads).toEqual(["회의.md"]);
      expect(share).not.toHaveBeenCalled();
    });

    it("downloads on an iPhone that cannot share the file", async () => {
      await save(IPHONE, false);
      expect(downloads).toEqual(["회의.md"]);
      expect(share).not.toHaveBeenCalled();
    });

    it("takes a closed sheet for an answer", async () => {
      share.mockRejectedValue(new DOMException("Abort due to cancellation of share.", "AbortError"));
      await expect(save(IPHONE)).resolves.toBeUndefined();
      expect(downloads).toEqual([]);
    });

    it("says when the press was too long ago, and passes other failures on", async () => {
      share.mockRejectedValueOnce(new DOMException("", "NotAllowedError"));
      await expect(save(IPHONE)).rejects.toBeInstanceOf(PressExpiredError);
      share.mockRejectedValueOnce(new DOMException("", "DataError"));
      await expect(save(IPHONE)).rejects.toMatchObject({ name: "DataError" });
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

      await expect(flow.finish(new URL("https://accounts.google.com/o/oauth2"))).resolves.toBeNull();
    });

    it("does not open a second window for the authorization URL", async () => {
      const openSpy = vi.spyOn(globalThis.window, "open").mockReturnValue(null);
      const flow = await createWebAdapter().beginOAuthFlow();

      await flow.finish(new URL("https://accounts.google.com/o"));

      expect(openSpy).not.toHaveBeenCalled();
      vi.restoreAllMocks();
    });
  });

  it("registers no service worker outside a production build", () => {
    const register = vi.fn();
    vi.stubGlobal("navigator", { serviceWorker: { register } });
    createWebAdapter().watchForUpdate(() => {})();
    expect(register).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
