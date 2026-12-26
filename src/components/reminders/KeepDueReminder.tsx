/** Keeps the 마감 알림 of this device going while the app is open, and opens the 태스크 it told of (ADR-0048, ADR-0055). */

import { useNavigate } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import { type ReactElement, useEffect, useRef } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { type DueReminder, keepDueReminder, readDueReminder, timeZoneHere } from "~/lib/due-reminder.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { Notices, OwnNotices, PushedNotices } from "~/lib/platform/types.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import {
  dayToTell,
  lastMomentOf,
  momentOfWall,
  type Notice,
  noticeOf,
  setAlarm,
  timeNoticeOf,
  wallAt,
  wallOf,
  wentOff,
} from "../../../convex/dueReminder.ts";
import { isClosed } from "../../../convex/taskStatus.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { useReminderSwitch } from "./use-reminder-switch.ts";

/** Short enough for a computer just woken: timers wait while it sleeps. */
const LOOK_EVERY_MS = 15_000;
const ANSWER_MS = 10_000;
/** A computer that wakes takes a while to connect. After this, what this device has will do. */
const SERVER_MS = 60_000;

export function KeepDueReminder(): ReactElement | null {
  const { notices } = usePlatform();
  if (!notices) {
    return null;
  }
  return (
    <>
      <OpenDue notices={notices} />
      {notices.by === "app" ? <TellHere notices={notices} /> : <Renew notices={notices} />}
    </>
  );
}

function OpenDue({ notices }: { notices: Notices }): null {
  const navigate = useNavigate();
  useEffect(
    () =>
      notices.onOpened((taskId) => {
        const page =
          taskId === undefined
            ? ({ to: "/tasks", search: { due: "byToday" } } as const)
            : ({ to: "/tasks/$taskId", params: { taskId } } as const);
        void navigate(page);
      }),
    [notices, navigate],
  );
  return null;
}

/** An installed app stays open for weeks, so coming back to it counts as opening it where something has changed. */
function Renew({ notices }: { notices: PushedNotices }): null {
  const { userId } = useDrafts();
  const { isConfirmed } = useConnection();
  const { renew } = useReminderSwitch(notices);
  useEffect(() => {
    if (!isConfirmed) {
      return;
    }
    const tryRenew = () =>
      void renew().catch((error: unknown) => console.error("마감 알림을 서버에 다시 알리지 못했습니다:", error));
    const comeBack = async () => {
      const kept = readDueReminder(userId);
      if (kept && (kept.timeZone !== timeZoneHere() || !(await notices.isSubscribed()))) {
        tryRenew();
      }
    };
    const look = () => void comeBack();
    tryRenew();
    window.addEventListener("focus", look);
    document.addEventListener("visibilitychange", look);
    return () => {
      window.removeEventListener("focus", look);
      document.removeEventListener("visibilitychange", look);
    };
  }, [isConfirmed, notices, renew, userId]);
  return null;
}

