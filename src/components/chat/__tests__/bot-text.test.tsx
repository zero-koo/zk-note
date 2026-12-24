/** What the 봇 wrote as formatting, and what of it is never let through. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { BotText } from "../BotText";

const openExternal = vi.fn(async (_url: string) => {});
vi.mock("~/lib/platform", () => ({ usePlatform: () => ({ openExternal }) }));

beforeEach(() => openExternal.mockClear());
afterEach(cleanup);

describe("what the 봇 wrote", () => {
  it("shows lists, bold, code, tables and links as such", () => {
    render(
      <BotText
        text={[
          "## 이번 주",
          "**중요**한 `pnpm test`",
          "",
          "3. 하나",
          "4. 둘",
          "   - [x] 안쪽",
          "",
          "| 이름 | 수 |",
          "|---|--:|",
          "| 로그인 | 2 |",
          "",
          "```ts",
          "const a = '<b>';",
          "```",
          "",
          "[문서](https://example.com/a?b=1)",
        ].join("\n")}
      />,
    );
    expect(screen.getByRole("heading", { name: "이번 주" })).toBeDefined();
    expect(screen.getByText("중요").tagName).toBe("STRONG");
    expect(screen.getByText("pnpm test").tagName).toBe("CODE");
    expect(screen.getAllByRole("list")[0].getAttribute("start")).toBe("3");
    expect(screen.getByRole("img", { name: "끝남" })).toBeDefined();
    const table = within(screen.getByRole("table"));
    expect(table.getAllByRole("columnheader").map((cell) => cell.textContent)).toEqual(["이름", "수"]);
    expect(table.getByRole("cell", { name: "2" }).style.textAlign).toBe("right");
    expect(screen.getByText("const a = '<b>';").closest("pre")).not.toBeNull();

    const link = screen.getByRole("link", { name: "문서" });
    expect(link.title).toBe("https://example.com/a?b=1");
    fireEvent.click(link);
    expect(openExternal).toHaveBeenCalledWith("https://example.com/a?b=1");
  });

  it("keeps the line breaks of a plain answer", () => {
    const { container } = render(<BotText text={"두 개입니다.\n로그인과 캘린더\n\n끝"} />);
    expect(container.querySelectorAll("p")).toHaveLength(2);
    expect(container.querySelectorAll("br")).toHaveLength(1);
  });

  it("makes no element of HTML", () => {
    const html = '<img src="x" onerror="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)">여기</a>';
    const { container } = render(<BotText text={html} />);
    expect(container.querySelector("img, script, a")).toBeNull();
    expect(container.textContent).toContain("<script>alert(1)</script>");
  });

  it.each(["javascript:alert(1)", "data:text/html,x", "file:///etc/passwd", "tel:110", "vscode://file/x", "/settings"])(
    "makes no link to %s",
    (address) => {
      render(<BotText text={`[여기](${address})`} />);
      expect(screen.queryByRole("link")).toBeNull();
    },
  );

  it("fetches no image: it is a link to it", () => {
    const { container } = render(<BotText text="![비밀](https://evil.test/x?q=note)" />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByRole("link", { name: "비밀" }).title).toBe("https://evil.test/x?q=note");
  });
});
