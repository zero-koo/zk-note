// convex/searchTerms.ts
//
// How a search query is read, shared by the palette's backend (which cuts a
// body excerpt around a match) and its rows (which highlight the match), so
// both point at the same words.

const SPACES = /\s+/u;

/** The words of a query, lowercased. */
export function searchTerms(query: string): string[] {
  return query
    .toLowerCase()
    .split(SPACES)
    .filter((t) => t !== "");
}

const BEFORE = 20;
const LENGTH = 80;

/**
 * A stretch of `text` starting a little before the first term it contains.
 * Convex matches whole words, and the last one by prefix, so a hit usually
 * contains a term as written; when none is found the text's start stands in.
 */
export function excerpt(text: string, terms: string[]): string {
  const lower = text.toLowerCase();
  const at = Math.min(...terms.map((t) => lower.indexOf(t)).filter((i) => i >= 0), Number.POSITIVE_INFINITY);
  const start = Number.isFinite(at) ? Math.max(0, at - BEFORE) : 0;
  const cut = text
    .slice(start, start + LENGTH)
    .replace(/\s+/gu, " ")
    .trim();
  return (start > 0 ? "…" : "") + cut + (start + LENGTH < text.length ? "…" : "");
}

/** `text` cut into runs, each marked whether it is one of the terms. */
export function matchRuns(text: string, terms: string[]): { text: string; hit: boolean }[] {
  const lower = text.toLowerCase();
  const runs: { text: string; hit: boolean }[] = [];
  const longestAt = (at: number) =>
    terms.filter((t) => lower.startsWith(t, at)).reduce((a, b) => (b.length > a.length ? b : a), "");
  let from = 0;
  let plain = 0;
  while (from < text.length) {
    const term = longestAt(from);
    if (term === "") {
      from += 1;
      continue;
    }
    if (plain < from) {
      runs.push({ text: text.slice(plain, from), hit: false });
    }
    runs.push({ text: text.slice(from, from + term.length), hit: true });
    from += term.length;
    plain = from;
  }
  if (plain < text.length) {
    runs.push({ text: text.slice(plain), hit: false });
  }
  return runs;
}
