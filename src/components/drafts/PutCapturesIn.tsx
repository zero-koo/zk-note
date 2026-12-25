/** Puts what was written in the 빠른 캡처 window into the 데일리 노트 of its day, or makes a 태스크 of it (ADR-0043). */

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactElement,
  type ReactNode,
} from "react";
import { Link } from "@tanstack/react-router";
import type { Id } from "../../../convex/_generated/dataModel";
import { paragraphsOf, taskOf, withAtEnd } from "~/lib/captured";
import { useConnection } from "~/lib/connection";
import type { Outbox } from "~/lib/drafts/outbox";
import type { Capture, QuickCapture } from "~/lib/platform/types";
import { NoticeLine } from "../layout/ConnectionNotice";
import { useOpenDaily } from "../notes/use-open-daily";
import { useDrafts } from "./DraftsProvider";
import { IfReadable, useUnopenedBody } from "./unopened-body";

export function PutCapturesIn({ capture }: { capture: QuickCapture }): ReactElement {
  const { userId, outbox } = useDrafts();
  const [waiting, setWaiting] = useState<Capture[]>([]);
  // Those in the outbox by now, which may still be on disk.
  const taken = useRef(new Set<string>());

  useEffect(() => {
    let isOver = false;
    const look = () =>
      void capture.waiting(userId).then(
        (found) => !isOver && setWaiting(found.filter(({ id }) => !taken.current.has(id))),
        (error: unknown) => console.error("빠른 캡처를 읽지 못했습니다:", error),
      );
    look();
    const stop = capture.onSaved(look);
    return () => {
      isOver = true;
      stop();
    };
  }, [capture, userId]);

  /** Marks those not taken before, which the caller then puts into the outbox at once. */
  const take = useCallback((captures: Capture[]): Capture[] => {
    const fresh = captures.filter(({ id }) => !taken.current.has(id));
    for (const { id } of fresh) taken.current.add(id);
    return fresh;
  }, []);
  const done = useCallback(
    async (captures: Capture[]) => {
      setWaiting((others) => others.filter(({ id }) => !taken.current.has(id)));
      // Until the edit is on disk, the capture is all there is of it.
      await untilSafe(outbox);
      for (const { id } of captures) {
        await capture
          .remove(userId, id)
          .catch((error: unknown) => console.error("넣은 빠른 캡처를 지우지 못했습니다:", error));
      }
    },
    [outbox, capture, userId],
  );

  useEffect(() => {
    const tasks = take(waiting.filter(({ to }) => to === "task"));
    if (tasks.length === 0) return;
    for (const { text } of tasks) outbox.makeTask(taskOf(text));
    void done(tasks);
  }, [waiting, take, done, outbox]);

  const forDays = waiting.filter(({ to }) => to === "daily");
  return (
    <>
      {[...new Set(forDays.map(({ date }) => date))].map((date) => (
        <PutInDay key={date} date={date} captures={forDays.filter((other) => other.date === date)} take={take} onPut={done} />
      ))}
    </>
  );
}

/** Resolves once this device has kept every edit so far, however long it had no room. */
async function untilSafe(outbox: Outbox): Promise<void> {
  await outbox.untilKept();
  if (!outbox.hasFailedToKeep()) return;
  await new Promise<void>((resolve) => {
    const stop = outbox.subscribe(() => {
      if (outbox.hasFailedToKeep()) return;
      stop();
      resolve();
    });
  });
  await untilSafe(outbox);
}

interface PutProps {
  captures: Capture[];
  take: (captures: Capture[]) => Capture[];
  onPut: (captures: Capture[]) => Promise<void>;
}

function PutInDay({ date, ...put }: PutProps & { date: string }): ReactElement | null {
  const openDaily = useOpenDaily();
  const { isConfirmed, isOffline } = useConnection();
  const [noteId, setNoteId] = useState<Id<"notes"> | null>(null);
  const [isUnreadable, setIsUnreadable] = useState(false);
  const mayOpen = noteId === null && (isConfirmed || isOffline);
  useEffect(() => {
    if (!mayOpen) return;
    openDaily(date).then(setNoteId, (error: unknown) => console.error("빠른 캡처를 넣을 노트를 열지 못했습니다:", error));
  }, [mayOpen, openDaily, date]);

  if (isUnreadable) return <Held count={put.captures.length} why="노트를 읽지 못해" until="앱을 다시 켜면 넣습니다." />;
  if (noteId === null) return null;
  return (
    <IfReadable onUnreadable={() => setIsUnreadable(true)}>
      <PutIn noteId={noteId} {...put} />
    </IfReadable>
  );
}

function PutIn({ noteId, captures, take, onPut }: PutProps & { noteId: Id<"notes"> }): ReactElement | null {
  const { leftFiles, arriving } = useDrafts();
  const { isOffline } = useConnection();
  const isOpen = useSyncExternalStore(leftFiles.subscribe, () => leftFiles.isAttended(noteId));
  const body = useUnopenedBody(noteId);
  const blocks = () => take(captures).flatMap(({ text }) => paragraphsOf(text));

  useEffect(() => {
    if (!isOpen) return;
    return arriving.send({ noteId, blocks, onTaken: () => void onPut(captures) });
  });
  useLayoutEffect(() => {
    // An editor may have opened it since.
    if (leftFiles.isAttended(noteId) || body.state !== "ready") return;
    const fresh = blocks();
    if (fresh.length === 0) return;
    body.change((doc) => withAtEnd(doc, fresh));
    void onPut(captures);
  });

  if (isOpen) return null;
  if (body.state === "inTrash") {
    return (
      <Held count={captures.length} why="그날의 노트가 휴지통에 있어" until="노트를 복원하면 들어갑니다.">
        {" "}
        <Link to="/notes/$noteId" params={{ noteId }} className="underline">
          노트 열기
        </Link>
      </Held>
    );
  }
  if (isOffline && body.state === "unknown") {
    return <Held count={captures.length} why="그날의 노트가 이 기기에 없어" until="연결되면 넣습니다." />;
  }
  return null;
}

function Held({
  count,
  why,
  until,
  children,
}: {
  count: number;
  why: string;
  until: string;
  children?: ReactNode;
}): ReactElement {
  return (
    <NoticeLine>
      {why} 빠른 캡처 {count}개를 이 기기에 두었습니다. {until}
      {children}
    </NoticeLine>
  );
}
