import type { ReactElement } from "react";
import type { CaptureTarget } from "~/lib/platform/types.ts";
import { SEGMENTS, segmentLook } from "../layout/ui.ts";

const TARGETS: Record<CaptureTarget, string> = { daily: "오늘 노트", task: "태스크" };

/** Where what is written goes. */
export function TargetPicker({
  chosen,
  onChoose,
}: {
  chosen: CaptureTarget;
  onChoose: (target: CaptureTarget) => void;
}): ReactElement {
  return (
    <fieldset aria-label="넣을 곳" className={`min-w-auto ${SEGMENTS}`}>
      {(Object.keys(TARGETS) as CaptureTarget[]).map((target) => (
        <button
          key={target}
          type="button"
          aria-pressed={chosen === target}
          onClick={() => onChoose(target)}
          className={segmentLook(chosen === target)}
        >
          {TARGETS[target]}
        </button>
      ))}
    </fieldset>
  );
}
