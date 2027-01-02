import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";
import type { PointerEvent } from "react";

/** A bottom sheet over the shell (DESIGN.md 「시트」). What it does not cover stays usable. */
function Drawer({ children, ...props }: Omit<DrawerPrimitive.Root.Props, "children"> & { children: React.ReactNode }) {
  return (
    <DrawerPrimitive.Root data-slot="drawer" modal={false} {...props}>
      <DrawerPrimitive.VirtualKeyboardProvider>{children}</DrawerPrimitive.VirtualKeyboardProvider>
    </DrawerPrimitive.Root>
  );
}

function DrawerTrigger(props: DrawerPrimitive.Trigger.Props) {
  return <DrawerPrimitive.Trigger data-slot="drawer-trigger" {...props} />;
}

/** How long after a press ends its click may come. Most come at once; a drag has none. */
const CLICK_MS = 100;

/**
 * Stops a sheet on its way up where it is pressed, until the press has
 * clicked. A click goes to what is under the finger as it lifts, which would
 * be something else by then: the sheet goes on meanwhile, and Base UI, which
 * takes any touch for the start of a swipe and looks for the sheet by its
 * `transform` and not its `translate`, has it jump to its end.
 */
function holdStill({ currentTarget: sheet, pointerId, button }: PointerEvent<HTMLElement>): void {
  const moves = sheet.getAnimations();
  if (moves.length === 0 || button !== 0 || sheet.hasAttribute("data-ending-style")) {
    return;
  }
  for (const move of moves) {
    const { currentTime } = move;
    move.pause();
    // At the frame that was pressed. By itself it stops a frame later.
    move.currentTime = currentTime;
  }
  sheet.setAttribute("data-base-ui-swipe-ignore", "");

  const held = new AbortController();
  const letGo = () => {
    held.abort();
    sheet.removeAttribute("data-base-ui-swipe-ignore");
    for (const move of moves) {
      // One that closing the sheet has replaced would start over.
      if (move.playState === "paused") {
        move.play();
      }
    }
  };
  const onRelease = (released: globalThis.PointerEvent) => {
    if (released.pointerId === pointerId) {
      setTimeout(() => held.signal.aborted || letGo(), CLICK_MS);
    }
  };
  const options = { capture: true, signal: held.signal };
  document.addEventListener("click", letGo, options);
  document.addEventListener("pointerup", onRelease, options);
  document.addEventListener("pointercancel", onRelease, options);
}

function DrawerContent({
  className,
  contentClassName,
  children,
  ...props
}: DrawerPrimitive.Popup.Props & {
  /** For what lays itself out and scrolls within, rather than all of it. */
  contentClassName?: string;
}) {
  return (
    <DrawerPrimitive.Portal data-slot="drawer-portal">
      <DrawerPrimitive.Viewport
        data-slot="drawer-viewport"
        // Ends at the software keyboard's top edge, or on mobile at the bottom tabs' (their height and 1px line).
        className="pointer-events-none fixed inset-x-0 top-0 bottom-(--drawer-keyboard-inset,0px) mobile:bottom-[max(var(--drawer-keyboard-inset,0px),calc(var(--tabbar-height)+1px+env(safe-area-inset-bottom)))] z-40 flex items-end overflow-hidden"
      >
        <DrawerPrimitive.Popup
          data-slot="drawer-content"
          className={cn(
            "pointer-events-auto flex max-h-(--sheet-max-height) w-full translate-y-(--drawer-swipe-movement-y) flex-col rounded-t-xl border-t border-border-strong bg-surface text-foreground shadow-sheet outline-none transition-transform duration-200 ease-out data-ending-style:translate-y-full data-starting-style:translate-y-full data-swiping:transition-none data-swiping:select-none motion-reduce:transition-none",
            className,
          )}
          onPointerDownCapture={holdStill}
          {...props}
        >
          <div className="flex shrink-0 justify-center pt-[8px] pb-[16px]">
            <span aria-hidden="true" className="h-[4px] w-[36px] rounded-full bg-border-strong" />
          </div>
          <DrawerPrimitive.Content
            className={cn(
              "min-h-0 overflow-y-auto overscroll-contain pr-[max(16px,env(safe-area-inset-right))] pb-[max(16px,env(safe-area-inset-bottom))] pl-[max(16px,env(safe-area-inset-left))] mobile:pb-[16px]",
              contentClassName,
            )}
          >
            {children}
          </DrawerPrimitive.Content>
        </DrawerPrimitive.Popup>
      </DrawerPrimitive.Viewport>
    </DrawerPrimitive.Portal>
  );
}

export { Drawer, DrawerContent, DrawerTrigger };
