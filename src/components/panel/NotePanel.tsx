/**
 * The 노트 screen's right panel (issue #45, DESIGN.md 「Components › 우측
 * 패널」): this 노트's 태스크, backlinks, and outline stacked without tabs.
 *
 * Mounted only while the panel is open, so collapsing it ends its
 * subscription. Checking a 태스크 here changes the 태스크; the 노트's
 * checkbox follows, as it does for a toggle in the 태스크 목록 (ADR-0012).
 */
import type { ReactElement, ReactNode } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Heading } from "../../../convex/notePanel";
import { useSendTask } from "../drafts/DraftsProvider";
import { FOCUS_RING } from "../layout/ui";
import { editorHeadings, useCurrentHeading } from "./editor-headings";

type Panel = NonNullable<FunctionReturnType<typeof api.notePanel.get>>;
type PanelTask = Panel["tasks"][number];

export function NotePanel({ noteId }: { noteId: Id<"notes"> }): ReactElement | null {
  const panel = useQuery(api.notePanel.get, { noteId });
  if (panel === null) return null;
  return (
    <div className="flex flex-col gap-[28px] text-[13px] leading-normal">
      <NoteTasks tasks={panel?.tasks} />
      <Section title="백링크">
        <Empty>백링크는 준비 중</Empty>
      </Section>
      <Outline outline={panel?.outline} />
    </div>
  );
}

function Section({
  title,
  count,
  children,
}: {
  title: string;
  count?: ReactNode;
  children: ReactNode;
}): ReactElement {
  return (
    <section aria-label={title} className="flex flex-col">
      <h2 className="mb-[10px] flex items-baseline gap-[6px] text-[12px] font-semibold text-subtle">
        {title}
        {count !== undefined && (
          <span className="font-medium text-muted tabular-nums">{count}</span>
        )}
      </h2>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-subtle">{children}</p>;

function NoteTasks({ tasks }: { tasks: PanelTask[] | undefined }): ReactElement {
  const sendTask = useSendTask();
  if (tasks === undefined) return <Section title="이 노트의 태스크">{null}</Section>;
  if (tasks.length === 0) {
    return (
      <Section title="이 노트의 태스크">
        <Empty>이 노트에는 태스크가 없습니다</Empty>
      </Section>
    );
  }

  const done = tasks.filter((t) => t.status === "done").length;
  const running = tasks.filter((t) => t.status === "in_progress").length;
  const left = tasks.filter((t) => t.status !== "done");
  return (
    <Section
      title="이 노트의 태스크"
      count={
        <>
          <b className="font-semibold">{done}</b>/{tasks.length}
        </>
      }
    >
      <div
        role="img"
        aria-label={`${tasks.length}개 중 ${done}개 완료, ${running}개 진행 중`}
        className="mb-[10px] flex h-[6px] gap-[2px]"
      >
        <BarPart count={done} className="bg-accent" />
        <BarPart count={running} className="bg-accent/45" />
        <BarPart count={tasks.length - done - running} className="bg-border" />
      </div>
      {left.length === 0 ? (
        <Empty>모두 완료했습니다</Empty>
      ) : (
        <ul aria-label="남은 태스크">
          {left.map((task) => (
            <li key={task._id} className="flex items-center gap-[4px] py-[1px]">
              <button
                type="button"
                role="checkbox"
                aria-checked={false}
                aria-label={task.title}
                title="완료로 표시"
                onClick={() => void sendTask(task._id, { done: true }).catch(() => {})}
                className={`group grid size-[20px] shrink-0 place-items-center rounded-sm ${FOCUS_RING}`}
              >
                <span
                  aria-hidden="true"
                  className={`grid size-[12px] place-items-center rounded-xs border-[1.5px] bg-canvas group-hover:border-accent ${
                    task.status === "in_progress" ? "border-accent" : "border-border-strong"
                  }`}
                >
                  {task.status === "in_progress" && (
                    <span className="size-[50%] rounded-2xs bg-accent" />
                  )}
                </span>
              </button>
              <span className="min-w-0 flex-1 truncate text-foreground">{task.title}</span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

const BarPart = ({ count, className }: { count: number; className: string }) =>
  count === 0 ? null : <span className={`rounded-2xs ${className}`} style={{ flex: count }} />;

function Outline({ outline }: { outline: Heading[] | undefined }): ReactElement {
  const current = useCurrentHeading(outline);
  return (
    <Section title="아웃라인">
      {outline === undefined ? null : outline.length === 0 ? (
        <Empty>소제목(h2·h3)이 없습니다</Empty>
      ) : (
        <ol aria-label="아웃라인">
          {outline.map((heading) => {
            const isCurrent = heading.index === current;
            return (
              <li key={heading.index}>
                <button
                  type="button"
                  aria-current={isCurrent ? "location" : undefined}
                  onClick={() => goTo(heading.index)}
                  className={`block w-full truncate rounded-sm py-[3px] pr-[8px] text-left hover:bg-hover ${
                    heading.level === 3 ? "pl-[22px]" : "pl-[8px]"
                  } ${isCurrent ? "bg-selected font-semibold text-foreground" : "text-muted"} ${FOCUS_RING}`}
                >
                  {heading.text}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}

function goTo(index: number): void {
  const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  editorHeadings()[index]?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
}
