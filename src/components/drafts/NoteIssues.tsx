/**
 * Edits of 노트 the server did not take, one line each across the top, until
 * the 사용자 decides (ADR-0026). A title changed elsewhere is asked about on
 * the 노트's own screen while it is open (NoteTitle.tsx).
 */

import { useState, type ReactElement } from "react";
import { Link } from "@tanstack/react-router";
import { docText, parseDoc } from "../../../convex/noteDoc";
import type { Issue } from "~/lib/drafts/outbox";
import { NoticeLine } from "../layout/ConnectionNotice";
import { useDrafts, useOutbox } from "./DraftsProvider";

const LINK = "underline hover:text-foreground";

export function NoteIssues(): ReactElement {
  const issues = useOutbox((outbox) => outbox.issues());
  const asked = useOutbox((outbox) =>
    outbox
      .issues()
      .filter(({ noteId, trouble }) => trouble.kind === "titleKept" && trouble.title !== null && outbox.isOpen(noteId))
      .map(({ key }) => key)
      .join(),
  );
  return (
    <>
      {issues
        .filter(({ key }) => !asked.split(",").includes(key))
        .map((issue) => (
          <NoteIssue key={issue.key} issue={issue} />
        ))}
    </>
  );
}

function NoteIssue({ issue: { key, noteId, trouble, edit } }: { issue: Issue }): ReactElement {
  const { notes } = useDrafts();
  const [isCopied, setIsCopied] = useState(false);
  const open = (
    <Link to="/notes/$noteId" params={{ noteId }} className={LINK}>
      노트 열기
    </Link>
  );
  const drop = (
    <button type="button" className={LINK} onClick={() => notes.drop(key)}>
      버리기
    </button>
  );
  if (edit.kind === "title") {
    if (trouble.kind === "titleKept" && trouble.title === null) {
      return (
        <NoticeLine>
          노트가 다른 곳에서 지워져 제목을 「{edit.to}」(으)로 바꾸지 못했습니다.{" "}
          <button type="button" className={LINK} onClick={() => notes.drop(key)}>
            닫기
          </button>
        </NoticeLine>
      );
    }
    return trouble.kind === "titleKept" ? (
      <NoticeLine>
        「{trouble.title}」 노트의 제목을 다른 곳에서 먼저 바꿨습니다. 내가 쓴 제목은 「{edit.to}」입니다. {open}
      </NoticeLine>
    ) : (
      <NoticeLine>
        노트의 제목 「{edit.to}」을(를) 저장하지 못했습니다. {open} {drop}
      </NoticeLine>
    );
  }
  const copy = () =>
    navigator.clipboard.writeText(docText(parseDoc(edit.doc))).then(
      () => setIsCopied(true),
      () => setIsCopied(false),
    );
  return (
    <NoticeLine>
      {trouble.kind === "tooLarge"
        ? `「${edit.title}」 노트가 너무 커서 저장하지 못했습니다.`
        : `「${edit.title}」 노트의 글을 저장하지 못했습니다.`}{" "}
      이 기기에는 남아 있습니다. {open}{" "}
      <button type="button" className={LINK} onClick={() => void copy()}>
        {isCopied ? "복사했습니다" : "글 복사"}
      </button>{" "}
      {drop}
    </NoticeLine>
  );
}
