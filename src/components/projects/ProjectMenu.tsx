/**
 * What can be done to a 프로젝트 (ADR-0022), from its row in the list and
 * from its page: rename, color, 보관, delete.
 */

import { useMutation } from "convex/react";
import { type ReactElement, type ReactNode, useId, useState } from "react";
import { useEditLock } from "~/lib/connection.tsx";
import { noop } from "~/lib/noop.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { lostOnReload } from "~/lib/reload.ts";
import { api } from "../../../convex/_generated/api.js";
import type { Id } from "../../../convex/_generated/dataModel.js";
import { PROJECT_NOTE_LIMIT, PROJECT_TASK_LIMIT } from "../../../convex/limits.ts";
import { PROJECT_COLORS, type ProjectColor } from "../../../convex/projectColors.ts";
import type { Placement } from "../../../convex/projects.ts";
import { FavoriteItem } from "../favorites/FavoriteItem.tsx";
import { Icon } from "../layout/icons.tsx";
import { Bar, Loading } from "../layout/loading.tsx";
import { BUTTON, DANGER_BUTTON, FOCUS_RING } from "../layout/ui.ts";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "../ui/alert-dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu.tsx";
import { nameProblem } from "./names.ts";
import { COLOR_LABEL, ProjectIcon } from "./ProjectIcon.tsx";
import { useProjectOf } from "./use-project-of.ts";

export interface MenuProject {
  _id: Id<"projects">;
  name: string;
  archived: boolean;
}

