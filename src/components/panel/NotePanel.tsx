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

import type { FunctionReturnType } from "convex/server";
import type { ReactElement, ReactNode } from "react";
import { EditLock, useConnection, useOutboxLock } from "~/lib/connection.tsx";
import { useQueryResult } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { isClosed } from "../../../convex/taskStatus.ts";
import { useNewIds } from "../drafts/new-ids.ts";
import { useTaskEdits } from "../drafts/use-task-edits.ts";
import { Icon } from "../layout/icons.tsx";
import { Bar, barWidth, Loading } from "../layout/loading.tsx";
import { SaidAs } from "../layout/SaidAs.tsx";
import { COUNT, FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import { CheckButton, checkedOf, StatusBox, StatusRadioItems } from "../tasks/status-menu.tsx";
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from "../ui/context-menu.tsx";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "../ui/dropdown-menu.tsx";
import { eachPlace } from "../ui/each-place.tsx";
import { BacklinkList, useBacklinks } from "./Backlinks.tsx";
import { useEditorOutline } from "./editor-headings.ts";

type PanelTask = NonNullable<FunctionReturnType<typeof api.tasks.forNote>>[number];

export function NotePanel({ noteId }: { noteId: Id<"notes"> }): ReactElement | null {
  const { value: tasks, isFromDevice } = useQueryResult(api.tasks.forNote, { noteId });
  const backlinks = useBacklinks(noteId);
  const { isOffline } = useConnection();
  if (tasks === null || backlinks === null) {
    return null;
  }
  // Together, as the sections stack: one arriving would push those below it.
  if (!isOffline && (tasks === undefined || backlinks === undefined)) {
    return (
      <Loading>
        <PanelShape />
      </Loading>
    );
  }
  return (
    <div className="flex flex-col gap-[28px] text-[13px] leading-normal">
      <EditLock on={isFromDevice}>
        <NoteTasks tasks={tasks} />
      </EditLock>
      <Section title="백링크" count={backlinks?.links.length}>
        {backlinks && <BacklinkList backlinks={backlinks} />}
      </Section>
      <Outline />
    </div>
  );
}

function PanelShape(): ReactElement {
  return (
    <div className="flex flex-col gap-[28px]">
      {eachPlace([4, 2, 3], (rows, section) => (
        <div>
          <div className="mb-[10px] flex h-[18px] items-center">
            <Bar className="w-[72px]" />
          </div>
          {eachPlace({ length: rows }, (_, i) => (
            <div className="flex h-[24px] items-center pointer-coarse:h-[44px]">
              <Bar className={barWidth(section + i)} />
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function Section({ title, count, children }: { title: string; count?: ReactNode; children: ReactNode }): ReactElement {
  return (
    <section aria-label={title} className="flex flex-col">
      <h2 className="mb-[10px] flex items-baseline gap-[6px] text-[12px] font-semibold text-subtle">
        {title}
        {count !== undefined && <span className={`${COUNT} font-medium`}>{count}</span>}
      </h2>
      {children}
    </section>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="text-subtle">{children}</p>;

function NoteTasks({ tasks }: { tasks: PanelTask[] | undefined }): ReactElement {
  const { keyOf } = useNewIds();
  const taskEdits = useTaskEdits();
  const lock = useOutboxLock();
  if (tasks === undefined) {
    return <Section title="이 노트의 태스크">{null}</Section>;
  }
  if (tasks.length === 0) {
    return (
      <Section title="이 노트의 태스크">
        <Empty>이 노트에는 태스크가 없습니다</Empty>
      </Section>
    );
  }

  const done = tasks.filter((t) => isClosed(t.status)).length;
  // 리뷰 중 is still being worked on, as far as the bar can tell.
  const running = tasks.filter((t) => t.status === "in_progress" || t.status === "in_review").length;
  const left = tasks.filter((t) => !isClosed(t.status));
  return (
    <Section
      title="이 노트의 태스크"
      count={
        <SaidAs label={`${tasks.length}개 중 ${done}개 완료`}>
          <b className="font-semibold">{done}</b>/{tasks.length}
        </SaidAs>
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
              <StatusRadioItems status={task.status} onChange={(status) => taskEdits.setStatus(task, status)} />
            );
            return (
              <li key={keyOf(task._id)}>
                <ContextMenu>
                  <ContextMenuTrigger className="group flex items-center gap-[4px] py-[1px] pointer-coarse:h-[44px]">
                    <CheckButton
                      checked={checkedOf(task.status)}
                      label={task.title}
                      title="완료로 표시"
                      onPress={() => taskEdits.toggle(task)}
                      lock={lock}
                      className="size-[20px] shrink-0"
                    >
                      <StatusBox status={task.status} size="sm" />
                    </CheckButton>
                    <span className="min-w-0 flex-1 truncate text-foreground">{task.title}</span>
                    <DropdownMenu>
                      <DropdownMenuTrigger aria-label={`${task.title} 메뉴`} className={ROW_MENU_TRIGGER}>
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
  const { headings, current, goTo } = useEditorOutline();
  const largest = Math.min(...headings.map(({ level }) => level));
  return (
    <Section title="아웃라인">
      {headings.length === 0 ? (
        <Empty>본문에 제목이 없습니다</Empty>
      ) : (
        <ol aria-label="아웃라인">
          {headings.map((heading, index) => {
            const isCurrent = index === current;
            return (
              // biome-ignore lint/suspicious/noArrayIndexKey: A 제목 is known by its place alone: two may read the same.
              <li key={index}>
                <button
                  type="button"
                  aria-current={isCurrent ? "location" : undefined}
                  onClick={() => goTo(index)}
                  className={`block w-full truncate rounded-sm py-[3px] pointer-coarse:min-h-[44px] pr-[8px] text-left hover:bg-hover ${isCurrent ? "bg-selected font-semibold text-foreground" : "text-muted"} ${FOCUS_RING}`}
                  style={{ paddingLeft: `${(heading.level - largest) * 14 + 8}px` }}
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
