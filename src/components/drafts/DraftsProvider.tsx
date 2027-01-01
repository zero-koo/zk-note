/**
 * Opens the signed-in 사용자's unsent edits (ADR-0015, ADR-0026) and sends
 * them once the server has accepted the session. Each 사용자's are kept apart,
 * so another 사용자 signing in on this device never sees them.
 *
 * The 충돌 사본 an edit went into is told of here when no 노트 screen is open
 * to tell it. What the 사용자 has to decide is in to-check.tsx.
 */

import { Link } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import type { FunctionReference, FunctionReturnType } from "convex/server";
import { type ReactElement, type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useState } from "react";
import { forgetLost, type LostFile, untilAttached, watchLostFiles } from "~/lib/attaching.ts";
import { AttachmentFilesContext, useAttachmentFiles, withUnsentFiles } from "~/lib/attachment-files.ts";
import { useConnection } from "~/lib/connection.tsx";
import { type Drafts, openDrafts } from "~/lib/drafts/drafts.ts";
import type { Duplicate } from "~/lib/drafts/edits.ts";
import type { MadeTable } from "~/lib/drafts/names.ts";
import type { CopyReason, SendEdit } from "~/lib/drafts/outbox.ts";
import { attachmentOf, lookedUp, NEW_BODY, noteOf, overlayOf, taskPageOf, withDaysInTrash } from "~/lib/drafts/overlay.ts";
import { refusingDraftStorage } from "~/lib/drafts/storage.ts";
import { keepStorage } from "~/lib/keep-storage.ts";
import { untilOnDisk } from "~/lib/kept-at-once.ts";
import { writeTyped } from "~/lib/leaving.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import { OverlayContext, useKeep, useLeaveRoom, useQuery, useStandIn, useWarmed } from "~/lib/query-cache.tsx";
import { hasUnsubmitted } from "~/lib/reload.ts";
import { untilSent, useHasUnsentEdits, useKeptMutation } from "~/lib/session-client.ts";
import { copyTextsNow, restoreTexts } from "~/lib/text-backup.ts";
import { uploadFile } from "~/lib/upload-file.ts";
import { waitingCaptures } from "~/lib/waiting-captures.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { NoticeLine } from "../layout/ConnectionNotice.tsx";
import { BootLoading } from "../layout/loading.tsx";
import { DraftsContext, useDrafts, useOutbox } from "./drafts-context.ts";
import { KeepUpKept } from "./kept-now.tsx";
import { PutCapturesIn } from "./PutCapturesIn.tsx";
import { PutLeftFilesIn } from "./PutLeftFilesIn.tsx";
import { StayingNotice } from "./StayingNotice.tsx";
import { wouldLose } from "./would-lose.ts";

