import { type ReactElement, useState } from "react";
import { isSafeToReload, reload } from "~/lib/reload.ts";
import { BUTTON } from "./ui.ts";

/** In place of a screen that failed, or whose files are no longer on the server after a deployment. */
export function ScreenError(): ReactElement {
  const [wouldLose, setWouldLose] = useState(false);
  const press = async () => {
    if (wouldLose || (await isSafeToReload())) {
      reload();
    } else {
      setWouldLose(true);
    }
  };
  return (
    <div role="alert" className="flex flex-col items-start gap-[12px] p-[20px] text-[14px]">
      <p>
        {wouldLose
          ? "아직 저장하지 못했거나 쓰다 만 글이 있습니다. 지금 다시 불러오면 사라집니다."
          : "이 화면을 열지 못했습니다. 연결을 확인하고 다시 불러오세요."}
      </p>
      <button type="button" onClick={() => void press()} className={`${BUTTON} pointer-coarse:h-[44px]`}>
        {wouldLose ? "버리고 다시 불러오기" : "다시 불러오기"}
      </button>
    </div>
  );
}
