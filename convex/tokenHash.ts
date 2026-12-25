// convex/tokenHash.ts
//
// API 토큰 (ADR-0020). The app makes a token in the browser and sends only its
// hash; the MCP route hashes what an agent presents and looks that up. Both
// sides import these, so they cannot disagree on the format. The secrets in
// the addresses of files are made and hashed here too (ADR-0041).

import { type Infer, v } from "convex/values";

/**
 * What a token may reach besides 태스크, which every token may. One made
 * before a permission existed does not have it (ADR-0028). `notes` reads and
 * changes 노트 (ADR-0030).
 */
export const tokenScopeValidator = v.union(v.literal("chat"), v.literal("notes"));
export type TokenScope = Infer<typeof tokenScopeValidator>;

const TOKEN_PREFIX = "zkn_";

/** Long enough for "워커 2", short enough to sit beside a comment's time. */
export const TOKEN_NAME_MAX = 40;

/** A new token: a prefix that says what it is, then a secret. */
export const newToken = (): string => TOKEN_PREFIX + newSecret();

const PADDING = /[=]+$/u;

/** 32 random bytes in base64url. */
export function newSecret(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const base64 = btoa(String.fromCharCode(...bytes));
  return base64.replace(/\+/gu, "-").replace(/\//gu, "_").replace(PADDING, "");
}

/** The hex SHA-256 of a token, which is all `apiTokens` keeps of it. */
export const hashToken = (token: string): Promise<string> => sha256(token);

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

const TOKEN_HASH = /^[0-9a-f]{64}$/u;

export const isTokenHash = (value: string): boolean => TOKEN_HASH.test(value);
