/** The icons a 습관 can have, by the name it is stored under, and what each is called. */
import type { IconName } from "../layout/icons.tsx";

export const HABIT_ICONS = {
  heart: "하트",
  droplet: "물방울",
  stretch: "스트레칭",
  activity: "운동",
  book: "책",
  letters: "글자",
  pencil: "연필",
  music: "음악",
  pill: "약",
  moon: "달",
  sun: "해",
  home: "집",
} as const satisfies Partial<Record<IconName, string>>;

export type HabitIcon = keyof typeof HABIT_ICONS;
export const DEFAULT_ICON: HabitIcon = "heart";
export const HABIT_ICON_NAMES = Object.keys(HABIT_ICONS) as HabitIcon[];

/** The icon stored as `name`. A newer app may have stored one this does not have. */
export const habitIcon = (name: string): HabitIcon => (Object.hasOwn(HABIT_ICONS, name) ? (name as HabitIcon) : DEFAULT_ICON);
