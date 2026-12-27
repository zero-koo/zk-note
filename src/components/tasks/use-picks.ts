/**
 * Picking several 태스크 of a list to change together (zk-note#167): by ⌘ or
 * ⇧ and a click, by key, from a row's menu, or by holding a finger on a row.
 * While any is picked a press anywhere on a row picks it, or lets it go.
 */

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { isTextField } from "~/lib/keyboard.ts";
import { isPressed } from "~/lib/shortcuts.ts";
import type { Doc } from "../../../convex/_generated/dataModel.js";
import { TOGETHER_LIMIT } from "../../../convex/limits.ts";
import { useNewIds } from "../drafts/new-ids.ts";

type Task = Doc<"tasks">;

interface Picked {
  keys: ReadonlySet<string>;
  /** Where a range starts, and what was picked besides it. */
  anchor: string | null;
  beside: ReadonlySet<string>;
  /** The row last picked or let go. */
  at: string | null;
}
const NONE: Picked = { keys: new Set(), anchor: null, beside: new Set(), at: null };

export interface Picks {
  picked: Task[];
  isPicking: boolean;
  isPicked: (task: Task) => boolean;
  toggle: (task: Task) => void;
  /** Also those between it and the last one toggled. */
  pickTo: (task: Task) => void;
  /** Also the row above (-1) or below (1) `task`, which has the focus. */
  pickNext: (task: Task, step: -1 | 1) => void;
  clear: () => void;
}

/** What a press on keeps the picks: it is about them, or does something of its own. */
const KEEPS =
  "[data-task-id], [data-keeps-picks], [role=dialog], [role=alertdialog], [role=menu], a, button, input, textarea, select, label, summary, [contenteditable]";
const OPEN_POPUP = "[data-slot$=-content]:not([data-slot=tooltip-content])";
/** Moved this far it chooses text, and is no press. */
const DRAG_PX = 10;
const isPopupOpen = () => document.querySelector(OPEN_POPUP) !== null;

/** @param rows  The 태스크 on screen, top to bottom. One that leaves it is let go. */
export function usePicks(rows: readonly Task[]): Picks {
  const { keyOf } = useNewIds();
  const [state, setState] = useState(NONE);
  const keys = rows.map(({ _id }) => keyOf(_id));
  /** The row to give the focus to once this press is drawn, and only then: what had it is gone or inert. */
  const focusRef = useRef<string | null>(null);
  useEffect(() => {
    if (focusRef.current !== null) {
      const leads = document.querySelectorAll<HTMLElement>(`[data-task-id="${focusRef.current}"] [data-lead]`);
      // One that is not drawn does not take it.
      [...leads].find((lead) => {
        lead.focus();
        return document.activeElement === lead;
      });
      focusRef.current = null;
    }
  });
  const picked = rows.filter((_, i) => state.keys.has(keys[i]));
  const isPicking = picked.length > 0;

  if (picked.length < state.keys.size) {
    const isShown = (key: string) => keys.includes(key);
    setState({
      keys: new Set([...state.keys].filter(isShown)),
      beside: new Set([...state.beside].filter(isShown)),
      anchor: state.anchor,
      at: state.at,
    });
  }

  const toggle = (task: Task) => {
    const key = keyOf(task._id);
    focusRef.current = task._id;
    const next = new Set(state.keys);
    if (!next.delete(key) && next.size < TOGETHER_LIMIT) {
      next.add(key);
    }
    setState({ keys: next, beside: next, anchor: key, at: key });
  };
  const pickRange = (anchor: string, beside: ReadonlySet<string>, to: string) => {
    const [from, until] = [keys.indexOf(anchor), keys.indexOf(to)];
    const range = keys.slice(Math.min(from, until), Math.max(from, until) + 1);
    focusRef.current = rows[until]._id;
    // From the anchor on, so that those past the limit are the farthest from it.
    const next = new Set([...new Set([...beside, ...(from > until ? range.reverse() : range)])].slice(0, TOGETHER_LIMIT));
    setState({ keys: next, beside, anchor, at: to });
  };
  const clear = () => {
    focusRef.current = rows.find(({ _id }) => keyOf(_id) === state.at)?._id ?? null;
    setState(NONE);
  };
  /** Null too for one no longer on screen. */
  const shownAnchor = state.anchor !== null && keys.includes(state.anchor) ? state.anchor : null;

  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (isPressed(event, "close") && !isTextField(event.target) && !isPopupOpen()) {
      event.preventDefault();
      clear();
    }
  });
  useEffect(() => {
    if (!isPicking) {
      return;
    }
    const key = (event: KeyboardEvent) => onKey(event);
    // Not by a click, which an iPhone sends to nothing but controls. A press beside a popup only closes it.
    let from: PointerEvent | null = null;
    const down = (event: PointerEvent) => {
      from = event.button === 0 && !isPopupOpen() ? event : null;
    };
    const up = ({ target, clientX, clientY }: PointerEvent) => {
      const isPress = from && Math.hypot(clientX - from.clientX, clientY - from.clientY) < DRAG_PX;
      if (isPress && target instanceof Element && !target.closest(KEEPS)) {
        setState(NONE);
      }
    };
    globalThis.addEventListener("keydown", key, true);
    globalThis.addEventListener("pointerdown", down, true);
    globalThis.addEventListener("pointerup", up);
    return () => {
      globalThis.removeEventListener("keydown", key, true);
      globalThis.removeEventListener("pointerdown", down, true);
      globalThis.removeEventListener("pointerup", up);
    };
  }, [isPicking]);

  return {
    picked,
    isPicking,
    isPicked: (task) => state.keys.has(keyOf(task._id)),
    toggle,
    pickTo: (task) => (shownAnchor === null ? toggle(task) : pickRange(shownAnchor, state.beside, keyOf(task._id))),
    pickNext(task, step) {
      const key = keyOf(task._id);
      const next = keys[keys.indexOf(key) + step];
      if (next === undefined) {
        return;
      }
      if (state.at === key && shownAnchor !== null) {
        pickRange(shownAnchor, state.beside, next);
      } else {
        pickRange(key, state.keys, next);
      }
    },
    clear,
  };
}
