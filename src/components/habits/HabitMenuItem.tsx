import { useNavigate } from "@tanstack/react-router";
import type { ReactElement } from "react";
import { Icon } from "../layout/icons.tsx";
import { DropdownMenuItem } from "../ui/dropdown-menu.tsx";
import { useHabits } from "./use-habits.ts";

/** In the menu of a 데일리 노트, where the first 습관 is added: until there is one, nothing else on the screen says so. */
export function HabitMenuItem({ onAdd }: { onAdd: () => void }): ReactElement | null {
  const habits = useHabits();
  const navigate = useNavigate();
  if (habits === undefined) {
    return null;
  }
  const isFirst = habits.length === 0;
  return (
    <DropdownMenuItem onClick={isFirst ? onAdd : () => void navigate({ to: "/habits" })}>
      <Icon name="repeat" size={14} className="text-muted" />
      {isFirst ? "습관 더하기" : "습관"}
    </DropdownMenuItem>
  );
}
