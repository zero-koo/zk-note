/**
 * What a 태스크's link is, read from its address (ADR-0018 「선행 작업, 링크,
 * 종류」): a GitHub pull request, issue, branch or commit, or any other page.
 */

export type LinkKind = "pr" | "issue" | "branch" | "commit" | "page";

export interface ReadLink {
  kind: LinkKind;
  /** "PR #75", "브랜치 main", "커밋 1a2b3c4", or the page's host. */
  label: string;
}

const SHORT_SHA = 7;

export function readLink(url: string): ReadLink {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { kind: "page", label: url };
  }
  const page: ReadLink = { kind: "page", label: parsed.host || url };
  if (parsed.host !== "github.com") {
    return page;
  }

  const [, , section, ...rest] = parsed.pathname.split("/").filter(Boolean).map(decodeURIComponent);
  if (section === "pull" && rest[1] === "commits" && rest[2]) {
    return commit(rest[2]);
  }
  if (section === "pull" && rest[0]) {
    return { kind: "pr", label: `PR #${rest[0]}` };
  }
  if (section === "issues" && rest[0]) {
    return { kind: "issue", label: `이슈 #${rest[0]}` };
  }
  if (section === "commit" && rest[0]) {
    return commit(rest[0]);
  }
  if (section === "tree" && rest.length > 0) {
    return { kind: "branch", label: `브랜치 ${rest.join("/")}` };
  }
  return page;
}

const commit = (sha: string): ReadLink => ({ kind: "commit", label: `커밋 ${sha.slice(0, SHORT_SHA)}` });
