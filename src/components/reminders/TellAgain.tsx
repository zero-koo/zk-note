/**
 * Opened for the first time, the Android app takes over the notices of this site from Chrome, which then has forgotten
 * that they were allowed (ADR-0057). The 마감 알림 is still on here and tells nothing, so this offers to ask again.
 */

import { useNavigate } from "@tanstack/react-router";
import { type ReactElement, useState } from "react";
import { useIsInAndroidApp } from "~/lib/android-app.ts";
import { useEditLock } from "~/lib/connection.tsx";
import { type DueReminder, useDueReminder } from "~/lib/due-reminder.ts";
import { usePlatform } from "~/lib/platform/index.tsx";
import type { Notices } from "~/lib/platform/types.ts";
import { useDrafts } from "../drafts/drafts-context.ts";
import { NoticeLine } from "../layout/ConnectionNotice.tsx";
import { FOCUS_RING } from "../layout/ui.ts";
import { useNoticePermission } from "./use-notice-permission.ts";
import { useReminderSwitch } from "./use-reminder-switch.ts";

const TEXT_BUTTON = `rounded-sm underline hover:text-foreground disabled:opacity-50 pointer-coarse:-my-[6px] pointer-coarse:min-h-[44px] ${FOCUS_RING}`;

export function TellAgain(): ReactElement | null {
  const isInApp = useIsInAndroidApp();
  const { userId } = useDrafts();
  const { notices } = usePlatform();
  const reminder = useDueReminder(userId);
  return isInApp && notices && reminder ? <Offer notices={notices} reminder={reminder} /> : null;
}

function Offer({ notices, reminder }: { notices: Notices; reminder: DueReminder }): ReactElement | null {
  const { permission, readAgain } = useNoticePermission(notices);
  const { turnOn, turnOff } = useReminderSwitch(notices);
  const navigate = useNavigate();
  const lock = useEditLock();
  const [isBusy, setIsBusy] = useState(false);
  if (permission === undefined || permission === "granted") {
    return null;
  }

  const press = async (work: () => Promise<unknown>) => {
    setIsBusy(true);
    // The settings say why, and what to do.
    const why = await work().catch((error: unknown) => {
      console.error("마감 알림을 바꾸지 못했습니다:", error);
      return error;
    });
    await readAgain();
    setIsBusy(false);
    if (why) {
      void navigate({ to: "/settings" });
    }
  };
  const busy = isBusy ? { ...lock, disabled: true } : lock;
  return (
    <NoticeLine>
      앱으로 옮기면서 알림이 꺼졌습니다.{" "}
      <button type="button" onClick={() => void press(() => turnOn(reminder))} {...busy} className={TEXT_BUTTON}>
        다시 켜기
      </button>
      <span aria-hidden="true"> · </span>
      <button type="button" onClick={() => void press(turnOff)} {...busy} className={TEXT_BUTTON}>
        그대로 두기
      </button>
    </NoticeLine>
  );
}
