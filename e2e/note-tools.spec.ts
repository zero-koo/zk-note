/** 노트 an agent reads and changes through MCP while the app has them open (ADR-0030). */

import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { callTool, issueToken } from "./bot.ts";
import { drawnWidth, picture, shown } from "./files.ts";
import { test } from "./fixtures.ts";
import { body, openNewNote, untilWritable, write } from "./notes.ts";
import { signIn } from "./sign-in.ts";

interface Read {
  version: number;
  lines: { line: number; kind: string; text: string }[];
}

const status = (page: Page, text: string) => page.getByRole("status").and(page.getByText(text, { exact: true }));
const noteId = (page: Page) => page.url().split("/").at(-1)!;

// `network` first: it must be there before the browser opens the app.
test.beforeEach(({ network: _, page, user }) => signIn(page, user));

test("노트 권한은 발급할 때 고른 토큰에만 있다", async ({ page }) => {
  const without = await issueToken(page, "워커", false);
  const withNotes = await issueToken(page, "제로", true);

  await expect(callTool(without, "find_notes", { query: "회의" })).rejects.toThrow(/lacks the "notes" permission/u);
  expect(await callTool(withNotes, "find_notes", { query: "없는말" })).toEqual({ notes: [] });

  await page.goto("/settings");
  const row = (name: string) => page.getByRole("listitem").filter({ hasText: name });
  await expect(row("제로").getByText("노트", { exact: true })).toBeVisible();
  await expect(row("워커").getByText("노트", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("내 노트를 읽고, 만들고, 고치게 하기")).not.toBeChecked();
});

test("봇이 불릿을 있던 태스크의 체크박스로 바꾸면 열어 둔 노트에 바로 보이고, 되돌릴 수 있다", async ({ page }) => {
  const token = await issueToken(page, "제로", true);
  const names = ["장보기", "빨래"];
  const tasks: string[] = [];
  for (const title of names) {
    tasks.push((await callTool<{ id: string }>(token, "create_task", { title })).id);
  }
  await openNewNote(page);
  await write(page, "- 장보기");
  await page.keyboard.press("Enter");
  await page.keyboard.type("빨래");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("#zk-note");
  await expect(status(page, "저장됨")).toBeVisible();
  const note = noteId(page);
  await expect
    .poll(async () => (await callTool<Read>(token, "read_note", { note })).lines.map(({ kind, text }) => `${kind} ${text}`))
    .toEqual(["bullet 장보기", "bullet 빨래", "paragraph #zk-note", "paragraph "]);

  const { version, lines } = await callTool<Read>(token, "read_note", { note });
  const edits = tasks.map((task, i) => ({ line: lines[i].line, text: lines[i].text, to: { task } }));
  const made = await callTool<Read>(token, "edit_note", { note, version, edits });

  const boxes = body(page).getByRole("checkbox");
  await expect(boxes).toHaveCount(2);
  await expect(body(page).locator("li[data-task-id] p")).toHaveText(names);
  await expect(body(page).locator("p", { hasText: "#zk-note" })).toBeVisible();
  const { tasks: all } = await callTool<{ tasks: { id: string }[] }>(token, "find_tasks", {});
  expect(all.map(({ id }) => id).sort()).toEqual([...tasks].sort());

  // A checkbox the agent put in is the 태스크 itself.
  await boxes.first().check();
  await expect
    .poll(async () => (await callTool<{ status: string }>(token, "get_task", { task: tasks[0] })).status)
    .toBe("done");

  await callTool(token, "undo_note_edit", { note, version: made.version, edit: made.version });
  await expect(boxes).toHaveCount(0);
  await expect(body(page).locator("ul > li")).toHaveText(names);
});

test("봇이 문단을 표로 바꾸고 행을 더하면 열어 둔 노트에 보이고, 앱에서 칸을 고치고, 되돌릴 수 있다", async ({ page }) => {
  const token = await issueToken(page, "제로", true);
  const made = await callTool<{ note: string; version: number }>(token, "create_note", {
    title: "머지 기록",
    lines: [{ text: "12-24 #132 머지됨" }, { text: "맺음말" }],
  });
  const { note } = made;
  await page.goto(`/notes/${note}`);
  await expect(body(page)).toContainText("12-24 #132 머지됨");

  const turned = await callTool<Read>(token, "turn_note_lines_into_table", {
    note,
    version: made.version,
    lines: [{ line: 1, text: "12-24 #132 머지됨" }],
    table: { header: ["날짜", "PR", "상태"], rows: [["12-24", "#132", "머지됨"]] },
  });
  const table = body(page).getByRole("table");
  await expect(table.locator("th")).toHaveText(["날짜", "PR", "상태"]);
  const grown = await callTool<Read>(token, "add_note_table_rows", {
    note,
    version: turned.version,
    table: { line: 1, text: "날짜" },
    rows: [["12-25", "#133", ""]],
  });
  await expect(table.locator("td")).toHaveText(["12-24", "#132", "머지됨", "12-25", "#133", ""]);

  // Opening it afresh saves nothing over it, so an undo still puts it back in place.
  await page.reload();
  await untilWritable(page);
  await expect(table.locator("td")).toHaveCount(6);
  expect((await callTool<Read>(token, "read_note", { note })).version).toBe(grown.version);
  const undone = await callTool<Read>(token, "undo_note_edit", { note, version: grown.version, edit: grown.version });
  await expect(table.locator("td")).toHaveCount(3);

  await table.locator("td").last().click();
  await page.keyboard.press("End");
  await page.keyboard.type(", 확인함");
  await expect
    .poll(async () => (await callTool<Read>(token, "read_note", { note })).lines.map(({ text }) => text))
    .toEqual(["날짜", "PR", "상태", "12-24", "#132", "머지됨, 확인함", "맺음말", ""]);
  expect((await callTool<Read>(token, "read_note", { note })).version).toBeGreaterThan(undone.version);
});

test("오프라인에서 쓰는 사이에 봇이 그 줄을 고쳐도 쓴 글이 사본으로 남는다", async ({ page, network }) => {
  const token = await issueToken(page, "제로", true);
  await openNewNote(page);
  await write(page, "저장한 글");
  await expect(status(page, "저장됨")).toBeVisible();
  const note = noteId(page);
  await expect.poll(async () => (await callTool<Read>(token, "read_note", { note })).lines[0].text).toBe("저장한 글");

  await network.cutBackend();
  await write(page, ", 끊긴 동안 쓴 글");
  const { version } = await callTool<Read>(token, "read_note", { note });
  await callTool(token, "edit_note", {
    note,
    version,
    edits: [{ line: 1, text: "저장한 글", to: { text: "봇이 고친 줄" } }],
  });
  await network.restoreBackend();

  await expect(page.getByText("이 기기에서 고친 내용은 충돌 사본으로 저장했습니다.")).toBeVisible();
  await expect(body(page).locator("p", { hasText: "봇이 고친 줄" })).toBeVisible();
  await expect(body(page)).not.toContainText("끊긴 동안 쓴 글");
  await page.getByRole("button", { name: "충돌 사본 열기" }).click();
  await expect(body(page)).toHaveText("저장한 글, 끊긴 동안 쓴 글");
});

test("봇이 열어 둔 노트의 제목과 태그를 바꾸면 바로 보이고, 봇이 휴지통에 넣은 노트를 앱에서 복원한다", async ({ page }) => {
  const token = await issueToken(page, "제로", true);
  const { note } = await callTool<{ note: string }>(token, "create_note", {
    title: "제주",
    lines: [{ text: "항공권 예매" }],
  });
  await page.goto(`/notes/${note}`);
  await expect(body(page)).toContainText("항공권 예매");
  const title = page.getByRole("textbox", { name: "노트 제목" });

  await callTool(token, "rename_note", { note, title: "제주 준비" });
  await expect(title).toHaveValue("제주 준비");

  const tagged = await callTool<{ notes: Read[] }>(token, "tag_notes", { notes: [note], add: ["여행"] });
  await expect(body(page).locator("p", { hasText: "#여행" })).toBeVisible();
  const [{ version }] = tagged.notes;
  await callTool(token, "undo_note_edit", { note, version, edit: version });
  await expect(body(page)).not.toContainText("#여행");

  await callTool(token, "trash_notes", { notes: [note] });
  await page.getByRole("button", { name: "복원" }).click();
  await expect
    .poll(async () => (await callTool<{ notes: { title: string }[] }>(token, "find_notes", { query: "제주" })).notes)
    .toHaveLength(1);
  await untilWritable(page);
  await expect(body(page)).toContainText("항공권 예매");
});

test("봇이 노트의 파일을 받고, 넣은 이미지는 열어 둔 노트에 보이고 되돌릴 수 있다", async ({ page }) => {
  const token = await issueToken(page, "제로", true);
  await openNewNote(page);
  await write(page, "숙소 사진");
  const note = noteId(page);
  await expect(status(page, "저장됨")).toBeVisible();
  const photo = await picture(page);

  const { url } = await callTool<{ url: string }>(token, "upload_note_file", { fileName: "숙소.png", mimeType: "image/png" });
  const sent = await fetch(url, { method: "POST", body: photo });
  const { file } = (await sent.json()) as { file: string };
  const { version } = await callTool<Read>(token, "read_note", { note });
  const after = { line: 1, text: "숙소 사진" };
  const inserted = await callTool<Read>(token, "insert_note_file", { note, version, file, after });

  await expect(shown(page, "숙소.png")).toBeVisible();
  await expect.poll(() => drawnWidth(page, "숙소.png")).toBe(40);

  const { files } = await callTool<{ files: { url: string; mimeType: string }[] }>(token, "get_note_files", { note });
  expect(files).toHaveLength(1);
  const got = await fetch(files[0].url);
  expect(Buffer.from(await got.arrayBuffer()).equals(photo)).toBe(true);
  expect(got.headers.get("content-disposition")).toContain("attachment");

  await callTool(token, "undo_note_edit", { note, version: inserted.version, edit: inserted.version });
  await expect(shown(page, "숙소.png")).toHaveCount(0);
  await expect(body(page)).toContainText("숙소 사진");
  expect((await fetch(files[0].url)).status).toBe(404);
});
