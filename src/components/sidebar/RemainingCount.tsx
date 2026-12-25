import type { ReactElement } from "react";
import { SaidAs } from "~/components/layout/SaidAs.tsx";
import { COUNT } from "~/components/layout/ui.ts";

/** How many 태스크 are left, at the end of a row. Nothing when none are. */
export function RemainingCount({ count, hasMore }: { count: number; hasMore: boolean }): ReactElement | null {
  if (count === 0) {
    return null;
  }
  return (
    <SaidAs className={COUNT} label={`남은 태스크 ${count}개${hasMore ? " 이상" : ""}`}>
      {count}
      {hasMore ? "+" : null}
    </SaidAs>
  );
}
