import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingUpdate } from "~/lib/platform/types.ts";
import { guardReload } from "~/lib/reload.ts";
import { AppInfo } from "../settings/AppInfo.tsx";
import { UpdatePrompt } from "../UpdatePrompt.tsx";
import { UpdatesProvider } from "../updates.tsx";

let find: (update: PendingUpdate) => void;
const platform = {
  watchForUpdate: (onFound: typeof find) => {
    find = onFound;
    return () => {};
  },
};
vi.mock("~/lib/platform", () => ({ usePlatform: () => platform }));

const installAndRelaunch = vi.fn(async () => {});
const version = (name: string, more: Partial<PendingUpdate> = {}) =>
  act(() => find({ version: name, installAndRelaunch, installLabel: "지금 설치", ...more }));
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
const told = () => screen.queryByRole("status")?.textContent;
const open = (more = <></>) =>
  render(
    <UpdatesProvider>
      <textarea aria-label="댓글" data-lost-on-reload="" />
      <UpdatePrompt />
      {more}
    </UpdatesProvider>,
  );

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  installAndRelaunch.mockReset();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("UpdatePrompt", () => {
  it("shows nothing until a version is found, and applies it only when told to", async () => {
    open();
    expect(told()).toBeUndefined();
    version("1.0.0");
    expect(told()).toContain("새 버전 1.0.0이 있습니다.");
    expect(installAndRelaunch).not.toHaveBeenCalled();
    await press("지금 설치");
    expect(installAndRelaunch).toHaveBeenCalledOnce();
  });

  it("put off, says nothing of any version for a day, the app closed or not, and then of the newest", async () => {
    open();
    version("1.0.0");
    version("1.0.1");
    expect(told()).toContain("1.0.1");
    await press("나중에");
    version("1.0.2");
    expect(told()).toBeUndefined();

    cleanup();
    open();
    version("1.0.3");
    expect(told()).toBeUndefined();
    act(() => void vi.advanceTimersByTime(23 * 60 * 60 * 1000));
    expect(told()).toBeUndefined();
    act(() => void vi.advanceTimersByTime(60 * 60 * 1000));
    expect(told()).toContain("1.0.3");
  });

  it("put off, can still be installed from 설정", async () => {
    open(<AppInfo />);
    version("1.0.0");
    await press("나중에");
    expect(told()).toBeUndefined();
    expect(screen.getByText("1.0.0")).toBeTruthy();
    await press("지금 설치");
    expect(installAndRelaunch).toHaveBeenCalledOnce();
  });

  it("asks once more when text not submitted would be lost", async () => {
    open();
    fireEvent.change(screen.getByLabelText("댓글"), { target: { value: "쓰다 만 댓글" } });
    version("1.0.0");
    await press("지금 설치");
    expect(installAndRelaunch).not.toHaveBeenCalled();
    expect(told()).toContain("사라집니다");
    await press("버리고 다시 시작");
    expect(installAndRelaunch).toHaveBeenCalledOnce();
  });

  it("asks once more for what was written while the version came", async () => {
    open();
    let arrive = () => {};
    version("1.0.0", {
      download: () =>
        new Promise((resolve) => {
          arrive = resolve;
        }),
    });
    await press("지금 설치");
    fireEvent.change(screen.getByLabelText("댓글"), { target: { value: "받는 동안 쓴 댓글" } });
    await act(async () => arrive());
    expect(installAndRelaunch).not.toHaveBeenCalled();
    expect(told()).toContain("사라집니다");
  });

  it("takes no input once it starts to save what there is, and does again when it stays", async () => {
    open();
    let answer: (isSafe: boolean) => void = () => {};
    const release = guardReload(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    version("1.0.0");
    await press("지금 설치");
    expect(document.body.inert).toBe(true);
    await act(async () => answer(false));
    expect(document.body.inert).toBe(false);
    expect(installAndRelaunch).not.toHaveBeenCalled();
    release();
  });

  it("says that it failed, and can be tried again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    open();
    const download = vi.fn(async () => {}).mockRejectedValueOnce(new Error("offline"));
    version("1.0.0", { download });
    await press("지금 설치");
    expect(told()).toContain("바꾸지 못했습니다");
    expect(document.body.inert).toBe(false);
    await press("지금 설치");
    expect(installAndRelaunch).toHaveBeenCalledOnce();
  });
});
