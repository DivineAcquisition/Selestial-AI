import { atLocalTime, clockOf, duration, phone, shortDate, startOfDay } from "./format";

describe("atLocalTime", () => {
  it("reads a clock time on the company's own day", () => {
    const at = Date.UTC(2026, 6, 15, 18, 0); // 2pm in New York
    const result = atLocalTime(at, "09:30", "America/New_York");
    expect(result).toBe(Date.UTC(2026, 6, 15, 13, 30));
    expect(clockOf(result!, "America/New_York")).toBe("09:30");
  });

  it("is right on a daylight-saving change day", () => {
    const changeDay = Date.UTC(2026, 2, 8, 17, 0); // 8 March 2026, US clocks go forward at 2am
    expect(atLocalTime(changeDay, "01:00", "America/New_York")).toBe(Date.UTC(2026, 2, 8, 6, 0));
    expect(atLocalTime(changeDay, "10:00", "America/New_York")).toBe(Date.UTC(2026, 2, 8, 14, 0));
    expect(startOfDay(changeDay, "America/New_York")).toBe(Date.UTC(2026, 2, 8, 5, 0));
  });

  it("refuses what isn't a clock time", () => {
    expect(atLocalTime(Date.now(), "9.30", "UTC")).toBeNull();
    expect(atLocalTime(Date.now(), "25:00", "UTC")).toBeNull();
  });

  it("words a duration", () => {
    expect(duration(135)).toBe("2 h 15 min");
    expect(duration(45)).toBe("45 min");
    expect(duration(60)).toBe("1 h");
  });
});

describe("shortDate and phone", () => {
  it("words a calendar date without shifting it", () => {
    expect(shortDate("2026-12-02")).toMatch(/^Dec 2/);
    expect(shortDate("not a date")).toBe("not a date");
  });
  it("formats a US number and leaves others alone", () => {
    expect(phone("+12125550142")).toBe("(212) 555-0142");
    expect(phone("+447700900123")).toBe("+447700900123");
  });
});
