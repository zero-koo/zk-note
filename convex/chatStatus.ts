// convex/chatStatus.ts
//
// Why the 봇 was not reached (ADR-0027). The app words each one.

import { v, type Infer } from "convex/values";

export const callFailureValidator = v.literal("not_connected");
export type CallFailure = Infer<typeof callFailureValidator>;
