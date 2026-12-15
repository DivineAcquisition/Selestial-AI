import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { APPLICATION_SPEC } from "./applications";
import { ACCEPTS, CALLOUT_SPEC, NOBODY } from "./callout";
import { COMPLAINT_SPEC, ORDINARY, SERIOUS } from "./complaint";
import { addNode, cannotAdd, connect, freshId, readingOrder, removeNode, sameGraph, updateConfig, type BuilderGraph, type BuilderSpec } from "./model";
import { QUOTE_SPEC } from "./quote";
import { ANSWERED, NO_ANSWER, RETURN_OFFER_SPEC } from "./returnOffers";

/** Adds a step where the palette's Add would put it. */
function add<V>(spec: BuilderSpec<V>, graph: BuilderGraph, type: string, config: Record<string, string> = {}): BuilderGraph {
  const item = spec.palette.find((one) => one.type === type)!;
  return addNode(graph, spec.palette, { id: freshId(graph, type), type, config: { ...item.defaults, ...config } }, spec.placement(graph, type));
}

describe("the builder canvas compiles to the settings each agent runs", () => {
  it("draws and reads back every workflow's settings unchanged", () => {
    const quote = { kinds: ["residential" as const], steps: [{ wait: 1, unit: "business_days" as const }, { wait: 3, unit: "days" as const }] };
    expect(QUOTE_SPEC.compile(QUOTE_SPEC.toGraph(quote))).toEqual({ value: quote, problems: [] });
    expect(QUOTE_SPEC.compile(QUOTE_SPEC.toGraph({ kinds: ["commercial"], steps: [] }))).toEqual({ value: { kinds: ["commercial"], steps: [] }, problems: [] });
    expect(APPLICATION_SPEC.compile(APPLICATION_SPEC.toGraph({ hours: [24, 36, 120] }))).toEqual({ value: { hours: [24, 36, 120] }, problems: [] });
    for (const careUpdate of [true, false]) {
      const cover = { offerMinutes: 15, withinHours: 12, maxAttempts: 3, careUpdate };
      expect(CALLOUT_SPEC.compile(CALLOUT_SPEC.toGraph(cover))).toEqual({ value: cover, problems: [] });
    }
    expect(CALLOUT_SPEC.compile(CALLOUT_SPEC.toGraph({ offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false })).value).toEqual({ offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false });
  });

  it("adds a wait and a reminder from the palette before the ending, and they become one more reminder", () => {
    let graph = QUOTE_SPEC.toGraph({ kinds: ["residential"], steps: [{ wait: 2, unit: "days" }] });
    graph = add(QUOTE_SPEC, graph, "wait", { wait: "4", unit: "days" });
    // A wait with nothing to wait for is refused in words, not silently dropped.
    expect(QUOTE_SPEC.compile(graph).problems).toEqual(["A Wait has to be followed by a reminder. Sales only waits before sending one."]);
    graph = add(QUOTE_SPEC, graph, "quote_reminder");
    expect(QUOTE_SPEC.compile(graph).value?.steps).toEqual([
      { wait: 2, unit: "days" },
      { wait: 4, unit: "days" },
    ]);
    expect(readingOrder(graph, QUOTE_SPEC.palette).map((node) => QUOTE_SPEC.describe(graph, node).title)).toEqual(["A quote is sent", "Wait before reminder 1", "Send reminder 1", "Wait before reminder 2", "Send reminder 2", "Comes to you"]);
  });

  it("closes the gap when a step in the middle is taken off", () => {
    const graph = APPLICATION_SPEC.toGraph({ hours: [24, 72] });
    const fewer = removeNode(removeNode(graph, "application_reminder-1"), "wait-2");
    // Two days, then reminder 2's two days are gone with it: one reminder, a day after the link.
    expect(APPLICATION_SPEC.compile(fewer)).toEqual({ value: { hours: [24] }, problems: [] });
  });

  it("adds the waits up: Recruiter keeps each reminder's time from the link", () => {
    let graph = APPLICATION_SPEC.toGraph({ hours: [] });
    graph = add(APPLICATION_SPEC, graph, "wait", { wait: "12", unit: "hours" });
    graph = add(APPLICATION_SPEC, graph, "application_reminder");
    graph = add(APPLICATION_SPEC, graph, "wait", { wait: "2", unit: "days" });
    graph = add(APPLICATION_SPEC, graph, "application_reminder");
    expect(APPLICATION_SPEC.compile(graph).value).toEqual({ hours: [12, 60] });
    const reminder = graph.nodes.find((node) => node.id === "application_reminder-2")!;
    expect(APPLICATION_SPEC.describe(graph, reminder)).toEqual({ title: "Send reminder 2", summary: "60 hours after the link." });
    // Recruiter's own limits still apply: 6 hours after the link is too soon.
    expect(APPLICATION_SPEC.compile(updateConfig(graph, "wait-1", { wait: "6" })).problems).toEqual(["Reminder 1: from 12 hours to 30 days after the link, in whole hours."]);
  });

  it("refuses what the agent can't run, in words", () => {
    const graph = QUOTE_SPEC.toGraph({ kinds: ["residential"], steps: [{ wait: 2, unit: "days" }] });
    expect(QUOTE_SPEC.compile(removeNode(graph, "wait-1")).problems).toEqual(["Each reminder needs a Wait right before it, so Sales knows when it goes."]);
    expect(QUOTE_SPEC.compile(updateConfig(graph, "quote_sent-1", { kinds: [] })).problems).toEqual(["Choose at least one kind of work on “A quote is sent”."]);
    // A loop back to an earlier step: Sales' repeats are its reminders, not a cycle.
    const looped = connect(graph, QUOTE_SPEC.palette, "quote_reminder-1", "wait-1");
    expect(typeof looped).toBe("object");
    const problems = QUOTE_SPEC.compile(looped as BuilderGraph).problems;
    expect(problems).toContain("Steps lead back to an earlier step. Each repeat this agent makes is part of one step, so join the steps in one direction.");
    expect(problems).toContain("“Comes to you” isn’t joined to the workflow. Join it after a step, or take it off.");
    // The start can't be led back to, and can't be added twice.
    expect(connect(graph, QUOTE_SPEC.palette, "wait-1", "quote_sent-1")).toBe("Nothing can lead back to the start.");
    expect(cannotAdd(graph, QUOTE_SPEC.palette, "quote_sent")).toBe("This workflow has its “A quote is sent” already.");
    // A step dropped on the canvas and not joined says so.
    const loose = addNode(graph, QUOTE_SPEC.palette, { id: "quote_reminder-9", type: "quote_reminder", config: {} });
    expect(QUOTE_SPEC.compile(loose).problems).toEqual(["“Send a quote reminder” isn’t joined to the workflow. Join it after a step, or take it off.", "“Send a quote reminder” needs a next step."]);
  });

  it("keeps Care's customer update on the covered way", () => {
    let graph = CALLOUT_SPEC.toGraph({ offerMinutes: 20, withinHours: null, maxAttempts: 3, careUpdate: false });
    graph = add(CALLOUT_SPEC, graph, "care_update");
    expect(CALLOUT_SPEC.compile(graph).value?.careUpdate).toBe(true);
    expect(cannotAdd(graph, CALLOUT_SPEC.palette, "care_update")).toBe("This workflow has its “Care drafts a customer update” already.");
    // Moved to the "Nobody accepts" way, it is refused: there is nothing to tell the customer yet.
    let moved = connect(graph, CALLOUT_SPEC.palette, "offer-1", "covered-1", ACCEPTS) as BuilderGraph;
    moved = connect(moved, CALLOUT_SPEC.palette, "offer-1", "care_update-1", NOBODY) as BuilderGraph;
    moved = connect(moved, CALLOUT_SPEC.palette, "care_update-1", "to_you-1") as BuilderGraph;
    expect(CALLOUT_SPEC.compile(moved).problems).toEqual(["Care’s update goes on the “Someone accepts” way: there is nothing to tell the customer until the visit is covered."]);
    // Taken off again, the offer joins straight to Covered.
    expect(CALLOUT_SPEC.compile(removeNode(graph, "care_update-1")).value?.careUpdate).toBe(false);
    expect(sameGraph(removeNode(graph, "care_update-1"), CALLOUT_SPEC.toGraph({ offerMinutes: 20, withinHours: null, maxAttempts: 3, careUpdate: false }))).toBe(true);
  });

  it("checks Dispatch's numbers with Dispatch's own limits", () => {
    const graph = CALLOUT_SPEC.toGraph({ offerMinutes: 20, withinHours: null, maxAttempts: null, careUpdate: false });
    expect(CALLOUT_SPEC.compile(updateConfig(graph, "offer-1", { offerMinutes: "1" })).problems[0]).toMatch(/^The time each cleaner has to answer must be a whole number of minutes from/);
    expect(CALLOUT_SPEC.compile(updateConfig(graph, "dropout-1", { within: "limit", withinHours: "abc" })).problems[0]).toMatch(/^The hours before the visit must be a whole number/);
  });
});

