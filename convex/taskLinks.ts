// convex/taskLinks.ts
//
// What a 태스크 link may point at (issue #71). Only web pages: an agent
// writes links (#72) and the app opens them outside itself.

export function isWebUrl(url: string): boolean {
  try {
    const { protocol } = new URL(url);
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}
