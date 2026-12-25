import type { ReactElement } from "react";
import { BUTTON } from "../layout/ui.ts";
import type { NoteExportState } from "./use-note-export.ts";

/** How an export went, where the 사용자 has something to know or do. */
export function NoteExportNotice({ state, className }: { state: NoteExportState; className: string }): ReactElement | null {
  switch (state.kind) {
    case "idle":
    case "exporting":
      return null;
    case "failed":
      return (
        <p role="alert" className={`text-danger ${className}`}>
          노트를 내보내지 못했습니다. 연결을 확인한 뒤 다시 해 주세요.
        </p>
      );
    case "unreachable":
      return (
        <p role="alert" className={`text-danger ${className}`}>
          연결이 없어 이 노트를 내보내지 못했습니다. 연결되면 다시 해 주세요.
        </p>
      );
    case "ready":
      return (
        <div role="status" className={`flex flex-wrap items-center gap-[8px] ${className}`}>
          <span>파일을 만들었습니다.</span>
          <button type="button" className={BUTTON} onClick={state.save}>
            저장하기
          </button>
        </div>
      );
  }
}
