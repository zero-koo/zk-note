import type { ReactElement } from "react";
import { Bar, TitleBar } from "../layout/loading.tsx";

/** A 노트 to come: its title, the line under it, and a few paragraphs. */
export function NoteShape(): ReactElement {
  return (
    <div className="flex flex-col gap-[16px]">
      <div className="mb-[12px]">
        <div className="flex h-[40px] items-center pointer-coarse:h-[44px] mobile:not-pointer-coarse:h-[32.5px]">
          <TitleBar className="w-[46%]" />
        </div>
        <div className="mt-[6px] flex h-[20px] items-center">
          <Bar className="w-[148px]" />
        </div>
      </div>
      <NoteBodyShape />
    </div>
  );
}

export function NoteBodyShape(): ReactElement {
  return (
    <div className="flex flex-col gap-[14px]">
      <Lines widths={["w-full", "w-[94%]", "w-[58%]"]} />
      <Lines widths={["w-[97%]", "w-[72%]"]} />
      <Lines widths={["w-[90%]", "w-full", "w-[41%]"]} />
    </div>
  );
}

function Lines({ widths }: { widths: string[] }): ReactElement {
  return (
    <div>
      {widths.map((width) => (
        <div key={width} className="flex h-[calc(15px*var(--note-scale,1)*var(--note-line-height,1.7))] items-center">
          <Bar className={width} />
        </div>
      ))}
    </div>
  );
}
