import { ContextMenu as ContextMenuPrimitive } from "@base-ui/react/context-menu";
import { cn } from "cn";

import { focusHighlighted, useFocusOnOpen } from "./focus-on-open.ts";
import { useBackClosesPopup } from "./use-back-closes.ts";

// A context menu is a menu opened at the pointer: its items are the
// dropdown menu's (`dropdown-menu.tsx`), which Base UI shares between the two.

function ContextMenu(props: ContextMenuPrimitive.Root.Props) {
  const back = useBackClosesPopup(props);
  return <ContextMenuPrimitive.Root data-slot="context-menu" onItemHighlighted={focusHighlighted} {...props} {...back} />;
}

function ContextMenuTrigger({ ...props }: ContextMenuPrimitive.Trigger.Props) {
  return <ContextMenuPrimitive.Trigger data-slot="context-menu-trigger" {...props} />;
}

function ContextMenuContent({
  className,
  align = "start",
  alignOffset = 4,
  side = "right",
  sideOffset = 0,
  ...props
}: ContextMenuPrimitive.Popup.Props &
  Pick<ContextMenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset">) {
  const focusOnOpen = useFocusOnOpen();
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <ContextMenuPrimitive.Popup
          data-slot="context-menu-content"
          {...focusOnOpen}
          className={cn(
            "z-50 max-h-(--available-height) min-w-[176px] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg border border-border-strong bg-surface p-[6px] text-[14px] text-foreground shadow-popover outline-none",
            className,
          )}
          {...props}
        />
      </ContextMenuPrimitive.Positioner>
    </ContextMenuPrimitive.Portal>
  );
}

export { ContextMenu, ContextMenuContent, ContextMenuTrigger };
