import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { handoffOf, handoffWords } from "@/components/app/agentic/handoff";
import { runOutcome } from "@/components/app/agent-runtime/runs";

import { arrivals, LiveStatus, transitionOf } from "./live";
import { MotionPreferences } from "./preferences";

describe("arrivals", () => {
  it("treats what a page opens on as not new", () => {
    expect(arrivals(null, ["a", "b"]).size).toBe(0);
  });
  it("names only ids that were not there before", () => {
    expect([...arrivals(new Set(["a", "b"]), ["c", "a", "b"])]).toEqual(["c"]);
  });
  it("does not count a row that left as an arrival", () => {
    expect(arrivals(new Set(["a", "b"]), ["a"]).size).toBe(0);
  });
});

describe("observed transitions", () => {
  it("ignores loading, the first value and unchanged values", () => {
    expect(transitionOf(undefined, "running", 1)).toBeNull();
    expect(transitionOf("running", undefined, 1)).toBeNull();
    expect(transitionOf("running", "running", 1)).toBeNull();
  });
  it("records a move between two observed values", () => {
    expect(transitionOf("running", "done", 5)).toEqual({ from: "running", to: "done", at: 5 });
  });
});

describe("run outcomes said once", () => {
  it("says what the run did when it finished, failed, stopped or waited", () => {
    expect(runOutcome("running", "done")?.tone).toBe("done");
    expect(runOutcome("running", "failed")?.tone).toBe("failed");
    expect(runOutcome("running", "stopped")?.words).toMatch(/Stopped/);
    expect(runOutcome("running", "waiting_approval")?.words).toMatch(/Approvals/);
  });
  it("says a decision let it carry on, and nothing for starting from the queue", () => {
    expect(runOutcome("waiting_approval", "running")?.words).toMatch(/decision is in/);
    expect(runOutcome("queued", "running")).toBeNull();
  });
});

describe("handoffs from event types", () => {
  it("names the handoffs between agents", () => {
    expect(handoffOf("prospector.handed_off")).toEqual({ from: "prospector", to: "sales" });
    expect(handoffOf("opportunity.booked")).toEqual({ from: "sales", to: "dispatch" });
  });
  it("names a person taking work over and handing it back", () => {
    expect(handoffOf("retention_case.taken_over")).toEqual({ from: "retention", to: "person" });
    expect(handoffOf("application.handed_back")).toEqual({ from: "person", to: "recruiter" });
  });
  it("is not a handoff for any other event", () => {
    expect(handoffOf("opportunity.updated")).toBeNull();
    expect(handoffOf("job.completed")).toBeNull();
    expect(handoffOf("email.taken_over")).toBeNull();
  });
  it("words the handoff for a screen reader", () => {
    expect(handoffWords({ from: "sales", to: "person" }, "Rae Owner")).toBe("From Sales to Rae Owner");
  });
});

describe("a live status", () => {
  it("draws its value on first render, with no entrance", () => {
    const html = renderToStaticMarkup(
      <MotionPreferences>
        <LiveStatus value="running">Working</LiveStatus>
      </MotionPreferences>,
    );
    expect(html).toContain("Working");
    expect(html).not.toMatch(/opacity:\s*0/);
  });
});
