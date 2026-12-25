/** A file whose editor closed has one owner until it ends: this list or an editor (zk-note#115). */
import { expect, it, vi } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel.js";
import { createLeftFiles } from "../left-files.ts";

const [NOTE, LOCAL] = ["n1", "local-1"] as Id<"notes">[];
const settles = () => new Promise((resolve) => setTimeout(resolve));
const left = (index = 0, id: Promise<string> = Promise.resolve("a1")) => ({
  attaching: { file: new File(["x"], "표.pdf"), id, end: vi.fn() },
  place: { index, isEmptyLine: false },
});
const open = () => createLeftFiles((id) => (id === LOCAL ? NOTE : id));

it("is held back while an editor has the 노트 open, by whichever id", async () => {
  const files = open();
  const file = left();
  files.leave(LOCAL, file);
  await settles();
  expect(files.unattended()).toMatchObject([{ outcome: { attachmentId: "a1" } }]);
  const closes = files.attend(NOTE);
  expect(files.unattended()).toEqual([]);
  closes();
  expect(files.unattended()).toHaveLength(1);
  expect(files.take(NOTE)[0].attaching).toBe(file.attaching);
  expect(files.unattended()).toEqual([]);
  expect(file.attaching.end).not.toHaveBeenCalled();
});

it("moves the others of the 노트 on when one goes in, and ends each once it is known how", async () => {
  const files = open();
  const [first, second, elsewhere] = [left(1), left(2, Promise.reject(new Error("offline"))), left(1)];
  files.leave(NOTE, first);
  files.leave(NOTE, second);
  files.leave("n2" as Id<"notes">, elsewhere);
  await settles();
  files.putIn(files.unattended()[0], { index: 1, isEmptyLine: false });
  expect(files.unattended().map(({ place }) => place.index)).toEqual([3, 1]);
  files.letGo(files.unattended()[0], "told");
  expect(first.attaching.end).toHaveBeenCalledWith("done");
  expect(second.attaching.end).toHaveBeenCalledWith("told");
  expect(elsewhere.attaching.end).not.toHaveBeenCalled();
});

it("says next time what a session that ended left, and what an editor leaves after it", () => {
  const files = open();
  const [before, after] = [left(), left()];
  files.leave(NOTE, before);
  files.close();
  files.leave(NOTE, after);
  expect(before.attaching.end).toHaveBeenCalledWith("lost");
  expect(after.attaching.end).toHaveBeenCalledWith("lost");
  expect(files.unattended()).toEqual([]);
});
