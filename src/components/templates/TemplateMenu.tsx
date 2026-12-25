/** What can be done to a 템플릿, from its row in the list and from its page. */
import { type ReactElement, useState } from "react";
import { useEditLock } from "~/lib/connection.tsx";
import { Icon } from "../layout/icons.tsx";
import { BUTTON, DANGER_BUTTON } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { type Template, useTemplates } from "./use-templates.ts";

export function TemplateMenu({
  template,
  triggerClassName,
  onRemoved,
}: {
  template: Template;
  triggerClassName: string;
  /** After the 템플릿 is gone, for a screen that showed only it. */
  onRemoved?: () => void;
}): ReactElement {
  const { remove, setForDaily } = useTemplates();
  const [isAsking, setIsAsking] = useState(false);
  const [hasFailed, setHasFailed] = useState(false);
  const lock = useEditLock();
  const ask = (open: boolean) => {
    setIsAsking(open);
    setHasFailed(false);
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`${template.name} 메뉴`} {...lock} className={triggerClassName}>
          <Icon name="more" size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setForDaily(template.isForDaily ? null : template._id)}>
            <Icon name="calendar" size={14} className="text-muted" />
            {template.isForDaily ? "데일리 노트에 쓰지 않기" : "데일리 노트에 쓰기"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => ask(true)} className="text-danger">
            <Icon name="trash" size={14} />
            지우기
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={isAsking} onOpenChange={ask}>
        <AlertDialogContent>
          <AlertDialogTitle>「{template.name}」 템플릿을 지울까요?</AlertDialogTitle>
          <AlertDialogDescription>
            되돌릴 수 없습니다. 이 템플릿으로 쓴 노트와 태스크는 그대로 남습니다.
            {template.isForDaily ? " 새 데일리 노트는 빈 노트로 시작합니다." : null}
          </AlertDialogDescription>
          {hasFailed ? (
            <p role="alert" className="mt-[8px] text-[13px] text-danger">
              템플릿을 지우지 못했습니다. 다시 해 보세요.
            </p>
          ) : null}
          <div className="mt-[20px] flex justify-end gap-[8px]">
            <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
            <button
              type="button"
              onClick={() =>
                void remove(template._id).then(
                  () => {
                    ask(false);
                    onRemoved?.();
                  },
                  () => setHasFailed(true),
                )
              }
              {...lock}
              className={DANGER_BUTTON}
            >
              템플릿 지우기
            </button>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
