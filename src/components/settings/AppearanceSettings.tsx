/** 화면 설정: how the app looks on this device (src/lib/appearance.ts). A new setting for the whole app goes here. */
import type { ReactElement } from "react";
import { sample } from "../../fonts/preview.json";
import { chooseFont, chooseTextSize, FONTS, TEXT_SIZES, useAppearance, type FontId, type TextSize } from "~/lib/appearance";
import { FOCUS_RING, SEGMENTS, segmentLook } from "../layout/ui";

const keysOf = <T extends string>(of: Record<T, unknown>) => Object.keys(of) as T[];

export function AppearanceSettings(): ReactElement {
  const { font, textSize, download } = useAppearance();
  const isDownloading = download !== null && !download.hasFailed;
  const chosen = isDownloading ? download.font : font;
  return (
    <section aria-labelledby="appearance-title" className="mb-[48px]">
      <h2 id="appearance-title" className="text-[18px] font-semibold">
        화면
      </h2>
      <p className="mt-[6px] text-[13px] text-muted">이 기기에만 적용됩니다. 로그아웃해도 남습니다.</p>

      <h3 id="font-title" className="mt-[20px] text-[12px] font-semibold text-muted">
        글꼴
      </h3>
      <div role="radiogroup" aria-labelledby="font-title" className="mt-[8px] overflow-hidden rounded-xl border">
        {keysOf<FontId>(FONTS).map((id) => (
          <label
            key={id}
            className="flex min-h-[48px] cursor-pointer items-center gap-[10px] border-t px-[12px] py-[8px] first:border-t-0 hover:bg-hover"
          >
            <input
              type="radio"
              name="font"
              checked={chosen === id}
              onChange={() => void chooseFont(id)}
              aria-label={FONTS[id].label}
              className={`size-[14px] shrink-0 accent-accent ${FOCUS_RING}`}
            />
            <span className="flex min-w-0 flex-1 items-center gap-x-[12px] mobile:flex-col mobile:items-start">
              <span className="w-[150px] shrink-0 text-[14px]">{FONTS[id].label}</span>
              <span className="min-w-0 text-[15px] text-muted" style={{ fontFamily: FONTS[id].previewStack }}>
                {sample}
              </span>
            </span>
            {isDownloading && download.font === id && (
              <span role="status" className="shrink-0 text-[12px] text-subtle">
                받는 중…
              </span>
            )}
          </label>
        ))}
      </div>
      {download?.hasFailed && (
        <p role="alert" className="mt-[8px] text-[13px] text-danger">
          「{FONTS[download.font].label}」 글꼴을 받지 못했습니다. 연결을 확인하고 다시 고르세요.
        </p>
      )}

      <h3 id="text-size-title" className="mt-[24px] text-[12px] font-semibold text-muted">
        노트와 태스크 상세의 글자 크기
      </h3>
      <div role="group" aria-labelledby="text-size-title" className={`mt-[8px] w-fit ${SEGMENTS}`}>
        {keysOf<TextSize>(TEXT_SIZES).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={textSize === id}
            onClick={() => chooseTextSize(id)}
            className={segmentLook(textSize === id)}
          >
            {TEXT_SIZES[id].label}
          </button>
        ))}
      </div>
      <p className="mt-[12px] text-[calc(15px*var(--note-scale,1))] leading-[1.7]">{sample}</p>
    </section>
  );
}
