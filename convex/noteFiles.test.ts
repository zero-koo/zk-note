/// <reference types="vite/client" />
/**
 * How an agent reads and puts in the 첨부 of 노트 (ADR-0041): the tools,
 * through POST /mcp, and the addresses they give, through /files/.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { FILE_MAX_BYTES, GRANT_MS, LIVE_GRANTS_MAX } from "./fileGrants.ts";
import { agent as anAgent, paragraph as p, seedNote, textNode as text } from "./fixtures.test.ts";
import type { DocNode } from "./noteDoc.ts";
import { sha256 } from "./tokenHash.ts";

const SITE = "https://zk-note.convex.site";

beforeEach(() => {
  vi.useFakeTimers({ now: new Date("2026-12-25T00:00:00Z") });
  vi.stubEnv("CONVEX_SITE_URL", SITE);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

const shown = (attachmentId: string): DocNode => ({ type: "attachment", attrs: { attachmentId } });
const list = (...items: DocNode[][]): DocNode => ({
  type: "bulletList",
  content: items.map((content) => ({ type: "listItem", content })),
});

async function agent() {
  const setup = await anAgent();
  const { t, tool, me } = setup;
  const at = (url: string) => {
    expect(url.startsWith(`${SITE}/files/`)).toBe(true);
    return url.slice(SITE.length);
  };
  const get = (url: string) => t.fetch(at(url), { method: "GET" });
  const post = (url: string, body?: BodyInit, headers?: HeadersInit) => t.fetch(at(url), { method: "POST", body, headers });
  /** The id of a file sent as an agent sends one. */
  const upload = async (content = "그림", about = { fileName: "사진 1.png", mimeType: "image/png" }): Promise<string> => {
    const { url } = await tool("upload_note_file", about);
    return (await (await post(url, content)).json()).file;
  };
  /** An 첨부 of `owner`, as the app makes one. */
  const stored = async (content: string, about: { fileName: string; mimeType: string; size?: number }, owner = me) =>
    await t.run(async (ctx) => {
      const storageId = await ctx.storage.store(new Blob([content]));
      return await ctx.db.insert("attachments", { userId: owner, storageId, size: content.length, ...about });
    });
  const files = async (note: string) => (await tool("get_note_files", { note })).files;
  const grants = () => t.run(async (ctx) => await ctx.db.query("fileGrants").collect());
  const storedCount = () => t.run(async (ctx) => (await ctx.db.system.query("_storage").collect()).length);
  return { ...setup, get, post, upload, stored, files, grants, storedCount };
}

describe("get_note_files", () => {
  it("lists what a 노트 shows by its lines, and gives an address that answers with the file", async () => {
    const { tool, noteOf, stored, get, grants } = await agent();
    const photo = await stored("그림", { fileName: "사진 (1).png", mimeType: "image/png" });
    const report = await stored("보고", { fileName: "보고.pdf", mimeType: "application/pdf" });
    const note = await noteOf([p("앞"), shown(photo), list([p("항목"), shown(report)]), shown("없는 첨부")]);

    const given = await tool("get_note_files", { note });

    expect(given).toEqual({
      note,
      version: 2,
      expiresAt: "2026-12-25T00:10:00.000Z",
      files: [
        {
          line: 2,
          file: photo,
          fileName: "사진 (1).png",
          mimeType: "image/png",
          size: 2,
          tooLarge: false,
          url: expect.any(String),
        },
        {
          line: 4,
          file: report,
          fileName: "보고.pdf",
          mimeType: "application/pdf",
          size: 2,
          tooLarge: false,
          url: expect.any(String),
        },
      ],
    });
    const response = await get(given.files[0].url);
    expect(response.status).toBe(200);
    expect(await response.text()).toBe("그림");
    expect(response.headers.get("Content-Type")).toBe("image/png");
    expect(response.headers.get("Content-Disposition")).toBe("attachment; filename*=UTF-8''%EC%82%AC%EC%A7%84%20%281%29.png");

    const [, , grant] = new URL(given.files[0].url).pathname.split("/");
    expect((await grants()).map(({ hash }) => hash)).toEqual([await sha256(grant)]);
    expect(JSON.stringify(await grants())).not.toContain(grant);
  });

  it("gives no address to a file too large to go through one", async () => {
    const { noteOf, stored, files, get } = await agent();
    const large = await stored("x".repeat(FILE_MAX_BYTES + 1), { fileName: "큰 것.zip", mimeType: "application/zip" });
    const small = await stored("x", { fileName: "작은 것", mimeType: "그림\r\nX: y" });
    const note = await noteOf([shown(large), shown(small)]);

    const [first, second] = await files(note);

    expect(first).toMatchObject({ tooLarge: true, url: null });
    expect((await get(second.url.replace(small, large))).status).toBe(413);
    expect((await get(second.url)).headers.get("Content-Type")).toBe("application/octet-stream");
  });

  it("serves a page so that no browser runs it on the site that signs the 소유자 in", async () => {
    const { noteOf, stored, files, get } = await agent();
    const page = await stored("<script>1</script>", { fileName: "\uD800.html", mimeType: "text/html" });

    const [{ url }] = await files(await noteOf([shown(page)]));
    const { headers } = await get(url);

    expect(headers.get("Content-Disposition")).toBe("attachment; filename*=UTF-8''%EF%BF%BD.html");
    expect(headers.get("Content-Security-Policy")).toBe("default-src 'none'; sandbox");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Cache-Control")).toBe("private, no-store");
  });
});

