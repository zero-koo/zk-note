/**
 * Whether the window is narrow enough for the mobile shell (DESIGN.md
 * 「Layout › 반응형」). Styling alone uses the `mobile:` variant; this hook is
 * for the parts that mount differently, such as the sidebar and the bottom tabs.
 */
import { useMediaQuery } from "./use-media-query.ts";

const MOBILE_QUERY = "(width <= 760px)";

export const useIsMobile = (): boolean => useMediaQuery(MOBILE_QUERY);
