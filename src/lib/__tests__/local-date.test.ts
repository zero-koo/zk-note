import { describe, it, expect } from "vitest";
import { localDate } from "../local-date";

describe("localDate", () => {
  it("formats the local calendar day with zero padding", () => {
    expect(localDate(new Date(2026, 0, 5, 9, 30))).toBe("2026-01-05");
  });

  it("stays on the local day just before midnight", () => {
    expect(localDate(new Date(2026, 11, 13, 23, 59))).toBe("2026-12-13");
  });
});
