import { useMemo } from "react";
import type { InProject } from "~/lib/drafts/edits.ts";
import { useQuery } from "~/lib/query-cache.tsx";
import { api } from "../../../convex/_generated/api.js";
import type { Doc, Id } from "../../../convex/_generated/dataModel.js";

/**
 * Finds one of the 소유자's 프로젝트, 보관 ones among them. Undefined too while
 * they are on their way. A 프로젝트's color is read from `projects.list` alone:
 * one from each screen's own query would differ between what this device kept
 * of them (ADR-0026).
 */
export function useProjectOf(): (id: Id<"projects"> | undefined) => Doc<"projects"> | undefined {
  const list = useQuery(api.projects.list, {});
  return useMemo(() => {
    const projects = new Map(list?.map((project) => [project._id, project]));
    return (id) => id && projects.get(id);
  }, [list]);
}

/** `project` as an edit of a 노트 keeps it. */
export const inProject = (project: Doc<"projects"> | undefined): InProject =>
  project === undefined ? null : { id: project._id, name: project.name };

/** `project`, or none when it is in 보관 and takes nothing new. */
export const inOpenProject = (project: Doc<"projects"> | undefined): InProject =>
  project?.archivedAt === undefined ? inProject(project) : null;
