/**
 * <NoteEditor /> against a stand-in for the backend: `useQuery` serves one
 * 노트 and its body, and `useMutation` records what would be saved. The
 * round trip that matters to the 사용자 — open, edit, save, open again —
 * runs through the real editor and extension set; only Convex is replaced.
 *
 * Bodies are written in the tests as HTML, plain text standing for its
 * paragraphs: `note()` turns one into the stored document. What is saved is
 * read back as markdown for readability (`savedContent()`). A stored 노트
 * holds its checkboxes as references (ADR-0014), so the markdown of a saved
 * checkbox has no title. Markdown carries no ids, so those are read from the
 * document.
 */

import { act, cleanup, fireEvent, render as renderBare, screen } from "@testing-library/react";
import type { Editor } from "@tiptap/core";
import { Editor as HeadlessEditor } from "@tiptap/core";
import { Selection } from "@tiptap/pm/state";
import { useConvex, useMutation, useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import { type ReactElement, type ReactNode, useState } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, type Mock, type MockInstance, vi } from "vitest";
import { cacheKey } from "~/lib/cache-key.ts";
import { ConnectionProvider, SLOW_MS } from "~/lib/connection.tsx";
import { createDeviceCache } from "~/lib/device-cache.ts";
import type { Drafts } from "~/lib/drafts/drafts.ts";
import { RETRY_MS } from "~/lib/drafts/outbox.ts";
import { memoryDraftStorage } from "~/lib/drafts/storage.ts";
import * as h from "~/lib/editor/__tests__/html.ts";
import { bodyKey, noteExtensions, storedDoc } from "~/lib/editor/extensions.ts";
import { toMarkdown } from "~/lib/editor/markdown.ts";
import { detailCodec } from "~/lib/editor/task-detail.ts";
import { setCheckboxStatus } from "~/lib/editor/task-status.ts";
import { writeTyped } from "~/lib/leaving.ts";
import { NEW_NOTE_TITLE } from "~/lib/note-title.ts";
import { getPlatform, PlatformProvider } from "~/lib/platform/index.tsx";
import { type PlatformAdapter, PressExpiredError } from "~/lib/platform/types.ts";
import { QueryCacheProvider } from "~/lib/query-cache.tsx";
import { memoryCacheStorage } from "~/test-cache-storage.ts";
import { mutationOf } from "~/test-mutation.ts";
import { api } from "../../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../../convex/_generated/dataModel.js";
import { type DocNode, docTaskIds } from "../../../../convex/noteDoc.ts";
import type { Status } from "../../../../convex/taskStatus.ts";
import { draftsWrapper, takingAll, testDrafts } from "../../drafts/testing.tsx";
import { SaveStateSlotContext } from "../../layout/save-state.tsx";
import type { NoteArrival } from "../../notes/note-arrival.ts";
import { NoteEditor } from "../NoteEditor.tsx";
import { EXPORT_WAIT_MS } from "../use-note-export.ts";

let drafts: Drafts;
/** Has the edits stay on the device. */
let disconnect: () => void;
const render = (ui: ReactElement) => {
  const Wrapper = draftsWrapper(drafts);
  return renderBare(ui, {
    wrapper: ({ children }) => (
      <PlatformProvider>
        <Wrapper>
          <Shell>{children}</Shell>
        </Wrapper>
      </PlatformProvider>
    ),
  });
};
/** The part of the shell a 노트 writes in: its breadcrumb line. */
function Shell({ children }: { children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  return (
    <>
      <div ref={setSlot} data-testid="breadcrumb" />
      <SaveStateSlotContext value={slot}>{children}</SaveStateSlotContext>
    </>
  );
}
// Resolved up front, so the provider shows its children on the first render.
beforeAll(async () => void (await getPlatform()));

/** jsdom loads no images. */
const MEASURED = { width: 800, height: 600 };
vi.mock("~/lib/image-size", () => ({ measureImage: async () => MEASURED, sizeOf: () => undefined }));

/** Convex hands back the same result until it changes. */
const NO_TAGS = { notes: [], cut: false };

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
  useMutation: vi.fn(),
  useConvex: vi.fn(),
}));

const NOTE_ID = "note1" as Id<"notes">;

const BODY = [
  "<h1>회의</h1>",
  h.tasks(h.task("장보기", { id: "abc123" })),
  `<p>${h.link("회의록")} 참고.</p>`,
  h.IMAGE,
  h.TABLE,
].join("");

interface Served {
  note: Doc<"notes">;
  body: { doc: string; version: number };
}

const headless = new HeadlessEditor({ extensions: noteExtensions(), content: "" });

/** Plain text as its paragraphs, one per run between blank lines; HTML as it is. */
function html(content: string): string {
  return content.startsWith("<") || content === ""
    ? content
    : content
        .split("\n\n")
        .map((p) => `<p>${p}</p>`)
        .join("");
}

/** The stored document for a body written as `content`, its checkboxes references. */
function docOf(content: string): string {
  headless.commands.setContent(html(content));
  return bodyKey(headless);
}

/**
 * A body saved before 노트 held only references: each checkbox still
 * carries the title, done-ness and detail it showed then.
 */
function snapshotDocOf(content: string): string {
  headless.commands.setContent(html(content));
  return JSON.stringify(headless.getJSON());
}

/** A 태스크's detail as stored. */
function detailOf(content: string): string {
  headless.commands.setContent(html(content));
  return detailCodec(headless).write(headless.state.doc.content);
}

/** A checkbox as a stored body holds it. */
const storedRef = (taskId: string) => ({
  type: "taskItem",
  attrs: { taskId },
  content: [{ type: "paragraph" }],
});

/** The checkboxes in the last body saved. */
function savedTasks(): DocNode[] {
  const found: DocNode[] = [];
  const walk = (node: DocNode) => {
    if (node.type === "taskItem") {
      found.push(node);
    }
    node.content?.forEach(walk);
  };
  walk(JSON.parse(saveBody.mock.calls.at(-1)?.[0].doc ?? '{"type":"doc"}'));
  return found;
}

/** The 태스크 id of every checkbox in the open editor, in order. */
function shownTaskIds(editor: Editor): (string | null)[] {
  const ids: (string | null)[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === "taskItem") {
      ids.push(node.attrs.taskId);
    }
  });
  return ids;
}

/** The 노트 links in the last body saved. */
function savedLinks(): DocNode["attrs"][] {
  const found: DocNode["attrs"][] = [];
  const walk = (node: DocNode) => {
    if (node.type === "wikiLink") {
      found.push(node.attrs);
    }
    node.content?.forEach(walk);
  };
  walk(JSON.parse(saveBody.mock.calls.at(-1)?.[0].doc ?? '{"type":"doc"}'));
  return found;
}

/** The markdown a stored document reads as. */
function markdownOf(doc: string): string {
  return toMarkdown(JSON.parse(doc));
}

function metadata(title: string): Doc<"notes"> {
  return {
    _id: NOTE_ID,
    _creationTime: 0,
    userId: "u1" as Id<"users">,
    title,
    tags: [],
    linkedNoteIds: [],
    isDailyNote: false,
    updatedAt: 0,
  };
}

/** A 노트 whose body, at version 1, is `content`. */
function note(content: string, title = "회의"): Served {
  return { note: metadata(title), body: { doc: docOf(content), version: 1 } };
}

/** A 노트 saved with its checkboxes' snapshots, before ADR-0014. */
function snapshotNote(content: string, title = "회의"): Served {
  return { note: metadata(title), body: { doc: snapshotDocOf(content), version: 1 } };
}

async function closeDrafts() {
  drafts.outbox.close();
  // The lock on its edits is let go of a moment later.
  await vi.advanceTimersByTimeAsync(1);
}

/** Opens the 사용자's unsent edits over `storage`, and sends them to the mutations below. */
async function openDrafts(storage = memoryDraftStorage()) {
  if (drafts) {
    await closeDrafts();
  }
  drafts = await testDrafts(storage);
  disconnect = drafts.outbox.connect({
    ...takingAll(),
    body: async ({ noteId, doc, base }) => {
      const result = await saveBody({ noteId, doc, baseVersion: base.version, saveKey: base.saveKey });
      return result.status === "conflict"
        ? { status: "copied", copyId: result.copyId, isNoteGone: false }
        : { status: "saved", version: result.version };
    },
    title: async ({ noteId, to }) => {
      await update({ noteId, title: to });
      return { status: "renamed" };
    },
    task: async ({ taskId, change }) => {
      if (change.kind === "title") {
        await renameTask({ taskId, title: change.to });
        changeServed(taskId, { title: change.to });
      } else if (change.kind === "status") {
        await setTaskStatus({ taskId, status: change.to });
        changeServed(taskId, { status: change.to as "todo" });
      }
      return { status: "applied", isInTrash: false };
    },
    detail: async ({ taskId, doc, base }) => {
      const result = await saveDetail({ taskId, detail: doc, baseVersion: base.version, saveKey: base.saveKey });
      return result.status === "conflict"
        ? { status: "copied", copyId: result.copyId, isTaskGone: false }
        : { status: "saved", isInTrash: false };
    },
    newDay: async ({ date }) => openDaily({ date }),
    newAttachment: async (edit) => ({ status: "made", attachmentId: await createAttachment(edit) }),
    newTask: async ({ task: { linkedDate: _, ...task } }) => ({
      status: "made",
      taskId: await createTask(task),
      without: [],
    }),
    trash: async (edit) => {
      if (edit.kind === "noteTrash") {
        await (edit.to ? trashNote : restoreNote)({ noteId: edit.noteId });
      } else if (edit.to) {
        await trashTask({ taskId: edit.taskId });
      }
      return { status: "moved" };
    },
    onCopied: vi.fn(),
  });
}

/** The 태스크 last served, which an edit the server took changes. */
let servedTasks: Backend["tasks"];
function changeServed(taskId: string, change: Partial<NonNullable<Backend["tasks"]>[string]>) {
  const task = servedTasks?.[taskId];
  if (task) {
    servedTasks = { ...servedTasks, [taskId]: { ...task, ...change } };
  }
}

let update: Mock<(args: { noteId: string; title: string }) => Promise<unknown>>;
let saveBody: Mock;
let createTask: Mock<(args: { title: string; status?: Status } & Record<string, unknown>) => Promise<Id<"tasks">>>;
let renameTask: Mock<(args: Record<string, unknown>) => Promise<unknown>>;
let saveDetail: Mock<
  (
    args: { detail: string } & Record<string, unknown>,
  ) => Promise<{ status: "saved" } | { status: "conflict"; copyId: Id<"notes"> }>
>;
let setTaskStatus: Mock<(args: Record<string, unknown>) => Promise<unknown>>;
let trashTask: Mock;
let trashNote: Mock;
let restoreNote: Mock;
let openDaily: Mock<(args: { date: string }) => Promise<Id<"notes">>>;
let openNote: Mock<(noteId: Id<"notes">) => void>;
let generateUploadUrl: ReturnType<typeof vi.fn>;
let createAttachment: ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<Id<"attachments">>>>;

interface Backend {
  /** projects.list's answer. Null is none yet. */
  projects?: Array<{ _id: string; name: string; archivedAt?: number }> | null;
  /** The 태스크 `tasks.lookup` has yet to answer about: asked for any, it says nothing. */
  unanswered?: string[];
  /** linkTargets' answer: id → current title, null when deleted. */
  titles?: Record<string, string | null>;
  /** resolveTitles' answer: exact title → the one 노트 with it. */
  byTitle?: Record<string, string>;
  /** searchTitles' answer, whatever the query. */
  candidates?: Array<{ _id: string; title: string }>;
  /** The 태스크 the slash menu's 태스크 picker finds, whatever is typed. */
  pickable?: Array<{ _id: string; title: string; status: "todo" | "in_progress" | "done" }>;
  /** attachments.get's answer by id; absent = not the 소유자's or gone. */
  attachments?: Record<string, { fileName: string; mimeType: string; size: number; url: string }>;
  /** tasks.lookup's answer: the 소유자's 태스크 by id. */
  tasks?: Record<
    string,
    {
      title: string;
      status: "todo" | "in_progress" | "done";
      detail?: string;
      detailVersion?: number;
      detailFolded?: boolean;
      /** In the 휴지통 (ADR-0017). */
      deleted?: boolean;
    }
  >;
}

/** BODY's checkbox is a 태스크 the backend knows, unless a test says otherwise. */
const BODY_TASKS: Backend["tasks"] = { abc123: { title: "장보기", status: "todo" } };

function withId<T extends object>(taskId: string, task: T | null) {
  return task && { _id: taskId, ...task };
}

/** What tasks.create made, once the editor looks its id up. */
function createdTask(taskId: string) {
  const made = createTask.mock.calls.at(-1)?.[0];
  return taskId === "newtask" && made ? { title: made.title, status: made.status } : null;
}

/** Answer each query the screen makes, by function name. */
function serve(served: Served | undefined, backend: Backend = {}) {
  const lookups = new Map<string, unknown>();
  servedTasks = backend.tasks ?? BODY_TASKS;
  vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) => {
    if (args === "skip") {
      return;
    }
    switch (getFunctionName(ref)) {
      case "notes:get":
        return served?.note;
      case "notes:getBody":
        return served?.body;
      case "tree:get":
        return { folders: [], notes: [] };
      case "tasks:forNote":
        return Object.entries(backend.tasks ?? {}).map(([taskId, task]) => withId(taskId, task));
      case "notes:linkTargets":
        return (args as { noteIds: string[] }).noteIds.map((noteId) => ({
          noteId,
          title: backend.titles?.[noteId] ?? null,
        }));
      case "notes:resolveTitles":
        return (args as { titles: string[] }).titles.map((title) => ({
          title,
          noteId: backend.byTitle?.[title] ?? null,
        }));
      case "dailyNotes:list":
      case "notes:trashed":
        return [];
      case "notes:searchTitles":
        return backend.candidates ?? [];
      case "attachments:get": {
        const { attachmentId } = args as { attachmentId: string };
        const found = backend.attachments?.[attachmentId];
        return found ? { _id: attachmentId, ...found } : null;
      }
      case "tags:list":
        return NO_TAGS;
      case "search:palette":
        return { notes: [], tasks: backend.pickable ?? [] };
      case "tasks:list":
        return backend.pickable ?? [];
      case "tasks:lookup": {
        if ((args as { taskIds: string[] }).taskIds.some((id) => backend.unanswered?.includes(id))) {
          return;
        }
        // Convex hands back the same result until it changes; so does this.
        const key = JSON.stringify(args);
        const answer = (args as { taskIds: string[] }).taskIds.map((taskId) => ({
          taskId,
          task: withId(taskId, servedTasks?.[taskId] ?? createdTask(taskId)),
        }));
        const last = lookups.get(key);
        if (last && JSON.stringify(last) === JSON.stringify(answer)) {
          return last;
        }
        lookups.set(key, answer);
        return answer;
      }
      case "projects:list":
        return backend.projects === null ? undefined : (backend.projects ?? []);
      case "favorites:list":
        return [];
      case "noteTemplates:list":
        return [];
      default:
        throw new Error(`unexpected query ${getFunctionName(ref)}`);
    }
  }) as never);
  // A one-shot query is answered from the same backend.
  const answer = vi.mocked(useQuery).getMockImplementation()!;
  vi.mocked(useConvex).mockReturnValue({
    query: async (ref: never, args: never) => answer(ref, args),
  } as never);
}

/** Where the text `text` ends in the document. */
function endOf(editor: Editor, text: string, nth = 0): number {
  const ends: number[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.isText && node.text === text) {
      ends.push(pos + node.nodeSize);
    }
  });
  return ends[nth];
}

/** TipTap hangs the editor instance on its root element. */
async function editorInstance(): Promise<Editor> {
  const el = await screen.findByLabelText("노트 본문");
  return (el as unknown as { editor: Editor }).editor;
}

/** The last body saved, read back as markdown. */
function savedContent(): string | undefined {
  const doc = saveBody.mock.calls.at(-1)?.[0].doc as string | undefined;
  return doc === undefined ? undefined : markdownOf(doc);
}

