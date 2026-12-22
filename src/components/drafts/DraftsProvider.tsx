/**
 * Opens the signed-in 사용자's drafts (issue #31, ADR-0015) and sends the
 * ones left from an earlier run. Each 사용자's drafts are kept apart, so
 * another 사용자 signing in on this device never sees them.
 *
 * A draft from an earlier run that lands in a 충돌 사본 is announced here,
 * since no 노트 screen is open for it.
 */

import { createContext, useContext, useEffect, useState, type ReactElement, type ReactNode } from "react";
import { useMutation } from "convex/react";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { usePlatform } from "~/lib/platform";
import { memoryDraftStorage, openDraftBook, type DraftBook, type TaskFields } from "~/lib/drafts/book";
import { sendNoteDraft, sendTaskFields, type NoteMutations, type TaskMutations } from "~/lib/drafts/send";
import { useQuery } from "~/lib/query-cache";

export const DraftsContext = createContext<DraftBook | null>(null);

export function useDrafts(): DraftBook {
  const book = useContext(DraftsContext);
  if (book === null) throw new Error("useDrafts() needs a <DraftsProvider>.");
  return book;
}

/** Send changed 태스크 fields, kept as a draft until the send is over. */
export function useSendTask(): (taskId: Id<"tasks">, fields: TaskFields) => Promise<void> {
  const book = useDrafts();
  const mutations = useTaskMutations();
  return (taskId, fields) => sendTaskFields(book, mutations, taskId, fields);
}

function useTaskMutations(): TaskMutations {
  const update = useMutation(api.tasks.update);
  const updateStatus = useMutation(api.tasks.updateStatus);
  return {
    update: (args) => update({ ...args, taskId: args.taskId as Id<"tasks"> }),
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
        불러오는 중…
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
  const [book, setBook] = useState<DraftBook | null>(null);
  const [copies, setCopies] = useState<Id<"notes">[]>([]);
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
        if (cancelled) return;
        setBook(opened);
        for (const draft of opened.found) {
          if (draft.kind === "task") {
            const { taskId, ...fields } = draft;
            sendTaskFields(opened, taskMutations, taskId, fields).catch(() => {});
          } else {
            sendNoteDraft(opened, noteMutations, draft).then(
              (copyId) => {
                if (copyId) setCopies((prev) => [...prev, copyId as Id<"notes">]);
              },
              (error: unknown) => console.error("임시 저장한 노트를 보내지 못했습니다:", error),
            );
          }
        }
      });
    return () => {
      cancelled = true;
    };
    // Opened once per 사용자; the mutations' identities do not matter.
  }, [platform, userId]);

  if (book === null) {
    return (
      <div role="status" className="p-4 text-muted">
        불러오는 중…
      </div>
    );
  }
  return (
    <DraftsContext.Provider value={book}>
      {children}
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
        오프라인에서 고친 노트를 다른 곳에서 먼저 저장했습니다. 이 기기에서 고친 내용은 충돌 사본으로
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
