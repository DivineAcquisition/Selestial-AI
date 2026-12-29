import { describe, expect, it } from "vitest";

import { boundsOf, byUrgency, cluster, CLUSTER_MAX_ZOOM, markerLabel, matches, NO_FILTERS, readParams, shapeOf, stacks, stepWords, visible, worldPixel, worstShape, writeParams, boardColumns, broughtIn, inViewOrder, placeIn, pointAt, type CheckInSteps, type VisitLike } from "./logic";

let n = 0;
function visit(over: Omit<Partial<VisitLike>, "field"> & { field?: Partial<VisitLike["field"]> } = {}): VisitLike {
  n += 1;
  const { field, ...rest } = over;
  return {
    jobId: `job${n}`,
    startsAt: 1_000 * n,
    serviceType: "Standard clean",
    cancelled: false,
    customer: `Customer ${n}`,
    crew: [],
    ...rest,
    field: {
      propertyId: `prop${n}`,
      point: { lat: 40 + n * 0.1, lng: -75 },
      area: { id: "zip:19103", label: "ZIP 19103" },
      stage: "confirmed",
      attention: [],
      dims: { execution: "scheduled", quality: { state: "not_submitted" } },
      ...field,
    },
  };
}

describe("a missing check-in", () => {
  const steps: CheckInSteps = { deadlineAt: 0, contactAt: 10, alertAt: 20, noShowAt: 40, moved: false, ask: "not_due", askWhy: null, askedAt: null };
  const say = (over: Partial<CheckInSteps>, now = 5) => stepWords({ ...steps, ...over }, (at) => `:${at}`, now);

  it("counts down on the server's own times, and says a text went only when it did", () => {
    expect(say({}).words).toBe("Dispatch asks them at :10 if there is no check-in.");
    expect(say({ ask: "delivered", askedAt: 11 }, 12).words).toBe("Asked at :11. You're told at :20 if there is still no check-in.");
    expect(say({ ask: "sent", askedAt: 11 }, 25).words).toBe("Asked at :11, delivery not confirmed. A no-show can be decided from :40 if there is still no check-in.");
    for (const [ask, words] of [["blocked", "Nobody has asked them. Dispatch is paused. Call them."], ["failed", "The text asking them did not go. Dispatch is paused. Call them."], ["held", "The text asking them is waiting. Dispatch is paused."], ["awaiting_review", "The text asking them waits for your approval."]] as const) expect(say({ ask, askWhy: "Dispatch is paused" }), ask).toEqual({ words, problem: true });
  });
});

describe("filters", () => {
  it("narrows by needs attention, area, service, status, Quality group and team", () => {
    const attention = visit({ field: { attention: [{ code: "arrival", words: "Late" }] } });
    const quiet = visit();
    expect(matches(attention, { ...NO_FILTERS, attention: true }, [])).toBe(true);
    expect(matches(quiet, { ...NO_FILTERS, attention: true }, [])).toBe(false);
    expect(matches(quiet, { ...NO_FILTERS, area: "zip:00000" }, [])).toBe(false);
    expect(matches(quiet, { ...NO_FILTERS, service: "Deep clean" }, [])).toBe(false);
    expect(matches(quiet, { ...NO_FILTERS, status: "confirmed" }, [])).toBe(true);
    expect(matches(quiet, { ...NO_FILTERS, status: "in_progress" }, [])).toBe(false);
    const failed = visit({ field: { dims: { execution: "submitted", quality: { state: "failed" } } } });
    const blocked = visit({ field: { dims: { execution: "submitted", quality: { state: "blocked" } } } });
    expect(matches(failed, { ...NO_FILTERS, quality: "not_reviewed" }, [])).toBe(true);
    expect(matches(blocked, { ...NO_FILTERS, quality: "not_reviewed" }, [])).toBe(true);
    // Blocked or failed never count as reviewed.
    expect(matches(failed, { ...NO_FILTERS, quality: "complete" }, [])).toBe(false);
    const crewed = visit({ crew: [{ cleanerId: "c1" }] });
    expect(matches(crewed, { ...NO_FILTERS, team: "t1" }, [{ id: "t1", cleanerIds: ["c1"] }])).toBe(true);
    expect(matches(quiet, { ...NO_FILTERS, team: "t1" }, [{ id: "t1", cleanerIds: ["c1"] }])).toBe(false);
  });

  it("hides cancelled visits unless they are asked for, and puts attention first", () => {
    const cancelled = visit({ cancelled: true, field: { stage: null, dims: { execution: "canceled", quality: { state: "not_submitted" } } } });
    const late = visit({ startsAt: 99_999, field: { attention: [{ code: "x", words: "x" }] } });
    const early = visit({ startsAt: 1 });
    expect(visible([early, cancelled, late], NO_FILTERS, []).map((v) => v.jobId)).toEqual([late.jobId, early.jobId]);
    expect(visible([early, cancelled, late], { ...NO_FILTERS, status: "cancelled" }, []).map((v) => v.jobId)).toEqual([cancelled.jobId]);
    expect(byUrgency(late, early)).toBeLessThan(0);
  });
});