describe("an address", () => {
  it("stops working when it expires, and is forgotten a while after", async () => {
    const { t, tool, noteOf, stored, files, get, post, grants, storedCount } = await agent();
    const note = await noteOf([shown(await stored("x", { fileName: "x", mimeType: "text/plain" }))]);
    const [{ url }] = await files(note);
    const upload = await tool("upload_note_file", { fileName: "y", mimeType: "text/plain" });

    vi.advanceTimersByTime(GRANT_MS - 1);
    expect((await get(url)).status).toBe(200);
    await t.mutation(internal.crons.purgeFileGrants, {});
    expect(await grants()).toHaveLength(2);

    vi.advanceTimersByTime(1);
    expect((await get(url)).status).toBe(404);
    expect((await post(upload.url, "y")).status).toBe(404);
    expect(await storedCount()).toBe(1);
    await t.mutation(internal.crons.purgeFileGrants, {});
    expect(await grants()).toEqual([]);
  });

  it("reaches only what its 노트 shows now", async () => {
    const { them, noteOf, stored, files, get, save, asMe } = await agent();
    const about = { fileName: "x", mimeType: "text/plain" };
    const [mine, elsewhere, theirs] = [
      await stored("내 것", about),
      await stored("다른 노트의 것", about),
      await stored("남의 것", about, them),
    ];
    await noteOf([shown(elsewhere)], "다른 노트");
    // A body holds whatever a client saved.
    const note = await noteOf([shown(mine), shown(theirs)]);

    const given = await files(note);
    const [{ url }] = given;
    const other = (id: string) => url.replace(mine, id);

    expect(given.map(({ file }: { file: string }) => file)).toEqual([mine]);
    expect((await get(url)).status).toBe(200);
    for (const id of [elsewhere, theirs, note, "x", "", `${mine}/x`]) {
      expect((await get(other(id))).status).toBe(404);
    }
    expect((await get(`${SITE}/files/${"A".repeat(43)}/${mine}`)).status).toBe(404);
    expect((await get(`${SITE}/files/`)).status).toBe(404);

    await asMe.mutation(api.notes.trash, { noteId: note });
    expect((await get(url)).status).toBe(404);
    await asMe.mutation(api.notes.restore, { noteId: note });
    expect((await get(url)).status).toBe(200);
    await save(note, 2, [p("지움")]);
    expect((await get(url)).status).toBe(404);
  });

  it("goes with the API 토큰 it was given to", async () => {
    const { t, tool, noteOf, stored, files, get, post, asMe, storedCount } = await agent();
    const note = await noteOf([shown(await stored("x", { fileName: "x", mimeType: "text/plain" }))]);
    const [{ url }] = await files(note);
    const upload = await tool("upload_note_file", { fileName: "y", mimeType: "text/plain" });

    const [token] = await t.run(async (ctx) => await ctx.db.query("apiTokens").collect());
    await asMe.mutation(api.apiTokens.revoke, { tokenId: token._id });

    expect((await get(url)).status).toBe(404);
    expect((await post(upload.url, "y")).status).toBe(404);
    expect(await storedCount()).toBe(1);
  });

  it("does only the one thing it was given for", async () => {
    const { tool, noteOf, stored, files, get, post } = await agent();
    const mine = await stored("x", { fileName: "x", mimeType: "text/plain" });
    const [{ url }] = await files(await noteOf([shown(mine)]));
    const upload = await tool("upload_note_file", { fileName: "y", mimeType: "text/plain" });

    expect((await post(url.replace(`/${mine}`, ""), "y")).status).toBe(404);
    expect((await post(url, "y")).status).toBe(404);
    expect((await get(`${upload.url}/${mine}`)).status).toBe(404);
  });
});

