import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { actionDef, PERSON_ONLY } from "../../../convex/lib/permissionCatalog";
import { agentReleased } from "../../../convex/lib/billing/catalog";
import { DEFAULT_SCENARIO, FEATURED, MORE, ScenarioDemo } from "@/components/marketing/scenario-demo";
import { agentPagePath } from "@/lib/marketing/agent-pages";
import { demoReducer, initialDemoState, stepStatus, type DemoState } from "@/lib/marketing/demo-state";
import { SCENARIOS, trailOf } from "@/lib/marketing/scenarios";

const TOTALS = SCENARIOS.map((scenario) => scenario.steps.length);
const reduce = demoReducer(TOTALS);
const run = (state: DemoState, ...actions: Parameters<typeof reduce>[1][]) => actions.reduce(reduce, state);

describe("the scenario script", () => {
  it("has the seven situations the brief names, across all three departments", () => {
    expect(SCENARIOS.map((scenario) => scenario.id)).toEqual(["inquiry", "cancellation", "application", "reschedule", "evidence", "campaign", "reactivation"]);
    expect(new Set(SCENARIOS.map((scenario) => scenario.department))).toEqual(new Set(["growth", "operations", "team"]));
  });

  it("runs every step under a permission the product has, by released agents only", () => {
    for (const scenario of SCENARIOS)
      scenario.steps.forEach((step, index) => {
        expect(agentReleased(step.agent), `${scenario.id}: ${step.agent}`).toBe(true);
        // A wait is someone else acting (a customer, a cleaner); an answer to a handoff runs under the asker's action.
        const answersHandoff = scenario.steps[index - 1]?.handoffTo === step.agent;
        if (step.kind !== "wait" && !answersHandoff) expect(step.permission, `${scenario.id}: ${step.text}`).toBeDefined();
        if (step.permission) expect(actionDef(step.permission) ?? PERSON_ONLY.find((item) => item.key === step.permission), `${scenario.id}: ${step.permission}`).toBeDefined();
        if (step.handoffTo) expect(agentReleased(step.handoffTo), `${scenario.id} → ${step.handoffTo}`).toBe(true);
      });
  });

  it("stops for the owner where a person decides: hiring, closing a visit, a campaign launch, a return offer", () => {
    const ownerSteps = (id: string) => SCENARIOS.find((scenario) => scenario.id === id)!.steps.filter((step) => step.kind === "owner");
    for (const id of ["application", "evidence", "campaign", "reactivation"]) {
      const steps = ownerSteps(id);
      expect(steps.length, id).toBeGreaterThan(0);
      for (const step of steps) expect(step.why, id).toBeTruthy();
    }
    // Moving a candidate forward can never be granted past Ask me first.
    expect(actionDef("recruiter.advance_candidate")!.ceiling).toBe("propose");
  });

  it("keeps the context, output and statuses in step with the steps", () => {
    for (const scenario of SCENARIOS) {
      const ids = new Set(scenario.context.map((item) => item.id));
      for (const step of scenario.steps) for (const use of step.uses ?? []) expect(ids.has(use), `${scenario.id}: ${use}`).toBe(true);
      expect(scenario.outputAt, scenario.id).toBeLessThan(scenario.steps.length);
      for (const status of scenario.statuses) expect(status.after, scenario.id).toBeLessThan(scenario.steps.length);
      const { trail, positions } = trailOf(scenario);
      expect(positions).toHaveLength(scenario.steps.length);
      expect(trail[0].agent, scenario.id).toBe(scenario.lead);
    }
  });

  it("ends the campaign at a launch package Marketing never publishes or pays for", () => {
    const campaign = SCENARIOS.find((scenario) => scenario.id === "campaign")!;
    expect(campaign.output.kind).toBe("campaign");
    if (campaign.output.kind === "campaign") expect(campaign.output.never).toMatch(/publish|spend/i);
  });
});

