import type { ReactElement } from "react";
import { Icon } from "../layout/icons";
import { DropdownMenuItem } from "../ui/dropdown-menu";
import { useTrashLock } from "./trash";

/** The last line of a 노트's menu. Out of reach of the server it says when it can be chosen again. */
export function TrashNoteItem({ onClick }: { onClick: () => void }): ReactElement {
  const lock = useTrashLock();
  return (
    <DropdownMenuItem onClick={onClick} {...lock} className="text-danger">
      <Icon name="trash" size={14} />
      휴지통으로 옮기기
      {lock["data-locked"] === "offline" && <span className="ml-auto text-[12px]">연결되면</span>}
    </DropdownMenuItem>
  );
}
