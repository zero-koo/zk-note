/**
 * Whether the shell's right panel is on screen. A screen that puts something
 * in the panel shows it another way while the panel is not (issue #90).
 */
import { createContext, useContext } from "react";

export const RightPanelShownContext = createContext(false);

export const useRightPanelShown = (): boolean => useContext(RightPanelShownContext);
