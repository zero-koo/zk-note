import { Fragment, type ReactElement, type ReactNode } from "react";

/** What `draw` makes of each of `items`, keyed by its place, for what is known by nothing else: a placeholder's bars, a month's weeks, the 구글 일정 of a day. */
export function eachPlace<T>(items: ArrayLike<T>, draw: (item: T, place: number) => ReactNode): ReactElement[] {
  // biome-ignore lint/suspicious/noArrayIndexKey: The place is what each is.
  return Array.from(items, (item, place) => <Fragment key={place}>{draw(item, place)}</Fragment>);
}
