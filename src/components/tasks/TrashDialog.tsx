/** Asks before 태스크 that a 노트 shows go to the 휴지통 (DESIGN.md 「확인 대화상자」). */

import type { ReactElement } from "react";
import { BUTTON, DANGER_BUTTON } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";

export function TrashDialog({
  open,
  title,
  where,
  onClose,
  onTrash,
}: {
  open: boolean;
  title: string;
  /** The sentence that says which 노트 show them. */
  where: string;
  onClose: () => void;
  onTrash: () => void;
}): ReactElement {
  return (
    <AlertDialog open={open} onOpenChange={(next) => !next && onClose()}>
      <AlertDialogContent>
        <AlertDialogTitle>{title}</AlertDialogTitle>
        <AlertDialogDescription>
          {where} 노트에서는 삭제된 태스크로 흐리게 보이고, 휴지통에서 복원하면 돌아옵니다. 30일 뒤에는 완전히 지워집니다.
        </AlertDialogDescription>
        <div className="mt-[20px] flex justify-end gap-[8px]">
          <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
          <button
            type="button"
            onClick={() => {
              onClose();
              onTrash();
            }}
            className={DANGER_BUTTON}
          >
            휴지통으로 옮기기
          </button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
