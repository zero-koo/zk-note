/**
 * A 노트's title as it is edited (ADR-0026). It is typed into freely and goes
 * out through the outbox. A title given elsewhere meanwhile is never written
 * over: the 노트 keeps that one, and the 사용자 is asked whether to put theirs.
 */

import { type ReactElement, type RefObject, useEffect, useMemo, useRef } from "react";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { useDrafts, useOutbox } from "../drafts/drafts-context.ts";
import { dayTitle } from "../sidebar/day-label.ts";

interface NoteTitle {
  /** The title as the 사용자 last left it, sent or not. */
  current: string;
  /** What the field shows: the day, for a 데일리 노트 still titled by its date. */
  shown: string;
  /** `shown` is not the title itself, so it cannot be typed over. */
  isFixed: boolean;
  change: (title: string) => void;
  /** A title of theirs that came second to one given elsewhere. */
  question: TitleQuestion | undefined;
}
interface TitleQuestion {
  key: string;
  mine: string;
  theirs: string;
}

/**
 * @param inputRef  The field the title is typed in, whose value this keeps up with the server's.
 * @param isAwaited  `note` is from before the server answered for its real id: a title sent since is not in it.
 */
export function useNoteTitle(
  note: Doc<"notes">,
  inputRef: RefObject<HTMLInputElement | null>,
  isAwaited: boolean,
): NoteTitle {
  const { outbox } = useDrafts();
  const unsent = useOutbox((current) => current.unsent().titles.get(current.idOf(note._id)));
  const issues = useOutbox((current) => current.issues());
  const noteId = outbox.idOf(note._id);
  const question = useMemo(() => {
    for (const { key, edit, trouble } of issues) {
      if (edit.kind === "title" && outbox.idOf(edit.noteId) === noteId && trouble.kind === "titleKept") {
        return { key, mine: edit.to, theirs: trouble.title };
      }
    }
  }, [issues, noteId, outbox]);
  const mine = unsent ?? question?.mine;
  const isFixed = mine === undefined && note.title === note.dailyNoteDate;
  const name = isFixed ? dayTitle(note.title) : note.title;
  // The title of the server's that what is in the field was typed over.
  const seen = useRef(note.title);

  // The field holds what the 사용자 wrote until they have answered for it.
  useEffect(() => {
    const input = inputRef.current;
    if (input === null || mine !== undefined || isAwaited) {
      return;
    }
    const take = () => {
      input.value = name;
      seen.current = note.title;
    };
    // While it is being typed in, a title from elsewhere waits; an edit then
    // names the one it was made over, and is asked about.
    if (input.value === name || input.readOnly || document.activeElement !== input) {
      take();
    }
    input.addEventListener("blur", take);
    return () => input.removeEventListener("blur", take);
  }, [inputRef, mine, isAwaited, note.title, name]);

  return {
    current: mine ?? note.title,
    shown: mine ?? name,
    isFixed,
    change: (title) => outbox.changeTitle(note._id, seen.current, title),
    question,
  };
}

export function TitleQuestion({ question: { key, mine, theirs } }: { question: TitleQuestion }): ReactElement {
  const { outbox } = useDrafts();
  return (
    <p role="alert" className="text-sm">
      다른 곳에서 제목을 「{theirs}」(으)로 먼저 바꿨습니다. 내가 쓴 「{mine}」(으)로 바꿀까요?{" "}
      <button type="button" className="underline" onClick={() => outbox.insist(key)}>
        내 제목으로 바꾸기
      </button>{" "}
      <button type="button" className="underline" onClick={() => outbox.drop(key)}>
        그대로 두기
      </button>
    </p>
  );
}
