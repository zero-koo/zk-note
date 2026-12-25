import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchInstall } from "~/lib/install.ts";
import { InstallButton } from "../InstallButton.tsx";

const platform = { isInstallable: true };
vi.mock("~/lib/platform", () => ({ usePlatform: () => platform }));

const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/27.3 Safari/605.1.15";
const FOLD = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/159.0.0.0 Mobile Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36";

function open(userAgent: string, maxTouchPoints = 0, isStandalone = false) {
  vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
  vi.spyOn(navigator, "maxTouchPoints", "get").mockReturnValue(maxTouchPoints);
  vi.spyOn(globalThis.window, "matchMedia").mockImplementation(
    (query) => ({ matches: isStandalone && query.includes("standalone") }) as MediaQueryList,
  );
  watchInstall();
  render(<InstallButton className="" />);
}
const button = () => screen.queryByRole("button", { name: "앱 설치" });
const offer = (prompt = vi.fn(async () => ({ outcome: "accepted" }))) => {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt });
  act(() => void globalThis.dispatchEvent(event));
  return { event, prompt };
};

beforeEach(() => void (platform.isInstallable = true));
afterEach(() => {
  cleanup();
  globalThis.dispatchEvent(new Event("appinstalled"));
  vi.restoreAllMocks();
});

describe("InstallButton", () => {
  it("opens the browser's own dialog where the browser offers one", async () => {
    open(WINDOWS);
    expect(button()).toBeNull();
    const { event, prompt } = offer();
    expect(event.defaultPrevented).toBe(true);
    await act(async () => void fireEvent.click(button()!));
    expect(prompt).toHaveBeenCalledOnce();
    expect(button()).toBeNull();
  });

  it("goes away once the app is installed from elsewhere", () => {
    open(WINDOWS);
    offer();
    act(() => void globalThis.dispatchEvent(new Event("appinstalled")));
    expect(button()).toBeNull();
  });

  it("shows the way on an iPad, which says it is a Mac", () => {
    open(MAC, 5);
    fireEvent.click(button()!);
    expect(screen.getByRole("dialog").textContent).toContain("홈 화면에 추가");
    expect(screen.getByRole("dialog").textContent).toContain("한 번 더");
  });

  it("shows the way on an unfolded phone, where Chrome says it is a Linux computer", () => {
    open("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36", 5);
    expect(button()).not.toBeNull();
  });

  it("shows the way on Android until the browser offers its dialog", async () => {
    open(FOLD, 5);
    fireEvent.click(button()!);
    expect(screen.getByRole("dialog").textContent).toContain("앱 설치");
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    const { prompt } = offer();
    await act(async () => void fireEvent.click(button()!));
    expect(prompt).toHaveBeenCalledOnce();
  });

  it.each([
    ["on a Mac", () => open(MAC)],
    ["in the installed app", () => open(FOLD, 5, true)],
    [
      "in the desktop app",
      () => {
        platform.isInstallable = false;
        return open(MAC, 5);
      },
    ],
  ])("is not there %s", (_, start) => {
    start();
    if (!platform.isInstallable) {
      offer();
    }
    expect(button()).toBeNull();
  });

  it.each([
    [true, 1],
    [false, 0],
  ])("asks to keep the storage only in the installed app (%s)", (isStandalone, times) => {
    const persist = vi.fn(async () => true);
    vi.stubGlobal("navigator", { userAgent: FOLD, maxTouchPoints: 5, storage: { persist } });
    vi.spyOn(globalThis.window, "matchMedia").mockReturnValue({ matches: isStandalone } as MediaQueryList);
    watchInstall();
    expect(persist).toHaveBeenCalledTimes(times);
    vi.unstubAllGlobals();
  });
});