describe("Care's complaint handling on the canvas", () => {
  it("draws and reads back Care's schedule, and adds a check-in with its wait as one more update", () => {
    for (const value of [{ waits: [24, 24, 24, 24], seriousHours: 4 }, { waits: [2], seriousHours: 1 }, { waits: [6, 12, 48], seriousHours: 24 }]) {
      expect(COMPLAINT_SPEC.compile(COMPLAINT_SPEC.toGraph(value))).toEqual({ value, problems: [] });
    }
    let graph = COMPLAINT_SPEC.toGraph({ waits: [24], seriousHours: 4 });
    graph = add(COMPLAINT_SPEC, graph, "check_in");
    // A check-in with no wait after it can't say when the request comes to you.
    expect(COMPLAINT_SPEC.compile(graph).problems).toEqual(["After the last check-in, add a Wait: how long Care waits before it comes to you."]);
    graph = add(COMPLAINT_SPEC, graph, "wait", { wait: "12", unit: "hours" });
    expect(COMPLAINT_SPEC.compile(graph).value).toEqual({ waits: [24, 12], seriousHours: 4 });
    expect(readingOrder(graph, COMPLAINT_SPEC.palette).map((node) => COMPLAINT_SPEC.describe(graph, node).title)).toEqual([
      "A client reports a problem",
      "Acknowledge and open the review",
      "Wait for the first update",
      "Straight to the Owner",
      "Send check-in 1",
      "With the Owner",
      "Wait before update 2",
      "Comes to you",
    ]);
  });

  it("keeps the Owner on the serious way, the acknowledgment first, and Care's limits", () => {
    const graph = COMPLAINT_SPEC.toGraph({ waits: [24, 24], seriousHours: 4 });
    expect(cannotAdd(graph, COMPLAINT_SPEC.palette, "owner_now")).toBe("This workflow has its “Straight to the Owner” already.");
    let moved = connect(graph, COMPLAINT_SPEC.palette, "acknowledge-1", "owner_now-1", ORDINARY) as BuilderGraph;
    moved = connect(moved, COMPLAINT_SPEC.palette, "acknowledge-1", "wait-1", SERIOUS) as BuilderGraph;
    expect(COMPLAINT_SPEC.compile(moved).problems).toContain("“A serious concern” goes straight to the Owner and ends With the Owner.");
    expect(COMPLAINT_SPEC.compile(removeNode(graph, "wait-1")).problems).toEqual(["Each check-in needs a Wait right before it, so Care knows when it is due."]);
    expect(COMPLAINT_SPEC.compile(updateConfig(graph, "wait-2", { wait: "4", unit: "days" })).problems).toEqual(["The wait after check-in 1: from 1 hour to 3 days, in whole hours."]);
    expect(COMPLAINT_SPEC.compile(updateConfig(graph, "owner_now-1", { hours: "30" })).problems[0]).toMatch(/serious concern: from 1 to 24 hours/);
    for (const type of ["complaint", "acknowledge", "owner_now", "owner_end", "to_you"]) expect(COMPLAINT_SPEC.palette.find((item) => item.type === type)?.fixed, type).toBe(true);
  });
});

