/** 구글 캘린더 (ADR-0049): the 소유자 connects it, picks which calendars the 캘린더 shows, and cuts it off. */

import { useNavigate, useSearch } from "@tanstack/react-router";
import { useMutation } from "convex/react";
import { type ReactElement, type ReactNode, useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { useConnection, useEditLock } from "~/lib/connection.tsx";
import { usePlatform } from "~/lib/platform/index.tsx";
import { OAuthCancelledError, type OAuthFlow } from "~/lib/platform/types.ts";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Finish, GoogleStatus } from "../../../convex/googleCalendar.ts";
import { Loading } from "../layout/loading.tsx";
import { BUTTON, DANGER_BUTTON, FOCUS_RING } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";

const WHY_NOT: Record<Exclude<Finish, "connected">, string> = {
  denied: "구글에서 허용하지 않아 연결하지 않았습니다.",
  partial: "구글이 묻는 두 가지(캘린더 목록 보기, 일정 보기)를 모두 허용해야 합니다. 다시 연결하면서 둘 다 켜세요.",
  failed: "구글의 답을 받지 못해 연결하지 못했습니다. 다시 해 보세요. 계속되면 서버의 구글 설정을 확인하세요.",
  expired: "연결을 시작한 지 오래되었거나, 다른 사용자로 시작한 연결입니다. 다시 연결하세요.",
};

const TROUBLE: Record<NonNullable<NonNullable<GoogleStatus["connection"]>["trouble"]>, string> = {
  lost: "연결이 풀렸습니다. 다시 연결할 때까지 마지막으로 받은 일정을 보입니다.",
  refused: "구글이 이 서버의 요청을 받지 않습니다. 구글 클라우드에서 Google Calendar API 를 켰는지 확인하세요.",
  unreachable: "구글에서 새 일정을 받지 못했습니다. 캘린더를 열면 다시 받습니다.",
};

