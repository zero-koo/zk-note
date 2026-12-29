/** `test` with a 사용자 of its own and a network that can be cut. How to run these: docs/agents/e2e.md. */

import { randomUUID } from "node:crypto";
import { test as base } from "@playwright/test";
import { KEEP_LATE_MS, keepLate } from "./device-cache.ts";
import { localStack } from "./local-stack.ts";
import { LATE_MS, Network } from "./network.ts";
import type { User } from "./sign-in.ts";

export const test = base.extend<{ user: User; network: Network }>({
  baseURL: async ({}, use) => use(localStack().appUrl),
  context: async ({ context }, use) => {
    if (KEEP_LATE_MS > 0) {
      await keepLate(context);
    }
    await use(context);
  },
  user: async ({}, use) => use({ id: randomUUID(), name: "앨리스" }),
  /** The network of the test's own `page`. Its answers are late in a test that does not ask for it too. */
  network: [async ({ context }, use) => use(await Network.of(context)), { auto: LATE_MS > 0 }],
});
