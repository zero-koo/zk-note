/**
 * Class strings shared by the shell's rows and buttons, so hover · selected ·
 * focus look the same everywhere (DESIGN.md 「Components › 사이드바」).
 */

export const FOCUS_RING =
  "outline-hidden focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-accent";

/** FOCUS_RING for a box whose focusable part is an input inside it. */
export const FOCUS_WITHIN_RING =
  "outline-hidden focus-within:outline-2 focus-within:outline-solid focus-within:outline-offset-2 focus-within:outline-accent";

export const ROW = `flex h-[28px] pointer-coarse:h-[44px] items-center gap-[8px] rounded-md px-[8px] whitespace-nowrap text-foreground hover:bg-hover ${FOCUS_RING}`;

/** The left padding of a ROW: 깊이마다 14px (DESIGN.md 「사이드바 · 노트 목록」). */
export const indent = (depth: number): string => `${depth * 14 + 8}px`;

export const ROW_SELECTED = "bg-selected font-semibold";

export const ICON_BUTTON = `touch-target inline-flex size-[28px] shrink-0 items-center justify-center rounded-md text-muted hover:bg-hover hover:text-foreground ${FOCUS_RING}`;

export const ICON_BUTTON_SM = `touch-target inline-flex size-[22px] shrink-0 items-center justify-center rounded-md text-subtle hover:bg-hover hover:text-foreground ${FOCUS_RING}`;

/** A bordered button in a form or dialog. */
export const BUTTON = `h-[30px] pointer-coarse:h-[44px] shrink-0 rounded-md border border-border-strong px-[12px] text-[13px] hover:bg-hover not-data-locked:disabled:opacity-50 ${FOCUS_RING}`;

/** BUTTON for what deletes. */
export const DANGER_BUTTON = `h-[30px] pointer-coarse:h-[44px] shrink-0 rounded-md border border-danger px-[12px] text-[13px] font-semibold text-danger hover:bg-hover not-data-locked:disabled:opacity-50 ${FOCUS_RING}`;

/** The keys of a shortcut, in a `<kbd>`. */
export const KEYS = "rounded border border-border-strong bg-canvas px-[6px] font-sans text-[12px] leading-[20px] text-muted";

/** The box around a row of segments, one of which is chosen. */
export const SEGMENTS = "flex rounded-lg bg-sidebar p-[3px] mobile:overflow-x-auto";

export const segmentLook = (isChosen: boolean) =>
  `flex h-[28px] pointer-coarse:h-[44px] pointer-coarse:min-w-[44px] items-center justify-center gap-[6px] whitespace-nowrap rounded-md px-[12px] text-[13px] mobile:grow mobile:shrink-0 mobile:px-[8px] ${FOCUS_RING} ${
    isChosen
      ? "bg-surface font-semibold text-foreground shadow-[var(--shadow-segment),0_0_0_1px_var(--color-border)]"
      : "text-muted hover:text-foreground"
  }`;

/** The link above a screen's title, to the list it is from. */
export const BACK_LINK = `-ml-[6px] touch-target inline-flex h-[28px] items-center gap-[4px] rounded-md px-[6px] text-[13px] text-muted hover:bg-hover hover:text-foreground ${FOCUS_RING}`;

/** A row's ⋯ menu button: shown on hover, focus or while its menu is open, always on touch. */
export const ROW_MENU_TRIGGER = `${ICON_BUTTON_SM} opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 mobile:opacity-100 pointer-coarse:opacity-100`;

export const COUNT = "text-[11px] tabular-nums text-subtle";

/**
 * A screen as wide and as tall as there is room for: what is in it scrolls, not the page. What stands there while it
 * loads is too.
 */
export const WHOLE_SCREEN =
  "flex h-full flex-col px-[32px] *:data-loading:flex *:data-loading:min-h-0 *:data-loading:flex-1 *:data-loading:flex-col";

/** A screen of rows, as wide as a 노트's. Its top, and its sides on a phone, are the screen's own. */
export const PAGE_OF_ROWS = "mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pb-[120px] mobile:pb-[40px]";

/** A 노트's screen: 700px of text between the margins (DESIGN.md 「Layout」). */
export const PAGE =
  "mx-auto max-w-[calc(var(--editor-measure)+96px)] px-[48px] pt-[48px] pb-[120px] mobile:px-[20px] mobile:pt-[24px] mobile:pb-[40px]";
