import { describe, expect, it } from "vitest";

import { BOARD_KINDS, boardOf, BOARDS, onBoard, placedAt, sinceMilestone, STAGE_OF, standing, type DealFacts } from "./board";
import { MILESTONES, PLACES, SEGMENTS, STAGES } from "./schema";

const deal = (patch: Partial<DealFacts> = {}): DealFacts => ({ segment: "office", stage: "new", ...patch });
const at = (patch: Partial<DealFacts>) => standing(deal(patch)).place;

describe("the two pipelines", () => {
  it("sell a home by quote and booking, and a building by walkthrough, bid, proposal, agreement and start-up", () => {
    expect(BOARDS.residential.map((s) => s.label)).toEqual(["New", "Details", "Quote ready", "Quote sent", "Booking", "Won"]);
    expect(BOARDS.commercial.map((s) => s.label)).toEqual(["New", "Qualify", "Walkthrough", "Bid", "Proposal sent", "Changes", "Agreement", "Start-up", "Won"]);
    expect(SEGMENTS.map((segment) => [segment, boardOf(segment)])).toEqual([["residential", "residential"], ["commercial", "commercial"], ["office", "commercial"], ["str", "commercial"]]);
  });

  it("take a commercial deal through every stage from what happened to it", () => {
    expect(at({})).toBe("new");
    expect(at({ stage: "qualifying" })).toBe("details");
    expect(at({ stage: "qualifying", walkthrough: "open" })).toBe("walkthrough");
    expect(at({ stage: "quoting", milestone: "assessment_needed" })).toBe("walkthrough");
    expect(at({ stage: "quoting", milestone: "assessment_needed", walkthrough: "done" })).toBe("ready");
    expect(at({ stage: "qualifying", walkthrough: "done" })).toBe("ready");
    for (const milestone of ["pricing_pending", "proposal_ready", "quote_saved"] as const) expect(at({ stage: "quoting", milestone }), milestone).toBe("ready");
    for (const milestone of ["proposal_sent", "quote_sent"] as const) expect(at({ stage: "quoting", milestone }), milestone).toBe("sent");
    expect(at({ stage: "quoting", milestone: "changes_requested" })).toBe("changes");
    for (const milestone of ["proposal_accepted", "agreement_pending"] as const) {
      expect(at({ stage: "quoting", milestone }), milestone).toBe("agreement");
      expect(at({ stage: "quoting", milestone, offer: "accepted", signed: true }), milestone).toBe("startup");
    }
    expect(at({ stage: "won", milestone: "service_activated", signed: true })).toBe("won");
    expect(at({ stage: "lost", milestone: "declined" })).toBe("lost");
  });

  it("take a home from its question to a booked visit", () => {
    const home = (patch: Partial<DealFacts>) => at({ segment: "residential", ...patch });
    expect(home({})).toBe("new");
    expect(home({ stage: "qualifying" })).toBe("details");
    expect(home({ stage: "quoting", milestone: "quote_saved" })).toBe("ready");
    expect(home({ stage: "quoting", milestone: "quote_sent" })).toBe("sent");
    expect(home({ stage: "quoting", milestone: "booking_requested" })).toBe("agreement");
    expect(home({ stage: "won" })).toBe("won");
  });

  it("don't keep a deal behind a booking that was cancelled or a proposal that was withdrawn", () => {
    expect(at({ segment: "residential", stage: "quoting", milestone: "booking_requested", booking: "cancelled" })).toBe("ready");
    expect(at({ stage: "quoting", milestone: "proposal_sent", offer: "withdrawn" })).toBe("ready");
    expect(at({ stage: "quoting", milestone: "changes_requested", offer: "withdrawn" })).toBe("ready");
  });

  it("say what the milestone doesn't know, so a card never argues with its stage", () => {
    const said = (patch: Partial<DealFacts>) => sinceMilestone(deal({ stage: "quoting", ...patch }));
    expect(said({ milestone: "agreement_pending", offer: "accepted", signed: true })).toBe("Agreement signed");
    expect(said({ milestone: "agreement_pending", offer: "accepted" })).toBeNull();
    expect(said({ milestone: "proposal_sent", offer: "withdrawn" })).toBe("Proposal withdrawn");
    expect(said({ milestone: "booking_requested", booking: "cancelled" })).toBe("Booking canceled");
    // A new quote after the canceled booking is what happened last.
    expect(said({ milestone: "quote_sent", booking: "cancelled" })).toBeNull();
    expect(said({ stage: "won", milestone: "service_activated", offer: "accepted", signed: true })).toBeNull();
  });

  it("send a parked deal back to where it had got to", () => {
    expect(at({ stage: "quoting", milestone: "deferred" })).toBe("ready");
    expect(at({ stage: "quoting", milestone: "deferred", quotedAt: 1 })).toBe("sent");
    expect(at({ stage: "quoting", milestone: "deferred", quotedAt: 1, acceptedAt: 2 })).toBe("agreement");
    expect(at({ stage: "qualifying", milestone: "deferred" })).toBe("details");
  });

  it("place every deal there can be on its own board, whatever its record says", () => {
    let seen = 0;
    for (const segment of SEGMENTS) for (const stage of STAGES) for (const milestone of [undefined, ...MILESTONES]) for (const walkthrough of ["open", "done", undefined] as const) for (const offer of ["sent", "changes", "accepted", "withdrawn", undefined] as const) for (const booking of ["live", "cancelled", undefined] as const) for (const placed of [undefined, ...PLACES]) {
      const facts = deal({ segment, stage, milestone, walkthrough, offer, booking, signed: seen % 2 === 0, ...(placed ? { placed: { at: placed, milestone, walkthrough } } : {}) });
      const stands = standing(facts);
      const closed = stage === "won" || stage === "lost";
      if (!onBoard(boardOf(segment), stands.place) || closed !== (stands.place === "won" || stands.place === "lost") || (stands.held && stands.byHand)) throw new Error(JSON.stringify({ facts, stands }));
      seen += 1;
    }
    expect(seen).toBe(4 * 5 * 17 * 3 * 5 * 3 * 11);
  });
});

