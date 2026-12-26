import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { dayInWords } from "./board";
import { gapWords, rowsFor } from "./schedule";
import { openWords, placesOf, Staffing, staffingTotals, type JobRow } from "./shared";

const row = (required: number, accepted: number, offersOut: number, extra: object = {}) => ({ requiredCrew: required, acceptedCrew: accepted, openPlaces: Math.max(0, required - accepted), offersOut, status: "scheduled", group: "needs_staffing", ...extra }) as unknown as JobRow;

describe("staffing", () => {
  it("never counts an offer as an acceptance", () => {
    expect(placesOf(row(3, 1, 2))).toEqual({ accepted: 1, asked: 2, unasked: 0 });
    const html = renderToStaticMarkup(<Staffing row={row(3, 1, 2)} />);
    expect(html).toContain("1 of 3 accepted");
    expect(html).toContain("2 places open, 2 asked and not answered");
    expect(html).toContain('data-staffing="asked"');
  });
  it("keeps several offers for one place as one open place", () => {
    expect(placesOf(row(1, 0, 4))).toEqual({ accepted: 0, asked: 1, unasked: 0 });
    expect(openWords(row(1, 0, 4))).toBe("1 place open, 4 asked and not answered");
  });
  it("says when nobody has been asked, and nothing about a cancelled or full visit", () => {
    expect(openWords(row(2, 1, 0))).toBe("1 place open, nobody asked");
    expect(openWords(row(2, 2, 0))).toBeNull();
    expect(openWords(row(2, 0, 0, { status: "cancelled" }))).toBeNull();
  });
  it("totals only visits that still need people", () => {
    expect(staffingTotals([row(3, 1, 1), row(1, 0, 0), row(2, 2, 0), row(2, 0, 0, { status: "cancelled" }), row(1, 1, 0, { group: "closed" })])).toEqual({ visits: 3, required: 6, accepted: 3, offers: 1, open: 3, short: 2 });
  });
});

describe("blocks in a lane", () => {
  it("puts blocks that overlap on rows of their own, and reuses a row once it is free", () => {
    const blocks = [{ startsAt: 9, endsAt: 12 }, { startsAt: 11, endsAt: 13 }, { startsAt: 12, endsAt: 14 }];
    const { rowOf, rows } = rowsFor(blocks);
    expect(rows).toBe(2);
    expect(blocks.map((block) => rowOf.get(block))).toEqual([0, 1, 0]);
    expect(rowsFor([]).rows).toBe(1);
  });
});

describe("what Dispatch says about the day", () => {
  const row = (over: Record<string, unknown>) => ({ jobId: "j", status: "scheduled", group: "fully_staffed", openPlaces: 0, offers: [], startsAt: 0, ...over }) as never;
  it("counts places, says what each is waiting for, and puts the owner's decision first", () => {
    const rows = [row({ jobId: "a", group: "offers_out", openPlaces: 1, offers: [{ name: "Grace Kim" }] }), row({ jobId: "b", group: "needs_staffing", openPlaces: 1, startsAt: 5 }), row({ jobId: "c", group: "awaiting_approval", openPlaces: 2, startsAt: 9 }), row({ jobId: "d" })];
    const said = dayInWords(rows, "today");
    expect(said.title).toBe("Four places to fill today.");
    expect(said.lines).toEqual(["One needs your yes.", "One is waiting for a cleaner to answer.", "Nobody’s been asked for one yet."]);
    expect(said.short.map((item) => item.jobId)).toEqual(["c", "b", "a"]);
    expect(gapWords(rows[0])).toBe("Asking Grace");
  });
  it("always has something true to say: covered, finished, empty, paused, or only part of the range", () => {
    expect(dayInWords([row({}), row({ jobId: "x" })], "tomorrow")).toMatchObject({ title: "Everyone’s covered tomorrow.", lines: ["All 2 visits have the cleaners they need."] });
    expect(dayInWords([row({ group: "closed", status: "completed" })], "today").title).toBe("Nothing left to do today.");
    expect(dayInWords([], "today").title).toBe("Nothing booked today.");
    expect(dayInWords([row({ openPlaces: 1, group: "needs_staffing" })], "today", { paused: true, partial: true }).lines).toEqual(["Nobody’s been asked for one yet.", "I’m paused, so I won’t ask anyone.", "This counts only the visits loaded so far."]);
  });
});
