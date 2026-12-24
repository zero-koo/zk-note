/**
 * The menu over picked text (zk-note#45, DESIGN.md 「선택 메뉴」): bold and the
 * like, a link, a color and a 음영. The 노트 and the 태스크 상세 share it. A
 * mouse gets it above the text. A finger gets it at the foot of the screen,
 * over the on-screen keyboard, for the system's own menu shows by the text.
 *
 * Pressing it leaves the cursor, and a phone's keyboard, in the editor. ⌘/ or
 * Alt+F10 moves into it, the arrows go along it, and Esc goes back.
 */

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactElement,
  type RefObject,
} from "react";
import { createPortal, flushSync } from "react-dom";
import type { Editor } from "@tiptap/core";
import { Toolbar } from "@base-ui/react/toolbar";
import { PROJECT_COLORS, type ProjectColor } from "../../../convex/projectColors";
import { IS_APPLE } from "~/lib/keyboard";
import { linkAddress, setLink, setTone, toggleFormat, type Format, type Formats } from "~/lib/editor/format";
import type { Tone } from "~/lib/editor/tones";
import { LOST_ON_RELOAD } from "~/lib/reload";
import { Icon, type IconName } from "../layout/icons";
import { scrollerOf } from "../layout/scroller";
import { FOCUS_RING } from "../layout/ui";
import { useMediaQuery } from "../layout/use-media-query";
import { COLOR_LABEL } from "../projects/ProjectIcon";
import { Popover, PopoverContent } from "../ui/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip";
import { usePicked } from "./use-picked";

const FORMATS: readonly { format: Format; name: string; icon: IconName; apple: string; other: string }[] = [
  { format: "bold", name: "굵게", icon: "bold", apple: "⌘B", other: "Ctrl+B" },
  { format: "italic", name: "기울임", icon: "italic", apple: "⌘I", other: "Ctrl+I" },
  { format: "underline", name: "밑줄", icon: "underline", apple: "⌘U", other: "Ctrl+U" },
  { format: "strike", name: "취소선", icon: "strikethrough", apple: "⌘⇧S", other: "Ctrl+Shift+S" },
  { format: "code", name: "인라인 코드", icon: "code", apple: "⌘E", other: "Ctrl+E" },
];

const TONES: readonly { tone: Tone; name: string; none: string; icon: IconName }[] = [
  { tone: "color", name: "글자 색", none: "기본 색", icon: "baseline" },
  { tone: "highlight", name: "음영", none: "음영 없음", icon: "highlighter" },
];

/** What is open under the buttons. */
type Panel = Tone | "link";

export function SelectionMenu({ editor }: { editor: Editor | null }): ReactElement | null {
  const menu = useRef<HTMLDivElement>(null);
  const picked = usePicked(editor, menu);
  const isTouch = useMediaQuery("(pointer: coarse)");
  if (!editor || !picked) return null;
  const buttons = <Buttons editor={editor} picked={picked} menu={menu} />;
  if (isTouch) return <TouchBar editor={editor}>{buttons}</TouchBar>;
  return (
    <Popover open>
      <PopoverContent
        anchor={{ getBoundingClientRect: () => pickedRect(editor), contextElement: editor.view.dom }}
        side="top"
        align="start"
        sideOffset={8}
        initialFocus={false}
        finalFocus={false}
        aria-label="글 모양"
        className="w-auto p-[4px] in-data-anchor-hidden:invisible"
      >
        {buttons}
      </PopoverContent>
    </Popover>
  );
}

