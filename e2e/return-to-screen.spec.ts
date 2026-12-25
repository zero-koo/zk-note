import type { Browser, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { test } from "./fixtures.ts";
import type { Network } from "./network.ts";
import { body, onAnotherDevice, openNewNote, write } from "./notes.ts";
import { letPass } from "./pause.ts";
import { show } from "./screen.ts";
import { signIn, type User } from "./sign-in.ts";

/** Without help, the client would now wait 8 to 24 seconds before the next. */
async function untilWaitsAreLong(network: Network): Promise<void> {
  const before = network.tries;
  await expect.poll(() => network.tries - before, { timeout: 40_000 }).toBe(4);
}

async function writeCutOff({ page, user, network }: { page: Page; user: User; network: Network }): Promise<void> {
  await signIn(page, user);
  await openNewNote(page);
  await network.cutBackend();
  await write(page, "끊긴 동안 쓴 글");
}

async function expectSaved(browser: Browser, user: User, page: Page): Promise<void> {
  const other = await onAnotherDevice(browser, user, page);
  await expect(body(other)).toHaveText("끊긴 동안 쓴 글");
}

test("화면에 돌아오면 5초 안에 다시 연결하고 못 보낸 글을 저장한다", async ({ browser, page, user, network }) => {
  await writeCutOff({ page, user, network });
  await untilWaitsAreLong(network);
  await show(page, "hidden");
  await network.restoreBackend();
  const before = network.connections;
  await show(page, "visible");
  await expect.poll(() => network.connections - before, { timeout: 5000 }).toBe(1);
  await expectSaved(browser, user, page);
});

test("돌아와서 한 첫 시도가 실패해도 곧 다시 시도한다", async ({ browser, page, user, network }) => {
  test.slow();
  await writeCutOff({ page, user, network });
  await untilWaitsAreLong(network);
  await show(page, "hidden");
  const triesBefore = network.tries;
  await show(page, "visible");
  await expect.poll(() => network.tries - triesBefore, { timeout: 5000 }).toBeGreaterThanOrEqual(2);
  // Every failure makes the client's own next wait longer, so the help must not end before it is connected.
  await expect.poll(() => network.tries - triesBefore, { timeout: 20_000 }).toBeGreaterThanOrEqual(11);
  const before = network.connections;
  await network.restoreBackend();
  await expect.poll(() => network.connections - before, { timeout: 7000 }).toBe(1);
  await expectSaved(browser, user, page);
});

// biome-ignore lint/suspicious/useExpect: `expectSaved` does the expecting.
test("데스크톱에서는 숨어 있어도 다시 연결한다", async ({ browser, page, user, network }) => {
  await writeCutOff({ page, user, network });
  await show(page, "hidden");
  await network.restoreBackend();
  await expectSaved(browser, user, page);
});

test.describe("Android", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36",
  });

  test("숨어 있는 동안에는 시도하지 않고, 돌아오면 바로 연결한다", async ({ browser, page, user, network }) => {
    await signIn(page, user);
    await openNewNote(page);
    await show(page, "hidden");
    const triesBefore = network.tries;
    await network.cutBackend();
    // Long enough for the client's first two waits, of 1.5 and 3 seconds at most.
    await letPass(page, 5000);
    expect(network.tries).toBe(triesBefore);

    await write(page, "끊긴 동안 쓴 글");
    await network.restoreBackend();
    const before = network.connections;
    await show(page, "visible");
    await expect.poll(() => network.connections - before, { timeout: 5000 }).toBe(1);
    await expectSaved(browser, user, page);
  });

  test("숨을 때 답을 기다리던 시도에 묶이지 않는다", async ({ browser, page, user, network }) => {
    await writeCutOff({ page, user, network });
    network.stallNextTry();
    const triesBefore = network.tries;
    await expect.poll(() => network.tries).toBe(triesBefore + 1);
    await show(page, "hidden");
    await network.restoreBackend();
    const before = network.connections;
    await show(page, "visible");
    await expect.poll(() => network.connections - before, { timeout: 5000 }).toBe(1);
    await expectSaved(browser, user, page);
  });
});
