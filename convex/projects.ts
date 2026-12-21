// convex/projects.ts
//
// 프로젝트 (issue #71): a name, and the counter that numbers its 태스크.

import { v } from "convex/values";
import { getOwned, ownerMutation, ownerQuery, type OwnerMutationCtx } from "./owner";
import { LIST_LIMIT } from "./limits";

/** The 소유자's 프로젝트, by name. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) =>
    await ctx.db
      .query("projects")
      .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id))
      .take(LIST_LIMIT),
});

export const create = ownerMutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    const name = await freeName(ctx, args.name);
    return await ctx.db.insert("projects", { userId: ctx.owner._id, name, nextNumber: 1 });
  },
});

export const rename = ownerMutation({
  args: { projectId: v.id("projects"), name: v.string() },
  handler: async (ctx, args) => {
    const project = await getOwned(ctx, "projects", args.projectId);
    if (args.name.trim() === project.name) return;
    await ctx.db.patch(project._id, { name: await freeName(ctx, args.name) });
  },
});

async function freeName(ctx: Pick<OwnerMutationCtx, "db" | "owner">, raw: string): Promise<string> {
  const name = raw.trim();
  if (name === "") throw new Error("Project name is empty");
  const taken = await ctx.db
    .query("projects")
    .withIndex("by_user", (q) => q.eq("userId", ctx.owner._id).eq("name", name))
    .first();
  if (taken !== null) throw new Error(`A project named ${name} already exists`);
  return name;
}
