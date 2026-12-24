/** 프로젝트 as their names put them (ADR-0022): `zk/note` under `zk`. Pure functions only. */

export interface ProjectNode<P> {
  /** The name down to here. No two nodes of a tree have the same one. */
  path: string;
  /** Its own part of the name, without what it is under. */
  name: string;
  /** The 프로젝트 with this very name. A node without one is only a 묶음. */
  project?: P;
  children: ProjectNode<P>[];
  /** Every 프로젝트 below it, however deep. */
  below: P[];
}

/** Each 프로젝트 in the tree once. Siblings are in the order the first of each came in. */
export function projectTree<P extends { name: string }>(projects: readonly P[]): ProjectNode<P>[] {
  const nodes = new Map<string, ProjectNode<P>>();
  const top: ProjectNode<P>[] = [];
  for (const project of projects) {
    const parts = partsOf(project.name);
    let siblings = top;
    parts.forEach((name, i) => {
      const path = parts.slice(0, i + 1).join("/");
      let node = nodes.get(path);
      if (node === undefined) {
        node = { path, name, children: [], below: [] };
        nodes.set(path, node);
        siblings.push(node);
      }
      if (i === parts.length - 1) node.project = project;
      else node.below.push(project);
      siblings = node.children;
    });
  }
  return top;
}

/** A name with nothing before, after or between its `/` stays whole, or `a/` and `a` would be one row. */
function partsOf(name: string): string[] {
  const parts = name.split("/");
  return parts.some((part) => part.trim() === "") ? [name] : parts;
}