export function GoogleCalendarSettings(): ReactElement {
  const { value: status, isFromDevice } = useQueryResult(api.googleCalendar.status, {});
  const lock = useEditLock(isFromDevice);
  const { connect, cancel, isConnecting, problem } = useConnect();
  const show = useMutation(api.googleCalendar.show).withOptimisticUpdate((store, { calendarId, isShown }) => {
    const known = store.getQuery(api.googleCalendar.status, {});
    if (!known?.connection) {
      return;
    }
    const calendars = known.connection.calendars.map((one) => (one._id === calendarId ? { ...one, isShown } : one));
    store.setQuery(api.googleCalendar.status, {}, { ...known, connection: { ...known.connection, calendars } });
  });
  const [failed, setFailed] = useState<string | null>(null);

  const titleId = useId();
  const connection = status?.connection;
  const isLost = connection?.trouble === "lost";
  const connectButton = (label: string) =>
    isConnecting ? (
      <span className="flex items-center gap-[8px]">
        <span role="status" className="text-[13px] text-muted">
          브라우저에서 구글의 물음에 답해 주세요…
        </span>
        <button type="button" onClick={cancel} className={BUTTON}>
          취소
        </button>
      </span>
    ) : (
      <button type="button" onClick={() => void connect()} {...lock} className={BUTTON}>
        {label}
      </button>
    );

  let held: ReactElement;
  if (status === undefined) {
    held = (
      <Loading className="text-[13px]">
        <div className="h-[30px] pointer-coarse:h-[44px]" />
      </Loading>
    );
  } else if (connection) {
    held = (
      <>
        {status.isAvailable ? (
          connection.trouble && <Alert>{TROUBLE[connection.trouble]}</Alert>
        ) : (
          <Alert>지금은 쓸 수 없습니다. 서버의 구글 캘린더 설정이 없어졌습니다.</Alert>
        )}
        {connection.calendars.length === 0 && !connection.trouble && (
          <p role="status" className="text-[14px] text-muted">
            캘린더 목록을 받는 중입니다…
          </p>
        )}
        {connection.calendars.length > 0 && (
          <ul aria-label="보일 캘린더" className="overflow-hidden rounded-xl border">
            {connection.calendars.map(({ _id, name, isPrimary, isShown }) => (
              <li key={_id} className="border-t first:border-t-0">
                <label className="flex min-h-[44px] items-center gap-[10px] px-[12px] py-[6px] text-[14px] hover:bg-hover">
                  <input
                    type="checkbox"
                    checked={isShown}
                    onChange={(event) => {
                      setFailed(null);
                      void show({ calendarId: _id, isShown: event.target.checked }).catch(() =>
                        setFailed("바꾸지 못했습니다. 다시 해 보세요."),
                      );
                    }}
                    {...lock}
                    className={`size-[14px] shrink-0 accent-accent ${FOCUS_RING}`}
                  />
                  <span className="min-w-0 flex-1 break-words">{name}</span>
                  {isPrimary ? <span className="shrink-0 text-[12px] text-subtle">기본</span> : null}
                </label>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-[12px] flex flex-wrap items-center gap-[8px]">
          {isLost && status.isAvailable ? connectButton("다시 연결") : null}
          <Disconnect onFail={() => setFailed("끊지 못했습니다. 다시 해 보세요.")} lock={lock} />
        </div>
      </>
    );
  } else if (status.isAvailable) {
    held = connectButton("구글 캘린더 연결");
  } else {
    held = (
      <p className="min-h-[30px] text-[14px] text-muted pointer-coarse:min-h-[44px]">
        아직 쓸 수 없습니다. 서버에 구글 캘린더를 연결할 준비가 되지 않았습니다.
      </p>
    );
  }

  return (
    // biome-ignore lint/correctness/useUniqueElementIds: the address the browser comes back to has it as its hash.
    <section id="google-calendar" aria-labelledby={titleId} className="mb-[48px]">
      <h2 id={titleId} className="text-[18px] font-semibold">
        구글 캘린더
      </h2>
      <p className="mt-[6px] text-[13px] text-muted">
        구글 캘린더의 일정을 캘린더에서 태스크와 함께 봅니다. 읽기만 하고, 태스크와 노트는 구글로 보내지 않습니다.
      </p>
      <div className="mt-[20px]">
        {held}
        {(problem ?? failed) !== null && <Alert>{problem ?? failed}</Alert>}
      </div>
    </section>
  );
}

function Alert({ children }: { children: ReactNode }): ReactElement {
  return (
    <p role="alert" className="my-[12px] text-[13px] text-danger">
      {children}
    </p>
  );
}

function Disconnect({ onFail, lock }: { onFail: () => void; lock: ReturnType<typeof useEditLock> }): ReactElement {
  const disconnect = useMutation(api.googleCalendar.disconnect);
  const [isAsking, setIsAsking] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setIsAsking(true)} {...lock} className={BUTTON}>
        연결 끊기
      </button>
      <AlertDialog open={isAsking} onOpenChange={setIsAsking}>
        <AlertDialogContent>
          <AlertDialogTitle>구글 캘린더의 연결을 끊을까요?</AlertDialogTitle>
          <AlertDialogDescription>
            ZK-Note 가 받아 둔 일정과 열쇠를 지웁니다. 구글 캘린더의 일정은 그대로 있습니다.
          </AlertDialogDescription>
          <div className="mt-[20px] flex justify-end gap-[8px]">
            <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
            <button
              type="button"
              onClick={() => {
                setIsAsking(false);
                void disconnect({}).catch(onFail);
              }}
              {...lock}
              className={DANGER_BUTTON}
            >
              끊기
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Takes the 사용자 to Google and back: on the web this tab goes, on the desktop the system browser (ADR-0004). */
function useConnect() {
  const platform = usePlatform();
  const start = useMutation(api.googleCalendar.connect);
  const finish = useMutation(api.googleCalendar.finish);
  const [isConnecting, setIsConnecting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const flowRef = useRef<OAuthFlow | null>(null);

  const take = async (ticket: string) => {
    const result = await finish({ ticket });
    setProblem(result === "connected" ? null : WHY_NOT[result]);
  };

  const connect = async () => {
    setProblem(null);
    setIsConnecting(true);
    let flow: OAuthFlow | null = null;
    try {
      flow = await platform.beginOAuthFlow();
      flowRef.current = flow;
      const url = new URL(await start({ returnTo: flow.redirectTo }));
      const ticket = await flow.finish(url);
      if (ticket === null) {
        globalThis.location.assign(url);
      } else {
        await take(ticket);
      }
    } catch (error) {
      if (!(error instanceof OAuthCancelledError)) {
        setProblem("연결하지 못했습니다. 다시 해 보세요.");
      }
    } finally {
      flow?.cancel();
      flowRef.current = null;
      setIsConnecting(false);
    }
  };
  useEffect(() => () => flowRef.current?.cancel(), []);

  // On the web the ticket is in the address the browser came back to.
  const { google: returnedTicket } = useSearch({ strict: false }) as { google?: string };
  const navigate = useNavigate();
  const { isReachable } = useConnection();
  const taken = useRef<string | null>(null);
  const takeBack = useEffectEvent((ofWeb: string) => {
    // It is good once.
    if (taken.current === ofWeb) {
      return;
    }
    taken.current = ofWeb;
    void navigate({ to: "/settings", search: {}, hash: "google-calendar", replace: true });
    take(ofWeb).catch(() => setProblem(WHY_NOT.failed));
  });
  useEffect(() => {
    if (returnedTicket !== undefined && isReachable) {
      takeBack(returnedTicket);
    }
  }, [returnedTicket, isReachable]);

  return { connect, cancel: () => flowRef.current?.cancel(), isConnecting, problem };
}
