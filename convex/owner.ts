// convex/owner.ts
//
// The 소유자(owner) module — the single pass-through point every backend
// function goes behind (ADR-0002).
//
// Identity is enforced by STRUCTURE, not by convention: functions are declared
// with `ownerQuery` / `ownerMutation` instead of the raw `query` / `mutation`,
// so by the time a handler body starts running the owner is already resolved.
// A function that skips the wrapper is visible in one search — it is the only
// kind of file under convex/ that imports `query`/`mutation` from
// `./_generated/server` (see owner.test.ts, which asserts exactly that).

import { getAuthSessionId, getAuthUserId } from "@convex-dev/auth/server";
import type { RegisteredMutation, RegisteredQuery } from "convex/server";
import { ConvexError, type ObjectType, type PropertyValidators, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel.js";
import type { MutationCtx, QueryCtx } from "./_generated/server.js";
import { internalQuery, mutation, query } from "./_generated/server.js";
import type { TokenScope } from "./tokenHash.ts";
import { internalMutation, tracked } from "./trackedDb.ts";

/** The 사용자 record that owns a document. */
export type Owner = Doc<"users">;

/** Tables whose documents belong to exactly one 소유자. */
export type OwnedTable =
  | "folders"
  | "notes"
  | "noteBodies"
  | "noteVersions"
  | "tasks"
  | "attachments"
  | "projects"
  | "noteTemplates"
  | "habits"
  | "taskEvents"
  | "apiTokens"
  | "chats"
  | "googleCalendars";

export type OwnerQueryCtx = QueryCtx & { owner: Owner };
export type OwnerMutationCtx = MutationCtx & { owner: Owner };

/** An agent acting as the 소유자 through an API 토큰, `author` being the token's name (ADR-0020). */
export type AgentQueryCtx = OwnerQueryCtx & Agent;
export type AgentMutationCtx = OwnerMutationCtx & Agent;
interface Agent {
  author: string;
  tokenId: Id<"apiTokens">;
  scopes: TokenScope[];
}

/**
 * Who makes a change, for the helpers the app's functions and the agent's
 * tools share: the 소유자, and the token's name when an agent makes it.
 */
export type Actor = Pick<OwnerMutationCtx, "db" | "owner" | "scheduler"> & { author?: string };
export type Reader = Pick<OwnerQueryCtx, "db" | "owner">;

/**
 * Resolve the 소유자 from the caller's verified identity, or `null` when there
 * is nobody to resolve.
 *
 * THIS IS THE ONLY PLACE IN THE BACKEND THAT READS AN IDENTITY (ADR-0002,
 * ADR-0007). `getAuthUserId` is imported here and nowhere else, and
 * `owner.test.ts` fails the build if a second file imports it. That is what
 * makes the auth library a one-module swap rather than a 20-function one — the
 * previous implementation read `ctx.auth.getUserIdentity()` and looked the
 * 사용자 up by `tokenIdentifier`, and replacing it touched only these lines.
 *
 * `normalizeId` is not ceremony: `getAuthUserId` hands back the first half of
 * the token's `sub` claim, typed as an id but never checked against this
 * deployment's tables. Passing it to `ctx.db.get` unchecked would throw a raw
 * Convex error on a malformed token instead of the "not authenticated" this
 * module promises.
 */
export async function currentOwner(ctx: QueryCtx | MutationCtx): Promise<Owner | null> {
  const userId = await getAuthUserId(ctx);
  return userId === null ? null : await ownerById(ctx, userId);
}

async function ownerById(ctx: QueryCtx | MutationCtx, userId: Id<"users">): Promise<Owner | null> {
  const normalized = ctx.db.normalizeId("users", userId);
  return normalized === null ? null : await ctx.db.get(normalized);
}

/** The login the caller is in, or `null` once it is over: a token outlives it by up to an hour. */
export async function currentSession(ctx: QueryCtx | MutationCtx): Promise<Doc<"authSessions"> | null> {
  const sessionId = await getAuthSessionId(ctx);
  const normalized = sessionId === null ? null : ctx.db.normalizeId("authSessions", sessionId);
  return normalized === null ? null : await ctx.db.get(normalized);
}

/**
 * Resolve the 소유자 or reject.
 *
 * Rejects when the owner cannot be resolved — either the caller is
 * unauthenticated, or it holds a token whose 사용자 record is gone (a deleted
 * account whose session outlived it). Creating that record is Convex Auth's
 * job during sign-in, ahead of this wrapper; read functions cannot write, so
 * they could not create it on demand even if they wanted to.
 */
async function resolveOwner(ctx: QueryCtx | MutationCtx): Promise<Owner> {
  const userId = await getAuthUserId(ctx);
  if (userId === null) {
    throw new Error("Not authenticated");
  }

  const owner = await ownerById(ctx, userId);
  if (!owner) {
    throw new Error("No user record for the authenticated identity");
  }

  return owner;
}

// The `as never` below is confined to the `handler` property, and it is a
// generic pass-through workaround rather than a hole in the types: because
// `Args` is still an unresolved type parameter here, TypeScript cannot reduce
// Convex's conditional `ArgsArrayForOptionalValidator` to a single-argument
// handler. `args` stays fully checked, the handler's own parameters are
// annotated, and the explicit return type is what callers see — so `api.*`
// stays typed and every handler is checked against its own validator.
//
// There is deliberately no `ownerAction`: Convex actions have no `ctx.db`, so
// `resolveOwner`'s users lookup cannot run inside one at all — an action would
// have to go through `ctx.runQuery`. No action exists yet, and ADR-0002 argues
// against standing up seats before there is a second occupant. If one is ever
// added, the audit in owner.test.ts will fail until this is resolved, which is
// the intended way to find out.

/** Declare a query that runs with the 소유자 already resolved on `ctx.owner`. */
export function ownerQuery<Args extends PropertyValidators, Output>(fn: {
  args: Args;
  handler: (ctx: OwnerQueryCtx, args: ObjectType<Args>) => Promise<Output>;
}): RegisteredQuery<"public", ObjectType<Args>, Promise<Output>> {
  return query({
    args: fn.args,
    handler: (async (ctx: QueryCtx, args: ObjectType<Args>) =>
      fn.handler({ ...ctx, owner: await resolveOwner(ctx) }, args)) as never,
  });
}

/** Declare a mutation that runs with the 소유자 already resolved on `ctx.owner`. */
export function ownerMutation<Args extends PropertyValidators, Output>(fn: {
  args: Args;
  handler: (ctx: OwnerMutationCtx, args: ObjectType<Args>) => Promise<Output>;
}): RegisteredMutation<"public", ObjectType<Args>, Promise<Output>> {
  return mutation({
    args: fn.args,
    handler: (async (ctx: MutationCtx, args: ObjectType<Args>) => {
      const owner = await resolveOwner(ctx);
      return await fn.handler({ ...tracked(ctx, owner._id), owner }, args);
    }) as never,
  });
}

/** An object, where what a tool itself throws is text: no tool's error can pass for it. */
const REFUSED_TOKEN = { refused: "token" };

/** Whether an agent's function threw `error` because its token is unknown or revoked. */
export const isTokenRefusal = (error: unknown): boolean =>
  error instanceof ConvexError && error.data?.refused === REFUSED_TOKEN.refused;

/** What an agent's function hands the MCP route, so that the route needs no query of its own for the token. */
export interface Answered<Output> {
  answer: Output;
  scopes: TokenScope[];
}

/**
 * The 소유자 behind an API 토큰's hash, and the token's name (ADR-0020). A
 * revoked token is a deleted row, so it is refused like one never made.
 */
async function resolveAgent(ctx: QueryCtx | MutationCtx, tokenHash: string): Promise<{ owner: Owner } & Agent> {
  const token = await ctx.db
    .query("apiTokens")
    .withIndex("by_hash", (q) => q.eq("hash", tokenHash))
    .unique();
  const owner = token && (await ctx.db.get(token.userId));
  if (!(token && owner)) {
    throw new ConvexError(REFUSED_TOKEN);
  }
  return { owner, author: token.name, tokenId: token._id, scopes: token.scopes ?? [] };
}

/**
 * Run an agent's handler as the token's 소유자. Its errors become
 * `ConvexError`s, whose message reaches the MCP route on every deployment;
 * a plain `Error`'s may be redacted on the way.
 */
async function asAgent<Ctx extends QueryCtx | MutationCtx, Args, Output>(
  ctx: Ctx,
  { tokenHash, ...args }: Args & { tokenHash: string },
  scope: TokenScope | undefined,
  handler: (ctx: Ctx & { owner: Owner } & Agent, args: Args) => Promise<Output>,
): Promise<Answered<Output>> {
  const agent = await resolveAgent(ctx, tokenHash);
  if (scope !== undefined && !agent.scopes.includes(scope)) {
    throw new ConvexError(
      `This token lacks the "${scope}" permission. The owner can issue one that has it in the app's settings.`,
    );
  }
  try {
    return { answer: await handler({ ...ctx, ...agent }, args as Args), scopes: agent.scopes };
  } catch (error) {
    if (error instanceof ConvexError) {
      throw error;
    }
    // biome-ignore lint/style/useErrorCause: `ConvexError` takes what it tells and no cause.
    throw new ConvexError(error instanceof Error ? error.message : String(error));
  }
}

/**
 * Declare a query an agent calls through the MCP route (ADR-0020). It is
 * internal, takes the hash of the agent's API 토큰 as `tokenHash`, and runs
 * with the token's 소유자 on `ctx.owner`, so `getOwned` guards it as it
 * guards the app. A token without `scope` is refused (ADR-0028).
 */
export function agentQuery<Args extends PropertyValidators, Output>(fn: {
  scope?: TokenScope;
  args: Args;
  handler: (ctx: AgentQueryCtx, args: ObjectType<Args>) => Promise<Output>;
}): RegisteredQuery<"internal", ObjectType<Args> & { tokenHash: string }, Promise<Answered<Output>>> {
  return internalQuery({
    args: { ...fn.args, tokenHash: v.string() },
    handler: ((ctx: QueryCtx, args: ObjectType<Args> & { tokenHash: string }) =>
      asAgent(ctx, args, fn.scope, fn.handler)) as never,
  });
}

/** The mutation twin of `agentQuery`. */
export function agentMutation<Args extends PropertyValidators, Output>(fn: {
  scope?: TokenScope;
  args: Args;
  handler: (ctx: AgentMutationCtx, args: ObjectType<Args>) => Promise<Output>;
}): RegisteredMutation<"internal", ObjectType<Args> & { tokenHash: string }, Promise<Answered<Output>>> {
  return internalMutation({
    args: { ...fn.args, tokenHash: v.string() },
    handler: ((ctx: MutationCtx, args: ObjectType<Args> & { tokenHash: string }) =>
      asAgent(ctx, args, fn.scope, fn.handler)) as never,
  });
}

/**
 * Fetch a document and verify it belongs to the 소유자, in one step.
 *
 * Modifying a document means fetching it anyway, so the natural path is the
 * safe one. Use this for the document being changed AND for every reference
 * handed in as an argument (a 폴더's new parent, a 노트's folder, the 노트 a
 * 태스크 points at, the 노트 a 첨부 hangs off) — otherwise a 소유자 can point
 * their own document at someone else's.
 *
 * "Missing" and "not yours" produce the same error on purpose: distinguishing
 * them would leak which ids exist.
 */
export async function getOwned<T extends OwnedTable>(
  ctx: { db: QueryCtx["db"]; owner: Owner },
  table: T,
  id: Id<T>,
): Promise<Doc<T>> {
  const doc = await findOwned(ctx, table, id);
  if (doc === null) {
    throw new Error(`Not found or not owned: ${table}`);
  }
  return doc;
}

/**
 * The same check, answering `null` instead of throwing — for reads where a
 * missing target is an expected state rather than a bad request, such as a
 * 노트 link whose target was deleted. Takes any string because such ids come
 * out of a 노트's body, which is whatever the client saved.
 *
 * "Missing" and "not yours" are still one answer, for the same reason.
 */
export async function findOwned<T extends OwnedTable>(
  ctx: { db: QueryCtx["db"]; owner: Owner },
  table: T,
  id: string,
): Promise<Doc<T> | null> {
  // normalizeId also confirms the id really belongs to `table`, so a 소유자
  // cannot smuggle a 폴더 id into a 노트 lookup.
  const normalized = ctx.db.normalizeId(table, id);
  const doc = normalized === null ? null : await ctx.db.get(normalized);

  if (doc === null || doc.userId !== ctx.owner._id) {
    return null;
  }
  return doc as Doc<T>;
}

/**
 * Same check for a reference that may be absent.
 *
 * On its own this is a thin module — delete it and the call sites just grow an
 * `if` back, so it is not carrying complexity. It earns its place for a
 * different reason: **the check stays greppable.** ADR-0002 rests on a missed
 * ownership check being findable, and `grep getOwned` reaching every one of
 * them only works while there is a single call shape. Fold this back into
 * inline `if (x !== undefined)` blocks and the optional references — exactly
 * the ones easiest to forget — stop showing up in that search.
 */
export async function getOwnedIfPresent<T extends OwnedTable>(
  ctx: { db: QueryCtx["db"]; owner: Owner },
  table: T,
  id: Id<T> | undefined,
): Promise<Doc<T> | undefined> {
  if (id === undefined) {
    return undefined;
  }
  return await getOwned(ctx, table, id);
}