describe("the address", () => {
  it("round-trips the view, the selected visit, the day and the filters", () => {
    const written = writeParams(new URLSearchParams("open=job:1"), { view: "board", selected: "j9", day: "2026-12-05", filters: { ...NO_FILTERS, quality: "decision", attention: true } });
    expect(written.get("open")).toBe("job:1");
    const read = readParams(written);
    expect(read).toEqual({ view: "board", selected: "j9", day: "2026-12-05", filters: { ...NO_FILTERS, quality: "decision", attention: true } });
    // Defaults leave the address clean, and unknown values fall back.
    expect(writeParams(written, { view: "map", selected: null, filters: NO_FILTERS, day: null }).toString()).toBe("open=job%3A1");
    expect(readParams(new URLSearchParams("view=globe&status=nope&day=yesterday")).view).toBe("map");
    expect(readParams(new URLSearchParams("status=nope")).filters.status).toBe("all");
  });
});

describe("markers", () => {
  it("gives each state its own shape, attention first", () => {
    expect(shapeOf(visit({ field: { attention: [{ code: "a", words: "a" }], stage: "in_progress" } }))).toBe("diamond");
    expect(shapeOf(visit({ field: { stage: "unconfirmed" } }))).toBe("dashed");
    expect(shapeOf(visit({ field: { stage: "in_progress" } }))).toBe("dot");
    expect(shapeOf(visit({ field: { stage: "completed" } }))).toBe("filled_square");
    expect(shapeOf(visit({ cancelled: true }))).toBe("cross");
    expect(worstShape([visit({ field: { stage: "completed" } }), visit({ field: { stage: "unconfirmed" } })])).toBe("dashed");
  });

  it("labels markers without private details", () => {
    const one = visit({ customer: "Dana", field: { dims: { execution: "submitted", quality: { state: "blocked" } }, stage: "submitted" } });
    const label = markerLabel([one], () => "10:00 AM");
    expect(label).toContain("Dana");
    expect(label).toContain("Not reviewed: blocked");
    expect(markerLabel([one, visit({ field: { attention: [{ code: "a", words: "a" }] } })], () => "")).toBe("2 visits at one property, 1 need attention.");
  });
});

describe("stacking and clustering", () => {
  it("puts every visit at one property on one marker and leaves unmapped visits out", () => {
    const a = visit({ field: { propertyId: "same", point: { lat: 40, lng: -75 } } });
    const b = visit({ field: { propertyId: "same", point: { lat: 40, lng: -75 } } });
    const none = visit({ field: { point: null } });
    const out = stacks([a, b, none]);
    expect(out).toHaveLength(1);
    expect(out[0]!.visits.map((v) => v.jobId)).toEqual([a.jobId, b.jobId]);
  });

  it("clusters nearby properties when zoomed out and separates them when zoomed in", () => {
    const near = [visit({ field: { point: { lat: 40.0, lng: -75.0 } } }), visit({ field: { point: { lat: 40.001, lng: -75.001 } } })];
    const far = visit({ field: { point: { lat: 41, lng: -74 } } });
    const zoomedOut = cluster(stacks([...near, far]), 10);
    expect(zoomedOut).toHaveLength(2);
    expect(zoomedOut.find((c) => c.stacks.length === 2)!.count).toBe(2);
    expect(cluster(stacks([...near, far]), CLUSTER_MAX_ZOOM + 1)).toHaveLength(3);
    // Stable: the same input gives the same keys, so an update does not reshuffle markers.
    expect(cluster(stacks([...near, far]), 10).map((c) => c.key)).toEqual(zoomedOut.map((c) => c.key));
  });

  it("projects with Web Mercator and fits a box around points", () => {
    const origin = worldPixel({ lat: 0, lng: 0 }, 0);
    expect(origin.x).toBeCloseTo(128);
    expect(origin.y).toBeCloseTo(128);
    expect(worldPixel({ lat: 0, lng: 180 }, 1).x).toBeCloseTo(512);
    expect(boundsOf([])).toBeNull();
    const one = boundsOf([{ lat: 40, lng: -75 }])!;
    expect(one.north).toBeGreaterThan(one.south);
    expect(boundsOf([{ lat: 40, lng: -75 }, { lat: 41, lng: -74 }])).toEqual({ north: 41, south: 40, east: -74, west: -75 });
  });
});

