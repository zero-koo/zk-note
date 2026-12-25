/** What tells a 구글 일정 from a 태스크: a bar where that has a box. In gray, as color is for 상태 and 프로젝트 (DESIGN.md). */
import type { ReactElement } from "react";

const SIZES = {
  mark: "h-[9px] w-[3px] mobile:h-[7px]",
  sm: "mx-[4.5px] h-[12px] w-[3px]",
  md: "mx-[7px] h-[14px] w-[4px]",
};

/** As wide as the box of the same size, but for a `mark`. */
export function GoogleMark({ size }: { size: keyof typeof SIZES }): ReactElement {
  return <span aria-hidden="true" className={`shrink-0 rounded-full bg-subtle ${SIZES[size]}`} />;
}
