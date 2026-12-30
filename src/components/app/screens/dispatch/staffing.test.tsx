import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { gapWords, rowsFor } from "./schedule";
import { openWords, placesOf, Staffing, type JobRow } from "./shared";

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

describe("what a gap is waiting for", () => {
  it("names who was asked, never who might say yes", () => {
    expect(gapWords(row(1, 0, 1, { group: "offers_out", offers: [{ name: "Grace Kim" }] }))).toBe("Asking Grace");
    expect(gapWords(row(1, 0, 0, { group: "awaiting_approval", offers: [] }))).toBe("Needs your yes");
    expect(gapWords(row(1, 0, 0, { offers: [] }))).toBe("Nobody asked yet");
  });
});
