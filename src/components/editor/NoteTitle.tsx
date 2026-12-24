/**
 * A 노트's title as it is edited (ADR-0026). It is typed into freely and goes
 * out through the outbox. A title given elsewhere meanwhile is never written
 * over: the 노트 keeps that one, and the 사용자 is asked whether to put theirs.
 */

import { useEffect, useMemo, useRef, type ReactElement, type RefObject } from "react";
import type { Doc } from "../../../convex/_generated/dataModel";
import { useDrafts, useOutbox } from "../drafts/DraftsProvider";

interface NoteTitle {
  /** The title as the 사용자 last left it, sent or not. */
  current: string;
  change(title: string): void;
  /** A title of theirs that came second to one given elsewhere. */
  question: TitleQuestion | undefined;
}
interface TitleQuestion {
  key: string;
  mine: string;
  theirs: string;
}

/** @param inputRef  The field the title is typed in, whose value this keeps up with the server's. */
export function useNoteTitle(note: Doc<"notes">, inputRef: RefObject<HTMLInputElement | null>): NoteTitle {
  const { notes } = useDrafts();
  const unsent = useOutbox((outbox) => outbox.titles().get(note._id));
  const issues = useOutbox((outbox) => outbox.issues());
  const question = useMemo(() => {
    for (const { key, noteId, edit, trouble } of issues) {
      if (noteId === note._id && edit.kind === "title" && trouble.kind === "titleKept") {
        return { key, mine: edit.to, theirs: trouble.title };
      }
    }
  }, [issues, note._id]);
  const mine = unsent ?? question?.mine;
  // The title of the server's that what is in the field was typed over.
  const seen = useRef(note.title);

  // The field holds what the 사용자 wrote until they have answered for it.
  useEffect(() => {
    const input = inputRef.current;
    if (input === null || mine !== undefined) return;
    const take = () => {
      input.value = note.title;
      seen.current = note.title;
    };
    // While it is being typed in, a title from elsewhere waits; an edit then
    // names the one it was made over, and is asked about.
    if (input.value === note.title || input.readOnly || document.activeElement !== input) take();
    input.addEventListener("blur", take);
    return () => input.removeEventListener("blur", take);
  }, [inputRef, mine, note.title]);

  return {
    current: mine ?? note.title,
    change: (title) => notes.changeTitle(note._id, seen.current, title),
    question,
  };
}

export function TitleQuestion({ question: { key, mine, theirs } }: { question: TitleQuestion }): ReactElement {
  const { notes } = useDrafts();
  return (
    <p role="alert" className="text-sm">
      다른 곳에서 제목을 「{theirs}」(으)로 먼저 바꿨습니다. 내가 쓴 「{mine}」(으)로 바꿀까요?{" "}
      <button type="button" className="underline" onClick={() => notes.insistTitle(key)}>
        내 제목으로 바꾸기
      </button>{" "}
      <button type="button" className="underline" onClick={() => notes.drop(key)}>
        그대로 두기
      </button>
    </p>
  );
}
