/**
 * The desktop adapter's OAuth flow (ADR-0004, ADR-0009) and file saving,
 * with the Tauri bridge mocked.
 *
 * The Rust half (listener, timeout, socket closing) has its own tests in
 * src-tauri/src/oauth_loopback.rs. What this file pins is the JS half's
 * contract with it: which commands it calls, which event it trusts, and that
 * the authorization URL goes to the *system* browser — never to this WebView.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTauriAdapter,
  LOOPBACK_EVENT,
  type LoopbackEvent,
  loopbackRedirect,
  openTauriAdapter,
  QUIT_EVENT,
} from "../tauri.ts";
import { OAuthCancelledError, type PendingUpdate } from "../types.ts";

const invoke = vi.fn();
const openUrl = vi.fn();
const unlisten = vi.fn();
let emit: ((payload: LoopbackEvent) => void) | null = null;
let askToQuit = () => {};

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: async (name: string, handler: (event: { payload: LoopbackEvent }) => void) => {
    if (name === QUIT_EVENT) {
      askToQuit = handler as unknown as () => void;
      return unlisten;
    }
    expect(name).toBe(LOOPBACK_EVENT);
    emit = (payload) => handler({ payload });
    return unlisten;
  },
}));

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: (...args: unknown[]) => openUrl(...args),
}));

const save = vi.fn();
const writeFile = vi.fn();
vi.mock("@tauri-apps/plugin-dialog", () => ({ save: (...args: unknown[]) => save(...args) }));
vi.mock("@tauri-apps/plugin-fs", () => ({ writeFile: (...args: unknown[]) => writeFile(...args) }));

const check = vi.fn();
vi.mock("@tauri-apps/plugin-updater", () => ({ check: (...args: unknown[]) => check(...args) }));

const PORT = 51_004;
const AUTH_URL = new URL("https://elated-chipmunk-307.convex.site/api/auth/signin/google?code=v");

describe("createTauriAdapter", () => {
  beforeEach(() => {
    invoke.mockReset();
    openUrl.mockReset();
    unlisten.mockReset();
    emit = null;
    invoke.mockImplementation(async (cmd: string) => (cmd === "start_oauth_listener" ? PORT : undefined));
    openUrl.mockResolvedValue(undefined);
  });

  it('returns an adapter with kind === "tauri"', () => {
    expect(createTauriAdapter().kind).toBe("tauri");
  });

  it.each([
    ["once what was typed is saved", async () => {}],
    ["when it could not be saved, too", async () => Promise.reject(new Error("disk full"))],
  ])("quits %s", async (_, outcome) => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    let finish = () => {};
    const adapter = await openTauriAdapter();
    expect(invoke).toHaveBeenCalledWith("listen_for_quit");
    const saveTyped = vi.fn(() =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }).then(outcome),
    );
    const stop = adapter.onQuit(saveTyped);
    askToQuit();
    await new Promise((resolve) => setTimeout(resolve));
    expect(invoke).not.toHaveBeenCalledWith("quit_now");
    finish();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("quit_now"));
    stop();
    invoke.mockClear();
    askToQuit();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("quit_now"));
    expect(saveTyped).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("quits at once with nothing to save, as on the login screen", async () => {
    await openTauriAdapter();
    askToQuit();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("quit_now"));
  });

  it("opens though Rust cannot be told, as the app can still be used", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    invoke.mockRejectedValue(new Error("not allowed"));
    expect((await openTauriAdapter()).kind).toBe("tauri");
    error.mockRestore();
  });

  describe("the files not uploaded yet", () => {
    it("go to the app's own directory as they are, by name", async () => {
      await createTauriAdapter().drafts.files.put("u1", "local-1", new Blob(["그림"]));
      const [command, bytes, options] = invoke.mock.calls[0];
      expect(command).toBe("draft_file_put");
      expect(new TextDecoder().decode(bytes)).toBe("그림");
      expect(options).toEqual({ headers: { "user-id": "u1", "file-id": "local-1" } });
    });

    it("that are not there are told from those that cannot be read", async () => {
      const { files } = createTauriAdapter().drafts;
      invoke.mockResolvedValueOnce(new TextEncoder().encode("그림").buffer);
      expect(await (await files.read("u1", "local-1"))!.text()).toBe("그림");
      invoke.mockRejectedValueOnce("missing");
      expect(await files.read("u1", "local-1")).toBeUndefined();
      invoke.mockRejectedValueOnce("Permission denied");
      await expect(files.read("u1", "local-1")).rejects.toBe("Permission denied");
    });
  });

  describe("saveFile", () => {
    beforeEach(() => {
      save.mockReset();
      writeFile.mockReset();
    });

    it("writes the file where the 사용자 chose in the OS dialog, which offers its name", async () => {
      save.mockResolvedValue("/Users/me/회의.md");

      await createTauriAdapter().saveFile("회의.md", new Blob(["# 회의"]));

      expect(save).toHaveBeenCalledWith({ defaultPath: "회의.md" });
      expect(writeFile).toHaveBeenCalledTimes(1);
      const [path, bytes] = writeFile.mock.calls[0];
      expect(path).toBe("/Users/me/회의.md");
      expect(new TextDecoder().decode(bytes)).toBe("# 회의");
    });

    it("writes nothing when the dialog is cancelled", async () => {
      save.mockResolvedValue(null);

      await expect(createTauriAdapter().saveFile("회의.md", new Blob(["# 회의"]))).resolves.toBeUndefined();

      expect(writeFile).not.toHaveBeenCalled();
    });
  });

  describe("beginOAuthFlow", () => {
    it("opens a listener and returns through its port on the literal loopback IP", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();

      expect(invoke).toHaveBeenCalledWith("start_oauth_listener");
      expect(flow.redirectTo).toBe("http://127.0.0.1:51004/callback");
      expect(loopbackRedirect(PORT)).toBe(flow.redirectTo);
    });

    it("opens the system browser and resolves with the code the listener got", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();

      const pending = flow.finish(AUTH_URL);
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
      emit!({ kind: "code", port: PORT, code: "the-code" });

      await expect(pending).resolves.toBe("the-code");
      expect(openUrl).toHaveBeenCalledWith(AUTH_URL.toString());
      expect(unlisten).toHaveBeenCalled();
    });

    // The WebView must never be pointed at Google (disallowed_useragent).
    it("never navigates the WebView itself", async () => {
      const before = globalThis.location.href;
      const flow = await createTauriAdapter().beginOAuthFlow();

      const pending = flow.finish(AUTH_URL);
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
      emit!({ kind: "code", port: PORT, code: "c" });
      await pending;

      expect(globalThis.location.href).toBe(before);
    });

    it("ignores a result from a listener it does not own", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();

      const pending = flow.finish(AUTH_URL);
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
      emit!({ kind: "code", port: PORT + 1, code: "someone-elses" });
      emit!({ kind: "code", port: PORT, code: "mine" });

      await expect(pending).resolves.toBe("mine");
    });

    it("rejects with a readable reason when the listener gives up", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();

      const pending = flow.finish(AUTH_URL);
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
      emit!({ kind: "timedOut", port: PORT });

      await expect(pending).rejects.toThrow(/다시 시도/u);
    });

    it("rejects when the browser came back without a code", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();

      const pending = flow.finish(AUTH_URL);
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
      emit!({ kind: "failed", port: PORT, reason: "access_denied" });

      await expect(pending).rejects.toThrow(/access_denied/u);
    });

    it("cancel closes its own listener and rejects the wait as cancelled", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();

      const pending = flow.finish(AUTH_URL);
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
      flow.cancel();

      await expect(pending).rejects.toBeInstanceOf(OAuthCancelledError);
      expect(invoke).toHaveBeenCalledWith("cancel_oauth_listener", { port: PORT });
      expect(unlisten).toHaveBeenCalled();
    });

    it("cancel after the code arrived does nothing", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();

      const pending = flow.finish(AUTH_URL);
      await vi.waitFor(() => expect(openUrl).toHaveBeenCalled());
      emit!({ kind: "code", port: PORT, code: "c" });
      await pending;
      flow.cancel();

      expect(invoke).not.toHaveBeenCalledWith("cancel_oauth_listener", expect.anything());
    });

    it("cancel before finish does not leave an unhandled rejection", async () => {
      const flow = await createTauriAdapter().beginOAuthFlow();
      flow.cancel();

      expect(invoke).toHaveBeenCalledWith("cancel_oauth_listener", { port: PORT });
      expect(openUrl).not.toHaveBeenCalled();
    });
  });

  it("has the window in the chosen theme, and in the device's when that is chosen", async () => {
    const adapter = createTauriAdapter();
    await adapter.setFrameTheme("dark");
    expect(invoke).toHaveBeenLastCalledWith("set_theme", { theme: "dark" });
    await adapter.setFrameTheme("system");
    expect(invoke).toHaveBeenLastCalledWith("set_theme", { theme: null });
  });

  describe("watchForUpdate", () => {
    let stop = () => {};
    const watch = (onFound: (update: PendingUpdate) => void) => {
      stop = createTauriAdapter().watchForUpdate(onFound);
    };
    const HOUR = 60 * 60 * 1000;

    beforeEach(() => void check.mockReset().mockResolvedValue(null));
    afterEach(() => {
      stop();
      vi.useRealTimers();
    });

    it("tells of a newer version, and registers no service worker", async () => {
      const register = vi.fn();
      vi.stubGlobal("navigator", { serviceWorker: { register } });
      check.mockResolvedValue({ version: "9.9.9" });
      const onFound = vi.fn();
      watch(onFound);
      await vi.waitFor(() => expect(onFound).toHaveBeenCalledWith(expect.objectContaining({ version: "9.9.9" })));
      expect(register).not.toHaveBeenCalled();
      vi.unstubAllGlobals();
    });

    it("finds a version that comes out while the app runs, and one after a look that failed", async () => {
      vi.useFakeTimers();
      const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
      check.mockRejectedValueOnce(new Error("offline"));
      const onFound = vi.fn();
      watch(onFound);
      await vi.advanceTimersByTimeAsync(HOUR / 2);
      expect(warn).toHaveBeenCalled();
      expect(onFound).not.toHaveBeenCalled();
      check.mockResolvedValue({ version: "9.9.9" });
      await vi.advanceTimersByTimeAsync(HOUR);
      expect(onFound).toHaveBeenCalledWith(expect.objectContaining({ version: "9.9.9" }));
      warn.mockRestore();
    });

    it("looks as the 사용자 comes back, but not each time they switch windows", async () => {
      vi.useFakeTimers();
      watch(() => {});
      await vi.advanceTimersByTimeAsync(1000);
      globalThis.dispatchEvent(new Event("focus"));
      expect(check).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(HOUR / 3);
      globalThis.dispatchEvent(new Event("focus"));
      await vi.advanceTimersByTimeAsync(0);
      expect(check).toHaveBeenCalledTimes(2);
      await vi.advanceTimersByTimeAsync(HOUR / 3);
      const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(check).toHaveBeenCalledTimes(2);
      visibility.mockReturnValue("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(0);
      expect(check).toHaveBeenCalledTimes(3);
      visibility.mockRestore();
      stop();
      await vi.advanceTimersByTimeAsync(3 * HOUR);
      globalThis.dispatchEvent(new Event("focus"));
      expect(check).toHaveBeenCalledTimes(3);
    });
  });
});