function Buttons({
  editor,
  picked,
  menu,
}: {
  editor: Editor;
  picked: Formats;
  menu: RefObject<HTMLDivElement | null>;
}): ReactElement {
  const [panel, setPanel] = useState<Panel | null>(null);
  const toggle = (next: Panel) => setPanel(panel === next ? null : next);
  const toggleSwatches = (tone: Tone) => {
    const isByKey = menu.current?.contains(document.activeElement) === true;
    // Shown at once, so that the keyboard goes in before the next key is pressed.
    flushSync(() => toggle(tone));
    if (isByKey) menu.current?.querySelector<HTMLElement>(`[data-swatches="${tone}"]:not([hidden]) button`)?.focus();
  };
  const backToText = () => editor.view.focus();

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    if (panel === null) return backToText();
    menu.current?.querySelector<HTMLElement>(`[data-panel="${panel}"]`)?.focus();
    setPanel(null);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: nothing to press itself; it hears what comes up from the toolbar's buttons and fields.
    <div
      ref={menu}
      // Before the tooltip of the button the keyboard is on, which would take the Esc for itself.
      onKeyDownCapture={onKeyDown}
      // The editor keeps the keyboard and what is picked in it.
      onMouseDown={(event) => event.target instanceof HTMLInputElement || event.preventDefault()}
    >
      <Toolbar.Root aria-label="글 모양" className={ROW}>
        {FORMATS.map(({ format, name, icon, apple, other }) => (
          <MenuButton
            key={format}
            name={name}
            shortcut={IS_APPLE ? apple : other}
            isOn={picked.on.has(format)}
            disabled={picked.isCode && format !== "code"}
            onClick={() => toggleFormat(editor, format)}
          >
            <Icon name={icon} />
          </MenuButton>
        ))}
        <MenuButton
          name="링크"
          isOn={picked.isLinked}
          disabled={picked.isCode}
          panel="link"
          isOpen={panel === "link"}
          onClick={() => toggle("link")}
        >
          <Icon name="link" />
        </MenuButton>
        {TONES.map(({ tone, name, icon }) => (
          <MenuButton
            key={tone}
            name={name}
            isOn={picked.tones[tone] !== null}
            disabled={picked.isCode}
            panel={tone}
            isOpen={panel === tone}
            onClick={() => toggleSwatches(tone)}
          >
            <span {...{ [`data-${tone}`]: picked.tones[tone] ?? undefined }} className="rounded-sm p-[2px]">
              <Icon name={icon} />
            </span>
          </MenuButton>
        ))}
      </Toolbar.Root>
      {panel === "link" && !picked.isCode && (
        <LinkForm
          href={picked.href}
          onDone={(href) => {
            setLink(editor, href);
            setPanel(null);
            backToText();
          }}
        />
      )}
      {TONES.map(({ tone, name, none }) => (
        <Swatches
          key={tone}
          tone={tone}
          name={name}
          none={none}
          isShown={panel === tone && !picked.isCode}
          value={picked.tones[tone]}
          onChoose={(next) => setTone(editor, tone, next)}
        />
      ))}
    </div>
  );
}

const ROW = "flex gap-[2px] pointer-coarse:gap-0";

const BUTTON = `flex h-[28px] min-w-[28px] items-center justify-center rounded-md text-foreground hover:bg-hover aria-pressed:bg-selected data-disabled:opacity-50 data-disabled:hover:bg-transparent pointer-coarse:h-[44px] pointer-coarse:min-w-0 pointer-coarse:flex-1 ${FOCUS_RING} focus-visible:-outline-offset-2`;

function MenuButton({
  name,
  shortcut,
  isOn,
  disabled = false,
  panel,
  isOpen,
  onClick,
  children,
}: {
  name: string;
  shortcut?: string;
  isOn: boolean;
  disabled?: boolean;
  /** What it opens, if anything. */
  panel?: Panel;
  isOpen?: boolean;
  onClick: () => void;
  children: ReactElement;
}): ReactElement {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Toolbar.Button
            aria-label={name}
            aria-pressed={isOn}
            aria-expanded={isOpen}
            data-panel={panel}
            disabled={disabled}
            onClick={onClick}
            className={BUTTON}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent>
        {name}
        {shortcut && <kbd className="ml-[8px] font-mono text-[11px] text-subtle">{shortcut}</kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

function Swatches({
  tone,
  name,
  none,
  isShown,
  value,
  onChoose,
}: {
  tone: Tone;
  name: string;
  none: string;
  /** Hidden it is there still: a toolbar just made does not know its buttons yet, and an arrow key goes nowhere. */
  isShown: boolean;
  value: string | null;
  onChoose: (next: ProjectColor | null) => void;
}): ReactElement {
  return (
    <Toolbar.Root data-swatches={tone} hidden={!isShown} aria-label={name} className={`${ROW} mt-[4px] border-t pt-[4px]`}>
      {[null, ...PROJECT_COLORS].map((option) => (
        <MenuButton
          key={option}
          name={option === null ? none : COLOR_LABEL[option]}
          isOn={value === option}
          onClick={() => onChoose(option)}
        >
          <span
            {...{ [`data-${tone}`]: option ?? undefined }}
            className="flex size-[20px] items-center justify-center rounded-sm text-[13px] font-semibold"
          >
            가
          </span>
        </MenuButton>
      ))}
    </Toolbar.Root>
  );
}

function LinkForm({ href, onDone }: { href: string | null; onDone: (href: string | null) => void }): ReactElement {
  const [typed, setTyped] = useState(href ?? "");
  const [isWrong, setIsWrong] = useState(false);
  return (
    <form
      className="mt-[4px] border-t pt-[4px]"
      onSubmit={(event) => {
        event.preventDefault();
        const address = linkAddress(typed);
        if (address === null) setIsWrong(true);
        else onDone(address);
      }}
    >
      <div className="flex items-center gap-[2px]">
        <input
          aria-label="링크 주소"
          aria-invalid={isWrong}
          placeholder="https://"
          inputMode="url"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          {...LOST_ON_RELOAD}
          onFocus={(event) => event.currentTarget.select()}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value);
            setIsWrong(false);
          }}
          className="h-[28px] w-0 min-w-0 flex-1 bg-transparent px-[8px] text-[13px] outline-none pointer-coarse:h-[44px] pointer-coarse:text-[16px]"
        />
        <button type="submit" className={`${FORM_BUTTON} font-semibold`}>
          {href === null ? "넣기" : "바꾸기"}
        </button>
        {href !== null && (
          <button type="button" onClick={() => onDone(null)} className={FORM_BUTTON}>
            지우기
          </button>
        )}
      </div>
      {isWrong && (
        <p role="alert" className="px-[8px] pt-[2px] pb-[4px] text-[12px] text-danger">
          웹, 메일, 전화 주소만 넣을 수 있습니다.
        </p>
      )}
    </form>
  );
}

