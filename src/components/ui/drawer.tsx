import { Drawer as DrawerPrimitive } from "@base-ui/react/drawer";
import { cn } from "cn";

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
