import type { ReactElement } from "react";
import { reload } from "~/lib/reload";
import { BUTTON } from "./ui";

/** In place of a screen that failed, or whose files are no longer on the server after a deployment. */
export function ScreenError(): ReactElement {
  return (
    <div role="alert" className="flex flex-col items-start gap-[12px] p-[20px] text-[14px]">
      <p>이 화면을 열지 못했습니다. 연결을 확인하고 다시 불러오세요.</p>
      <button type="button" onClick={reload} className={`${BUTTON} pointer-coarse:h-[44px]`}>
        다시 불러오기
      </button>
    </div>
  );
}
