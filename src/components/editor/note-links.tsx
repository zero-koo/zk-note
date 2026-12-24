/**
 * What a 노트 link needs from the screen around the editor: its target's
 * current title, the 노트 an id-less link's name points at, and a way to open
 * a 노트. Node views render inside the editor, so they reach this through
 * context rather than props.
 */

import { createContext, useContext, type MouseEvent, type ReactElement } from "react";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import { Icon, type IconName } from "../layout/icons";
import type { WikiLinkAttrs } from "~/lib/editor/wiki-link";

export interface NoteLinks {
  /** Linked id → current title, or null when the target is gone. Absent = not looked up yet. */
  titles: ReadonlyMap<string, string | null>;
  /** Id-less link name → the one 노트 with exactly that title, or null. Absent = not looked up yet. */
  matches: ReadonlyMap<string, string | null>;
  /** Whether the 노트, now called `name`, is a 데일리 노트. */
  isDaily: (noteId: string, name: string) => boolean;
  open: (noteId: string) => void;
}

export const NoteLinksContext = createContext<NoteLinks>({
  titles: new Map(),
  matches: new Map(),
  isDaily: () => false,
  open: () => {},
});

/**
 * - linked: has an id whose 노트 exists. Click opens it.
 * - matched: no id, but exactly one 노트 has its name. Click ties the link to
 *   that 노트 — the id is saved from then on — and opens it.
 * - broken: has an id whose 노트 is gone or in the 휴지통.
 * - unlinked: no id, and no single 노트 has its name.
 * - loading: not looked up yet.
 */
type LinkState = "linked" | "matched" | "broken" | "unlinked" | "loading";

function linkState(attrs: WikiLinkAttrs, links: NoteLinks): LinkState {
  const { noteId, target } = attrs;
  if (noteId === null) {
    if (!links.matches.has(target)) return "loading";
    return links.matches.get(target) ? "matched" : "unlinked";
  }
  if (!links.titles.has(noteId)) return "loading";
  return links.titles.get(noteId) === null ? "broken" : "linked";
}

/** While not looked up yet it has the usual one, so that the name after it stays in its place. */
const LINK_ICON: Record<LinkState, IconName> = {
  linked: "file",
  matched: "file",
  loading: "file",
  broken: "fileX",
  unlinked: "fileDashed",
};

const LINK_HINT: Record<LinkState, string | undefined> = {
  linked: undefined,
  loading: undefined,
  matched: undefined,
  broken: "연결된 노트가 지워졌습니다. 휴지통에 있으면 복원할 때 다시 이어집니다",
  unlinked: "이 이름의 노트가 없거나 여러 개라 연결할 수 없습니다. [[ 로 노트를 골라 링크를 다시 넣어 주세요",
};

export function WikiLinkView({ node, updateAttributes }: ReactNodeViewProps): ReactElement {
  const links = useContext(NoteLinksContext);
  const attrs = node.attrs as WikiLinkAttrs;
  const state = linkState(attrs, links);
  // The name in the node trails a rename until the sync lands; the title
  // from the query is the current one.
  const shown = (attrs.noteId && links.titles.get(attrs.noteId)) || attrs.target;

  const target = state === "linked" ? attrs.noteId : state === "matched" ? links.matches.get(attrs.target) : null;

  return (
    <NodeViewWrapper
      as="span"
      className="wiki-link"
      data-link-state={state}
      title={LINK_HINT[state]}
      role={target ? "link" : undefined}
      onClick={(event: MouseEvent) => {
        if (!target) return;
        event.preventDefault();
        if (state === "matched") updateAttributes({ noteId: target });
        links.open(target);
      }}
    >
      <Icon name={target && links.isDaily(target, shown) ? "calendar" : LINK_ICON[state]} strokeWidth={2} />
      {shown}
    </NodeViewWrapper>
  );
}
