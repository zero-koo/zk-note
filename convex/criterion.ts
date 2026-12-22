// convex/criterion.ts
//
// 완료 조건 (ADR-0023): the checklist that says when a 태스크 is done. An
// item is text and a check, not a 태스크. The list sits in the 태스크's own
// document, and every change is one of the functions below, naming its item by
// `id`: run on the list as stored, a change leaves the other items as they
// are. `src/` runs the same functions to show a change before the backend
// answers.

import { v, type Infer } from "convex/values";

export const criterionValidator = v.object({
  /** Unique in its 태스크, and the item's for as long as it lives. */
  id: v.string(),
  text: v.string(),
  done: v.boolean(),
});
export type Criterion = Infer<typeof criterionValidator>;

/** A change to one item. An absent field stays as it is. */
export type CriterionPatch = Partial<Omit<Criterion, "id">>;

/** One line: a checklist item has no paragraphs. */
export function criterionText(raw: string): string {
  const text = raw.replace(/\s+/g, " ").trim();
  if (text === "") throw new Error("A criterion needs text");
  return text;
}

export function editCriterion(list: readonly Criterion[], id: string, patch: CriterionPatch): Criterion[] {
  const item = find(list, id);
  const edited = {
    id,
    text: patch.text === undefined ? item.text : criterionText(patch.text),
    done: patch.done ?? item.done,
  };
  return list.map((other) => (other === item ? edited : other));
}

export function dropCriterion(list: readonly Criterion[], id: string): Criterion[] {
  const item = find(list, id);
  return list.filter((other) => other !== item);
}

/** Put an item right before another, or last (`null`). */
export function moveCriterion(list: readonly Criterion[], id: string, beforeId: string | null): Criterion[] {
  const item = find(list, id);
  if (beforeId === id) return [...list];
  if (beforeId === null) return [...dropCriterion(list, id), item];
  const before = find(list, beforeId);
  return dropCriterion(list, id).flatMap((other) => (other === before ? [item, other] : [other]));
}

function find(list: readonly Criterion[], id: string): Criterion {
  const item = list.find((other) => other.id === id);
  if (item === undefined) throw new Error(`Criterion not found: ${id}`);
  return item;
}
