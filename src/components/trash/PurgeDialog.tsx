/** Asks before what is in the 휴지통 is deleted for good (DESIGN.md 「휴지통」). */

import type { ReactElement } from "react";
import { Bar, Loading } from "../layout/loading.tsx";
import { BUTTON, DANGER_BUTTON } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import type { Asked, Purge, TrashOf } from "./use-purge.ts";

export const NAME = { notes: "노트", tasks: "태스크" };

/** What goes with them, and what stays. */
const FATE = {
  notes: [
    "쓴 글과 지난 기록도 지워집니다. 다른 곳에 없는 첨부는 32일 뒤에 지워집니다.",
    "노트에 있던 태스크는 지워지지 않고 태스크 목록에 남습니다.",
  ],
  tasks: [
    "상세와 완료 조건, 댓글도 지워집니다. 노트에 있던 체크박스는 빈 체크박스가 됩니다.",
    "휴지통에 없는 하위 태스크는 지워지지 않고 상위 없이 남습니다.",
  ],
};

export function PurgeDialog({
  of,
  purge: { asked, progress, lock, close, confirm },
  finalFocus,
}: {
  of: TrashOf;
  purge: Purge;
  finalFocus: () => HTMLElement | null;
}): ReactElement {
  const isSending = progress.at === "sending";
  return (
    <AlertDialog open={asked !== null} onOpenChange={(open) => !open && close()}>
      <AlertDialogContent finalFocus={finalFocus}>
        <AlertDialogTitle>
          {asked?.what === "one" ? `「${asked.title}」 ${NAME[of]}를 완전히 지울까요?` : `${NAME[of]} 휴지통을 비울까요?`}
        </AlertDialogTitle>
        <AlertDialogDescription render={<div />}>
          {asked?.what === "counting" ? (
            <Loading>
              <Bar className="w-full" />
            </Loading>
          ) : (
            asked && (
              <>
                <p>{howMany(asked, NAME[of])}</p>
                {FATE[of].map((line) => (
                  <p key={line} className="mt-[8px]">
                    {line}
                  </p>
                ))}
              </>
            )
          )}
        </AlertDialogDescription>
        {progress.at === "failed" ? (
          <p role="alert" className="mt-[8px] text-[13px] text-danger">
            지우지 못했습니다. 다시 해 보세요.
          </p>
        ) : null}
        {lock["data-locked"] === "offline" ? (
          <p role="alert" className="mt-[8px] text-[13px] text-muted">
            서버와 연결되면 지울 수 있습니다.
          </p>
        ) : null}
        <div className="mt-[20px] flex justify-end gap-[8px]">
          {/* Once it is sent there is nothing to cancel. */}
          <AlertDialogClose className={BUTTON}>{isSending ? "닫기" : "취소"}</AlertDialogClose>
          <button
            type="button"
            disabled={isSending || asked === null || asked.what === "counting" || asked.seen.length === 0}
            onClick={confirm}
            {...lock}
            className={DANGER_BUTTON}
          >
            {isSending ? "지우는 중…" : "완전히 지우기"}
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function howMany(asked: Exclude<Asked, { what: "counting" }>, name: string): string {
  if (asked.what === "one") {
    return "되돌릴 수 없습니다.";
  }
  const count = asked.seen.length.toLocaleString("ko-KR");
  return asked.isCut
    ? `최근에 지운 ${name} ${count}개를 완전히 지웁니다. 되돌릴 수 없습니다. 그 전에 지운 것은 다시 비우면 지워집니다.`
    : `${name} ${count}개를 완전히 지웁니다. 되돌릴 수 없습니다.`;
}
