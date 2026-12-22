/**
 * The selected day on mobile, in a sheet over the grid's lower half (issue
 * #81). A drag down, Esc or a press outside closes it, except a press on
 * another day, which the open sheet turns to.
 */
import type { ReactElement } from "react";
import { Drawer, DrawerContent } from "~/components/ui/drawer";
import { DayDetail } from "./DayDetail";

const isDay = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest("[data-date]") !== null;

export function DaySheet({
  open,
  onOpenChange,
  returnFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => HTMLElement | null;
}): ReactElement {
  return (
    <Drawer
      open={open}
      onOpenChange={(next, { reason, event }) => {
        const pressedDay =
          (reason === "outside-press" && isDay(event.target)) ||
          (reason === "focus-out" && isDay((event as FocusEvent).relatedTarget));
        if (!pressedDay) onOpenChange(next);
      }}
    >
      <DrawerContent aria-label="선택한 날" finalFocus={returnFocus}>
        <DayDetail />
      </DrawerContent>
    </Drawer>
  );
}
