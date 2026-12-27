import { type ReactElement, useState } from "react";
import { BUTTON, DANGER_BUTTON } from "~/components/layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog.tsx";
import type { Capture } from "~/lib/platform/types.ts";
import { dayTitle } from "./day-label.ts";

/** What logging out would leave on this device. */
export interface Unsent {
  hasEdits: boolean;
  captures: readonly { capture: Capture }[];
}

/** Asks what becomes of edits that have not reached the backend, and of text saved in 빠른 캡처 or 적기 and not put in. */
export function LogoutDialog({
  unsent,
  onClose,
  onKeep,
  onDiscard,
}: {
  unsent: Unsent | null;
  onClose: () => void;
  onKeep: () => void;
  /** Rejects when not all could be deleted; the dialog then stays. */
  onDiscard: () => Promise<void>;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  return (
    <AlertDialog open={unsent !== null} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        {unsent === null ? null : <WhatIsUnsent {...unsent} />}
        {failed ? (
          <p role="alert" className="mt-[8px] text-[13px] text-danger">
            다 지우지 못해 로그아웃하지 않았습니다. 다시 시도하세요.
          </p>
        ) : null}
        <div className="mt-[20px] flex flex-wrap justify-end gap-[8px]">
          <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
          <button
            type="button"
            onClick={() => {
              onClose();
              onKeep();
            }}
            className={BUTTON}
          >
            남겨 두고 로그아웃
          </button>
          <button type="button" onClick={() => onDiscard().then(onClose, () => setFailed(true))} className={DANGER_BUTTON}>
            버리고 로그아웃
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function WhatIsUnsent({ hasEdits, captures }: Unsent): ReactElement {
  return (
    <>
      <AlertDialogTitle>
        {hasEdits ? "아직 서버에 저장하지 못한 편집이 있습니다" : "아직 노트에 넣지 못한 글이 있습니다"}
      </AlertDialogTitle>
      <AlertDialogDescription>
        {hasEdits
          ? "남겨 두면 노트와 태스크를 만들고 고치고 옮긴 것과 넣은 첨부는 이 기기에서 같은 계정으로 다시 로그인할 때 저장합니다. 댓글 같은 다른 변경과 이 기기에 두지 못하고 올리는 중인 첨부는 남지 않습니다. 버린 편집은 되돌릴 수 없습니다."
          : "남겨 두면 이 기기에서 같은 계정으로 다시 로그인할 때 넣습니다. 버린 글은 되돌릴 수 없습니다."}
      </AlertDialogDescription>
      {hasEdits && captures.length > 0 ? (
        <p className="mt-[12px] text-[13px] leading-[1.6] text-muted">
          아직 노트에 넣지 못한 글 {captures.length}개도 함께 남기거나 버립니다.
        </p>
      ) : null}
      {captures.length > 0 ? (
        <ul
          aria-label="넣지 못한 글"
          className="mt-[12px] max-h-[200px] divide-y divide-border overflow-y-auto rounded-md border border-border"
        >
          {captures.map(({ capture: { id, date, text } }) => (
            <li key={id} className="px-[12px] py-[8px]">
              <p className="text-[12px] text-subtle">{dayTitle(date)}</p>
              <p className="line-clamp-3 whitespace-pre-line text-[13px] leading-[1.5] wrap-anywhere">{text.trim()}</p>
            </li>
          ))}
        </ul>
      ) : null}
    </>
  );
}
