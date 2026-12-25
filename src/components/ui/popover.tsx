import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import { useFocusOnOpen } from "./focus-on-open.ts";
import { useBackClosesPopup } from "./use-back-closes.ts";

function Popover(props: PopoverPrimitive.Root.Props) {
  const back = useBackClosesPopup(props);
  return <PopoverPrimitive.Root data-slot="popover" {...props} {...back} />;
}

function PopoverContent({
  className,
  align = "center",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  anchor,
  ...props
}: PopoverPrimitive.Popup.Props &
  Pick<PopoverPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset" | "anchor">) {
  const focusOnOpen = useFocusOnOpen();
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Positioner
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
        anchor={anchor}
        className="isolate z-50 outline-none"
      >
        <PopoverPrimitive.Popup
          data-slot="popover-content"
          {...focusOnOpen}
          className={cn(
            "z-50 flex max-h-(--available-height) w-72 origin-(--transform-origin) flex-col overflow-hidden rounded-lg border border-border-strong bg-surface text-[14px] text-foreground shadow-popover outline-none",
            className,
          )}
          {...props}
        />
      </PopoverPrimitive.Positioner>
    </PopoverPrimitive.Portal>
  );
}

export { Popover, PopoverContent };
