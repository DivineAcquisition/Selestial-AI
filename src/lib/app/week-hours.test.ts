import { describe, expect, it } from "vitest";

import { firstRows, rowOk, rowsOf, windowsOf } from "./week-hours";

const w = (weekday: number, startMinute: number, endMinute: number) => ({ weekday, startMinute, endMinute });
const sorted = (rows: ReturnType<typeof w>[]) => [...rows].sort((a, b) => a.weekday - b.weekday || a.startMinute - b.startMinute);

describe("weekly hours", () => {
  it("stores a night as two days and reads it back as one, Saturday into Sunday included", () => {
    const rows = [w(2, 1_260, 360), w(6, 1_320, 300), w(3, 540, 1_020), w(4, 1_080, 0), w(5, 0, 0)];
    const stored = windowsOf(rows);
    expect(stored).toEqual([w(2, 1_260, 1_440), w(3, 0, 360), w(6, 1_320, 1_440), w(0, 0, 300), w(3, 540, 1_020), w(4, 1_080, 1_440), w(5, 0, 1_440)]);
    expect(sorted(windowsOf(rowsOf(stored)))).toEqual(sorted(stored));
    expect(rowsOf(stored)).toContainEqual(w(2, 1_260, 360));
    expect(rowsOf(stored)).toContainEqual(w(6, 1_320, 300));
  });
  it("never loses hours a one-row form doesn't show", () => {
    const stored = [w(1, 480, 720), w(1, 1_080, 1_260), w(2, 480, 1_020)];
    const { first, rest } = firstRows(stored);
    expect(first[1]).toEqual(w(1, 480, 720));
    expect(rest).toEqual([w(1, 1_080, 1_260)]);
    expect(sorted(windowsOf([...Object.values(first).flatMap((row) => row ?? []), ...rest]))).toEqual(stored);
  });
  it("refuses only a row with no length", () => {
    expect([rowOk(w(1, 480, 480)), rowOk(w(1, 0, 0)), rowOk(w(1, 1_260, 360))]).toEqual([false, true, true]);
  });
});
