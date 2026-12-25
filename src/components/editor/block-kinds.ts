/** How the kinds of blocks are drawn, the same in the slash menu and the block menu (DESIGN.md 「블록 메뉴」). */

import { type BlockKind, KIND_NAME } from "~/lib/editor/kinds.ts";
import type { IconName } from "../layout/icons.tsx";

interface KindLook {
  /** What follows its name in "turned into". */
  particle: "로" | "으로";
  icon: IconName;
}

export const KIND_LOOK: Record<BlockKind, KindLook> = {
  paragraph: { particle: "으로", icon: "type" },
  heading1: { particle: "로", icon: "heading1" },
  heading2: { particle: "로", icon: "heading2" },
  heading3: { particle: "으로", icon: "heading3" },
  bulletList: { particle: "으로", icon: "list" },
  orderedList: { particle: "으로", icon: "listOrdered" },
  plainCheckbox: { particle: "로", icon: "circle" },
  task: { particle: "로", icon: "square" },
  blockquote: { particle: "으로", icon: "quote" },
  codeBlock: { particle: "으로", icon: "code" },
};

export const intoKind = (kind: BlockKind): string => KIND_NAME[kind] + KIND_LOOK[kind].particle;
