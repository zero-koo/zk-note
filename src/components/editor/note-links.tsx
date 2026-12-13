/**
 * What a 노트 link needs from the screen around the editor: its target's
 * current title, and a way to open it. Node views render inside the editor,
 * so they reach this through context rather than props.
 */

import { createContext, useContext, type MouseEvent, type ReactElement } from "react";
import { NodeViewWrapper, type ReactNodeViewProps } from "@tiptap/react";
import type { WikiLinkAttrs } from "~/lib/editor/wiki-link";

export interface NoteLinks {
  /** Linked id → current title, or null when the target is gone. Absent = not looked up yet. */
  titles: ReadonlyMap<string, string | null>;
  open: (noteId: string) => void;
}

export const NoteLinksContext = createContext<NoteLinks>({
  titles: new Map(),
  open: () => {},
});

type LinkState = "linked" | "broken" | "unlinked" | "loading";

function linkState(noteId: string | null, titles: NoteLinks["titles"]): LinkState {
  if (noteId === null) return "unlinked";
  if (!titles.has(noteId)) return "loading";
  return titles.get(noteId) === null ? "broken" : "linked";
}

const LINK_HINT: Record<LinkState, string | undefined> = {
  linked: undefined,
  loading: undefined,
  broken: "연결된 노트가 지워졌습니다",
  unlinked: "어떤 노트와도 연결되지 않은 링크입니다",
};

export function WikiLinkView({ node }: ReactNodeViewProps): ReactElement {
  const { titles, open } = useContext(NoteLinksContext);
  const { target, noteId } = node.attrs as WikiLinkAttrs;
  const state = linkState(noteId, titles);
  // The name in the node trails a rename until the sync lands; the title
  // from the query is the current one.
  const shown = (noteId && titles.get(noteId)) || target;

  return (
    <NodeViewWrapper
      as="span"
      className="wiki-link"
      data-link-state={state}
      title={LINK_HINT[state]}
      role={state === "linked" ? "link" : undefined}
      onClick={(event: MouseEvent) => {
        if (state !== "linked" || !noteId) return;
        event.preventDefault();
        open(noteId);
      }}
    >
      [[{shown}]]
    </NodeViewWrapper>
  );
}
