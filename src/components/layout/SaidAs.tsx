import { cn } from "cn";
import type { ComponentProps, ReactElement } from "react";

/** A count too short to make sense aloud, as 「1/3」 is. A screen reader reads `label` instead; a span may not carry an `aria-label`. */
export function SaidAs({ label, className, children, ...span }: ComponentProps<"span"> & { label: string }): ReactElement {
  return (
    <span className={cn("relative", className)} {...span}>
      <span aria-hidden="true">{children}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
