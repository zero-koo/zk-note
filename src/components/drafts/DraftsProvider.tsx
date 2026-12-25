/**
 * Opens the signed-in 사용자's unsent edits (ADR-0015, ADR-0026) and sends
 * them once the server has accepted the session. Each 사용자's are kept apart,
 * so another 사용자 signing in on this device never sees them.
 *
 * The 충돌 사본 an edit went into is told of here when no 노트 screen is open
 * to tell it. What the 사용자 has to decide is in ToCheck.tsx.
 */

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import type { FunctionReference } from "convex/server";
import { Link } from "@tanstack/react-router";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { usePlatform } from "~/lib/platform";
import { openDrafts, type Drafts } from "~/lib/drafts/drafts";
import type { DetailEdit } from "~/lib/drafts/edits";
import type { MadeTable } from "~/lib/drafts/names";
import type { CopyReason, Outbox, SendEdit } from "~/lib/drafts/outbox";
import { lookedUp, overlayOf } from "~/lib/drafts/overlay";
import { refusingDraftStorage } from "~/lib/drafts/storage";
import { AttachmentFilesContext, useAttachmentFiles, withUnsentFiles } from "~/lib/attachment-files";
import { forgetLost, isAttaching, untilAttached, watchLostFiles, type LostFile } from "~/lib/attaching";
import { useConnection, useUntilReachable } from "~/lib/connection";
import { OverlayContext, useKeep, useLeaveRoom, useQuery, useWarmed } from "~/lib/query-cache";
import { keepStorage } from "~/lib/keep-storage";
import { untilOnDisk } from "~/lib/kept-at-once";
import { writeTyped } from "~/lib/leaving";
import { hasUnsubmitted } from "~/lib/reload";
import { useKeptMutation } from "~/lib/session-client";
import { uploadFile } from "~/lib/upload-file";
import { NoticeLine } from "../layout/ConnectionNotice";
import { BootLoading } from "../layout/loading";
import { PutCapturesIn } from "./PutCapturesIn";
import { PutLeftFilesIn } from "./PutLeftFilesIn";
import { StayingNotice } from "./StayingNotice";

export const DraftsContext = createContext<Drafts | null>(null);

export function useDrafts(): Drafts {
  const drafts = useContext(DraftsContext);
  if (drafts === null) throw new Error("useDrafts() needs a <DraftsProvider>.");
  return drafts;
}

/** What `select` reads of the unsent edits, kept up to date. It must return the same value until that changes. */
export function useOutbox<T>(select: (outbox: Outbox) => T): T {
  const { outbox } = useDrafts();
  const read = () => select(outbox);
  return useSyncExternalStore(outbox.subscribe, read, read);
}

/**
 * The details not yet answered for, as last rendered, and a function that
 * finds the one to show in place of the detail of a rendered 태스크. It asks
 * the outbox first, which may have been given one since the render. One the
 * outbox has let go of since, answered, still counts: the rendered 태스크 is
 * from before the answer and does not have it.
 */
export function useUnsentDetails(): [ReadonlyMap<string, DetailEdit>, (taskId: string) => DetailEdit | undefined] {
  const { outbox } = useDrafts();
  const rendered = useOutbox((outbox) => outbox.details());
  return [rendered, (taskId) => outbox.details().get(outbox.idOf(taskId)) ?? rendered.get(taskId)];
}

function useSendEdit(): Omit<SendEdit, "onCopied"> {
  const applyBody = useKeptMutation(api.notes.applyBody);
  const applyTitle = useKeptMutation(api.notes.applyTitle);
  const applyTask = useKeptMutation(api.taskEdits.apply);
  const applyDetail = useKeptMutation(api.taskEdits.applyDetail);
  const createNote = useKeptMutation(api.notes.applyCreate);
  const openDay = useKeptMutation(api.dailyNotes.open);
  const createTask = useKeptMutation(api.taskEdits.applyCreate);
  const moveNote = useKeptMutation(api.notes.applyMove);
  const putInProject = useKeptMutation(api.noteProjects.apply);
  const trashNote = useKeptMutation(api.notes.applyTrash);
  const trashTask = useKeptMutation(api.taskEdits.applyTrash);
  const generateUploadUrl = useKeptMutation(api.attachments.generateUploadUrl);
  const createAttachment = useKeptMutation(api.attachments.applyCreate);
  const untilReachable = useUntilReachable();
  const files = useAttachmentFiles();
  const keep = useKeep();
  return {
    body: ({ key, noteId, title, base, doc }) =>
      applyBody({ key, noteId, title, baseVersion: base.version, saveKey: base.saveKey, doc }),
    title: ({ key, noteId, from, to }) => applyTitle({ key, noteId, from, to }),
    // Closed offline, a 태스크 that repeats goes on from the day it was closed (ADR-0042).
    task: ({ key, taskId, change, at }) => applyTask({ key, taskId, change, ...(change.kind === "status" && { at }) }),
    detail: ({ key, taskId, seen, base, doc }) =>
      applyDetail({ key, taskId, title: seen.title, baseVersion: base.version, saveKey: base.saveKey, detail: doc }),
    newNote: ({ key, title, folderId }) => createNote({ key, title, folderId: folderId ?? undefined }),
    newDay: async ({ date, isWritten }) => {
      // A day written in here first is not to start from the 템플릿 as well (ADR-0046). It may be, until the server hears of it.
      await untilReachable();
      return await openDay({ date, leaveInTrash: true, withTemplate: !isWritten() });
    },
    newTask: async ({ key, ...edit }) => {
      const { linkedDate: _, project, parent, ...task } = edit.task;
      const made = await createTask({ key, ...task, projectId: project?.id, parentId: parent?.id });
      // Its checkbox goes by the real id now. Opened again out of the server's reach, it would not know its title.
      const { taskId } = made;
      keep(api.tasks.lookup, { taskIds: [taskId] }, [lookedUp({ ...edit, taskId })]);
      return made;
    },
    upload: async (file) => uploadFile(await generateUploadUrl(), file),
    newAttachment: ({ key, noteId, storageId, fileName, mimeType, size, imageSize }) =>
      createAttachment({ key, noteId, storageId, fileName, mimeType, size, imageSize }),
    onUploaded: files.keep,
    move: ({ key, noteId, from, to }) => moveNote({ key, noteId, from: from?.id ?? null, to: to?.id ?? null }),
    noteProject: ({ key, noteId, from, to }) => putInProject({ key, noteId, from: from?.id ?? null, to: to?.id ?? null }),
    trash: (edit) =>
      edit.kind === "noteTrash"
        ? trashNote({ key: edit.key, noteId: edit.noteId, to: edit.to })
        : trashTask({ key: edit.key, taskId: edit.taskId, to: edit.to }),
  };
}

