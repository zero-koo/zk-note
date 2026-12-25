// convex/apiTokens.ts
//
// API 토큰 (ADR-0020): what an agent shows the MCP route to act as the
// 소유자. The 소유자 names and revokes them in the settings screen. Only the
// hash is stored; the token itself exists in the browser that made it.

import { v } from "convex/values";
import { LIST_LIMIT } from "./limits.ts";
import { getOwned, ownerMutation, ownerQuery } from "./owner.ts";
import { isTokenHash, TOKEN_NAME_MAX, tokenScopeValidator } from "./tokenHash.ts";

/** The 소유자's tokens by name, without their hashes. */
export const list = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const tokens = await ctx.db
      .query("apiTokens")
      .withIndex("by_name", (q) => q.eq("userId", ctx.owner._id))
      .take(LIST_LIMIT);
    return tokens.map(({ _id, _creationTime, name, scopes = [] }) => ({ _id, _creationTime, name, scopes }));
  },
});

/** Keep a new token's hash under a name no other token of the 소유자 has. */
export const create = ownerMutation({
  args: { name: v.string(), hash: v.string(), scopes: v.optional(v.array(tokenScopeValidator)) },
  handler: async (ctx, args) => {
    const name = args.name.trim();
    if (name === "") {
      throw new Error("Token name is empty");
    }
    if (name.length > TOKEN_NAME_MAX) {
      throw new Error(`Token name is longer than ${TOKEN_NAME_MAX}`);
    }
    if (!isTokenHash(args.hash)) {
      throw new Error("Not a token hash");
    }
    const taken = await ctx.db
      .query("apiTokens")
      .withIndex("by_name", (q) => q.eq("userId", ctx.owner._id).eq("name", name))
      .first();
    if (taken !== null) {
      throw new Error(`A token named ${name} already exists`);
    }
    return await ctx.db.insert("apiTokens", { userId: ctx.owner._id, name, hash: args.hash, scopes: args.scopes });
  },
});

/** Revoking deletes the token: the next call with it is refused. What it wrote keeps its name. */
export const revoke = ownerMutation({
  args: { tokenId: v.id("apiTokens") },
  handler: async (ctx, args) => {
    const token = await getOwned(ctx, "apiTokens", args.tokenId);
    await ctx.db.delete(token._id);
  },
});
