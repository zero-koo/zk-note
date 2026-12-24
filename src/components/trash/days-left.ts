const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole days until `purgeAt`, rounded up: what the 휴지통 says is left. */
export function daysLeft(purgeAt: number, now: number): number {
  return Math.max(0, Math.ceil((purgeAt - now) / DAY_MS));
}
