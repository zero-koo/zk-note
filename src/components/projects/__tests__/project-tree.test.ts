import { describe, expect, it } from "vitest";
import { type ProjectNode, projectTree } from "../project-tree.ts";

interface Named {
  name: string;
}

const bare = (name: string) => name.replace(/ *\/ */gu, "/");

/** One line per row, a step in for each it is under; a 묶음 without a 프로젝트 in brackets. */
const lines = (nodes: ProjectNode<Named>[], depth = 0): string[] =>
  nodes.flatMap(({ name, path, project, children }) => [
    `${"  ".repeat(depth)}${project ? name : `[${name}]`}${project && bare(project.name) !== bare(path) ? " (misplaced)" : ""}`,
    ...lines(children, depth + 1),
  ]);
const tree = (...names: string[]) => lines(projectTree(names.map((name) => ({ name }))));

describe("projectTree", () => {
  it("puts those that share a beginning in one 묶음, where the first of them came", () => {
    expect(tree("zk/note", "blog", "zk/community")).toEqual(["[zk]", "  note", "  community", "blog"]);
  });

  it("makes a 묶음 for one alone, and one for each step", () => {
    expect(tree("a/b/c")).toEqual(["[a]", "  [b]", "    c"]);
  });

  it("heads the 묶음 with the 프로젝트 of its name, whichever came first", () => {
    expect(tree("zk", "zk/note")).toEqual(["zk", "  note"]);
    expect(tree("zk/note", "zk")).toEqual(["zk", "  note"]);
    expect(tree("a/b/c", "a/b", "a")).toEqual(["a", "  b", "    c"]);
  });

  it("keeps a name whole that has nothing before, after or between its slashes", () => {
    const odd = ["/a", "a/", "a//b", "a/ /b", "/", "//"];
    expect(tree("a", "a/b", ...odd)).toEqual(["a", "  b", ...odd]);
  });

  it("takes no notice of blanks around a slash", () => {
    expect(tree("zk / note", "zk/community", "zk")).toEqual(["zk", "  note", "  community"]);
  });

  it("keeps two names that differ only in blanks apart, the odd one whole, whichever came first", () => {
    expect(tree("zk/note", "zk / note")).toEqual(["[zk]", "  note", "  zk / note"]);
    expect(tree("zk / note", "zk/note", "zk /note")).toEqual(["[zk]", "  zk / note", "  note", "  zk /note"]);
  });

  it("gives the place to the same one of two whichever came first", () => {
    expect(tree("zk /note", "zk/ note")).toEqual(["[zk]", "  note", "  zk/ note"]);
    expect(tree("zk/ note", "zk /note")).toEqual(["[zk]", "  zk/ note", "  note"]);
  });

  it("does not take a name that only begins alike for one of the 묶음", () => {
    expect(tree("zk/note", "zk-note", "ZK/a")).toEqual(["[zk]", "  note", "zk-note", "[ZK]", "  a"]);
  });

  it("knows every 프로젝트 below, however deep, and not the one that heads it", () => {
    const [zk] = projectTree([{ name: "zk" }, { name: "zk/a/b" }, { name: "zk/c" }]);
    expect(zk.below.map(({ name }) => name)).toEqual(["zk/a/b", "zk/c"]);
  });
});
