/**
 * The 노트 screen's right panel (issue #45, DESIGN.md 「Components › 우측
 * 패널」): this 노트's 태스크, backlinks, and outline stacked without tabs.
 *
 * Mounted only while the panel is open, so collapsing it ends its
 * subscription and its watch on the editor. Checking a 태스크 here, or
 * setting its status from its row's menu (issue #69), changes the 태스크;
 * the 노트's checkbox follows, as it does for a toggle in the 태스크 목록
 * (ADR-0012).
 */
import type { ReactElement, ReactNode } from "react";
import { useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { useSendTask } from "../drafts/DraftsProvider";
import { Icon } from "../layout/icons";
import { COUNT, FOCUS_RING, ICON_BUTTON_SM } from "../layout/ui";
import { StatusRadioItems, useSetTaskStatus } from "../tasks/StatusMenu";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../ui/dropdown-menu";
import { BacklinkList, useBacklinks } from "./Backlinks";
import { scrollToHeading, useEditorOutline } from "./editor-headings";

type PanelTask = NonNullable<FunctionReturnType<typeof api.tasks.forNote>>[number];

export function NotePanel({ noteId }: { noteId: Id<"notes"> }): ReactElement | null {
  const tasks = useQuery(api.tasks.forNote, { noteId });
  const backlinks = useBacklinks(noteId);
  if (tasks === null || backlinks === null) return null;
  return (
    <div className="flex flex-col gap-[28px] text-[13px] leading-normal">
      <NoteTasks tasks={tasks} />
      <Section title="백링크" count={backlinks?.links.length}>
        {backlinks && <BacklinkList backlinks={backlinks} />}
      </Section>
      <Outline />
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
          <span className={`${COUNT} font-medium`}>{count}</span>
        )}
      </h2>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-subtle">{children}</p>;

function NoteTasks({ tasks }: { tasks: PanelTask[] | undefined }): ReactElement {
  const sendTask = useSendTask();
  const setTaskStatus = useSetTaskStatus();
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
          {left.map((task) => {
            const statusItems = (
              <StatusRadioItems status={task.status} onChange={(status) => setTaskStatus(task._id, status)} />
            );
            return (
              <li key={task._id}>
                <ContextMenu>
                  <ContextMenuTrigger className="group flex items-center gap-[4px] py-[1px]">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={false}
                      aria-label={task.title}
                      title="완료로 표시"
                      onClick={() => void sendTask(task._id, { done: true }).catch(() => {})}
                      className={`group/box grid size-[20px] shrink-0 place-items-center rounded-sm ${FOCUS_RING}`}
                    >
                      <span
                        aria-hidden="true"
                        className={`grid size-[12px] place-items-center rounded-xs border-[1.5px] bg-canvas group-hover/box:border-accent ${
                          task.status === "in_progress" ? "border-accent" : "border-border-strong"
                        }`}
                      >
                        {task.status === "in_progress" && (
                          <span className="size-[50%] rounded-2xs bg-accent" />
                        )}
                      </span>
                    </button>
                    <span className="min-w-0 flex-1 truncate text-foreground">{task.title}</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        aria-label={`${task.title} 메뉴`}
                        className={`${ICON_BUTTON_SM} opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 mobile:opacity-100`}
                      >
                        <Icon name="more" size={14} />
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">{statusItems}</DropdownMenuContent>
                    </DropdownMenu>
                  </ContextMenuTrigger>
                  <ContextMenuContent>{statusItems}</ContextMenuContent>
                </ContextMenu>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}

const BarPart = ({ count, className }: { count: number; className: string }) =>
  count === 0 ? null : <span className={`rounded-2xs ${className}`} style={{ flex: count }} />;

function Outline(): ReactElement {
  const { headings, current } = useEditorOutline();
  return (
    <Section title="아웃라인">
      {headings.length === 0 ? (
        <Empty>소제목(h2·h3)이 없습니다</Empty>
      ) : (
        <ol aria-label="아웃라인">
          {headings.map((heading, index) => {
            const isCurrent = index === current;
            return (
              <li key={index}>
                <button
                  type="button"
                  aria-current={isCurrent ? "location" : undefined}
                  onClick={() => scrollToHeading(index)}
                  className={`block w-full truncate rounded-sm py-[3px] pr-[8px] text-left hover:bg-hover ${
                    heading.level === 3 ? "pl-[22px]" : "pl-[8px]"
                  } ${isCurrent ? "bg-selected font-semibold text-foreground" : "text-muted"} ${FOCUS_RING}`}
                >
                  {heading.text || <span className="text-subtle">제목 없음</span>}
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </Section>
  );
}
