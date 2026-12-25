/**
 * Puts the files whose editor closed first into the bodies of their 노트, and
 * says which could not be (zk-note#115).
 */

import { Link } from "@tanstack/react-router";
import { type ReactElement, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { WaitingFile } from "~/lib/drafts/left-files.ts";
import { placeIn, withAttachmentAt } from "~/lib/editor/attachment-place.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { attachFailure, NotAttachedError } from "../editor/attach-failure.ts";
import { useDrafts } from "./drafts-context.ts";
import { StayingNotice } from "./StayingNotice.tsx";
import { IfReadable, useUnopenedBody } from "./unopened-body.tsx";

interface Failure {
  noteId: Id<"notes">;
  text: string;
}

export function PutLeftFilesIn(): ReactElement {
  const { outbox, leftFiles } = useDrafts();
  const files = useSyncExternalStore(leftFiles.subscribe, leftFiles.unattended, leftFiles.unattended);
  const [failures, setFailures] = useState<Failure[]>([]);
  const fail = (file: WaitingFile, error: unknown) => {
    if (outbox.isGivenUp(file.noteId)) {
      return leftFiles.letGo(file, "done");
    }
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
              // biome-ignore lint/suspicious/noArrayIndexKey: one is only ever added last, and two may say the same.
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
  const { leftFiles } = useDrafts();
  const { outcome } = file;
  const body = useUnopenedBody(file.noteId);

  // Before anything else can change the body just rendered.
  useLayoutEffect(() => {
    // An editor may have taken it since, and an effect may run twice.
    if (outcome === null || !leftFiles.unattended().includes(file)) {
      return;
    }
    if ("error" in outcome) {
      return onFail(outcome.error);
    }
    if (body.state === "unknown") {
      return;
    }
    if (body.state === "inTrash") {
      return onFail(new NotAttachedError("inTrash"));
    }
    let { place } = file;
    body.change((doc) => {
      place = placeIn(doc, file.place);
      return withAttachmentAt(doc, place, outcome.attachmentId);
    });
    leftFiles.putIn(file, place);
  });
  return null;
}
