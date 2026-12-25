import { describe, expect, it } from "vitest";
import { localDate } from "../local-date.ts";

describe("localDate", () => {
  it("formats the local calendar day with zero padding", () => {
    expect(localDate(new Date(2026, 0, 5, 9, 30))).toBe("2026-01-05");
  });

  // vitest.config.ts pins TZ to Asia/Seoul, so these local times fall on a
  // different UTC day and a UTC-based date would fail them.
  it("uses the local day just after midnight, not the UTC day", () => {
    expect(localDate(new Date(2026, 11, 13, 0, 30))).toBe("2026-12-13");
  });

  it("uses the local day just before midnight", () => {
    expect(localDate(new Date(2026, 11, 13, 23, 59))).toBe("2026-12-13");
  });
});
