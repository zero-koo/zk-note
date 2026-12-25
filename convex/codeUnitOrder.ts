/** The order `sort` has of its own, and the same on every device: ids sorted by it ask one and the same query. */
export const byCodeUnit = (a: string, b: string): number => Number(a > b) - Number(a < b);