/** Tells what is due from this page, which runs on while its window is closed (ADR-0045). */
function TellHere({ notices }: { notices: OwnNotices }): null {
  const { userId } = useDrafts();
  const convex = useConvex();
  const { isReachable } = useConnection();
  const tasks = useQuery(api.tasks.list, {});
  const known = useRef({ isReachable, tasks });
  useEffect(() => {
    known.current = { isReachable, tasks };
  }, [isReachable, tasks]);

  useEffect(() => {
    let isOver = false;
    let isLooking = false;
    let dueSince: number | null = null;
    let timeDueSince: number | null = null;
    let lookedAt = Number.NEGATIVE_INFINITY;
    /** Since when the list has been the server's. What was changed elsewhere while this slept takes a while to come. */
    let isFreshSince = 0;

    /** What the server answers, or else what `ofTasks` makes of the open 태스크 this device has. Undefined while it is not known. */
    const whatIsDue = async (
      ask: () => Promise<Notice | null>,
      ofTasks: (open: NonNullable<typeof tasks>) => Notice | null,
      since: number,
    ): Promise<Notice | null | undefined> => {
      if (known.current.isReachable) {
        const late = new Promise<undefined>((resolve) => setTimeout(resolve, ANSWER_MS));
        const answer = await Promise.race([ask(), late]).catch(
          (error: unknown) => void console.error("마감이 온 태스크를 서버에 묻지 못했습니다:", error),
        );
        if (answer !== undefined) {
          return answer;
        }
      }
      const { tasks: listed } = known.current;
      if (listed === undefined || Date.now() - since < SERVER_MS) {
        return undefined;
      }
      return ofTasks(listed.filter(({ status }) => !isClosed(status)));
    };
    /** Turned off or changed while the server was asked. */
    const isStale = (kept: DueReminder) => isOver || JSON.stringify(readDueReminder(userId)) !== JSON.stringify(kept);

    const look = async () => {
      const kept = readDueReminder(userId);
      if (kept === null) {
        return;
      }
      const here = { ...kept, timeZone: timeZoneHere() };
      const turn = dayToTell(here, Date.now());
      if (turn === null) {
        dueSince = null;
        if (kept.timeZone !== here.timeZone) {
          const { time, timeZone } = here;
          keepDueReminder({ ...kept, ...setAlarm({ time, timeZone }, Date.now(), kept) });
        }
        return;
      }
      dueSince ??= Date.now();
      const { showsTitles } = kept;
      const notice = await whatIsDue(
        () => convex.query(api.reminders.due, { day: turn.day, showsTitles }),
        (open) => noticeOf(open, turn.day, showsTitles),
        dueSince,
      );
      if (notice === undefined || isStale(kept)) {
        return;
      }
      dueSince = null;
      // Marked first: twice is worse than not at all.
      keepDueReminder({ ...kept, ...wentOff(here, Date.now(), notice ? turn.day : undefined) });
      if (notice) {
        await notices.show(notice);
      }
    };

    /** The first of the times not told of yet, as `wallAt` has them. */
    const timeToTell = (toldTo: number, timeZone: string, now: number): string | undefined => {
      const [after, until] = [wallAt(timeZone, toldTo), wallAt(timeZone, now)];
      return known.current.tasks
        ?.filter(({ status }) => !isClosed(status))
        .map((task) => wallOf(task) ?? "")
        .filter((wall) => wall > after && wall <= until)
        .sort()
        .find((wall) => now <= lastMomentOf(timeZone, wall));
    };

    /** Tells of the 태스크 at their 시각 (ADR-0055), those of one time in a look. */
    const lookAtTimes = async () => {
      const now = Date.now();
      if (now - lookedAt > SERVER_MS || !known.current.isReachable) {
        isFreshSince = now;
      }
      lookedAt = now;
      const kept = readDueReminder(userId);
      if (kept === null) {
        return;
      }
      const { showsTitles, timesToldTo } = kept;
      if (timesToldTo === undefined) {
        return keepDueReminder({ ...kept, timesToldTo: now });
      }
      const timeZone = timeZoneHere();
      const wall = timeToTell(timesToldTo, timeZone, now);
      if (wall === undefined) {
        timeDueSince = null;
        // So that a 태스크 given a time gone by is not told of.
        if (now - isFreshSince >= SERVER_MS && now - timesToldTo >= SERVER_MS) {
          keepDueReminder({ ...kept, timesToldTo: now });
        }
        return;
      }
      timeDueSince ??= now;
      const notice = await whatIsDue(
        () => convex.query(api.reminders.dueAt, { wall, showsTitles }),
        (open) =>
          timeNoticeOf(
            open.filter((task) => wallOf(task) === wall),
            wall,
            showsTitles,
          ),
        timeDueSince,
      );
      if (notice === undefined || isStale(kept)) {
        return;
      }
      timeDueSince = null;
      // Marked first, as the day is.
      keepDueReminder({ ...kept, timesToldTo: momentOfWall(timeZone, wall) });
      if (notice) {
        await notices.show(notice);
      }
    };

    const tryLook = async () => {
      if (isLooking) {
        return;
      }
      isLooking = true;
      for (const lookAt of [look, lookAtTimes]) {
        await lookAt().catch((error: unknown) => console.error("마감 알림을 보이지 못했습니다:", error));
      }
      isLooking = false;
    };

    void tryLook();
    const timer = setInterval(() => void tryLook(), LOOK_EVERY_MS);
    return () => {
      isOver = true;
      clearInterval(timer);
    };
  }, [notices, userId, convex]);
  return null;
}
