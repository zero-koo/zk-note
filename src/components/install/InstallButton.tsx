import { type ReactElement, useState } from "react";
import { Icon } from "~/components/layout/icons.tsx";
import { BUTTON } from "~/components/layout/ui.ts";
import { Dialog, DialogContent, DialogTitle } from "~/components/ui/dialog.tsx";
import { useInstallWay } from "~/lib/install.ts";
import { usePlatform } from "~/lib/platform/index.tsx";

const STEPS = {
  ios: [
    "브라우저의 공유 버튼(네모에서 화살표가 위로 나온 모양)을 누릅니다. 보이지 않으면 ⋯ 메뉴 안에 있습니다.",
    "목록을 내려 「홈 화면에 추가」를 누릅니다.",
    "「웹 앱으로 열기」가 켜진 채로 「추가」를 누릅니다.",
    "홈 화면의 아이콘으로 열고 로그인합니다. 브라우저에서 로그인했어도 한 번 더 해야 합니다.",
  ],
  android: [
    "브라우저의 메뉴(⋮ 또는 ≡)를 엽니다.",
    "「앱 설치」나 「홈 화면에 추가」를 누릅니다. 없으면 Chrome 에서 이 페이지를 열어 다시 해 보세요.",
    "홈 화면의 아이콘으로 엽니다.",
  ],
};

/** Installs the app, or shows how to. Nothing in the installed app, the desktop app, and browsers with no way to. */
export function InstallButton({ className }: { className: string }): ReactElement | null {
  const { isInstallable } = usePlatform();
  const way = useInstallWay();
  const [guide, setGuide] = useState<"ios" | "android" | null>(null);
  if (!isInstallable) {
    return null;
  }

  return (
    <>
      {way !== null && (
        <button
          type="button"
          onClick={() => (way.kind === "prompt" ? void way.show() : setGuide(way.kind))}
          className={className}
        >
          <Icon name="download" className="text-subtle" />앱 설치
        </button>
      )}
      <Dialog open={guide !== null} onOpenChange={(open) => !open && setGuide(null)}>
        <DialogContent className="max-w-[min(400px,calc(100%-32px))] p-[20px]">
          <DialogTitle className="leading-[1.4]">홈 화면에 설치하기</DialogTitle>
          <ol className="mt-[12px] flex list-decimal flex-col gap-[8px] pl-[1.5em] text-[14px] leading-[1.6]">
            {guide !== null && STEPS[guide].map((step) => <li key={step}>{step}</li>)}
          </ol>
          <div className="mt-[20px] flex justify-end">
            <button type="button" onClick={() => setGuide(null)} className={`${BUTTON} pointer-coarse:h-[44px]`}>
              닫기
            </button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
