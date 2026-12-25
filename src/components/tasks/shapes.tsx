/** The 태스크 screens before their 태스크 arrive (DESIGN.md 「불러오는 자리」). */
import type { ReactElement, ReactNode } from "react";
import { Bar, barWidth, RowsShape, TitleBar } from "../layout/loading.tsx";
import { eachPlace } from "../ui/each-place.tsx";
import { CONTROLS, NEW_TASK_PLACE, SEGMENTS_PLACE } from "./list-controls.tsx";
import { PROPERTY_TEXT, Property } from "./page-parts.tsx";

/** How wide each filter is with nothing chosen: 기한, 노트, 프로젝트, 종류, 선행 작업. A 프로젝트's page has the last two. */
const CHIP_WIDTHS = [64, 64, 87, 64, 90];

/** The status segments and filters of a 태스크 list, and the new 태스크 line where there is one. */
export function ListControlsShape({ chips, makes = true }: { chips: number; makes?: boolean }): ReactElement {
  return (
    <>
      <div className={CONTROLS}>
        <div className={SEGMENTS_PLACE}>
          <div className="h-[34px] w-[223px] rounded-lg bg-sidebar pointer-coarse:h-[50px] mobile:w-full" />
        </div>
        <div className="flex flex-wrap gap-[8px]">
          {eachPlace(CHIP_WIDTHS.slice(-chips), (width) => (
            <div
              style={{ width }}
              className="h-[30px] rounded-md border border-dashed border-border-strong pointer-coarse:h-[44px]"
            />
          ))}
        </div>
      </div>
      {makes ? <div className={NEW_TASK_PLACE} /> : null}
    </>
  );
}

/** What stands below the header of a 태스크 list: its controls, and a group of rows. */
export function TaskListShape({ chips }: { chips: number }): ReactElement {
  return (
    <>
      <ListControlsShape chips={chips} />
      <div className="mb-[8px] flex h-[19.2px] items-center">
        <Bar className="w-[64px]" />
      </div>
      <RowsShape
        count={6}
        rowClassName="narrow:h-[63px] narrow:items-start narrow:pt-[14px] pointer-coarse:narrow:h-[102px] pointer-coarse:narrow:pt-[19px]"
      />
    </>
  );
}

export function TimelineShape(): ReactElement {
  return (
    <div>
      <div className="mb-[8px] flex h-[19.2px] items-center">
        <Bar className="w-[56px]" />
      </div>
      <div className="mb-[12px] flex h-[20.8px] items-center">
        <Bar className="w-[220px]" />
      </div>
      <div className="h-[125px] rounded-lg border" />
    </div>
  );
}

/** One 태스크's page: its title, its properties, and the first sections. */
export function TaskPageShape(): ReactElement {
  return (
    <div className="flex flex-col gap-[28px]">
      <div>
        <div className="flex h-[40px] items-center gap-[12px] mobile:h-[32.5px]">
          <Bar className="size-[18px]" />
          <TitleBar className="w-[52%]" />
        </div>
        <div className="mt-[6px] flex h-[20.8px] items-center pl-[30px]">
          <Bar className="w-[96px]" />
        </div>
      </div>
      <dl className="flex flex-col gap-[4px]">
        {eachPlace({ length: 8 }, (_, i) => (
          <PropertyShape>
            <span className="flex h-[28px] items-center pointer-coarse:h-[44px]">
              <Bar className={i % 2 === 0 ? "w-[88px]" : "w-[132px]"} />
            </span>
          </PropertyShape>
        ))}
        {/* 만든 이, the one with nothing to press. */}
        <PropertyShape>
          <span className={PROPERTY_TEXT}>
            <span className="flex h-[1.6em] items-center">
              <Bar className="w-[132px]" />
            </span>
          </span>
        </PropertyShape>
      </dl>
      {[0, 1].map((section) => (
        <div key={section}>
          <div className="mb-[8px] flex h-[19.2px] items-center">
            <Bar className="w-[56px]" />
          </div>
          <div className="flex h-[40px] items-center rounded-lg border px-[14px] pointer-coarse:h-[44px]">
            <Bar className={barWidth(section)} />
          </div>
        </div>
      ))}
    </div>
  );
}

function PropertyShape({ children }: { children: ReactNode }): ReactElement {
  const label = (
    <span className="flex h-[1.6em] items-center">
      <Bar className="w-[48px]" />
    </span>
  );
  return <Property label={label}>{children}</Property>;
}
