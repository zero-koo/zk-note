import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";
import { cn } from "cn";
import { FIRST_CONTROL, useFocusOnOpen } from "./focus-on-open.ts";
import { useBackCloses } from "./use-back-closes.ts";

function Dialog(props: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) {
  useBackCloses(props.open, () => props.onOpenChange(false));
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogOverlay({ className, ...props }: DialogPrimitive.Backdrop.Props) {
  return (
    <DialogPrimitive.Backdrop data-slot="dialog-overlay" className={cn("fixed inset-0 isolate z-50", className)} {...props} />
  );
}

function DialogContent({ className, children, ...props }: DialogPrimitive.Popup.Props) {
  const focusOnOpen = useFocusOnOpen(FIRST_CONTROL);
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        {...focusOnOpen}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 w-full max-w-[calc(100%-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border-strong bg-surface text-[14px] text-foreground shadow-popover outline-none",
          className,
        )}
        {...props}
      >
        {children}
      </DialogPrimitive.Popup>
    </DialogPortal>
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-[15px] leading-none font-semibold", className)}
      {...props}
    />
  );
}

export { Dialog, DialogContent, DialogOverlay, DialogPortal, DialogTitle };
