import { useMutation } from "convex/react";
import { type ReactElement, useState } from "react";
import { api } from "../../../convex/_generated/api.js";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { Icon } from "../layout/icons.tsx";
import { BUTTON } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import { useUnsentTexts } from "./chat-panel.tsx";
import { useChatLock } from "./use-chat-lock.ts";

/** The button that deletes a 대화, asking first: there is no way back. */
export function DeleteChat({ chat, className }: { chat: Doc<"chats">; className: string }): ReactElement {
  const remove = useMutation(api.chats.remove);
  const { drop } = useUnsentTexts();
  const lock = useChatLock();
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);

  return (
    <>
      <button
        type="button"
        aria-label={`${chat.title} 대화 지우기`}
        title="대화 지우기"
        onClick={() => {
          setFailed(false);
          setAsking(true);
        }}
        {...lock}
        className={className}
      >
        <Icon name="trash" size={14} />
      </button>
      <AlertDialog open={asking} onOpenChange={setAsking}>
        <AlertDialogContent>
          <AlertDialogTitle>이 대화를 지울까요?</AlertDialogTitle>
          <AlertDialogDescription>
            「{chat.title}」에서 주고받은 말이 모두 지워집니다. 되돌릴 수 없습니다. 봇이 이미 시작한 일은 멈추지 않습니다.
          </AlertDialogDescription>
          {failed ? (
            <p role="alert" className="mt-[8px] text-[13px] text-danger">
              지우지 못했습니다. 다시 해 보세요.
            </p>
          ) : null}
          <div className="mt-[20px] flex justify-end gap-[8px]">
            <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
            <button
              type="button"
              onClick={() =>
                void remove({ chatId: chat._id }).then(
                  () => {
                    setAsking(false);
                    drop(chat._id);
                  },
                  () => setFailed(true),
                )
              }
              {...lock}
              className={`${BUTTON} border-danger font-semibold text-danger`}
            >
              지우기
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
