/**
 * 첨부 seen before are there without the server (ADR-0026). As in
 * `open-from-device.spec.ts`, only the backend is cut.
 */

import { readFile } from "node:fs/promises";
import type { Page, Request } from "@playwright/test";
import { untilKept } from "./device-cache";
import { expect, test } from "./fixtures";
import { body, openNewNote, untilWritable } from "./notes";
import { logOut, loginButton, signIn } from "./sign-in";

const UNAVAILABLE = "연결되면 볼 수 있습니다";
const MB = 1024 * 1024;

/** Pastes a file into the 노트 and waits until the 노트 that holds it is saved. */
async function paste(page: Page, name: string, type: string, content?: string): Promise<void> {
  await body(page).locator("p").last().click();
  await body(page).evaluate(
    async (root, { name, type, content }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: 40, height: 30 });
      canvas.getContext("2d")!.fillRect(0, 0, 20, 30);
      const blob = content === undefined ? await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!))) : content;
      const clipboardData = new DataTransfer();
      clipboardData.items.add(new File([blob], name, { type }));
      root.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    },
    { name, type, content },
  );
  await expect(shown(page, name)).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();
}
const shown = (page: Page, name: string) => page.getByAltText(name).or(card(page, name));
const card = (page: Page, name: string | RegExp) => page.getByRole("button", { name });

/** The width the image really has, 0 when it could not be drawn. */
const drawnWidth = (page: Page, name: string) =>
  page.getByAltText(name).evaluate((img: HTMLImageElement) =>
    img.decode().then(
      () => img.naturalWidth,
      () => 0,
    ),
  );

interface Entry {
  owner: string;
  id: string;
  bytes: number;
  usedAt: number;
}

/** What this browser keeps of files, read past the app, before `more` are put in. */
const withEntries = (page: Page, more: Entry[]) =>
  page.evaluate(
    (more) =>
      new Promise<Entry[]>((resolve, reject) => {
        const request = indexedDB.open("zk-note-files");
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const tx = request.result.transaction("entries", "readwrite");
          const store = tx.objectStore("entries");
          const all = store.getAll();
          for (const entry of more) store.put(entry);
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
    if (request.method() === "GET" && request.url().includes("/api/storage/")) count++;
  });
  return () => count;
}

test.beforeEach(async ({ page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
});

test("본 이미지와 연 파일은 서버 없이 보이고, 열지 않은 파일은 연결되면 볼 수 있다고 알린다", async ({ page, network }) => {
  await paste(page, "사진.png", "image/png");
  await paste(page, "연 글.txt", "text/plain", "회의록 내용");
  await paste(page, "안 연 글.txt", "text/plain", "못 본 내용");
  await untilFiles(page, 1);
  const tab = page.waitForEvent("popup");
  await card(page, /^연 글/).click();
  await (await tab).close();
  await untilFiles(page, 2);
  await untilKept(page, "attachments:get", "안 연 글.txt");

  await network.cutBackend();
  await page.reload();
  await expect(page.getByAltText("사진.png")).toBeVisible();
  expect(await drawnWidth(page, "사진.png")).toBe(40);
  await expect(card(page, "안 연 글.txt")).toContainText(UNAVAILABLE);
  await expect(card(page, "안 연 글.txt")).toBeDisabled();

  const saving = page.waitForEvent("download");
  await card(page, /^연 글/).click();
  const download = await saving;
  expect(download.suggestedFilename()).toBe("연 글.txt");
  expect(await readFile(await download.path(), "utf8")).toBe("회의록 내용");

  await network.restoreBackend();
  await expect(card(page, "안 연 글.txt")).toBeEnabled();
});

test("같은 이미지를 두 번 받지 않는다", async ({ page }) => {
  const downloads = countDownloads(page);
  await paste(page, "사진.png", "image/png");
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
    await paste(page, "사진.png", "image/png");
    expect(await drawnWidth(page, "사진.png")).toBe(40);
    await untilFiles(page, 0);
  });

  test("기기에 적을 수 없을 때", async ({ page }) => {
    await page.addInitScript(() => {
      const open = indexedDB.open.bind(indexedDB);
      indexedDB.open = (name, version) => {
        if (name === "zk-note-files") throw new DOMException("full", "QuotaExceededError");
        return open(name, version);
      };
    });
    await page.reload();
    await untilWritable(page);
    await paste(page, "사진.png", "image/png");
    expect(await drawnWidth(page, "사진.png")).toBe(40);
  });
});
