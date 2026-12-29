import { describe, expect, it } from "vitest";

import { columnsFor, fallingRibbons, runAnswer, trunkRibbons, underWay, type FlowItem } from "./pay-flow";

const panel = { x: 0, y: 0, w: 1136, h: 130 };
const row = (cents: number[], cols: number, w = 180): FlowItem[] => cents.map((c, i) => ({ id: `p${i}`, cents: c, box: { x: (i % cols) * (w + 12), y: 260 + Math.floor(i / cols) * 230, w, h: 190 } }));
const by = (list: { id: string; size: number }[], id: string) => list.find((r) => r.id === id)!;

describe("the ribbons to the cards", () => {
  it("are as thick as the pay, on one scale, and never wider than the card they reach", () => {
    const flow = fallingRibbons(panel, row([35000, 23000, 41000, 19000], 4));
    const scale = by(flow, "p0").size / 35000;
    for (const [i, cents] of [35000, 23000, 41000, 19000].entries()) expect(by(flow, `p${i}`).size).toBeCloseTo(cents * scale);
    for (const r of flow) expect(r.size).toBeLessThanOrEqual(180 - 36 + 0.01);
  });

  it("land in the middle of their own card, and leave the panel in order without crossing or overlapping", () => {
    const items = row([35000, 23000, 41000, 19000], 4);
    const flow = fallingRibbons(panel, items);
    flow.forEach((r, i) => {
      expect(r.land.x).toBeCloseTo(items[i].box.x + items[i].box.w / 2);
      if (i) expect(r.pieces[0].x0 - r.size / 2).toBeGreaterThanOrEqual(flow[i - 1].pieces[0].x0 + flow[i - 1].size / 2 - 0.01);
      expect(r.pieces[0].x0 - r.size / 2).toBeGreaterThanOrEqual(panel.x);
      expect(r.pieces[0].x0 + r.size / 2).toBeLessThanOrEqual(panel.x + panel.w);
    });
  });

  it("pass between the cards above for a second and third row, inside the column", () => {
    const items = row(Array.from({ length: 15 }, (_, i) => 10000 + i * 3000), 6);
    const flow = fallingRibbons(panel, items);
    expect(flow).toHaveLength(15);
    for (const item of items) {
      const r = flow.find((f) => f.id === item.id)!, line = Math.floor(Number(item.id.slice(1)) / 6);
      expect(r.pieces).toHaveLength(line + 1);
      expect(r.pieces.at(-1)!.y1).toBe(item.box.y + 3);
      expect(r.land.x - r.size / 2).toBeGreaterThanOrEqual(item.box.x);
      expect(r.land.x + r.size / 2).toBeLessThanOrEqual(item.box.x + item.box.w);
    }
  });

  it("keep the smallest pay in sight beside a very large one, and draw nothing for nobody", () => {
    expect(by(fallingRibbons(panel, row([900000, 500], 2)), "p1").size).toBe(4);
    expect(fallingRibbons(panel, [])).toEqual([]);
  });

  it("share one trunk on a phone, which never outgrows its room, however many people", () => {
    for (const n of [1, 4, 60]) {
      const items: FlowItem[] = Array.from({ length: n }, (_, i) => ({ id: `p${i}`, cents: 1000 + i * 997, box: { x: 64, y: 300 + i * 80, w: 290, h: 70 } }));
      const trunk = trunkRibbons({ x: 0, y: 0, w: 354, h: 170 }, items, 64);
      expect(trunk.reduce((s, r) => s + r.size, 0)).toBeLessThanOrEqual(40.01);
      for (const [i, r] of trunk.entries()) {
        expect(r.x - r.size / 2).toBeGreaterThanOrEqual(7.99);
        expect(r.x + r.size / 2).toBeLessThanOrEqual(48.01);
        // The first card down takes the ribbon nearest it, so no branch crosses the trunk.
        if (i) expect(r.x).toBeLessThan(trunk[i - 1].x);
      }
    }
  });

  it("puts as many cards side by side as read well", () => {
    expect([columnsFor(1136, 6), columnsFor(1136, 3), columnsFor(760, 12), columnsFor(100, 5)]).toEqual([6, 3, 4, 1]);
  });
});

describe("a run as the page's answer", () => {
  it("leads with what needs the Owner, and never says paid", () => {
    expect(runAnswer(["returned", "processing", "sent", "processing"], null)).toBe("1 needs you. 3 on the way.");
    expect(runAnswer(["needs_attention", "unknown"], null)).toBe("2 need you.");
    expect(runAnswer(["processing", "sent"], null)).toBe("2 on the way.");
    expect(runAnswer(["sent", "sent"], null)).toBe("Both sent. Confirm each as it arrives.");
    expect(runAnswer(["sent", "receipt_confirmed"], null)).toBe("Sent. Confirm it when it arrives.");
    expect(runAnswer(["checking_funds", "checking_funds"], null)).toBe("Checking your balance, then sending.");
    expect(runAnswer(["scheduled", "scheduled"], "Thu, Mar 11, 2:23 AM CST")).toBe("Set for Thu, Mar 11, 2:23 AM CST.");
    for (const stages of [["sent"], ["receipt_confirmed"], ["started"]]) expect(runAnswer(stages, null)).not.toMatch(/paid/i);
  });

  it("knows a run with something left from one that is settled", () => {
    expect(underWay(["receipt_confirmed", "sent"])).toBe(true);
    expect(underWay(["receipt_confirmed", "canceled", "failed"])).toBe(false);
    expect(underWay(["returned", "receipt_confirmed"])).toBe(false);
  });
});
