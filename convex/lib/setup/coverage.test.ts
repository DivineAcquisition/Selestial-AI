/** Which plan covers a selection: every subset, every first choice, against the catalog the app really reads. */
import { afterEach, describe, expect, it } from "vitest";

import { AGENT_CATALOG, PLANS, resetAgentReleasesForTests, type PlanId } from "../billing/catalog";
import type { Releases } from "../billing/entitlements";
import { activeSelection, coverageOf, coverageWords } from "./coverage";
import { OUTCOME_IDS, OUTCOMES, type OutcomeId } from "./outcomes";

/** Today's release states: Launch and Operate anyone can buy, Expand from its waitlist. */
const ON_SALE: Releases = { essentials: "public", operate: "public", expand: "waitlist" };
const subsets: OutcomeId[][] = Array.from({ length: 255 }, (_, i) => OUTCOME_IDS.filter((_, bit) => ((i + 1) >> bit) & 1));
const includes = (plan: PlanId, id: OutcomeId) => AGENT_CATALOG[OUTCOMES[id].agent].plans.includes(plan);

describe("the plan for a whole selection", () => {
  afterEach(() => resetAgentReleasesForTests());

  it("covers all 255 selections with the cheapest plan on sale, whichever outcome comes first", () => {
    expect(subsets).toHaveLength(255);
    let checked = 0;
    for (const selection of subsets) {
      const expected = selection.every((id) => includes("essentials", id)) ? "essentials" : "operate";
      const answers = selection.map((first) => coverageOf({ priority: first, secondary: selection.filter((id) => id !== first), plan: null, releases: ON_SALE }));
      for (const answer of answers) {
        checked += 1;
        expect(answer.state, selection.join()).toBe("recommended");
        expect(answer.recommended?.plan, selection.join()).toBe(expected);
        expect(answer.recommended?.leavesOut).toEqual([]);
        expect([...answer.needed].sort()).toEqual([...selection].sort());
        // Nothing cheaper covers it.
        for (const option of answer.options) if (option.monthlyCents < answer.recommended!.monthlyCents) expect(option.leavesOut.length).toBeGreaterThan(0);
      }
    }
    // Every first choice of every selection: 8 × 128.
    expect(checked).toBe(1024);
  });

  it("keeps a plan that already covers the work, and only ever goes up from one that doesn't", () => {
    for (const selection of subsets) {
      const [priority, ...secondary] = selection;
      expect(coverageOf({ priority, secondary, plan: "operate", releases: ON_SALE })).toMatchObject({ state: "covered", recommended: null, options: [] });
      const launch = coverageOf({ priority, secondary, plan: "essentials", releases: ON_SALE });
      if (selection.every((id) => includes("essentials", id))) expect(launch.state).toBe("covered");
      else {
        expect(launch.recommended?.plan).toBe("operate");
        expect(launch.options.every((option) => PLANS[option.plan].monthlyCents > PLANS.essentials.monthlyCents)).toBe(true);
      }
    }
  });

  it("reads Recruiter on its own as a start, not a full plan: more outcomes mean the plan that covers them", () => {
    expect(coverageOf({ priority: "recruiter", secondary: [], plan: "recruiter", releases: ON_SALE }).state).toBe("covered");
    expect(coverageOf({ priority: "recruiter", secondary: ["sales"], plan: "recruiter", releases: ON_SALE }).recommended?.plan).toBe("essentials");
    expect(coverageOf({ priority: "recruiter", secondary: ["sales", "quality"], plan: "recruiter", releases: ON_SALE }).recommended?.plan).toBe("operate");
  });

  it("counts an agent the company was given, so nobody pays for what they have", () => {
    const given = { plan: "essentials" as const, bonuses: [{ agent: "quality" }], releases: ON_SALE };
    expect(coverageOf({ priority: "sales", secondary: ["quality"], ...given }).state).toBe("covered");
    expect(coverageOf({ priority: "sales", secondary: ["quality", "retention"], ...given }).recommended?.plan).toBe("operate");
  });

  it("when no plan on sale covers everything it picks nothing, names what is left out, and follows an explicit deferral", () => {
    const releases: Releases = { essentials: "public", operate: "retired", expand: "waitlist" };
    const answer = coverageOf({ priority: "sales", secondary: ["dispatch", "quality"], plan: null, releases });
    expect(answer).toMatchObject({ state: "no_single", recommended: null, unavailable: ["quality"] });
    expect(answer.options).toEqual([expect.objectContaining({ plan: "essentials", covers: ["sales", "dispatch"], leavesOut: ["quality"] })]);
    expect(coverageWords(answer)).toMatch(/No plan you can buy today covers everything you chose.*Quality isn't on a plan on sale.*Set those aside/);
    const deferred = coverageOf({ priority: "sales", secondary: ["dispatch", "quality"], deferred: ["quality"], plan: null, releases });
    expect(deferred).toMatchObject({ state: "recommended", deferred: ["quality"], recommended: { plan: "essentials", leavesOut: [] } });
    // Nothing on sale at all: no plan, no price, no crash.
    expect(coverageOf({ priority: "sales", secondary: [], plan: null, releases: { essentials: "retired", operate: "retired", expand: "waitlist" } })).toMatchObject({ state: "no_single", options: [], unavailable: ["sales"] });
  });

  it("never lets the first outcome be set aside, and reads the older pricing and booking choices as Sales", () => {
    expect(activeSelection({ priority: "sales", secondary: ["retention"], deferred: ["sales", "retention"] })).toEqual(["sales"]);
    expect(coverageOf({ priority: "pricing", secondary: ["booking", "recruiter"], plan: null, releases: ON_SALE })).toMatchObject({ needed: ["sales", "recruiter"], recommended: { plan: "essentials" } });
  });

  it("says why, in words an Owner can check", () => {
    expect(coverageWords(coverageOf({ priority: "sales", secondary: ["retention"], plan: null, releases: ON_SALE }))).toBe("Operate is the least expensive plan that covers everything you chose: Sales and Retention. Launch costs less but leaves out Retention.");
    expect(coverageWords(coverageOf({ priority: "sales", secondary: ["retention"], plan: "essentials", releases: ON_SALE }))).toBe("Operate is the least expensive plan that covers everything you chose: Sales and Retention. Launch, your plan now, doesn't include Retention.");
    expect(coverageWords(coverageOf({ priority: "sales", secondary: [], plan: "operate", releases: ON_SALE }))).toBe("Operate covers everything you chose: Sales. There's nothing to buy.");
  });
});
