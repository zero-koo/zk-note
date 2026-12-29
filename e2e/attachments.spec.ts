/**
 * 첨부 seen before are there without the server (ADR-0026). As in
 * `open-from-device.spec.ts`, only the backend is cut.
 */

import { readFile } from "node:fs/promises";
import type { Page, Request } from "@playwright/test";
import { expect } from "@playwright/test";
import { untilKept } from "./device-cache.ts";
import { attachElsewhere, card, drawnWidth, pasteFile, shown } from "./files.ts";
import { test } from "./fixtures.ts";
import { openNewNote, untilNoteKept, untilWritable } from "./notes.ts";
import { loginButton, logOut, signIn } from "./sign-in.ts";

const UNAVAILABLE = "연결되면 볼 수 있습니다";
const MB = 1024 * 1024;
const PHOTO = { name: "사진.png", type: "image/png" };

/** Pastes a file into the 노트 and waits until the 노트 that holds it is saved. */
async function paste(page: Page, name: string, type: string, content?: string): Promise<void> {
  await pasteFile(page, { name, type, content });
  await expect(shown(page, name)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
}

interface Entry {
  owner: string;
  id: string;
  bytes: number;
  usedAt: number;
}

/** What this browser keeps of files, read past the app, before `more` are put in. */
const withEntries = (page: Page, more: Entry[]) =>
  page.evaluate(
    (added) =>
      new Promise<Entry[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note-files");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("entries", "readwrite");
          const store = tx.objectStore("entries");
          const all = store.getAll();
          for (const entry of added) {
            store.put(entry);
          }
          tx.oncomplete = () => {
            request.result.close();
            resolve(all.result);
          };
        };
      }),
    more,
  );
const entries = (page: Page) => withEntries(page, []);
/** Files in size only. */
const addEntries = (page: Page, more: Entry[]) => withEntries(page, more);
const untilFiles = (page: Page, count: number) => expect.poll(async () => (await entries(page)).length).toBe(count);

/** Counts the files asked of the server from here on. */
function countDownloads(page: Page): () => number {
  let count = 0;
  page.on("request", (request: Request) => {
    if (request.method() === "GET" && request.url().includes("/api/storage/")) {
      count += 1;
    }
  });
  return () => count;
}

test.beforeEach(async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
});

test("본 이미지와 연 파일은 서버 없이 보이고, 열지 않은 파일은 연결되면 볼 수 있다고 알린다", async ({ page, network }) => {
  await attachElsewhere(page, [
    PHOTO,
    { name: "연 글.txt", type: "text/plain", content: "회의록 내용" },
    { name: "안 연 글.txt", type: "text/plain", content: "못 본 내용" },
  ]);
  await untilFiles(page, 1);
  const tab = page.waitForEvent("popup");
  await card(page, /^연 글/u).click();
  await (await tab).close();
  await untilFiles(page, 2);
  for (const name of ["사진.png", "연 글.txt", "안 연 글.txt"]) {
    await untilKept(page, "attachments:get", `"fileName":"${name}"`);
  }

  await untilNoteKept(page, "attachmentId");
  await network.cutBackend();
  await page.reload();
  await expect(page.getByAltText("사진.png")).toBeVisible();
  expect(await drawnWidth(page, "사진.png")).toBe(40);
  await expect(card(page, "안 연 글.txt")).toContainText(UNAVAILABLE);
  await expect(card(page, "안 연 글.txt")).toBeDisabled();

  const saving = page.waitForEvent("download");
  await card(page, /^연 글/u).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe("연 글.txt");
  expect(await readFile(await download.path(), "utf8")).toBe("회의록 내용");

  await network.restoreBackend();
  await expect(card(page, "안 연 글.txt")).toBeEnabled();
});

test("같은 이미지를 두 번 받지 않는다", async ({ page }) => {
  const downloads = countDownloads(page);
  await attachElsewhere(page, [PHOTO]);
  await untilFiles(page, 1);
  expect(downloads()).toBe(1);
  await page.reload();
  await untilWritable(page);
  expect(await drawnWidth(page, "사진.png")).toBe(40);
  expect(downloads()).toBe(1);
});

test("500MB 를 넘으면 오래 안 본 것부터 지운다", async ({ page }) => {
  await paste(page, "사진.png", "image/png");
  await untilFiles(page, 1);
  const [{ owner }] = await entries(page);
  await addEntries(page, [
    { owner, id: "older", bytes: 250 * MB, usedAt: 1 },
    { owner, id: "newer", bytes: 250 * MB - 1, usedAt: 2 },
  ]);
  await paste(page, "그림.png", "image/png");
  await untilFiles(page, 3);
  expect((await entries(page)).map(({ id }) => id)).not.toContain("older");
});

test("다른 사용자나 다른 로그인의 것은 켤 때 지운다", async ({ page }) => {
  await paste(page, "사진.png", "image/png");
  await untilFiles(page, 1);
  // Either side of this session's in key order.
  await addEntries(page, [
    { owner: "!", id: "theirs", bytes: 1, usedAt: 1 },
    { owner: "~", id: "theirs", bytes: 1, usedAt: 1 },
  ]);
  await page.reload();
  await untilFiles(page, 1);
  expect(await drawnWidth(page, "사진.png")).toBe(40);
});

test.describe("로그아웃하면 지워진다", () => {
  test.beforeEach(async ({ page, network }) => {
    await paste(page, "사진.png", "image/png");
    await untilFiles(page, 1);
    await network.cutBackend();
  });

  test("서버에 닿지 않아도", async ({ page }) => {
    await logOut(page);
    await expect(loginButton(page)).toBeVisible();
    await untilFiles(page, 0);
  });

  test("도중에 꺼지면 다음에 켤 때", async ({ page }) => {
    await page.evaluate(() => localStorage.setItem("zk-note.signing-out", "1"));
    await page.reload();
    await expect(loginButton(page)).toBeVisible();
    await untilFiles(page, 0);
  });
});

test.describe("남기지 못해도 이미지는 보인다", () => {
  test("파일 내용을 읽을 수 없을 때", async ({ page }) => {
    // As from a server that lets its files be drawn but not read.
    await page.route("**/api/storage/*", (route) =>
      route.request().resourceType() === "fetch" && route.request().method() === "GET" ? route.abort() : route.continue(),
    );
    await attachElsewhere(page, [PHOTO]);
    expect(await drawnWidth(page, "사진.png")).toBe(40);
    await untilFiles(page, 0);
  });

  test("기기에 적을 수 없을 때", async ({ page }) => {
    await page.addInitScript(() => {
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, version) => {
        if (name === "zk-note-files") {
          throw new DOMException("full", "QuotaExceededError");
        }
        return open(name, version);
      };
    });
    await page.reload();
    await untilWritable(page);
    await paste(page, "사진.png", "image/png");
    expect(await drawnWidth(page, "사진.png")).toBe(40);
  });
});
