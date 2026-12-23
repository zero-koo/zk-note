/**
 * Opens the signed-in 사용자's unsent edits (ADR-0015, ADR-0026) and sends
 * them once the server has accepted the session. Each 사용자's are kept apart,
 * so another 사용자 signing in on this device never sees them.
 *
 * What an edit came to is told here when no 노트 screen is open to tell it:
 * the 충돌 사본 it went into, or what the 사용자 has to decide.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { useMutation } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { usePlatform } from "~/lib/platform";
import { memoryDraftStorage, type DraftBook, type TaskFields } from "~/lib/drafts/book";
import { openDrafts, type Drafts } from "~/lib/drafts/drafts";
import type { Outbox, SendEdit } from "~/lib/drafts/outbox";
import { sendTaskFields, type TaskMutations } from "~/lib/drafts/send";
import { overlayTitles } from "~/lib/drafts/shown-titles";
import { useConnection } from "~/lib/connection";
import { OverlayContext, useQuery } from "~/lib/query-cache";
import { NoticeLine } from "../layout/ConnectionNotice";
import { LoadingText } from "../layout/LoadingText";
import { NoteIssues } from "./NoteIssues";

export const DraftsContext = createContext<Drafts | null>(null);

export function useDrafts(): Drafts {
  const drafts = useContext(DraftsContext);
  if (drafts === null) throw new Error("useDrafts() needs a <DraftsProvider>.");
  return drafts;
}

export const useTaskDrafts = (): DraftBook => useDrafts().tasks;

/** What `select` reads of the unsent edits of 노트, kept up to date. It must return the same value until that changes. */
export function useOutbox<T>(select: (outbox: Outbox) => T): T {
  const { notes } = useDrafts();
  const read = () => select(notes);
  return useSyncExternalStore(notes.subscribe, read, read);
}

/**
 * A number that changes with the unsent details, whichever view they are
 * from: a view showing a detail looks again when it does.
 */
export function useDetailChanges(): number {
  const book = useTaskDrafts();
  const [changes, count] = useReducer((n: number) => n + 1, 0);
  useEffect(() => book.onDetailChange(count), [book]);
  return changes;
}

const AnnounceCopyContext = createContext<(copyId: string) => void>(() => {});

/**
 * Send changed 태스크 fields, kept as a draft until the send is over. A
 * detail that went into a 충돌 사본 is announced.
 */
export function useSendTask(): (taskId: Id<"tasks">, fields: TaskFields) => Promise<void> {
  const book = useTaskDrafts();
  const mutations = useTaskMutations();
  const announceCopy = useContext(AnnounceCopyContext);
  return async (taskId, fields) => {
    const copyId = await sendTaskFields(book, mutations, taskId, fields);
    if (copyId !== null) announceCopy(copyId);
  };
}

function useTaskMutations(): TaskMutations {
  const update = useMutation(api.tasks.update);
  const updateStatus = useMutation(api.tasks.updateStatus);
  const saveDetail = useMutation(api.tasks.saveDetail);
  return {
    update: (args) => update({ ...args, taskId: args.taskId as Id<"tasks"> }),
    saveDetail: (args) => saveDetail({ ...args, taskId: args.taskId as Id<"tasks"> }),
    updateStatus: (args) => updateStatus({ ...args, taskId: args.taskId as Id<"tasks"> }),
  };
}

function useSendEdit(): Omit<SendEdit, "onCopied"> {
  const applyBody = useMutation(api.notes.applyBody);
  const applyTitle = useMutation(api.notes.applyTitle);
  return {
    body: ({ key, noteId, title, base, doc }) =>
      applyBody({ key, noteId: noteId as Id<"notes">, title, baseVersion: base.version, saveKey: base.saveKey, doc }),
    title: ({ key, noteId, from, to }) => applyTitle({ key, noteId: noteId as Id<"notes">, from, to }),
  };
}

export function DraftsProvider({ children }: { children: ReactNode }): ReactElement {
  const user = useQuery(api.auth.currentUser);
  if (!user) {
    return (
      <div role="status" className="p-4 text-muted">
        <LoadingText />
      </div>
    );
  }
  return (
    <UserDrafts key={user._id} userId={user._id}>
      {children}
    </UserDrafts>
  );
}

interface Copy {
  copyId: Id<"notes">;
  /** Its 노트 was deleted elsewhere, rather than saved. */
  isNoteGone: boolean;
}

