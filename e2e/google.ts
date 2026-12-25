/** Google, as far as the 구글 연결 meets it (ADR-0049): its answers over HTTP, and the page that asks the 사용자. */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page } from "@playwright/test";
import { setVariables } from "./backend.ts";
import { GOOGLE_CLIENT, GoogleAnswers } from "./google-answers.ts";
import { localStack } from "./local-stack.ts";

const NO_CLIENT = { GOOGLE_CALENDAR_CLIENT_ID: "", GOOGLE_CALENDAR_CLIENT_SECRET: "", GOOGLE_CALENDAR_TEST_SERVER: "" };

export class FakeGoogle extends GoogleAnswers {
  readonly #server: Server = createServer((request, response) => void this.#take(request, response));

  /** Starts it and has the backend take it for Google. */
  static async start(): Promise<FakeGoogle> {
    const google = new FakeGoogle();
    await new Promise<void>((listening) => google.#server.listen(0, "127.0.0.1", listening));
    const { port } = google.#server.address() as AddressInfo;
    await setVariables(localStack(), {
      GOOGLE_CALENDAR_CLIENT_ID: GOOGLE_CLIENT.id,
      GOOGLE_CALENDAR_CLIENT_SECRET: GOOGLE_CLIENT.secret,
      GOOGLE_CALENDAR_TEST_SERVER: `http://127.0.0.1:${port}`,
    });
    return google;
  }

  async stop(): Promise<void> {
    await setVariables(localStack(), NO_CLIENT);
    this.#server.closeAllConnections();
    await new Promise((closed) => this.#server.close(closed));
  }

  async #take(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const url = `http://${request.headers.host}${request.url}`;
    if (request.url!.startsWith("/o/oauth2/v2/auth?")) {
      const link = (name: string, isAllowed: boolean) =>
        `<a href="${this.consent(url, isAllowed).replaceAll("&", "&amp;")}">${name}</a>`;
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(`<h1>구글</h1>${link("허용", true)} ${link("취소", false)}`);
      return;
    }
    let body = "";
    for await (const chunk of request) {
      body += chunk;
    }
    const answer = this.answer({ method: request.method!, url, authorization: request.headers.authorization, body });
    response.writeHead(answer.status, { "Content-Type": "application/json" });
    response.end(typeof answer.body === "string" ? answer.body : JSON.stringify(answer.body));
  }
}

export const section = (page: Page) => page.getByRole("region", { name: "구글 캘린더" });

/** Connects from the settings screen, as the 사용자 does on the web. */
export async function connectGoogle(page: Page, label = "구글 캘린더 연결"): Promise<void> {
  await page.goto("/settings");
  await section(page).getByRole("button", { name: label }).click();
  await page.getByRole("link", { name: "허용" }).click();
  await expect(section(page).getByRole("checkbox").first()).toBeVisible();
}
