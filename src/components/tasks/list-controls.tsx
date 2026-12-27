/** What frames the rows of a 태스크 list: the status segments, filter chips, and titled groups. */
import type { ReactElement, ReactNode } from "react";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { Icon, type IconName } from "../layout/icons.tsx";
import { FOCUS_RING, SEGMENTS, segmentLook } from "../layout/ui.ts";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { type BlockerFilter, type Segment, segmentsFor } from "./task-groups.ts";

/** The status segments and the filters. */
export const CONTROLS =
  "mb-[16px] flex flex-wrap items-center justify-between gap-[8px] mobile:flex-col mobile:flex-nowrap mobile:items-stretch";

/**
 * The segments' place among them: as wide as all seven are, however many there are. Whether the filters go on a line
 * of their own then never hangs on the 태스크, which the placeholder does not know.
 */
export const SEGMENTS_PLACE = "flex basis-[440px] mobile:block mobile:basis-auto";

/** The new 태스크 line's box, and that of what stands in its place: the placeholder, and what an archived 프로젝트 says. */
export const NEW_TASK_PLACE = "mb-[28px] h-[40px] shrink-0 rounded-lg border pointer-coarse:h-[44px]";

/** The `NewTaskInput` above a list, its plus over the boxes of the rows. */
export const NEW_TASK_LINE = `gap-[12px] pr-[10px] pl-[42px] text-[14px] mobile:pr-[12px] mobile:not-pointer-coarse:pl-[44px] pointer-coarse:gap-[19px] pointer-coarse:pl-[15px] ${NEW_TASK_PLACE}`;

export function Segments({
  tasks,
  total,
  chosen,
  onChoose,
}: {
  tasks: readonly Pick<Doc<"tasks">, "status">[];
  /** The number on 전체. */
  total: number;
  chosen: Segment;
  onChoose: (segment: Segment) => void;
}): ReactElement {
  return (
    <div className={SEGMENTS_PLACE}>
      <fieldset aria-label="상태" className={`min-w-auto ${SEGMENTS}`}>
        {segmentsFor(tasks, chosen).map(({ key, label }) => (
          <button
            key={key}
            type="button"
            aria-pressed={chosen === key}
            onClick={() => onChoose(key)}
            className={segmentLook(chosen === key)}
          >
            {label}
            {key === "all" && <span className="text-[12px] font-normal tabular-nums text-subtle">{total}</span>}
          </button>
        ))}
      </fieldset>
    </div>
  );
}

export const Count = ({ n }: { n: number }) => <span className="font-normal tabular-nums text-subtle">{n}</span>;

export function Group({
  title,
  actions,
  muted = false,
  children,
}: {
  title: ReactNode;
  /** What can be done to all of it, at the end of its title. */
  actions?: ReactNode;
  muted?: boolean;
  children: ReactNode;
}): ReactElement {
  return (
    <section className="mb-[28px]">
      <div className="mb-[8px] flex items-center justify-between">
        <h2 className={`flex items-center gap-[8px] text-[12px] font-semibold ${muted ? "text-subtle" : "text-muted"}`}>
          {title}
        </h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

/** A group whose rows are always shown. */
export function RowGroup({ label, count, children }: { label: string; count: number; children: ReactNode }): ReactElement {
  return (
    <Group
      title={
        <>
          {label}
          <Count n={count} />
        </>
      }
    >
      <ul aria-label={label} className="overflow-hidden rounded-xl border">
        {children}
      </ul>
    </Group>
  );
}

/** A group folded away under its title and count until asked for. */
export function FoldedGroup({
  label,
  count,
  open,
  onToggle,
  children,
}: {
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}): ReactElement {
  return (
    <Group
      muted={true}
      title={
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className={`-ml-[4px] flex pointer-coarse:h-[44px] items-center gap-[4px] rounded-sm px-[4px] hover:text-foreground ${FOCUS_RING}`}
        >
          <Icon name={open ? "chevronDown" : "chevronRight"} size={14} />
          {label}
          <Count n={count} />
        </button>
      }
    >
      {open ? (
        <ul aria-label={label} className="overflow-hidden rounded-xl border">
          {children}
        </ul>
      ) : null}
    </Group>
  );
}

const chipClass = (applied: boolean) =>
  `flex h-[30px] pointer-coarse:h-[44px] max-w-[220px] items-center gap-[6px] rounded-md border px-[10px] text-[13px] hover:bg-hover ${FOCUS_RING} ${
    applied ? "border-solid border-border-strong text-foreground" : "border-dashed border-border-strong text-muted"
  }`;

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
  /** An option's own `icon` goes beside it, and stands for the chip's while it is chosen. */
  options: { value: V; label: string; icon?: ReactElement }[];
  onChange: (value: V | undefined) => void;
}): ReactElement {
  const chosen = options.find((o) => o.value === value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={chosen ? `${name}: ${chosen.label}` : name}
        className={chipClass(chosen !== undefined)}
      >
        {chosen?.icon ?? <Icon name={icon} size={14} className="text-subtle" />}
        <span className="truncate">{chosen === undefined ? name : chosen.label}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuRadioGroup value={value ?? null} onValueChange={(v: V) => onChange(v)}>
          {options.map((o) => (
            <DropdownMenuRadioItem key={o.value} value={o.value}>
              {o.icon}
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

const BLOCKER_OPTIONS: { value: BlockerFilter; label: string }[] = [
  { value: "blocked", label: "막힘" },
  { value: "ready", label: "시작 가능" },
];

export function BlockerChip({
  value,
  onChange,
}: {
  value: BlockerFilter | undefined;
  onChange: (value: BlockerFilter | undefined) => void;
}): ReactElement {
  return <FilterChip icon="workflow" name="선행 작업" value={value} options={BLOCKER_OPTIONS} onChange={onChange} />;
}
