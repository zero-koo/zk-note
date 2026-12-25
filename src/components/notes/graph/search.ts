/** The address of the 노트 그래프. An id in it is only text until a query knows it. */
import type { Id } from "../../../../convex/_generated/dataModel.js";

/** What the 노트 그래프 shows, as its address says it: going to a 노트 and back finds it as it was. */
export interface GraphSearch {
  /** The 노트 it was opened from. What is tied to that alone is shown, unless `whole`. */
  note?: Id<"notes">;
  whole?: true;
  /** Not `tag`, which is the 태그 whose screen is open (`useOpenTag`). */
  tagged?: string;
  project?: Id<"projects"> | "none";
  daily?: true;
  alone?: true;
  view?: "list";
}

const text = (value: unknown) => (typeof value === "string" && value !== "" ? value.normalize("NFC") : undefined);
const flag = (value: unknown) => (value === true ? true : undefined);

export const graphSearch = (search: Record<string, unknown>): GraphSearch => ({
  note: text(search.note) as GraphSearch["note"],
  whole: flag(search.whole),
  tagged: text(search.tagged),
  project: text(search.project) as GraphSearch["project"],
  daily: flag(search.daily),
  alone: flag(search.alone),
  view: search.view === "list" ? "list" : undefined,
});
