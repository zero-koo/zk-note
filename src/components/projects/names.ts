import type { Doc } from "../../../convex/_generated/dataModel.js";

/**
 * Why a 프로젝트 cannot take this name, or null when it can. The backend
 * refuses it too; this says so in words, before asking. A 보관 one is out of
 * the lists, so it is named as such.
 */
export function nameProblem(
  name: string,
  projects: readonly Pick<Doc<"projects">, "_id" | "name" | "archivedAt">[],
): string | null {
  const taken = projects.find((project) => project.name === name.trim());
  if (taken === undefined) {
    return null;
  }
  return taken.archivedAt === undefined
    ? `「${taken.name}」 프로젝트가 이미 있습니다.`
    : `보관한 프로젝트 「${taken.name}」 이(가) 이 이름을 쓰고 있습니다.`;
}
