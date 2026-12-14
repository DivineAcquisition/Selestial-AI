import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { destinations, newActivity } from "./changes";
import { MotionOptions, MotionPreferences, parseMode } from "./preferences";

describe("motion preferences", () => {
  it("accepts saved choices and ignores malformed storage", () => {
    expect(
      ["reduced", "calm", "standard", null, "other"].map(parseMode),
    ).toEqual(["reduced", "calm", "standard", "standard", "standard"]);
  });
  it("renders without storage or a browser", () => {
    const html = renderToStaticMarkup(
      <MotionPreferences>
        <MotionOptions />
      </MotionPreferences>,
    );
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html).toContain("Motion on this device");
  });
});

describe("event highlights", () => {
  const before = new Map([
    ["a", "1"],
    ["b", "2"],
  ]);
  it("does not replay unchanged records or animate new query results as transfers", () => {
    expect(destinations(before, new Map(before)).size).toBe(0);
    expect(destinations(before, new Map([["c", "3"]])).size).toBe(0);
  });
  it("detects movement with unchanged totals", () => {
    expect([
      ...destinations(
        before,
        new Map([
          ["b", "1"],
          ["a", "2"],
        ]),
      ),
    ]).toEqual(["1", "2"]);
  });
  it("groups simultaneous transitions into one highlight", () => {
    expect([
      ...destinations(
        before,
        new Map([
          ["a", "3"],
          ["b", "3"],
        ]),
      ),
    ]).toEqual(["3"]);
  });
  it("ignores old activity and already displayed IDs", () => {
    expect([
      ...newActivity(
        before,
        new Map([
          ["c", "3"],
          ["b", "4"],
          ["d", "1"],
        ]),
      ),
    ]).toEqual(["c"]);
  });
  it("limits a burst to three highlights", () => {
    expect(
      newActivity(
        before,
        new Map([
          ["a1", "7"],
          ["a2", "6"],
          ["a3", "5"],
          ["a4", "4"],
        ]),
      ).size,
    ).toBe(3);
  });
});
