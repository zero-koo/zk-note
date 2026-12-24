// convex/projectColors.ts
//
// The colors a 프로젝트 can have, by name (ADR-0022). What each looks like is
// the client's, a light and a dark value (globals.css). Blue is not one: it
// marks what is selected, done or linked (DESIGN.md 「The One Accent Rule」).

import { v } from "convex/values";

/** In the order the menu lists them. */
export const PROJECT_COLORS = ["red", "orange", "yellow", "green", "teal", "purple", "pink"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];
export const projectColorValidator = v.union(...PROJECT_COLORS.map((color) => v.literal(color)));
