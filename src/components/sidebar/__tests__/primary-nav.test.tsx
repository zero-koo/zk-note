/** The sidebar's 태스크 count is the 태스크 screen's 「N개 남음」 (ADR-0023). */

import { cleanup, render, screen } from "@testing-library/react";
import { useQuery } from "convex/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OPEN_TASK_LIMIT } from "../../../../convex/limits.ts";
import { PrimaryNav } from "../PrimaryNav.tsx";

vi.mock("convex/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("convex/react")>()),
  useQuery: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: ReactNode }) => <a href={to}>{children}</a>,
  useParams: () => ({}),
}));
vi.mock("../use-on-today", () => ({ useOnToday: () => false }));

afterEach(cleanup);

const listing = (tasks: object[]) =>
  vi.mocked(useQuery).mockImplementation(((query: never) => (getFunctionName(query) === "tasks:list" ? tasks : [])) as never);

describe("<PrimaryNav />", () => {
  it("counts the open 태스크 that have a row, those under a 티켓 too, one folded under a 할 일 not", () => {
    listing([
      { _id: "t1", status: "in_review", projectId: "p1" },
      { _id: "t2", status: "todo", parentId: "t1", followedProjectId: "p1" },
      { _id: "t3", status: "todo" },
      { _id: "t4", status: "todo", parentId: "t3" },
      { _id: "t5", status: "done" },
    ]);
    render(<PrimaryNav />);
    expect(screen.getByRole("link", { name: "태스크 남은 태스크 3개" })).toBeTruthy();
  });

  it("says there may be more once the list reaches its cap", () => {
    listing(Array.from({ length: OPEN_TASK_LIMIT }, (_, i) => ({ _id: `t${i}`, status: "todo" })));
    render(<PrimaryNav />);
    expect(screen.getByRole("link", { name: `태스크 남은 태스크 ${OPEN_TASK_LIMIT}개 이상` })).toBeTruthy();
    expect(screen.getByText(`${OPEN_TASK_LIMIT}+`)).toBeTruthy();
  });

  it("leads to 습관 without reading them: the server is asked only once their screen is open", () => {
    listing([]);
    render(<PrimaryNav />);
    expect(screen.getByRole("link", { name: "습관" }).getAttribute("href")).toBe("/habits");
    const asked = vi.mocked(useQuery).mock.calls.map(([query]) => getFunctionName(query));
    expect(asked.filter((name) => name.startsWith("habits:"))).toEqual([]);
  });
});
