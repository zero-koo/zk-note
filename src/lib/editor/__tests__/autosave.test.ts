import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createAutosave, type AutosaveStatus, type NotePatch } from "../autosave";

/** A save whose completion the test controls. */
function deferredSave() {
  const calls: Array<{ patch: NotePatch; resolve: () => void; reject: (e: Error) => void }> = [];
  const save = vi.fn(
    (patch: NotePatch) =>
      new Promise<void>((resolve, reject) => calls.push({ patch, resolve, reject })),
  );
  return { save, calls };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("createAutosave", () => {
  it("merges a burst of edits into one save after the debounce", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const autosave = createAutosave({ save, delayMs: 500 });

    autosave.change({ content: "a" });
    await vi.advanceTimersByTimeAsync(300);
    autosave.change({ title: "제목" });
    autosave.change({ content: "ab" });
    await vi.advanceTimersByTimeAsync(499);
    expect(save).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith({ title: "제목", content: "ab" });
  });

  it("never runs two saves at once, and sends edits made during a save after it", async () => {
    const { save, calls } = deferredSave();
    const autosave = createAutosave({ save, delayMs: 500 });

    autosave.change({ content: "v1" });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveLength(1);

    autosave.change({ content: "v2" });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls).toHaveLength(1); // still waiting on v1

    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toHaveLength(2);
    expect(calls[1].patch).toEqual({ content: "v2" });
  });

  it("flush saves immediately and waits for everything, including an in-flight save", async () => {
    const { save, calls } = deferredSave();
    const autosave = createAutosave({ save, delayMs: 500 });

    autosave.change({ content: "v1" });
    await vi.advanceTimersByTimeAsync(500);
    autosave.change({ content: "v2" });

    let done = false;
    const flushed = autosave.flush().then(() => (done = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(false);

    calls[0].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls[1].patch).toEqual({ content: "v2" });
    expect(done).toBe(false);

    calls[1].resolve();
    await flushed;
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("keeps a failed patch and retries it with the next edit, newest fields winning", async () => {
    const { save, calls } = deferredSave();
    const statuses: AutosaveStatus[] = [];
    const autosave = createAutosave({ save, delayMs: 500, onStatus: (s) => statuses.push(s) });

    autosave.change({ title: "t", content: "v1" });
    await vi.advanceTimersByTimeAsync(500);
    calls[0].reject(new Error("offline"));
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("error");

    autosave.change({ content: "v2" });
    await vi.advanceTimersByTimeAsync(500);
    expect(calls[1].patch).toEqual({ title: "t", content: "v2" });
    calls[1].resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(statuses.at(-1)).toBe("saved");
  });

  it("does not loop on a failing save during flush", async () => {
    const save = vi.fn().mockRejectedValue(new Error("offline"));
    const autosave = createAutosave({ save, delayMs: 500 });

    autosave.change({ content: "v1" });
    await autosave.flush();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("reports pending → saving → saved", async () => {
    const statuses: AutosaveStatus[] = [];
    const autosave = createAutosave({
      save: () => Promise.resolve(),
      delayMs: 500,
      onStatus: (s) => statuses.push(s),
    });

    autosave.change({ content: "a" });
    await vi.advanceTimersByTimeAsync(500);
    expect(statuses).toEqual(["pending", "saving", "saved"]);
  });

  it("dispose drops the timer so nothing saves later", async () => {
    const save = vi.fn().mockResolvedValue(undefined);
    const autosave = createAutosave({ save, delayMs: 500 });

    autosave.change({ content: "a" });
    autosave.dispose();
    await vi.advanceTimersByTimeAsync(1000);
    expect(save).not.toHaveBeenCalled();
  });
});
