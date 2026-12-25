/**
 * The 봇's side, without Orca: a webhook receiver that checks signatures the
 * way Standard Webhooks says, and an agent that answers through the backend's
 * own MCP route.
 */

import { createHmac, randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Page } from "@playwright/test";
import { setVariables } from "./backend.ts";
import { localStack } from "./local-stack.ts";

/** Issues a token in the settings screen, with or without the 노트 permission. */
export async function issueToken(page: Page, name: string, withNotes: boolean): Promise<string> {
  await page.goto("/settings");
  await page.getByLabel("토큰 이름").fill(name);
  if (withNotes) {
    await page.getByLabel("내 노트를 읽고, 만들고, 고치게 하기").check();
  }
  await page.getByRole("button", { name: "발급", exact: true }).click();
  const token = await page.getByRole("status").locator("code").first().innerText();
  await page.getByRole("button", { name: "다 복사했습니다" }).click();
  await page.goto("/");
  return token;
}

/** Calls an MCP tool as the agent that holds `token`. */
export async function callTool<T>(token: string, name: string, args: Record<string, unknown>): Promise<T> {
  const response = await fetch(`${localStack().siteUrl}/mcp`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const { result, error } = await response.json();
  if (error || result.isError) {
    throw new Error(error?.message ?? result.content[0].text);
  }
  return result.structuredContent as T;
}

export class FakeBot {
  readonly #server: Server;
  readonly #secret = randomBytes(24);
  /** What each correctly signed call carried. */
  readonly calls: { chatId: string }[] = [];
  token = "";

  private constructor() {
    this.#server = createServer((request, response) => {
      void this.#take(request).then((ok) => {
        response.writeHead(ok ? 200 : 401, { "Content-Type": "application/json" });
        response.end(JSON.stringify(ok ? { callId: "call_e2e", status: "queued" } : {}));
      });
    });
  }

  /** Starts it and has the backend call it. */
  static async start(): Promise<FakeBot> {
    const bot = new FakeBot();
    await new Promise<void>((listening) => bot.#server.listen(0, "127.0.0.1", listening));
    await bot.connect();
    return bot;
  }

  connect(): Promise<void> {
    const { port } = this.#server.address() as AddressInfo;
    return setVariables(localStack(), {
      CHAT_BOT_WEBHOOK_URL: `http://127.0.0.1:${port}/hooks/wh_e2e`,
      CHAT_BOT_WEBHOOK_SECRET: `whsec_${this.#secret.toString("base64")}`,
    });
  }

  async stop(): Promise<void> {
    await setVariables(localStack(), { CHAT_BOT_WEBHOOK_URL: "", CHAT_BOT_WEBHOOK_SECRET: "" });
    await new Promise((closed) => this.#server.close(closed));
  }

  tool<T>(name: string, args: Record<string, unknown>): Promise<T> {
    return callTool(this.token, name, args);
  }

  async #take(request: IncomingMessage): Promise<boolean> {
    let body = "";
    for await (const chunk of request) {
      body += chunk;
    }
    const { "webhook-id": id, "webhook-timestamp": at, "webhook-signature": given } = request.headers;
    const expected = createHmac("sha256", this.#secret).update(`${id}.${at}.${body}`).digest("base64");
    const isFresh = Math.abs(Date.now() / 1000 - Number(at)) < 300;
    if (!isFresh || given !== `v1,${expected}`) {
      return false;
    }
    this.calls.push(JSON.parse(body));
    return true;
  }
}
