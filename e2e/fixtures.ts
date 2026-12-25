/** `test` with a 사용자 of its own and a network that can be cut. How to run these: docs/agents/e2e.md. */

import { randomUUID } from "node:crypto";
import { test as base } from "@playwright/test";
import { localStack } from "./local-stack.ts";
import { Network } from "./network.ts";
import type { User } from "./sign-in.ts";

export const test = base.extend<{ user: User; network: Network }>({
  baseURL: async ({}, use) => use(localStack().appUrl),
  user: async ({}, use) => use({ id: randomUUID(), name: "앨리스" }),
  /** The network of the test's own `page`. */
  network: async ({ context }, use) => use(await Network.of(context)),
});

export { expect } from "@playwright/test";
