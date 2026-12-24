/**
 * Puts the files whose editor closed first into the bodies of their 노트, and
 * says which could not be (zk-note#115).
 */

import { Component, useLayoutEffect, useState, useSyncExternalStore, type ReactElement, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { parseDoc } from "../../../convex/noteDoc";
import { useConnection } from "~/lib/connection";
import { baseAt } from "~/lib/drafts/edits";
import type { WaitingFile } from "~/lib/drafts/left-files";
import { isLocalId } from "~/lib/drafts/names";
import { withAttachmentAt } from "~/lib/editor/left-file";
import { useQueryResult } from "~/lib/query-cache";
import { attachFailure, NotAttachedError } from "../editor/use-attach";
import { useDrafts } from "./DraftsProvider";
import { StayingNotice } from "./StayingNotice";

interface Failure {
  noteId: Id<"notes">;
  text: string;
}

export function LeftFiles(): ReactElement {
  const { leftFiles } = useDrafts();
  const files = useSyncExternalStore(leftFiles.subscribe, leftFiles.unattended, leftFiles.unattended);
  const [failures, setFailures] = useState<Failure[]>([]);
  const fail = (file: WaitingFile, error: unknown) => {
    setFailures((prev) => [...prev, { noteId: file.noteId, text: attachFailure(file.attaching.file, error) }]);
    leftFiles.remove(file, false);
  };
  // One at a time: the place of the next depends on it.
  const next = files.find(({ outcome }) => outcome !== null);
  return (
    <>
      {next?.outcome && (
        <IfNoteThere key={next.key} onGone={() => fail(next, new NotAttachedError("noteGone"))}>
          <PutIn file={next} outcome={next.outcome} onFail={(error) => fail(next, error)} />
        </IfNoteThere>
      )}
      {failures.length > 0 && (
        <StayingNotice onDismiss={() => setFailures([])}>
          <p>다른 화면으로 간 뒤에 노트에 넣지 못한 파일이 있습니다.</p>
          <ul className="flex flex-col gap-1">
            {failures.map(({ noteId, text }, i) => (
              <li key={i} className="wrap-anywhere">
                {text}{" "}
                <Link to="/notes/$noteId" params={{ noteId }} className="underline">
                  노트 열기
                </Link>
              </li>
            ))}
          </ul>
        </StayingNotice>
      )}
    </>
  );
}

function PutIn({
  file,
  outcome,
  onFail,
}: {
  file: WaitingFile;
  outcome: NonNullable<WaitingFile["outcome"]>;
  onFail: (error: unknown) => void;
}): null {
  const { outbox, leftFiles } = useDrafts();
  const { isOffline } = useConnection();
  const { noteId } = file;
  const note = useQueryResult(api.notes.get, { noteId, withTrashed: true });
  const body = useQueryResult(api.notes.getBody, { noteId });
  // As an editor waits before it takes an edit (NoteEditor.tsx).
  const isOld = note.isFromDevice || body.isFromDevice || note.isAwaited || body.isAwaited;
  const isDayUnknown = note.value?.isDailyNote === true && isLocalId(note.value._id);
  const isKnown = isOffline || !(isOld || isDayUnknown);

  // Before anything else can change the body just rendered.
  useLayoutEffect(() => {
    // An editor may have taken it since, and an effect may run twice.
    if (!leftFiles.unattended().includes(file)) return;
    if ("error" in outcome) return onFail(outcome.error);
    if (!note.value || !body.value || !isKnown) return;
    if (note.value.deletedAt !== undefined) return onFail(new NotAttachedError("inTrash"));
    const { doc, base } = outbox.body(noteId) ?? { doc: body.value.doc, base: baseAt(body.value.version) };
    const next = withAttachmentAt(parseDoc(doc), file.place, outcome.attachmentId);
    outbox.changeBody(noteId, note.value.title, JSON.stringify(next), base);
    outbox.flush(noteId);
    leftFiles.remove(file, true);
  });
  return null;
}

/** The query of a 노트 deleted for good throws. */
class IfNoteThere extends Component<{ onGone: () => void; children: ReactNode }, { isGone: boolean }> {
  override state = { isGone: false };
  static getDerivedStateFromError() {
    return { isGone: true };
  }
  override componentDidCatch() {
    this.props.onGone();
  }
  override render() {
    return this.state.isGone ? null : this.props.children;
  }
}