beforeEach(async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await openDrafts();
  update = vi.fn().mockResolvedValue(null);
  saveBody = vi.fn().mockImplementation(async ({ baseVersion }: { baseVersion: number }) => ({
    status: "saved",
    version: baseVersion + 1,
  }));
  createTask = vi.fn().mockResolvedValue("newtask");
  renameTask = vi.fn().mockResolvedValue(null);
  saveDetail = vi.fn().mockResolvedValue({ status: "saved" });
  setTaskStatus = vi.fn().mockResolvedValue(null);
  trashTask = vi.fn().mockResolvedValue(null);
  trashNote = vi.fn().mockResolvedValue(null);
  restoreNote = vi.fn().mockResolvedValue(null);
  openDaily = vi.fn().mockResolvedValue("daily1");
  openNote = vi.fn();
  generateUploadUrl = vi.fn().mockResolvedValue("https://upload.example/u1");
  createAttachment = vi.fn().mockResolvedValue("att-new");
  const mutations: Record<string, unknown> = {
    "tasks:update": renameTask,
    "attachments:generateUploadUrl": generateUploadUrl,
    "attachments:create": createAttachment,
  };
  vi.mocked(useMutation).mockImplementation(((ref: never) => {
    const mutation = mutations[getFunctionName(ref)];
    return mutation && mutationOf(mutation);
  }) as never);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("<NoteEditor />", () => {
  it("shows a placeholder until the 노트 arrives", () => {
    serve(undefined);
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect(document.querySelector("[data-loading]")).toBeTruthy();
    expect(screen.queryByLabelText("노트 제목")).toBeNull();
  });

  it("opens the 노트 with 태스크, 위키링크, 이미지 and 표 intact", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    const root = await screen.findByLabelText("노트 본문");
    expect(root.querySelector('ul[data-type="taskList"] > li[data-task-id="abc123"]')).toBeTruthy();
    await vi.waitFor(() => expect(root.querySelector('[data-link-state="unlinked"]')?.textContent).toBe("회의록"));
    expect(root.querySelector('img[src="https://example.convex.cloud/storage/abc"]')).toBeTruthy();
    expect(root.querySelector("table")).toBeTruthy();
    expect((screen.getByLabelText("노트 제목") as HTMLInputElement).value).toBe("회의");
  });

  it("does not save just because the 노트 was opened", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(update).not.toHaveBeenCalled();
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("saves an edit as a document, from the version it opened, after the debounce", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.setTextSelection(editor.state.doc.content.size - 1);
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>추가한 줄</p>");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveBody).toHaveBeenCalledTimes(1);
    const [saved] = saveBody.mock.calls[0];
    expect(saved).toMatchObject({ noteId: NOTE_ID, baseVersion: 1 });
    expect(JSON.parse(saved.doc).type).toBe("doc");
    const markdown = savedContent();
    expect(markdown).toContain("추가한 줄");
    // Everything that was there survives the save.
    expect(savedTasks()).toEqual([storedRef("abc123")]);
    expect(markdown).toContain("[[회의록]]");
    expect(markdown).toContain("![스크린샷](https://example.convex.cloud/storage/abc)");
    expect(markdown).toContain("| 가 | 1 |");
    expect(update).not.toHaveBeenCalled();
  });

  it("saves the next edit from the version the last save made", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    for (const line of ["하나", "둘"]) {
      act(() => {
        editor.commands.insertContentAt(editor.state.doc.content.size, `<p>${line}</p>`);
      });
      await act(() => vi.advanceTimersByTimeAsync(500));
    }

    expect(saveBody.mock.calls.map(([args]) => args.baseVersion)).toEqual([1, 2]);
  });

  it("reopens a saved 노트 with the edit in place", async () => {
    serve(note(BODY));
    const first = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>다시 열어도 남는다</p>");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    const saved: string = saveBody.mock.calls[0][0].doc;
    first.unmount();

    serve({ note: metadata("회의"), body: { doc: saved, version: 2 } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const reopened = await editorInstance();

    expect(reopened.getText()).toContain("다시 열어도 남는다");
    expect(storedDoc(reopened)).toBe(saved);
  });

  it("saves a title change", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    fireEvent.change(screen.getByLabelText("노트 제목"), { target: { value: "새 제목" } });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(update).toHaveBeenCalledWith({ noteId: NOTE_ID, title: "새 제목" });
  });

  it("saves pending edits right away when the 노트 is closed", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    fireEvent.change(screen.getByLabelText("노트 제목"), { target: { value: "닫기 직전" } });
    view.unmount();
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(update).toHaveBeenCalledWith({ noteId: NOTE_ID, title: "닫기 직전" });
  });

  it("does not reset the editor when the live query echoes a save", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>입력 중</p>");
    });
    serve(note("서버가 돌려준 옛 본문"));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect((await editorInstance()).getText()).toContain("입력 중");
  });
});

