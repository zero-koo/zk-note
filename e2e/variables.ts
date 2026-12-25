/**
 * The backend's environment variables. There is one set for the whole run, and
 * two changes at once make the backend refuse one of them, whichever variables
 * they are. So the tests that set them are a project of their own, which
 * playwright.config.ts gives one worker.
 */

import { test } from "@playwright/test";
import { setVariables } from "./backend.ts";
import { localStack } from "./local-stack.ts";

export const SETS_VARIABLES = {
  name: "환경변수를 바꾸는 테스트",
  testMatch: ["chat.spec.ts", "due-reminder.spec.ts", "google-calendar.spec.ts"],
};

export async function setBackendVariables(variables: Record<string, string>): Promise<void> {
  if (test.info().project.name !== SETS_VARIABLES.name) {
    throw new Error("Add this file to SETS_VARIABLES in e2e/variables.ts: it sets the backend's variables.");
  }
  await setVariables(localStack(), variables);
}