export function ProjectMenu({
  project,
  triggerClassName,
  onRemoved,
}: {
  project: MenuProject;
  triggerClassName: string;
  /** After the 프로젝트 is gone, for a screen that showed only it. */
  onRemoved?: () => void;
}): ReactElement {
  const setArchived = useMutation(api.projects.setArchived);
  const color = useProjectOf()(project._id)?.color;
  const setColor = useMutation(api.projects.setColor);
  const [asking, setAsking] = useState<"rename" | "remove" | null>(null);
  const done = () => setAsking(null);
  const lock = useEditLock();

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label={`${project.name} 메뉴`} {...lock} className={triggerClassName}>
          <Icon name="more" size={14} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={() => setAsking("rename")}>
            <Icon name="pencil" size={14} className="text-muted" />
            이름 바꾸기
          </DropdownMenuItem>
          <DropdownMenuSub>
            <DropdownMenuSubTrigger>
              <ProjectIcon color={color} />색
            </DropdownMenuSubTrigger>
            <DropdownMenuContent side="inline-end" alignOffset={-6} className="min-w-[128px]">
              <DropdownMenuRadioGroup
                value={color ?? null}
                onValueChange={(next: ProjectColor | null) =>
                  void setColor({ projectId: project._id, color: next }).catch(noop)
                }
              >
                <DropdownMenuRadioItem value={null}>
                  <ProjectIcon color={undefined} />색 없음
                </DropdownMenuRadioItem>
                {PROJECT_COLORS.map((option) => (
                  <DropdownMenuRadioItem key={option} value={option}>
                    <ProjectIcon color={option} />
                    {COLOR_LABEL[option]}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenuSub>
          {!project.archived && <FavoriteItem target={{ kind: "project", id: project._id, name: project.name }} />}
          <DropdownMenuItem
            onClick={() => void setArchived({ projectId: project._id, archived: !project.archived }).catch(noop)}
          >
            <Icon name="archive" size={14} className="text-muted" />
            {project.archived ? "보관 해제" : "보관"}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => setAsking("remove")} className="text-danger">
            <Icon name="trash" size={14} />
            지우기
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={asking !== null} onOpenChange={(open) => !open && done()}>
        <AlertDialogContent>
          {asking === "rename" && <RenameForm project={project} onDone={done} />}
          {asking === "remove" && (
            <RemoveForm
              project={project}
              onDone={() => {
                done();
                onRemoved?.();
              }}
            />
          )}
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function RenameForm({ project, onDone }: { project: MenuProject; onDone: () => void }): ReactElement {
  const projects = useQuery(api.projects.list, {});
  const rename = useMutation(api.projects.rename);
  const [name, setName] = useState(project.name);
  const [failed, setFailed] = useState(false);
  const next = name.trim();
  const problem = nameProblem(
    next,
    (projects ?? []).filter((other) => other._id !== project._id),
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (next === "" || problem !== null) {
          return;
        }
        void rename({ projectId: project._id, name: next }).then(onDone, () => setFailed(true));
      }}
    >
      <AlertDialogTitle>프로젝트 이름 바꾸기</AlertDialogTitle>
      <input
        aria-label="프로젝트 이름"
        // biome-ignore lint/a11y/noAutofocus: The 사용자 has just asked to rename it.
        autoFocus={true}
        {...lostOnReload(project.name)}
        onFocus={(e) => e.currentTarget.select()}
        value={name}
        aria-invalid={problem !== null}
        onChange={(e) => {
          setName(e.target.value);
          setFailed(false);
        }}
        className={`mt-[12px] h-[30px] pointer-coarse:h-[44px] w-full rounded-md border border-border-strong bg-canvas px-[10px] text-[14px] ${FOCUS_RING}`}
      />
      {(problem !== null || failed) && (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          {problem ?? "이름을 바꾸지 못했습니다. 다시 해 보세요."}
        </p>
      )}
      <AlertDialogDescription>
        에이전트(MCP)는 태스크를 「{project.name}#번호」로 부릅니다. 이름을 바꾸면 옛 이름으로는 찾지 못하니, 에이전트 안내나
        문서에 적어 둔 이름도 함께 고쳐야 합니다. 태스크 번호는 그대로입니다.
      </AlertDialogDescription>
      <Buttons>
        <button
          type="submit"
          disabled={next === "" || next === project.name || problem !== null}
          className={`${BUTTON} font-semibold`}
        >
          이름 바꾸기
        </button>
      </Buttons>
    </form>
  );
}

/** Null while it is not all chosen. */
function placementOf(to: Placement["to"] | null, projectId: Id<"projects"> | undefined): Placement | null {
  if (to === "project") {
    return projectId === undefined ? null : { to, projectId };
  }
  return to === null ? null : { to };
}

function whatIsLeft({ tooMany, tasks }: { tooMany: boolean; tasks: number }): string {
  if (tooMany) {
    return `하위 태스크와 휴지통에 있는 것까지 태스크가 ${PROJECT_TASK_LIMIT}개를 넘거나 노트가 ${PROJECT_NOTE_LIMIT}개를 넘어 한 번에 지울 수 없습니다. 다른 프로젝트로 옮겨 줄이거나 프로젝트를 보관하세요.`;
  }
  return tasks > 0
    ? `태스크 ${tasks}개가 남아 있습니다. 어떻게 할지 고르세요. 프로젝트를 지우는 것은 되돌릴 수 없습니다.`
    : "남은 태스크가 없습니다. 프로젝트를 지우는 것은 되돌릴 수 없습니다.";
}

function RemoveForm({ project, onDone }: { project: MenuProject; onDone: () => void }): ReactElement {
  const contents = useQuery(api.projects.contents, { projectId: project._id });
  const projects = useQuery(api.projects.list, {});
  const remove = useMutation(api.projects.remove);
  const [to, setTo] = useState<Placement["to"] | null>(null);
  const [targetId, setTargetId] = useState<Id<"projects"> | null>(null);
  const [failed, setFailed] = useState(false);
  const targets = (projects ?? []).filter((p) => p._id !== project._id && p.archivedAt === undefined);
  const target = targets.find((p) => p._id === targetId);

  const placement = placementOf(to, target?._id);
  const holds = contents !== undefined && contents !== null && contents.tasks > 0;
  const ready = contents !== undefined && contents !== null && !contents.tooMany && (!holds || placement !== null);

  return (
    <>
      <AlertDialogTitle>「{project.name}」 프로젝트를 지울까요?</AlertDialogTitle>
      <AlertDialogDescription render={<div />}>
        {contents ? (
          whatIsLeft(contents)
        ) : (
          <Loading>
            <RemoveShape />
          </Loading>
        )}
      </AlertDialogDescription>
      {contents?.tooMany === false && contents.stranded > 0 && (
        <p className="mt-[8px] text-[13px] text-muted">
          상위가 이미 휴지통에 있는 하위 태스크 {contents.stranded}개는 상위를 따라 휴지통으로 갑니다.
        </p>
      )}
      {contents?.tooMany === false && contents.notes > 0 && (
        <p className="mt-[8px] text-[13px] text-muted">
          노트 {contents.notes}개는 지워지지 않고{" "}
          {to === "project" ? "태스크와 함께 고른 프로젝트로 옮깁니다." : "프로젝트 없이 남습니다."}
        </p>
      )}
      {holds && !contents.tooMany && (
        <div role="radiogroup" aria-label="남은 태스크" className="mt-[12px] flex flex-col gap-[4px]">
          <Choice
            checked={to === "project"}
            onChoose={() => setTo("project")}
            disabled={targets.length === 0}
            label="다른 프로젝트로 옮기기"
            hint={targets.length === 0 ? "옮길 다른 프로젝트가 없습니다." : "옮긴 프로젝트에서 번호를 새로 받습니다."}
          />
          {to === "project" && (
            <DropdownMenu>
              <DropdownMenuTrigger
                aria-label="옮길 프로젝트"
                className={`mb-[4px] ml-[30px] flex h-[30px] pointer-coarse:h-[44px] items-center gap-[6px] rounded-md border border-border-strong px-[10px] text-[13px] hover:bg-hover ${FOCUS_RING}`}
              >
                <ProjectIcon color={target?.color} />
                <span className={`min-w-0 flex-1 truncate text-left ${target ? "" : "text-subtle"}`}>
                  {target?.name ?? "프로젝트 고르기"}
                </span>
                <Icon name="chevronDown" size={14} className="text-subtle" />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuRadioGroup value={targetId} onValueChange={(id: Id<"projects">) => setTargetId(id)}>
                  {targets.map((p) => (
                    <DropdownMenuRadioItem key={p._id} value={p._id}>
                      <ProjectIcon color={p.color} />
                      <span className="truncate">{p.name}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Choice
            checked={to === "none"}
            onChoose={() => setTo("none")}
            label="프로젝트 없이 두기"
            hint="태스크는 남고 번호는 없어집니다."
          />
          <Choice
            checked={to === "trash"}
            onChoose={() => setTo("trash")}
            label="함께 휴지통으로 보내기"
            hint={`${
              contents.followers > 0 ? `하위 태스크 ${contents.followers}개도 함께 갑니다. ` : ""
            }30일 안에 복원할 수 있지만 프로젝트와 번호는 돌아오지 않습니다.`}
          />
        </div>
      )}
      {failed ? (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          프로젝트를 지우지 못했습니다. 다시 해 보세요.
        </p>
      ) : null}
      <Buttons>
        <button
          type="button"
          disabled={!ready}
          onClick={() =>
            void remove({ projectId: project._id, placement: holds && placement ? placement : undefined }).then(onDone, () =>
              setFailed(true),
            )
          }
          className={DANGER_BUTTON}
        >
          프로젝트 지우기
        </button>
      </Buttons>
    </>
  );
}

/** Drawn for a 프로젝트 that still holds 태스크, the one there is most to ask of. */
function RemoveShape(): ReactElement {
  return (
    <>
      <div className="flex h-[42px] flex-col justify-around">
        <Bar className="w-full" />
        <Bar className="w-[56%]" />
      </div>
      <div className="mt-[12px] flex flex-col gap-[4px]">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex h-[53.5px] gap-[10px] px-[6px] py-[9px]">
            <Bar className="size-[14px]" />
            <div className="flex flex-1 flex-col gap-[10px]">
              <Bar className="w-[48%]" />
              <Bar className="w-[80%]" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Choice({
  checked,
  onChoose,
  label,
  hint,
  disabled = false,
}: {
  checked: boolean;
  onChoose: () => void;
  label: string;
  hint: string;
  disabled?: boolean;
}): ReactElement {
  const hintId = useId();
  return (
    <label className={`flex gap-[10px] rounded-md px-[6px] py-[6px] ${disabled ? "opacity-50" : "hover:bg-hover"}`}>
      <input
        type="radio"
        name="placement"
        aria-label={label}
        aria-describedby={hintId}
        checked={checked}
        disabled={disabled}
        onChange={onChoose}
        className={`mt-[3px] size-[14px] shrink-0 accent-accent ${FOCUS_RING}`}
      />
      <span className="min-w-0">
        <span className="block text-[14px]">{label}</span>
        <span id={hintId} className="block text-[12px] text-muted">
          {hint}
        </span>
      </span>
    </label>
  );
}

function Buttons({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="mt-[20px] flex justify-end gap-[8px]">
      <AlertDialogClose className={BUTTON}>취소</AlertDialogClose>
      {children}
    </div>
  );
}
