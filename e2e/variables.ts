/**
 * The backend's environment variables. There is one set for the whole run, so
 * the tests that set the same ones cannot run at once. Those of each file here
 * are a project of their own, which playwright.config.ts gives one worker.
 */

import { basename } from "node:path";
import { test } from "@playwright/test";
import { setVariables } from "./backend.ts";
import { localStack } from "./local-stack.ts";

/** The one file whose tests set each variable. The files run at the same time. */
const SET_BY: Record<string, string> = {
  CHAT_ALLOWED_USER_IDS: "chat.spec.ts",
  CHAT_BOT_WEBHOOK_URL: "chat.spec.ts",
  CHAT_BOT_WEBHOOK_SECRET: "chat.spec.ts",
  PUSH_VAPID_KEY: "due-reminder.spec.ts",
  GOOGLE_CALENDAR_CLIENT_ID: "google-calendar.spec.ts",
  GOOGLE_CALENDAR_CLIENT_SECRET: "google-calendar.spec.ts",
  GOOGLE_CALENDAR_TEST_SERVER: "google-calendar.spec.ts",
};

export const SETS_VARIABLES = [...new Set(Object.values(SET_BY))];

export async function setBackendVariables(variables: Record<string, string>): Promise<void> {
  const file = basename(test.info().file);
  for (const name of Object.keys(variables)) {
    if (SET_BY[name] !== file) {
      throw new Error(`${file} sets ${name}: give it to that file, and to no other, in SET_BY in e2e/variables.ts.`);
    }
  }
  await setVariables(localStack(), variables);
}
