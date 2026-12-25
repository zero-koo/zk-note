/** Changing the body of a 노트 that no editor has open. One that has would not see it, and write over it. */

import { Component, type ReactNode } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { baseAt } from "~/lib/drafts/edits.ts";
import { isLocalId } from "~/lib/drafts/names.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { type DocNode, parseDoc } from "../../../convex/noteDoc.ts";
import { useDrafts } from "./DraftsProvider.tsx";

type UnopenedBody =
  /** Not on this device, or about to change: put into that, an edit would make a 충돌 사본 for nothing. */
  | { state: "unknown" }
  | { state: "inTrash" }
  /** `change` is for a layout effect, before anything else can change the body just rendered. */
  | { state: "ready"; change: (edit: (doc: DocNode) => DocNode) => void };

/** Must be inside `<IfReadable>`. */
export function useUnopenedBody(noteId: Id<"notes">): UnopenedBody {
  const { outbox } = useDrafts();
  const { isOffline } = useConnection();
  const { value: note, ...ofNote } = useQueryResult(api.notes.get, { noteId, withTrashed: true });
  const { value: body, ...ofBody } = useQueryResult(api.notes.getBody, { noteId });
  const isOld = ofNote.isFromDevice || ofBody.isFromDevice || ofNote.isAwaited || ofBody.isAwaited;
  const isDayUnknown = note?.isDailyNote === true && isLocalId(note._id);
  if (!(note && body) || (!isOffline && (isOld || isDayUnknown))) {
    return { state: "unknown" };
  }
  if (note.deletedAt !== undefined) {
    return { state: "inTrash" };
  }
  return {
    state: "ready",
    change(edit) {
      const unsent = outbox.body(noteId);
      const title = unsent?.title ?? outbox.unsent().titles.get(outbox.idOf(noteId)) ?? note.title;
      const next = JSON.stringify(edit(parseDoc(unsent?.doc ?? body.doc)));
      outbox.changeBody(noteId, title, next, unsent?.base ?? baseAt(body.version));
      outbox.flush(noteId);
    },
  };
}

/** The queries of a 노트 deleted for good throw. */
export class IfReadable extends Component<{ onUnreadable: () => void; children: ReactNode }, { isUnreadable: boolean }> {
  override state = { isUnreadable: false };
  static getDerivedStateFromError() {
    return { isUnreadable: true };
  }
  override componentDidCatch(error: unknown) {
    console.error("넣을 노트를 읽지 못했습니다:", error);
    this.props.onUnreadable();
  }
  override render() {
    return this.state.isUnreadable ? null : this.props.children;
  }
}