export function DraftsProvider({ children }: { children: ReactNode }): ReactElement {
  const user = useQuery(api.auth.currentUser);
  if (!user) return <BootLoading />;
  return (
    <UserDrafts key={user._id} userId={user._id}>
      {children}
    </UserDrafts>
  );
}

interface Copy {
  copyId: Id<"notes">;
  reason: CopyReason;
}

function UserDrafts({ userId, children }: { userId: string; children: ReactNode }): ReactElement {
  const platform = usePlatform();
  const { isConfirmed } = useConnection();
  const [drafts, setDrafts] = useState<Drafts | null>(null);
  const [copies, setCopies] = useState<Copy[]>([]);
  const announceCopy = useCallback(
    (copyId: Id<"notes">, reason: CopyReason) =>
      setCopies((prev) => (prev.some((copy) => copy.copyId === copyId) ? prev : [...prev, { copyId, reason }])),
    [],
  );
  const sendEdit = useSendEdit();

  useEffect(() => {
    let isOver = false;
    let opened: Drafts | null = null;
    void openDrafts(platform.drafts, userId)
      .catch((error: unknown) => {
        console.error("임시 저장소를 열지 못했습니다:", error);
        return openDrafts(refusingDraftStorage, userId);
      })
      .then((drafts) => {
        if (isOver) return drafts.outbox.close();
        opened = drafts;
        setDrafts(drafts);
      });
    return () => {
      isOver = true;
      opened?.leftFiles.close();
      opened?.outbox.close();
    };
  }, [platform, userId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies(sendEdit): Once: a session once confirmed stays so, and the mutations' identities do not matter.
  useEffect(() => {
    if (drafts === null || !isConfirmed) return;
    return drafts.outbox.connect({ ...sendEdit, onCopied: announceCopy });
  }, [drafts, isConfirmed, announceCopy]);

  if (drafts === null) return <BootLoading />;
  return (
    <DraftsContext.Provider value={drafts}>
      <UnsentNotice />
      <WithUnsentEdits>
        {children}
        <PutLeftFilesIn />
        {platform.capture && <PutCapturesIn capture={platform.capture} />}
      </WithUnsentEdits>
      <LostFilesNotice />
      {copies.length > 0 && <CopyNotice copies={copies} onDismiss={() => setCopies([])} />}
    </DraftsContext.Provider>
  );
}

/** What the screens ask of something made here. */
const LANDED: Record<MadeTable, (id: string) => [FunctionReference<"query">, object][]> = {
  notes: (id) => [
    [api.notes.get, { noteId: id, withTrashed: true }],
    [api.notes.getBody, { noteId: id }],
  ],
  tasks: (id) => [
    [api.tasks.get, { taskId: id }],
    [api.tasks.lookup, { taskIds: [id] }],
  ],
  attachments: (id) => [[api.attachments.get, { attachmentId: id }]],
};

/** Lays the unsent edits over every query read inside, and the files not uploaded yet over those kept. */
export function WithUnsentEdits({ children }: { children: ReactNode }): ReactElement {
  const { outbox } = useDrafts();
  const unsent = useOutbox((outbox) => outbox.unsent());
  const seen = useAttachmentFiles();
  const files = useMemo(() => withUnsentFiles(seen, outbox), [seen, outbox]);
  const overlay = useMemo(() => overlayOf(unsent), [unsent]);
  // To open again without the server, like all that was once on screen.
  useWarmed(
    [...useOutbox((outbox) => outbox.landed())].flatMap(([id, table]): [FunctionReference<"query">, object][] =>
      LANDED[table](id),
    ),
  );
  return (
    <OverlayContext value={overlay}>
      <AttachmentFilesContext value={files}>{children}</AttachmentFilesContext>
    </OverlayContext>
  );
}

/** What the 사용자 should know of edits the server does not have, wherever they are in the app. */
function UnsentNotice(): ReactElement {
  const { outbox } = useDrafts();
  const { isOffline } = useConnection();
  const count = useOutbox((outbox) => outbox.count());
  useLeaveRoom(useOutbox((outbox) => outbox.size()));
  const files = useAttachmentFiles();
  const filesSize = useOutbox((outbox) => outbox.filesSize());
  useEffect(() => files.leaveRoom(filesSize), [files, filesSize]);
  // What was opened comes back from the server. This would not.
  const isOnlyHere = isOffline && count > 0;
  useEffect(() => {
    if (isOnlyHere) keepStorage({ mayAsk: false });
  }, [isOnlyHere]);
  const hasFailedToKeep = useOutbox((outbox) => outbox.hasFailedToKeep());

  // Edits on this device go out the next time the app opens here. Closing is
  // held up where they can go out now, and where they are not on the device,
  // as are a file on its way into a 노트 and text `hasUnsubmitted` finds.
  useEffect(() => {
    const leave = () => {
      writeTyped();
      outbox.keepNow();
      outbox.flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      leave();
      const isHeldUp = outbox.isAtRisk() || (outbox.isSending() && !isOffline) || isAttaching() || hasUnsubmitted();
      if (isHeldUp) event.preventDefault();
    };
    // A phone may end a page out of sight without another word.
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") leave();
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [outbox, isOffline]);

  const platform = usePlatform();
  // Before the screen it comes with can be typed in.
  useLayoutEffect(
    () =>
      platform.onQuit(async () => {
        writeTyped();
        await untilAttached();
        await Promise.all([outbox.untilKept(), untilOnDisk()]);
      }),
    [platform, outbox],
  );

  return (
    <>
      {isOnlyHere && <NoticeLine>보내지 못한 편집 {count}개가 이 기기에 있습니다. 연결되면 보냅니다.</NoticeLine>}
      {hasFailedToKeep && (
        <NoticeLine>
          <span className="text-danger">이 기기에 편집을 저장하지 못했습니다. 서버에 저장될 때까지 앱을 끄지 마세요.</span>
        </NoticeLine>
      )}
    </>
  );
}

const COPY_NOTICE: Record<CopyReason, string> = {
  savedElsewhere:
    "다른 곳에서 먼저 저장한 글이 있습니다. 그 글은 그대로 두고, 이 기기에서 고친 내용은 충돌 사본으로 저장했습니다.",
  noteGone: "다른 곳에서 지운 노트에 쓴 글이 있습니다. 이 기기에서 고친 내용은 충돌 사본으로 저장했습니다.",
  taskGone: "다른 곳에서 완전히 지운 태스크에 쓴 상세가 있습니다. 이 기기에서 고친 내용은 충돌 사본 노트로 저장했습니다.",
};

function CopyNotice({ copies, onDismiss }: { copies: Copy[]; onDismiss: () => void }): ReactElement {
  const targets = useQuery(api.notes.linkTargets, { noteIds: copies.map(({ copyId }) => copyId) });
  const titles = new Map((targets ?? []).map((t) => [t.noteId, t.title]));
  return (
    <StayingNotice onDismiss={onDismiss}>
      {[...new Set(copies.map(({ reason }) => reason))].map((reason) => (
        <p key={reason}>{COPY_NOTICE[reason]}</p>
      ))}
      <ul className="flex flex-wrap gap-3">
        {copies.map(({ copyId }) => (
          <li key={copyId}>
            <Link to="/notes/$noteId" params={{ noteId: copyId }} className="underline">
              {titles.get(copyId) ?? "충돌 사본"} 열기
            </Link>
          </li>
        ))}
      </ul>
    </StayingNotice>
  );
}

/** The files the app went without before they were in their 노트. */
function LostFilesNotice(): ReactElement | null {
  const { userId } = useDrafts();
  const [lost, setLost] = useState<LostFile[]>([]);
  useEffect(() => {
    const watching = new AbortController();
    watchLostFiles(userId, (file) => setLost((prev) => [...prev, file]), watching.signal);
    return () => watching.abort();
  }, [userId]);
  if (lost.length === 0) return null;
  return (
    <StayingNotice
      onDismiss={() => {
        forgetLost(lost);
        setLost([]);
      }}
    >
      <p>노트에 다 넣기 전에 앱이 닫혀 들어가지 못한 파일이 있습니다. 다시 넣어 주세요.</p>
      <ul className="flex flex-wrap gap-3">
        {lost.map(({ key, name }) => (
          <li key={key} className="wrap-anywhere">
            {name}
          </li>
        ))}
      </ul>
    </StayingNotice>
  );
}