function useSendEdit(): Omit<SendEdit, "onCopied"> {
  const applyBody = useKeptMutation(api.notes.applyBody);
  const applyTitle = useKeptMutation(api.notes.applyTitle);
  const applyTask = useKeptMutation(api.taskEdits.apply);
  const updateStatus = useKeptMutation(api.tasks.updateStatus);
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
  const createHabit = useKeptMutation(api.habits.create);
  const changeHabit = useKeptMutation(api.habits.change);
  const setHabitCheck = useKeptMutation(api.habits.setCheck);
  const files = useAttachmentFiles();
  const keep = useKeep();
  const standIn = useStandIn();
  const convex = useConvex();
  /** Gives a 태스크 just closed the reason that `taskEdits.apply` cannot carry. */
  const closeAs = async (taskId: Id<"tasks">, { of }: Duplicate) => {
    const [closed, original] = await Promise.all(
      [taskId, of].map(async (id) => id && (await convex.query(api.tasks.get, { taskId: id }))?.task),
    );
    // An edit sent again is answered as the first time, whatever became of the 태스크 since: what another device made of it stays.
    if (closed && closed.status === "canceled" && closed.closedReason === "not_planned") {
      await updateStatus({ taskId, status: "canceled", closedReason: "duplicate", duplicateOf: original?._id });
    }
  };
  return {
    body: ({ key, noteId, title, base, doc }) =>
      applyBody({ key, noteId, title, baseVersion: base.version, saveKey: base.saveKey, doc }),
    title: ({ key, noteId, from, to }) => applyTitle({ key, noteId, from, to }),
    // Closed offline, a 태스크 that repeats goes on from the day it was closed (ADR-0042).
    task: async ({ key, taskId, change, at, duplicate }) => {
      const result = await applyTask({ key, taskId, change, ...(change.kind === "status" && { at }) });
      if (duplicate && result.status === "applied") {
        // The status is saved. Failing here would have the outbox take it for not saved, and lose the next change of it.
        await closeAs(taskId, duplicate).catch((error: unknown) =>
          console.error("무엇의 중복인지 되돌리지 못했습니다:", error),
        );
      }
      return result;
    },
    detail: ({ key, taskId, seen, base, doc }) =>
      applyDetail({ key, taskId, title: seen.title, baseVersion: base.version, saveKey: base.saveKey, detail: doc }),
    newNote: async ({ key, ...edit }) => {
      const made = await createNote({ key, title: edit.title, folderId: edit.folderId ?? undefined });
      // Left and opened again before the server has answered for its real id, it would be blank (zk-note#179).
      // Not so a 데일리 노트: the server may have had one, or started it from a 템플릿.
      const { noteId } = made;
      standIn(api.notes.get, { noteId, withTrashed: true }, noteOf({ ...edit, noteId }));
      standIn(api.notes.getBody, { noteId }, NEW_BODY);
      return made;
    },
    newDay: ({ date }) => openDay({ date, leaveInTrash: true, withTemplate: true }),
    newTask: async ({ key, ...edit }) => {
      const { linkedDate: _, project, parent, ...task } = edit.task;
      const made = await createTask({ key, ...task, projectId: project?.id, parentId: parent?.id });
      // Its checkbox goes by the real id now. Opened again out of the server's reach, it would not know its title.
      const { taskId, without } = made;
      keep(api.tasks.lookup, { taskIds: [taskId] }, [lookedUp({ ...edit, taskId })]);
      // Nor would its page, left and opened again before the server has answered for that id (zk-note#180).
      const placed = {
        ...edit.task,
        project: without.includes("project") ? undefined : project,
        parent: without.includes("parent") ? undefined : parent,
      };
      standIn(api.tasks.get, { taskId }, taskPageOf({ ...edit, taskId, task: placed }));
      return made;
    },
    upload: async (file) => uploadFile(await generateUploadUrl(), file),
    newAttachment: async ({ key, ...edit }) => {
      const { noteId, storageId, fileName, mimeType, size, imageSize } = edit;
      const made = await createAttachment({ key, noteId, storageId, fileName, mimeType, size, imageSize });
      const { attachmentId } = made;
      standIn(api.attachments.get, { attachmentId }, attachmentOf({ ...edit, attachmentId }));
      return made;
    },
    onUploaded: files.keep,
    move: ({ key, noteId, from, to }) => moveNote({ key, noteId, from: from?.id ?? null, to: to?.id ?? null }),
    noteProject: ({ key, noteId, from, to }) => putInProject({ key, noteId, from: from?.id ?? null, to: to?.id ?? null }),
    trash: (edit) =>
      edit.kind === "noteTrash"
        ? trashNote({ key: edit.key, noteId: edit.noteId, to: edit.to })
        : trashTask({ key: edit.key, taskId: edit.taskId, to: edit.to }),
    newHabit: ({ key, habit, today }) => createHabit({ key, ...habit, today }),
    habit: ({ key, habitId, change, today }) => changeHabit({ key, habitId, ...change, today }),
    habitCheck: ({ key, habitId, date, isDone }) => setHabitCheck({ key, habitId, date, isDone }),
  };
}

