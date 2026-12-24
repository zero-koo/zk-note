/**
 * Turning the flat `tree.get` result into the hierarchy the 사이드바 draws.
 *
 * Pure on purpose — the rules here (what sits at root, in which order, where a
 * 폴더 may be moved to) are the part worth testing, and they do not need a
 * renderer to be tested.
 */
import type { Id } from "../../../convex/_generated/dataModel";
import type { TreeFolder, TreeNote } from "../../../convex/tree";

export type { TreeFolder, TreeNote };

export type FolderNode = {
  folder: TreeFolder;
  folders: FolderNode[];
  notes: TreeNote[];
};

export type Tree = { folders: FolderNode[]; notes: TreeNote[] };

const byName = new Intl.Collator("ko", { numeric: true }).compare;

/**
 * Build the hierarchy. 폴더 sort by `sortOrder` (creation time unless set),
 * 노트 by title.
 *
 * Anything whose parent is not in the list lands at root instead of vanishing:
 * the list is capped (LIST_LIMIT), so a parent can be missing from it while
 * the child is not — hiding the child would look like data loss.
 */
export function buildTree(folders: TreeFolder[], notes: TreeNote[]): Tree {
  const nodes = new Map<Id<"folders">, FolderNode>(folders.map((folder) => [folder._id, { folder, folders: [], notes: [] }]));
  const root: Tree = { folders: [], notes: [] };

  for (const node of nodes.values()) {
    const parentId = node.folder.parentId;
    const parent = parentId === undefined ? undefined : nodes.get(parentId);
    (parent ?? root).folders.push(node);
  }
  for (const note of notes) {
    const parent = note.folderId === undefined ? undefined : nodes.get(note.folderId);
    (parent ?? root).notes.push(note);
  }

  const sort = (level: Tree) => {
    level.folders.sort((a, b) => a.folder.sortOrder - b.folder.sortOrder || byName(a.folder.name, b.folder.name));
    level.notes.sort((a, b) => byName(a.title, b.title));
    level.folders.forEach(sort);
  };
  sort(root);
  return root;
}

export type MoveTarget = { id: Id<"folders"> | undefined; label: string };

/**
 * Where something may be moved to, in tree order, root first. Labels are
 * indented by depth so a flat `<select>` still reads as a tree.
 *
 * When moving a 폴더, pass its id: it and everything under it are left out,
 * because filing a 폴더 inside itself would cut it off from the root. The
 * backend refuses that too — this only keeps the option from being offered.
 */
export function moveTargets(tree: Tree, moving?: Id<"folders">): MoveTarget[] {
  const targets: MoveTarget[] = [{ id: undefined, label: "최상위" }];
  const walk = (level: FolderNode[], depth: number) => {
    for (const node of level) {
      if (node.folder._id === moving) continue;
      targets.push({
        id: node.folder._id,
        label: `${"  ".repeat(depth)}${node.folder.name}`,
      });
      walk(node.folders, depth + 1);
    }
  };
  walk(tree.folders, 1);
  return targets;
}

/**
 * Whether dropping a 폴더 on `target` is allowed — the drag-and-drop twin of
 * `moveTargets`. `undefined` target means root.
 */
export function canMoveFolder(folders: TreeFolder[], moving: Id<"folders">, target: Id<"folders"> | undefined): boolean {
  return target === undefined || !pathTo(folders, target).includes(moving);
}

/** A 폴더 and every 폴더 it is in, itself first. */
export function pathTo(folders: TreeFolder[], id: Id<"folders">): Id<"folders">[] {
  const parentOf = new Map(folders.map((f) => [f._id, f.parentId]));
  const path: Id<"folders">[] = [];
  let cursor: Id<"folders"> | undefined = id;
  while (cursor !== undefined && !path.includes(cursor)) {
    path.push(cursor);
    cursor = parentOf.get(cursor);
  }
  return path;
}
