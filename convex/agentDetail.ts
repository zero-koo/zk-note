// convex/agentDetail.ts
//
// A 태스크's detail as an agent reads and writes it: Markdown (ADR-0035).
//
// Until then an agent's text was stored one paragraph a line, its `## ` and
// `- ` as typed. Such a detail still reads as that text, with nothing
// escaped, so writing it back makes the headings and lists it was meant to
// have. What the 소유자 typed in the app is told from it: there a `## ` that
// shows is one they meant to show, and it reads as `\## `.

import type { Doc } from "./_generated/dataModel.js";
import { relinked } from "./markdownLinks.ts";
import { markdownToBlocks, overflowProblem } from "./markdownRead.ts";
import { blocksToMarkdown, notInMarkdown } from "./markdownWrite.ts";
import { type DocNode, hasColor, parseDetail } from "./noteDoc.ts";
import { joinBlocks } from "./noteLines.ts";

/**
 * `detailSaveKey` of a detail an agent wrote in Markdown. The app gives each
 * of its saves a key of its own, and what agents wrote before has none.
 */
export const MARKDOWN_SAVE_KEY = "agent-markdown";

type Held = Partial<Pick<Doc<"tasks">, "detail" | "detailSaveKey" | "detailVersion" | "createdBy">>;

/** A detail for `get_task`: its Markdown, and what that leaves out. */
export function readForAgent(task: Held): { detail: string | null; notInDetail: string[] } {
  const { detail = null } = task;
  const blocks = detailBlocks(task);
  if (detail === null || blocks === null) {
    return { detail, notInDetail: [] };
  }
  const colors = blocks.some(hasColor) ? ["text colors"] : [];
  return { detail: write(blocks), notInDetail: [...lostOf(blocks), ...colors] };
}

/** What overwriting a detail would drop and may not. Colors may go, as in the `.md` export (ADR-0034). */
function lostOf(blocks: DocNode[]): string[] {
  return notInMarkdown(blocks.filter((block) => !block.asTyped));
}

/** The detail an update leaves, or `undefined` for no change (ADR-0021). `{}` is a 태스크 to be made. */
export function newDetail(task: Held, args: { detail?: string; appendDetail?: string }): string | undefined {
  if (args.detail !== undefined && args.appendDetail !== undefined) {
    throw new Error("Give detail or appendDetail, not both");
  }
  const held = detailBlocks(task);
  const read = (markdown: string) => {
    const problem = overflowProblem(markdown);
    if (problem !== null) {
      throw new Error(problem);
    }
    return relinked(markdownToBlocks(markdown), held ?? []);
  };
  if (args.detail !== undefined) {
    const lost = held === null ? [] : lostOf(held);
    if (lost.length > 0) {
      throw new Error(
        `This task's detail holds ${lost.join(", ")}, which overwriting it would drop. ` +
          "Nothing was changed. Use appendDetail to add to it, or ask the owner to edit it in the app.",
      );
    }
    return stored(read(args.detail));
  }
  if (!args.appendDetail) {
    return undefined;
  }
  if (held === null) {
    return `${task.detail}\n\n${args.appendDetail}`;
  }
  return stored(joinBlocks(held, read(args.appendDetail)));
}

/**
 * `blocks` with `asTyped` on each line an agent wrote before Markdown was
 * read. It is stored once something is added under them, as the detail's
 * save key then no longer says so.
 */
function withTypedLines({ detailSaveKey, detailVersion, createdBy }: Held, blocks: DocNode[]): DocNode[] {
  const isAgents = detailSaveKey === undefined && (createdBy !== undefined || (detailVersion ?? 0) > 0);
  return isAgents ? blocks.map((block) => (isPlainLine(block) ? { ...block, asTyped: true } : block)) : blocks;
}

const isPlainLine = ({ type, content = [] }: DocNode) =>
  type === "paragraph" && content.length <= 1 && content.every((node) => node.type === "text" && !node.marks?.length);

function write(blocks: DocNode[]): string {
  let out = "";
  for (let start = 0, end = 0; start < blocks.length; start = end) {
    const { asTyped } = blocks[start];
    while (end < blocks.length && blocks[end].asTyped === asTyped) {
      end += 1;
    }
    const run = blocks.slice(start, end);
    const text = asTyped ? run.map(({ content }) => content?.[0].text ?? "").join("\n") : blocksToMarkdown(run);
    out += (out === "" ? "" : "\n\n") + text;
  }
  return out;
}

const stored = (blocks: DocNode[]) => (blocks.length === 0 ? "" : JSON.stringify(blocks));

/** A 태스크's detail as blocks, or `null` for one still in markdown (ADR-0012). */
function detailBlocks(task: Held): DocNode[] | null {
  try {
    return withTypedLines(task, parseDetail(task.detail ?? "").content ?? []);
  } catch {
    return null;
  }
}
