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
import { placeIn, withAttachmentAt } from "~/lib/editor/attachment-place";
import { useQueryResult } from "~/lib/query-cache";
import { attachFailure, NotAttachedError } from "../editor/attach-failure";
import { useDrafts } from "./DraftsProvider";
import { StayingNotice } from "./StayingNotice";

interface Failure {
  noteId: Id<"notes">;
  text: string;
}

export function PutLeftFilesIn(): ReactElement {
  const { outbox, leftFiles } = useDrafts();
  const files = useSyncExternalStore(leftFiles.subscribe, leftFiles.unattended, leftFiles.unattended);
  const [failures, setFailures] = useState<Failure[]>([]);
  const fail = (file: WaitingFile, error: unknown) => {
    if (outbox.isGivenUp(file.noteId)) return leftFiles.letGo(file, "done");
    setFailures((prev) => [...prev, { noteId: file.noteId, text: attachFailure(file.attaching.file, error) }]);
    leftFiles.letGo(file, "told");
  };
  const arrived = files.filter(({ outcome }) => outcome !== null);
  // One at a time in each 노트: the place of the next depends on it.
  const next = arrived.filter(({ noteId }, i) => arrived.findIndex((other) => other.noteId === noteId) === i);
  return (
    <>
      {next.map((file) => (
        <IfReadable key={file.key} onUnreadable={() => fail(file, new NotAttachedError("noteUnread"))}>
          <PutIn file={file} onFail={(error) => fail(file, error)} />
        </IfReadable>
      ))}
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

function PutIn({ file, onFail }: { file: WaitingFile; onFail: (error: unknown) => void }): null {
  const { outbox, leftFiles } = useDrafts();
  const { isOffline } = useConnection();
  const { noteId, outcome } = file;
  const note = useQueryResult(api.notes.get, { noteId, withTrashed: true });
  const body = useQueryResult(api.notes.getBody, { noteId });
  // Put into a body that is about to change, it would make a 충돌 사본 for nothing.
  const isOld = note.isFromDevice || body.isFromDevice || note.isAwaited || body.isAwaited;
  const isDayUnknown = note.value?.isDailyNote === true && isLocalId(note.value._id);
  const isKnown = isOffline || !(isOld || isDayUnknown);

  // Before anything else can change the body just rendered.
  useLayoutEffect(() => {
    // An editor may have taken it since, and an effect may run twice.
    if (outcome === null || !leftFiles.unattended().includes(file)) return;
    if ("error" in outcome) return onFail(outcome.error);
    if (!note.value || !body.value || !isKnown) return;
    if (note.value.deletedAt !== undefined) return onFail(new NotAttachedError("inTrash"));
    const unsent = outbox.body(noteId);
    const doc = parseDoc(unsent?.doc ?? body.value.doc);
    const place = placeIn(doc, file.place);
    const title = unsent?.title ?? outbox.unsent().titles.get(outbox.idOf(noteId)) ?? note.value.title;
    const next = JSON.stringify(withAttachmentAt(doc, place, outcome.attachmentId));
    outbox.changeBody(noteId, title, next, unsent?.base ?? baseAt(body.value.version));
    outbox.flush(noteId);
    leftFiles.putIn(file, place);
  });
  return null;
}

/** The queries of a 노트 deleted for good throw. */
class IfReadable extends Component<{ onUnreadable: () => void; children: ReactNode }, { isUnreadable: boolean }> {
  override state = { isUnreadable: false };
  static getDerivedStateFromError() {
    return { isUnreadable: true };
  }
  override componentDidCatch(error: unknown) {
    console.error("파일을 넣을 노트를 읽지 못했습니다:", error);
    this.props.onUnreadable();
  }
  override render() {
    return this.state.isUnreadable ? null : this.props.children;
  }
}
