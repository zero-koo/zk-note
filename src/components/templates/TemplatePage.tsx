/**
 * One 템플릿, open for editing (DESIGN.md 「템플릿」). It is written like a 노트
 * is, with two differences: its checkboxes are no 태스크, and it takes no 첨부
 * (ADR-0046). It is saved as typing pauses, and the last save stands.
 */

import { Link, useNavigate } from "@tanstack/react-router";
import type { Editor } from "@tiptap/core";
import type { Transaction } from "@tiptap/pm/state";
import { ReactNodeViewRenderer, useEditor } from "@tiptap/react";
import { type ReactElement, useEffect, useRef, useState } from "react";
import { EditLock, useEditLock, useIsEditLocked } from "~/lib/connection.tsx";
import { isLocalId, withIds } from "~/lib/drafts/names.ts";
import { ADOPTED_DOC, adoptDoc } from "~/lib/editor/adopt-doc.ts";
import { BlockMenu } from "~/lib/editor/block-menu.ts";
import { EmojiSuggestion } from "~/lib/editor/emoji-suggestion.ts";
import { noteExtensions, storedDoc } from "~/lib/editor/extensions.ts";
import { type SlashBlock, SlashMenuExtension, TEXT_BLOCKS } from "~/lib/editor/slash-menu.ts";
import { TaskStatus } from "~/lib/editor/task-status.ts";
import { TemplatePaste } from "~/lib/editor/template.ts";
import { fromStored } from "~/lib/editor/tones.ts";
import { linkedNoteIds, unlinkedNames } from "~/lib/editor/wiki-link.ts";
import { noop } from "~/lib/noop.ts";
import { guardReload } from "~/lib/reload.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { TEMPLATE_CHECKBOX_LIMIT } from "../../../convex/limits.ts";
import { parseDoc } from "../../../convex/noteDoc.ts";
import { DAY_TOKENS, templateProblem } from "../../../convex/templateDoc.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { EditorBody } from "../editor/EditorBody.tsx";
import { createEmojiBridge } from "../editor/emoji-bridge.ts";
import { createLinkPicker, LinkPicker } from "../editor/LinkPicker.tsx";
import { NoteShape } from "../editor/NoteShape.tsx";
import { type LinkRefs, NoteLinksContext, useNoteLinks, WikiLinkView } from "../editor/note-links.tsx";
import { SelectionMenu } from "../editor/SelectionMenu.tsx";
import { createSlashMenu, SlashMenu } from "../editor/SlashMenu.tsx";
import { firstUnknown, UnknownBody } from "../editor/UnknownBody.tsx";
import { whenTypingPauses } from "../editor/use-task-sync.ts";
import { EmojiList } from "../emoji/EmojiList.tsx";
import { Icon } from "../layout/icons.tsx";
import { Loading } from "../layout/loading.tsx";
import { SaveStateText } from "../layout/save-state.tsx";
import { BACK_LINK, BUTTON, FOCUS_RING, ICON_BUTTON, PAGE } from "../layout/ui.ts";
import { useTextInPlace } from "../ui/use-text-in-place.ts";
import { TemplateMenu } from "./TemplateMenu.tsx";
import { type Template, useTemplates } from "./use-templates.ts";

/** Those of a 노트 that need no 노트 to be in. */
const SLASH_BLOCKS: SlashBlock[] = ["task", "plainCheckbox", "noteLink", ...TEXT_BLOCKS, "emoji"];

export function TemplatePage({ templateId }: { templateId: string }): ReactElement {
  const { templates, isOld } = useTemplates();
  const template = templates?.find(({ _id }) => _id === templateId);
  return (
    <main className={PAGE}>
      <Link to="/templates" className={`${BACK_LINK} mb-[16px]`}>
        <Icon name="chevronLeft" size={14} />
        템플릿
      </Link>
      {templates === undefined && (
        <Loading>
          <NoteShape />
        </Loading>
      )}
      {templates !== undefined && template === undefined && (
        <p className="text-[14px] text-muted">이 템플릿을 찾을 수 없습니다.</p>
      )}
      {template !== undefined && (
        <EditLock on={isOld}>
          <Header template={template} />
          {firstUnknown([parseDoc(template.doc)]) ? (
            <UnknownBody doc={parseDoc(template.doc)} label="템플릿 본문" />
          ) : (
            <TemplateEditor template={template} />
          )}
        </EditLock>
      )}
    </main>
  );
}