const FORM_BUTTON = `h-[28px] shrink-0 rounded-md px-[8px] text-[13px] hover:bg-hover pointer-coarse:h-[44px] pointer-coarse:px-[12px] ${FOCUS_RING} focus-visible:-outline-offset-2`;

/** Room for the menu above the text, under the top of what is on screen. */
const ROOM_ABOVE_PX = 48;

/** Where the picked text is. Picked from above the screen's top, it counts from there, for the menu to stay in sight. */
function pickedRect({ view }: Editor): DOMRect {
  const { from, to } = view.state.selection;
  const start = view.coordsAtPos(from, 1);
  const end = view.coordsAtPos(to, -1);
  const left = start.top === end.top || start.bottom > end.top ? start.left : Math.min(start.left, end.left);
  const top = Math.min(
    Math.max(start.top, (scrollerOf(view.dom) ?? document.documentElement).getBoundingClientRect().top + ROOM_ABOVE_PX),
    end.bottom,
  );
  return new DOMRect(left, top, 0, end.bottom - top);
}

function TouchBar({ editor, children }: { editor: Editor; children: ReactElement }): ReactElement {
  const bar = useRef<HTMLDivElement>(null);
  const keyboard = useKeyboardHeight();
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const sizes = new ResizeObserver(() => setHeight(bar.current!.offsetHeight));
    sizes.observe(bar.current!);
    return () => sizes.disconnect();
  }, []);

  // What was just picked is often right over the keyboard, where the bar comes. Asked again when either grows.
  useLayoutEffect(() => {
    const scroller = scrollerOf(editor.view.dom) ?? document.documentElement;
    const { paddingBottom } = scroller.style;
    const top = bar.current!.getBoundingClientRect().top - 8;
    const covered = Math.max(0, scroller.getBoundingClientRect().bottom - top);
    scroller.style.paddingBottom = `${parseFloat(getComputedStyle(scroller).paddingBottom) + covered}px`;
    const picked = editor.view.coordsAtPos(editor.state.selection.to, -1);
    if (picked.bottom > top && picked.top < window.innerHeight) scroller.scrollBy({ top: picked.bottom - top });
    return () => {
      scroller.style.paddingBottom = paddingBottom;
    };
  }, [editor, height, keyboard]);

  return createPortal(
    <div
      ref={bar}
      data-slot="selection-bar"
      style={{ "--keyboard": `${keyboard}px` } as CSSProperties}
      className="fixed inset-x-[2px] bottom-[calc(max(var(--keyboard),env(safe-area-inset-bottom))+8px)] z-50 mx-auto max-w-[420px] rounded-lg border border-border-strong bg-surface text-foreground shadow-popover mobile:bottom-[calc(max(var(--keyboard),var(--tabbar-height)+env(safe-area-inset-bottom))+8px)]"
    >
      {children}
    </div>,
    document.body,
  );
}

/** How much of the page the on-screen keyboard covers. iOS lays it over the page; on Android the page gets shorter instead. */
function useKeyboardHeight(): number {
  const [height, setHeight] = useState(coveredHeight);
  useEffect(() => {
    const { visualViewport } = window;
    if (!visualViewport) return;
    const measure = () => setHeight(coveredHeight());
    visualViewport.addEventListener("resize", measure);
    visualViewport.addEventListener("scroll", measure);
    return () => {
      visualViewport.removeEventListener("resize", measure);
      visualViewport.removeEventListener("scroll", measure);
    };
  }, []);
  return height;
}

function coveredHeight(): number {
  const { visualViewport, innerHeight } = window;
  return visualViewport ? Math.max(0, innerHeight - visualViewport.height - visualViewport.offsetTop) : 0;
}
