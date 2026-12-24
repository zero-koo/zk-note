/** 화면 설정: how the app looks on this device (src/lib/appearance.ts). A new setting for the whole app goes here. */
import { useId, useState, type ReactElement, type ReactNode } from "react";
import samples from "../../fonts/preview.json";
import {
  chooseFont,
  chooseLineHeight,
  chooseTextSize,
  chooseTheme,
  FONTS,
  fontsFor,
  LINE_HEIGHTS,
  TEXT_SIZES,
  THEMES,
  useAppearance,
  type FontUse,
} from "~/lib/appearance";
import { Icon } from "../layout/icons";
import { FOCUS_RING, SEGMENTS, segmentLook } from "../layout/ui";

export function AppearanceSettings(): ReactElement {
  const { theme, textSize, lineHeight } = useAppearance();
  return (
    <section aria-labelledby="appearance-title" className="mb-[48px]">
      <h2 id="appearance-title" className="text-[18px] font-semibold">
        화면
      </h2>
      <p className="mt-[6px] text-[13px] text-muted">이 기기에만 적용됩니다. 로그아웃해도 남습니다.</p>

      <Group title="앱 전체">
        <Steps title="테마" options={THEMES} chosen={theme} onChoose={chooseTheme} />
        <FontPicker use="text" title="글꼴" />
        <FontPicker use="code" title="코드 글꼴" />
      </Group>

      <Group title="노트와 태스크 상세">
        <Steps title="글자 크기" options={TEXT_SIZES} chosen={textSize} onChoose={chooseTextSize} />
        <Steps title="줄 간격" options={LINE_HEIGHTS} chosen={lineHeight} onChoose={chooseLineHeight} />
        <p
          data-testid="note-sample"
          className="border-t px-[12px] py-[12px] text-[calc(15px*var(--note-scale,1))] leading-[var(--note-line-height,1.7)]"
        >
          오늘 할 일을 적고 끝내면 지운다. 줄 간격은 이렇게 두 줄 넘게 이어지는 글에서 보인다. 글 속의{" "}
          <code className="rounded-sm bg-code-bg px-[0.35em] py-[0.1em] font-mono text-[0.86em] leading-none">
            let 합계 = 0
          </code>{" "}
          같은 코드는 코드 글꼴로 보인다. 크기와 간격을 바꾸면 이 글도 바뀐다.
        </p>
      </Group>
    </section>
  );
}

function Group({ title, children }: { title: string; children: ReactNode }): ReactElement {
  return (
    <>
      <h3 className="mt-[20px] text-[12px] font-semibold text-muted">{title}</h3>
      <div className="mt-[8px] overflow-hidden rounded-xl border *:first:border-t-0">{children}</div>
    </>
  );
}

/** One line saying which font is in use, that opens onto all there are: the screen stays as short however many come. */
function FontPicker({ use, title }: { use: FontUse; title: string }): ReactElement {
  const { fonts, downloads } = useAppearance();
  const [isOpen, setIsOpen] = useState(false);
  const listId = useId();
  const download = downloads[use];
  const isDownloading = download !== null && !download.hasFailed;
  const chosen = isDownloading ? download.font : fonts[use];
  return (
    <div className="border-t">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={listId}
        onClick={() => setIsOpen(!isOpen)}
        className={`flex h-[48px] w-full items-center gap-[8px] px-[12px] text-[14px] outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent`}
      >
        <span className="shrink-0">{title}</span>
        <span className="ml-auto min-w-0 truncate text-muted">{FONTS[chosen].label}</span>
        {isDownloading && (
          <span role="status" className="shrink-0 text-[12px] text-subtle">
            받는 중…
          </span>
        )}
        <Icon name="chevronDown" size={14} className={`shrink-0 text-subtle ${isOpen ? "rotate-180" : ""}`} />
      </button>
      {download?.hasFailed && (
        <p role="alert" className="px-[12px] pb-[12px] text-[13px] text-danger">
          「{FONTS[download.font].label}」 글꼴을 받지 못했습니다. 연결을 확인하고 다시 고르세요.
        </p>
      )}
      <div id={listId} role="radiogroup" aria-label={title} hidden={!isOpen} className="border-t bg-sidebar py-[4px]">
        {fontsFor(use).map((id) => {
          const { label, note, previewStack } = FONTS[id];
          return (
            <label
              key={id}
              className="flex min-h-[48px] cursor-pointer items-center gap-[10px] px-[12px] py-[6px] hover:bg-hover"
            >
              <input
                type="radio"
                name={`${use}-font`}
                checked={chosen === id}
                onChange={() => void chooseFont(id)}
                aria-label={label}
                aria-describedby={note && `${listId}-${id}`}
                className={`size-[14px] shrink-0 accent-accent ${FOCUS_RING}`}
              />
              <span className="flex min-w-0 flex-1 items-center gap-x-[12px] mobile:flex-col mobile:items-start">
                <span className="flex w-[160px] shrink-0 flex-col text-[14px] mobile:w-auto mobile:flex-row mobile:items-baseline mobile:gap-x-[8px]">
                  {label}
                  {note && (
                    <span id={`${listId}-${id}`} className="text-[12px] text-subtle">
                      {note}
                    </span>
                  )}
                </span>
                <span className="min-w-0 text-[15px] text-muted" style={{ fontFamily: previewStack }}>
                  {samples[use]}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function Steps<T extends string>({
  title,
  options,
  chosen,
  onChoose,
}: {
  title: string;
  options: Record<T, { label: string }>;
  chosen: T;
  onChoose: (option: T) => void;
}): ReactElement {
  return (
    <div className="flex min-h-[48px] items-center justify-between gap-[12px] border-t px-[12px] py-[6px]">
      <span className="shrink-0 text-[14px]">{title}</span>
      <div role="group" aria-label={title} className={SEGMENTS}>
        {(Object.keys(options) as T[]).map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={chosen === id}
            onClick={() => onChoose(id)}
            className={segmentLook(chosen === id)}
          >
            {options[id].label}
          </button>
        ))}
      </div>
    </div>
  );
}