function Header({ template }: { template: Template }): ReactElement {
  const { rename, setForDaily } = useTemplates();
  const navigate = useNavigate();
  const lock = useEditLock();
  const [hasFailed, setHasFailed] = useState(false);
  const field = useTextInPlace<HTMLInputElement>({
    text: template.name,
    onSave: ({ to }) => {
      setHasFailed(false);
      rename(template._id, to).catch(() => setHasFailed(true));
    },
  });
  return (
    <header className="mb-[20px]">
      <div className="flex items-center gap-[12px]">
        <input
          {...field}
          aria-label="템플릿 이름"
          {...lock}
          // A title is there to be read, so it does not fade.
          data-locked={undefined}
          className="min-w-0 flex-1 bg-transparent text-[32px] leading-[1.25] font-bold tracking-[-0.025em] outline-none pointer-coarse:min-h-[44px] mobile:text-[26px]"
        />
        <TemplateMenu
          template={template}
          triggerClassName={ICON_BUTTON}
          onRemoved={() => void navigate({ to: "/templates" })}
        />
      </div>
      {hasFailed ? (
        <p role="alert" className="mt-[4px] text-[13px] text-danger">
          이름을 바꾸지 못했습니다. 다시 해 보세요.
        </p>
      ) : null}
      <label
        title={lock.title}
        className="mt-[8px] inline-flex pointer-coarse:min-h-[44px] items-center gap-[8px] text-[13px] text-muted"
      >
        <input
          type="checkbox"
          checked={template.isForDaily === true}
          disabled={lock.disabled}
          onChange={(event) => setForDaily(event.target.checked ? template._id : null)}
          className={`size-[14px] accent-accent ${FOCUS_RING}`}
        />
        새 데일리 노트를 이 템플릿으로 시작하기
      </label>
    </header>
  );
}

function TemplateEditor({ template }: { template: Template }): ReactElement {
  const isLocked = useIsEditLocked();
  const lock = useEditLock();
  const navigate = useNavigate();
  const [slash] = useState(createSlashMenu);
  const [emoji] = useState(createEmojiBridge);
  const [picker] = useState(createLinkPicker);
  const [extensions] = useState(() => [
    ...noteExtensions({ links: { nodeView: ReactNodeViewRenderer(WikiLinkView), picker: picker.render } }),
    SlashMenuExtension.configure({ render: slash.render, blocks: SLASH_BLOCKS }),
    EmojiSuggestion.configure({ render: emoji.render }),
    TaskStatus,
    BlockMenu,
    TemplatePaste,
  ]);
  const [refs, setRefs] = useState<LinkRefs>({ ids: [], names: [] });
  const trackLinks = ({ state }: Editor) => {
    const next = { ids: linkedNoteIds(state.doc), names: unlinkedNames(state.doc) };
    setRefs((now) => (JSON.stringify(now) === JSON.stringify(next) ? now : next));
  };
  // The editor is made a moment later, and a newer `doc` may come in between.
  const [firstDoc] = useState(template.doc);
  const editor = useEditor({
    extensions,
    content: fromStored(parseDoc(firstDoc)),
    editable: !isLocked,
    immediatelyRender: false,
    editorProps: { attributes: { class: "note-body", "aria-label": "템플릿 본문" } },
    onCreate: ({ editor: made }) => trackLinks(made),
    onUpdate: ({ editor: changed }) => trackLinks(changed),
  });
  const status = useSaving(editor, template, firstDoc);
  useEffect(() => editor?.setEditable(!isLocked, false), [editor, isLocked]);
  const links = useNoteLinks(refs, (noteId) => void navigate({ to: "/notes/$noteId", params: { noteId } }));

  const insert = (token: string) => editor?.chain().focus().insertContent(token).run();
  return (
    <>
      <SaveStateText>{STATUS_LABEL[status]}</SaveStateText>
      <div className="mb-[20px] flex flex-wrap items-center gap-[8px]">
        <button type="button" onClick={() => insert(DAY_TOKENS.date)} {...lock} className={BUTTON}>
          날짜 넣기
        </button>
        <button type="button" onClick={() => insert(DAY_TOKENS.weekday)} {...lock} className={BUTTON}>
          요일 넣기
        </button>
        <p className="text-[12px] text-subtle">노트에 넣을 때 그날의 날짜와 요일로 바뀝니다.</p>
      </div>
      {PROBLEM[status] ? (
        <p role="alert" className="mb-[12px] text-[13px] text-danger">
          {PROBLEM[status]}
        </p>
      ) : null}
      <NoteLinksContext.Provider value={links}>
        <EditorBody editor={editor} isLocked={isLocked} shows={{ templateId: template._id }} />
      </NoteLinksContext.Provider>
      <LinkPicker bridge={picker} />
      <SlashMenu bridge={slash} makesTasks={false} />
      <EmojiList source={emoji} />
      <SelectionMenu editor={editor} />
    </>
  );
}

