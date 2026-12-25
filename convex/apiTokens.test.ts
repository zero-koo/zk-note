/// <reference types="vite/client" />
/**
 * API 토큰 (ADR-0020): the 소유자 makes, lists and revokes them. Only a
 * hash is kept, and it never comes back out.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import { twoOwners } from "./fixtures.test.ts";
import { hashToken, newToken } from "./tokenHash.ts";

describe("apiTokens", () => {
  it("lists a made token by name and forgets it once revoked", async () => {
    const { asMe } = await twoOwners();
    const tokenId = await asMe.mutation(api.apiTokens.create, { name: "오르카 봇", hash: await hashToken(newToken()) });

    expect((await asMe.query(api.apiTokens.list, {})).map((token) => token.name)).toEqual(["오르카 봇"]);

    await asMe.mutation(api.apiTokens.revoke, { tokenId });
    expect(await asMe.query(api.apiTokens.list, {})).toEqual([]);
  });

  it("says what a token may reach, 태스크 only unless told more", async () => {
    const { asMe } = await twoOwners();
    await asMe.mutation(api.apiTokens.create, { name: "가 워커", hash: await hashToken(newToken()) });
    await asMe.mutation(api.apiTokens.create, { name: "나 봇", hash: await hashToken(newToken()), scopes: ["chat"] });

    expect((await asMe.query(api.apiTokens.list, {})).map((token) => token.scopes)).toEqual([[], ["chat"]]);
  });

  it("never hands a hash back", async () => {
    const { asMe } = await twoOwners();
    const hash = await hashToken(newToken());
    await asMe.mutation(api.apiTokens.create, { name: "오르카 봇", hash });

    expect(JSON.stringify(await asMe.query(api.apiTokens.list, {}))).not.toContain(hash);
  });

  it("refuses a second token under a name already taken", async () => {
    const { asMe } = await twoOwners();
    await asMe.mutation(api.apiTokens.create, { name: "오르카 봇", hash: await hashToken(newToken()) });

    await expect(
      asMe.mutation(api.apiTokens.create, { name: " 오르카 봇 ", hash: await hashToken(newToken()) }),
    ).rejects.toThrow(/already exists/u);
  });

  it("refuses to keep something that is not a hash", async () => {
    const { asMe } = await twoOwners();

    await expect(asMe.mutation(api.apiTokens.create, { name: "봇", hash: newToken() })).rejects.toThrow(/hash/u);
  });

  it("does not let one 소유자 revoke another's token", async () => {
    const { t, asMe, them } = await twoOwners();
    const theirs = await t.run(
      async (ctx) => await ctx.db.insert("apiTokens", { userId: them, name: "남의 봇", hash: "0".repeat(64) }),
    );

    await expect(asMe.mutation(api.apiTokens.revoke, { tokenId: theirs })).rejects.toThrow(/not found or not owned/iu);
    expect(await t.run(async (ctx) => await ctx.db.get(theirs))).not.toBeNull();
  });
});
