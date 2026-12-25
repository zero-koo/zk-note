import { AlertDialog as AlertDialogPrimitive } from "@base-ui/react/alert-dialog";
import { cn } from "cn";
import { FIRST_CONTROL, useFocusOnOpen } from "./focus-on-open.ts";
import { useBackCloses } from "./use-back-closes.ts";

function AlertDialog(props: { open: boolean; onOpenChange: (open: boolean) => void; children: React.ReactNode }) {
  useBackCloses(props.open, () => props.onOpenChange(false));
  return <AlertDialogPrimitive.Root data-slot="alert-dialog" {...props} />;
}

function AlertDialogContent({ className, children, ...props }: AlertDialogPrimitive.Popup.Props) {
  const focusOnOpen = useFocusOnOpen(FIRST_CONTROL);
  return (
    <AlertDialogPrimitive.Portal>
      <AlertDialogPrimitive.Backdrop data-slot="alert-dialog-overlay" className="fixed inset-0 isolate z-50" />
      <AlertDialogPrimitive.Popup
        data-slot="alert-dialog-content"
        {...focusOnOpen}
        className={cn(
          "fixed top-1/2 left-1/2 z-50 w-full max-w-[min(400px,calc(100%-32px))] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-border-strong bg-surface p-[20px] text-[14px] text-foreground shadow-popover outline-none",
          className,
        )}
        {...props}
      >
        {children}
      </AlertDialogPrimitive.Popup>
    </AlertDialogPrimitive.Portal>
  );
}

function AlertDialogTitle({ className, ...props }: AlertDialogPrimitive.Title.Props) {
  return (
    <AlertDialogPrimitive.Title
      data-slot="alert-dialog-title"
      className={cn("text-[15px] leading-[1.4] font-semibold", className)}
      {...props}
    />
  );
}

function AlertDialogDescription({ className, ...props }: AlertDialogPrimitive.Description.Props) {
  return (
    <AlertDialogPrimitive.Description
      data-slot="alert-dialog-description"
      className={cn("mt-[8px] text-[13px] leading-[1.6] text-muted", className)}
      {...props}
    />
  );
}

function AlertDialogClose({ ...props }: AlertDialogPrimitive.Close.Props) {
  return <AlertDialogPrimitive.Close data-slot="alert-dialog-close" {...props} />;
}

export { AlertDialog, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle };
