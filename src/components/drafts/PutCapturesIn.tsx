/** Puts what was written in the 빠른 캡처 window, or in 적기 (ADR-0056), into the 데일리 노트 of its day, or makes a 태스크 of it (ADR-0045). */

import { Link } from "@tanstack/react-router";
import {
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { paragraphsOf, taskOf, withAtEnd } from "~/lib/captured.ts";
import { useConnection } from "~/lib/connection.tsx";
import type { Capture, WaitingCaptures } from "~/lib/platform/types.ts";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { NoticeLine } from "../layout/ConnectionNotice.tsx";
import { useOpenDaily } from "../notes/use-open-daily.ts";
import { useDrafts } from "./drafts-context.ts";
import { IfReadable, useUnopenedBody } from "./unopened-body.tsx";

export function PutCapturesIn({
  capture,
  name,
}: {
  capture: WaitingCaptures;
  /** What the 사용자 knows them by. */
  name: string;
}): ReactElement {
  const { userId, outbox, captureHold } = useDrafts();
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
    const stops = [capture.onChanged(look), captureHold.onRelease(look)];
    return () => {
      isOver = true;
      for (const stop of stops) {
        stop();
      }
    };
  }, [capture, captureHold, userId]);

  /** Marks those not taken before and not held, which the caller then puts into the outbox at once. */
  const take = useCallback(
    (captures: Capture[]): Capture[] => {
      const fresh = captureHold.isHeld() ? [] : captures.filter(({ id }) => !taken.current.has(id));
      for (const { id } of fresh) {
        taken.current.add(id);
      }
      return fresh;
    },
    [captureHold],
  );
  const done = useCallback(
    async (captures: Capture[]) => {
      setWaiting((others) => others.filter(({ id }) => !taken.current.has(id)));
      // Until the edit is on disk, the capture is all there is of it.
      await outbox.untilSafe();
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
    if (tasks.length === 0) {
      return;
    }
    for (const { text, dueDate, dueTime } of tasks) {
      outbox.makeTask({ ...taskOf(text), ...(dueDate !== undefined && { dueDate, dueTime }) });
    }
    void done(tasks);
  }, [waiting, take, done, outbox]);

  const forDays = waiting.filter(({ to }) => to === "daily");
  return (
    <>
      {[...new Set(forDays.map(({ date }) => date))].map((date) => (
        <PutInDay
          key={date}
          date={date}
          name={name}
          captures={forDays.filter((other) => other.date === date)}
          take={take}
          onPut={done}
        />
      ))}
    </>
  );
}

interface PutProps {
  name: string;
  captures: Capture[];
  take: (captures: Capture[]) => Capture[];
  onPut: (captures: Capture[]) => Promise<void>;
}

function PutInDay({ date, ...put }: PutProps & { date: string }): ReactElement | null {
  const openDaily = useOpenDaily();
  const { isReachable, isOffline } = useConnection();
  const [noteId, setNoteId] = useState<Id<"notes"> | null>(null);
  const [isUnreadable, setIsUnreadable] = useState(false);
  const mayOpen = noteId === null && (isReachable || isOffline);
  useEffect(() => {
    if (!mayOpen) {
      return;
    }
    openDaily(date).then(setNoteId, (error: unknown) => console.error("빠른 캡처를 넣을 노트를 열지 못했습니다:", error));
  }, [mayOpen, openDaily, date]);

  if (isUnreadable) {
    return <Held count={put.captures.length} name={put.name} why="노트를 읽지 못해" until="앱을 다시 켜면 넣습니다." />;
  }
  if (noteId === null) {
    return null;
  }
  return (
    <IfReadable onUnreadable={() => setIsUnreadable(true)}>
      <PutIn noteId={noteId} {...put} />
    </IfReadable>
  );
}

function PutIn({ noteId, name, captures, take, onPut }: PutProps & { noteId: Id<"notes"> }): ReactElement | null {
  const { leftFiles, arriving } = useDrafts();
  const { isReachable, isOffline } = useConnection();
  // Just cut off, or only now waking, it may be seconds from what another device wrote: put in before that, it is
  // refused and becomes a 충돌 사본.
  const mayPut = isReachable || isOffline;
  const isOpen = useSyncExternalStore(leftFiles.subscribe, () => leftFiles.isAttended(noteId));
  const body = useUnopenedBody(noteId);
  const blocks = () => take(captures).flatMap(({ text }) => paragraphsOf(text));

  useEffect(() => {
    if (!(isOpen && mayPut)) {
      return;
    }
    return arriving.send({ noteId, blocks, onTaken: () => void onPut(captures) });
  });
  useLayoutEffect(() => {
    // An editor may have opened it since.
    if (!mayPut || leftFiles.isAttended(noteId) || body.state !== "ready") {
      return;
    }
    const fresh = blocks();
    if (fresh.length === 0) {
      return;
    }
    body.change((doc) => withAtEnd(doc, fresh));
    void onPut(captures);
  });

  if (isOpen) {
    return null;
  }
  if (body.state === "inTrash") {
    return (
      <Held count={captures.length} name={name} why="그날의 노트가 휴지통에 있어" until="노트를 복원하면 들어갑니다.">
        {" "}
        <Link to="/notes/$noteId" params={{ noteId }} className="underline">
          노트 열기
        </Link>
      </Held>
    );
  }
  if (isOffline && body.state === "unknown") {
    return <Held count={captures.length} name={name} why="그날의 노트가 이 기기에 없어" until="연결되면 넣습니다." />;
  }
  return null;
}

function Held({
  count,
  name,
  why,
  until,
  children,
}: {
  count: number;
  name: string;
  why: string;
  until: string;
  children?: ReactNode;
}): ReactElement {
  return (
    <NoticeLine>
      {why} {name} {count}개를 이 기기에 두었습니다. {until}
      {children}
    </NoticeLine>
  );
}
