/** The way to the 템플릿 from 설정. */

import { Link } from "@tanstack/react-router";
import { type ReactElement, useId } from "react";
import { Icon } from "../layout/icons.tsx";
import { FOCUS_RING } from "../layout/ui.ts";

export function TemplateSettings(): ReactElement {
  const titleId = useId();
  return (
    <section aria-labelledby={titleId} className="mb-[48px]">
      <h2 id={titleId} className="text-[18px] font-semibold">
        노트 템플릿
      </h2>
      <p className="mt-[6px] text-[13px] text-muted">빈 노트에 넣을 모양과, 새 데일리 노트가 시작할 모양을 만들어 둡니다.</p>
      <Link
        to="/templates"
        className={`mt-[20px] flex h-[48px] items-center gap-[8px] rounded-xl border px-[12px] text-[14px] hover:bg-hover ${FOCUS_RING}`}
      >
        템플릿 관리
        <Icon name="chevronRight" size={14} className="ml-auto text-subtle" />
      </Link>
    </section>
  );
}
