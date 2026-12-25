/**
 * The menu over picked text (zk-note#45, DESIGN.md 「선택 메뉴」): bold and the
 * like, a link, a color and a 음영. The 노트 and the 태스크 상세 share it. A
 * mouse gets it above the text. A finger gets it at the foot of the screen,
 * over the on-screen keyboard, for the system's own menu shows by the text.
 * There it has the buttons for blocks as well (BlockBar.tsx).
 *
 * Pressing it leaves the cursor, and a phone's keyboard, in the editor. ⌘/ or
 * Alt+F10 moves into it, the arrows go along it, and Esc goes back.
 */

import { Toolbar } from "@base-ui/react/toolbar";
import type { Editor } from "@tiptap/core";
import { type KeyboardEvent, type ReactElement, type RefObject, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { type Format, type Formats, linkAddress, setLink, setTone, toggleFormat } from "~/lib/editor/format.ts";
import type { Tone } from "~/lib/editor/tones.ts";
import { lostOnReload } from "~/lib/reload.ts";
import { SHORTCUTS, shortcutLabel } from "~/lib/shortcuts.ts";
import { PROJECT_COLORS, type ProjectColor } from "../../../convex/projectColors.ts";
import { Icon, type IconName } from "../layout/icons.tsx";
import { scrollerOf } from "../layout/scroller.ts";
import { FOCUS_RING } from "../layout/ui.ts";
import { useMediaQuery } from "../layout/use-media-query.ts";
import { COLOR_LABEL } from "../projects/ProjectIcon.tsx";
import { Popover, PopoverContent } from "../ui/popover.tsx";
import { Tooltip, TooltipContent, TooltipTrigger } from "../ui/tooltip.tsx";
import { BlockButtons } from "./BlockBar.tsx";
import { TouchBar } from "./TouchBar.tsx";
import { usePicked } from "./use-picked.ts";

const FORMATS: readonly { format: Format; icon: IconName }[] = [
  { format: "bold", icon: "bold" },
  { format: "italic", icon: "italic" },
  { format: "underline", icon: "underline" },
  { format: "strike", icon: "strikethrough" },
  { format: "code", icon: "code" },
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
  if (!(editor && picked)) {
    return null;
  }
  const buttons = <Buttons editor={editor} picked={picked} menu={menu} />;
  if (isTouch) {
    return (
      <TouchBar editor={editor} leastWidth={360} className="mx-auto max-w-[420px]">
        {buttons}
        <div className="border-t">
          <BlockButtons editor={editor} />
        </div>
      </TouchBar>
    );
  }
  return (
    <Popover open={true}>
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
    if (isByKey) {
      menu.current?.querySelector<HTMLElement>(`[data-swatches="${tone}"]:not([hidden]) button`)?.focus();
    }
  };
  const backToText = () => editor.view.focus();

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== "Escape") {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (panel === null) {
      return backToText();
    }
    menu.current?.querySelector<HTMLElement>(`[data-panel="${panel}"]`)?.focus();
    setPanel(null);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: nothing to press itself; it hears what comes up from the toolbar's buttons and fields.
    // biome-ignore lint/a11y/noNoninteractiveElementInteractions: The same.
    <div
      ref={menu}
      // Before the tooltip of the button the keyboard is on, which would take the Esc for itself.
      onKeyDownCapture={onKeyDown}
      // The editor keeps the keyboard and what is picked in it.
      onMouseDown={(event) => event.target instanceof HTMLInputElement || event.preventDefault()}
    >
      <Toolbar.Root aria-label="글 모양" className={ROW}>
        {FORMATS.map(({ format, icon }) => (
          <MenuButton
            key={format}
            name={SHORTCUTS[format].name}
            shortcut={shortcutLabel(format)}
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
        {shortcut ? <kbd className="ml-[8px] font-mono text-[11px] text-subtle">{shortcut}</kbd> : null}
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
        if (address === null) {
          setIsWrong(true);
        } else {
          onDone(address);
        }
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
          // biome-ignore lint/a11y/noAutofocus: the 사용자 has just opened the form to write in it.
          autoFocus={true}
          {...lostOnReload(href ?? "")}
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
      {isWrong ? (
        <p role="alert" className="px-[8px] pt-[2px] pb-[4px] text-[12px] text-danger">
          웹, 메일, 전화 주소만 넣을 수 있습니다.
        </p>
      ) : null}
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
