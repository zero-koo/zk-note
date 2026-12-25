// convex/botWebhook.ts
//
// The webhook that wakes the 봇 (ADR-0028), signed the Standard Webhooks way
// (https://github.com/standard-webhooks/standard-webhooks). The deployment
// names it: `CHAT_BOT_WEBHOOK_URL` and `CHAT_BOT_WEBHOOK_SECRET`. The URL
// holds a key of its own, so neither is ever logged, nor an error that may quote it.

import type { CallFailure } from "./chatStatus.ts";

const SECRET_PREFIX = "whsec_";
const TIMEOUT_MS = 10_000;

export interface BotWebhook {
  url: string;
  key: Uint8Array<ArrayBuffer>;
}

/** The deployment's webhook, or `null` when either part is missing or unusable: an unsigned call is never made. */
export function botWebhook(): BotWebhook | null {
  const url = process.env.CHAT_BOT_WEBHOOK_URL?.trim() ?? "";
  const secret = process.env.CHAT_BOT_WEBHOOK_SECRET?.trim() ?? "";
  if (url === "" || secret === "") {
    return null;
  }
  const key = decodeSecret(secret);
  if (key === null || !URL.canParse(url)) {
    console.error("CHAT_BOT_WEBHOOK_URL is not a URL, or CHAT_BOT_WEBHOOK_SECRET is not base64");
    return null;
  }
  return { url, key };
}

export function decodeSecret(secret: string): BotWebhook["key"] | null {
  try {
    const bytes = Uint8Array.from(atob(secret.replace(SECRET_PREFIX, "")), (char) => char.charCodeAt(0));
    return bytes.length === 0 ? null : bytes;
  } catch {
    return null;
  }
}

/** Call the webhook once. `id` names this call: a receiver may drop a second one under the same id. */
export async function callWebhook(webhook: BotWebhook, id: string, payload: unknown): Promise<CallFailure | null> {
  const body = JSON.stringify(payload);
  const timestamp = Math.floor(Date.now() / 1000).toString();
  const signature = await sign(webhook.key, `${id}.${timestamp}.${body}`);
  const giveUp = new AbortController();
  const timer = setTimeout(() => giveUp.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(webhook.url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "webhook-id": id,
        "webhook-timestamp": timestamp,
        "webhook-signature": `v1,${signature}`,
      },
      body,
      signal: giveUp.signal,
    });
    if (!response.ok) {
      console.error(`The bot's webhook answered ${response.status}`);
      return response.status >= 500 ? "unreachable" : "refused";
    }
    return (await startsNothing(response)) ? "refused" : null;
  } catch {
    console.error("The bot's webhook could not be reached");
    return "unreachable";
  } finally {
    clearTimeout(timer);
  }
}

/** Orca answers 200 to a call it takes and does nothing with: the automation is off, or its filter left the call out. */
async function startsNothing(response: Response): Promise<boolean> {
  const receipt = (await response.json().catch(() => null)) as { status?: unknown } | null;
  return receipt?.status === "paused" || receipt?.status === "ignored";
}

/** The base64 HMAC-SHA256 of `content`, which is `id.timestamp.body`. */
export async function sign(key: BotWebhook["key"], content: string): Promise<string> {
  const hmac = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", hmac, new TextEncoder().encode(content));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}
