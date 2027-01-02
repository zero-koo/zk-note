/// <reference types="vite/client" />
/**
 * The MCP route (ADR-0020), driven the way an agent drives it: JSON-RPC over
 * POST /mcp with an API 토큰. What an agent does must show in the app the
 * same way, under the token's name, and never reach another 소유자's data.
 */
import { describe, expect, it, vi } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedAttachment, seedNote, seedTask, twoOwners } from "./fixtures.test.ts";
import { mcp } from "./mcp.ts";
import type { DocNode } from "./noteDoc.ts";
import { hashToken, newToken, type TokenScope } from "./tokenHash.ts";

const BOT = "오르카 봇";

type Setup = Awaited<ReturnType<typeof twoOwners>>;

/** Two 소유자, the caller holding a token named `BOT`, and an agent's view of the route. */
async function agent() {
  const setup = await twoOwners();
  const token = newToken();
  const tokenId = await setup.asMe.mutation(api.apiTokens.create, { name: BOT, hash: await hashToken(token) });
  let lastId = 0;

  const sent = (body: unknown, auth: string | null = token, headers: Record<string, string> = {}): RequestInit => ({
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(auth === null ? {} : { Authorization: `Bearer ${auth}` }),
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
  const post = (...args: Parameters<typeof sent>) => setup.t.fetch("/mcp", sent(...args));
  const rpc = async (method: string, params?: unknown) => {
    lastId += 1;
    return await (await post({ jsonrpc: "2.0", id: lastId, method, params })).json();
  };
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await rpc("tools/call", { name, arguments: args })).result;
  /** A tool's result, or a throw carrying the error an agent would read. */
  const tool = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await call(name, args);
    if (result.isError) {
      throw new Error(result.content[0].text);
    }
    return result.structuredContent;
  };

  return { ...setup, token, tokenId, sent, post, rpc, call, tool };
}

/** A request the way an agent that speaks 2026-07-28 sends it, as arguments for `post`. */
function stateless(
  method: string,
  params: Record<string, unknown> = {},
  { version = "2026-07-28" } = {},
): [{ params: Record<string, unknown> }, string | undefined, Record<string, string>] {
  const meta = { "io.modelcontextprotocol/protocolVersion": version, "io.modelcontextprotocol/clientCapabilities": {} };
  const headers: Record<string, string> = { "MCP-Protocol-Version": version, "Mcp-Method": method };
  if (typeof params.name === "string") {
    headers["Mcp-Name"] = params.name;
  }
  const body = { jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } };
  return [body, undefined, headers];
}

const theirProject = async (t: Setup["t"], them: Id<"users">) =>
  await t.run(async (ctx) => {
    const projectId = await ctx.db.insert("projects", { userId: them, name: "남의 프로젝트", nextNumber: 2 });
    const taskId = await ctx.db.insert("tasks", {
      userId: them,
      title: "비밀 버그",
      status: "todo",
      tags: [],
      sortOrder: 0,
      updatedAt: 0,
      projectId,
      number: 1,
    });
    return { projectId, taskId };
  });

