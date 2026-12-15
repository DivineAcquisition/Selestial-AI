import { describe, expect, it } from "vitest";

import { quoteFlow } from "./quote-flow";
import { advance, currentStep, startWalk, stepBack, trailOf, walkChoices, walkWords, WALK_LIMIT, type Walk } from "./workflow-walk";

const flow = quoteFlow({ settings: { kinds: ["residential"], steps: [{ wait: 2, unit: "days" }, { wait: 4, unit: "days" }] }, level: "propose", allKinds: true });

describe("workflow preview walk", () => {
  it("starts at the start and offers only the ways the workflow has", () => {
    const walk = startWalk(flow);
    expect(currentStep(flow, walk)?.id).toBe("quote");
    expect(walkChoices(flow, walk).map((c) => c.step.id)).toEqual(["wait"]);
    expect(advance(flow, walk, "remind")).toBe(walk);
    const waiting = advance(flow, walk, "wait");
    expect(walkChoices(flow, waiting).map((c) => [c.outcome, c.step.id])).toEqual([
      ["Due, still no answer", "approve"],
      ["They answer, or a person steps in", "stopped"],
    ]);
    // The outcome must be the one that leads there.
    expect(advance(flow, waiting, "approve", "Approved")).toBe(waiting);
  });

  it("follows a loop, marks the trail, goes back and ends", () => {
    let walk: Walk = startWalk(flow);
    walk = advance(flow, walk, "wait");
    walk = advance(flow, walk, "approve", "Due, still no answer");
    walk = advance(flow, walk, "remind", "Approved");
    walk = advance(flow, walk, "wait", "More reminders left");
    expect(trailOf(walk)).toEqual({ visited: ["quote", "wait", "approve", "remind"], current: "wait", links: ["quote->wait", "wait->approve", "approve->remind", "remind->wait"] });
    expect(walkWords(flow, walk)).toBe("Step 5: Wait: 2 reminders.");
    expect(stepBack(walk).at(-1)?.id).toBe("remind");
    walk = advance(flow, walk, "stopped", "They answer, or a person steps in");
    expect(walkChoices(flow, walk)).toEqual([]);
    expect(walkWords(flow, walk)).toBe("The path ends: Stops. 6 steps.");
    expect(stepBack(startWalk(flow))).toEqual(startWalk(flow));
  });

  it("stops offering a loop once the path is as long as a walk may be", () => {
    let walk: Walk = advance(flow, startWalk(flow), "wait");
    while (walk.length < WALK_LIMIT) {
      const here = walk.at(-1)!.id;
      walk = here === "wait" ? advance(flow, walk, "approve", "Due, still no answer") : here === "approve" ? advance(flow, walk, "remind", "Approved") : advance(flow, walk, "wait", "More reminders left");
    }
    expect(walkChoices(flow, walk)).toEqual([]);
    expect(walkWords(flow, walk)).toMatch(/40 steps long/);
  });

  it("has nothing to walk without a start", () => {
    expect(startWalk({ steps: [], links: [] })).toEqual([]);
    expect(walkWords({ steps: [], links: [] }, [])).toMatch(/no start/);
  });
});
