/** 프로젝트 as their names put them (ADR-0022): `zk/note` under `zk`. Pure functions only. */

import { known } from "~/lib/known.ts";

export interface ProjectNode<P> {
  /** The name down to here, without the blanks around each `/`. No two nodes of a tree have the same one. */
  path: string;
  /** Its own part of the name, without what it is under. The whole of it when another 프로젝트 has its place. */
  name: string;
  /** The 프로젝트 of this name. A node without one is only a 묶음. */
  project?: P;
  children: ProjectNode<P>[];
  /** Every 프로젝트 below it, however deep. */
  below: P[];
}

/**
 * Each 프로젝트 in the tree once. Siblings are in the order the first of each
 * came in. Of names that differ only in blanks the shortest has the place, and
 * the others are in the same 묶음 by their whole names.
 */
export function projectTree<P extends { name: string }>(projects: readonly P[]): ProjectNode<P>[] {
  const nodes = new Map<string, ProjectNode<P>>();
  const top: ProjectNode<P>[] = [];
  const holders = new Map<string, string>();
  for (const { name } of projects) {
    const path = partsOf(name).join("/");
    const holder = holders.get(path);
    if (holder === undefined || name.length < holder.length || (name.length === holder.length && name < holder)) {
      holders.set(path, name);
    }
  }
  const nodeAt = (siblings: ProjectNode<P>[], path: string, name: string): ProjectNode<P> => {
    const made = nodes.get(path);
    if (made !== undefined) {
      return made;
    }
    const node = { path, name, children: [], below: [] };
    nodes.set(path, node);
    siblings.push(node);
    return node;
  };
  for (const project of projects) {
    const parts = partsOf(project.name);
    const path = parts.join("/");
    const own = known(parts.pop(), "the last part of a name");
    let siblings = top;
    parts.forEach((part, i) => {
      const group = nodeAt(siblings, parts.slice(0, i + 1).join("/"), part);
      group.below.push(project);
      siblings = group.children;
    });
    const isHolder = holders.get(path) === project.name;
    const node = isHolder ? nodeAt(siblings, path, own) : nodeAt(siblings, project.name, project.name);
    node.project = project;
  }
  return top;
}

/** A name with nothing before, after or between its `/` stays whole, or `a/` and `a` would be one row. */
function partsOf(name: string): string[] {
  const parts = name.split("/").map((part) => part.trim());
  return parts.includes("") ? [name] : parts;
}

/** A name as written, cut before the last `/` that puts it under another. */
export function cutName(name: string): { above: string; own: string } {
  const at = partsOf(name).length > 1 ? name.lastIndexOf("/") : 0;
  return { above: name.slice(0, at), own: name.slice(at) };
}
