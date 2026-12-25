import type { ConvexReactClient } from "convex/react";
import { isAttaching } from "~/lib/attaching.ts";
import type { Outbox } from "~/lib/drafts/outbox.ts";
import { hasUnsentEdits } from "~/lib/session-client.ts";

/** Whether the page holds what neither the server nor this device has, and takes it along when it goes. */
export const wouldLose = (convex: ConvexReactClient, outbox: Outbox): boolean =>
  hasUnsentEdits(convex) || outbox.isAtRisk() || isAttaching();