describe("저장이 받아들여지지 않을 때", () => {
  const status = () => screen.getByRole("status").textContent;

  it("does not send a body past the size limit, and says why", async () => {
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.insertContent(`<p>${"가".repeat(400_000)}</p>`);
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveBody).not.toHaveBeenCalled();
    expect(status()).toMatch(/글이 너무 큽니다/u);
  });

  it("stops saying the body was too large once a later save fails for another reason", async () => {
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => {
      editor.commands.insertContent(`<p>${"가".repeat(400_000)}</p>`);
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    saveBody.mockRejectedValue(new Error("offline"));
    act(() => {
      editor.commands.setContent("<p>짧게</p>");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(status()).toBe("저장 실패 — 이 기기에 남겨 두고 다시 보냅니다");
  });
});

describe("다른 곳에서 저장한 본문 (ADR-0014)", () => {
  const COPY_ID = "copy1" as Id<"notes">;

  /** The same 노트, with `content` saved elsewhere as `version`. */
  function savedElsewhere(content: string, version: number): Served {
    return { note: metadata("회의"), body: { doc: docOf(content), version } };
  }

  function typeAtEnd(editor: Editor, line: string) {
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, `<p>${line}</p>`);
    });
  }

  /** saveBody answering the way the backend does once another device saved `version`. */
  function refuseBelow(version: number) {
    saveBody.mockImplementation(async ({ baseVersion }: { baseVersion: number }) =>
      baseVersion < version
        ? { status: "conflict", version, copyId: COPY_ID }
        : { status: "saved", version: baseVersion + 1 },
    );
  }

  it("shows a save made elsewhere in the open 노트, without saving it back", async () => {
    serve(note("첫 줄"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    serve(savedElsewhere("첫 줄\n\n다른 기기에서 쓴 줄", 2));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect(editor.getText()).toContain("다른 기기에서 쓴 줄");
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("keeps checkboxes showing their 태스크 when it takes in a save made elsewhere", async () => {
    const BEFORE = `${h.tasks(h.task("장보기", { id: "abc123" }))}<p>가운데 줄</p>${h.tasks(h.task("장보기", { id: "abc123" }))}`;
    serve(note(BEFORE), { tasks: { abc123: { title: "장보기", status: "done", detail: detailOf("우유") } } });
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    serve(savedElsewhere(BEFORE.replace("가운데 줄", "다른 기기가 바꾼 줄"), 2), {
      tasks: { abc123: { title: "장보기", status: "done", detail: detailOf("우유") } },
    });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect(editor.getText()).toContain("다른 기기가 바꾼 줄");
    expect(root.querySelector("li[data-task-unfilled]")).toBeNull();
    expect(toMarkdown(editor.getJSON()).match(/- \[x\] 장보기\n\n\s+우유/gu)).toHaveLength(2);
    expect(shownTaskIds(editor)).toEqual(["abc123", "abc123"]);
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(saveBody).not.toHaveBeenCalled();
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
    expect(setTaskStatus).not.toHaveBeenCalled();
  });

  it("saves the next edit from the version it took in", async () => {
    serve(note("첫 줄"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    serve(savedElsewhere("첫 줄\n\n다른 기기", 4));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    typeAtEnd(editor, "이어서 쓴 줄");
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveBody.mock.calls[0][0].baseVersion).toBe(4);
    expect(savedContent()).toContain("다른 기기");
    expect(savedContent()).toContain("이어서 쓴 줄");
  });

  it("keeps the cursor where it was when another part of the 노트 changes", async () => {
    serve(note("커서가 있는 줄\n\n바뀔 줄"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => {
      editor.commands.setTextSelection(4);
    });

    serve(savedElsewhere("커서가 있는 줄\n\n다른 기기가 바꾼 줄", 2));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect(editor.getText()).toContain("다른 기기가 바꾼 줄");
    expect(editor.state.selection.from).toBe(4);
  });

  it("does not replace edits that are not saved yet", async () => {
    serve(note("첫 줄"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    typeAtEnd(editor, "아직 저장 안 한 줄");
    serve(savedElsewhere("다른 기기의 본문", 2));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect(editor.getText()).toContain("아직 저장 안 한 줄");
    expect(editor.getText()).not.toContain("다른 기기의 본문");
  });

  it("does not replace the body while 한글 is being composed, and takes it in afterwards", async () => {
    serve(note("첫 줄"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    fireEvent.compositionStart(editor.view.dom);
    expect(editor.view.composing).toBe(true);
    serve(savedElsewhere("다른 기기의 본문", 2));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    expect(editor.getText()).not.toContain("다른 기기의 본문");

    fireEvent.compositionEnd(editor.view.dom);
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(editor.getText()).toContain("다른 기기의 본문");
  });

  it("keeps a refused edit as a 충돌 사본, says so, and then shows what was saved first", async () => {
    refuseBelow(2);
    serve(note("첫 줄"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    typeAtEnd(editor, "이 기기의 편집");
    serve(savedElsewhere("다른 기기가 먼저 저장한 본문", 2));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveBody.mock.calls[0][0]).toMatchObject({ baseVersion: 1 });
    expect(savedContent()).toContain("이 기기의 편집");
    expect(screen.getByRole("alert").textContent).toMatch(/충돌 사본으로 저장했습니다/u);
    expect(editor.getText()).toContain("다른 기기가 먼저 저장한 본문");
    expect(editor.getText()).not.toContain("이 기기의 편집");
    expect(screen.getByRole("status").textContent).toBe("저장됨");

    fireEvent.click(screen.getByRole("button", { name: "충돌 사본 열기" }));
    expect(openNote).toHaveBeenCalledWith(COPY_ID);
  });

  it("sends every retry of a refused run of edits with one key, and a new key once it moves on", async () => {
    refuseBelow(2);
    serve(note("첫 줄"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    let release!: () => void;
    // The refused save is still out when the next edit arrives.
    saveBody.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          release = () => resolve({ status: "conflict", version: 2, copyId: COPY_ID });
        }),
    );

    typeAtEnd(editor, "하나");
    await act(() => vi.advanceTimersByTimeAsync(500));
    typeAtEnd(editor, "둘");
    await act(() => vi.advanceTimersByTimeAsync(500));
    serve(savedElsewhere("먼저 저장된 본문", 2));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(async () => release());
    await act(() => vi.advanceTimersByTimeAsync(0));

    typeAtEnd(editor, "셋");
    await act(() => vi.advanceTimersByTimeAsync(500));

    const calls = saveBody.mock.calls.map(([args]) => args);
    expect(calls.map((c) => c.baseVersion)).toEqual([1, 1, 2]);
    expect(calls[0].saveKey).toBe(calls[1].saveKey);
    expect(calls[2].saveKey).not.toBe(calls[0].saveKey);
    expect(markdownOf(calls[1].doc)).toContain("둘");
    expect(editor.getText()).toContain("먼저 저장된 본문");
  });
});

describe("참조만 남기기 전에 저장된 노트 (ADR-0014)", () => {
  it("keeps what is under a checkbox whose 태스크 has not been looked up yet", async () => {
    serve(snapshotNote(h.tasks(h.task("장보기", { id: "abc123" }, "<p>예전 메모</p>"))));
    const answered = vi.mocked(useQuery).getMockImplementation()!;
    vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) =>
      getFunctionName(ref) === "tasks:lookup" ? undefined : answered(ref, args)) as never);
    // With the server there, it takes no edit until they are.
    vi.mocked(useConvex).mockReturnValue({
      connectionState: () => ({ inflightMutations: 0, isWebSocketConnected: false }),
      subscribeToConnectionState: () => () => {},
    } as never);
    render(
      <ConnectionProvider isConfirmed={true}>
        <NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />
      </ConnectionProvider>,
    );
    const editor = await editorInstance();
    expect(editor.isEditable).toBe(false);
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    expect(editor.isEditable).toBe(true);

    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>추가</p>");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    // A 태스크 whose detail was never set takes this when the 노트 next opens (ADR-0012).
    expect(savedContent()).toMatch(/^- \[ \] 장보기\n\n\s+예전 메모\n+추가/u);
    expect(savedTasks()[0].attrs?.taskId).toBe("abc123");
  });
});

describe("다른 곳에서 먼저 바꾼 제목 (ADR-0026)", () => {
  const field = () => screen.getByLabelText<HTMLInputElement>("노트 제목");
  const clash = async () => {
    serve(note("글", "회의"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    drafts.outbox.connect(
      takingAll({
        body: () => new Promise(() => {}),
        title: async ({ from, to }) => {
          if (from !== "먼저 저장된 제목") {
            return { status: "kept", title: "먼저 저장된 제목" };
          }
          update({ noteId: NOTE_ID, title: to });
          return { status: "renamed" };
        },
      }),
    );
    field().focus();
    fireEvent.change(field(), { target: { value: "내 제목" } });
    await act(() => vi.advanceTimersByTimeAsync(500));
    serve(note("글", "먼저 저장된 제목"));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    return view;
  };

  it("leaves the field as the 사용자 typed it, and is asked about anew as they type on", async () => {
    await clash();
    field().blur();
    field().focus();
    // Taken from under them, it would break the Hangul being composed too.
    expect(field().value).toBe("내 제목");
    fireEvent.change(field(), { target: { value: "내 제목!" } });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(update).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("내가 쓴 「내 제목!」(으)로 바꿀까요?");
  });

  it("stays, and the 사용자 can still put theirs", async () => {
    await clash();
    expect(screen.getByRole("alert").textContent).toContain("내가 쓴 「내 제목」(으)로 바꿀까요?");
    fireEvent.click(screen.getByRole("button", { name: "내 제목으로 바꾸기" }));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(update).toHaveBeenCalledWith({ noteId: NOTE_ID, title: "내 제목" });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("stays when the 사용자 leaves it", async () => {
    await clash();
    field().blur();
    fireEvent.click(screen.getByRole("button", { name: "그대로 두기" }));
    expect(field().value).toBe("먼저 저장된 제목");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(drafts.outbox.hasUnsent()).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });

  it("is not lost to an edit made over the older one, which names what it was made over", async () => {
    serve(note("글", "회의"));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    field().focus();
    serve(note("글", "다른 기기의 제목"));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    expect(field().value).toBe("회의");
    const title = vi.fn().mockResolvedValue({ status: "renamed" });
    drafts.outbox.connect(takingAll({ title }));
    fireEvent.change(field(), { target: { value: "회의록" } });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(title).toHaveBeenCalledWith(expect.objectContaining({ from: "회의", to: "회의록" }));
  });
});

describe("보내지 못한 편집 (ADR-0026)", () => {
  function typeAtEnd(editor: Editor, line: string) {
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, `<p>${line}</p>`);
    });
  }
  const status = () => screen.getByRole("status").textContent;

  it("is on this device before it is sent, and there when the 노트 is opened again", async () => {
    const storage = memoryDraftStorage();
    await openDrafts(storage);
    saveBody.mockReturnValue(new Promise(() => {}));
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    typeAtEnd(await editorInstance(), "못 보낸 글");
    await drafts.outbox.idle();
    expect(saveBody).not.toHaveBeenCalled();
    cleanup();

    // The app starts again.
    await openDrafts(storage);
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    expect(editor.getText()).toContain("못 보낸 글");
    expect(status()).toBe("저장 중…");
  });

  it("is there when the 노트 is left and opened again in the same run", async () => {
    saveBody.mockReturnValue(new Promise(() => {}));
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    typeAtEnd(await editorInstance(), "못 보낸 글");
    cleanup();
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    expect((await editorInstance()).getText()).toContain("못 보낸 글");
  });

  it("goes on from the version the edit before it made", async () => {
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    typeAtEnd(editor, "하나");
    await act(() => vi.advanceTimersByTimeAsync(500));
    typeAtEnd(editor, "둘");
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(saveBody.mock.calls.map(([sent]) => sent.baseVersion)).toEqual([1, 2]);
    expect(status()).toBe("저장됨");
  });

  it.each(["on the way", "failed once"])("of a new checkbox makes its 태스크 only after it is saved (%s)", async (state) => {
    const storage = memoryDraftStorage();
    await openDrafts(storage);
    let answer = (_: unknown) => {};
    const pending = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    if (state === "failed once") {
      saveBody.mockRejectedValueOnce(new Error("busy"));
    }
    saveBody.mockImplementation(pending);
    drafts.outbox.changeBody(NOTE_ID, "회의", docOf(h.tasks(h.task("새 일"))), { version: 1, saveKey: "k" });
    await act(() => vi.advanceTimersByTimeAsync(600));
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(editor.getText()).toContain("새 일");
    expect(createTask).not.toHaveBeenCalled();
    await act(async () => answer({ status: "saved", version: 2 }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(createTask).toHaveBeenCalledOnce();
  });

  it("is gone from the screen too once the 사용자 throws it away", async () => {
    saveBody.mockRejectedValue(new Error("bug"));
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    typeAtEnd(editor, "버릴 글");
    await act(() => vi.advanceTimersByTimeAsync(40_000));
    act(() => drafts.outbox.drop(drafts.outbox.issues()[0].key));
    expect(editor.getText()).toBe("첫 줄");
    expect(status()).toBe("저장됨");
  });

  it("is not said to be on this device when it could not be kept", async () => {
    const storage = memoryDraftStorage();
    storage.put = () => Promise.reject(new Error("full"));
    await openDrafts(storage);
    saveBody.mockReturnValue(new Promise(() => {}));
    serve(note("첫 줄"));
    vi.mocked(useConvex).mockReturnValue({
      connectionState: () => ({ inflightMutations: 0, isWebSocketConnected: false }),
      subscribeToConnectionState: () => () => {},
    } as never);
    render(
      <ConnectionProvider isConfirmed={true}>
        <NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />
      </ConnectionProvider>,
    );
    typeAtEnd(await editorInstance(), "남기지 못한 글");
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    expect(status()).toBe("저장 중…");
  });

  it("of a tab that closed is taken into the open 노트", async () => {
    const storage = memoryDraftStorage();
    await openDrafts(storage);
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    saveBody.mockReturnValue(new Promise(() => {}));
    act(() => drafts.outbox.changeBody(NOTE_ID, "회의", docOf("다른 탭의 글"), { version: 1, saveKey: "other" }));
    expect(editor.getText()).toBe("다른 탭의 글");
    typeAtEnd(editor, "이어 쓴 글");
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(saveBody).toHaveBeenLastCalledWith(expect.objectContaining({ baseVersion: 1, saveKey: "other" }));
  });
});

describe("노트 링크", () => {
  it("shows a link by its target's current title and opens the target on click", async () => {
    serve(note(`<p>${h.link("옛 이름", "a1")} 참고</p>`), { titles: { a1: "새 이름" } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    const link = await screen.findByRole("link");
    expect(link.textContent).toBe("새 이름");

    fireEvent.click(link);
    expect(openNote).toHaveBeenCalledWith("a1");
  });

  it("does not save because a target was renamed, and carries the new name with the next edit", async () => {
    serve(note(`<p>${h.link("옛 이름", "a1")} 참고</p>`), { titles: { a1: "새 이름" } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await screen.findByRole("link");
    const editor = await editorInstance();

    await act(() => vi.advanceTimersByTimeAsync(2000));
    expect(saveBody).not.toHaveBeenCalled();

    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>덧붙임</p>");
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(savedContent()).toContain("[[새 이름]] 참고");
    expect(savedLinks()).toEqual([{ target: "새 이름", noteId: "a1" }]);
  });

  it("marks a link to a deleted 노트 as broken and does not follow it", async () => {
    serve(note(`<p>${h.link("사라진 노트", "gone")}</p>`), { titles: { gone: null } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    const root = await screen.findByLabelText("노트 본문");
    await vi.waitFor(() => expect(root.querySelector('[data-link-state="broken"]')?.textContent).toBe("사라진 노트"));
    fireEvent.click(root.querySelector('[data-link-state="broken"]')!);
    expect(openNote).not.toHaveBeenCalled();
  });

  it("marks a link without an id as not linked when no single 노트 has its name, and does not follow it", async () => {
    serve(note(`<p>${h.link("손으로 쓴 링크")}</p>`));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    const root = await screen.findByLabelText("노트 본문");
    const link = await vi.waitFor(() => {
      const found = root.querySelector('[data-link-state="unlinked"]');
      expect(found).toBeTruthy();
      return found!;
    });
    fireEvent.click(link);
    expect(openNote).not.toHaveBeenCalled();
  });

  it("follows a link without an id to the one 노트 with its name, and saves the id from then on", async () => {
    serve(note(`<p>${h.link("안녕하세요")} 와 ${h.link("없는 노트")}</p>`), {
      byTitle: { 안녕하세요: "h1" },
      titles: { h1: "안녕하세요" },
    });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    const link = await screen.findByRole("link");
    expect(link.textContent).toBe("안녕하세요");
    fireEvent.click(link);
    expect(openNote).toHaveBeenCalledWith("h1");

    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(savedContent()?.trimEnd()).toBe("[[안녕하세요]] 와 [[없는 노트]]");
    expect(savedLinks()).toEqual([
      { target: "안녕하세요", noteId: "h1" },
      { target: "없는 노트", noteId: null },
    ]);
  });

  it("opens a picker on [[ and links the chosen 노트 by id", async () => {
    serve(note(""), {
      candidates: [
        { _id: "a1", title: "회의록" },
        { _id: "b2", title: "회의록" },
      ],
    });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.chain().focus().insertContent("참고 [[회의").run();
    });
    const picker = await screen.findByRole("listbox", { name: "링크할 노트" });
    const options = await vi.waitFor(() => {
      const found = picker.querySelectorAll('[role="option"]');
      // The last one makes a new 노트.
      expect(found).toHaveLength(3);
      return found;
    });

    fireEvent.click(options[1]);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(screen.queryByRole("listbox")).toBeNull();
    expect(savedContent()?.trimEnd()).toBe("참고 [[회의록]]");
    expect(savedLinks()).toEqual([{ target: "회의록", noteId: "b2" }]);
  });

  it("puts the 노트 with exactly the typed title first, though the search left it out", async () => {
    serve(note(""), { candidates: [{ _id: "a1", title: "회의록 옛것" }], byTitle: { 회의록: "b2" } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.chain().focus().insertContent("[[회의록").run());

    await screen.findByRole("listbox", { name: "링크할 노트" });
    expect(screen.getAllByRole("option").map((option) => option.textContent)).toEqual([
      "회의록",
      "회의록 옛것",
      "새 노트 만들기 회의록",
    ]);
  });

  it("keeps the chosen 노트 chosen when the list changes around it", async () => {
    const candidates = [
      { _id: "a1", title: "회의 하나" },
      { _id: "b2", title: "회의 둘" },
    ];
    serve(note(""), { candidates });
    const { rerender } = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.chain().focus().insertContent("[[회의").run());
    await screen.findByRole("listbox", { name: "링크할 노트" });
    fireEvent.keyDown(editor.view.dom, { key: "ArrowDown" });

    serve(note(""), { candidates: [{ _id: "c3", title: "회의 셋" }, ...candidates] });
    rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    fireEvent.keyDown(editor.view.dom, { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(savedLinks()).toEqual([{ target: "회의 둘", noteId: "b2" }]);
  });

  it("offers nothing in inline code", async () => {
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.chain().focus().toggleCode().insertContent("x").run());
    act(() => editor.view.dispatch(editor.state.tr.insertText("[[1")));

    expect(editor.getHTML()).toContain("<code>x[[1</code>");
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("moves through the picker with the arrow keys and links with Enter", async () => {
    serve(note(""), {
      candidates: [
        { _id: "a1", title: "가" },
        { _id: "b2", title: "나" },
      ],
    });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.chain().focus().insertContent("[[").run();
    });
    const picker = await screen.findByRole("listbox", { name: "링크할 노트" });
    await vi.waitFor(() => expect(picker.querySelectorAll('[role="option"]')).toHaveLength(2));

    const body = screen.getByLabelText("노트 본문");
    fireEvent.keyDown(body, { key: "ArrowDown" });
    await vi.waitFor(() => expect(picker.querySelector('[aria-selected="true"]')?.textContent).toBe("나"));
    fireEvent.keyDown(body, { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(savedContent()?.trimEnd()).toBe("[[나]]");
    expect(savedLinks()).toEqual([{ target: "나", noteId: "b2" }]);
  });

  it("turns a fully typed [[name]] into an unlinked link instead of escaped text", async () => {
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.chain().focus().insertContent("[[손으로]").run();
      const { from, to } = editor.state.selection;
      editor.view.someProp("handleTextInput", (f) => f(editor.view, from, to, "]", () => editor.state.tr));
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(savedContent()?.trimEnd()).toBe("[[손으로]]");
  });
});

describe("제목과 본문 사이를 키보드로 오간다", () => {
  async function open(content = "첫 줄\n\n둘째 줄", backend?: Backend) {
    serve(note(content), backend);
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    const title = screen.getByLabelText<HTMLInputElement>("노트 제목");
    return { editor, title, body: editor.view.dom };
  }
  const put = (editor: Editor, at: number) =>
    act(() => {
      editor.commands.setTextSelection(at);
      editor.view.focus();
    });

  it.each(["Enter", "ArrowDown"])("goes from the title to the start of the body with %s", async (key) => {
    const { editor, title, body } = await open();
    put(editor, 9);
    title.focus();
    fireEvent.keyDown(title, { key });

    expect(document.activeElement).toBe(body);
    expect(editor.state.selection.from).toBe(1);
    expect(editor.getText()).toBe("첫 줄\n\n둘째 줄");
  });

  it("goes into the first checkbox's line when the body starts with one", async () => {
    const { editor, title } = await open(BODY.slice(BODY.indexOf("<ul")));
    title.focus();
    fireEvent.keyDown(title, { key: "Enter" });

    const { $from } = editor.state.selection;
    expect($from.node(-1).type.name).toBe("taskItem");
    expect($from.parentOffset).toBe(0);
  });

  it.each([
    ["while composing", { isComposing: true }],
    ["just after composing, in WebKit", { isComposing: false, keyCode: 229 }],
  ])("leaves Enter to the IME %s", async (_when, ime) => {
    const { title } = await open();
    title.focus();
    const wentOn = fireEvent.keyDown(title, { key: "Enter", ...ime });

    expect(wentOn).toBe(true);
    expect(document.activeElement).toBe(title);
  });

  it("takes the two keydowns Chrome on macOS sends for one composing Enter as one", async () => {
    const { title, body } = await open();
    title.focus();
    fireEvent.keyDown(title, { key: "Enter", isComposing: true, keyCode: 229 });
    fireEvent.keyDown(title, { key: "Enter", keyCode: 13 });
    expect(document.activeElement).toBe(title);

    fireEvent.keyUp(title, { key: "Enter" });
    fireEvent.keyDown(title, { key: "Enter", keyCode: 13 });
    expect(document.activeElement).toBe(body);
  });

  it("goes before a rule the body starts with, so typing does not replace it, and back", async () => {
    const { editor, title, body } = await open("<hr><p>글</p>");
    title.focus();
    fireEvent.keyDown(title, { key: "Enter" });
    act(() => editor.view.dispatch(editor.state.tr.insertText("앞")));
    expect(editor.getJSON().content?.map((node) => node.type)).toEqual(["paragraph", "horizontalRule", "paragraph"]);

    act(() => void editor.commands.undo());
    title.focus();
    fireEvent.keyDown(title, { key: "Enter" });
    fireEvent.keyDown(body, { key: "ArrowUp" });
    expect(document.activeElement).toBe(title);
  });

  it("goes to the title with ↑ from a 표 the body starts with", async () => {
    const { title, body } = await open(h.TABLE);
    title.focus();
    fireEvent.keyDown(title, { key: "ArrowDown" });
    expect(document.activeElement).toBe(body);
    fireEvent.keyDown(body, { key: "ArrowUp" });
    expect(document.activeElement).toBe(title);
  });

  it("leaves Shift+↓ to select in the title", async () => {
    const { title } = await open();
    title.focus();
    fireEvent.keyDown(title, { key: "ArrowDown", shiftKey: true });
    expect(document.activeElement).toBe(title);
  });

  it("goes from the first line to the end of the title with ↑, and not from the second", async () => {
    const { editor, title, body } = await open();
    put(editor, 9);
    fireEvent.keyDown(body, { key: "ArrowUp" });
    expect(document.activeElement).toBe(body);

    put(editor, 1);
    fireEvent.keyDown(body, { key: "ArrowUp" });
    expect(document.activeElement).toBe(title);
    expect(title.selectionStart).toBe(title.value.length);
  });

  it.each([
    ["the slash menu is open", "/", "블록 삽입"],
    ["the link picker is open", "[[", "링크할 노트"],
  ])("stays in the body with ↑ while %s", async (_when, typed, menu) => {
    const { editor, body } = await open("");
    act(() => void editor.chain().focus().insertContent(typed).run());
    await screen.findByRole("listbox", { name: menu });
    fireEvent.keyDown(body, { key: "ArrowUp" });
    expect(document.activeElement).toBe(body);
  });
});

describe("노트를 열 때의 커서 (zk-note#43)", () => {
  const EMPTY = note("", NEW_NOTE_TITLE);
  const title = () => screen.getByLabelText<HTMLInputElement>("노트 제목");

  async function open(served: Served, arrival?: NoteArrival, beside?: ReactElement) {
    serve(served);
    render(
      <>
        {beside}
        <NoteEditor noteId={NOTE_ID} arrival={arrival} onOpenNote={openNote} />
      </>,
    );
    return await editorInstance();
  }
  const expectAtEnd = (editor: Editor) => {
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.state.selection.eq(Selection.atEnd(editor.state.doc))).toBe(true);
  };
  const onTouch = () => {
    const matchMedia = globalThis.matchMedia.bind(globalThis.window);
    vi.spyOn(globalThis.window, "matchMedia").mockImplementation((query) =>
      query === "(pointer: coarse)"
        ? (Object.assign(new EventTarget(), { matches: true }) as MediaQueryList)
        : matchMedia(query),
    );
  };
  afterEach(() => {
    vi.restoreAllMocks();
    document.getSelection()!.removeAllRanges();
  });

  it.each([NEW_NOTE_TITLE, ""])("is in the title of an empty 노트 called %j, ready to be replaced", async (name) => {
    await open(note("", name));
    expect(document.activeElement).toBe(title());
    expect([title().selectionStart, title().selectionEnd]).toEqual([0, name.length]);
  });

  it.each([
    ["a 노트 with a body", note("첫 줄\n\n끝 줄")],
    ["a 노트 with a body and no title", note("글", NEW_NOTE_TITLE)],
    ["a 노트 with a title and no body", note("", "회의")],
    ["an empty 데일리 노트", { ...EMPTY, note: { ...EMPTY.note, isDailyNote: true, date: "2026-12-24" } }],
  ])("is at the end of the body of %s, and that saves nothing", async (_, served) => {
    expectAtEnd(await open(served));
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(saveBody).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("is on the empty line under the checkbox a body ends with", async () => {
    const editor = await open(note(h.tasks(h.task("", { id: "abc123" })), NEW_NOTE_TITLE));
    act(() => void editor.commands.insertContent("이어서"));
    expect(editor.state.doc.lastChild?.type.name).toBe("paragraph");
    expect(editor.state.doc.lastChild?.textContent).toBe("이어서");
  });

  it("opens no menu on a body left ending in / or [[", async () => {
    await open(note("글\n\n/표"));
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.queryByRole("listbox")).toBeNull();
    cleanup();
    await open(note("[[회의"));
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("is nowhere in a 노트 gone back to, or in the 휴지통", async () => {
    await open(note("글"), "looking");
    expect(document.activeElement).toBe(document.body);
    cleanup();
    await open({ ...EMPTY, note: { ...EMPTY.note, deletedAt: 1 } });
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves a field being written in, and an open menu", async () => {
    // biome-ignore lint/a11y/noAutofocus: a field that has the focus as the 노트 opens is what this is about.
    await open(note("글"), "opened", <input aria-label="다른 칸" autoFocus={true} />);
    expect(document.activeElement).toBe(screen.getByLabelText("다른 칸"));
    cleanup();
    await open(note("글"), "opened", <div role="menu" data-open="" />);
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves text being selected as it is", async () => {
    render(<p>고른 글</p>);
    document.getSelection()!.selectAllChildren(screen.getByText("고른 글"));
    await open(note("글"));
    expect(document.activeElement).toBe(document.body);
    expect(document.getSelection()!.toString()).toBe("고른 글");
  });

  it("on a touch device is only in an empty 노트 just made", async () => {
    onTouch();
    await open(note("글"));
    expect(document.activeElement).toBe(document.body);
    cleanup();
    await open(EMPTY);
    expect(document.activeElement).toBe(document.body);
    cleanup();
    // Written in since, and the page loaded again.
    await open(note("글"), "made");
    expect(document.activeElement).toBe(document.body);
    cleanup();
    await open(EMPTY, "made");
    expect(document.activeElement).toBe(title());
  });
});

describe("슬래시 메뉴", () => {
  /** Type `text` on the empty 노트's line and wait for the menu. */
  async function slash(text = "/") {
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => {
      editor.chain().focus().insertContent(text).run();
    });
    const menu = await screen.findByRole("listbox", { name: "블록 삽입" });
    return { editor, menu, body: screen.getByLabelText("노트 본문") };
  }
  const optionNames = (menu: HTMLElement) => [...menu.querySelectorAll('[role="option"]')].map((o) => o.textContent);
  const savedDoc = () => JSON.parse(saveBody.mock.calls.at(-1)?.[0].doc) as DocNode;

  it("opens on / at the start of an empty line, listing the blocks in order", async () => {
    serve(note(""));
    const { menu } = await slash();
    expect(optionNames(menu)).toEqual([
      "태스크[ ]Ctrl+Shift+9",
      "체크박스( )Ctrl+Shift+0",
      "제목 1#Ctrl+Alt+1",
      "제목 2##Ctrl+Alt+2",
      "제목 3###Ctrl+Alt+3",
      "글머리 목록-Ctrl+Shift+8",
      "번호 목록1.Ctrl+Shift+7",
      "인용>Ctrl+Shift+B",
      "코드블록```Ctrl+Alt+C",
      "표",
      "구분선---",
      "데일리 노트 링크",
      "노트 링크[[",
      "새 노트",
      "이미지·파일",
      "이모지:",
    ]);
    expect(menu.querySelector('[aria-selected="true"]')?.textContent).toBe("태스크[ ]Ctrl+Shift+9");
  });

  it("does not open for / in the middle of a line", async () => {
    serve(note("앞"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => {
      editor.chain().focus("end").insertContent("/").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(50));
    expect(screen.queryByRole("listbox", { name: "블록 삽입" })).toBeNull();
  });

  it("narrows the list to what is typed and puts a 3×3 표 in with Enter", async () => {
    serve(note(""));
    const { menu, body } = await slash("/표");
    await vi.waitFor(() => expect(optionNames(menu)).toEqual(["표"]));

    fireEvent.keyDown(body, { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(500));

    const [table] = savedDoc().content!;
    expect(table.type).toBe("table");
    expect(table.content).toHaveLength(3);
    for (const row of table.content!) {
      expect(row.content).toHaveLength(3);
    }
    expect(screen.queryByRole("listbox", { name: "블록 삽입" })).toBeNull();
  });

  it("leaves keys to the IME while 한글 is being composed", async () => {
    serve(note(""));
    const { editor, body } = await slash();

    // Enter that ends a syllable, not a pick. Safari sends it just after
    // the composition has ended, still marked as the IME's (229).
    fireEvent.keyDown(body, { key: "Enter", keyCode: 229 });
    await act(() => vi.advanceTimersByTimeAsync(50));

    expect(screen.queryByRole("combobox")).toBeNull();
    expect(editor.state.doc.firstChild?.textContent).toBe("/");
  });

  it("links today's 데일리 노트, making it if need be", async () => {
    serve(note(""));
    const { body } = await slash("/daily");
    fireEvent.keyDown(body, { key: "Enter" });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(openDaily).toHaveBeenCalledWith({ date: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/u) });
    const [{ date }] = openDaily.mock.calls[0];
    expect(savedContent()?.trimEnd()).toBe(`[[${date}]]`);
    expect(savedLinks()).toEqual([{ target: date, noteId: "daily1" }]);
  });

  it("puts the 데일리 노트 link where / was typed, even when the 노트 changed while waiting", async () => {
    serve(note(""));
    let answer: (noteId: Id<"notes">) => void = () => {};
    openDaily.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const { editor, body } = await slash("/daily");
    fireEvent.keyDown(body, { key: "Enter" });

    act(() => {
      editor.commands.insertContentAt(0, "<p>위에 쓴 줄</p>");
    });
    await act(async () => answer("daily1" as Id<"notes">));
    await act(() => vi.advanceTimersByTimeAsync(500));

    const [{ date }] = openDaily.mock.calls[0];
    expect(savedContent()?.trimEnd()).toBe(`위에 쓴 줄\n\n[[${date}]]`);
    expect(savedLinks()).toEqual([{ target: date, noteId: "daily1" }]);
  });

  it("hands 노트 링크 over to the [[ picker", async () => {
    serve(note(""), { candidates: [{ _id: "a1", title: "회의록" }] });
    const { body } = await slash("/link");
    fireEvent.keyDown(body, { key: "ArrowDown" });
    fireEvent.keyDown(body, { key: "Enter" });
    expect(await screen.findByRole("listbox", { name: "링크할 노트" })).toBeTruthy();
  });

  describe("태스크", () => {
    const pickerInput = () => screen.findByRole("combobox");
    async function openPicker() {
      const { body } = await slash();
      fireEvent.keyDown(body, { key: "Enter" });
      return pickerInput();
    }

    it("makes a new 태스크 titled as typed in the picker, and saves its checkbox", async () => {
      serve(note(""));
      const input = await openPicker();
      fireEvent.change(input, { target: { value: "우유 사기" } });
      fireEvent.keyDown(input, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(500));
      await act(() => vi.advanceTimersByTimeAsync(500));

      expect(createTask).toHaveBeenCalledTimes(1);
      expect(createTask).toHaveBeenCalledWith({
        title: "우유 사기",
        status: "todo",
        linkedNoteId: NOTE_ID,
      });
      expect(savedTasks()).toEqual([storedRef("newtask")]);
    });

    it("puts in a copy of the 태스크 picked, without making another", async () => {
      serve(note(""), {
        pickable: [{ _id: "abc123", title: "장보기", status: "todo" }],
        tasks: { abc123: { title: "장보기", status: "todo" } },
      });
      const input = await openPicker();
      fireEvent.change(input, { target: { value: "장보기" } });
      await vi.waitFor(() => expect(screen.getByRole("option", { selected: true }).textContent).toBe("장보기"));
      fireEvent.keyDown(input, { key: "Enter" });
      await act(() => vi.advanceTimersByTimeAsync(500));
      await act(() => vi.advanceTimersByTimeAsync(500));

      expect(createTask).not.toHaveBeenCalled();
      expect(savedTasks().map((t) => t.attrs?.taskId)).toEqual(["abc123"]);
      expect(screen.getByLabelText("노트 본문").textContent).toContain("장보기");
    });

    it("offers recent open 태스크 before anything is typed", async () => {
      serve(note(""), {
        pickable: [
          { _id: "t1", title: "열린 것", status: "todo" },
          { _id: "t2", title: "끝난 것", status: "done" },
        ],
      });
      await openPicker();
      const names = screen.getAllByRole("option").map((o) => o.textContent);
      expect(names).toEqual(["새 태스크", "열린 것"]);
    });
  });
});

describe("태스크", () => {
  const checkboxList = (title: string, checked = false) =>
    `<ul data-type="taskList"><li data-type="taskItem" data-checked="${checked}"><p>${title}</p></li></ul>`;

  it("makes a 태스크 for a new checkbox and saves its id into the 노트", async () => {
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.insertContent(checkboxList("우유 사기"));
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(createTask).toHaveBeenCalledTimes(1);
    expect(createTask).toHaveBeenCalledWith({
      title: "우유 사기",
      status: "todo",
      linkedNoteId: NOTE_ID,
    });
    expect(savedTasks()).toEqual([storedRef("newtask")]);
  });

  it("makes the 태스크 in the 노트's 프로젝트, but for one under another, and in none in 보관 (zk-note#147)", async () => {
    const inApp = { ...note(""), note: { ...note("").note, projectId: "p1" as Id<"projects"> } };
    const nested =
      '<ul data-type="taskList"><li data-type="taskItem"><p>상위</p>' +
      '<ul data-type="taskList"><li data-type="taskItem"><p>하위</p></li></ul></li></ul>';
    const made = async (projects: Backend["projects"]) => {
      createTask.mockClear();
      serve(inApp, { projects });
      const { unmount } = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      act(() => void editor.commands.insertContent(nested));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      unmount();
      return Object.fromEntries(createTask.mock.calls.map(([{ title, project }]) => [title, project]));
    };
    expect(await made([{ _id: "p1", name: "앱" }])).toEqual({ 상위: { id: "p1", name: "앱" }, 하위: undefined });
    expect(await made([{ _id: "p1", name: "앱", archivedAt: 1 }])).toEqual({ 상위: undefined, 하위: undefined });
    expect(await made(null)).toMatchObject({ 상위: { id: "p1" }, 하위: undefined });
  });

  it("makes no 태스크 for a checkbox with nothing written on it yet", async () => {
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      editor.commands.insertContent(checkboxList(""));
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(createTask).not.toHaveBeenCalled();
  });

  it("gives a checkbox saved without an id a 태스크 when the 노트 opens", async () => {
    serve(note(h.tasks(h.task("예전에 쓴 할일", { done: true }))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    await act(() => vi.advanceTimersByTimeAsync(500));
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(createTask).toHaveBeenCalledTimes(1);
    expect(createTask).toHaveBeenCalledWith({
      title: "예전에 쓴 할일",
      status: "done",
      linkedNoteId: NOTE_ID,
    });
    expect(savedTasks()).toEqual([storedRef("newtask")]);
  });

  it("shows a copied checkbox as the same 태스크, wherever it is pasted", async () => {
    serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      const copy = editor.state.doc.firstChild!;
      editor.commands.insertContentAt(0, copy.toJSON());
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(createTask).not.toHaveBeenCalled();
    expect(savedTasks()).toEqual([storedRef("abc123"), storedRef("abc123")]);
  });

  it("ticks every copy when one copy is ticked", async () => {
    serve(note(`${h.tasks(h.task("장보기", { id: "abc123" }))}<p>위</p>${h.tasks(h.task("장보기", { id: "abc123" }))}`));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    const boxes = root.querySelectorAll('li[data-task-id="abc123"] input[type="checkbox"]');
    fireEvent.click(boxes[1]);
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(setTaskStatus).toHaveBeenCalledWith({ taskId: "abc123", status: "done" });
    const states = [...root.querySelectorAll('li[data-task-id="abc123"]')].map((li) => li.getAttribute("data-checked"));
    expect(states).toEqual(["true", "true"]);
    // Done-ness is the 태스크's; the 노트 as stored does not change.
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("marks the 태스크 done when its checkbox is ticked in the 노트", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");

    fireEvent.click(root.querySelector('li[data-task-id="abc123"] input[type="checkbox"]')!);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(setTaskStatus).toHaveBeenCalledWith({ taskId: "abc123", status: "done" });
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("ticks the checkbox when the 태스크 is marked done elsewhere, without saving the 노트", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(500));

    serve(note(BODY), { tasks: { abc123: { title: "장보기", status: "done" } } });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(500));

    const box = root.querySelector('li[data-task-id="abc123"]')!;
    expect(box.getAttribute("data-checked")).toBe("true");
    expect(saveBody).not.toHaveBeenCalled();
    expect(setTaskStatus).not.toHaveBeenCalled();
  });

  it("draws a checkbox as in progress while its 태스크 is, without saving the 노트", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(500));
    const box = () => root.querySelector('li[data-task-id="abc123"]')!;
    expect(box().getAttribute("data-status")).toBeNull();

    serve(note(BODY), { tasks: { abc123: { title: "장보기", status: "in_progress" } } });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(box().getAttribute("data-status")).toBe("in_progress");
    expect(box().getAttribute("data-checked")).toBe("false");

    serve(note(BODY), { tasks: { abc123: { title: "장보기", status: "done" } } });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(box().getAttribute("data-status")).toBeNull();
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("draws 초안 and 리뷰 중 over an open box and 안 하기로 함 over a checked one", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    const box = () => root.querySelector('li[data-task-id="abc123"]')!;
    const drawn = async (status: string) => {
      serve(note(BODY), { tasks: { abc123: { title: "장보기", status: status as never } } });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(() => vi.advanceTimersByTimeAsync(500));
      return [box().getAttribute("data-status"), box().getAttribute("data-checked")];
    };

    expect(await drawn("draft")).toEqual(["draft", "false"]);
    expect(await drawn("in_review")).toEqual(["in_review", "false"]);
    expect(await drawn("canceled")).toEqual(["canceled", "true"]);
    expect(await drawn("todo")).toEqual([null, "false"]);
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("shows the 태스크's status over a stale checkbox when the 노트 opens", async () => {
    serve(snapshotNote(BODY), { tasks: { abc123: { title: "장보기", status: "done" } } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");

    await vi.waitFor(() =>
      expect(root.querySelector('li[data-task-id="abc123"]')!.getAttribute("data-checked")).toBe("true"),
    );
    expect(setTaskStatus).not.toHaveBeenCalled();
  });

  it("renames the 태스크 when its checkbox text changes", async () => {
    serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();

    act(() => {
      let end = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "장보기") {
          end = pos + node.nodeSize;
        }
      });
      editor.chain().setTextSelection(end).insertContent(" 목록").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(renameTask).toHaveBeenCalledWith({ taskId: "abc123", title: "장보기 목록" });
    expect(createTask).not.toHaveBeenCalled();
  });

  it("carries a toggle made just before the 노트 closes to the 태스크", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.click(root.querySelector('li[data-task-id="abc123"] input[type="checkbox"]')!);
    view.unmount();

    expect(setTaskStatus).toHaveBeenCalledWith({ taskId: "abc123", status: "done" });
  });

  it("saves the id of a new 태스크 whose 노트 closed before the server had made it", async () => {
    let answer!: (id: Id<"tasks">) => void;
    createTask.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    serve(note(h.tasks(h.task("서두른 할일"))));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(createTask).toHaveBeenCalledTimes(1);

    view.unmount();
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(saveBody).not.toHaveBeenCalled();
    await act(async () => answer("late" as Id<"tasks">));

    await vi.waitFor(() => expect(savedTasks()).toEqual([storedRef("late")]));
    expect(createTask).toHaveBeenCalledTimes(1);
  });

  it("gives a new checkbox its real id where the 사용자 is, drawing nothing anew and saving nothing for it", async () => {
    let answer!: (id: Id<"tasks">) => void;
    createTask.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContent(checkboxList("우유 사기")));
    act(() => void editor.commands.setTextSelection(endOf(editor, "우유 사기") - 2));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(shownTaskIds(editor)[0]).toMatch(/^local-/u);
    const line = editor.view.dom.querySelector("li p")!;
    const caret = editor.state.selection.from;

    await act(async () => answer("newtask" as Id<"tasks">));
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(shownTaskIds(editor)).toEqual(["newtask"]);
    expect(editor.view.dom.querySelector("li p")).toBe(line);
    expect(editor.state.selection.from).toBe(caret);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(saveBody).toHaveBeenCalledTimes(1);
    expect(savedTasks()).toEqual([storedRef("newtask")]);
    // Undo takes back what was typed, and not the id.
    act(() => void editor.commands.insertContent("!"));
    act(() => void editor.commands.undo());
    expect(shownTaskIds(editor)).toEqual(["newtask"]);
  });

  it("makes the 태스크 of a checkbox under another one after it, as its 하위 태스크", async () => {
    const made: NonNullable<Backend["tasks"]> = {};
    createTask.mockImplementation(async ({ title, status }) => {
      const taskId = `made${Object.keys(made).length + 1}`;
      made[taskId] = { title, status: status as "todo" };
      return taskId as Id<"tasks">;
    });
    serve(note(""), { tasks: made });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContent(h.tasks(h.task("위", {}, h.tasks(h.task("아래"))))));
    await act(() => vi.advanceTimersByTimeAsync(500));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(createTask.mock.calls.map(([task]) => task)).toEqual([
      { title: "위", status: "todo", linkedNoteId: NOTE_ID },
      { title: "아래", status: "todo", linkedNoteId: NOTE_ID, parent: { id: "made1", title: "위", status: "todo" } },
    ]);
    expect(shownTaskIds(editor)).toEqual(["made1", "made2"]);
    const [last] = saveDetail.mock.calls.at(-1)!;
    expect(last.taskId).toBe("made1");
    expect(last.detail).toContain('"taskId":"made2"');
  });

  it("makes a checkbox a 태스크 the moment its 노트 closes, too", async () => {
    serve(note(""));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContent(checkboxList("서두른 할일")));
    view.unmount();

    await vi.waitFor(() => expect(savedTasks()).toEqual([storedRef("newtask")]));
    expect(createTask).toHaveBeenCalledTimes(1);
  });

  describe("closing the 노트 before a new 태스크 is looked up (zk-note#34)", () => {
    const writeAfter = (editor: Editor, text: string, more: string) =>
      act(() => void editor.chain().setTextSelection(endOf(editor, text)).insertContent(more).run());

    /** A 노트 with 장보기, whose 태스크 is known, and a new checkbox 새, whose 태스크 is made but not looked up. */
    async function openWithNewTask() {
      serve(note(h.tasks(h.task("장보기", { id: "abc123" }), h.task("새"))), {
        tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf("우유"), detailVersion: 3 } },
        unanswered: ["newtask"],
      });
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(shownTaskIds(editor)).toEqual(["abc123", "newtask"]);
      return { view, editor };
    }

    it("sends what was written on it since, and makes no other 태스크", async () => {
      const { view, editor } = await openWithNewTask();
      writeAfter(editor, "새", " 안");
      view.unmount();
      await act(() => vi.advanceTimersByTimeAsync(1000));

      expect(renameTask.mock.calls).toEqual([[{ taskId: "newtask", title: "새 안" }]]);
      expect(createTask).toHaveBeenCalledTimes(1);
    });

    it("sends its tick and what was written under it", async () => {
      const { view, editor } = await openWithNewTask();
      act(() => {
        editor.state.doc.descendants((node, pos) => {
          if (node.attrs.taskId !== "newtask") {
            return;
          }
          const { tr, schema } = editor.state;
          tr.insert(pos + node.nodeSize - 1, schema.nodes.paragraph.create(null, schema.text("상세")));
          editor.view.dispatch(tr.setNodeMarkup(pos, undefined, { ...node.attrs, checked: true }));
        });
      });
      view.unmount();
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(setTaskStatus.mock.calls).toEqual([[{ taskId: "newtask", status: "done" }]]);
      expect(saveDetail.mock.calls).toEqual([
        [{ taskId: "newtask", detail: detailOf("상세"), baseVersion: 0, saveKey: expect.any(String) }],
      ]);
    });

    it("sends nothing for a 태스크 not edited since, which may have changed elsewhere", async () => {
      const { view } = await openWithNewTask();
      view.unmount();

      expect(renameTask).not.toHaveBeenCalled();
      expect(setTaskStatus).not.toHaveBeenCalled();
      expect(saveDetail).not.toHaveBeenCalled();
    });

    it("sends an edit of another checkbox, on the version of its detail last seen", async () => {
      const { view, editor } = await openWithNewTask();
      writeAfter(editor, "장보기", " 목록");
      writeAfter(editor, "우유", " 둘");
      view.unmount();
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(renameTask.mock.calls).toEqual([[{ taskId: "abc123", title: "장보기 목록" }]]);
      expect(saveDetail.mock.calls).toEqual([
        [{ taskId: "abc123", detail: detailOf("우유 둘"), baseVersion: 3, saveKey: expect.any(String) }],
      ]);
    });

    it("keeps later edits of a detail in the run already saved, typed back ones too", async () => {
      let land!: (result: { status: "saved" }) => void;
      saveDetail.mockReturnValueOnce(
        new Promise((resolve) => {
          land = resolve;
        }),
      );
      const { view, editor } = await openWithNewTask();
      const from = endOf(editor, "우유");
      serve(note(""), {
        tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf("우유"), detailVersion: 3 } },
      });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      act(() => void editor.chain().setTextSelection(from).insertContent(" 둘").run());
      await act(() => vi.advanceTimersByTimeAsync(500));
      serve(note(""), { unanswered: ["abc123"] });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(async () => land({ status: "saved" }));
      act(() => void editor.commands.deleteRange({ from, to: from + 2 }));
      view.unmount();

      const saves = saveDetail.mock.calls.map(([args]) => args);
      expect(saves.map(({ detail }) => detail)).toEqual([detailOf("우유 둘"), detailOf("우유")]);
      expect(saves[1]).toMatchObject({ baseVersion: 3, saveKey: saves[0].saveKey });
    });

    it("saves the detail a new checkbox was written in, in the run that holds its text", async () => {
      serve(note(h.tasks(h.task("장보기", { id: "abc123" }))), {
        tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf("우유"), detailVersion: 3 } },
        unanswered: ["newtask"],
      });
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      act(() => void editor.commands.insertContentAt(endOf(editor, "우유") + 1, h.tasks(h.task("새"))));
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(shownTaskIds(editor)).toEqual(["abc123", "newtask"]);
      view.unmount();

      // It waited for the 태스크 to be made, to name it.
      const saves = saveDetail.mock.calls.map(([args]) => args);
      expect(saves).toHaveLength(1);
      expect(saves[0].detail).toContain("newtask");
      expect(saves[0]).toMatchObject({ baseVersion: 3 });
    });
  });

  it("sends a title typed back to what it was while the change is still on its way", async () => {
    let land = () => {};
    renameTask.mockReturnValueOnce(
      new Promise((resolve) => {
        land = () => resolve(null);
      }),
    );
    serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    const end = endOf(editor, "장보기");
    act(() => void editor.chain().setTextSelection(end).insertContent(" 목록").run());
    await act(() => vi.advanceTimersByTimeAsync(500));
    act(() => void editor.commands.deleteRange({ from: end, to: end + 3 }));
    view.unmount();
    await act(async () => land());

    expect(renameTask.mock.calls.map(([{ title }]) => title)).toEqual(["장보기 목록", "장보기"]);
  });

  it("keeps a 태스크 that could not be made on its checkbox, and saves the 노트 once it is", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    createTask.mockRejectedValueOnce(new Error("offline"));
    serve(note(h.tasks(h.task("할일"))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(600));
    const [madeHere] = shownTaskIds(editor);
    expect(madeHere).toMatch(/^local-/u);
    expect(saveBody).not.toHaveBeenCalled();

    await act(() => vi.advanceTimersByTimeAsync(RETRY_MS[0]));
    expect(shownTaskIds(editor)).toEqual(["newtask"]);
    expect(savedTasks()).toEqual([storedRef("newtask")]);
  });

  const lineTexts = (root: HTMLElement) =>
    [...root.querySelectorAll('li[data-task-id="abc123"] p')].map((p) => p.textContent);
  it("shows a rename made elsewhere in the open 노트, without saving the 노트", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    serve(note(BODY), { tasks: { abc123: { title: "우유 사기", status: "todo" } } });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(lineTexts(root)).toEqual(["우유 사기"]);
    expect(saveBody).not.toHaveBeenCalled();
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
  });

  it("shows the 태스크's title over the one the 노트 saved last time", async () => {
    serve(snapshotNote(h.tasks(h.task("옛 제목", { id: "abc123" }))), {
      tasks: { abc123: { title: "새 제목", status: "todo" } },
    });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");

    await vi.waitFor(() => expect(lineTexts(root)).toEqual(["새 제목"]));
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
  });

  it("carries an edit in one copy to the 태스크 and to the other copy", async () => {
    serve(note(`${h.tasks(h.task("장보기", { id: "abc123" }))}<p>사이</p>${h.tasks(h.task("장보기", { id: "abc123" }))}`));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    act(() => {
      editor
        .chain()
        .setTextSelection(endOf(editor, "장보기", 1))
        .insertContent(" 목록")
        .run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(renameTask).toHaveBeenCalledWith({ taskId: "abc123", title: "장보기 목록" });
    expect(lineTexts(root)).toEqual(["장보기 목록", "장보기 목록"]);
  });

  it("keeps a title the server does not take, and shows the 태스크's again once it is given up", async () => {
    renameTask.mockRejectedValue(new Error("bug"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    act(() => {
      editor.chain().setTextSelection(endOf(editor, "장보기")).insertContent(" 목록").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(lineTexts(root)).toEqual(["장보기 목록"]);

    act(() => drafts.outbox.drop(drafts.outbox.issues()[0].key));
    expect(lineTexts(root)).toEqual(["장보기"]);
  });

  it("shows detail written elsewhere under the checkbox, without saving the 노트", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    serve(note(BODY), {
      tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf("<p>우유와 <strong>빵</strong></p>") } },
    });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(toMarkdown((await editorInstance()).getJSON())).toMatch(/- \[ \] 장보기\n\n\s+우유와 \*\*빵\*\*/u);
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("carries detail written under one copy to the 태스크 and to the other copy", async () => {
    const tasks = { abc123: { title: "장보기", status: "todo" as const, detail: "" } };
    serve(note(`${h.tasks(h.task("장보기", { id: "abc123" }))}<p>사이</p>${h.tasks(h.task("장보기", { id: "abc123" }))}`), {
      tasks,
    });
    // The 태스크 shows a save before the save is answered, as with Convex.
    saveDetail.mockImplementation(async ({ detail }) => {
      tasks.abc123.detail = detail;
      return { status: "saved" };
    });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));

    act(() => {
      editor.chain().setTextSelection(endOf(editor, "장보기")).splitBlock().insertContent("우유").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveDetail).toHaveBeenCalledWith(expect.objectContaining({ taskId: "abc123", detail: detailOf("우유") }));
    expect(toMarkdown(editor.getJSON()).match(/- \[ \] 장보기\n\n\s+우유/gu)).toHaveLength(2);
    expect(shownTaskIds(editor)).toEqual(["abc123", "abc123"]);
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("shows the 태스크's detail again after one written on an older version went into a 충돌 사본", async () => {
    const body = note(h.tasks(h.task("장보기", { id: "abc123" })));
    const holding = (text: string, detailVersion: number): Backend => ({
      tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf(text), detailVersion } },
    });
    serve(body, holding("우유", 4));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));
    saveDetail.mockResolvedValue({ status: "conflict", copyId: "copy1" as Id<"notes"> });

    act(() => {
      editor.chain().setTextSelection(endOf(editor, "우유")).insertContent(" 두 통").run();
    });
    serve(body, holding("빵", 5));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveDetail).toHaveBeenCalledTimes(1);
    expect(saveDetail).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "abc123", baseVersion: 4, detail: detailOf("우유 두 통") }),
    );
    expect(toMarkdown(editor.getJSON())).toMatch(/- \[ \] 장보기\n\n\s+빵/u);
    expect(saveBody).not.toHaveBeenCalled();

    act(() => {
      editor.chain().setTextSelection(endOf(editor, "빵")).insertContent("과 잼").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    const [refused, next] = saveDetail.mock.calls.map(([args]) => args);
    expect(next).toMatchObject({ baseVersion: 5, detail: detailOf("빵과 잼") });
    expect(next.saveKey).not.toBe(refused.saveKey);
  });

  it("shows the 태스크's detail as soon as a refusal comes, with nothing typed since", async () => {
    const body = note(h.tasks(h.task("장보기", { id: "abc123" })));
    const holding = (text: string, detailVersion: number): Backend => ({
      tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf(text), detailVersion } },
    });
    serve(body, holding("우유", 4));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));
    let refuse!: () => void;
    saveDetail.mockReturnValue(
      new Promise((resolve) => {
        refuse = () => resolve({ status: "conflict", copyId: "copy1" as Id<"notes"> });
      }),
    );
    act(() => {
      editor.chain().setTextSelection(endOf(editor, "우유")).insertContent(" 두 통").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    serve(body, holding("빵", 5));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    expect(toMarkdown(editor.getJSON())).toMatch(/우유 두 통/u);

    await act(async () => refuse());
    expect(toMarkdown(editor.getJSON())).toMatch(/- \[ \] 장보기\n\n\s+빵/u);
  });

  it("sends what was typed while a save was out in the same run", async () => {
    const body = note(h.tasks(h.task("장보기", { id: "abc123" })));
    const holding = (text: string, detailVersion: number): Backend => ({
      tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf(text), detailVersion } },
    });
    serve(body, holding("우유", 4));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));
    let land = () => {};
    saveDetail.mockReturnValueOnce(
      new Promise((resolve) => {
        land = () => resolve({ status: "saved" });
      }),
    );
    const type = async (after: string, text: string) => {
      act(() => {
        editor.chain().setTextSelection(endOf(editor, after)).insertContent(text).run();
      });
      await act(() => vi.advanceTimersByTimeAsync(500));
    };
    await type("우유", " 두 통");
    serve(body, holding("빵", 5));
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await type("우유 두 통", "과 치즈");
    await act(async () => land());

    const [first, second] = saveDetail.mock.calls.map(([args]) => args);
    expect(second).toEqual({ ...first, detail: detailOf("우유 두 통과 치즈") });
    expect(second.baseVersion).toBe(4);
  });

  it("leaves a detail just saved as it is until the 태스크 that has it is shown", async () => {
    const tasks = { abc123: { title: "장보기", status: "todo" as const, detail: "" } };
    serve(note(`${h.tasks(h.task("장보기", { id: "abc123" }))}<p>아래</p>`), { tasks });
    let land!: () => void;
    saveDetail.mockReturnValue(
      new Promise((resolve) => {
        land = () => {
          tasks.abc123.detail = saveDetail.mock.calls[0][0].detail;
          resolve({ status: "saved" });
        };
      }),
    );
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));
    act(() => {
      editor.chain().setTextSelection(endOf(editor, "장보기")).splitBlock().insertContent("우유").run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    const line = [...editor.view.dom.querySelectorAll("li p")].find((p) => p.textContent === "우유")!;
    const button = editor.view.dom.querySelector(".task-fold")!;

    act(() => {
      editor.chain().setTextSelection(endOf(editor, "아래")).insertContent("에 쓴다").run();
    });
    // Typing pauses with the answer here, and not yet on screen.
    const stop = drafts.outbox.subscribe(() => {
      if (drafts.outbox.details().size > 0) {
        return;
      }
      stop();
      vi.advanceTimersByTime(500);
    });
    await act(async () => land());

    expect(drafts.outbox.details().size).toBe(0);
    expect(line.isConnected).toBe(true);
    expect(button.isConnected).toBe(true);
    expect(saveDetail).toHaveBeenCalledTimes(1);
  });

  it("does not send a refused detail again and again", async () => {
    serve(snapshotNote(h.tasks(h.task("장보기", { id: "abc123" }, "<p>예전 메모</p>"))));
    saveDetail.mockRejectedValue(new Error("refused"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(120_000));

    expect(saveDetail).toHaveBeenCalledTimes(1 + RETRY_MS.length);
    expect(toMarkdown(editor.getJSON())).toContain("예전 메모");
  });

  it("keeps what was under a checkbox when its 태스크 has no detail yet", async () => {
    serve(snapshotNote(h.tasks(h.task("장보기", { id: "abc123" }, "<p>예전 메모</p>"))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(saveDetail).toHaveBeenCalledWith(expect.objectContaining({ taskId: "abc123", detail: detailOf("예전 메모") }));
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("writes a formatted checkbox line back as plain text", async () => {
    serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));

    act(() => {
      editor
        .chain()
        .setTextSelection({ from: 3, to: endOf(editor, "장보기") })
        .toggleBold()
        .run();
    });
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(toMarkdown(editor.getJSON()).trimEnd()).toBe("- [ ] 장보기");
    expect(shownTaskIds(editor)).toEqual(["abc123"]);
  });

  describe("a 노트 holds only references to its 태스크 (ADR-0014)", () => {
    const item = (root: HTMLElement, taskId = "abc123") => root.querySelector(`li[data-task-id="${taskId}"]`)!;

    it("draws a checkbox as a placeholder until its 태스크 is looked up, then shows the 태스크", async () => {
      serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
      // A lookup that has not answered yet.
      const answered = vi.mocked(useQuery).getMockImplementation()!;
      vi.mocked(useQuery).mockImplementation(((ref: never, args: unknown) =>
        getFunctionName(ref) === "tasks:lookup" ? undefined : answered(ref, args)) as never);
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(item(root).hasAttribute("data-task-unfilled")).toBe(true);
      expect(lineTexts(root)).toEqual([""]);

      serve(note(h.tasks(h.task("장보기", { id: "abc123" }))), {
        tasks: { abc123: { title: "장보기", status: "done", detail: detailOf("<p>우유와 <strong>빵</strong></p>") } },
      });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(item(root).hasAttribute("data-task-unfilled")).toBe(false);
      expect(item(root).getAttribute("data-checked")).toBe("true");
      expect(toMarkdown((await editorInstance()).getJSON())).toMatch(/^- \[x\] 장보기\n\n\s+우유와 \*\*빵\*\*/u);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(saveBody).not.toHaveBeenCalled();
      expect(renameTask).not.toHaveBeenCalled();
      expect(saveDetail).not.toHaveBeenCalled();
      expect(setTaskStatus).not.toHaveBeenCalled();
    });

    it("shows a checkbox under a 태스크's detail as its own 태스크", async () => {
      serve(note(h.tasks(h.task("부모", { id: "p" }))), {
        tasks: {
          p: { title: "부모", status: "todo", detail: detailOf(h.tasks(h.task("옛 자식", { id: "c" }))) },
          c: { title: "자식", status: "done" },
        },
      });
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(toMarkdown(editor.getJSON())).toMatch(/^- \[ \] 부모\n\n\s+- \[x\] 자식/u);
      expect(shownTaskIds(editor)).toEqual(["p", "c"]);
    });

    it("keeps a sub-checkbox showing its 태스크 when the detail around it changes elsewhere", async () => {
      const tasks = (parentDetail: string) => ({
        tasks: {
          p: { title: "부모", status: "todo" as const, detail: detailOf(parentDetail) },
          c: { title: "자식", status: "done" as const },
        },
      });
      serve(note(h.tasks(h.task("부모", { id: "p" }))), tasks(h.tasks(h.task("자식", { id: "c" }))));
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));

      serve(note(h.tasks(h.task("부모", { id: "p" }))), tasks(`<p>메모</p>${h.tasks(h.task("자식", { id: "c" }))}`));
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(() => vi.advanceTimersByTimeAsync(1000));

      expect(toMarkdown(editor.getJSON())).toMatch(/^- \[ \] 부모\n\n\s+메모\n\n\s+- \[x\] 자식/u);
      expect(shownTaskIds(editor)).toEqual(["p", "c"]);
      expect(setTaskStatus).not.toHaveBeenCalled();
      expect(renameTask).not.toHaveBeenCalled();
      expect(saveDetail).not.toHaveBeenCalled();
    });

    it("shows a reference to a 태스크 that is gone as an empty checkbox", async () => {
      serve(note(h.tasks(h.task("장보기", { id: "gone" }))), { tasks: {} });
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      await act(() => vi.advanceTimersByTimeAsync(1000));

      expect(item(root, "gone").hasAttribute("data-task-unfilled")).toBe(false);
      expect(item(root, "gone").querySelector("p")!.textContent).toBe("");
      expect(createTask).not.toHaveBeenCalled();
    });

    it("does not save a 노트 that still holds its checkboxes' old titles just because it opened", async () => {
      serve(snapshotNote(h.tasks(h.task("옛 제목", { id: "abc123", done: true }, "<p>옛 메모</p>"))), {
        tasks: { abc123: { title: "장보기", status: "todo", detail: "" } },
      });
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await editorInstance();

      await act(() => vi.advanceTimersByTimeAsync(2000));

      expect(saveBody).not.toHaveBeenCalled();
    });

    it("takes a checkbox's old title and detail out of the 노트 with its next save", async () => {
      serve(snapshotNote(h.tasks(h.task("옛 제목", { id: "abc123", done: true }, "<p>옛 메모</p>"))), {
        tasks: { abc123: { title: "장보기", status: "todo", detail: "" } },
      });
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));

      act(() => {
        editor.commands.insertContentAt(editor.state.doc.content.size, "<p>추가</p>");
      });
      await act(() => vi.advanceTimersByTimeAsync(500));

      expect(savedTasks()).toEqual([storedRef("abc123")]);
      expect(saveBody.mock.calls[0][0].doc).not.toMatch(/옛 제목|옛 메모|장보기/u);
    });
  });

  describe("folding a 태스크's detail", () => {
    const LONG = h.tasks(h.task("장보기", { id: "abc123" }, "<p>우유와 빵</p>"));
    const withDetail = (detailFolded: boolean) => ({
      tasks: {
        abc123: { title: "장보기", status: "todo" as const, detail: detailOf("우유와 빵"), detailFolded },
      },
    });
    const item = (root: HTMLElement) => root.querySelector('li[data-task-id="abc123"]')!;

    it("folds the detail away under its checkbox, for every view of the 태스크", async () => {
      serve(note(LONG), withDetail(false));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      await act(() => vi.advanceTimersByTimeAsync(0));

      fireEvent.click(screen.getByRole("button", { name: "상세 접기" }));

      expect(item(root).hasAttribute("data-folded")).toBe(true);
      expect(screen.getByRole("button", { name: "상세 펼치기" }).getAttribute("aria-expanded")).toBe("false");
      expect(renameTask).toHaveBeenCalledWith({ taskId: "abc123", detailFolded: true });
      // Folding hides the detail; the 노트 still holds it.
      const editor = await editorInstance();
      expect(toMarkdown(editor.getJSON())).toContain("우유와 빵");
    });

    it("opens a 노트 with a 태스크 folded the way the 태스크 was left", async () => {
      serve(note(LONG), withDetail(true));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");

      await vi.waitFor(() => expect(item(root).hasAttribute("data-folded")).toBe(true));
      fireEvent.click(screen.getByRole("button", { name: "상세 펼치기" }));

      expect(item(root).hasAttribute("data-folded")).toBe(false);
      expect(renameTask).toHaveBeenCalledWith({ taskId: "abc123", detailFolded: false });
    });

    it("puts a new checkbox after a folded one, leaving its detail where it was", async () => {
      serve(note(LONG), withDetail(true));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      const editor = await editorInstance();
      await vi.waitFor(() => expect(item(root).hasAttribute("data-folded")).toBe(true));

      act(() => {
        editor.chain().focus().setTextSelection(endOf(editor, "장보기")).run();
      });
      fireEvent.keyDown(editor.view.dom, { key: "Enter" });
      act(() => {
        editor.commands.insertContent("빨래");
      });

      expect(toMarkdown(editor.getJSON())).toMatch(/^- \[ \] 장보기\n\n\s+우유와 빵\n\n- \[ \] 빨래/u);
      expect(shownTaskIds(editor)).toEqual(["abc123", null]);
    });

    it("splits a folded checkbox's line without moving its detail", async () => {
      serve(note(LONG), withDetail(true));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      const editor = await editorInstance();
      await vi.waitFor(() => expect(item(root).hasAttribute("data-folded")).toBe(true));

      act(() => {
        editor
          .chain()
          .focus()
          .setTextSelection(endOf(editor, "장보기") - 1)
          .run();
      });
      fireEvent.keyDown(editor.view.dom, { key: "Enter" });

      expect(toMarkdown(editor.getJSON())).toMatch(/^- \[ \] 장보\n\n\s+우유와 빵\n\n- \[ \] 기/u);
      expect(shownTaskIds(editor)).toEqual(["abc123", null]);
    });

    it("shows the 태스크 unfolded again when folding could not be sent", async () => {
      serve(note(LONG), withDetail(false));
      renameTask.mockRejectedValueOnce(new Error("offline"));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      await act(() => vi.advanceTimersByTimeAsync(0));

      fireEvent.click(screen.getByRole("button", { name: "상세 접기" }));
      await act(() => vi.advanceTimersByTimeAsync(0));

      expect(item(root).hasAttribute("data-folded")).toBe(false);
    });

    it("has nothing to fold under an empty line", async () => {
      serve(note(BODY));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));

      fireEvent.click(screen.getByRole("button", { name: "상세 쓰기" }));

      expect(screen.getByRole("button", { name: "상세 쓰기" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "상세 접기" })).toBeNull();
    });

    it("starts a detail under a checkbox that has none, and sends what is written there", async () => {
      serve(note(BODY));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));

      fireEvent.click(screen.getByRole("button", { name: "상세 쓰기" }));
      act(() => {
        editor.commands.insertContent("우유");
      });
      await act(() => vi.advanceTimersByTimeAsync(500));

      expect(saveDetail).toHaveBeenCalledWith(expect.objectContaining({ taskId: "abc123", detail: detailOf("우유") }));
      expect(toMarkdown(editor.getJSON())).toMatch(/- \[ \] 장보기\n\n\s+우유/u);
    });
  });
});

describe("태스크 상태 (issue #69)", () => {
  const caretAtEndOf = (editor: Editor, text: string) => {
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === text) {
        end = pos + node.nodeSize;
      }
    });
    act(() => {
      editor.commands.setTextSelection(end);
    });
  };
  const checkbox = (root: HTMLElement) => root.querySelector<HTMLElement>('li[data-task-id="abc123"] > label')!;

  it("sets the 태스크 in progress with ⌘⇧↵ on its line, and back to 할 일", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));

    caretAtEndOf(editor, "장보기");
    act(() => {
      editor.commands.keyboardShortcut("Mod-Shift-Enter");
    });
    expect(setTaskStatus).toHaveBeenLastCalledWith({ taskId: "abc123", status: "in_progress" });

    serve(note(BODY), { tasks: { abc123: { title: "장보기", status: "in_progress" } } });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(0));
    act(() => {
      editor.commands.keyboardShortcut("Mod-Shift-Enter");
    });
    expect(setTaskStatus).toHaveBeenLastCalledWith({ taskId: "abc123", status: "todo" });
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("keeps the 태스크 in progress when ⌘⇧↵ follows a tick before it was sent", async () => {
    serve(note(BODY));
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));

    caretAtEndOf(editor, "장보기");
    fireEvent.click(checkbox(view.container).querySelector("input")!);
    act(() => {
      editor.commands.keyboardShortcut("Mod-Shift-Enter");
    });
    await act(() => vi.advanceTimersByTimeAsync(600));

    expect(setTaskStatus.mock.calls).toEqual([[{ taskId: "abc123", status: "in_progress" }]]);
    expect(view.container.querySelector('li[data-task-id="abc123"]')!.getAttribute("data-checked")).toBe("false");
  });

  describe("read out by a screen reader (zk-note#157)", () => {
    const inProgress = { tasks: { abc123: { title: "장보기", status: "in_progress" } } } as const;
    const said = () => {
      const box = screen.getByRole<HTMLInputElement>("checkbox", { name: "태스크 장보기" });
      return box.indeterminate ? "mixed" : box.checked;
    };

    async function open(backend?: Backend) {
      serve(note(BODY), backend);
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));
      return {
        editor,
        answer: async (next?: Backend) => {
          serve(note(BODY), next);
          view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
          await act(() => vi.advanceTimersByTimeAsync(0));
        },
      };
    }

    it("is half checked when the 노트 opens with it 진행 중", async () => {
      await open(inProgress);

      expect(said()).toBe("mixed");
    });

    it("follows the 태스크 into 진행 중 and out of it", async () => {
      const { answer } = await open();
      expect(said()).toBe(false);

      await answer(inProgress);
      expect(said()).toBe("mixed");

      await answer();
      expect(said()).toBe(false);
    });

    it("is checked once ticked, and half checked again when the tick is undone", async () => {
      const { editor } = await open(inProgress);

      fireEvent.click(screen.getByRole("checkbox", { name: "태스크 장보기" }));
      expect(said()).toBe(true);

      act(() => {
        editor.commands.undo();
      });
      expect(said()).toBe("mixed");
    });

    it("stays half checked when pressed where nothing can be changed", async () => {
      const { editor } = await open(inProgress);
      act(() => editor.setEditable(false));

      fireEvent.click(screen.getByRole("checkbox", { name: "태스크 장보기" }));

      expect(said()).toBe("mixed");
    });
  });

  it("leaves ⌘⇧↵ alone on a line that is not a checkbox", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));

    caretAtEndOf(editor, "회의");
    act(() => {
      editor.commands.keyboardShortcut("Mod-Shift-Enter");
    });

    expect(setTaskStatus).not.toHaveBeenCalled();
  });

  it("opens the status menu on a right click on the checkbox, and sets what is chosen", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.contextMenu(checkbox(root));

    const items = await screen.findAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual([
      "초안",
      "할 일",
      expect.stringMatching(/^진행 중(?:⌘⇧↵|Ctrl\+Shift\+Enter)$/u),
      "리뷰 중",
      "완료",
      "안 하기로 함",
    ]);
    expect(items[1].getAttribute("aria-checked")).toBe("true");
    fireEvent.click(items[2]);

    expect(setTaskStatus).toHaveBeenCalledWith({ taskId: "abc123", status: "in_progress" });
    await vi.waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
  });

  it("opens the status menu on a long press on the checkbox, without ticking it", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.pointerDown(checkbox(root), { pointerType: "touch", clientX: 5, clientY: 5 });
    await act(() => vi.advanceTimersByTimeAsync(500));
    fireEvent.pointerUp(checkbox(root), { pointerType: "touch" });
    fireEvent.click(checkbox(root).querySelector("input")!);
    await act(() => vi.advanceTimersByTimeAsync(500));

    expect(await screen.findAllByRole("menuitemradio")).toHaveLength(6);
    expect(root.querySelector('li[data-task-id="abc123"]')!.getAttribute("data-checked")).toBe("false");
    expect(setTaskStatus).not.toHaveBeenCalled();
  });

  it("keeps the system menu everywhere else in the 노트", async () => {
    serve(note(BODY));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));

    const event = fireEvent.contextMenu(root.querySelector("h1")!);

    expect(event).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });
});