export function DraftsProvider({ children }: { children: ReactNode }): ReactElement {
  const user = useQuery(api.auth.currentUser);
  if (!user) {
    return <BootLoading />;
  }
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
  const trashed = useQuery(api.notes.trashed, {});

  useEffect(() => {
    let isOver = false;
    let opened: Drafts | null = null;
    // Before a field is on the page, whichever 사용자 the texts are of.
    const restored = restoreTexts();
    void openDrafts(platform.drafts, userId)
      .catch((error: unknown) => {
        console.error("임시 저장소를 열지 못했습니다:", error);
        return openDrafts(refusingDraftStorage, userId);
      })
      .then(async (found) => {
        await restored;
        if (isOver) {
          return found.outbox.close();
        }
        opened = found;
        setDrafts(found);
      });
    return () => {
      isOver = true;
      opened?.leftFiles.close();
      opened?.outbox.close();
    };
  }, [platform, userId]);

  // biome-ignore lint/correctness/useExhaustiveDependencies(sendEdit): Once: a session once confirmed stays so, and the mutations' identities do not matter.
  useEffect(() => {
    if (drafts === null || !isConfirmed) {
      return;
    }
    return drafts.outbox.connect({ ...sendEdit, onCopied: announceCopy });
  }, [drafts, isConfirmed, announceCopy]);

  if (drafts === null) {
    return <BootLoading />;
  }
  return (
    <DraftsContext.Provider value={drafts}>
      <UnsentNotice />
      <WithUnsentEdits trashed={trashed}>
        {children}
        <PutLeftFilesIn />
        <KeepUpKept />
        {waitingCaptures(platform).map(({ from, name }) => (
          <PutCapturesIn key={name} capture={from} name={name} />
        ))}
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
  habits: () => [[api.habits.list, {}]],
};

/** Lays the unsent edits over every query read inside, and the files not uploaded yet over those kept. */
export function WithUnsentEdits({
  trashed,
  children,
}: {
  /** The 노트 in the 휴지통 as the server last had them, once known. */
  trashed?: FunctionReturnType<typeof api.notes.trashed>;
  children: ReactNode;
}): ReactElement {
  const { outbox } = useDrafts();
  const unsent = useOutbox((current) => current.unsent());
  const seen = useAttachmentFiles();
  const files = useMemo(() => withUnsentFiles(seen, outbox), [seen, outbox]);
  const overlay = useMemo(() => overlayOf(trashed ? withDaysInTrash(unsent, trashed) : unsent), [unsent, trashed]);
  // To open again without the server, like all that was once on screen.
  useWarmed(
    [...useOutbox((current) => current.landed())].flatMap(([id, table]): [FunctionReference<"query">, object][] =>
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
  const convex = useConvex();
  const { isOffline } = useConnection();
  const count = useOutbox((current) => current.count());
  useLeaveRoom(useOutbox((current) => current.size()));
  const files = useAttachmentFiles();
  const filesSize = useOutbox((current) => current.filesSize());
  useEffect(() => files.leaveRoom(filesSize), [files, filesSize]);
  // What was opened comes back from the server. This would not.
  const isOnlyHere = isOffline && count > 0;
  useEffect(() => {
    if (isOnlyHere) {
      keepStorage({ mayAsk: false });
    }
  }, [isOnlyHere]);
  const hasFailedToKeep = useOutbox((current) => current.hasFailedToKeep());
  const isUnsavedOffline = useHasUnsentEdits() && isOffline;

  // Edits on this device go out the next time the app opens here. Closing is
  // held up where they can go out now, and where they are not on the device,
  // as are a file on its way into a 노트, text `hasUnsubmitted` finds and an
  // edit that does not go through the outbox. Convex asks about that one too,
  // but not when it was made with the connection lost.
  useEffect(() => {
    const leave = () => {
      writeTyped();
      copyTextsNow();
      outbox.keepNow();
      outbox.flush();
    };
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      leave();
      const isHeldUp = wouldLose(convex, outbox) || (outbox.isSending() && !isOffline) || hasUnsubmitted();
      if (isHeldUp) {
        event.preventDefault();
      }
    };
    // A phone may end a page out of sight without another word.
    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        leave();
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", leave);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [outbox, convex, isOffline]);

  const platform = usePlatform();
  // Before the screen it comes with can be typed in.
  useLayoutEffect(
    () =>
      platform.onQuit(async () => {
        writeTyped();
        await untilAttached();
        await Promise.all([outbox.untilKept(), untilOnDisk(), untilSent(convex)]);
      }),
    [platform, outbox, convex],
  );

  return (
    <>
      {isOnlyHere ? <NoticeLine>보내지 못한 편집 {count}개가 이 기기에 있습니다. 연결되면 보냅니다.</NoticeLine> : null}
      {isUnsavedOffline ? (
        <NoticeLine>아직 저장하지 못한 변경이 있습니다. 연결되어 저장될 때까지 앱을 끄지 마세요.</NoticeLine>
      ) : null}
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
  if (lost.length === 0) {
    return null;
  }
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
