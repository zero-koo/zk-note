/** What this device has of an edit when the page closes is what the server was sent, and all that was typed. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel";
import { openOutbox, SEND_DELAY_MS, type Outbox } from "../outbox";
import { memoryDraftStorage } from "../storage";
import { UNANSWERING } from "./unanswering";

const NOTE = "n1" as Id<"notes">;
const base = { version: 3, saveKey: "k1" };
const write = (outbox: Outbox, text: string) => outbox.changeBody(NOTE, "회의", text, base);

/** A device whose writes are over only once `finish` is called, as many as were asked for. */
function slowStorage() {
  const storage = memoryDraftStorage();
  const { put } = storage;
  let writing: (() => void)[] = [];
  storage.put = async (...args) => {
    await new Promise<void>((resolve) => writing.push(resolve));
    await put(...args);
  };
  return {
    storage,
    async finish() {
      while (writing.length > 0) {
        const now = writing;
        writing = [];
        for (const resolve of now) resolve();
        await vi.advanceTimersByTimeAsync(0);
      }
    },
  };
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("is not sent while this device has it as it was before", async () => {
  const { storage, finish } = slowStorage();
  const outbox = await openOutbox(storage, "u1");
  const body = vi.fn(UNANSWERING.body);
  outbox.connect({ ...UNANSWERING, body });

  write(outbox, "먼저");
  write(outbox, "먼저 나중");
  outbox.flush();
  await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
  expect(body).not.toHaveBeenCalled();

  await finish();
  expect(body.mock.calls.map(([edit]) => edit.doc)).toEqual(["먼저 나중"]);
  expect((await storage.list("u1")).map(([, value]) => JSON.parse(value).edit.doc)).toEqual(["먼저 나중"]);
  outbox.close();
});

it("is sent where this device refuses to keep it", async () => {
  const storage = memoryDraftStorage();
  storage.put = () => Promise.reject(new Error("disk"));
  const outbox = await openOutbox(storage, "u1");
  const body = vi.fn(UNANSWERING.body);
  outbox.connect({ ...UNANSWERING, body });
  write(outbox, "하나");
  await vi.advanceTimersByTimeAsync(SEND_DELAY_MS);
  expect(body).toHaveBeenCalledOnce();
  outbox.close();
});

it("is all kept at once when the page is about to close, and may go out then", async () => {
  const { storage } = slowStorage();
  const now = new Map<string, string>();
  storage.haste = { put: (_userId, key, value) => void now.set(key, value), settle: async () => {} };
  const outbox = await openOutbox(storage, "u1");
  const body = vi.fn(UNANSWERING.body);
  outbox.connect({ ...UNANSWERING, body });
  write(outbox, "먼저");
  write(outbox, "먼저 나중");
  expect(outbox.isAtRisk()).toBe(true);

  outbox.keepNow();
  outbox.flush();
  expect([...now.values()].map((value) => JSON.parse(value).edit.doc)).toEqual(["먼저 나중"]);
  expect(outbox.isAtRisk()).toBe(false);
  expect(body.mock.calls.map(([edit]) => edit.doc)).toEqual(["먼저 나중"]);
  outbox.close();
});

it("is still at risk where there is no room to keep it at once", async () => {
  const { storage } = slowStorage();
  const put = () => {
    throw new Error("quota");
  };
  storage.haste = { put, settle: async () => {} };
  const outbox = await openOutbox(storage, "u1");
  write(outbox, "하나");
  outbox.keepNow();
  expect(outbox.isAtRisk()).toBe(true);
  outbox.close();
});

it("is kept when the page is about to close though it could not be before", async () => {
  const storage = memoryDraftStorage();
  storage.put = () => Promise.reject(new Error("disk"));
  const now = new Map<string, string>();
  storage.haste = { put: (_userId, key, value) => void now.set(key, value), settle: async () => {} };
  const outbox = await openOutbox(storage, "u1");
  write(outbox, "하나");
  await outbox.idle();
  expect(outbox.hasFailedToKeep()).toBe(true);

  outbox.keepNow();
  expect([...now.values()].map((value) => JSON.parse(value).edit.doc)).toEqual(["하나"]);
  expect(outbox.hasFailedToKeep()).toBe(false);
  outbox.close();
});
