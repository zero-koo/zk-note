/**
 * Opens the signed-in 사용자's drafts (issue #31, ADR-0015) and sends the
 * ones left from an earlier run. Each 사용자's drafts are kept apart, so
 * another 사용자 signing in on this device never sees them. They open with
 * the app, and are sent once the server has accepted the session.
 *
 * A 충돌 사본 no 노트 screen is open for is announced here: that of a draft
 * from an earlier run, and that of a 태스크's detail.
 */

import { createContext, useCallback, useContext, useEffect, useReducer, useState, type ReactElement, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { usePlatform } from "~/lib/platform";
import { memoryDraftStorage, openDraftBook, type DraftBook, type TaskFields } from "~/lib/drafts/book";
import { sendNoteDraft, sendTaskFields, type NoteMutations, type TaskMutations } from "~/lib/drafts/send";
import { useConnection } from "~/lib/connection";
import { useQuery } from "~/lib/query-cache";
import { NoticeLine } from "../layout/ConnectionNotice";
import { LoadingText } from "../layout/LoadingText";

export const DraftsContext = createContext<DraftBook | null>(null);

export function useDrafts(): DraftBook {
  const book = useContext(DraftsContext);
  if (book === null) throw new Error("useDrafts() needs a <DraftsProvider>.");
  return book;
}

/**
 * A number that changes with the unsent details, whichever view they are
 * from: a view showing a detail looks again when it does.
 */
export function useDetailChanges(): number {
  const book = useDrafts();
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
  const book = useDrafts();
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

function useNoteMutations(): NoteMutations {
  const update = useMutation(api.notes.update);
  const saveBody = useMutation(api.notes.saveBody);
  return {
    update: (args) => update({ ...args, noteId: args.noteId as Id<"notes"> }),
    saveBody: (args) => saveBody({ ...args, noteId: args.noteId as Id<"notes"> }),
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

function UserDrafts({ userId, children }: { userId: string; children: ReactNode }): ReactElement {
  const platform = usePlatform();
  const { isConfirmed, isOffline } = useConnection();
  const [book, setBook] = useState<DraftBook | null>(null);
  const [copies, setCopies] = useState<Id<"notes">[]>([]);
  const announceCopy = useCallback(
    (copyId: string) => setCopies((prev) => [...new Set([...prev, copyId as Id<"notes">])]),
    [],
  );
  const noteMutations = useNoteMutations();
  const taskMutations = useTaskMutations();

  useEffect(() => {
    let cancelled = false;
    openDraftBook(platform.drafts, userId)
      .catch((error: unknown) => {
        console.error("임시 저장소를 열지 못했습니다:", error);
        return openDraftBook(memoryDraftStorage(), userId);
      })
      .then((opened) => {
        if (!cancelled) setBook(opened);
      });
    return () => {
      cancelled = true;
    };
  }, [platform, userId]);

  useEffect(() => {
    if (book === null || !isConfirmed) return;
    for (const draft of book.found) {
      const sent =
        draft.kind === "task"
          ? sendTaskFields(book, taskMutations, draft.taskId, draft)
          : sendNoteDraft(book, noteMutations, draft);
      sent.then(
        (copyId) => {
          if (copyId !== null) announceCopy(copyId);
        },
        (error: unknown) => console.error("임시 저장한 편집을 보내지 못했습니다:", error),
      );
    }
    // Sent once: a session once confirmed stays so, and the mutations' identities do not matter.
  }, [book, isConfirmed]);

  if (book === null) {
    return (
      <div role="status" className="p-4 text-muted">
        <LoadingText />
      </div>
    );
  }
  return (
    <DraftsContext.Provider value={book}>
      {isOffline && !isConfirmed && book.found.length > 0 && (
        <NoticeLine>지난번에 보내지 못한 편집이 이 기기에 있습니다. 연결되면 보냅니다.</NoticeLine>
      )}
      <AnnounceCopyContext.Provider value={announceCopy}>{children}</AnnounceCopyContext.Provider>
      {copies.length > 0 && <CopyNotice copies={copies} onDismiss={() => setCopies([])} />}
    </DraftsContext.Provider>
  );
}

function CopyNotice({
  copies,
  onDismiss,
}: {
  copies: Id<"notes">[];
  onDismiss: () => void;
}): ReactElement {
  const targets = useQuery(api.notes.linkTargets, { noteIds: copies });
  const titles = new Map((targets ?? []).map((t) => [t.noteId, t.title]));
  return (
    <div
      role="alert"
      className="fixed inset-x-0 bottom-0 flex flex-col gap-2 border-t border-border-strong bg-sidebar px-4 py-3 text-sm"
    >
      <p>
        다른 곳에서 먼저 저장한 글이 있습니다. 그 글은 그대로 두고, 이 기기에서 고친 내용은 충돌 사본으로
        저장했습니다.
      </p>
      <ul className="flex flex-wrap gap-3">
        {copies.map((copyId) => (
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