describe("the order Previous and Next follow", () => {
  const row = (jobId: string, stage: "confirmed" | "in_progress" | "completed", cancelled = false) => visit({ jobId, cancelled, field: { stage } });
  const day = [row("a", "in_progress"), row("b", "confirmed"), row("c", "completed"), row("d", "confirmed")];

  it("is the list's on the map and in the list, and goes down each column on the board", () => {
    expect(inViewOrder(day, "map").map((v) => v.jobId)).toEqual(["a", "b", "c", "d"]);
    expect(inViewOrder(day, "board").map((v) => v.jobId)).toEqual(["b", "d", "a", "c"]);
    expect(boardColumns([...day, row("x", "confirmed", true)]).at(-1)).toMatchObject({ id: "cancelled", visits: [{ jobId: "x" }] });
  });

  it("goes on from where a visit was once it leaves the list, passing none over", () => {
    const ids = (place: ReturnType<typeof placeIn>) => [place.previous && (place.previous as { jobId: string }).jobId, place.next && (place.next as { jobId: string }).jobId];
    expect(ids(placeIn(day, "b", null))).toEqual(["a", "c"]);
    expect(ids(placeIn(day, "a", null))).toEqual([null, "b"]);
    const left = day.filter((v) => v.jobId !== "b");
    expect(placeIn(left, "b", 1).index).toBe(-1);
    expect(ids(placeIn(left, "b", 1))).toEqual(["a", "c"]);
    expect(ids(placeIn(left, "elsewhere", null))).toEqual([null, "a"]);
    expect(ids(placeIn([], "b", 1))).toEqual([null, null]);
  });
});

describe("bringing a pin into view", () => {
  const middle = { lat: 30.2672, lng: -97.7431 };
  const box = { w: 600, h: 400 };
  const away = (x: number, y: number) => {
    const from = worldPixel(middle, 13);
    return pointAt({ x: from.x + x, y: from.y + y }, 13);
  };

  it("leaves the map alone when the pin already shows", () => {
    expect(broughtIn(away(0, 0), middle, 13, box)).toBeNull();
    expect(broughtIn(away(270, -170), middle, 13, box)).toBeNull();
  });

  it("moves only as far as it takes, and only the way it has to", () => {
    const to = broughtIn(away(500, 0), middle, 13, box)!;
    const [from, now, pin] = [worldPixel(middle, 13), worldPixel(to, 13), worldPixel(away(500, 0), 13)];
    expect(now.y).toBeCloseTo(from.y, 3);
    expect(pin.x - now.x).toBeCloseTo(600 / 2 - 72, 3);
  });

  it("counts the part a panel covers as hidden, and brings the pin out from under it", () => {
    const covered = { ...box, right: 250 };
    // At 400 of 600 across it shows on the bare map, and is under a panel over the last 250.
    expect(broughtIn(away(100, 0), middle, 13, box)).toBeNull();
    const now = worldPixel(broughtIn(away(100, 0), middle, 13, covered)!, 13);
    expect(worldPixel(away(100, 0), 13).x - now.x + 600 / 2).toBeCloseTo(600 - 250 - 72, 3);
    expect(broughtIn(away(-100, 0), middle, 13, covered)).toBeNull();
    // Covered all over, there is nowhere to bring it to, so the map stays put.
    expect(broughtIn(away(100, 0), middle, 13, { ...box, right: 560 })).toBeNull();
  });
});