describe("체크박스 (ADR-0032)", () => {
  const packing = (...items: [string, boolean][]): Served => {
    const listItem = ([text, checked]: [string, boolean]) => ({
      type: "listItem",
      attrs: { checked },
      content: [{ type: "paragraph", content: [{ type: "text", text }] }],
    });
    const doc = { type: "doc", content: [{ type: "bulletList", content: items.map(listItem) }, { type: "paragraph" }] };
    return { note: metadata("여행"), body: { doc: JSON.stringify(doc), version: 1 } };
  };
  const box = (name: string) => screen.findByRole<HTMLInputElement>("checkbox", { name });
  const label = (input: HTMLElement) => input.closest("label")!;

  /** Serves `served`, whose 태스크 abc123 has `extra` besides what a checkbox shows. */
  function serveTask(
    extra: { task?: object; comments?: number; children?: number; notes?: number; parentDetail?: object[] } = {},
  ) {
    serve(note(BODY));
    const answer = vi.mocked(useQuery).getMockImplementation()!;
    const query = async (ref: never, args: never) => {
      switch (getFunctionName(ref)) {
        case "tasks:get":
          if ((args as { taskId: string }).taskId === "parent") {
            return { task: { detail: JSON.stringify(extra.parentDetail) } };
          }
          return {
            task: { _id: "abc123", tags: [], ...extra.task },
            parent: extra.parentDetail ? { _id: "parent" } : null,
            blockers: [],
            children: Array.from({ length: extra.children ?? 0 }),
          };
        case "taskEvents:list":
          return [{ kind: "status" }, ...Array.from({ length: extra.comments ?? 0 }, () => ({ kind: "comment" }))];
        case "tasks:references":
          return extra.notes ?? 1;
        default:
          return answer(ref, args);
      }
    };
    vi.mocked(useConvex).mockReturnValue({ query } as never);
  }

  async function chooseToPlain() {
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    await act(() => vi.advanceTimersByTimeAsync(0));
    fireEvent.contextMenu(root.querySelector('li[data-task-id="abc123"] > label')!);
    fireEvent.click(await screen.findByRole("menuitem", { name: /^체크박스로 바꾸기/u }));
    await act(() => vi.advanceTimersByTimeAsync(0));
  }

  it("keeps a tick in the 노트 and makes no 태스크", async () => {
    serve(packing(["여권", true], ["충전기", false]));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect((await box("체크박스 여권")).checked).toBe(true);
    fireEvent.click(await box("체크박스 충전기"));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(savedContent()?.trimEnd()).toBe("- [x] 여권\n- [x] 충전기");
    expect(createTask).not.toHaveBeenCalled();
    expect(setTaskStatus).not.toHaveBeenCalled();
  });

  it("does not tick while the 노트 takes no edit", async () => {
    const served = packing(["여권", false]);
    serve({ ...served, note: { ...served.note, deletedAt: Date.now() } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    fireEvent.click(await box("체크박스 여권"));

    expect((await box("체크박스 여권")).checked).toBe(false);
  });

  it("becomes a 태스크 from its menu", async () => {
    serve(packing(["여권", false], ["환전", true]));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    fireEvent.contextMenu(label(await box("체크박스 환전")));
    fireEvent.click(await screen.findByRole("menuitem", { name: "태스크로 바꾸기" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(createTask).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ title: "환전", status: "done" }));
    expect(savedTasks()).toEqual([storedRef("newtask")]);
  });

  it("takes the place of a 태스크 with nothing else to lose at once, and the 태스크 goes to the 휴지통", async () => {
    serveTask();
    await chooseToPlain();

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(trashTask).toHaveBeenCalledExactlyOnceWith({ taskId: "abc123" });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(savedContent()).toContain("- [ ] 장보기");
    expect(savedTasks()).toEqual([]);
    expect(createTask).not.toHaveBeenCalled();
  });

  it("says first what stays and what goes with a 태스크 that has more, and changes nothing when canceled", async () => {
    serveTask({ task: { number: 12, dueDate: "2026-12-30", criteria: [{}, {}] }, comments: 3, children: 2, notes: 3 });
    await chooseToPlain();

    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("이 줄에 남는 것: 제목, 체크");
    expect(dialog.textContent).toContain("하위 태스크 2개는 태스크로 남습니다.");
    expect(dialog.textContent).toContain("휴지통으로 가는 것: 번호 #12, 기한, 댓글 3개, 완료 조건 2개");
    expect(dialog.textContent).toContain("다른 곳에서는 이 태스크가 삭제된 태스크로");
    fireEvent.click(screen.getByRole("button", { name: "취소" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(trashTask).not.toHaveBeenCalled();
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("says so when the 상위 태스크 shows it in its detail too", async () => {
    const parentDetail = [{ type: "taskList", content: [{ type: "taskItem", attrs: { taskId: "abc123" }, content: [] }] }];
    serveTask({ parentDetail });
    await chooseToPlain();

    expect((await screen.findByRole("alertdialog")).textContent).toContain("다른 곳에서는 이 태스크가 삭제된 태스크로");
    expect(trashTask).not.toHaveBeenCalled();
  });

  it("says so when another 노트 shows it in a body not yet saved, which the server cannot tell", async () => {
    serveTask();
    drafts.outbox.changeBody("othernote" as Id<"notes">, "다른 노트", docOf(BODY), { version: 1, saveKey: "other" });
    await chooseToPlain();

    expect((await screen.findByRole("alertdialog")).textContent).toContain("다른 곳에서는 이 태스크가 삭제된 태스크로");
    expect(trashTask).not.toHaveBeenCalled();
  });

  it("asks nothing for a body not yet saved of the 노트 itself", async () => {
    serveTask();
    drafts.outbox.changeBody(NOTE_ID, "회의", docOf(BODY), { version: 1, saveKey: "own" });
    await chooseToPlain();

    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(trashTask).toHaveBeenCalledExactlyOnceWith({ taskId: "abc123" });
  });

  it("changes nothing and says so when the server does not tell what the 태스크 has", async () => {
    serveTask();
    vi.mocked(useConvex).mockReturnValue({ query: () => new Promise(() => {}) } as never);
    await chooseToPlain();
    await act(() => vi.advanceTimersByTimeAsync(10_000));

    expect((await screen.findByRole("alertdialog")).textContent).toContain("바뀐 것은 없습니다");
    expect(trashTask).not.toHaveBeenCalled();
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("keeps its box when an edit an app from before it left unsent is opened and gone on with", async () => {
    const served = packing(["여권", true]);
    serve(served);
    const old = JSON.parse(served.body!.doc);
    Reflect.deleteProperty(old.content[0].content[0], "attrs");
    old.content[1].content = [{ type: "text", text: "옛 앱에서 쓴 글" }];
    drafts.outbox.changeBody(NOTE_ID, "여행", JSON.stringify(old), { version: 1, saveKey: "old" });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect((await box("체크박스 여권")).checked).toBe(true);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContentAt(editor.state.doc.content.size - 1, "!"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(savedContent()).toContain("- [x] 여권");
    expect(savedContent()).toContain("옛 앱에서 쓴 글!");
  });

  it("changes once it is told to", async () => {
    serveTask({ comments: 1 });
    await chooseToPlain();
    fireEvent.click(await screen.findByRole("button", { name: "바꾸기" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(trashTask).toHaveBeenCalledExactlyOnceWith({ taskId: "abc123" });
    expect(savedTasks()).toEqual([]);
  });

  it("cannot take the place of a 태스크 the server has yet to make", async () => {
    createTask.mockReturnValue(new Promise(() => {}));
    serve(packing(["여권", false]));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    fireEvent.contextMenu(label(await box("체크박스 여권")));
    fireEvent.click(await screen.findByRole("menuitem", { name: "태스크로 바꾸기" }));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(createTask).toHaveBeenCalledOnce();

    fireEvent.contextMenu(label(await box("태스크 여권")));

    const item = await screen.findByRole("menuitem", { name: /^체크박스로 바꾸기/u });
    expect(item.getAttribute("aria-disabled")).toBe("true");
  });
});

describe("a body or 상세 a newer app wrote (ADR-0034)", () => {
  const NOTICE = /읽기만 할 수 있습니다/u;
  const blocks = (...content: object[]) => JSON.stringify({ type: "doc", content });
  const callout = (value: string) => ({
    type: "callout",
    content: [{ type: "paragraph", content: [{ type: "text", text: value }] }],
  });

  it("sends an edit made before that came, and shows the newer body to be read", async () => {
    serve(note(""));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContent("내 글"));
    cleanup();
    serve({ ...note(""), body: { doc: blocks(callout("새 글")), version: 2 } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    expect(await screen.findByText(NOTICE)).toBeTruthy();
    expect(screen.getByLabelText("노트 본문").textContent).toContain("새 글");
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(saveBody.mock.calls.map(([{ doc }]) => doc)).toEqual([expect.stringContaining("내 글")]);
  });

  it("says so of a 노트 in the 휴지통 too, which can be brought back", async () => {
    const { note: live } = note("");
    serve({ note: { ...live, deletedAt: Date.now() }, body: { doc: blocks(callout("새 글")), version: 2 } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    expect(await screen.findByText(NOTICE)).toBeTruthy();
    expect(screen.getByRole("button", { name: "복원" })).toBeTruthy();
  });

  it("sends the 상세 being written when a newer app's comes", async () => {
    const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });
    const open = (detail: object[], detailVersion: number) =>
      serve(note(BODY), {
        tasks: { abc123: { title: "장보기", status: "todo", detail: JSON.stringify(detail), detailVersion } },
      });
    open([paragraph("우유")], 1);
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === "우유") {
        end = pos + node.nodeSize;
      }
    });
    act(() => void editor.commands.insertContentAt(end, " 두 통"));
    open([callout("새 글")], 2);
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(saveDetail.mock.calls.map(([args]) => args)).toEqual([
      expect.objectContaining({ baseVersion: 1, detail: expect.stringContaining("우유 두 통") }),
    ]);
  });

  it("sends nothing to a 태스크 whose 상세 it cannot read whole, while the rest of the 노트 takes typing", async () => {
    const detail = JSON.stringify([callout("새 글")]);
    serve(note(BODY), { tasks: { abc123: { title: "장보기", status: "todo", detail, detailVersion: 1 } } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));

    const item = root.querySelector<HTMLElement>('li[data-task-id="abc123"]')!;
    expect(item.getAttribute("contenteditable")).toBe("false");
    fireEvent.click(item.querySelector("input")!);
    act(() => void editor.commands.insertContentAt(1, "x"));
    await act(() => vi.advanceTimersByTimeAsync(5000));

    expect(saveBody).toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
    expect(setTaskStatus).not.toHaveBeenCalled();
    expect(renameTask).not.toHaveBeenCalled();
  });
});

describe("휴지통의 태스크 (ADR-0017)", () => {
  const TRASHED: Backend["tasks"] = { abc123: { title: "장보기", status: "in_progress", deleted: true } };
  const item = (root: HTMLElement) => root.querySelector<HTMLElement>('li[data-task-id="abc123"]')!;

  async function openTrashed() {
    serve(note(BODY), { tasks: TRASHED });
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));
    return { view, root, editor };
  }

  it("draws its checkbox as a 삭제된 태스크 showing the 태스크, and takes no typing there, without saving the 노트", async () => {
    const { root } = await openTrashed();

    expect(item(root).hasAttribute("data-task-deleted")).toBe(true);
    expect(item(root).getAttribute("title")).toBe("삭제된 태스크 · 휴지통에서 복원할 수 있습니다");
    expect(item(root).getAttribute("contenteditable")).toBe("false");
    expect(item(root).getAttribute("data-status")).toBe("in_progress");
    expect(item(root).textContent).toContain("장보기");
    expect(root.querySelector("h1")!.closest('[contenteditable="false"]')).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(saveBody).not.toHaveBeenCalled();
  });

  it("does not tick, open the status menu or take ⌘⇧↵", async () => {
    const { root, editor } = await openTrashed();

    fireEvent.click(item(root).querySelector("input")!);
    fireEvent.contextMenu(item(root).querySelector("label")!);
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === "장보기") {
        end = pos + node.nodeSize;
      }
    });
    act(() => {
      editor.commands.setTextSelection(end);
      editor.commands.keyboardShortcut("Mod-Shift-Enter");
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(item(root).getAttribute("data-checked")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();
    expect(setTaskStatus).not.toHaveBeenCalled();
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
  });

  it("takes back text put into its line instead of renaming or making a 태스크, while the rest of the 노트 takes typing", async () => {
    const { root, editor } = await openTrashed();

    act(() => {
      editor.commands.insertContentAt(1, "x");
    });
    let end = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.isText && node.text === "장보기") {
        end = pos + node.nodeSize;
      }
    });
    act(() => {
      editor.commands.insertContentAt(end, " 목록");
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(item(root).querySelector("p")!.textContent).toBe("장보기");
    expect(root.querySelector("h1")!.textContent).toBe("x회의");
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
    expect(createTask).not.toHaveBeenCalled();
  });

  it("does not pull the next line into it on Backspace, so that line's text is kept", async () => {
    const { root, editor } = await openTrashed();

    let start = 0;
    editor.state.doc.descendants((node, pos) => {
      if (node.type.name === "paragraph" && node.textContent.endsWith("참고.")) {
        start = pos + 1;
      }
    });
    act(() => {
      editor.commands.setTextSelection(start);
      editor.commands.keyboardShortcut("Backspace");
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect([...item(root).querySelectorAll("p")].map((p) => p.textContent)).toEqual(["장보기"]);
    expect(root.querySelector(":scope > p")!.textContent).toContain("참고.");
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
  });

  it("can still be deleted as a whole line", async () => {
    const { root, editor } = await openTrashed();

    act(() => {
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "taskList") {
          editor.commands.deleteRange({ from: pos, to: pos + node.nodeSize });
        }
      });
    });
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(root.querySelector('li[data-task-id="abc123"]')).toBeNull();
    expect(savedTasks()).toEqual([]);
  });

  it("shows the 태스크's title when it changes elsewhere", async () => {
    const { view, root } = await openTrashed();

    serve(note(BODY), { tasks: { abc123: { ...TRASHED.abc123!, title: "장보기 목록" } } });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(1000));

    expect(item(root).querySelector("p")!.textContent).toBe("장보기 목록");
    expect(item(root).hasAttribute("data-task-deleted")).toBe(true);
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
  });

  describe("deleted for good while the 노트 is open (ADR-0060)", () => {
    async function purge(view: ReturnType<typeof render>) {
      serve(note(BODY), { tasks: {} });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(() => vi.advanceTimersByTimeAsync(1000));
    }

    it("leaves an empty checkbox and makes no new 태스크 of it", async () => {
      const { view, root } = await openTrashed();
      await purge(view);
      expect(item(root).querySelector("p")!.textContent).toBe("");
      expect(createTask).not.toHaveBeenCalled();
      expect(saveBody).not.toHaveBeenCalled();
    });

    it("does so where it was never seen in the 휴지통", async () => {
      serve(note(BODY));
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(item(root).textContent).toContain("장보기");
      await purge(view);
      expect(item(root).querySelector("p")!.textContent).toBe("");
      expect(createTask).not.toHaveBeenCalled();
    });

    it("makes a new 태스크 of what is written there after that", async () => {
      const { view, root, editor } = await openTrashed();
      await purge(view);
      let start = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.type.name === "taskItem") {
          start = pos + 2;
        }
      });
      act(() => void editor.commands.insertContentAt(start, "새 일"));
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(root.textContent).toContain("새 일");
      expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ title: "새 일" }));
    });

    it("keeps what was being written on a 하위 태스크 shown under it, and sends that", async () => {
      const child = { title: "우유", status: "todo" as const };
      const under = {
        type: "taskList",
        content: [{ type: "taskItem", attrs: { checked: false, taskId: "child1" }, content: [{ type: "paragraph" }] }],
      };
      const parent = { ...BODY_TASKS.abc123!, detail: JSON.stringify([under]) };
      serve(note(BODY), { tasks: { abc123: parent, child1: child } });
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));
      let end = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "우유") {
          end = pos + node.nodeSize;
        }
      });
      act(() => void editor.commands.insertContentAt(end, " 두 개"));
      serve(note(BODY), { tasks: { child1: child } });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(() => vi.advanceTimersByTimeAsync(1000));
      expect(root.textContent).toContain("우유 두 개");
      expect(renameTask).toHaveBeenCalledWith(expect.objectContaining({ title: "우유 두 개" }));
    });

    it("keeps what was being written on its checkbox, as a new 태스크", async () => {
      serve(note(BODY));
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const root = await screen.findByLabelText("노트 본문");
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(0));
      let end = 0;
      editor.state.doc.descendants((node, pos) => {
        if (node.isText && node.text === "장보기") {
          end = pos + node.nodeSize;
        }
      });
      act(() => void editor.commands.insertContentAt(end, " 목록"));
      await purge(view);
      expect(root.textContent).toContain("장보기 목록");
      expect(createTask).toHaveBeenCalledWith(expect.objectContaining({ title: "장보기 목록" }));
    });
  });

  it("is a checkbox like any other again once the 태스크 is restored", async () => {
    const { view, root } = await openTrashed();

    serve(note(BODY), { tasks: { abc123: { title: "장보기", status: "todo" } } });
    view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await act(() => vi.advanceTimersByTimeAsync(0));

    expect(item(root).hasAttribute("data-task-deleted")).toBe(false);
    expect(item(root).hasAttribute("contenteditable")).toBe(false);
    fireEvent.click(item(root).querySelector("input")!);
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(setTaskStatus).toHaveBeenCalledWith({ taskId: "abc123", status: "done" });
    expect(renameTask).not.toHaveBeenCalled();
    expect(saveDetail).not.toHaveBeenCalled();
    expect(saveBody).not.toHaveBeenCalled();
  });
});

