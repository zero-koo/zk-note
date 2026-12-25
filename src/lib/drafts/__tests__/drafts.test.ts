import { expect, it } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { type Drafts, openDrafts } from "../drafts.ts";
import { memoryDraftStorage } from "../storage.ts";

const NOTE = "n1" as Id<"notes">;
const edit = (drafts: Drafts, text: string) => drafts.outbox.changeBody(NOTE, "회의", text, { version: 3, saveKey: "k1" });

it("are kept on when they could not be deleted", async () => {
  const storage = memoryDraftStorage();
  const drafts = await openDrafts(storage, "u1");
  edit(drafts, "하나");
  storage.remove = () => Promise.reject(new Error("disk"));

  await expect(drafts.discard()).rejects.toThrow("disk");
  edit(drafts, "이어 쓴 글");
  await drafts.outbox.idle();
  drafts.outbox.close();
  expect((await openDrafts(storage, "u1")).outbox.body(NOTE)?.doc).toBe("이어 쓴 글");
});

it("are deleted when discarded, and one still being written does not come back", async () => {
  const storage = memoryDraftStorage();
  const others = await openDrafts(storage, "u2");
  edit(others, "남의 글");
  await others.outbox.idle();
  const drafts = await openDrafts(storage, "u1");
  edit(drafts, "하나");
  await drafts.outbox.makeAttachment(NOTE, new File(["그림"], "사진.png"));
  await others.outbox.makeAttachment(NOTE, new File(["남의 그림"], "사진.png"));

  const discarded = drafts.discard();
  edit(drafts, "늦은 편집");
  await discarded;
  edit(drafts, "더 늦은 편집");
  await drafts.outbox.idle();

  expect(await storage.list("u1")).toEqual([]);
  expect(await storage.files.ids("u1")).toEqual([]);
  expect(await storage.list("u2")).toHaveLength(2);
  expect(await storage.files.ids("u2")).toHaveLength(1);
});
