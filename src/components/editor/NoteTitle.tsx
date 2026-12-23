/**
 * A 노트's title as it is edited (ADR-0026). It is typed into freely and goes
 * out through the outbox. A title given elsewhere meanwhile is never written
 * over: the 노트 keeps that one, and the 사용자 is asked whether to put theirs.
 */

import { useEffect, useRef, type ReactElement, type RefObject } from "react";
import type { Doc } from "../../../convex/_generated/dataModel";
import type { Issue } from "~/lib/drafts/outbox";
import { useDrafts, useOutbox } from "../drafts/DraftsProvider";

interface NoteTitle {
  /** The title as the 사용자 last left it, sent or not. */
  current: string;
  change(title: string): void;
  /** A title of theirs that came second to one given elsewhere. */
  question: Issue | undefined;
}

/** @param inputRef  The field the title is typed in, whose value this keeps up with the server's. */
export function useNoteTitle(note: Doc<"notes">, inputRef: RefObject<HTMLInputElement | null>): NoteTitle {
  const { notes } = useDrafts();
  const unsent = useOutbox((outbox) => outbox.titles().get(note._id));
  const question = useOutbox((outbox) =>
    outbox.issues().find(({ noteId, trouble }) => noteId === note._id && trouble.kind === "titleKept" && trouble.title !== null),
  );
  const theirs = question?.trouble.kind === "titleKept" ? question.trouble.title : null;
  const server = theirs ?? note.title;
  // The title of the server's that what is in the field was typed over.
  const seen = useRef(server);

  useEffect(() => {
    const input = inputRef.current;
    if (input === null || unsent !== undefined) return;
    let isComposing = false;
    const take = () => {
      if (isComposing) return;
      input.value = server;
      seen.current = server;
    };
    // While it is being typed in, a title from elsewhere waits; an edit then
    // names the one it was made over, and is asked about.
    if (input.value === server || input.readOnly || theirs !== null || document.activeElement !== input) take();
    const onStart = () => (isComposing = true);
    const onEnd = () => (isComposing = false);
    input.addEventListener("compositionstart", onStart);
    input.addEventListener("compositionend", onEnd);
    input.addEventListener("blur", take);
    return () => {
      input.removeEventListener("compositionstart", onStart);
      input.removeEventListener("compositionend", onEnd);
      input.removeEventListener("blur", take);
    };
  }, [inputRef, unsent, server, theirs]);

  return {
    current: unsent ?? server,
    change: (title) => notes.changeTitle(note._id, seen.current, title),
    question,
  };
}

export function TitleQuestion({ question }: { question: Issue }): ReactElement | null {
  const { notes } = useDrafts();
  const { key, trouble, edit } = question;
  if (trouble.kind !== "titleKept" || edit.kind !== "title") return null;
  return (
    <p role="alert" className="text-sm">
      다른 곳에서 제목을 「{trouble.title}」(으)로 먼저 바꿨습니다. 내가 쓴 「{edit.to}」(으)로 바꿀까요?{" "}
      <button type="button" className="underline" onClick={() => notes.insistTitle(key)}>
        내 제목으로 바꾸기
      </button>{" "}
      <button type="button" className="underline" onClick={() => notes.drop(key)}>
        그대로 두기
      </button>
    </p>
  );
}
