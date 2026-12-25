import type { ReactElement } from "react";
import type { EditLockProps } from "~/lib/connection.tsx";
import { SEGMENTS, segmentLook } from "../layout/ui.ts";

/** One row of the settings: a name, and what there is to choose from. `lock` is for what the server has to take. */
export function Steps<T extends string>({
  title,
  options,
  chosen,
  onChoose,
  lock,
}: {
  title: string;
  options: Record<T, { label: string }>;
  chosen: T;
  onChoose: (option: T) => void;
  lock?: EditLockProps;
}): ReactElement {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-[12px] border-t px-[12px] py-[6px]">
      <span className="shrink-0 text-[14px]">{title}</span>
      <fieldset aria-label={title} className={`min-w-auto ${SEGMENTS}`}>
        {(Object.keys(options) as T[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={chosen === id}
            onClick={() => onChoose(id)}
            {...lock}
            className={segmentLook(chosen === id)}
          >
            {options[id].label}
          </button>
        ))}
      </fieldset>
    </div>
  );
}
