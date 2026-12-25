/** What the 봇 wrote as formatting, and what of it is never let through. */

import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BotText } from "../BotText.tsx";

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
    const plain = "두 개입니다.\n로그인과 캘린더\n\n끝";
    const { container } = render(<BotText text={plain} />);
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

  it("keeps the address of a link it does not open, and shows one it does as the browser reads it", () => {
    const links = "[전화](tel:110) [은행](https://BANK.test/\u202ex)";
    const { container } = render(<BotText text={links} />);
    expect(container.textContent).toContain("전화 (tel:110)");
    expect(screen.getByRole("link", { name: "은행" }).title).toBe("https://bank.test/%E2%80%AEx");
  });

  it("leads where a linked image leads", () => {
    render(<BotText text="[![빌드](https://ci.test/i.svg)](https://ci.test/run)" />);
    expect(screen.getByRole("link", { name: "빌드" }).title).toBe("https://ci.test/run");
  });

  it("shows a table that would lose words, and an answer too big to draw, as written", () => {
    const table = "|a|b|\n|-|-|\n|1|2|셋|";
    const { container, rerender } = render(<BotText text={table} />);
    expect(screen.queryByRole("table")).toBeNull();
    expect(container.textContent).toContain("셋");

    const wide = 70;
    rerender(<BotText text={[`|${"a|".repeat(wide)}`, `|${"-|".repeat(wide)}`, ...new Array(9000).fill("|")].join("\n")} />);
    expect(container.querySelectorAll("*").length).toBeLessThan(10);
  });
});
