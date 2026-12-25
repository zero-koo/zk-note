/**
 * Saving a 태스크's detail from two places at once (zk-note#15): neither side
 * is lost, whichever version of the app or agent the other save came from.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import type { Id } from "./_generated/dataModel.js";
import { seedTask, twoOwners } from "./fixtures.test.ts";
import { hashToken, newToken } from "./tokenHash.ts";

const detail = (text: string) => JSON.stringify([{ type: "paragraph", content: [{ type: "text", text }] }]);
const asBody = (text: string) =>
  JSON.stringify({ type: "doc", content: [{ type: "paragraph", content: [{ type: "text", text }] }] });

async function setup() {
  const owners = await twoOwners();
  const { asMe } = owners;
  const taskId = (await asMe.mutation(api.tasks.create, { title: "장보기", detail: detail("처음") })) as Id<"tasks">;
  const save = (baseVersion: number, text: string, saveKey: string) =>
    asMe.mutation(api.tasks.saveDetail, { taskId, baseVersion, detail: detail(text), saveKey });
  const task = async () => (await asMe.query(api.tasks.get, { taskId }))!.task;
  /** The 충돌 사본 made so far, title and body. */
  const copies = async () => {
    const notes = await asMe.query(api.notes.list, {});
    return await Promise.all(
      notes.map(async ({ _id, title }) => ({ title, body: (await asMe.query(api.notes.getBody, { noteId: _id })).doc })),
    );
  };
  return { ...owners, taskId, save, task, copies };
}

describe("tasks.saveDetail", () => {
  it("keeps the first save in the 태스크 and puts the later one in a 충돌 사본", async () => {
    const { save, task, copies } = await setup();
    expect(await save(0, "먼저", "b")).toEqual({ status: "saved" });

    expect(await save(0, "나중", "a")).toMatchObject({ status: "conflict" });

    expect((await task()).detail).toBe(detail("먼저"));
    expect(await copies()).toEqual([{ title: "장보기 상세 (충돌 사본)", body: asBody("나중") }]);
  });

  it("takes later saves of the same run of edits, sent before the first was answered", async () => {
    const { save, task, copies } = await setup();
    await save(0, "하나", "a");
    expect(await save(0, "하나 둘", "a")).toEqual({ status: "saved" });

    expect((await task()).detail).toBe(detail("하나 둘"));
    expect(await copies()).toEqual([]);
  });

  it("keeps one 충돌 사본 for a run of edits, with its latest text", async () => {
    const { save, copies } = await setup();
    await save(0, "먼저", "b");
    await save(0, "나중", "a");
    await save(0, "나중에 더 씀", "a");

    expect(await copies()).toEqual([{ title: "장보기 상세 (충돌 사본)", body: asBody("나중에 더 씀") }]);
  });

  it("stops taking a run of edits once someone else has saved", async () => {
    const { save, task, copies } = await setup();
    await save(0, "하나", "a");
    await save((await task()).detailVersion!, "다른 기기", "b");
    await save(0, "하나 둘", "a");

    expect((await task()).detail).toBe(detail("다른 기기"));
    expect((await copies()).map((c) => c.body)).toEqual([asBody("하나 둘")]);
  });

  it("answers a stale save of the text already there as saved", async () => {
    const { save, copies } = await setup();
    await save(0, "같은 글", "b");
    expect(await save(0, "같은 글", "a")).toEqual({ status: "saved" });
    expect(await copies()).toEqual([]);
  });

  it("notices a save made through `tasks.update`, as an app not yet updated makes it", async () => {
    const { asMe, taskId, save, task, copies } = await setup();
    await asMe.mutation(api.tasks.update, { taskId, detail: detail("옛 앱") });
    expect(await save(0, "새 앱", "a")).toMatchObject({ status: "conflict" });

    expect((await task()).detail).toBe(detail("옛 앱"));
    expect((await copies()).map((c) => c.body)).toEqual([asBody("새 앱")]);
  });

  it("notices a save made by an agent", async () => {
    const { t, asMe, taskId, save, copies } = await setup();
    const token = newToken();
    await asMe.mutation(api.apiTokens.create, { name: "워커", hash: await hashToken(token) });
    const response = await t.fetch("/mcp", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "update_task", arguments: { task: taskId, appendDetail: "에이전트" } },
      }),
    });
    expect((await response.json()).result.isError).not.toBe(true);

    expect(await save(0, "사람", "a")).toMatchObject({ status: "conflict" });
    expect((await copies()).map((c) => c.body)).toEqual([asBody("사람")]);
  });

  it("does not take a change of another field for a change of the detail", async () => {
    const { asMe, taskId, save } = await setup();
    await asMe.mutation(api.tasks.update, { taskId, title: "새 제목" });
    expect(await save(0, "상세", "a")).toEqual({ status: "saved" });
  });

  it("refuses another 소유자's 태스크", async () => {
    const { t, asMe, them } = await setup();
    const theirs = await seedTask(t, them);
    await expect(
      asMe.mutation(api.tasks.saveDetail, { taskId: theirs, baseVersion: 0, detail: detail("x"), saveKey: "a" }),
    ).rejects.toThrow();
  });
});
