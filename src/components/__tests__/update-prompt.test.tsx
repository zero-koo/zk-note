import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { PendingUpdate } from "~/lib/platform/types";
import { guardReload } from "~/lib/reload";
import { UpdatePrompt } from "../UpdatePrompt";

let find: (update: PendingUpdate) => void;
const platform = { watchForUpdate: (onFound: typeof find) => ((find = onFound), () => {}) };
vi.mock("~/lib/platform", () => ({ usePlatform: () => platform }));

const installAndRelaunch = vi.fn(async () => {});
const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));

beforeEach(() => {
  installAndRelaunch.mockClear();
  render(
    <>
      <textarea aria-label="댓글" data-lost-on-reload="" />
      <UpdatePrompt />
    </>,
  );
});
afterEach(cleanup);

describe("UpdatePrompt", () => {
  it("shows nothing until a version is found, and applies it only when told to", async () => {
    expect(screen.queryByRole("status")).toBeNull();
    act(() => find({ installAndRelaunch, installLabel: "다시 불러오기" }));
    expect(screen.getByRole("status").textContent).toContain("새 버전이 있습니다.");
    expect(installAndRelaunch).not.toHaveBeenCalled();
    await press("다시 불러오기");
    expect(installAndRelaunch).toHaveBeenCalledOnce();
  });

  it("puts off a version, and tells of the next", async () => {
    act(() => find({ version: "1.0.0", installAndRelaunch, installLabel: "다시 불러오기" }));
    await press("나중에");
    expect(screen.queryByRole("status")).toBeNull();
    act(() => find({ version: "1.0.1", installAndRelaunch, installLabel: "다시 불러오기" }));
    expect(screen.getByRole("status").textContent).toContain("1.0.1");
  });

  it("asks once more when text not submitted would be lost", async () => {
    fireEvent.change(screen.getByLabelText("댓글"), { target: { value: "쓰다 만 댓글" } });
    act(() => find({ installAndRelaunch, installLabel: "다시 불러오기" }));
    await press("다시 불러오기");
    expect(installAndRelaunch).not.toHaveBeenCalled();
    expect(screen.getByRole("status").textContent).toContain("사라집니다");
    await press("버리고 다시 시작");
    expect(installAndRelaunch).toHaveBeenCalledOnce();
  });

  it("asks once more when an edit could not be saved", async () => {
    const release = guardReload(async () => false);
    act(() => find({ installAndRelaunch, installLabel: "다시 불러오기" }));
    await press("다시 불러오기");
    expect(installAndRelaunch).not.toHaveBeenCalled();
    release();
  });

  it("can be tried again after a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    installAndRelaunch.mockRejectedValueOnce(new Error("no"));
    act(() => find({ installAndRelaunch, installLabel: "다시 불러오기" }));
    await press("다시 불러오기");
    await press("다시 불러오기");
    expect(installAndRelaunch).toHaveBeenCalledTimes(2);
  });
});
