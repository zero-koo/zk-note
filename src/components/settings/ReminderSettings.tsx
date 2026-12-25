/** 마감 알림 (ADR-0046): whether this device tells of the 태스크 that are due, when, and how much it says. */
import { useCallback, useEffect, useEffectEvent, useId, useState, type ReactElement, type ReactNode } from "react";
import { api } from "../../../convex/_generated/api";
import { DEFAULT_TIME, nextAt } from "../../../convex/dueReminder";
import { useEditLock, type EditLockProps } from "~/lib/connection";
import { useDueReminder } from "~/lib/due-reminder";
import { usePlatform } from "~/lib/platform";
import type { NoticePermission, Notices } from "~/lib/platform/types";
import { useQueryResult } from "~/lib/query-cache";
import { useDrafts } from "../drafts/DraftsProvider";
import { FOCUS_RING } from "../layout/ui";
import { useReminderSwitch, type Choice, type Refusal } from "../reminders/use-reminder-switch";
import { Steps } from "./Steps";

/** Long enough to type both halves of a time. */
const TYPING_MS = 1_000;

const ON_OFF = { off: { label: "끔" }, on: { label: "켬" } };
const SHOWN = { counts: { label: "개수만" }, titles: { label: "제목까지" } };

const WHY_NOT: Record<Exclude<Refusal, "denied">, string> = {
  notAsked: "알림을 허용하지 않아 켜지 않았습니다. 「켬」을 다시 누르면 한 번 더 묻습니다.",
  notInstalled:
    "iPhone 과 iPad 에서는 홈 화면에 추가한 앱에만 알림이 옵니다. 브라우저의 공유 버튼에서 「홈 화면에 추가」를 누르고, 거기서 연 앱에서 켜세요.",
  unsupported: "여기서는 알림을 지원하지 않습니다. 브라우저의 비공개 창이면 보통 창에서 열어 보세요.",
  noKey: "아직 쓸 수 없습니다. 서버에 알림을 보낼 준비가 되지 않았습니다.",
};

const DENIED = {
  server: "이 브라우저가 ZK-Note 의 알림을 막고 있습니다. 브라우저의 사이트 설정에서 알림을 허용한 뒤 「켬」을 누르세요.",
  app: "macOS 가 ZK-Note 의 알림을 막고 있습니다. 시스템 설정의 「알림」에서 ZK-Note 를 허용한 뒤 「켬」을 누르세요.",
};

const FAILED = {
  server: "켜지 못했습니다. 브라우저의 푸시 서비스에 연결되지 않습니다. 연결을 확인하고 다시 해 보세요.",
  app: "켜지 못했습니다. 다시 해 보세요.",
};

