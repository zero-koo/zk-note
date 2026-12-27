import type { Page } from "@playwright/test";

interface Point {
  x: number;
  y: number;
}

/** A finger put on the screen, as the browser hears of one: it scrolls unless the page keeps it from that. */
export async function finger(page: Page, on: Point) {
  const client = await page.context().newCDPSession(page);
  let at = on;
  const send = (type: "touchStart" | "touchMove" | "touchEnd", touchPoints: Point[]) =>
    client.send("Input.dispatchTouchEvent", { type, touchPoints });
  await send("touchStart", [at]);
  return {
    moveTo: async (to: Point) => {
      const from = at;
      for (let step = 1; step <= 8; step += 1) {
        at = { x: from.x + ((to.x - from.x) * step) / 8, y: from.y + ((to.y - from.y) * step) / 8 };
        await send("touchMove", [at]);
      }
    },
    lift: () => send("touchEnd", []),
  };
}