describe("upload_note_file", () => {
  it("takes one file, which is an 첨부 no body shows yet", async () => {
    const { t, me, tool, post, storedCount } = await agent();
    const given = await tool("upload_note_file", { fileName: " 사진.PNG ", mimeType: "Image/PNG" });
    expect(given).toEqual({ url: expect.any(String), maxBytes: FILE_MAX_BYTES, expiresAt: "2026-12-25T00:10:00.000Z" });

    const first = await post(given.url, "그림");
    const again = await post(given.url, "다른 그림");

    const { file, ...rest } = await first.json();
    expect(rest).toEqual({ alreadyApplied: false });
    expect(await again.json()).toEqual({ file, alreadyApplied: true });
    expect(await storedCount()).toBe(1);
    const made = await t.run(async (ctx) => await ctx.db.get(file as Id<"attachments">));
    expect(made).toMatchObject({ userId: me, fileName: "사진.PNG", mimeType: "image/png", size: 6, orphanedAt: Date.now() });
  });

  it("keeps one of two files sent at once", async () => {
    const { t, tool, post, storedCount } = await agent();
    const { url } = await tool("upload_note_file", { fileName: "x", mimeType: "text/plain" });
    let end = () => {};
    const slow = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(new TextEncoder().encode("느린 것"));
        end = () => controller.close();
      },
    });

    const first = t.fetch(url.slice(SITE.length), { method: "POST", body: slow, duplex: "half" } as RequestInit);
    await vi.waitFor(() => expect(slow.locked).toBe(true));
    const second = await (await post(url, "빠른 것")).json();
    end();

    expect(await (await first).json()).toEqual({ file: second.file, alreadyApplied: true });
    expect(await storedCount()).toBe(1);
  });

  it("stores a page as no page, for the app opens files where a browser would run it", async () => {
    const { t, tool, post } = await agent();
    const typeOf = async (mimeType: string) => {
      const { url } = await tool("upload_note_file", { fileName: "x", mimeType });
      const { file } = await (await post(url, "<p>")).json();
      return await t.run(async (ctx) => {
        const { storageId } = (await ctx.db.get(file as Id<"attachments">))!;
        return (await ctx.storage.get(storageId))!.type;
      });
    };
    expect(await typeOf("text/html")).toBe("application/octet-stream");
    expect(await typeOf("application/xhtml+xml")).toBe("application/octet-stream");
    expect(await typeOf("image/svg+xml")).toBe("image/svg+xml");
  });

  it("gives a token so many addresses at a time", async () => {
    const { tool } = await agent();
    const ask = () => tool("upload_note_file", { fileName: "x", mimeType: "text/plain" });
    for (let i = 0; i < LIVE_GRANTS_MAX; i++) {
      await ask();
    }

    await expect(ask()).rejects.toThrow(/addresses that still work/u);
    vi.advanceTimersByTime(GRANT_MS);
    await ask();
  });

  it("refuses an empty file and one too large, whatever length it says", async () => {
    const { tool, post, storedCount } = await agent();
    const { url } = await tool("upload_note_file", { fileName: "x", mimeType: "text/plain" });

    expect((await post(url)).status).toBe(400);
    expect((await post(url, new Uint8Array(FILE_MAX_BYTES + 1), { "Content-Length": "1" })).status).toBe(413);
    expect(await storedCount()).toBe(0);
    expect((await post(url, "x")).status).toBe(200);
  });

  it("refuses a name or a type that is none", async () => {
    const { tool } = await agent();
    const refused = async (fileName: string, mimeType: string, why: RegExp) =>
      await expect(tool("upload_note_file", { fileName, mimeType })).rejects.toThrow(why);

    for (const name of [" ", "a/b.png", "a\\b.png", "a\nb.png", "a\u202Egnp.exe", "x".repeat(256)]) {
      await refused(name, "image/png", /fileName/u);
    }
    for (const type of ["", "png", "text/html; charset=utf-8", "image/png\r\nX: y"]) {
      await refused("x", type, /mimeType/u);
    }
  });
});

