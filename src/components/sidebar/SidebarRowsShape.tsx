import type { ReactElement } from "react";
import { Bar, barWidth } from "~/components/layout/loading.tsx";

/** Sidebar rows to come: an icon and a name each. */
export function SidebarRowsShape({ count }: { count: number }): ReactElement {
  return (
    <>
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex h-[28px] items-center gap-[8px] px-[8px] pointer-coarse:h-[44px]">
          <Bar className="size-[16px]" />
          <Bar className={barWidth(i)} />
        </div>
      ))}
    </>
  );
}
