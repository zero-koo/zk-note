import type { ReactElement } from "react";
import { Icon } from "../layout/icons";
import { DropdownMenuItem } from "../ui/dropdown-menu";
import { useOutboxLock } from "~/lib/connection";

/** The last line of a 노트's menu. */
export function TrashNoteItem({ onClick }: { onClick: () => void }): ReactElement {
  return (
    <DropdownMenuItem onClick={onClick} {...useOutboxLock()} className="text-danger">
      <Icon name="trash" size={14} />
      휴지통으로 옮기기
    </DropdownMenuItem>
  );
}
