import { describe, expect, test } from "vitest";
import { addDays, parseIsoDate, toIsoDate } from "./dates";

describe("dates", () => {
  test("writes a local day the way the api names it", () => {
    expect(toIsoDate(new Date(2026, 10, 2, 23, 59))).toBe("2026-11-02");
    expect(toIsoDate(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  test("steps over month and year borders", () => {
    expect(addDays("2026-11-01", -1)).toBe("2026-10-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });

  test("navigation stays inside the server's DateOnly range", () => {
    expect(addDays("0001-01-01", -1)).toBe("0001-01-01");
    expect(addDays("9999-12-31", 1)).toBe("9999-12-31");
    expect(addDays("0004-02-29", 1)).toBe("0004-03-01");
  });

  test.each(["", "0000-01-01", "10000-01-01", "2026-02-30", "2026-13-01", "02.11.2026", "2026-1-1"])("%j is not a date", text => {
    expect(parseIsoDate(text)).toBeNull();
  });

  test("an empty or missing value is not a date", () => {
    expect(parseIsoDate(null)).toBeNull();
    expect(parseIsoDate(undefined)).toBeNull();
  });
});
