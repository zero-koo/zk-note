/** The 그래프 before it is here: apart from it, for the page to show while the file with the rest is on its way. */

import type { ReactElement } from "react";
import { Bar, barWidth } from "../../layout/loading.tsx";
import { eachPlace } from "../../ui/each-place.tsx";

/** How large each 태스크 of the 그래프 is. */
export const NODE_WIDTH = 216;
export const NODE_HEIGHT = 80;

/** Fills the height the page leaves it. What stands in it goes by its width: beside the sidebar a tablet has little. */
export const GRAPH_ROOM = "@container/graph mb-[24px] flex min-h-[360px] flex-1 mobile:mb-[16px]";

export function ProjectGraphShape(): ReactElement {
  return (
    <div className={GRAPH_ROOM}>
      <div className="flex min-w-0 flex-1 items-center gap-[56px] overflow-hidden rounded-xl border px-[24px]">
        {eachPlace([1, 3, 2, 1], (nodes, i) => (
          <div className="flex shrink-0 flex-col gap-[16px]">
            {eachPlace({ length: nodes }, (_, j) => (
              <div
                style={{ width: NODE_WIDTH, height: NODE_HEIGHT }}
                className="flex flex-col justify-center gap-[12px] rounded-lg border px-[10px]"
              >
                <Bar className="w-[56px]" />
                <Bar className={barWidth(i + j)} />
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
