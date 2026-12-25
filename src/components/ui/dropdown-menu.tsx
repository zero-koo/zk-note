import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { cn } from "cn";

import { Icon } from "~/components/layout/icons.tsx";
import { FOCUS_RING } from "~/components/layout/ui.ts";
import { focusHighlighted, useFocusOnOpen } from "./focus-on-open.ts";
import { useBackClosesPopup } from "./use-back-closes.ts";

function DropdownMenu(props: MenuPrimitive.Root.Props) {
  const back = useBackClosesPopup(props);
  return <MenuPrimitive.Root data-slot="dropdown-menu" onItemHighlighted={focusHighlighted} {...props} {...back} />;
}

function DropdownMenuTrigger({ ...props }: MenuPrimitive.Trigger.Props) {
  return <MenuPrimitive.Trigger data-slot="dropdown-menu-trigger" {...props} />;
}

function DropdownMenuContent({
  align = "start",
  alignOffset = 0,
  side = "bottom",
  sideOffset = 4,
  anchor,
  className,
  ...props
}: MenuPrimitive.Popup.Props &
  Pick<MenuPrimitive.Positioner.Props, "align" | "alignOffset" | "side" | "sideOffset" | "anchor">) {
  const focusOnOpen = useFocusOnOpen();
  return (
    <MenuPrimitive.Portal>
      <MenuPrimitive.Positioner
        className="isolate z-50 outline-none"
        anchor={anchor}
        align={align}
        alignOffset={alignOffset}
        side={side}
        sideOffset={sideOffset}
      >
        <MenuPrimitive.Popup
          data-slot="dropdown-menu-content"
          {...focusOnOpen}
          className={cn(
            "z-50 max-h-(--available-height) min-w-[176px] origin-(--transform-origin) overflow-x-hidden overflow-y-auto rounded-lg border border-border-strong bg-surface p-[6px] text-[14px] text-foreground shadow-popover outline-none",
            className,
          )}
          {...props}
        />
      </MenuPrimitive.Positioner>
    </MenuPrimitive.Portal>
  );
}

function DropdownMenuItem({ className, ...props }: MenuPrimitive.Item.Props) {
  return (
    <MenuPrimitive.Item
      data-slot="dropdown-menu-item"
      className={cn(
        "flex h-[32px] pointer-coarse:h-[44px] cursor-default items-center gap-[10px] rounded-md px-[8px] select-none data-highlighted:bg-hover data-disabled:pointer-events-none data-disabled:opacity-50",
        FOCUS_RING,
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuRadioGroup({ ...props }: MenuPrimitive.RadioGroup.Props) {
  return <MenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />;
}

function DropdownMenuRadioItem({ className, children, closeOnClick = true, ...props }: MenuPrimitive.RadioItem.Props) {
  return (
    <MenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      closeOnClick={closeOnClick}
      className={cn(
        "relative flex h-[32px] pointer-coarse:h-[44px] cursor-default items-center gap-[10px] rounded-md pr-[32px] pl-[8px] select-none data-checked:font-semibold data-highlighted:bg-hover data-disabled:pointer-events-none data-disabled:opacity-50",
        FOCUS_RING,
        className,
      )}
      {...props}
    >
      {children}
      <span className="pointer-events-none absolute right-[8px] text-accent">
        <MenuPrimitive.RadioItemIndicator>
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M20 6 9 17l-5-5" />
          </svg>
        </MenuPrimitive.RadioItemIndicator>
      </span>
    </MenuPrimitive.RadioItem>
  );
}

function DropdownMenuSub({ ...props }: MenuPrimitive.SubmenuRoot.Props) {
  return <MenuPrimitive.SubmenuRoot data-slot="dropdown-menu-sub" {...props} />;
}

/** The item a submenu opens from. The submenu is a `DropdownMenuContent` with `side="inline-end"`. */
function DropdownMenuSubTrigger({ className, children, ...props }: MenuPrimitive.SubmenuTrigger.Props) {
  return (
    <MenuPrimitive.SubmenuTrigger
      data-slot="dropdown-menu-sub-trigger"
      className={cn(
        "flex h-[32px] pointer-coarse:h-[44px] cursor-default items-center gap-[10px] rounded-md px-[8px] select-none data-highlighted:bg-hover data-popup-open:bg-hover data-disabled:pointer-events-none data-disabled:opacity-50",
        FOCUS_RING,
        className,
      )}
      {...props}
    >
      {children}
      <Icon name="chevronRight" size={14} className="ml-auto text-subtle" />
    </MenuPrimitive.SubmenuTrigger>
  );
}

function DropdownMenuSeparator({ className, ...props }: MenuPrimitive.Separator.Props) {
  return (
    <MenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("-mx-[6px] my-[6px] h-px bg-border", className)}
      {...props}
    />
  );
}

export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
};
