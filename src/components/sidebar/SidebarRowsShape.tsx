import type { ReactElement } from "react";
import { Bar, barWidth } from "~/components/layout/loading.tsx";
import { eachPlace } from "../ui/each-place.tsx";

/** Sidebar rows to come: an icon and a name each. */
export function SidebarRowsShape({ count }: { count: number }): ReactElement {
  return (
    <>
      {eachPlace({ length: count }, (_, i) => (
        <div className="flex h-[28px] items-center gap-[8px] px-[8px] pointer-coarse:h-[44px]">
          <Bar className="size-[16px]" />
          <Bar className={barWidth(i)} />
        </div>
      ))}
    </>
  );
}
