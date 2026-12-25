/**
 * A body or a 상세 a newer app wrote with something this one does not know
 * (ADR-0034): shown to be read, never saved, so nothing of it is lost. The
 * 지난 기록 shows a body the same way (ADR-0052).
 */

import { getSchema } from "@tiptap/core";
import type { Schema } from "@tiptap/pm/model";
import { ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { type ReactElement, useEffect, useState } from "react";
import { noteName } from "~/components/notes/note-name.ts";
import { TrashedNotice } from "~/components/notes/TrashedNotice.tsx";
import { BlockMenu } from "~/lib/editor/block-menu.ts";
import { noteExtensions } from "~/lib/editor/extensions.ts";
import { TaskFold } from "~/lib/editor/task-fold.ts";
import { TaskStatus } from "~/lib/editor/task-status.ts";
import { fromStored } from "~/lib/editor/tones.ts";
import { isKnown, knownPart } from "~/lib/editor/unknown.ts";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import type { DocNode } from "../../../convex/noteDoc.ts";
import { AttachmentView } from "./AttachmentView.tsx";
import { EditorBody, useIsFilled } from "./EditorBody.tsx";
import { NoteMeta } from "./NoteMeta.tsx";
import { useTaskSync } from "./use-task-sync.ts";

let schema: Schema | undefined;
export const noteSchema = (): Schema => {
  schema ??= getSchema(noteExtensions());
  return schema;
};

/** The first of `docs` this app cannot open for editing without losing some of it. */
export const firstUnknown = (docs: DocNode[]): DocNode | undefined => docs.find((doc) => !isKnown(noteSchema(), doc));

interface ReadBodyProps {
  doc: DocNode;
  label: string;
  className?: string;
  /** Once it is as tall as it opens. */
  onFilled?: () => void;
}

/** A body or a 상세 as a 노트 shows it, only to be read, without what this app does not know. */
export function ReadBody({ doc, label, className = "", onFilled }: ReadBodyProps): ReactElement {
  const [extensions] = useState(() => [
    ...noteExtensions({ attachments: { nodeView: ReactNodeViewRenderer(AttachmentView) } }),
    TaskFold,
    TaskStatus,
    BlockMenu,
  ]);
  const editor = useEditor(
    {
      extensions,
      content: fromStored(knownPart(noteSchema(), doc)),
      editable: false,
      immediatelyRender: false,
      editorProps: { attributes: { class: `note-body ${className}`, "aria-label": label } },
    },
    [doc],
  );
  const { isAllShown } = useTaskSync(editor, {}, { isLocked: true, canCreate: false });
  const isFilled = useIsFilled(editor, isAllShown);
  // biome-ignore lint/correctness/useExhaustiveDependencies(onFilled): Told once.
  useEffect(() => {
    if (isFilled) {
      onFilled?.();
    }
  }, [isFilled]);
  return <EditorBody editor={editor} isLocked={true} />;
}

export function UnknownBody(props: ReadBodyProps): ReactElement {
  return (
    <>
      <p role="status" className="mb-[12px] rounded-lg border bg-sidebar px-[14px] py-[10px] text-[13px] text-muted">
        새 버전에서 쓴 내용이 있어 여기서는 읽기만 할 수 있습니다. 앱을 업데이트하거나 화면을 새로 고치면 고칠 수 있습니다.
      </p>
      <ReadBody {...props} />
    </>
  );
}

export function UnknownNote({
  note,
  doc,
  isOld,
}: {
  note: Doc<"notes">;
  doc: DocNode;
  /** `note` is what the device kept. */
  isOld: boolean;
}): ReactElement {
  return (
    <article>
      {note.deletedAt !== undefined && <TrashedNotice note={note} deletedAt={note.deletedAt} isOld={isOld} />}
      <header className="mb-[28px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">
          {noteName(note.title, note.isDailyNote)}
        </h1>
        <NoteMeta note={note} />
      </header>
      <UnknownBody doc={doc} label="노트 본문" />
    </article>
  );
}