function UserDrafts({ userId, children }: { userId: string; children: ReactNode }): ReactElement {
  const platform = usePlatform();
  const { isConfirmed } = useConnection();
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const [copies, setCopies] = useState<Copy[]>([]);
  const announceCopy = useCallback(
    (copyId: string, isNoteGone = false) =>
      setCopies((prev) =>
        prev.some((copy) => copy.copyId === copyId) ? prev : [...prev, { copyId: copyId as Id<"notes">, isNoteGone }],
      ),
    [],
  );
  const sendEdit = useSendEdit();
  const taskMutations = useTaskMutations();

  useEffect(() => {
    let isOver = false;
    let opened: Drafts | null = null;
    void openDrafts(platform.drafts, userId)
      .catch((error: unknown) => {
        console.error("임시 저장소를 열지 못했습니다:", error);
        return openDrafts(memoryDraftStorage(), userId);
      })
      .then((drafts) => {
        if (isOver) return drafts.notes.close();
        opened = drafts;
        setDrafts(drafts);
      });
    return () => {
      isOver = true;
      opened?.notes.close();
    };
  }, [platform, userId]);

  useEffect(() => {
    if (drafts === null || !isConfirmed) return;
    for (const draft of drafts.tasks.found) {
      sendTaskFields(drafts.tasks, taskMutations, draft.taskId, draft).then(
        (copyId) => {
          if (copyId !== null) announceCopy(copyId);
        },
        (error: unknown) => console.error("임시 저장한 편집을 보내지 못했습니다:", error),
      );
    }
    return drafts.notes.connect({ ...sendEdit, onCopied: announceCopy });
    // Once: a session once confirmed stays so, and the mutations' identities do not matter.
  }, [drafts, isConfirmed]);

  if (drafts === null) {
    return (
      <div role="status" className="p-4 text-muted">
        <LoadingText />
      </div>
    );
  }
  return (
    <DraftsContext.Provider value={drafts}>
      <UnsentNotice />
      <AnnounceCopyContext.Provider value={announceCopy}>
        <WithUnsentTitles>{children}</WithUnsentTitles>
      </AnnounceCopyContext.Provider>
      {copies.length > 0 && <CopyNotice copies={copies} onDismiss={() => setCopies([])} />}
    </DraftsContext.Provider>
  );
}

function WithUnsentTitles({ children }: { children: ReactNode }): ReactElement {
  const titles = useOutbox((outbox) => outbox.titles());
  const overlay = useMemo(() => overlayTitles(titles), [titles]);
  return <OverlayContext value={overlay}>{children}</OverlayContext>;
}

/** What the 사용자 should know of edits the server does not have, wherever they are in the app. */
function UnsentNotice(): ReactElement {
  const { notes, tasks } = useDrafts();
  const { isConfirmed, isOffline } = useConnection();
  const count = useOutbox((outbox) => outbox.count()) + (isConfirmed ? 0 : tasks.found.length);
  const hasFailedToKeep = useOutbox((outbox) => outbox.hasFailedToKeep());

  // Edits on this device go out the next time the app opens here. Closing is
  // held up where they can go out now, and where they are not on the device.
  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      notes.flush();
      if (notes.isAtRisk() || (notes.isSending() && !isOffline)) event.preventDefault();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [notes, isOffline]);

  return (
    <>
      {isOffline && count > 0 && (
        <NoticeLine>보내지 못한 편집 {count}개가 이 기기에 있습니다. 연결되면 보냅니다.</NoticeLine>
      )}
      {hasFailedToKeep && (
        <NoticeLine>
          <span className="text-danger">
            이 기기에 편집을 저장하지 못했습니다. 서버에 저장될 때까지 앱을 끄지 마세요.
          </span>
        </NoticeLine>
      )}
      <NoteIssues />
    </>
  );
}

function CopyNotice({
  copies,
  onDismiss,
}: {
  copies: Copy[];
  onDismiss: () => void;
}): ReactElement {
  const targets = useQuery(api.notes.linkTargets, { noteIds: copies.map(({ copyId }) => copyId) });
  const titles = new Map((targets ?? []).map((t) => [t.noteId, t.title]));
  return (
    <div
      role="alert"
      className="fixed inset-x-0 bottom-0 flex flex-col gap-2 border-t border-border-strong bg-sidebar px-4 py-3 text-sm"
    >
      {copies.some(({ isNoteGone }) => !isNoteGone) && (
        <p>
          다른 곳에서 먼저 저장한 글이 있습니다. 그 글은 그대로 두고, 이 기기에서 고친 내용은 충돌 사본으로
          저장했습니다.
        </p>
      )}
      {copies.some(({ isNoteGone }) => isNoteGone) && (
        <p>다른 곳에서 지운 노트에 쓴 글이 있습니다. 이 기기에서 고친 내용은 충돌 사본으로 저장했습니다.</p>
      )}
      <ul className="flex flex-wrap gap-3">
        {copies.map(({ copyId }) => (
          <li key={copyId}>
            <Link to="/notes/$noteId" params={{ noteId: copyId }} className="underline">
              {titles.get(copyId) ?? "충돌 사본"} 열기
            </Link>
          </li>
        ))}
      </ul>
      <button
        type="button"
        onClick={onDismiss}
        className="self-start rounded border border-border-strong px-3 py-1.5 hover:bg-hover"
      >
        닫기
      </button>
    </div>
  );
}
