/** A sidebar section's title line: Label on the left, 22px icon buttons on the right. */
import type { ReactElement } from "react";

export function SectionHeader({
  title,
  children,
}: {
  title: string;
  children?: ReactElement | ReactElement[];
}): ReactElement {
  return (
    <div className="flex h-[28px] pointer-coarse:h-[44px] items-center justify-between pr-[4px] pl-[8px] text-[12px] font-semibold text-subtle">
      <span>{title}</span>
      <span className="flex gap-[2px] pointer-coarse:gap-[22px]">{children}</span>
    </div>
  );
}
