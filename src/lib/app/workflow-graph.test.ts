import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { flowOrder, flowProblems, nextSteps, STEP_SIZE, type FlowDefinition } from "./workflow-graph";
import { layoutFlow } from "./workflow-layout";

/** A small loop: ask, wait, and either finish or ask again; nobody left ends it too. */
const loop: FlowDefinition = {
  steps: [
    { id: "start", kind: "trigger", title: "A place opens" },
    { id: "ask", kind: "message", title: "Ask a cleaner" },
    { id: "wait", kind: "wait", title: "Wait" },
    { id: "done", kind: "end", title: "Covered" },
    { id: "none", kind: "end", title: "Nobody left" },
  ],
  links: [
    { from: "start", to: "ask" },
    { from: "ask", to: "wait" },
    { from: "ask", to: "none", outcome: "Nobody left" },
    { from: "wait", to: "done", outcome: "Accepted" },
    { from: "wait", to: "ask", outcome: "No answer" },
  ],
};

describe("flowProblems", () => {
  it("accepts a sound workflow, loops included", () => {
    // `ask` has two ways forward, so both need names.
    const sound = { ...loop, links: loop.links.map((link) => (link.from === "ask" && link.to === "wait" ? { ...link, outcome: "Someone can" } : link)) };
    expect(flowProblems(sound)).toEqual([]);
  });

  it("asks for an outcome on every way out of a branching step", () => {
    expect(flowProblems(loop)).toContain('"Ask a cleaner" goes more than one way; each way needs its outcome named.');
  });

  it("finds a missing start, a second start, and a link back to the start", () => {
    expect(flowProblems({ steps: loop.steps.filter((step) => step.kind !== "trigger"), links: [] })).toContain("Nothing starts this workflow.");
    expect(flowProblems({ steps: [...loop.steps, { id: "again", kind: "trigger", title: "Again" }], links: loop.links })).toContain("A workflow has exactly one start.");
    expect(flowProblems({ steps: loop.steps, links: [...loop.links, { from: "done", to: "start" }] })).toEqual(
      expect.arrayContaining(['Nothing can lead back to the start ("A place opens").', '"Covered" ends the workflow, so nothing can follow it.']),
    );
  });

  it("finds dead ends, unreachable steps and links to steps that do not exist", () => {
    const broken: FlowDefinition = {
      steps: [...loop.steps, { id: "orphan", kind: "end", title: "Never reached" }, { id: "stuck", kind: "agent", title: "Does something" }],
      links: [...loop.links, { from: "wait", to: "stuck", outcome: "Odd" }, { from: "ask", to: "ghost", outcome: "Ghost" }],
    };
    expect(flowProblems(broken)).toEqual(
      expect.arrayContaining(['"Never reached" can never be reached.', '"Does something" has no next step and is not an end.', "A link points at a step that does not exist.", '"Does something" has no way to an end.']),
    );
  });

  it("refuses a loop with no way out", () => {
    const trap: FlowDefinition = {
      steps: [
        { id: "start", kind: "trigger", title: "Start" },
        { id: "a", kind: "message", title: "Ask" },
        { id: "b", kind: "wait", title: "Wait" },
        { id: "end", kind: "end", title: "End" },
      ],
      links: [
        { from: "start", to: "a" },
        { from: "a", to: "b" },
        { from: "b", to: "a" },
      ],
    };
    expect(flowProblems(trap)).toEqual(expect.arrayContaining(['"Ask" has no way to an end.', '"Wait" has no way to an end.', '"End" can never be reached.']));
  });

  it("finds two steps sharing an id and the same outcome named twice", () => {
    const twice: FlowDefinition = {
      steps: [...loop.steps, { id: "done", kind: "end", title: "Copy" }],
      links: loop.links.map((link) => (link.outcome === "No answer" ? { ...link, outcome: "accepted" } : link)),
    };
    expect(flowProblems(twice)).toEqual(expect.arrayContaining(["Two steps share an id.", '"Wait" names the same outcome twice.']));
  });
});

describe("flowOrder and nextSteps", () => {
  it("reads from the start, each step once, even round a loop", () => {
    expect(flowOrder(loop).map((step) => step.id)).toEqual(["start", "ask", "wait", "none", "done"]);
  });

  it("names where a step goes and on which outcome", () => {
    expect(nextSteps(loop, "wait").map((entry) => [entry.outcome, entry.step.title])).toEqual([
      ["Accepted", "Covered"],
      ["No answer", "Ask a cleaner"],
    ]);
  });
});

describe("layoutFlow", () => {
  const layout = layoutFlow(loop);

  it("places every step, top to bottom in the order they are reached", () => {
    expect(Object.keys(layout.steps).sort()).toEqual(loop.steps.map((step) => step.id).sort());
    expect(layout.steps.start.y).toBeLessThan(layout.steps.ask.y);
    expect(layout.steps.ask.y).toBeLessThan(layout.steps.wait.y);
    expect(layout.steps.wait.y).toBeLessThan(layout.steps.done.y);
  });

  it("never overlaps two steps", () => {
    const boxes = Object.values(layout.steps);
    for (const [index, a] of boxes.entries()) {
      for (const b of boxes.slice(index + 1)) {
        const apart = a.x + STEP_SIZE.width <= b.x || b.x + STEP_SIZE.width <= a.x || a.y + STEP_SIZE.height <= b.y || b.y + STEP_SIZE.height <= a.y;
        expect(apart).toBe(true);
      }
    }
  });

  it("routes every link, the loop back included, and places each outcome's label", () => {
    expect(layout.links).toHaveLength(loop.links.length);
    for (const link of layout.links) expect(link.points.length).toBeGreaterThanOrEqual(2);
    const back = layout.links.find((link) => link.from === "wait" && link.to === "ask")!;
    expect(back.label?.text).toBe("No answer");
    // The loop starts at the waiting step and ends at the step it goes back to.
    const [first] = back.points;
    const last = back.points[back.points.length - 1];
    expect(Math.abs(first.y - (layout.steps.wait.y + STEP_SIZE.height / 2))).toBeLessThanOrEqual(STEP_SIZE.height / 2 + 1);
    expect(Math.abs(last.y - (layout.steps.ask.y + STEP_SIZE.height / 2))).toBeLessThanOrEqual(STEP_SIZE.height / 2 + 1);
    expect(layout.width).toBeGreaterThan(STEP_SIZE.width);
    expect(layout.height).toBeGreaterThan(STEP_SIZE.height * 3);
  });

  it("is the same every time for the same workflow", () => {
    expect(layoutFlow(loop)).toEqual(layout);
  });
});

describe("what every page loads", () => {
  it("keeps dagre and React Flow out of the modules that list a workflow; only the map, loaded on demand, has them", () => {
    const root = path.resolve(__dirname, "../../..");
    for (const file of ["src/lib/app/workflow-graph.ts", "src/lib/app/dispatch-flows.ts", "src/components/app/agentic/workflow-view.tsx", "src/components/app/agentic/workflow.tsx", "src/components/app/agentic/index.ts"]) {
      const source = readFileSync(path.join(root, file), "utf8");
      expect(source, file).not.toMatch(/from "@dagrejs\/dagre"|from "@xyflow\/react"|from "[^"]*workflow-layout"|from "[^"]*workflow-map"|ai-elements/);
    }
    expect(readFileSync(path.join(root, "src/components/app/agentic/workflow-view.tsx"), "utf8")).toContain('lazy(() => import("./workflow-map"))');
  });
});
