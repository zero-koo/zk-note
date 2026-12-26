import { useConvex } from "convex/react";
import { useMemo } from "react";
import { type DueReminder, forgetDueReminder, keepDueReminder, readDueReminder, timeZoneHere } from "~/lib/due-reminder.ts";
import { noop } from "~/lib/noop.ts";
import type { NoticePermission, Notices } from "~/lib/platform/types.ts";
import { sendKept } from "~/lib/session-client.ts";
import { api } from "../../../convex/_generated/api.js";
import { setAlarm } from "../../../convex/dueReminder.ts";
import { useDrafts } from "../drafts/drafts-context.ts";

/** `noKey`: the server has nothing to push with. */
export type Refusal = Exclude<NoticePermission, "granted"> | "noKey";

export type Choice = Pick<DueReminder, "time" | "showsTitles">;

export interface ReminderSwitch {
  /** Also changes one that is on. Null once it is. Call it in the press itself: it may ask the 사용자. */
  turnOn: (choice: Choice) => Promise<Refusal | null>;
  turnOff: () => Promise<void>;
  /** Tells the server again of one that is on, as the browser may have a new address and the 사용자 a new session. */
  renew: () => Promise<void>;
}

let last: Promise<unknown> = Promise.resolve();

/** One after another, so that what was chosen last is what holds. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const done = last.then(work);
  last = done.catch(noop);
  return done;
}

export function useReminderSwitch(notices: Notices): ReminderSwitch {
  const { userId } = useDrafts();
  const convex = useConvex();
  return useMemo(() => {
    const set = async ({ time, showsTitles }: Choice, isRenewal = false): Promise<Refusal | null> => {
      const clock = { time, timeZone: timeZoneHere() };
      if (notices.by === "app") {
        const before = readDueReminder(userId) ?? undefined;
        const timesToldTo = before?.timesToldTo ?? Date.now();
        keepDueReminder({ ...setAlarm(clock, Date.now(), before), userId, showsTitles, timesToldTo });
        return null;
      }
      const key = await convex.query(api.reminders.pushKey, {});
      if (key === null) {
        return "noKey";
      }
      const target = await notices.subscribe(key);
      const args = { ...target, ...clock, showsTitles };
      // The app renews of itself, and again the next time it opens.
      const nextAt = await (isRenewal
        ? sendKept(convex, api.reminders.turnOn, args)
        : convex.mutation(api.reminders.turnOn, args));
      keepDueReminder({ ...clock, userId, showsTitles, nextAt });
      return null;
    };
    return {
      async turnOn(choice) {
        const permission = await notices.ask();
        return permission === "granted" ? await inTurn(() => set(choice)) : permission;
      },
      turnOff: () =>
        inTurn(async () => {
          forgetDueReminder();
          if (notices.by === "app") {
            return;
          }
          const endpoint = await notices.unsubscribe();
          if (endpoint !== null) {
            await convex.mutation(api.reminders.turnOff, { endpoint });
          }
        }),
      renew: () =>
        inTurn(async () => {
          const kept = readDueReminder(userId);
          if (kept && (await notices.permission()) === "granted") {
            await set(kept, true);
          }
        }),
    };
  }, [notices, userId, convex]);
}
