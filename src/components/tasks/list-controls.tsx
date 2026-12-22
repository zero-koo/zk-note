/** What frames the rows of a 태스크 list: the status segments, filter chips, and titled groups. */
import type { ReactElement, ReactNode } from "react";
import type { Doc } from "../../../convex/_generated/dataModel";
import { Icon, type IconName } from "../layout/icons";
import { FOCUS_RING } from "../layout/ui";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import { segmentsFor, type Segment } from "./task-groups";

export function Segments({
  tasks,
  chosen,
  onChoose,
}: {
  tasks: readonly Pick<Doc<"tasks">, "status">[];
  chosen: Segment;
  onChoose: (segment: Segment) => void;
}): ReactElement {
  return (
    <div role="group" aria-label="상태" className="flex rounded-lg bg-sidebar p-[3px] mobile:overflow-x-auto">
      {segmentsFor(tasks, chosen).map(({ key, label }) => (
        <button
          key={key}
          type="button"
          aria-pressed={chosen === key}
          onClick={() => onChoose(key)}
          className={`flex h-[28px] items-center justify-center gap-[6px] whitespace-nowrap rounded-md px-[12px] text-[13px] mobile:flex-auto mobile:px-[8px] ${FOCUS_RING} ${
            chosen === key
              ? "bg-surface font-semibold text-foreground shadow-[var(--shadow-segment),0_0_0_1px_var(--color-border)]"
              : "text-muted hover:text-foreground"
          }`}
        >
          {label}
          {key === "all" && <span className="text-[12px] font-normal tabular-nums text-subtle">{tasks.length}</span>}
        </button>
      ))}
    </div>
  );
}

export const Count = ({ n }: { n: number }) => <span className="font-normal tabular-nums text-subtle">{n}</span>;

export function Group({
  title,
  muted = false,
  children,
}: {
  title: ReactNode;
  muted?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <section className="mb-[28px]">
      <h2
        className={`mb-[8px] flex items-center gap-[8px] text-[12px] font-semibold ${muted ? "text-subtle" : "text-muted"}`}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

export function FilterChip<V extends string>({
  icon,
  name,
  value,
  options,
  onChange,
}: {
  icon: IconName;
  name: string;
  value: V | undefined;
  options: { value: V; label: string }[];
  onChange: (value: V | undefined) => void;
}): ReactElement {
  const chosen = options.find((o) => o.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={chosen ? `${name}: ${chosen.label}` : name}
        className={`flex h-[30px] max-w-[220px] items-center gap-[6px] rounded-md border px-[10px] text-[13px] hover:bg-hover ${FOCUS_RING} ${
          chosen ? "border-solid border-border-strong text-foreground" : "border-dashed border-border-strong text-muted"
        }`}
      >
        <Icon name={icon} size={14} className="text-subtle" />
        <span className="truncate">{chosen ? chosen.label : name}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={value ?? null} onValueChange={(v: V) => onChange(v)}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              <span className="truncate">{o.label}</span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {chosen && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onChange(undefined)}>{name} 필터 해제</DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