describe("MCP authentication", () => {
  it("refuses a request with no token", async () => {
    const { post } = await agent();

    const response = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, null);

    expect(response.status).toBe(401);
    expect(response.headers.get("WWW-Authenticate")).toBe("Bearer");
    expect((await response.json()).error).toBeDefined();
  });

  it("refuses a token nobody made", async () => {
    const { post } = await agent();

    const response = await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, newToken());

    expect(response.status).toBe(401);
  });

  it("refuses a token once it is revoked", async () => {
    const { asMe, post, tokenId } = await agent();
    expect((await post({ jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(200);

    await asMe.mutation(api.apiTokens.revoke, { tokenId });

    expect((await post({ jsonrpc: "2.0", id: 2, method: "ping" })).status).toBe(401);
  });

  it("tells a dead token nothing but that, whatever it asks", async () => {
    const { asMe, post, tokenId } = await agent();
    await asMe.mutation(api.apiTokens.revoke, { tokenId });
    const call = (params: unknown) => ({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
    const [, , headers] = stateless("tools/list");

    const answers = await Promise.all([
      post({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      post({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      post({ jsonrpc: "2.0", id: 1, method: "no/such" }),
      post(call({ name: "find_tasks", arguments: {} })),
      post(call({ name: "create_task", arguments: { title: "몰래" } })),
      post(call({ name: "find_tasks", arguments: { nope: 1 } })),
      post(call({ name: "no_such_tool" })),
      post("{not json"),
      post([]),
      post({ jsonrpc: "2.0", id: 1, result: {} }),
      post({ jsonrpc: "2.0" }),
      post(...stateless("server/discover")),
      post(...stateless("tools/list")),
      post(...stateless("tools/call", { name: "find_tasks", arguments: {} })),
      post(...stateless("tools/list", {}, { version: "2030-01-01" })),
      post({ jsonrpc: "2.0", id: 1, method: "server/discover" }, undefined, headers),
    ]);

    const seen = await Promise.all(answers.map(async (answer) => [answer.status, (await answer.json()).error.code]));
    expect(seen).toEqual(answers.map(() => [401, -32_001]));
    expect(await asMe.query(api.tasks.list, {})).toEqual([]);
  });

  it("answers a notification the same with any token, and refuses it with none", async () => {
    const { post } = await agent();
    const notification = { jsonrpc: "2.0", method: "notifications/initialized" };

    const stranger = await post(notification, newToken());
    expect([stranger.status, await stranger.text()]).toEqual([202, ""]);
    expect((await post(notification, null)).status).toBe(401);
  });
});

describe("the functions a request runs, each of which Convex counts", () => {
  type Sent = Parameters<Awaited<ReturnType<typeof agent>>["post"]>;
  /** Sends a request to the route itself: only its own `ctx` shows what it runs. `failing` makes the tool break before it looks at the token. */
  const watched = async (
    [body, auth, headers]: Sent,
    { failing = false, scopes = undefined as TokenScope[] | undefined } = {},
  ) => {
    const { t, asMe, sent } = await agent();
    const token = newToken();
    await asMe.mutation(api.apiTokens.create, { name: "재는 봇", hash: await hashToken(token), scopes });
    let run = 0;
    const running =
      <Args>(real: (ref: never, args: Args) => Promise<unknown>) =>
      async (ref: unknown, args: Args) => {
        run += 1;
        if (failing && run === 1) {
          throw new Error("Refused by Convex");
        }
        return await real(ref as never, args);
      };
    const ctx = { runQuery: running(t.query as never), runMutation: running(t.mutation as never) };
    const route = mcp as unknown as { _handler: (ctx: unknown, request: Request) => Promise<Response> };
    const response = await route._handler(ctx, new Request("https://test/mcp", sent(body, auth ?? token, headers)));
    return { status: response.status, run };
  };
  const handshake = (method: string, params = {}): Sent => [{ jsonrpc: "2.0", id: 1, method, params }];
  const finding = { name: "find_tasks", arguments: {} };

  it.each<[string, Sent, number]>([
    ["server/discover", stateless("server/discover"), 1],
    ["tools/list", stateless("tools/list"), 1],
    ["initialize", handshake("initialize"), 1],
    ["tools/list after a handshake", handshake("tools/list"), 1],
    ["a notification", [{ jsonrpc: "2.0", method: "notifications/initialized" }], 0],
    ["a tool", stateless("tools/call", finding), 1],
    ["a tool after a handshake", handshake("tools/call", finding), 1],
  ])("%s", async (_name, sent, run) => {
    expect((await watched(sent)).run).toBe(run);
  });

  it("notes what a 봇 with the 대화 permission does in one more", async () => {
    expect((await watched(handshake("tools/call", finding), { scopes: ["chat"] })).run).toBe(2);
  });

  it("checks the token when a tool broke before it did", async () => {
    const call = { jsonrpc: "2.0", id: 1, method: "tools/call", params: finding };
    const silent = vi.spyOn(console, "error").mockReturnValue();
    expect(await watched([call, newToken()], { failing: true })).toEqual({ status: 401, run: 2 });
    expect(await watched([call], { failing: true })).toEqual({ status: 200, run: 2 });
    silent.mockRestore();
  });
});

describe("MCP 2026-07-28, which has no handshake", () => {
  const read = async (response: Response) => ({ status: response.status, ...(await response.json()) });
  const complete = {
    resultType: "complete",
    _meta: { "io.modelcontextprotocol/serverInfo": { name: "zk-note", version: expect.any(String) } },
  };

  it("says what it speaks, and may be remembered for this token alone", async () => {
    const { post } = await agent();

    const { status, result } = await read(await post(...stateless("server/discover")));

    expect(status).toBe(200);
    expect(result).toMatchObject({ ...complete, capabilities: { tools: {} }, cacheScope: "private" });
    expect(result.supportedVersions).toContain("2026-07-28");
    expect(result.ttlMs).toBeGreaterThan(0);
  });

  it("has an agent ask for the tools again within minutes, as nothing tells it that they changed", async () => {
    const { post } = await agent();

    const { result: discovered } = await read(await post(...stateless("server/discover")));
    const { result: listed } = await read(await post(...stateless("tools/list")));

    expect(discovered.capabilities).toEqual({ tools: {} });
    expect(listed.ttlMs).toBeGreaterThan(0);
    expect(listed.ttlMs).toBeLessThanOrEqual(5 * 60 * 1000);
  });

  it("lists the tools and calls them as the versions before do", async () => {
    const { post, rpc } = await agent();

    const { result: listed } = await read(await post(...stateless("tools/list")));
    expect(listed).toMatchObject({ ...complete, cacheScope: "private" });
    expect(listed.tools).toEqual((await rpc("tools/list")).result.tools);

    const made = await read(await post(...stateless("tools/call", { name: "create_task", arguments: { title: "새 일" } })));
    expect(made.result).toMatchObject({ ...complete, structuredContent: { title: "새 일" } });
    const wrong = await read(await post(...stateless("tools/call", { name: "create_task", arguments: {} })));
    expect(wrong).toMatchObject({ status: 200, result: { ...complete, isError: true } });
  });

  it("shakes hands with whoever asks to, whatever its header says", async () => {
    const { post } = await agent();
    const hello = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-11-25" } };

    const { status, result } = await read(await post(hello, undefined, { "MCP-Protocol-Version": "2026-07-28" }));

    expect([status, result.protocolVersion]).toEqual([200, "2025-11-25"]);
  });

  it("reads a tool's name that came encoded", async () => {
    const { post } = await agent();
    const [body, auth, headers] = stateless("tools/call", { name: "find_tasks", arguments: {} });

    const response = await post(body, auth, { ...headers, "Mcp-Name": `=?base64?${btoa("find_tasks")}?=` });

    expect(response.status).toBe(200);
  });

  it("refuses what the version has it refuse", async () => {
    const { post } = await agent();
    const [body, auth, headers] = stateless("tools/call", { name: "find_tasks", arguments: {} });
    const { "Mcp-Method": _left, ...withoutMethod } = headers;
    const noCapabilities = {
      ...body,
      params: { ...body.params, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
    };

    expect(await read(await post(body, auth, { ...headers, "Mcp-Name": "delete_task" }))).toMatchObject({
      status: 400,
      error: { code: -32_020 },
    });
    expect(await read(await post(body, auth, withoutMethod))).toMatchObject({ status: 400, error: { code: -32_020 } });
    expect(await read(await post(noCapabilities, auth, headers))).toMatchObject({ status: 400, error: { code: -32_602 } });
    expect(await read(await post(...stateless("tools/list", {}, { version: "2030-01-01" })))).toMatchObject({
      status: 400,
      error: { code: -32_022, data: { supported: expect.arrayContaining(["2026-07-28"]), requested: "2030-01-01" } },
    });
    const olderInBody = stateless("tools/list", {}, { version: "2025-11-25" });
    expect(await read(await post(olderInBody[0], auth, stateless("tools/list")[2]))).toMatchObject({
      status: 400,
      error: { code: -32_020 },
    });
    expect(await read(await post(...stateless("initialize")))).toMatchObject({ status: 404, error: { code: -32_601 } });
  });
});

describe("MCP protocol", () => {
  it("echoes a protocol version it knows and offers the latest otherwise", async () => {
    const { rpc } = await agent();

    const known = await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test" } });
    const unknown = await rpc("initialize", { protocolVersion: "1999-01-01" });

    expect(known.result).toMatchObject({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "zk-note" },
    });
    expect(unknown.result.protocolVersion).toBe("2025-11-25");
  });

  it("lists the nine tools, each with an input schema", async () => {
    const { rpc } = await agent();

    const { tools } = (await rpc("tools/list")).result;

    expect(tools.map((t: { name: string }) => t.name).sort()).toEqual([
      "comment_task",
      "create_project",
      "create_task",
      "delete_task",
      "find_tasks",
      "get_task",
      "list_projects",
      "update_project",
      "update_task",
    ]);
    const create = tools.find((t: { name: string }) => t.name === "create_task");
    expect(create.inputSchema).toMatchObject({
      type: "object",
      required: ["title"],
      properties: {
        title: { type: "string" },
        status: { enum: ["draft", "todo", "in_progress", "in_review", "done", "canceled"] },
        links: { type: "array", items: { type: "object", required: ["url"] } },
      },
    });
    expect(create.inputSchema.properties.parent.description).toMatch(/project#number/u);
    const update = tools.find((t: { name: string }) => t.name === "update_task");
    expect(update.inputSchema.properties.dueDate).toMatchObject({ anyOf: [{ type: "string" }, { type: "null" }] });
  });

  it("accepts a notification without answering it", async () => {
    const { post } = await agent();

    const response = await post({ jsonrpc: "2.0", method: "notifications/initialized" });

    expect(response.status).toBe(202);
    expect(await response.text()).toBe("");
  });

  it("answers JSON-RPC errors for an unknown method, bad JSON and a batch", async () => {
    const { rpc, post } = await agent();

    expect((await rpc("resources/list")).error.code).toBe(-32_601);

    const garbled = await post("{not json");
    expect(garbled.status).toBe(400);
    expect((await garbled.json()).error.code).toBe(-32_700);

    const batch = await post([{ jsonrpc: "2.0", id: 1, method: "ping" }]);
    expect(batch.status).toBe(400);
    expect((await batch.json()).error.code).toBe(-32_600);
  });

  it("takes POST only", async () => {
    const { t, token } = await agent();

    const response = await t.fetch("/mcp", { method: "GET", headers: { Authorization: `Bearer ${token}` } });

    expect(response.status).toBe(405);
  });
});

describe("MCP tools", () => {
  it("creates a 태스크 in a 프로젝트 that the app shows as the token's", async () => {
    const { asMe, tool } = await agent();
    await asMe.mutation(api.projects.create, { name: "zk-note" });

    const created = await tool("create_task", {
      title: "MCP 서버",
      project: "zk-note",
      kind: "feature",
      detail: "첫 줄\n\n셋째 줄",
      dueDate: "2027-01-05",
      links: [{ url: "https://github.com/zero-koo/zk-note/pull/84" }],
    });
    expect(created).toMatchObject({ ref: "zk-note#1", project: "zk-note", number: 1, title: "MCP 서버" });

    const read = await tool("get_task", { task: "zk-note#1" });
    expect(read).toMatchObject({
      id: created.id,
      createdBy: BOT,
      detail: "첫 줄\n\n셋째 줄",
      kind: "feature",
      dueDate: "2027-01-05",
      links: [{ url: "https://github.com/zero-koo/zk-note/pull/84" }],
      deleted: false,
    });

    const inApp = await asMe.query(api.tasks.get, { taskId: created.id });
    expect(inApp?.task.createdBy).toBe(BOT);
    expect(JSON.parse(inApp?.task.detail ?? "")).toEqual([
      { type: "paragraph", content: [{ type: "text", text: "첫 줄" }] },
      { type: "paragraph", content: [{ type: "text", text: "셋째 줄" }] },
    ]);
  });

  it("reads a detail still stored in markdown as it is", async () => {
    const { t, me, tool } = await agent();
    const taskId = await seedTask(t, me, "옛 태스크");
    await t.run(async (ctx) => await ctx.db.patch(taskId, { detail: "- 옛 상세\n- 둘째" }));

    expect(await tool("get_task", { task: taskId })).toMatchObject({ detail: "- 옛 상세\n- 둘째" });
  });

  it("puts a status change and a comment on the timeline under the token's name", async () => {
    const { asMe, tool } = await agent();
    const { id } = await tool("create_task", { title: "리뷰할 일" });

    await tool("update_task", { task: id, status: "in_review" });
    await tool("comment_task", { task: id, body: "PR 올렸습니다" });

    const { timeline } = await tool("get_task", { task: id });
    expect(timeline).toMatchObject([
      { kind: "status", from: "todo", to: "in_review", author: BOT },
      { kind: "comment", body: "PR 올렸습니다", author: BOT },
    ]);
    const inApp = await asMe.query(api.taskEvents.list, { taskId: id });
    expect(inApp.map((event) => event.author)).toEqual([BOT, BOT]);
  });

  it("changes several fields at once, and clears what null clears", async () => {
    const { asMe, tool } = await agent();
    await asMe.mutation(api.projects.create, { name: "zk-note" });
    const blocker = await tool("create_task", { title: "선행" });
    const { id } = await tool("create_task", { title: "본 작업", dueDate: "2027-01-05", project: "zk-note" });

    const updated = await tool("update_task", {
      task: id,
      title: "본 작업 (수정)",
      dueDate: null,
      project: null,
      tags: ["mcp"],
      addBlockers: [blocker.id],
    });

    expect(updated).toMatchObject({ ref: id, title: "본 작업 (수정)", dueDate: null, project: null, tags: ["mcp"] });
    const read = await tool("get_task", { task: id });
    expect(read.blockers).toMatchObject([{ id: blocker.id, closed: false }]);
    expect(read.blocked).toBe(true);
  });

  it("reads and writes the 시각 of a 기한, and goes on as before for those who write only the day", async () => {
    const { tool, call } = await agent();
    const { id } = await tool("create_task", { title: "회의", dueDate: "2027-01-05", dueTime: "15:00" });
    const read = async () => {
      const { dueDate, dueTime } = await tool("get_task", { task: id });
      return [dueDate, dueTime];
    };
    expect(await read()).toEqual(["2027-01-05", "15:00"]);
    await tool("update_task", { task: id, dueDate: "2027-01-06" });
    expect(await read()).toEqual(["2027-01-06", "15:00"]);
    await tool("update_task", { task: id, dueTime: "09:30" });
    expect(await read()).toEqual(["2027-01-06", "09:30"]);
    await tool("update_task", { task: id, dueTime: null });
    expect(await read()).toEqual(["2027-01-06", null]);
    await tool("update_task", { task: id, dueTime: "09:30" });
    await tool("update_task", { task: id, dueDate: null });
    expect(await read()).toEqual([null, null]);

    const noDay = await call("update_task", { task: id, dueTime: "09:30" });
    expect(noDay.isError).toBe(true);
    expect(noDay.content[0].text).toMatch(/due date/u);
    const noTime = await call("update_task", { task: id, dueDate: "2027-01-05", dueTime: "3pm" });
    expect(noTime.content[0].text).toMatch(/HH:MM/u);
    expect(await read()).toEqual([null, null]);
  });

  it("applies none of an update when one part of it is refused", async () => {
    const { tool } = await agent();
    const { id } = await tool("create_task", { title: "그대로" });

    await expect(tool("update_task", { task: id, title: "바뀜", addBlockers: [id] })).rejects.toThrow(/block itself/u);

    expect((await tool("get_task", { task: id })).title).toBe("그대로");
  });

  it("finds 태스크 by title words, 프로젝트 and status, closed ones only when asked", async () => {
    const { asMe, tool } = await agent();
    await asMe.mutation(api.projects.create, { name: "zk-note" });
    await tool("create_task", { title: "캘린더 버그", project: "zk-note" });
    await tool("create_task", { title: "캘린더 디자인" });
    const done = await tool("create_task", { title: "끝난 일", project: "zk-note", status: "done" });

    const titles = async (args: Record<string, unknown>) =>
      (await tool("find_tasks", args)).tasks.map((task: { title: string }) => task.title).sort();

    expect(await titles({ query: "캘린더" })).toEqual(["캘린더 디자인", "캘린더 버그"]);
    expect(await titles({ project: "zk-note" })).toEqual(["캘린더 버그"]);
    expect(await titles({ project: "zk-note", includeClosed: true })).toEqual(["끝난 일", "캘린더 버그"]);
    expect(await titles({ status: "done" })).toEqual(["끝난 일"]);
    expect(await titles({ status: ["done", "todo"], limit: 1 })).toHaveLength(1);
    expect((await tool("find_tasks", { status: "done" })).tasks[0]).toMatchObject({ ref: "zk-note#2", id: done.id });
  });

  describe("in a 프로젝트 with more 태스크 than are read at a time", () => {
    /** 태스크 1 to `count` of 프로젝트 `p`, each named by its 번호. Those `isTodo` picks are `todo`, the rest `other`. */
    const project = async (count: number, isTodo: (number: number) => boolean, other: "done" | "draft" = "done") => {
      const { t, me, tool } = await agent();
      await t.run(async (ctx) => {
        const projectId = await ctx.db.insert("projects", { userId: me, name: "p", nextNumber: count + 1 });
        for (let number = 1; number <= count; number++) {
          const status = isTodo(number) ? "todo" : other;
          const place = { projectId, number, sortOrder: number, updatedAt: 0 };
          await ctx.db.insert("tasks", { userId: me, title: `일 ${number}`, status, tags: [], ...place });
        }
      });
      return async (args: Record<string, unknown>) => {
        const { tasks, cut } = await tool("find_tasks", { project: "p", ...args });
        return { numbers: tasks.map((task: { number: number }) => task.number), cut };
      };
    };

    const run = (from: number, to: number) => Array.from({ length: from - to + 1 }, (_, i) => from - i);

    it("finds the open ones however old, newest 번호 first", async () => {
      const find = await project(250, (number) => number <= 2 || number === 240);

      expect(await find({})).toEqual({ numbers: [240, 2, 1], cut: false });
      expect(await find({ status: ["todo", "in_progress"] })).toEqual({ numbers: [240, 2, 1], cut: false });
      expect(await find({ status: "draft" })).toEqual({ numbers: [], cut: false });
    });

    it("gives open and closed ones as one run of 번호, and says that there are more", async () => {
      const oldOnesOpen = await project(250, (number) => number <= 100);

      expect(await oldOnesOpen({ includeClosed: true, limit: 200 })).toEqual({ numbers: run(250, 51), cut: true });
      expect(await oldOnesOpen({ includeClosed: true, limit: 5 })).toEqual({ numbers: run(250, 246), cut: true });
      expect(await oldOnesOpen({ status: "done", limit: 200 })).toEqual({ numbers: run(250, 101), cut: false });
      expect(await oldOnesOpen({ status: ["todo", "todo"], limit: 200 })).toEqual({ numbers: run(100, 1), cut: false });
    });

    it("gives them all when they are no more than are read, however many are open", async () => {
      const mostlyOpen = await project(120, (number) => number > 10);
      expect(await mostlyOpen({ includeClosed: true, limit: 200 })).toEqual({ numbers: run(120, 1), cut: false });

      const full = await project(200, () => true);
      expect(await full({ limit: 200 })).toEqual({ numbers: run(200, 1), cut: false });
    });

    it("gives the newest open ones when there are too many, whatever their status", async () => {
      const find = await project(250, (number) => number <= 200, "draft");

      expect(await find({ limit: 200 })).toEqual({ numbers: run(250, 51), cut: true });
    });

    it("counts one moved here as the newest, though it was made before the others", async () => {
      const { t, me, tool } = await agent();
      const moved = await tool("create_task", { title: "옮길 일" });
      await t.run(async (ctx) => {
        const projectId = await ctx.db.insert("projects", { userId: me, name: "p", nextNumber: 202 });
        for (let number = 1; number <= 201; number++) {
          const place = { projectId, number, sortOrder: number, updatedAt: 0 };
          await ctx.db.insert("tasks", { userId: me, title: `일 ${number}`, status: "todo", tags: [], ...place });
        }
      });
      await tool("update_task", { task: moved.id, project: "p" });

      const { tasks, cut } = await tool("find_tasks", { project: "p", limit: 200 });

      expect(tasks.map((task: { number: number }) => task.number)).toEqual(run(202, 3));
      expect(cut).toBe(true);
    });

    it("says that there are more than it gives", async () => {
      const find = await project(3, () => true);

      expect(await find({ limit: 2 })).toEqual({ numbers: [3, 2], cut: true });
      expect(await find({ limit: 3 })).toEqual({ numbers: [3, 2, 1], cut: false });
      const many = await project(201, () => true);
      expect((await many({ limit: 200 })).cut).toBe(true);
      expect((await many({ query: "일", limit: 200 })).cut).toBe(true);
    });
  });

  it("makes 완료 조건, reads them, and changes one without touching the others", async () => {
    const { asMe, tool, call } = await agent();
    const made = await tool("create_task", { title: "티켓", criteria: ["재현된다", "고쳐진다", "문서가 맞다"] });
    expect(made.criteria.map((c: { text: string; done: boolean }) => [c.text, c.done])).toEqual([
      ["재현된다", false],
      ["고쳐진다", false],
      ["문서가 맞다", false],
    ]);
    const [first, second, third] = made.criteria.map((c: { id: string }) => c.id);
    await asMe.mutation(api.criteria.update, { taskId: made.id, id: first, done: true });

    await tool("update_task", { task: made.id, updateCriteria: [{ id: second, done: true }] });
    await tool("update_task", {
      task: made.id,
      updateCriteria: [{ id: second, text: "다시 고쳐진다" }],
      removeCriteria: [third],
      addCriteria: ["테스트가 있다"],
    });

    const read = await tool("get_task", { task: made.id });
    expect(read.criteria).toEqual([
      { id: first, text: "재현된다", done: true },
      { id: second, text: "다시 고쳐진다", done: true },
      { id: expect.any(String), text: "테스트가 있다", done: false },
    ]);
    expect(read).toMatchObject({ status: "todo", children: [] });
    expect((await tool("find_tasks", { includeClosed: true })).tasks).toHaveLength(1);

    const gone = await call("update_task", { task: made.id, title: "바뀜", updateCriteria: [{ id: third, done: true }] });
    expect(gone).toMatchObject({ isError: true });
    expect(gone.content[0].text).toContain("Criterion not found");
    expect((await tool("get_task", { task: made.id })).title).toBe("티켓");
  });

  it("still makes a 하위 태스크 with parent, which get_task gives among children", async () => {
    const { asMe, tool } = await agent();
    await asMe.mutation(api.projects.create, { name: "zk-note" });
    await tool("create_task", { title: "티켓", project: "zk-note" });
    const child = await tool("create_task", { title: "하위", parent: "zk-note#1" });
    expect(child).toMatchObject({ parent: "zk-note#1", project: null, criteria: [] });
    expect((await tool("get_task", { task: "zk-note#1" })).children).toMatchObject([{ id: child.id, title: "하위" }]);
  });

  it("moves a deleted 태스크 to the 휴지통, out of every list", async () => {
    const { asMe, tool } = await agent();
    const { id } = await tool("create_task", { title: "지울 일" });

    await tool("delete_task", { task: id });

    expect((await tool("find_tasks", {})).tasks).toEqual([]);
    expect(await asMe.query(api.tasks.list, {})).toEqual([]);
    expect((await asMe.query(api.tasks.trashed, {})).map((task) => task._id)).toEqual([id]);
    expect((await tool("get_task", { task: id })).deleted).toBe(true);
  });

  it("lists the 소유자's 프로젝트 with the number each takes next", async () => {
    const { t, asMe, them, tool } = await agent();
    await asMe.mutation(api.projects.create, { name: "zk-note" });
    await theirProject(t, them);

    expect(await tool("list_projects")).toEqual({ projects: [{ name: "zk-note", nextNumber: 1, color: null }] });
  });

  it("leaves a 보관 프로젝트 out and gives it no new 태스크, but still reaches those it holds by 번호", async () => {
    const { asMe, tool, call } = await agent();
    const old = await asMe.mutation(api.projects.create, { name: "old" });
    await asMe.mutation(api.projects.create, { name: "zk-note" });
    await tool("create_task", { title: "남은 일", project: "old" });
    await asMe.mutation(api.projects.setArchived, { projectId: old, archived: true });

    expect(await tool("list_projects")).toEqual({ projects: [{ name: "zk-note", nextNumber: 1, color: null }] });
    const refused = await call("create_task", { title: "x", project: "old" });
    expect(refused.isError).toBe(true);
    expect(refused.content[0].text).toMatch(/old is archived/u);

    expect(await tool("get_task", { task: "old#1" })).toMatchObject({ title: "남은 일" });
    expect(await tool("update_task", { task: "old#1", status: "done" })).toMatchObject({ status: "done" });
    expect((await tool("find_tasks", { project: "old", includeClosed: true })).tasks).toHaveLength(1);
  });

  it("makes a 프로젝트 that takes 태스크 at once and shows in the app", async () => {
    const { asMe, tool } = await agent();

    expect(await tool("create_project", { name: " 새 앱 " })).toEqual({
      name: "새 앱",
      nextNumber: 1,
      color: null,
      archived: false,
    });

    expect(await tool("create_task", { title: "첫 일", project: "새 앱" })).toMatchObject({ ref: "새 앱#1" });
    expect((await asMe.query(api.projects.list, {})).map((project) => project.name)).toEqual(["새 앱"]);
  });

  it("refuses an empty name and one taken, by a 보관 프로젝트 too, for a new 프로젝트 and a renamed one", async () => {
    const { asMe, tool } = await agent();
    const old = await asMe.mutation(api.projects.create, { name: "old" });
    await asMe.mutation(api.projects.setArchived, { projectId: old, archived: true });
    await tool("create_project", { name: "zk-note" });
    await tool("create_project", { name: "other" });

    for (const [name, reason] of [
      ["old", /already exists/u],
      [" zk-note ", /already exists/u],
      [" ", /empty/u],
    ] as const) {
      await expect(tool("create_project", { name })).rejects.toThrow(reason);
      await expect(tool("update_project", { project: "other", name, archived: true })).rejects.toThrow(reason);
    }
    expect(await tool("list_projects", { includeArchived: true })).toEqual({
      projects: [
        { name: "old", nextNumber: 1, color: null, archived: true },
        { name: "other", nextNumber: 1, color: null, archived: false },
        { name: "zk-note", nextNumber: 1, color: null, archived: false },
      ],
    });
  });

  it("renames a 프로젝트, whose 태스크 are then found by the new name only", async () => {
    const { tool } = await agent();
    await tool("create_project", { name: "옛 이름" });
    await tool("create_task", { title: "일", project: "옛 이름" });

    expect(await tool("update_project", { project: "옛 이름", name: "새 이름" })).toEqual({
      name: "새 이름",
      nextNumber: 2,
      color: null,
      archived: false,
    });

    expect(await tool("get_task", { task: "새 이름#1" })).toMatchObject({ title: "일" });
    await expect(tool("get_task", { task: "옛 이름#1" })).rejects.toThrow(/Task not found/u);
  });

  it("takes a 프로젝트 name with slashes everywhere it takes a name", async () => {
    const { tool } = await agent();

    for (const name of ["zk", "zk/note", "/zk/"]) {
      expect(await tool("create_project", { name })).toMatchObject({ name });
      const made = await tool("create_task", { title: `${name} 일`, project: name });
      expect(made.ref).toBe(`${name}#1`);
      expect(await tool("get_task", { task: made.ref })).toMatchObject({ id: made.id, project: name });
      expect((await tool("find_tasks", { project: name })).tasks).toMatchObject([{ id: made.id }]);
    }

    await tool("update_project", { project: "zk/note", name: "zk/a/note" });
    expect(await tool("get_task", { task: "zk/a/note#1" })).toMatchObject({ title: "zk/note 일" });
    expect((await tool("list_projects")).projects.map(({ name }: { name: string }) => name).sort()).toEqual([
      "/zk/",
      "zk",
      "zk/a/note",
    ]);
  });

  it("puts a 프로젝트 in 보관, finds it there and brings it back", async () => {
    const { asMe, tool } = await agent();
    await tool("create_project", { name: "zk-note" });

    expect(await tool("update_project", { project: "zk-note", archived: true })).toMatchObject({ archived: true });
    expect((await asMe.query(api.projects.overview, {}))[0].archived).toBe(true);
    expect(await tool("list_projects")).toEqual({ projects: [] });
    await expect(tool("create_task", { title: "x", project: "zk-note" })).rejects.toThrow(/is archived.*Unarchive it first/u);
    await expect(tool("update_project", { project: "zk", archived: false })).rejects.toThrow("Projects: zk-note (archived)");

    const { projects } = await tool("list_projects", { includeArchived: true });
    expect(projects).toEqual([{ name: "zk-note", nextNumber: 1, color: null, archived: true }]);
    await tool("update_project", { project: projects[0].name, archived: false });

    expect(await tool("create_task", { title: "x", project: "zk-note" })).toMatchObject({ ref: "zk-note#1" });
  });

  it("gives a 프로젝트 a color, changes it and takes it away", async () => {
    const { asMe, tool } = await agent();
    const inApp = async () => (await asMe.query(api.projects.list, {}))[0].color;

    expect(await tool("create_project", { name: "zk-note", color: "green" })).toMatchObject({ color: "green" });
    expect(await inApp()).toBe("green");
    expect(await tool("update_project", { project: "zk-note", color: "pink" })).toMatchObject({ color: "pink" });
    expect(await tool("update_project", { project: "zk-note", archived: false })).toMatchObject({ color: "pink" });
    expect(await tool("list_projects")).toMatchObject({ projects: [{ color: "pink" }] });

    await expect(tool("update_project", { project: "zk-note", color: "blue" })).rejects.toThrow(/color/u);
    expect(await tool("update_project", { project: "zk-note", color: null })).toMatchObject({ color: null });
    expect(await inApp()).toBeUndefined();
  });

  it("answers a refused call as a tool error the agent can read", async () => {
    const { asMe, call } = await agent();
    await asMe.mutation(api.projects.create, { name: "zk-note" });

    const unknownProject = await call("create_task", { title: "x", project: "없음" });
    expect(unknownProject.isError).toBe(true);
    expect(unknownProject.content[0].text).toMatch(/Unknown project: 없음.*zk-note/u);

    const badArgument = await call("create_task", { title: "x", status: "finished" });
    expect(badArgument.isError).toBe(true);
    expect(badArgument.content[0].text).toMatch(/status/u);

    const strayArgument = await call("create_task", { title: "x", tokenHash: "0".repeat(64) });
    expect(strayArgument.isError).toBe(true);

    const badDate = await call("create_task", { title: "x", dueDate: "다음 주" });
    expect(badDate.content[0].text).toMatch(/YYYY-MM-DD/u);
  });
});

describe("a detail holding what Markdown cannot", () => {
  const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text }] });

  /** A 태스크 whose detail the 소유자 wrote in the app: a line of text, then `blocks`. */
  async function withDetail(makeBlocks: (made: { attachment: Id<"attachments">; child: Id<"tasks"> }) => object[]) {
    const setup = await agent();
    const { t, asMe, me } = setup;
    const { attachment } = await seedAttachment(t, me, await seedNote(t, me));
    const child = await seedTask(t, me, "하위");
    const taskId = await asMe.mutation(api.tasks.create, { title: "화면 버그" });
    const blocks = [paragraph("재현 화면"), ...makeBlocks({ attachment, child })];
    await asMe.mutation(api.tasks.saveDetail, { taskId, baseVersion: 0, detail: JSON.stringify(blocks), saveKey: "app" });
    const stored = async () => JSON.parse((await asMe.query(api.tasks.get, { taskId }))?.task.detail ?? "null");
    const orphanedAt = async () => (await t.run(async (ctx) => await ctx.db.get(attachment)))?.orphanedAt;
    return { ...setup, taskId, attachment, blocks, stored, orphanedAt };
  }
  const attachmentBlock = (attachmentId: string) => ({ type: "attachment", attrs: { attachmentId } });
  const link = (text: string, href: string) => ({
    type: "paragraph",
    content: [{ type: "text", text, marks: [{ type: "link", attrs: { href } }] }],
  });

  it("refuses to overwrite a detail showing an 첨부, says why, and orphans nothing", async () => {
    const { call, taskId, blocks, stored, orphanedAt } = await withDetail(({ attachment }) => [attachmentBlock(attachment)]);

    const result = await call("update_task", { task: taskId, title: "바뀐 제목", detail: "새 상세" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/attachments.*appendDetail/u);
    expect(await stored()).toEqual(blocks);
    expect(await orphanedAt()).toBeUndefined();
    expect((await call("get_task", { task: taskId })).structuredContent.title).toBe("화면 버그");
  });

  it("refuses for an 첨부 nested in a list, a checkbox, a merged cell and a link out of reach too", async () => {
    const holders = [
      ({ attachment }: { attachment: string }) => ({
        type: "bulletList",
        content: [{ type: "listItem", content: [paragraph("항목"), attachmentBlock(attachment)] }],
      }),
      () => ({
        type: "table",
        content: [
          { type: "tableRow", content: [{ type: "tableHeader", attrs: { colspan: 2 }, content: [paragraph("합친 칸")] }] },
        ],
      }),
      ({ child }: { child: string }) => ({
        type: "taskList",
        content: [{ type: "taskItem", attrs: { taskId: child }, content: [{ type: "paragraph" }] }],
      }),
      () => link("설계 문서", "docs/spec.md"),
    ];
    for (const holder of holders) {
      const { call, taskId, blocks, stored } = await withDetail((made) => [holder(made)]);

      expect((await call("update_task", { task: taskId, detail: "" })).isError).toBe(true);
      expect(await stored()).toEqual(blocks);
    }
  });

  it("appends to it, keeping every block and orphaning nothing", async () => {
    const { tool, taskId, blocks, stored, orphanedAt } = await withDetail(({ attachment }) => [attachmentBlock(attachment)]);

    await tool("update_task", { task: taskId, appendDetail: "원인\n캐시" });

    expect(await stored()).toEqual([
      ...blocks,
      { type: "paragraph", content: [{ type: "text", text: "원인" }, { type: "hardBreak" }, { type: "text", text: "캐시" }] },
    ]);
    expect(await orphanedAt()).toBeUndefined();
  });

  it("tells an agent reading it which 첨부 it shows", async () => {
    const { tool, taskId } = await withDetail(({ attachment }) => [attachmentBlock(attachment)]);

    expect(await tool("get_task", { task: taskId })).toMatchObject({
      attachments: [{ fileName: "secret.png", mimeType: "image/png", size: 9 }],
      notInDetail: ["attachments"],
    });
  });

  it("still overwrites a detail of formatted text and bare URLs", async () => {
    const { tool, taskId, stored } = await withDetail(() => [
      { type: "heading", attrs: { level: 2 }, content: [{ type: "text", text: "제목", marks: [{ type: "bold" }] }] },
      link("https://example.com/", "https://example.com/"),
    ]);

    await tool("update_task", { task: taskId, detail: "새 상세" });

    expect(await stored()).toEqual([paragraph("새 상세")]);
  });
});

describe("a detail in Markdown", () => {
  const MARKDOWN = [
    "## 할 일",
    "**중요(필수)**는 `코드` 와 [링크](https://example.com/a) 로 적는다\nhttps://example.com/b",
    "- [ ] 여권\n- [x] 충전기\n  1. 케이블",
    "```ts\nconst a = 1;\n```",
    "| 가 | 나 |\n| --- | --: |\n| ~~1~~ | *2* |",
    "> 인용",
    "---",
    "끝",
  ].join("\n\n");
  const line = (text: string) => ({ type: "paragraph", content: text === "" ? undefined : [{ type: "text", text }] });
  const kinds = (blocks: { type: string }[]) => blocks.map(({ type }) => type);

  async function inApp() {
    const setup = await agent();
    const { asMe, t, tool } = setup;
    const stored = async (taskId: Id<"tasks">) =>
      JSON.parse((await asMe.query(api.tasks.get, { taskId }))?.task.detail ?? "null");
    /** A detail the 소유자 saves from the app. */
    const save = async (taskId: Id<"tasks">, baseVersion: number, blocks: object[]) =>
      await asMe.mutation(api.tasks.saveDetail, {
        taskId,
        baseVersion,
        detail: JSON.stringify(blocks),
        saveKey: `app-${baseVersion}`,
      });
    /** A 태스크 an agent made before its Markdown was read. */
    const oldTask = async (text: string): Promise<Id<"tasks">> => {
      const { id } = await tool("create_task", { title: "옛 일" });
      const detail = JSON.stringify(text.split("\n").map(line));
      await t.run(async (ctx) => await ctx.db.patch(id as Id<"tasks">, { detail, detailSaveKey: undefined }));
      return id;
    };
    return { ...setup, stored, save, oldTask };
  }

  it("is stored as blocks, making no 태스크, and reads as it was written", async () => {
    const { t, tool, stored } = await inApp();
    const { id } = await tool("create_task", { title: "정리", detail: MARKDOWN });

    const blocks = await stored(id);
    expect(kinds(blocks)).toEqual([
      ...["heading", "paragraph", "bulletList", "codeBlock", "table", "blockquote", "horizontalRule", "paragraph"],
    ]);
    expect(blocks[2].content.map((item: DocNode) => item.attrs?.checked)).toEqual([false, true]);
    expect(await t.run(async (ctx) => (await ctx.db.query("tasks").collect()).length)).toBe(1);
    expect(await tool("get_task", { task: id })).toMatchObject({ detail: MARKDOWN, notInDetail: [] });

    await tool("update_task", { task: id, detail: MARKDOWN });
    expect(await stored(id)).toEqual(blocks);
  });

  it("is refused with a table that would lose a cell", async () => {
    const { tool, stored } = await inApp();
    const { id } = await tool("create_task", { title: "표", detail: "글" });
    const before = await stored(id);
    const table = "| 명령 | 뜻 |\n| --- | --- |\n| `a|b` | 잇기 |";

    await expect(tool("update_task", { task: id, detail: table })).rejects.toThrow(/more cells than its header/u);
    await expect(tool("update_task", { task: id, appendDetail: table })).rejects.toThrow(/more cells than its header/u);
    expect(await stored(id)).toEqual(before);
  });

  it("goes on in a list it is appended to", async () => {
    const { tool, stored } = await inApp();
    const { id } = await tool("create_task", { title: "기록", detail: "- 하나" });
    await tool("update_task", { task: id, appendDetail: "- 둘\n\n### 끝" });

    expect((await tool("get_task", { task: id })).detail).toBe("- 하나\n- 둘\n\n### 끝");
    expect(kinds(await stored(id))).toEqual(["bulletList", "heading"]);
  });

  it("an agent wrote before that reads as typed, and becomes blocks once written back", async () => {
    const { tool, stored, oldTask } = await inApp();
    const id = await oldTask(MARKDOWN);
    expect(kinds(await stored(id)).every((type) => type === "paragraph")).toBe(true);

    const { detail } = await tool("get_task", { task: id });
    expect(detail).toBe(MARKDOWN);
    await tool("update_task", { task: id, detail });

    expect(kinds(await stored(id))).toContain("table");
    expect((await tool("get_task", { task: id })).detail).toBe(MARKDOWN);
  });

  it("an agent wrote before that stays as it shows when something is added, and still becomes blocks later", async () => {
    const { tool, stored, oldTask } = await inApp();
    const id = await oldTask("## 옛 제목\n- 옛 항목");
    await tool("update_task", { task: id, appendDetail: "## 새 제목\n\n\\# 글자" });

    expect(kinds(await stored(id))).toEqual(["paragraph", "paragraph", "heading", "paragraph"]);
    const { detail } = await tool("get_task", { task: id });
    expect(detail).toBe("## 옛 제목\n- 옛 항목\n\n## 새 제목\n\n\\# 글자");
    await tool("update_task", { task: id, detail });
    expect(kinds(await stored(id))).toEqual(["heading", "bulletList", "heading", "paragraph"]);
  });

  it("the 소유자 wrote keeps the symbols they typed when an agent writes it back", async () => {
    const { asMe, tool, stored, save } = await inApp();
    const typed = [line("# 이 아니라 글자"), line("- 도 글자"), line("*별*표")];
    const made = await asMe.mutation(api.tasks.create, { title: "만들 때", detail: JSON.stringify(typed) });
    const saved = await asMe.mutation(api.tasks.create, { title: "고칠 때" });
    await save(saved, 0, typed);
    const touched = (await tool("create_task", { title: "봇이 만든 일", detail: "글" })).id;
    await save(touched, 0, typed);
    const fromOldApp = await asMe.mutation(api.tasks.create, { title: "옛 앱에서 고칠 때" });
    await asMe.mutation(api.tasks.update, { taskId: fromOldApp, detail: JSON.stringify(typed) });

    for (const task of [made, saved, touched, fromOldApp]) {
      const before = await stored(task);
      const { detail } = await tool("get_task", { task });
      expect(detail).toBe("\\# 이 아니라 글자\n\n\\- 도 글자\n\n\\*별\\*표");
      await tool("update_task", { task, detail });
      expect(await stored(task)).toEqual(before);
    }
  });

  it("keeps where a 노트 link and an image go when written back", async () => {
    const { t, me, asMe, tool, stored, save } = await inApp();
    const noteId = await seedNote(t, me, { title: "회의록" });
    const task = await asMe.mutation(api.tasks.create, { title: "보기" });
    const image = { src: "https://example.com/a.png", alt: "그림", title: null, width: null, height: null };
    const blocks = [
      { type: "paragraph", content: [{ type: "wikiLink", attrs: { target: "회의록", noteId } }] },
      { type: "paragraph", content: [{ type: "image", attrs: image }] },
    ];
    await save(task, 0, blocks);

    const { detail } = await tool("get_task", { task });
    expect(detail).toBe("[[회의록]]\n\n![그림](https://example.com/a.png)");
    await tool("update_task", { task, detail });

    expect(await stored(task)).toEqual(blocks);
  });

  it("says a detail has colors, which overwriting it drops", async () => {
    const { asMe, tool, stored, save } = await inApp();
    const task = await asMe.mutation(api.tasks.create, { title: "색" });
    await save(task, 0, [{ type: "paragraph", content: [{ type: "text", text: "빨강", color: "red" }] }]);

    expect(await tool("get_task", { task })).toMatchObject({ detail: "빨강", notInDetail: ["text colors"] });
    await tool("update_task", { task, detail: "빨강" });

    expect(await stored(task)).toEqual([line("빨강")]);
  });
});

describe("appendDetail", () => {
  it("starts the detail of a 태스크 that has none, and adds nothing when empty", async () => {
    const { tool } = await agent();
    const { id } = await tool("create_task", { title: "빈 일" });

    await tool("update_task", { task: id, appendDetail: "" });
    expect(await tool("get_task", { task: id })).toMatchObject({ detail: null, attachments: [] });

    await tool("update_task", { task: id, appendDetail: "첫 줄" });
    expect((await tool("get_task", { task: id })).detail).toBe("첫 줄");
  });

  it("keeps a detail still stored in markdown as it is, above what it adds", async () => {
    const { t, me, tool } = await agent();
    const taskId = await seedTask(t, me, "옛 태스크");
    await t.run(async (ctx) => await ctx.db.patch(taskId, { detail: "- 옛 상세" }));

    await tool("update_task", { task: taskId, appendDetail: "새 줄" });

    expect((await tool("get_task", { task: taskId })).detail).toBe("- 옛 상세\n\n새 줄");
  });

  it("is refused together with detail", async () => {
    const { tool, call } = await agent();
    const { id } = await tool("create_task", { title: "x", detail: "그대로" });

    const result = await call("update_task", { task: id, detail: "a", appendDetail: "b" });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toMatch(/detail or appendDetail/u);
    expect((await tool("get_task", { task: id })).detail).toBe("그대로");
  });
});

describe("MCP isolation", () => {
  it("cannot read or change another 소유자's 태스크 by id or by 번호", async () => {
    const { t, them, call } = await agent();
    const { taskId } = await theirProject(t, them);

    for (const ref of [taskId, "남의 프로젝트#1"]) {
      for (const [name, args] of [
        ["get_task", { task: ref }],
        ["update_task", { task: ref, title: "탈취" }],
        ["delete_task", { task: ref }],
        ["comment_task", { task: ref, body: "남의 글" }],
      ] as const) {
        const result = await call(name, args);
        expect(result.isError, `${name} ${ref}`).toBe(true);
        expect(result.content[0].text).toBe(`Task not found: ${ref}`);
      }
    }
    expect(await t.run(async (ctx) => await ctx.db.get(taskId))).toMatchObject({ title: "비밀 버그" });
    expect(await t.run(async (ctx) => (await ctx.db.query("taskEvents").take(10)).length)).toBe(0);
  });

  it("never finds another 소유자's 태스크", async () => {
    const { t, them, tool } = await agent();
    await theirProject(t, them);
    await seedTask(t, them, "비밀 할 일");

    expect((await tool("find_tasks", { query: "비밀", includeClosed: true })).tasks).toEqual([]);
    expect((await tool("find_tasks", {})).tasks).toEqual([]);
  });

  it("neither shows nor changes another 소유자's 프로젝트, whose name is still free", async () => {
    const { t, them, tool } = await agent();
    const { projectId } = await theirProject(t, them);

    expect(await tool("list_projects", { includeArchived: true })).toEqual({ projects: [] });
    for (const change of [{ name: "탈취" }, { archived: true }, { color: "red" }]) {
      await expect(tool("update_project", { project: "남의 프로젝트", ...change })).rejects.toThrow(
        "Unknown project: 남의 프로젝트. Projects: (none)",
      );
    }
    await tool("create_project", { name: "남의 프로젝트" });
    await tool("update_project", { project: "남의 프로젝트", name: "내 것", archived: true });

    const theirs = await t.run(async (ctx) => await ctx.db.get(projectId));
    expect(theirs).toMatchObject({ name: "남의 프로젝트", nextNumber: 2 });
    expect(theirs).not.toHaveProperty("archivedAt");
  });

  it("cannot point a 태스크 at another 소유자's 태스크", async () => {
    const { t, them, call, tool } = await agent();
    const { taskId } = await theirProject(t, them);
    const mine = await tool("create_task", { title: "내 일" });

    expect((await call("create_task", { title: "x", parent: taskId })).isError).toBe(true);
    expect((await call("create_task", { title: "x", blockedBy: [taskId] })).isError).toBe(true);
    expect((await call("update_task", { task: mine.id, parent: taskId })).isError).toBe(true);
    expect((await call("update_task", { task: mine.id, addBlockers: ["남의 프로젝트#1"] })).isError).toBe(true);
    expect((await call("update_task", { task: mine.id, project: "남의 프로젝트" })).isError).toBe(true);
  });
});

describe("the app path is unchanged", () => {
  it("leaves createdBy and a comment's author empty for the 소유자", async () => {
    const { asMe } = await agent();
    const taskId = await asMe.mutation(api.tasks.create, { title: "앱에서" });
    await asMe.mutation(api.taskEvents.addComment, { taskId, body: "앱 댓글" });

    expect((await asMe.query(api.tasks.get, { taskId }))?.task.createdBy).toBeUndefined();
    expect((await asMe.query(api.taskEvents.list, { taskId }))[0].author).toBeUndefined();
  });
});
