/**
 * What stands where a value has yet to arrive (DESIGN.md 「불러오는 자리」):
 * bars in the shape of the content, or a spinner where there is no room for
 * them. Each keeps the content's place from the start and is seen only once
 * the wait is long enough to notice. Screen readers hear of it from
 * `<LoadingStatus>` alone.
 */

import { cn } from "cn";
import { type CSSProperties, type ReactElement, type ReactNode, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useConnection } from "~/lib/connection.tsx";
import { isWaitShown, joinWait, SHOWN_AFTER_MS, subscribeToWait } from "~/lib/loading.ts";
import { eachPlace } from "../ui/each-place.tsx";

/** Said where there is nothing to wait for: the server is out of reach. */
export const WHEN_CONNECTED = "연결되면 보입니다";

/**
 * @param children  The content's shape.
 * @param className  Of the line said instead while the server is out of reach.
 */
export function Loading({ children, className }: { children: ReactNode; className?: string }): ReactElement {
  if (useConnection().isOffline) {
    return <p className={cn("text-muted", className)}>{WHEN_CONNECTED}</p>;
  }
  return <Placeholder className="loading-shape">{children}</Placeholder>;
}

/** Who shows it says what stands here offline. */
export function Spinner({ size = 16, className }: { size?: number; className?: string }): ReactElement {
  return (
    <Placeholder className={cn("grid shrink-0 place-items-center text-subtle", className)}>
      <svg
        aria-hidden="true"
        className="loading-spinner"
        width={size}
        height={size}
        viewBox="0 0 16 16"
        fill="none"
        strokeWidth="1.75"
      >
        <circle cx="8" cy="8" r="6.5" stroke="var(--color-border-strong)" />
        <path d="M8 1.5a6.5 6.5 0 0 1 6.5 6.5" stroke="currentColor" strokeLinecap="round" />
      </svg>
    </Placeholder>
  );
}

function Placeholder({ className, children }: { className: string; children: ReactNode }): ReactElement {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const { startedAt, leave } = joinWait();
    // The delay counts from the start of the wait, not of this place, and all places move together.
    for (const animation of ref.current?.getAnimations?.({ subtree: true }) ?? []) {
      animation.startTime = startedAt;
    }
    return leave;
  }, []);
  return (
    <div
      ref={ref}
      aria-hidden="true"
      data-loading=""
      className={`loading ${className}`}
      style={{ "--loading-delay": `${SHOWN_AFTER_MS}ms` } as CSSProperties}
    >
      {children}
    </div>
  );
}

/** A line of text to come. `className` gives its width, and its height where it is not a line of UI text. */
export function Bar({ className }: { className?: string }): ReactElement {
  return <span className={cn("block h-[10px] max-w-full shrink-0 rounded-sm bg-selected", className)} />;
}

/** A screen's title to come. */
export function TitleBar({ className }: { className: string }): ReactElement {
  return <Bar className={cn("h-[24px] mobile:h-[20px]", className)} />;
}

const WIDTHS = ["w-[58%]", "w-[42%]", "w-[66%]", "w-[36%]", "w-[50%]", "w-[62%]", "w-[46%]", "w-[54%]"];
/** The width of the `i`th of a list's bars, uneven as titles are. */
export const barWidth = (i: number): string => WIDTHS[i % WIDTHS.length];

/**
 * A bordered list of rows to come.
 *
 * @param rowClassName  Makes a row as tall as the list's own.
 */
export function RowsShape({ count = 5, rowClassName }: { count?: number; rowClassName?: string }): ReactElement {
  return (
    <div className="overflow-hidden rounded-xl border">
      {eachPlace({ length: count }, (_, i) => (
        <div className="@container/row border-t first:border-t-0">
          <div className={cn("flex h-[40px] items-center gap-[10px] px-[12px] pointer-coarse:h-[44px]", rowClassName)}>
            <Bar className="size-[18px]" />
            <Bar className={barWidth(i)} />
          </div>
        </div>
      ))}
    </div>
  );
}

/** Before there is a shell to show the shape of. What `children` add comes below, and moves nothing. */
export function BootLoading({ children }: { children?: ReactNode }): ReactElement {
  const { isOffline } = useConnection();
  return (
    <div className="flex flex-col items-center gap-[16px] px-[20px] pt-[40dvh] text-center text-[14px] text-muted">
      {isOffline ? <p>{WHEN_CONNECTED}</p> : <Spinner size={20} />}
      {children}
    </div>
  );
}

/** Says once that something is loading, for all the places that wait. Mounted for good: a live region has to be there before its text. */
export function LoadingStatus(): ReactElement {
  const isShown = useSyncExternalStore(subscribeToWait, isWaitShown, () => false);
  return (
    // A modal hides all behind it from screen readers but what has `aria-live` written out.
    <p role="status" aria-live="polite" className="sr-only">
      {isShown && "불러오는 중"}
    </p>
  );
}
