import { type ReactElement, useState } from "react";
import { BUTTON } from "~/components/layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog.tsx";

/** Asks what becomes of edits that have not reached the backend. */
export function LogoutDialog({
  open,
  onClose,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  onClose: () => void;
  onKeep: () => void;
  /** Rejects when the edits could not be deleted; the dialog then stays. */
  onDiscard: () => Promise<void>;
}): ReactElement {
  const [failed, setFailed] = useState(false);
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>아직 서버에 저장하지 못한 편집이 있습니다</AlertDialogTitle>
        <AlertDialogDescription>
          남겨 두면 노트와 태스크를 만들고 고치고 옮긴 것과 넣은 첨부는 이 기기에서 같은 계정으로 다시 로그인할 때 저장합니다.
          댓글 같은 다른 변경과 이 기기에 두지 못하고 올리는 중인 첨부는 남지 않습니다. 버린 편집은 되돌릴 수 없습니다.
        </AlertDialogDescription>
        {failed ? (
          <p role="alert" className="mt-[8px] text-[13px] text-danger">
            편집을 지우지 못해 로그아웃하지 않았습니다. 다시 시도하세요.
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
          <button
            type="button"
            onClick={() => onDiscard().then(onClose, () => setFailed(true))}
            className={`${BUTTON} border-danger font-semibold text-danger`}
          >
            버리고 로그아웃
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