const WHEN = new Intl.DateTimeFormat("ko-KR", {
  ...{ month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" },
});

export function ReminderSettings(): ReactElement {
  const { notices } = usePlatform();
  return (
    <section aria-labelledby="reminder-title" className="mb-[48px]">
      <h2 id="reminder-title" className="text-[18px] font-semibold">
        마감 알림
      </h2>
      <p className="mt-[6px] text-[13px] text-muted">
        정한 시각에 오늘 마감과 지난 기한의 태스크를 모아 하루에 한 번 알립니다. 없는 날은 알리지 않습니다. 이 기기에만
        적용되니 받을 기기마다 켜세요.
      </p>
      {!notices ? (
        <Why>이 데스크톱 앱은 알림을 지원하지 않습니다. 브라우저에서 ZK-Note 를 열어 켜면 이 컴퓨터에 옵니다.</Why>
      ) : notices.by === "server" ? (
        <Pushed notices={notices} />
      ) : (
        <Settings notices={notices}>ZK-Note 가 켜져 있어야 옵니다. 창은 닫아도 되지만 앱을 종료하면 오지 않습니다.</Settings>
      )}
    </section>
  );
}

function Pushed({ notices }: { notices: Notices }): ReactElement {
  const { value: key, isFromDevice } = useQueryResult(api.reminders.pushKey, {});
  const lock = useEditLock(isFromDevice || key === undefined);
  return (
    <Settings notices={notices} lock={lock} hasNoKey={key === null}>
      ZK-Note 를 열어 두지 않아도 옵니다. 컴퓨터에서는 브라우저가 켜져 있어야 합니다.
    </Settings>
  );
}

function usePermission(notices: Notices): { permission: NoticePermission | undefined; readAgain: () => Promise<void> } {
  const [permission, setPermission] = useState<NoticePermission>();
  const readAgain = useCallback(async () => {
    try {
      setPermission(await notices.permission());
    } catch (error) {
      console.error("알림 권한을 읽지 못했습니다:", error);
    }
  }, [notices]);
  useEffect(() => {
    void readAgain();
    // It is changed outside the app.
    const comeBack = () => void readAgain();
    window.addEventListener("focus", comeBack);
    return () => window.removeEventListener("focus", comeBack);
  }, [readAgain]);
  return { permission, readAgain };
}

function Settings({
  notices,
  lock: serverLock = {},
  hasNoKey = false,
  children,
}: {
  notices: Notices;
  lock?: EditLockProps;
  hasNoKey?: boolean;
  children: ReactNode;
}): ReactElement {
  const { userId } = useDrafts();
  const reminder = useDueReminder(userId);
  const { permission, readAgain } = usePermission(notices);
  const { turnOn, turnOff } = useReminderSwitch(notices);
  const [isBusy, setIsBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  // The rows are there while the permission is read, so as not to push away what is below.
  const lock: EditLockProps = { ...serverLock, ...((isBusy || permission === undefined) && { disabled: true }) };
  const why = (refusal: Refusal) => (refusal === "denied" ? DENIED[notices.by] : WHY_NOT[refusal]);
  const isOff = reminder === null;
  // Said without a press: it cannot be turned on, or is on and tells nothing.
  const cannot = permission === "unsupported" || permission === "notInstalled" ? permission : hasNoKey ? "noKey" : null;
  const isAmiss = permission === "denied" || (!isOff && permission === "notAsked");
  const standing = cannot ?? (isAmiss ? permission : null);

  const change = async (work: () => Promise<Refusal | null | void>) => {
    setProblem(null);
    setIsBusy(true);
    try {
      const refusal = await work();
      if (refusal) setProblem(why(refusal));
    } catch (error) {
      console.error("마감 알림을 바꾸지 못했습니다:", error);
      setProblem(FAILED[notices.by]);
    }
    await readAgain();
    setIsBusy(false);
  };
  const choose = (choice: Partial<Choice>) =>
    change(() => turnOn({ time: reminder?.time ?? DEFAULT_TIME, showsTitles: reminder?.showsTitles ?? true, ...choice }));

  const said = problem ?? (standing && why(standing));
  return (
    <>
      {/* One already on can always be turned off. */}
      {(cannot === null || !isOff) && (
        <div className="mt-[12px] overflow-hidden rounded-xl border *:first:border-t-0">
          <Steps
            title="알림"
            options={ON_OFF}
            chosen={isOff ? "off" : "on"}
            onChoose={(chosen) => void (chosen === "on" ? choose({}) : change(turnOff))}
            lock={lock}
          />
          {reminder && cannot === null && (
            <>
              <TimeRow key={reminder.time} time={reminder.time} lock={lock} onChoose={(time) => choose({ time })} />
              <Steps
                title="보이는 것"
                options={SHOWN}
                chosen={reminder.showsTitles ? "titles" : "counts"}
                onChoose={(chosen) => void choose({ showsTitles: chosen === "titles" })}
                lock={lock}
              />
            </>
          )}
        </div>
      )}
      {said && <Why isAlert={cannot === null}>{said}</Why>}
      {reminder && standing === null && (
        <p className="mt-[8px] text-[13px] text-muted">
          다음 확인: {WHEN.format(reminder.nextAt > Date.now() ? reminder.nextAt : nextAt(reminder, Date.now()))}. 잠금 화면에
          제목이 보이는 것이 싫으면 「개수만」을 고르세요.
        </p>
      )}
      {cannot === null && <p className="mt-[8px] text-[13px] text-muted">{children}</p>}
    </>
  );
}

function Why({ isAlert = false, children }: { isAlert?: boolean; children: ReactNode }): ReactElement {
  return (
    <p role={isAlert ? "alert" : undefined} className={`mt-[8px] text-[13px] ${isAlert ? "text-danger" : "text-muted"}`}>
      {children}
    </p>
  );
}

function TimeRow({
  time,
  lock,
  onChoose,
}: {
  time: string;
  lock: EditLockProps;
  onChoose: (time: string) => Promise<void>;
}): ReactElement {
  const id = useId();
  const [typed, setTyped] = useState(time);
  const take = async () => {
    if (typed !== "" && typed !== time) await onChoose(typed);
    // Taken, there is another row by now, with the new time.
    setTyped(time);
  };
  const takeTyped = useEffectEvent(take);
  // Every key typed gives a whole time, so it is taken once the typing stops.
  useEffect(() => {
    if (typed === time || typed === "" || lock.disabled) return;
    const timer = setTimeout(() => void takeTyped(), TYPING_MS);
    return () => clearTimeout(timer);
  }, [typed, time, lock.disabled]);
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-[12px] border-t px-[12px] py-[6px] text-[14px]">
      <label htmlFor={id}>시각</label>
      <input
        id={id}
        type="time"
        required
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onBlur={() => void take()}
        {...lock}
        className={`h-[30px] pointer-coarse:h-[44px] rounded-md border border-border-strong bg-transparent px-[8px] tabular-nums ${FOCUS_RING}`}
      />
    </div>
  );
}
