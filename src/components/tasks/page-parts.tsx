/** What the sections of the 태스크 page share (DESIGN.md 「태스크 화면」). */
import { type ReactElement, type ReactNode, useLayoutEffect } from "react";
import { useOutboxLock } from "~/lib/connection.tsx";
import { FINDS_EMOJI } from "../emoji/FieldEmojis.tsx";
import { useTextInPlace } from "../ui/use-text-in-place.ts";

/** One of the 속성. */
export function Property({ label, children }: { label: ReactNode; children: ReactNode }): ReactElement {
  return (
    <div className="grid min-h-[32px] grid-cols-[96px_minmax(0,1fr)] items-start gap-[12px] mobile:grid-cols-1 mobile:gap-[2px]">
      <dt className="pt-[6px] text-[13px] text-muted mobile:pt-[4px] pointer-coarse:pt-[12px] pointer-coarse:mobile:pt-[4px] mobile:text-[12px] mobile:font-semibold">
        {label}
      </dt>
      <dd className="flex min-w-0 flex-wrap items-center gap-[4px]">{children}</dd>
    </div>
  );
}

/** A value of the 속성 that is words alone, on the line of its label. */
export const PROPERTY_TEXT = "pt-[6px] text-[14px] mobile:pt-0 pointer-coarse:pt-[12px] pointer-coarse:mobile:pt-0";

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
  if (GROWS_BY_ITSELF) {
    return;
  }
  el.style.height = "auto";
  el.style.height = `${el.scrollHeight}px`;
}

/** A line of a 태스크's text edited in place (`useTextInPlace`), as tall as it wraps to. */
export function GrowingText({
  label,
  text,
  onSave,
  className,
}: {
  label: string;
  text: string;
  /** As in `useTextInPlace`. */
  onSave: (change: { from: string; to: string }) => void;
  className: string;
}): ReactElement {
  const lock = useOutboxLock();
  const field = useTextInPlace<HTMLTextAreaElement>({ text, onSave });
  const { ref } = field;
  const fit = () => void (ref.current && fitHeight(ref.current));
  // biome-ignore lint/correctness/useExhaustiveDependencies(ref.current): a ref, which the rule cannot tell from another hook's answer
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || GROWS_BY_ITSELF) {
      return;
    }
    let width = 0;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) {
        return;
      }
      width = el.clientWidth;
      fitHeight(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [text]);
  return (
    <textarea
      {...field}
      {...FINDS_EMOJI}
      aria-label={label}
      rows={1}
      readOnly={lock.disabled}
      title={lock.title}
      onInput={fit}
      onBlur={() => {
        field.onBlur();
        fit();
      }}
      className={`field-sizing-content min-w-0 flex-1 resize-none overflow-hidden bg-transparent outline-hidden ${className}`}
    />
  );
}
