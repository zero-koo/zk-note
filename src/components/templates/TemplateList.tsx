/** Every 템플릿 (DESIGN.md 「템플릿」), oldest first, and a line that makes one. */

import { Link, useNavigate } from "@tanstack/react-router";
import { type ReactElement, useState } from "react";
import { EditLock, useEditLock } from "~/lib/connection.tsx";
import { TEMPLATE_LIMIT } from "../../../convex/limits.ts";
import { useUnsentText } from "../drafts/use-unsent-text.ts";
import { Icon } from "../layout/icons.tsx";
import { Loading, RowsShape } from "../layout/loading.tsx";
import { BUTTON, FOCUS_RING, ROW_MENU_TRIGGER } from "../layout/ui.ts";
import { TemplateMenu } from "./TemplateMenu.tsx";
import { useTemplates } from "./use-templates.ts";

export function TemplateList(): ReactElement {
  const { templates, isOld } = useTemplates();
  return (
    <EditLock on={isOld}>
      <header className="mb-[24px]">
        <h1 className="text-[32px] leading-[1.25] font-bold tracking-[-0.025em] mobile:text-[26px]">템플릿</h1>
        <p className="mt-[6px] text-[13px] text-muted">
          빈 노트에 넣을 모양을 만들어 둡니다. 하나를 데일리 노트에 쓰면 새 날의 노트가 그 모양으로 시작합니다.
        </p>
      </header>
      <NewTemplate isFull={(templates?.length ?? 0) >= TEMPLATE_LIMIT} />
      {templates === undefined && (
        <Loading>
          <RowsShape />
        </Loading>
      )}
      {templates?.length === 0 && (
        <p className="text-[14px] text-muted">아직 템플릿이 없습니다. 위에 이름을 적어 만드세요.</p>
      )}
      {templates !== undefined && templates.length > 0 && (
        <ul aria-label="템플릿" className="overflow-hidden rounded-xl border">
          {templates.map((template) => (
            <li
              key={template._id}
              className="group flex min-h-[40px] pointer-coarse:min-h-[44px] items-center gap-[12px] border-t px-[12px] first:border-t-0 hover:bg-hover/40"
            >
              <Link
                to="/templates/$templateId"
                params={{ templateId: template._id }}
                className={`touch-target flex min-w-0 items-center gap-[8px] rounded-sm text-[14px] hover:underline ${FOCUS_RING}`}
              >
                <Icon name="fileDashed" className="text-subtle" />
                <span className="truncate">{template.name}</span>
              </Link>
              {template.isForDaily ? (
                <span className="shrink-0 rounded-sm bg-code-bg px-[6px] py-[1px] text-[12px] text-muted">데일리 노트</span>
              ) : null}
              <span className="ml-auto flex">
                <TemplateMenu template={template} triggerClassName={ROW_MENU_TRIGGER} />
              </span>
            </li>
          ))}
        </ul>
      )}
    </EditLock>
  );
}

function NewTemplate({ isFull }: { isFull: boolean }): ReactElement {
  const { create } = useTemplates();
  const navigate = useNavigate();
  const { text: name, write: setName, sent } = useUnsentText("template");
  const [hasFailed, setHasFailed] = useState(false);
  const [isMaking, setIsMaking] = useState(false);
  const lock = useEditLock();

  const make = async () => {
    if (name.trim() === "" || isMaking || isFull) {
      return;
    }
    setIsMaking(true);
    setHasFailed(false);
    try {
      const templateId = await create(name);
      sent(name);
      void navigate({ to: "/templates/$templateId", params: { templateId } });
    } catch {
      setHasFailed(true);
    } finally {
      setIsMaking(false);
    }
  };

  return (
    <form
      aria-label="템플릿 만들기"
      className="mb-[24px]"
      onSubmit={(event) => {
        event.preventDefault();
        void make();
      }}
    >
      <div className="flex gap-[8px]">
        <input
          aria-label="새 템플릿 이름"
          placeholder="새 템플릿 이름 (예: 회의록)"
          value={name}
          onChange={(event) => setName(event.target.value)}
          {...lock}
          className={`h-[30px] pointer-coarse:h-[44px] min-w-0 flex-1 rounded-md border border-border-strong bg-transparent px-[10px] text-[14px] placeholder:text-subtle ${FOCUS_RING}`}
        />
        <button type="submit" disabled={name.trim() === "" || isMaking || isFull} {...lock} className={BUTTON}>
          만들기
        </button>
      </div>
      {isFull ? (
        <p className="mt-[8px] text-[13px] text-muted">템플릿은 {TEMPLATE_LIMIT}개까지 둡니다. 안 쓰는 것을 지우세요.</p>
      ) : null}
      {hasFailed ? (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          템플릿을 만들지 못했습니다. 다시 해 보세요.
        </p>
      ) : null}
    </form>
  );
}
