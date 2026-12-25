// convex/templateDoc.ts
//
// What a 템플릿 may hold, and what it becomes in a 노트 (ADR-0046). Pure
// functions only: the backend starts a 데일리 노트 with them, and the editor
// puts a 템플릿 in an empty 노트.

import { TEMPLATE_CHECKBOX_LIMIT, TEMPLATE_MAX_BYTES } from "./limits.ts";
import { type DocNode, docBytes } from "./noteDoc.ts";

/** What stands for the day in a 템플릿's text. */
export const DAY_TOKENS = { date: "{{날짜}}", weekday: "{{요일}}" } as const;

const WEEKDAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

/** @param date  A calendar date, `YYYY-MM-DD`. */
export function withDay(doc: DocNode, date: string): DocNode {
  const weekday = WEEKDAYS[new Date(`${date}T00:00:00Z`).getUTCDay()];
  const fill = (node: DocNode): DocNode => ({
    ...node,
    ...(node.text !== undefined && {
      text: node.text.replaceAll(DAY_TOKENS.date, date).replaceAll(DAY_TOKENS.weekday, weekday),
    }),
    ...(node.content && { content: node.content.map(fill) }),
  });
  return fill(doc);
}

const LINES = new Set(["paragraph", "heading", "codeBlock"]);

/**
 * `doc` with nothing in it that belongs to one 노트: a checkbox points at no
 * 태스크, and there is no 첨부. What held nothing but an 첨부 gets an empty
 * line, since a list item or a table's cell has to have one.
 */
export function asTemplate(doc: DocNode): DocNode {
  const { content, ...node } = doc;
  if (node.type === "taskItem") {
    node.attrs = { ...node.attrs, taskId: null };
  }
  if (content === undefined) {
    return node;
  }
  const kept = content.filter(({ type }) => type !== "attachment").map(asTemplate);
  const isEmptied = kept.length === 0 && !LINES.has(node.type);
  return { ...node, content: isEmptied ? [{ type: "paragraph" }] : kept };
}

/** Why `doc` cannot be a 템플릿, or null. */
export function templateProblem(doc: DocNode): "tooLarge" | "tooManyCheckboxes" | null {
  if (docBytes(JSON.stringify(doc)) > TEMPLATE_MAX_BYTES) {
    return "tooLarge";
  }
  return countCheckboxes(doc) > TEMPLATE_CHECKBOX_LIMIT ? "tooManyCheckboxes" : null;
}

const countCheckboxes = ({ type, content = [] }: DocNode): number =>
  content.reduce((sum, child) => sum + countCheckboxes(child), type === "taskItem" ? 1 : 0);
