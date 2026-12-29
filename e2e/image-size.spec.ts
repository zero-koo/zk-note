/** An image has its place before it comes, so what is below it stays put (zk-note#55). */

import type { Browser, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { drafts, untilKept } from "./device-cache.ts";
import { attachElsewhere, pasteFile, picture, untilUploaded } from "./files.ts";
import { test } from "./fixtures.ts";
import { shifts, untilLoaded, untilSeen, untilWaitShows, watchLoading } from "./layout-shift.ts";
import { Network } from "./network.ts";
import { ask, body, openNewNote, untilNoteKept, write } from "./notes.ts";
import { signIn, type User } from "./sign-in.ts";

const PHOTO = { name: "사진.png", type: "image/png" };
const BELOW = "사진 아래의 글";
const RECORD = "attachments:recordImageSize";
const recorded = (network: Network) => network.mutations.filter((name) => name === RECORD).length;
const image = (page: Page, name = PHOTO.name) => page.getByAltText(name);
const below = (page: Page) => body(page).getByText(BELOW);
const drawn = (page: Page, name = PHOTO.name) =>
  expect.poll(() => image(page, name).evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

/** What the server knows of the 첨부 in the open 노트, in order. */
async function sizes(page: Page) {
  const { doc } = (await ask(page, "query", "notes:getBody")) as { doc: string };
  const blocks = JSON.parse(doc).content as { type: string; attrs: { attachmentId: string } }[];
  const shown = blocks.filter(({ type }) => type === "attachment");
  const files = await Promise.all(shown.map(({ attrs }) => ask(page, "query", "attachments:get", attrs)));
  return (files as { imageSize?: object }[]).map(({ imageSize }) => imageSize);
}

/** What moved. The sidebar does as it learns how many 프로젝트 there are, which `loading.spec.ts` watches. */
const moved = async (page: Page) => (await shifts(page)).filter((shift) => !shift.startsWith("sidebar "));

/**
 * A browser of the same 사용자 that has never opened the 노트. The server is slow to say what its image is, and the image
 * waits until `release`.
 */
async function openAnew(browser: Browser, user: User, page: Page, viewport?: { width: number; height: number }) {
  const context = await browser.newContext();
  const network = await Network.of(context);
  const other = await context.newPage();
  await signIn(other, user);
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  await other.route("**/api/storage/*", async (route) => {
    await released;
    await route.continue();
  });
  if (viewport) {
    await other.setViewportSize(viewport);
  }
  await watchLoading(other);
  network.holdAnswersOnceAsked("attachments:get");
  await other.goto(page.url());
  await expect.poll(() => network.isHoldingAnswers).toBe(true);
  await untilWaitShows(other);
  network.releaseAnswers();
  return { other, network, release };
}

const placeOf = async (page: Page) => (await below(page).boundingBox())!.y;
const writeBelow = async (page: Page) => {
  await body(page).locator("p").last().click();
  await page.keyboard.type(BELOW);
};
const saved = (page: Page) => expect(page.getByRole("status").filter({ hasText: "저장됨" })).toBeVisible();

// `network` first: it must be there before the browser opens the app.
test.beforeEach(async ({ network: _, page, user }) => {
  await signIn(page, user);
  await openNewNote(page);
});

for (const [name, viewport] of [
  ["넓은 화면", { width: 1440, height: 1200 }],
  ["휴대폰", { width: 390, height: 844 }],
] as const) {
  test(`새로 올린 이미지는 처음 여는 기기에서도 아래 글을 밀지 않는다: ${name}`, async ({ browser, page, user }) => {
    await pasteFile(page, { ...PHOTO, body: await picture(page, { width: 900, height: 600 }) });
    await expect(image(page)).toBeVisible();
    await writeBelow(page);
    await untilUploaded(page);
    await saved(page);
    await expect.poll(() => sizes(page)).toEqual([{ width: 900, height: 600 }]);

    const { other, network, release } = await openAnew(browser, user, page, viewport);
    await untilSeen(below(other));
    const before = await placeOf(other);
    release();
    await drawn(other);
    await untilLoaded(other);
    expect(await placeOf(other)).toBe(before);
    expect(await moved(other)).toEqual([]);
    const box = (await image(other).boundingBox())!;
    expect(box.width / box.height).toBeCloseTo(1.5, 1);
    expect(recorded(network)).toBe(0);
  });
}

test("전에 올린 이미지는 한 번 본 뒤부터 어느 기기에서도 아래 글을 밀지 않는다", async ({ browser, page, user, network }) => {
  await attachElsewhere(page, [{ ...PHOTO, body: await picture(page, { width: 500, height: 400 }) }]);
  await expect.poll(() => sizes(page)).toEqual([{ width: 500, height: 400 }]);
  await writeBelow(page);
  await saved(page);
  await page.reload();
  await drawn(page);

  const { other, network: others, release } = await openAnew(browser, user, page);
  await untilSeen(below(other));
  const before = await placeOf(other);
  release();
  await drawn(other);
  await untilLoaded(other);
  expect(await placeOf(other)).toBe(before);
  expect(await moved(other)).toEqual([]);
  expect([recorded(network), recorded(others)]).toEqual([1, 0]);
});

/** `jpeg` with EXIF that says to turn it a quarter. */
const turned = (jpeg: Buffer) => {
  const orientation = [0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0, 0, 0, 0, 0];
  const exif = [0xff, 0xe1, 0, 34, ...Buffer.from("Exif\0\0MM"), 0, 42, 0, 0, 0, 8, ...orientation];
  return Buffer.concat([jpeg.subarray(0, 2), Buffer.from(exif), jpeg.subarray(2)]);
};

test("돌아간 사진은 돌린 크기로, 크기가 없는 SVG 는 브라우저가 주는 크기로 자리를 잡는다", async ({ page }) => {
  const jpeg = turned(await picture(page, { width: 400, height: 300 }, "image/jpeg"));
  await pasteFile(page, { name: "세로.jpg", type: "image/jpeg", body: jpeg });
  await expect(image(page, "세로.jpg")).toBeVisible();
  const content = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>';
  await pasteFile(page, { name: "도형.svg", type: "image/svg+xml", content });
  await drawn(page, "도형.svg");
  await untilUploaded(page);
  await expect
    .poll(() => sizes(page))
    .toEqual([
      { width: 300, height: 400 },
      { width: 150, height: 150 },
    ]);
  for (const [name, width, height] of [
    ["세로.jpg", 300, 400],
    ["도형.svg", 150, 150],
  ] as const) {
    expect(await image(page, name).boundingBox()).toMatchObject({ width, height });
  }
});

test("오프라인에서 넣은 이미지도 껐다 켤 때 밀지 않고, 연결되면 크기까지 올라간다", async ({ page, network }) => {
  await write(page, "위");
  await saved(page);
  await untilNoteKept(page, "위");
  await network.cutBackend();
  await expect(page.getByText("서버와 연결이 끊겼습니다.")).toBeVisible();
  await pasteFile(page, { ...PHOTO, body: await picture(page, { width: 500, height: 400 }) });
  await drawn(page);
  await writeBelow(page);
  await expect.poll(async () => JSON.stringify(await drafts(page))).toContain(BELOW);
  await watchLoading(page);
  await page.reload();
  await drawn(page);
  await untilLoaded(page);
  expect(await moved(page)).toEqual([]);
  expect(await image(page).boundingBox()).toMatchObject({ width: 500, height: 400 });
  await network.restoreBackend();
  await untilUploaded(page);
  await expect.poll(() => sizes(page)).toEqual([{ width: 500, height: 400 }]);
  expect(recorded(network)).toBe(0);
});

test("브라우저가 그리지 못하는 이미지는 크기 없이 올라간다", async ({ page }) => {
  await pasteFile(page, { name: "사진.heic", type: "image/heic", content: "그릴 수 없는 내용" });
  await expect(image(page, "사진.heic")).toBeAttached();
  await untilUploaded(page);
  await expect.poll(() => sizes(page)).toEqual([undefined]);
});

test("연결 없이 못 받은 이미지는 자리를 지키고 있다가 연결되면 그 자리에 뜬다", async ({ page, network }) => {
  await attachElsewhere(page, [{ ...PHOTO, body: await picture(page, { width: 500, height: 400 }) }]);
  await expect.poll(() => sizes(page)).toEqual([{ width: 500, height: 400 }]);
  await writeBelow(page);
  await saved(page);
  await untilNoteKept(page, BELOW);
  await untilKept(page, "attachments:get", PHOTO.name);
  await drawn(page);
  // As if it had been dropped to make room.
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        indexedDB.deleteDatabase("zk-note-files").onblocked = resolve;
      }),
  );
  await network.cutBackend();
  await page.reload();
  await expect(page.getByRole("button", { name: /^사진/u })).toContainText("연결되면 볼 수 있습니다");
  // The line that says the server is out of reach is above all this.
  const top = async () => (await placeOf(page)) - (await body(page).boundingBox())!.y;
  const waiting = await top();
  await network.restoreBackend();
  await drawn(page);
  expect(await top()).toBe(waiting);
  expect(waiting).toBeGreaterThan(400);
});