describe("Retention's return offers on the canvas", () => {
  it("draws and reads back the rule, and a Wait with the follow-up adds the one follow-up", () => {
    for (const value of [{ afterDays: 60, perWeek: 5, followUpDays: null }, { afterDays: 120, perWeek: 25, followUpDays: 7 }, { afterDays: 30, perWeek: 1, followUpDays: 3 }]) {
      expect(RETURN_OFFER_SPEC.compile(RETURN_OFFER_SPEC.toGraph(value))).toEqual({ value, problems: [] });
    }
    let graph = RETURN_OFFER_SPEC.toGraph({ afterDays: 60, perWeek: 5, followUpDays: null });
    graph = add(RETURN_OFFER_SPEC, graph, "follow_up");
    // A follow-up with no wait before it can't say when it is due.
    expect(RETURN_OFFER_SPEC.compile(graph).problems).toEqual(["Add a Wait before the follow-up: how many days with no answer before it is due."]);
    graph = removeNode(graph, "follow_up-1");
    graph = add(RETURN_OFFER_SPEC, graph, "wait", { days: "10" });
    expect(RETURN_OFFER_SPEC.compile(graph).problems).toEqual(["After the Wait comes the follow-up. Take the Wait off for no follow-up."]);
    graph = add(RETURN_OFFER_SPEC, graph, "follow_up");
    expect(RETURN_OFFER_SPEC.compile(graph).value).toEqual({ afterDays: 60, perWeek: 5, followUpDays: 10 });
    // Added the other way round, the Wait still goes before the follow-up.
    let reversed = add(RETURN_OFFER_SPEC, RETURN_OFFER_SPEC.toGraph({ afterDays: 60, perWeek: 5, followUpDays: null }), "follow_up");
    reversed = add(RETURN_OFFER_SPEC, reversed, "wait");
    expect(RETURN_OFFER_SPEC.compile(reversed).value).toEqual({ afterDays: 60, perWeek: 5, followUpDays: 7 });
    expect(readingOrder(graph, RETURN_OFFER_SPEC.palette).map((node) => RETURN_OFFER_SPEC.describe(graph, node).title)).toEqual([
      "Retention looks daily",
      "Prepare the return offer",
      "You approve it",
      "With you",
      "Wait for an answer",
      "Send one follow-up",
      "No answer",
    ]);
  });

  it("keeps every offer behind your approval, one follow-up at most, and Retention's limits", () => {
    const graph = RETURN_OFFER_SPEC.toGraph({ afterDays: 60, perWeek: 5, followUpDays: 7 });
    expect(cannotAdd(graph, RETURN_OFFER_SPEC.palette, "follow_up")).toBe("This workflow has its “Send one follow-up” already.");
    expect(cannotAdd(graph, RETURN_OFFER_SPEC.palette, "approve")).toBe("This workflow has its “You approve it” already.");
    let skipped = connect(graph, RETURN_OFFER_SPEC.palette, "offer-1", "wait-1") as BuilderGraph;
    expect(RETURN_OFFER_SPEC.compile(skipped).problems.join(" ")).toMatch(/every offer waits for a person|You approve it/);
    skipped = connect(graph, RETURN_OFFER_SPEC.palette, "approve-1", "wait-1", ANSWERED) as BuilderGraph;
    skipped = connect(skipped, RETURN_OFFER_SPEC.palette, "approve-1", "with_you-1", NO_ANSWER) as BuilderGraph;
    expect(RETURN_OFFER_SPEC.compile(skipped).problems).toContain("“They answer or book” goes straight to With you: Retention never writes again after an answer.");
    expect(RETURN_OFFER_SPEC.compile(updateConfig(graph, "daily-1", { afterDays: "10" })).problems).toEqual(["Time since their last service: from 30 to 365 days, in whole days."]);
    expect(RETURN_OFFER_SPEC.compile(updateConfig(graph, "daily-1", { perWeek: "40" })).problems[0]).toMatch(/^Offers a week: from 1 to 25/);
    expect(RETURN_OFFER_SPEC.compile(updateConfig(graph, "wait-1", { days: "1" })).problems[0]).toMatch(/^The follow-up: from 3 to 30 days/);
    for (const type of ["daily", "offer", "approve", "with_you", "no_answer"]) expect(RETURN_OFFER_SPEC.palette.find((item) => item.type === type)?.fixed, type).toBe(true);
  });
});

describe("what the Playbook loads", () => {
  it("keeps React Flow and dagre out of the builder until its canvas opens", () => {
    const root = path.resolve(__dirname, "../../../..");
    for (const file of ["src/lib/app/builder/model.ts", "src/lib/app/builder/quote.ts", "src/lib/app/builder/applications.ts", "src/lib/app/builder/callout.ts", "src/lib/app/builder/complaint.ts", "src/lib/app/builder/returnOffers.ts", "src/components/app/workflows/builder/workflow-builder.tsx"]) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source, file).not.toMatch(/from "@dagrejs\/dagre"|from "@xyflow\/react"|from "[^"]*workflow-layout"|from "[^"]*builder-canvas"|ai-elements/);
    }
    expect(readFileSync(path.join(root, "src/components/app/workflows/builder/workflow-builder.tsx"), "utf8")).toContain('lazy(() => import("./builder-canvas"))');
  });
});