describe("첨부 (issue #10)", () => {
  const IMAGE_FILE = { fileName: "스크린샷.png", mimeType: "image/png", size: 2048, url: "https://files.example/img" };
  const PDF_FILE = {
    fileName: "회의록.pdf",
    mimeType: "application/pdf",
    size: 3 * 1024 * 1024,
    url: "https://files.example/pdf",
  };
  const block = (id: string) => `<div data-attachment-id="${id}"></div>`;
  const savedAttachmentIds = () =>
    (JSON.parse(saveBody.mock.calls.at(-1)?.[0].doc).content as DocNode[])
      .filter((b) => b.type === "attachment")
      .map((b) => b.attrs?.attachmentId);

  it("shows an image as itself, another file as a card, and says when a 첨부 is gone", async () => {
    serve(note(`<p>위</p>${block("img1")}${block("pdf1")}${block("gone")}`), {
      attachments: { img1: IMAGE_FILE, pdf1: PDF_FILE },
    });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);

    const image = (await screen.findByAltText("스크린샷.png")) as HTMLImageElement;
    expect(image.src).toBe("https://files.example/img");
    expect(screen.getByText("회의록.pdf")).toBeTruthy();
    expect(screen.getByText("3.0 MB")).toBeTruthy();
    expect(screen.getByText("첨부를 찾을 수 없습니다")).toBeTruthy();
  });

  it("deletes the 첨부 block from its menu, saves the body without it, and brings it back whole on undo", async () => {
    serve(note(`<p>위</p>${block("pdf1")}`), { attachments: { pdf1: PDF_FILE } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await screen.findByText("회의록.pdf");

    fireEvent.click(screen.getByRole("button", { name: "첨부 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "첨부 삭제" }));

    await vi.waitFor(() => expect(saveBody).toHaveBeenCalled());
    expect(savedAttachmentIds()).toEqual([]);
    expect(screen.queryByText("회의록.pdf")).toBeNull();

    const editor = await editorInstance();
    editor.commands.undo();
    expect(await screen.findByText("회의록.pdf")).toBeTruthy();
    await vi.waitFor(() => expect(savedAttachmentIds()).toEqual(["pdf1"]));
  });

  it("shows a pasted image at once from this device, and saves the body with its real id, not a URL", async () => {
    let answer: (id: Id<"attachments">) => void = () => {};
    createAttachment.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    serve(note("<p></p>"), { attachments: { "att-new": IMAGE_FILE } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");

    const files = new DataTransfer();
    files.items.add(new File(["png"], "image.png", { type: "image/png" }));
    fireEvent.paste(root, { clipboardData: files });

    const image = (await screen.findByAltText("image.png")) as HTMLImageElement;
    expect(image.src).toMatch(/^blob:/u);
    await vi.waitFor(() =>
      expect(createAttachment).toHaveBeenCalledWith(
        expect.objectContaining({
          noteId: NOTE_ID,
          storageId: "file1",
          fileName: "image.png",
          mimeType: "image/png",
          size: 3,
          imageSize: MEASURED,
        }),
      ),
    );
    expect(saveBody).not.toHaveBeenCalled();
    answer("att-new" as Id<"attachments">);
    await vi.waitFor(() => expect(savedAttachmentIds()).toEqual(["att-new"]));
    expect(saveBody.mock.calls.at(-1)?.[0].doc).not.toMatch(/https?:|local-/u);
    // The very same picture.
    expect(screen.getByAltText("스크린샷.png")).toBe(image);
  });

  it("sends a file this device cannot keep straight to the server", async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json({ storageId: "st1" }));
    vi.stubGlobal("fetch", fetchMock);
    const storage = memoryDraftStorage();
    storage.files.put = () => Promise.reject(new Error("full"));
    await openDrafts(storage);
    serve(note("<p></p>"), { attachments: { "att-new": IMAGE_FILE } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");

    const files = new DataTransfer();
    files.items.add(new File(["png"], "image.png", { type: "image/png" }));
    fireEvent.paste(root, { clipboardData: files });

    await screen.findByAltText("스크린샷.png");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://upload.example/u1",
      expect.objectContaining({ method: "POST", headers: { "Content-Type": "image/png" } }),
    );
    expect(createAttachment).toHaveBeenCalledWith({
      noteId: NOTE_ID,
      storageId: "st1",
      fileName: "image.png",
      mimeType: "image/png",
      size: 3,
      imageSize: MEASURED,
    });
    await vi.waitFor(() => expect(savedAttachmentIds()).toEqual(["att-new"]));
    vi.unstubAllGlobals();
  });

  it("says which files could not be uploaded", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));
    const storage = memoryDraftStorage();
    storage.files.put = () => Promise.reject(new Error("full"));
    await openDrafts(storage);
    serve(note("<p></p>"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const root = await screen.findByLabelText("노트 본문");

    const files = new DataTransfer();
    files.items.add(new File(["zip"], "자료.zip", { type: "application/zip" }));
    files.items.add(new File(["zip"], "부록.zip", { type: "application/zip" }));
    fireEvent.paste(root, { clipboardData: files });

    const alert = await screen.findByRole("alert");
    await vi.waitFor(() => expect(alert.textContent).toMatch(/자료\.zip.*부록\.zip/u));
    expect(createAttachment).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});

describe("휴지통", () => {
  async function chooseTrash() {
    fireEvent.click(screen.getByRole("button", { name: "노트 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "휴지통으로 옮기기" }));
  }
  const trashed = (content: string): Served => {
    const { note: live, body } = note(content);
    return { note: { ...live, deletedAt: Date.now() }, body };
  };

  it("moves the 노트 once what was just typed is saved", async () => {
    let answer = () => {};
    saveBody.mockReturnValue(
      new Promise((resolve) => {
        answer = () => resolve({ status: "saved", version: 2 });
      }),
    );
    serve(note("글"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContentAt(editor.state.doc.content.size, "<p>방금 쓴 줄</p>"));

    await chooseTrash();
    await vi.waitFor(() => expect(saveBody).toHaveBeenCalledTimes(1));
    expect(trashNote).not.toHaveBeenCalled();
    await act(async () => answer());

    await vi.waitFor(() => expect(trashNote).toHaveBeenCalledWith({ noteId: NOTE_ID }));
  });

  it("shows the 노트 in the 휴지통 at once, and is not sent while what was typed does not get through", async () => {
    saveBody.mockReturnValue(new Promise(() => {}));
    serve(note("글"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContentAt(editor.state.doc.content.size, "<p>방금 쓴 줄</p>"));

    await chooseTrash();
    expect(await screen.findByText("휴지통에 있는 노트입니다. 30일 뒤 완전히 지워집니다.")).toBeTruthy();
    expect((await editorInstance()).getText()).toContain("방금 쓴 줄");
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    expect(trashNote).not.toHaveBeenCalled();
  });

  it("keeps what was typed for the 사용자 to decide on when the server did not take it", async () => {
    saveBody.mockRejectedValue(new Error("no"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    serve(note("글"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContentAt(editor.state.doc.content.size, "<p>방금 쓴 줄</p>"));
    await act(() => vi.advanceTimersByTimeAsync(60_000));

    await chooseTrash();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
    expect(trashNote).toHaveBeenCalledWith({ noteId: NOTE_ID });
    const [kept] = drafts.outbox.issues();
    expect(kept.edit.kind === "body" && kept.edit.doc).toContain("방금 쓴 줄");
  });

  it("shows a 노트 in it to read, not to edit, and brings it back", async () => {
    serve(trashed(h.tasks(h.task("", { id: "abc123" }))));
    const { rerender } = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));

    expect(screen.getByText("휴지통에 있는 노트입니다. 30일 뒤 완전히 지워집니다.")).toBeTruthy();
    expect(editor.isEditable).toBe(false);
    expect(screen.getByLabelText("노트 제목")).toHaveProperty("readOnly", true);
    expect(screen.queryByRole("button", { name: "노트 메뉴" })).toBeNull();
    expect(editor.getText()).toContain("장보기");

    fireEvent.click(screen.getByRole("button", { name: "복원" }));
    expect(restoreNote).toHaveBeenCalledWith({ noteId: NOTE_ID });
    serve(note("글"));
    rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await vi.waitFor(async () => expect((await editorInstance()).isEditable).toBe(true));
    for (const sent of [saveBody, renameTask, createTask]) {
      expect(sent).not.toHaveBeenCalled();
    }
  });
});

describe("마크다운으로 내보내기", () => {
  let saveFile: MockInstance<PlatformAdapter["saveFile"]>;
  beforeEach(async () => {
    saveFile = vi.spyOn(await getPlatform(), "saveFile").mockResolvedValue();
  });
  afterEach(() => saveFile.mockRestore());

  async function chooseExport() {
    fireEvent.click(screen.getByRole("button", { name: "노트 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "마크다운으로 내보내기" }));
  }

  it("saves what is on screen, with a title, text and checkbox not saved yet", async () => {
    // Nothing typed here reaches the backend.
    for (const save of [update, saveBody, renameTask, saveDetail]) {
      save.mockReturnValue(new Promise(() => {}));
    }
    serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    const editor = await editorInstance();
    await act(() => vi.advanceTimersByTimeAsync(0));

    fireEvent.change(screen.getByLabelText("노트 제목"), { target: { value: "고친 제목" } });
    act(() => {
      editor.commands.insertContentAt(editor.state.doc.content.size, "<p>방금 쓴 줄</p>");
      editor.commands.insertContentAt(3 + "장보기".length, " 목록");
    });
    await chooseExport();

    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    const [name, blob] = saveFile.mock.calls[0];
    expect(name).toBe("고친 제목.md");
    expect(await blob.text()).toMatch(/^- \[ \] 장보기 목록\n+방금 쓴 줄\n$/u);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says so when the file could not be saved, until the next try works", async () => {
    saveFile.mockRejectedValueOnce(new Error("disk full"));
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    await chooseExport();
    expect((await screen.findByRole("alert")).textContent).toContain("내보내지 못했습니다");

    await chooseExport();
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("cannot be started again while the file is being saved", async () => {
    saveFile.mockReturnValue(new Promise(() => {}));
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    await chooseExport();
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(1));
    await chooseExport();
    await act(() => vi.advanceTimersByTimeAsync(100));

    expect(saveFile).toHaveBeenCalledTimes(1);
  });

  it("asks for another press when the browser wants one, and saves the same file", async () => {
    saveFile.mockRejectedValueOnce(new PressExpiredError());
    serve(note("첫 줄"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();

    await chooseExport();
    fireEvent.click(await screen.findByRole("button", { name: "저장하기" }));

    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledTimes(2));
    expect(await saveFile.mock.calls[1][1].text()).toBe("첫 줄\n");
    await vi.waitFor(() => expect(screen.queryByRole("button", { name: "저장하기" })).toBeNull());
    expect(screen.queryByRole("alert")).toBeNull();
  });

  describe("while the server does not answer", () => {
    /** Answers what was asked so far, too late. */
    let answer: () => void;
    let setSocket: (isOpen: boolean) => void;

    async function openWithSilentServer({ isSocketOpen }: { isSocketOpen: boolean }) {
      let isWebSocketConnected = isSocketOpen;
      const listeners = new Set<() => void>();
      const asked: (() => void)[] = [];
      answer = () => {
        for (const resolve of asked) {
          resolve();
        }
      };
      setSocket = (isOpen) => {
        isWebSocketConnected = isOpen;
        for (const listener of listeners) {
          listener();
        }
      };
      serve(note('<div data-attachment-id="file1"></div>'));
      vi.mocked(useConvex).mockReturnValue({
        connectionState: () => ({ isWebSocketConnected }),
        subscribeToConnectionState: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
        query: () =>
          new Promise((resolve) => asked.push(() => resolve({ fileName: "a.pdf", mimeType: "", url: "https://a" }))),
      } as never);
      render(
        <ConnectionProvider isConfirmed={true}>
          <NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />
        </ConnectionProvider>,
      );
      await editorInstance();
    }
    const alertText = () => screen.queryByRole("alert")?.textContent;

    async function expectNothingLater() {
      await act(async () => {
        setSocket(true);
        answer();
        await vi.advanceTimersByTimeAsync(EXPORT_WAIT_MS);
      });
      expect(saveFile).not.toHaveBeenCalled();
    }

    it("says at once that it cannot be done when it is known to be offline", async () => {
      await openWithSilentServer({ isSocketOpen: false });
      await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
      await chooseExport();
      await vi.waitFor(() => expect(alertText()).toContain("연결이 없어 이 노트를 내보내지 못했습니다"));
      await expectNothingLater();
    });

    it("stops waiting once the connection is lost", async () => {
      await openWithSilentServer({ isSocketOpen: true });
      await chooseExport();
      await act(() => vi.advanceTimersByTimeAsync(100));
      expect(alertText()).toBeUndefined();
      act(() => setSocket(false));
      await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
      await vi.waitFor(() => expect(alertText()).toContain("연결이 없어"));
      await expectNothingLater();
    });

    it("stops waiting on a connection that only seems open", async () => {
      await openWithSilentServer({ isSocketOpen: true });
      await chooseExport();
      await act(() => vi.advanceTimersByTimeAsync(EXPORT_WAIT_MS + 100));
      await vi.waitFor(() => expect(alertText()).toContain("연결이 없어"));
      await expectNothingLater();
    });
  });
});

describe("a 노트 opened from what this device kept", () => {
  const OLD: Served = { note: metadata("옛 제목"), body: note("옛 글").body };
  const newer = (content: string): Served => ({ note: metadata("새 제목"), body: { ...note(content).body, version: 7 } });

  /** Opens it with the server silent, over what the device kept of the 노트 and these 태스크. */
  function openKept(kept: Served, tasks: NonNullable<Backend["tasks"]> = {}) {
    const device = createDeviceCache("alice", memoryCacheStorage());
    device.put(cacheKey(api.notes.get, { noteId: NOTE_ID, withTrashed: true }), kept.note as never);
    device.put(cacheKey(api.notes.getBody, { noteId: NOTE_ID }), kept.body);
    const taskIds = Object.keys(tasks);
    const found = taskIds.map((taskId) => ({ taskId, task: withId(taskId, tasks[taskId]) }));
    device.put(cacheKey(api.tasks.lookup, { taskIds: taskIds as Id<"tasks">[] }), found);

    vi.mocked(useQuery).mockReturnValue(undefined);
    vi.mocked(useConvex).mockReturnValue({
      watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined }),
      connectionState: () => ({ inflightMutations: 0 }),
    } as never);
    const ui = () => (
      <QueryCacheProvider device={device}>
        <NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />
      </QueryCacheProvider>
    );
    const view = render(ui());
    return {
      /** The server answers, all but the queries named. */
      answer(served: Served, backend: Backend, silent: string[] = []) {
        const client = vi.mocked(useConvex)();
        serve(served, backend);
        vi.mocked(useConvex).mockReturnValue(client);
        const answered = vi.mocked(useQuery).getMockImplementation()!;
        vi.mocked(useQuery).mockImplementation(((ref: never, args: never) =>
          silent.includes(getFunctionName(ref)) ? undefined : answered(ref, args)) as never);
        view.rerender(ui());
      },
    };
  }
  const title = () => screen.getByLabelText<HTMLInputElement>("노트 제목");

  it("takes no edit until the server's body is in, and saves on that version", async () => {
    const { answer } = openKept(OLD);
    const editor = await editorInstance();
    expect(editor.getText()).toBe("옛 글");
    expect(editor.isEditable).toBe(false);
    expect(title().readOnly).toBe(true);

    answer(newer("다른 기기의 글"), {});
    expect(editor.getText()).toBe("다른 기기의 글");
    expect(editor.isEditable).toBe(true);
    expect(title().readOnly).toBe(false);
    expect(title().value).toBe("새 제목");
    expect(document.activeElement).toBe(editor.view.dom);
    expect(editor.state.selection.from).toBe("다른 기기의 글".length + 1);

    act(() => void editor.commands.insertContentAt(editor.state.doc.content.size, "<p>이어 쓴 글</p>"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(saveBody).toHaveBeenCalledOnce();
    expect(saveBody.mock.calls[0][0].baseVersion).toBe(7);
    expect(savedContent()).toContain("다른 기기의 글");
  });

  it("saves nothing while locked, whatever changes the editor, nor on leaving", async () => {
    openKept(OLD);
    const editor = await editorInstance();
    act(() => void editor.commands.insertContentAt(0, "<p>끼어든 글</p>"));
    await act(() => vi.advanceTimersByTimeAsync(1000));
    cleanup();
    await vi.advanceTimersByTimeAsync(1000);
    expect(saveBody).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("stays locked until the 태스크 in it are the server's too, and sends them nothing old", async () => {
    const body = h.tasks(h.task("", { id: "abc123" }));
    const kept: Served = { note: metadata("회의"), body: note(body).body };
    const { answer } = openKept(kept, { abc123: { title: "옛 이름", status: "todo", detail: detailOf("옛 상세") } });
    const editor = await editorInstance();
    expect(editor.getText()).toContain("옛 이름");
    expect(editor.getText()).toContain("옛 상세");

    const now: Backend = { tasks: { abc123: { title: "새 이름", status: "done", detail: detailOf("새 상세") } } };
    answer(newer(body), now, ["tasks:lookup"]);
    expect(editor.isEditable).toBe(false);

    answer(newer(body), now);
    expect(editor.isEditable).toBe(true);
    expect(editor.getText()).toContain("새 이름");
    expect(editor.getText()).toContain("새 상세");
    expect(editor.getText()).not.toContain("옛");
    await act(() => vi.advanceTimersByTimeAsync(1000));
    for (const sent of [saveBody, renameTask, saveDetail, setTaskStatus, createTask]) {
      expect(sent).not.toHaveBeenCalled();
    }
  });

  it("makes no new 태스크 of one the device kept and the server has purged", async () => {
    const body = h.tasks(h.task("", { id: "abc123" }));
    const kept: Served = { note: metadata("회의"), body: note(body).body };
    const { answer } = openKept(kept, { abc123: { title: "버린 일", status: "todo", detail: detailOf("버린 상세") } });
    const editor = await editorInstance();
    expect(editor.getText()).toContain("버린 일");

    answer(kept, { tasks: {} });
    expect(editor.isEditable).toBe(true);
    expect(editor.getText()).not.toContain("버린");
    await act(() => vi.advanceTimersByTimeAsync(1000));
    for (const sent of [createTask, saveBody]) {
      expect(sent).not.toHaveBeenCalled();
    }
  });

  describe("with the server out of reach", () => {
    const LINE = `${h.tasks(h.task("", { id: "abc123" }))}<p>글</p>`;
    const TASKS: NonNullable<Backend["tasks"]> = { abc123: { title: "장보기", status: "todo", detail: detailOf("우유") } };

    async function openOffline(kept: Served, tasks: NonNullable<Backend["tasks"]> = {}) {
      disconnect();
      const device = createDeviceCache("alice", memoryCacheStorage());
      device.put(cacheKey(api.notes.get, { noteId: NOTE_ID, withTrashed: true }), kept.note as never);
      device.put(cacheKey(api.notes.getBody, { noteId: NOTE_ID }), kept.body);
      const taskIds = Object.keys(tasks);
      device.put(
        cacheKey(api.tasks.lookup, { taskIds: taskIds as Id<"tasks">[] }),
        taskIds.map((taskId) => ({ taskId, task: withId(taskId, tasks[taskId]) })),
      );
      vi.mocked(useQuery).mockReturnValue(undefined);
      vi.mocked(useConvex).mockReturnValue({
        watchQuery: () => ({ onUpdate: () => () => {}, localQueryResult: () => undefined }),
        connectionState: () => ({ inflightMutations: 0, isWebSocketConnected: false }),
        subscribeToConnectionState: () => () => {},
      } as never);
      render(
        <ConnectionProvider isConfirmed={false}>
          <QueryCacheProvider device={device}>
            <NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />
          </QueryCacheProvider>
        </ConnectionProvider>,
      );
      const editor = await editorInstance();
      expect(editor.isEditable).toBe(false);
      await act(() => vi.advanceTimersByTimeAsync(SLOW_MS));
      return editor;
    }
    const doc = () => JSON.parse(drafts.outbox.body(NOTE_ID)!.doc) as DocNode;

    it("takes edits of the text and the title, from the version kept", async () => {
      const editor = await openOffline(OLD);
      expect(editor.isEditable).toBe(true);
      act(() => void editor.commands.insertContentAt(editor.state.doc.content.size, "<p>오프라인 글</p>"));
      fireEvent.change(title(), { target: { value: "오프라인 제목" } });
      expect(markdownOf(drafts.outbox.body(NOTE_ID)!.doc)).toContain("오프라인 글");
      expect(drafts.outbox.body(NOTE_ID)!.base.version).toBe(1);
      expect(drafts.outbox.unsent().titles.get(NOTE_ID)).toBe("오프라인 제목");
      expect(screen.getByRole("status").textContent).toBe("이 기기에 저장됨 — 연결되면 보냅니다");
    });

    it("takes edits of a 태스크's text, tick, status and detail, over what this device kept", async () => {
      const editor = await openOffline({ note: metadata("회의"), body: note(LINE).body }, TASKS);
      act(() => {
        editor.commands.insertContentAt(endOf(editor, "장보기"), " 목록");
        editor.commands.insertContentAt(endOf(editor, "우유"), " 둘");
      });
      fireEvent.click(editor.view.dom.querySelector("li[data-task-id] > label > input")!);
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(drafts.outbox.unsent().taskChanges.map(({ taskId, change }) => ({ taskId, ...change }))).toEqual([
        { taskId: "abc123", kind: "title", from: "장보기", to: "장보기 목록" },
        { taskId: "abc123", kind: "status", from: "todo", to: "done" },
      ]);
      expect(drafts.outbox.details().get("abc123")).toMatchObject({ doc: detailOf("우유 둘"), base: { version: 0 } });

      act(() => setCheckboxStatus(editor, "abc123" as Id<"tasks">, "in_progress"));
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(drafts.outbox.unsent().taskChanges.at(-1)?.change).toEqual({ kind: "status", from: "todo", to: "in_progress" });
      // The 노트 holds only the 태스크's id.
      expect(drafts.outbox.body(NOTE_ID)).toBeUndefined();
      expect(createTask).not.toHaveBeenCalled();
    });

    it("says the edits are on this device once those of a checkbox are too", async () => {
      const editor = await openOffline({ note: metadata("회의"), body: note(LINE).body }, TASKS);
      act(() => void editor.commands.insertContentAt(endOf(editor, "글"), " 더"));
      expect(screen.getByRole("status").textContent).toBe("이 기기에 저장됨 — 연결되면 보냅니다");
      act(() => void editor.commands.insertContentAt(endOf(editor, "장보기"), " 목록"));
      expect(screen.getByRole("status").textContent).toBe("저장 대기");
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(screen.getByRole("status").textContent).toBe("이 기기에 저장됨 — 연결되면 보냅니다");
    });

    it("shows such edits again when opened again", async () => {
      const kept = { note: metadata("회의"), body: note(LINE).body };
      const editor = await openOffline(kept, TASKS);
      act(() => void editor.commands.insertContentAt(endOf(editor, "장보기"), " 목록"));
      cleanup();
      expect((await openOffline(kept, TASKS)).getText()).toContain("장보기 목록");
    });

    it("leaves a 태스크 this device never saw as it is, and says why when pressed", async () => {
      const editor = await openOffline({ note: metadata("회의"), body: note(LINE).body });
      const before = editor.getJSON();
      const at = editor.state.doc.resolve(4).pos;
      act(() => void editor.commands.insertContentAt(at, "몰래"));
      const box = editor.view.dom.querySelector<HTMLInputElement>("li[data-task-id] > label > input")!;
      fireEvent.click(box);
      expect(box.checked).toBe(false);
      expect(editor.getJSON()).toEqual(before);
      expect(screen.getByRole("alert").textContent).toContain("연결되면 보이고 고칠 수 있습니다");
      expect(drafts.outbox.hasUnsent()).toBe(false);
    });

    it("lets a 태스크's line be deleted, still showing the others", async () => {
      const two = h.tasks(h.task("", { id: "abc123" }), h.task("", { id: "def456" }));
      const editor = await openOffline(
        { note: metadata("회의"), body: note(two).body },
        { ...TASKS, def456: { title: "빨래", status: "todo" } },
      );
      expect(editor.getText()).toContain("빨래");
      const first = editor.state.doc.firstChild!.firstChild!;
      act(() => void editor.view.dispatch(editor.state.tr.delete(1, 1 + first.nodeSize)));
      expect(docTaskIds(doc())).toEqual(["def456"]);
      const kept = drafts.outbox.body(NOTE_ID)!.doc;
      cleanup();

      const again = await openOffline(
        { note: metadata("회의"), body: { doc: kept, version: 1 } },
        {
          ...TASKS,
          def456: { title: "빨래", status: "todo" },
        },
      );
      expect(again.getText()).toContain("빨래");
      expect(again.getText()).not.toContain("장보기");
    });

    it("keeps a new checkbox in the 노트 with its text, and makes no 태스크 of it yet", async () => {
      const editor = await openOffline(OLD);
      act(() => void editor.commands.insertContentAt(editor.state.doc.content.size, h.tasks(h.task("새 일"))));
      expect(JSON.stringify(doc())).toContain("새 일");
      await act(() => vi.advanceTimersByTimeAsync(2000));
      expect(createTask).not.toHaveBeenCalled();
    });
  });

  it("waits for 태스크 only the server's body has", async () => {
    const { answer } = openKept(OLD);
    const editor = await editorInstance();
    const served = newer(h.tasks(h.task("", { id: "abc123" })));
    answer(served, {}, ["tasks:lookup"]);
    expect(editor.isEditable).toBe(false);
    answer(served, {});
    expect(editor.isEditable).toBe(true);
    expect(editor.getText()).toContain("장보기");
  });
});

describe("데일리 노트의 제목", () => {
  const field = () => screen.getByLabelText<HTMLInputElement>("노트 제목");
  const daily = (date: string, title = date): Served => {
    const served = note("글", title);
    return { ...served, note: { ...served.note, isDailyNote: true, dailyNoteDate: date } };
  };
  async function open(served: Served) {
    vi.setSystemTime(new Date(2026, 11, 26, 15, 0));
    serve(served);
    const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    return { view, editor: await editorInstance() };
  }

  it.each([
    ["2026-12-24", "12월 24일 목요일"],
    ["2025-12-24", "2025년 12월 24일 수요일"],
  ])("reads %s as %s, and cannot be typed over", async (date, shown) => {
    await open(daily(date));
    expect(field().value).toBe(shown);
    expect(field().readOnly).toBe(true);
  });

  it("is still the date where the 노트 is saved and exported, and is never sent itself", async () => {
    const saveFile = vi.spyOn(await getPlatform(), "saveFile").mockResolvedValue();
    const { editor } = await open(daily("2026-12-24"));
    act(() => void editor.commands.insertContentAt(0, "<p>더 쓴 글</p>"));
    fireEvent.blur(field());
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(saveBody).toHaveBeenCalledOnce();
    expect(update).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "노트 메뉴" }));
    fireEvent.click(await screen.findByRole("menuitem", { name: "마크다운으로 내보내기" }));
    await vi.waitFor(() => expect(saveFile).toHaveBeenCalledOnce());
    expect(saveFile.mock.calls[0][0]).toBe("2026-12-24.md");
    saveFile.mockRestore();
  });

  it("of one renamed before is the name it was given, and can still be changed", async () => {
    await open(daily("2026-12-24", "이사하는 날"));
    expect(field().value).toBe("이사하는 날");
    fireEvent.change(field(), { target: { value: "이사한 날" } });
    await act(() => vi.advanceTimersByTimeAsync(1000));
    expect(update).toHaveBeenCalledOnce();
  });
});

describe("제목 아래 메타 줄", () => {
  const meta = () => screen.getByText(/^수정/u).parentElement!.textContent;
  const at = (...time: [number, number, number, number, number]) => new Date(...time).getTime();

  it("names a 데일리 노트 and counts the closed 태스크, and says when it was changed today", async () => {
    vi.setSystemTime(new Date(2026, 11, 24, 15, 0));
    const served = note(BODY);
    served.note = { ...served.note, isDailyNote: true, updatedAt: at(2026, 11, 24, 9, 5) };
    serve(served, { tasks: { abc123: { title: "장보기", status: "done" }, d2: { title: "빨래", status: "in_progress" } } });
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();
    expect(meta()).toBe("데일리 노트태스크 1/2 완료태스크 2개 중 1개 완료수정 09:05");
  });

  it.each([
    ["this year", at(2026, 11, 8, 9, 5), "프로젝트 없음수정 12월 8일"],
    ["before", at(2025, 11, 8, 9, 5), "프로젝트 없음수정 2025년 12월 8일"],
  ])("says the day alone for a 노트 without 태스크 changed %s", async (_, updatedAt, shown) => {
    vi.setSystemTime(new Date(2026, 11, 24, 15, 0));
    const served = note("글");
    served.note = { ...served.note, updatedAt };
    serve(served);
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();
    expect(meta()).toBe(shown);
  });
});

describe("저장 상태의 자리", () => {
  it("is in the breadcrumb line and not in the 노트", async () => {
    serve(note("글"));
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();
    expect(screen.getByTestId("breadcrumb").textContent).toBe("저장됨");
    expect(screen.getByRole("article").textContent).not.toContain("저장됨");
  });

  describe("of what is written on a checkbox, which its 태스크 has and the body does not (zk-note#126)", () => {
    const state = () => screen.getByTestId("breadcrumb").textContent;
    const writeAfter = (editor: Editor, text: string, more: string) =>
      act(() => void editor.commands.insertContentAt(endOf(editor, text), more));

    it("is not 「저장됨」 from the first letter until the server has the title", async () => {
      let land = () => {};
      renameTask.mockReturnValueOnce(
        new Promise((resolve) => {
          land = () => resolve(null);
        }),
      );
      serve(note(h.tasks(h.task("장보기", { id: "abc123" }))));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      expect(state()).toBe("저장됨");

      writeAfter(editor, "장보기", " 목록");
      expect(state()).toBe("저장 대기");
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(renameTask).toHaveBeenCalledTimes(1);
      expect(state()).toBe("저장 중…");
      await act(async () => land());
      expect(state()).toBe("저장됨");
    });

    it("counts what was written under the line", async () => {
      let land = () => {};
      saveDetail.mockReturnValueOnce(
        new Promise((resolve) => {
          land = () => resolve({ status: "saved" });
        }),
      );
      serve(note(h.tasks(h.task("장보기", { id: "abc123" }))), {
        tasks: { abc123: { title: "장보기", status: "todo", detail: detailOf("우유"), detailVersion: 3 } },
      });
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      writeAfter(editor, "우유", " 둘");
      expect(state()).toBe("저장 대기");
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(state()).toBe("저장 중…");
      await act(async () => land());
      expect(state()).toBe("저장됨");
    });

    it("does not wait for a syllable being composed in the 노트's own text, which the server has", async () => {
      serve(note(`${h.tasks(h.task("장보기", { id: "abc123" }))}<p>글</p>`));
      render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      fireEvent.compositionStart(editor.view.dom);
      writeAfter(editor, "글", "쓰");
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(saveBody).toHaveBeenCalledTimes(1);
      expect(state()).toBe("저장됨");

      writeAfter(editor, "장보기", " 목");
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(renameTask).not.toHaveBeenCalled();
      expect(state()).toBe("저장 대기");
      fireEvent.compositionEnd(editor.view.dom);
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(renameTask).toHaveBeenCalledTimes(1);
      expect(state()).toBe("저장됨");
    });

    it("sends each word once from a page that hid before the 태스크 was looked up, and came back", async () => {
      const text = h.tasks(h.task("새"));
      serve(note(text), { unanswered: ["newtask"] });
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(1500));
      writeAfter(editor, "새", " 안");
      await act(() => vi.advanceTimersByTimeAsync(1500));
      act(writeTyped);
      writeAfter(editor, "새 안", "녕");
      await act(() => vi.advanceTimersByTimeAsync(1500));

      serve(note(text), { tasks: { newtask: { title: "새 안", status: "todo" } } });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(renameTask.mock.calls.map(([{ title }]) => title)).toEqual(["새 안", "새 안녕"]);
      expect(editor.state.doc.textContent).toContain("새 안녕");
      expect(state()).toBe("저장됨");
    });

    it("is not 「저장됨」 while the title waits for its new 태스크 to be looked up", async () => {
      const text = h.tasks(h.task("새"));
      serve(note(text), { unanswered: ["newtask"] });
      const view = render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      const editor = await editorInstance();
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(shownTaskIds(editor)).toEqual(["newtask"]);
      writeAfter(editor, "새", " 안");
      await act(() => vi.advanceTimersByTimeAsync(1500));
      expect(renameTask).not.toHaveBeenCalled();
      expect(state()).toBe("저장 대기");

      serve(note(text), { tasks: { newtask: { title: "새", status: "todo" } } });
      view.rerender(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
      await act(() => vi.advanceTimersByTimeAsync(500));
      expect(renameTask).toHaveBeenCalledTimes(1);
      expect(state()).toBe("저장됨");
    });
  });

  it("is empty for a 노트 in the 휴지통", async () => {
    const served = note("글");
    served.note = { ...served.note, deletedAt: Date.now() };
    serve(served);
    render(<NoteEditor noteId={NOTE_ID} onOpenNote={openNote} />);
    await editorInstance();
    expect(screen.getByTestId("breadcrumb").textContent).toBe("");
  });
});