type Status = "saved" | "saving" | "failed" | NonNullable<ReturnType<typeof templateProblem>>;

const STATUS_LABEL: Record<Status, string> = {
  saved: "저장됨",
  saving: "저장 중…",
  failed: "저장 안 됨",
  tooLarge: "저장 안 됨",
  tooManyCheckboxes: "저장 안 됨",
};

const PROBLEM: Partial<Record<Status, string>> = {
  failed: "템플릿을 저장하지 못했습니다. 조금 고치면 다시 저장합니다.",
  tooLarge: "템플릿이 너무 큽니다. 내용을 줄이면 저장합니다.",
  tooManyCheckboxes: `태스크 체크박스는 ${TEMPLATE_CHECKBOX_LIMIT}개까지 넣을 수 있습니다. 줄이면 저장합니다.`,
};

/** What was written in a 템플릿 and could not be saved, for as long as the app is open. */
const unsaved = new Map<Template["_id"], string>();

/** Saves what is written, and takes in what was saved elsewhere while nothing here waits to be. */
function useSaving(editor: Editor | null, { _id: templateId, doc }: Template, firstDoc: string): Status {
  const { save } = useTemplates();
  const { outbox } = useDrafts();
  const [status, setStatus] = useState<Status>("saved");
  /** The editor's document as it last was sent or taken in, null where that was refused, and the `doc` last taken in. */
  const settled = useRef<{ written: string | null; doc: string } | null>(null);
  /** The last save, until it is answered. */
  const inFlight = useRef<symbol | null>(null);

  const send = useRef<(source: Editor) => void>(noop);
  send.current = (source) => {
    const last = settled.current;
    if (last === null) {
      return;
    }
    const written = storedDoc(source);
    unsaved.delete(templateId);
    if (written === last.written) {
      return setStatus(inFlight.current ? "saving" : "saved");
    }
    const problem = templateProblem(parseDoc(written));
    if (problem) {
      unsaved.set(templateId, written);
      return setStatus(problem);
    }
    last.written = written;
    const turn = Symbol("a save");
    inFlight.current = turn;
    setStatus("saving");
    save(templateId, sendable(written, outbox.idOf)).then(
      () => {
        if (turn !== inFlight.current) {
          return;
        }
        inFlight.current = null;
        // What was typed since is told of when it is sent.
        if (storedDoc(source) === settled.current?.written) {
          setStatus("saved");
        }
      },
      () => {
        if (turn !== inFlight.current) {
          return;
        }
        inFlight.current = null;
        if (settled.current) {
          settled.current.written = null;
        }
        unsaved.set(templateId, written);
        setStatus("failed");
      },
    );
  };

  useEffect(() => {
    if (!editor) {
      return;
    }
    // Plugins that settle a fresh document do so on its first transaction.
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
    settled.current = { written: storedDoc(editor), doc: firstDoc };
    const left = unsaved.get(templateId);
    if (left !== undefined) {
      adoptDoc(editor, parseDoc(left));
      send.current(editor);
    }
    const onUpdate = (transaction: Transaction) => {
      if (!transaction.getMeta(ADOPTED_DOC)) {
        setStatus((now) => (now === "saved" ? "saving" : now));
      }
    };
    const stop = whenTypingPauses(editor, ADOPTED_DOC, () => send.current(editor), onUpdate);
    return () => {
      stop();
      send.current(editor);
    };
  }, [editor, templateId, firstDoc]);

  useEffect(() => {
    const last = settled.current;
    if (!editor || editor.isDestroyed || editor.view.composing || last === null || doc === last.doc) {
      return;
    }
    if (last.written === null || storedDoc(editor) !== last.written) {
      return;
    }
    if (doc !== sendable(last.written, outbox.idOf)) {
      adoptDoc(editor, parseDoc(doc));
    }
    settled.current = { written: storedDoc(editor), doc };
  }, [editor, doc, outbox]);

  const isRefused = PROBLEM[status] !== undefined;
  useEffect(() => {
    if (!isRefused) {
      return;
    }
    const ask = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", ask);
    const stopGuarding = guardReload(async () => false);
    return () => {
      window.removeEventListener("beforeunload", ask);
      stopGuarding();
    };
  }, [isRefused]);

  return status;
}

/** `doc` for the server, which knows no local id: a link to a 노트 it has yet to make goes by its name alone. */
const sendable = (doc: string, idOf: (id: Id<"notes">) => string): string =>
  withIds(doc, (localId) => {
    const id = idOf(localId as Id<"notes">);
    return isLocalId(id) ? null : id;
  });
