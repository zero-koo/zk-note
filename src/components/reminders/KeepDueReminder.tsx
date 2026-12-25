/** Keeps the 마감 알림 of this device going while the app is open, and opens the 태스크 it told of (ADR-0048). */

import { useNavigate } from "@tanstack/react-router";
import { useConvex } from "convex/react";
import { type ReactElement, useEffect, useRef } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { keepDueReminder, readDueReminder, timeZoneHere } from "~/lib/due-reminder.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { Notices, OwnNotices, PushedNotices } from "~/lib/platform/types.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import { dayToTell, type Notice, noticeOf, setAlarm, wentOff } from "../../../convex/dueReminder.ts";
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
  useEffect(() => notices.onOpened(() => void navigate({ to: "/tasks", search: { due: "byToday" } })), [notices, navigate]);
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

    /** Undefined while it is not known. */
    const whatIsDue = async (day: string, showsTitles: boolean, since: number): Promise<Notice | null | undefined> => {
      if (known.current.isReachable) {
        const late = new Promise<undefined>((resolve) => setTimeout(resolve, ANSWER_MS));
        const answer = await Promise.race([convex.query(api.reminders.due, { day, showsTitles }), late]).catch(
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
      return noticeOf(
        listed.filter(({ status }) => !isClosed(status)),
        day,
        showsTitles,
      );
    };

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
      const notice = await whatIsDue(turn.day, kept.showsTitles, dueSince);
      // Turned off or changed while the server was asked.
      if (notice === undefined || isOver || JSON.stringify(readDueReminder(userId)) !== JSON.stringify(kept)) {
        return;
      }
      dueSince = null;
      // Marked first: twice is worse than not at all.
      keepDueReminder({ ...kept, ...wentOff(here, Date.now(), notice ? turn.day : undefined) });
      if (notice) {
        await notices.show(notice);
      }
    };
    const tryLook = async () => {
      if (isLooking) {
        return;
      }
      isLooking = true;
      await look().catch((error: unknown) => console.error("마감 알림을 보이지 못했습니다:", error));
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
