/** A list in the sidebar that scrolls within itself, so that a long one leaves room for what is below. On a phone the whole screen scrolls, and it is as long as it is. */
import { type ReactElement, type ReactNode, type RefObject, useEffect, useRef } from "react";

export function ShortList({ id, children }: { id?: string; children: ReactNode }): ReactElement {
  return (
    // Five rows and a half, so that a cut one tells there are more. The padding leaves the focus ring room.
    <div
      id={id}
      className="-mx-[4px] my-[2px] max-h-[158px] scroll-py-[4px] overflow-y-auto p-[4px] font-normal pointer-coarse:max-h-[246px] mobile:max-h-none mobile:overflow-visible"
    >
      {children}
    </div>
  );
}

/** For the row of what is on screen: brings it into view in its <ShortList>. */
export function useShownRow(isActive: boolean): RefObject<HTMLLIElement | null> {
  const row = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (isActive) {
      row.current?.scrollIntoView({ block: "nearest" });
    }
  }, [isActive]);
  return row;
}
