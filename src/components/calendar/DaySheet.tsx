/**
 * The selected day while the right panel is not on screen, in a sheet over
 * the grid's lower half (issues #81, #90). A drag down, Esc or a press outside
 * closes it, except a press on another day, which the open sheet turns to.
 */
import type { ComponentProps, ReactElement } from "react";
import { Drawer, DrawerContent } from "~/components/ui/drawer.tsx";
import { DayDetail } from "./DayDetail.tsx";

const isDay = (target: EventTarget | null): boolean => target instanceof Element && target.closest("[data-date]") !== null;

/** Whether the 사용자 has moved on to something outside the sheet, such as the search palette. */
const focusIsElsewhere = (): boolean => {
  const focused = document.activeElement;
  return focused !== null && focused !== document.body && focused.closest("[data-slot=drawer-content]") === null;
};

export function DaySheet({
  open,
  onClose,
  takeFocus,
  returnFocus,
  ...detail
}: {
  open: boolean;
  onClose: () => void;
  /** Whether opening moves the focus in. Left on the day, the arrows go on moving from it. */
  takeFocus: boolean;
  returnFocus: () => HTMLElement | null;
} & ComponentProps<typeof DayDetail>): ReactElement {
  return (
    <Drawer
      open={open}
      onOpenChange={(_, { reason, event }) => {
        const pressedDay =
          (reason === "outside-press" && isDay(event.target)) ||
          (reason === "focus-out" && isDay((event as FocusEvent).relatedTarget));
        if (!pressedDay) {
          onClose();
        }
      }}
    >
      <DrawerContent
        aria-label="선택한 날"
        initialFocus={takeFocus ? undefined : false}
        finalFocus={() => !focusIsElsewhere() && returnFocus()}
        // Out of the way of the days a 태스크 dragged from here can go to, and still there for the finger that holds it.
        className={detail.moves.drag.dragged ? "pointer-events-none opacity-0" : ""}
      >
        <DayDetail {...detail} />
      </DrawerContent>
    </Drawer>
  );
}
