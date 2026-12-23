import type { ReactElement } from "react";
import { BUTTON } from "~/components/layout/ui";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";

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
  onDiscard: () => void;
}): ReactElement {
  const choose = (choice: () => void) => () => {
    onClose();
    choice();
  };
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>아직 서버에 저장하지 못한 편집이 있습니다</AlertDialogTitle>
        <AlertDialogDescription>
          남겨 두면 이 기기에서 같은 계정으로 다시 로그인할 때 저장합니다. 버린 편집은 되돌릴 수 없습니다.
        </AlertDialogDescription>
        <div className="mt-[20px] flex flex-wrap justify-end gap-[8px]">
          <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
          <button type="button" onClick={choose(onKeep)} className={BUTTON}>
            남겨 두고 로그아웃
          </button>
          <button
            type="button"
            onClick={choose(onDiscard)}
            className={`${BUTTON} border-danger font-semibold text-danger`}
          >
            버리고 로그아웃
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