describe("a deal a person moves", () => {
  it("stands where they put it, on either pipeline, until its record moves on", () => {
    for (const kind of BOARD_KINDS) for (const { id } of BOARDS[kind]) {
      const before = deal({ segment: kind === "residential" ? "residential" : "office", stage: "qualifying" });
      const after = { ...before, stage: STAGE_OF[id], placed: placedAt(before, id) };
      expect(standing(after).place, `${kind} ${id}`).toBe(id);
      // The proposal went out: the record decides again.
      if (kind === "commercial" && id !== "won") expect(standing({ ...after, stage: "quoting", milestone: "proposal_sent" }), id).toMatchObject({ place: "sent", byHand: false });
    }
  });

  it("keeps nothing extra when the record already says so", () => {
    expect(placedAt(deal(), "details")).toBeUndefined();
    expect(placedAt(deal(), "ready")).toBeUndefined();
    expect(placedAt(deal(), "sent")).toEqual({ at: "sent" });
  });

  it("is only held by a live record: a proposal, an answer, a booking", () => {
    const held = (patch: Partial<DealFacts>) => standing(deal({ stage: "quoting", ...patch })).held;
    expect(held({ offer: "sent" })).toContain("their answer");
    expect(held({ offer: "changes" })).toContain("new version");
    expect(held({ offer: "accepted" })).toContain("agreement");
    expect(held({ booking: "live" })).toContain("booking");
    for (const patch of [{}, { offer: "withdrawn" }, { booking: "cancelled" }, { walkthrough: "open" }, { milestone: "quote_sent" }] as const) expect(held(patch), JSON.stringify(patch)).toBeNull();
  });

  it("can skip a walkthrough, and comes back to one booked later", () => {
    const visiting = deal({ stage: "qualifying", walkthrough: "open" });
    const skipped = { ...visiting, stage: STAGE_OF.ready, placed: placedAt(visiting, "ready") };
    expect(standing(skipped)).toMatchObject({ place: "ready", byHand: true });
    const early = deal({ stage: "qualifying", placed: placedAt(deal(), "walkthrough") });
    expect(standing(early).place).toBe("walkthrough");
    expect(standing({ ...early, walkthrough: "done" }).place).toBe("ready");
  });
});
