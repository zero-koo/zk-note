import { describe, it, expect } from "vitest";
import type { Id } from "../../../../convex/_generated/dataModel";
import {
  buildTree,
  canMoveFolder,
  moveTargets,
  type TreeFolder,
  type TreeNote,
} from "../tree";

const fid = (s: string) => s as Id<"folders">;
const nid = (s: string) => s as Id<"notes">;

function folder(id: string, name: string, parent?: string, sortOrder = 0): TreeFolder {
  return { _id: fid(id), name, parentId: parent ? fid(parent) : undefined, sortOrder };
}
function note(id: string, title: string, folderId?: string): TreeNote {
  return { _id: nid(id), title, folderId: folderId ? fid(folderId) : undefined };
}

describe("buildTree", () => {
  it("nests 폴더 and 노트 under their parents", () => {
    const tree = buildTree(
      [folder("a", "가"), folder("b", "나", "a")],
      [note("n1", "루트 노트"), note("n2", "가 안", "a"), note("n3", "나 안", "b")],
    );

    expect(tree.notes.map((n) => n.title)).toEqual(["루트 노트"]);
    expect(tree.folders).toHaveLength(1);
    const a = tree.folders[0];
    expect(a.notes.map((n) => n.title)).toEqual(["가 안"]);
    expect(a.folders[0].folder.name).toBe("나");
    expect(a.folders[0].notes.map((n) => n.title)).toEqual(["나 안"]);
  });

  it("orders 폴더 by sortOrder and 노트 by title", () => {
    const tree = buildTree(
      [folder("a", "나중", undefined, 2), folder("b", "먼저", undefined, 1)],
      [note("n1", "노트 10"), note("n2", "노트 2")],
    );

    expect(tree.folders.map((f) => f.folder.name)).toEqual(["먼저", "나중"]);
    expect(tree.notes.map((n) => n.title)).toEqual(["노트 2", "노트 10"]);
  });

  it("puts children of a missing parent at root rather than hiding them", () => {
    const tree = buildTree(
      [folder("b", "고아 폴더", "gone")],
      [note("n1", "고아 노트", "gone")],
    );

    expect(tree.folders.map((f) => f.folder.name)).toEqual(["고아 폴더"]);
    expect(tree.notes.map((n) => n.title)).toEqual(["고아 노트"]);
  });
});

describe("moveTargets", () => {
  const folders = [folder("a", "가"), folder("b", "나", "a"), folder("c", "다")];

  it("offers root and every 폴더 in tree order when moving a 노트", () => {
    const targets = moveTargets(buildTree(folders, []));

    expect(targets.map((t) => t.id)).toEqual([undefined, "a", "b", "c"]);
    expect(targets.map((t) => t.label)).toEqual(["최상위", "  가", "    나", "  다"]);
  });

  it("leaves a 폴더 and its descendants out when moving that 폴더", () => {
    const targets = moveTargets(buildTree(folders, []), fid("a"));

    expect(targets.map((t) => t.id)).toEqual([undefined, "c"]);
  });
});

describe("canMoveFolder", () => {
  const folders = [folder("a", "가"), folder("b", "나", "a"), folder("c", "다")];

  it("allows root and unrelated 폴더", () => {
    expect(canMoveFolder(folders, fid("b"), undefined)).toBe(true);
    expect(canMoveFolder(folders, fid("a"), fid("c"))).toBe(true);
  });

  it("refuses the 폴더 itself and its descendants", () => {
    expect(canMoveFolder(folders, fid("a"), fid("a"))).toBe(false);
    expect(canMoveFolder(folders, fid("a"), fid("b"))).toBe(false);
  });
});