describe("the demo's controls", () => {
  const start = initialDemoState(TOTALS);

  it("starts complete, so the example reads without JavaScript", () => {
    expect(start).toEqual({ scenario: 0, cursor: TOTALS[0], playing: false });
  });

  it("plays from the beginning when complete, pauses, and resumes where it stopped", () => {
    const playing = run(start, { type: "play" });
    expect(playing).toMatchObject({ cursor: 0, playing: true });
    const paused = run(playing, { type: "tick" }, { type: "tick" }, { type: "pause" });
    expect(paused).toMatchObject({ cursor: 2, playing: false });
    expect(run(paused, { type: "tick" })).toEqual(paused);
    expect(run(paused, { type: "play" })).toMatchObject({ cursor: 2, playing: true });
  });

  it("steps by hand, stopping play, within the scenario's bounds", () => {
    const playing = run(start, { type: "play" });
    expect(run(playing, { type: "next" })).toMatchObject({ cursor: 1, playing: false });
    expect(run(playing, { type: "previous" })).toMatchObject({ cursor: 0, playing: false });
    expect(run(start, { type: "next" }).cursor).toBe(TOTALS[0]);
  });

  it("stops by itself at the last step", () => {
    let state = run(start, { type: "play" });
    for (let i = 0; i < TOTALS[0] + 3; i++) state = reduce(state, { type: "tick" });
    expect(state).toMatchObject({ cursor: TOTALS[0], playing: false });
  });

  it("replays, and switches situations with or without autoplay", () => {
    const end = run(start, { type: "next" });
    expect(run(end, { type: "replay", autoplay: true })).toMatchObject({ cursor: 0, playing: true });
    expect(run(end, { type: "replay", autoplay: false })).toMatchObject({ cursor: TOTALS[0], playing: false });
    expect(run(start, { type: "select", scenario: 3, autoplay: true })).toEqual({ scenario: 3, cursor: 0, playing: true });
    expect(run(start, { type: "select", scenario: 3, autoplay: false })).toEqual({ scenario: 3, cursor: TOTALS[3], playing: false });
    expect(run(start, { type: "select", scenario: 99, autoplay: true })).toEqual(start);
  });

  it("marks each step done, in progress, waiting, needing you or still to come", () => {
    expect(stepStatus(0, 2)).toBe("done");
    expect(stepStatus(2, 2)).toBe("working");
    expect(stepStatus(2, 2, "wait")).toBe("waiting");
    expect(stepStatus(2, 2, "owner")).toBe("owner");
    expect(stepStatus(3, 2)).toBe("pending");
  });
});

describe("the demo is isolated from the live product", () => {
  const files = ["src/components/marketing/scenario-demo.tsx", "src/components/marketing/scenario-outputs.tsx", "src/components/marketing/agentic.tsx", "src/components/marketing/showcase.tsx", "src/components/marketing/owner-decision.tsx", "src/lib/marketing/scenarios.ts", "src/lib/marketing/demo-state.ts"];

  it("imports no backend client and makes no requests", () => {
    for (const file of files) {
      const source = readFileSync(join(process.cwd(), file), "utf8");
      expect(source, file).not.toMatch(/convex\/react|@\/convex|_generated\/api|useMutation|useAction|useQuery|fetch\(|XMLHttpRequest|sendBeacon|navigator\.|trackCampaign|trackConfirmedBooking/);
    }
  });

  it("renders no link but the agents' own pages, and no phone, mail or payment links", () => {
    const html = renderToStaticMarkup(<ScenarioDemo />);
    const hrefs = [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);
    const agentPages = new Set(SCENARIOS.map((scenario) => agentPagePath(scenario.lead as Parameters<typeof agentPagePath>[0])));
    for (const href of hrefs) expect(agentPages.has(href), href).toBe(true);
    expect(html).not.toMatch(/tel:|sms:|mailto:|checkout|stripe\.com/i);
    expect(html).toContain("Example with fictional records");
  });
});

describe("the walkthrough's choices", () => {
  const html = renderToStaticMarkup(<ScenarioDemo />);

  it("opens on the Oak Street call-out, drawn complete", () => {
    expect(SCENARIOS[DEFAULT_SCENARIO].id).toBe("cancellation");
    expect(html).toMatch(/aria-selected="true"[^>]*data-scenario="cancellation"/);
    expect(html).toContain("Priya accepted by text");
    expect(html).toContain("If nobody accepts in time");
  });

  it("shows three choices and keeps every other scenario under More examples, each exactly once", () => {
    expect(FEATURED.map((item) => item.id)).toEqual(["cancellation", "inquiry", "reschedule"]);
    expect([...FEATURED.map((item) => item.index), ...MORE.map((item) => item.index)].sort()).toEqual(SCENARIOS.map((_, index) => index));
    for (const item of FEATURED) expect(html).toContain(`data-scenario="${item.id}"`);
    for (const item of MORE) expect(html).toContain(`<option value="${item.id}">${item.label}</option>`);
    expect(html.match(/role="tab"/g)).toHaveLength(FEATURED.length);
  });

  it("switches to any example from either control, playing or not", () => {
    const start = initialDemoState(TOTALS, DEFAULT_SCENARIO);
    for (const item of [...FEATURED, ...MORE]) {
      expect(run(start, { type: "select", scenario: item.index, autoplay: false })).toEqual({ scenario: item.index, cursor: TOTALS[item.index], playing: false });
      expect(run(start, { type: "select", scenario: item.index, autoplay: true })).toEqual({ scenario: item.index, cursor: 0, playing: true });
    }
  });

  it("keeps the checks and every step one tap away, in a native disclosure", () => {
    expect(html).toContain("<details");
    expect(html).toContain("See what was checked");
    expect(html.indexOf("See what was checked")).toBeLessThan(html.indexOf("Every step"));
  });
});
