/// <reference types="vite/client" />
/**
 * The 캘린더 월간 뷰 (issue #51) reads a date range: the 데일리 노트 and the
 * 태스크 due inside it, the 소유자's only.
 */
import { describe, expect, it } from "vitest";
import { api } from "./_generated/api.js";
import { identityOf, twoOwners } from "./fixtures.test.ts";

describe("calendar.range", () => {
  it("returns the 데일리 노트 and 태스크 due inside the range, both ends included", async () => {
    const { asMe } = await twoOwners();
    for (const date of ["2026-11-29", "2026-12-14", "2027-01-09", "2027-01-10"]) {
      await asMe.mutation(api.dailyNotes.open, { date });
    }
    for (const [title, dueDate] of [
      ["전달 끝", "2026-11-28"],
      ["첫 칸", "2026-11-29"],
      ["보고서", "2026-12-14"],
      ["마지막 칸", "2027-01-09"],
    ]) {
      await asMe.mutation(api.tasks.create, { title, dueDate });
    }
    await asMe.mutation(api.tasks.create, { title: "기한 없음" });

    const got = await asMe.query(api.calendar.range, { from: "2026-11-29", to: "2027-01-09" });

    expect(got.dailyNotes.map((d) => d.date)).toEqual(["2026-11-29", "2026-12-14", "2027-01-09"]);
    expect(got.tasks.map((t) => [t.title, t.dueDate, t.status])).toEqual([
      ["첫 칸", "2026-11-29", "todo"],
      ["보고서", "2026-12-14", "todo"],
      ["마지막 칸", "2027-01-09", "todo"],
    ]);
  });

  it("says which 프로젝트 a 태스크 is in, its own or the one it follows", async () => {
    const { asMe } = await twoOwners();
    const projectId = await asMe.mutation(api.projects.create, { name: "zk-note" });
    const dueDate = "2026-12-14";
    const parentId = await asMe.mutation(api.tasks.create, { title: "티켓", dueDate, projectId });
    await asMe.mutation(api.tasks.create, { title: "하위", dueDate, parentId });
    await asMe.mutation(api.tasks.create, { title: "장보기", dueDate });

    const { tasks } = await asMe.query(api.calendar.range, { from: dueDate, to: dueDate });

    expect(tasks.map((task) => [task.title, task.projectId])).toEqual([
      ["티켓", projectId],
      ["하위", projectId],
      ["장보기", undefined],
    ]);
  });

  it("leaves out another 소유자's 데일리 노트 and 태스크", async () => {
    const { t, asMe, them } = await twoOwners();
    const asThem = t.withIdentity(identityOf(them));
    await asThem.mutation(api.dailyNotes.open, { date: "2026-12-14" });
    await asThem.mutation(api.tasks.create, { title: "남의 일", dueDate: "2026-12-14" });

    expect(await asMe.query(api.calendar.range, { from: "2026-12-01", to: "2026-12-31" })).toEqual({
      dailyNotes: [],
      tasks: [],
    });
  });

  it("refuses a date that is not YYYY-MM-DD", async () => {
    const { asMe } = await twoOwners();
    await expect(asMe.query(api.calendar.range, { from: "2026-12-1", to: "2026-12-31" })).rejects.toThrow(/YYYY-MM-DD/u);
  });
});