describe("insert_note_file", () => {
  it("puts the file at the end, and is taken back", async () => {
    const { t, tool, noteOf, blocksOf, upload, indexes } = await agent();
    const note = await noteOf([p("본문"), p()]);
    const file = await upload();
    const args = { note, version: 2, file };

    expect(await tool("insert_note_file", args)).toEqual({ version: 3, alreadyApplied: false });
    expect(await tool("insert_note_file", args)).toEqual({ version: 3, alreadyApplied: true });

    expect(await blocksOf(note)).toEqual([p("본문"), shown(file), p()]);
    expect((await indexes(note)).attachments).toEqual([file]);
    const orphanedAt = () => t.run(async (ctx) => (await ctx.db.get(file as Id<"attachments">))?.orphanedAt ?? null);
    expect(await orphanedAt()).toBeNull();
    expect((await tool("get_note_files", { note })).files).toMatchObject([{ line: 2, file }]);

    await tool("undo_note_edit", { note, version: 3, edit: 3 });
    expect(await blocksOf(note)).toEqual([p("본문"), p()]);
    expect(await orphanedAt()).toBe(Date.now());
  });

  it("puts it under the line named, in the same item, cell or quote, or in place of an empty line", async () => {
    const { tool, noteOf, blocksOf, upload } = await agent();
    const file = await upload();
    const cell = (...content: DocNode[]): DocNode => ({ type: "tableCell", content });
    const table = (...content: DocNode[]): DocNode => ({ type: "table", content: [{ type: "tableRow", content }] });
    const quote = (...content: DocNode[]): DocNode => ({ type: "blockquote", content });
    const cases: [DocNode, number, string, DocNode[]][] = [
      [p(text("굵게", "bold")), 1, "**굵게**", [p(text("굵게", "bold")), shown(file)]],
      [p(), 1, "", [shown(file)]],
      [list([p("하나"), list([p("아래")])]), 1, "하나", [list([p("하나"), shown(file), list([p("아래")])])]],
      [list([p()]), 1, "", [list([p(), shown(file)])]],
      [table(cell(p("칸")), cell(p())), 2, "", [table(cell(p("칸")), cell(shown(file)))]],
      [quote(p("인용")), 1, "인용", [quote(p("인용"), shown(file))]],
    ];
    for (const [i, [block, line, lineText, expected]] of cases.entries()) {
      const note = await noteOf([block, p("뒤")], `노트 ${i}`);
      await tool("insert_note_file", { note, version: 2, file, after: { line, text: lineText } });
      expect(await blocksOf(note)).toEqual([...expected, p("뒤")]);
    }
  });

  it("changes nothing for a file that is not there, a line that has changed, or a 태스크's checkbox", async () => {
    const { them, tool, noteOf, blocksOf, upload, stored, myTask } = await agent();
    const task = await myTask("할 일");
    const checkbox = { type: "taskList", content: [{ type: "taskItem", attrs: { taskId: task }, content: [p()] }] };
    const blocks = [p("본문"), checkbox];
    const note = await noteOf(blocks);
    const file = await upload();
    const theirs = await stored("남의 것", { fileName: "x", mimeType: "text/plain" }, them);
    const refused = async (args: object, why: RegExp) =>
      await expect(tool("insert_note_file", { note, version: 2, file, ...args })).rejects.toThrow(why);

    await refused({ file: theirs }, /File not found/u);
    await refused({ file: "없는 id" }, /File not found/u);
    await refused({ version: 1 }, /at version 2, not 1/u);
    await refused({ after: { line: 1, text: "다른 글" } }, /does not read as/u);
    await refused({ after: { line: 9, text: "" } }, /is not in the note/u);
    await refused({ after: { line: 2, text: "할 일" } }, /checkbox for a task/u);
    expect(await blocksOf(note)).toEqual(blocks);
  });
});

it("gives another's 노트 no address, and none of the tools to a token without 노트", async () => {
  const { t, them, tool, grants } = await agent();
  await expect(tool("get_note_files", { note: await seedNote(t, them) })).rejects.toThrow(/Note not found/u);
  await expect(tool("get_note_files", { note: "x", grantHash: "x" })).rejects.toThrow(/Unknown argument: grantHash/u);
  expect(await grants()).toEqual([]);

  const chatOnly = await anAgent({ scopes: ["chat"] });
  await expect(chatOnly.tool("upload_note_file", { fileName: "x", mimeType: "text/plain" })).rejects.toThrow(
    /lacks the "notes"/u,
  );
});
