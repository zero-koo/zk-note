/** One of a few ways to see a screen, all in sight (DESIGN.md 「세그먼트 · 필터 칩」). */
import type { ReactElement } from "react";
import { SEGMENTS, segmentLook } from "./ui.ts";

export function SegmentSwitch<K extends string>({
  label,
  options,
  chosen,
  onChoose,
}: {
  label: string;
  options: readonly { key: K; label: string }[];
  chosen: K;
  onChoose: (key: K) => void;
}): ReactElement {
  return (
    <fieldset aria-label={label} className={`min-w-auto shrink-0 ${SEGMENTS}`}>
      {options.map(({ key, label: name }) => (
        <button
          key={key}
          type="button"
          aria-pressed={chosen === key}
          onClick={() => onChoose(key)}
          className={segmentLook(chosen === key)}
        >
          {name}
        </button>
      ))}
    </fieldset>
  );
}
