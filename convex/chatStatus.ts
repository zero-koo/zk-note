// convex/chatStatus.ts
//
// Why a call did not reach the 봇 (ADR-0028). The app words each one.

import { v, type Infer } from "convex/values";

export const callFailureValidator = v.union(
  // The deployment names no webhook, or one that cannot be signed for.
  v.literal("not_connected"),
  // Nothing answered, or it answered that it is broken.
  v.literal("unreachable"),
  // It answered, and will not start the 봇.
  v.literal("refused"),
);
export type CallFailure = Infer<typeof callFailureValidator>;
