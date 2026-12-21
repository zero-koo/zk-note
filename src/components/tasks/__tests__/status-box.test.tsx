/**
 * The box each of the six statuses is drawn with (DESIGN.md 「체크박스」,
 * ADR-0018): 완료 is a check and 안 하기로 함 a cross, the open ones none.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { StatusBox } from "../StatusMenu";
import { STATUSES } from "../../../../convex/taskStatus";

afterEach(cleanup);

const glyph = (status: (typeof STATUSES)[number]) => {
  const { container } = render(<StatusBox status={status} />);
  const box = container.firstElementChild!;
  return {
    path: box.querySelector("path")?.getAttribute("d") ?? null,
    inner: box.querySelector("span") !== null,
    dashed: box.className.includes("border-dashed"),
  };
};

describe("StatusBox", () => {
  it("draws a check for 완료 and a cross for 안 하기로 함", () => {
    expect(glyph("done").path).toBe("M20 6 9 17l-5-5");
    expect(glyph("canceled").path).toBe("M18 6 6 18M6 6l12 12");
  });

  it("draws 초안 dashed and empty, 할 일 plain and empty", () => {
    expect(glyph("draft")).toEqual({ path: null, inner: false, dashed: true });
    expect(glyph("todo")).toEqual({ path: null, inner: false, dashed: false });
  });

  it("marks 진행 중 and 리뷰 중 inside the box, each its own way", () => {
    const { container } = render(
      <>
        <StatusBox status="in_progress" />
        <StatusBox status="in_review" />
      </>,
    );
    const [progress, review] = [...container.children].map((box) => box.querySelector("span")!.className);
    expect(progress).toContain("bg-accent");
    expect(review).toContain("bg-canvas");
  });
});
