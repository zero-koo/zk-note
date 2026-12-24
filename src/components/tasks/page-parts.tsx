/** What the sections of the 태스크 page share (DESIGN.md 「태스크 화면」). */
import { useLayoutEffect, useRef, type ReactElement, type ReactNode } from "react";
import { useTaskEditLock } from "~/lib/connection";

export function Section({ title, count, children }: { title: string; count?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <section aria-label={title}>
      <h2 className="mb-[8px] flex items-center gap-[8px] text-[12px] font-semibold text-muted">
        {title}
        {count !== undefined && <span className="font-normal tabular-nums text-subtle">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

export function ProgressBar({ label, done, total }: { label: string; done: number; total: number }): ReactElement {
  return (
    <div role="img" aria-label={label} className="mb-[8px] flex h-[6px] gap-[2px]">
      <span className="rounded-2xs bg-accent" style={{ flexGrow: done }} />
      <span className="rounded-2xs bg-border" style={{ flexGrow: total - done }} />
    </div>
  );
}

/** Safari has `field-sizing` only from 26.2. Before it a script makes the text as tall as it wraps to. */
const GROWS_BY_ITSELF = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");

function fitHeight(el: HTMLTextAreaElement): void {
  if (GROWS_BY_ITSELF) return;
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/**
 * A line of a 태스크's text edited in place, as tall as it wraps to: saved when it loses
 * focus or on Enter, put back on Escape or when left empty.
 */
export function GrowingText({
  label,
  text,
  onSave,
  className,
}: {
  label: string;
  text: string;
  /** Given what was typed, unchanged too, but never nothing. */
  onSave: (text: string) => void;
  className: string;
}): ReactElement {
  const lock = useTaskEditLock();
  const ref = useRef<HTMLTextAreaElement>(null);
  const fit = () => void (ref.current && fitHeight(ref.current));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || GROWS_BY_ITSELF) return;
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitHeight(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return (
    <textarea
      key={text}
      ref={ref}
      aria-label={label}
      rows={1}
      readOnly={lock.disabled}
      title={lock.title}
      defaultValue={text}
      onInput={fit}
      onBlur={(e) => {
        const typed = e.currentTarget.value.trim();
        if (typed !== "") return onSave(typed);
        e.currentTarget.value = text;
        fit();
      }}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Enter") {
          e.preventDefault();
          e.currentTarget.blur();
        }
        if (e.key === "Escape") {
          e.currentTarget.value = text;
          fit();
          e.currentTarget.blur();
        }
      }}
      className={`field-sizing-content min-w-0 flex-1 resize-none overflow-hidden bg-transparent outline-hidden ${className}`}
    />
  );
}
