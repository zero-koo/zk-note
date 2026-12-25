/**
 * Whether the shell's right panel is on screen. A screen that puts something
 * in the panel shows it another way while the panel is not (issue #90).
 */
import { createContext, useContext } from "react";

export const RightPanelShownContext = createContext(false);

export const useRightPanelShown = (): boolean => useContext(RightPanelShownContext);

/** Where the 캘린더 draws the selected day while the right panel is on screen, so that the two share one drag and one 되돌리기. */
export const CalendarPanelContext = createContext<HTMLElement | null>(null);

export const useCalendarPanel = (): HTMLElement | null => useContext(CalendarPanelContext);
