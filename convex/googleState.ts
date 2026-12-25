// convex/googleState.ts
//
// Where a 구글 연결 stands, and what Google answered when asked for one
// (ADR-0049). A `token` here is the refresh token, sealed (googleApi.ts).

import { v } from "convex/values";

export const googleStateValidator = v.union(
  v.object({
    kind: v.literal("live"),
    token: v.string(),
    /** Why the last call got nothing, until one does. */
    trouble: v.optional(v.union(v.literal("refused"), v.literal("unreachable"))),
  }),
  /** Google no longer takes the token, which is gone. */
  v.object({ kind: v.literal("lost") }),
);

export const googleAnswerValidator = v.union(
  v.object({ kind: v.literal("granted"), token: v.string() }),
  v.object({ kind: v.union(v.literal("denied"), v.literal("partial"), v.literal("failed")) }),
);
