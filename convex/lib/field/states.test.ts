import { describe, expect, it } from "vitest";

import { assignmentState, attentionOf, executionState, nextActionOf, qualityState, stageOf, summarize, type AttentionInput } from "./states";

const run = (status: "queued" | "running" | "done" | "skipped" | "blocked" | "failed" | "cancelled", extra: Partial<{ blockedReason: string; error: string; kind: string }> = {}) => ({ status, kind: extra.kind ?? "completion_submitted", blockedReason: extra.blockedReason ?? null, error: extra.error ?? null, queuedAt: 1 });
const review = (status: "queued" | "ready" | "waiting_on_evidence" | "needs_decision" | "approved" | "case_opened" | "superseded" | "not_reviewed", reopened = false) => ({ status, round: 1, reopened, decided: false });

describe("Quality's state", () => {
  it("never reads a blocked, failed or missing review as passed", () => {
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: null, runs: [run("blocked", { blockedReason: "Quality is paused" })] })).toEqual({ state: "blocked", why: "Quality is paused" });
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: null, runs: [run("failed")] }).state).toBe("failed");
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: null, runs: [run("skipped")] }).state).toBe("failed");
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: null, runs: [] })).toMatchObject({ state: "pending" });
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: review("not_reviewed"), runs: [] }).state).toBe("failed");
  });

  it("shows the review's own outcome, and a reopened review goes back to a person", () => {
    expect(qualityState({ submitted: false, closedWithoutReview: false, review: null, runs: [] }).state).toBe("not_submitted");
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: null, runs: [run("running")] }).state).toBe("reviewing");
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: review("waiting_on_evidence"), runs: [] }).state).toBe("needs_evidence");
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: review("case_opened"), runs: [] }).state).toBe("concern");
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: review("approved"), runs: [] }).state).toBe("complete");
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: review("approved", true), runs: [] }).state).toBe("human_decision");
    // New evidence on a concluded review is read again before it is complete.
    expect(qualityState({ submitted: true, closedWithoutReview: false, review: review("ready"), runs: [run("queued", { kind: "evidence_added" })] }).state).toBe("pending");
  });
});

describe("the other dimensions stay separate", () => {
  it("works out assignment and execution from their own facts", () => {
    expect(assignmentState({ required: 2, accepted: 0, offersOut: 0, awaitingApproval: false })).toBe("unassigned");
    expect(assignmentState({ required: 2, accepted: 1, offersOut: 0, awaitingApproval: false })).toBe("partially_accepted");
    expect(assignmentState({ required: 2, accepted: 2, offersOut: 0, awaitingApproval: false })).toBe("accepted");
    expect(executionState({ status: "in_progress", completionReportedAt: 5 })).toBe("submitted");
    expect(executionState({ status: "cancelled" })).toBe("canceled");
    expect(stageOf("scheduled", 1)).toBe("unconfirmed");
    expect(stageOf("canceled", 0)).toBeNull();
  });
});

const base: AttentionInput = {
  now: 0,
  startsAt: 3_600_000,
  execution: "scheduled",
  assignment: "accepted",
  openPlaces: 0,
  awaitingApproval: false,
  offersOut: 0,
  coverWithPerson: false,
  arrivalProblems: [],
  undecidedIssues: [],
  quality: "not_submitted",
  checkoutMissing: false,
  correctionsPending: 0,
  dispatchPaused: false,
};

describe("needs attention and the next step", () => {
  it("lists each reason and names one owner for the next step", () => {
    expect(attentionOf(base)).toEqual([]);
    expect(nextActionOf({ ...base, reviewClosable: true })).toEqual({ words: "Crew arrives in the window.", owner: "cleaner" });
    const staffing = { ...base, openPlaces: 1, assignment: "unassigned" as const };
    expect(attentionOf(staffing).map((a) => a.code)).toEqual(["staffing"]);
    expect(nextActionOf({ ...staffing, reviewClosable: true })?.owner).toBe("dispatch");
    expect(nextActionOf({ ...staffing, dispatchPaused: true, reviewClosable: true })?.owner).toBe("you");
    const failed = { ...base, execution: "submitted" as const, quality: "failed" as const };
    expect(attentionOf(failed).map((a) => a.code)).toEqual(["quality_failed"]);
    expect(nextActionOf({ ...failed, reviewClosable: true })?.owner).toBe("you");
    const issue = { ...base, execution: "in_progress" as const, undecidedIssues: [{ category: "extra_work", urgency: "routine", owner: "sales" as const }] };
    expect(nextActionOf({ ...issue, reviewClosable: false })).toEqual({ words: "Respond to the crew's issue.", owner: "sales" });
  });

  it("says someone was asked only while an offer is out, and that you decide once Dispatch asked you to", () => {
    const partly = { ...base, openPlaces: 1, assignment: "partially_accepted" as const, reviewClosable: true };
    expect(nextActionOf({ ...partly, offersOut: 1 })).toEqual({ words: "Waiting for the offered cleaner to answer.", owner: "dispatch" });
    // One of two accepted, and nobody holds the other place: there is no answer to wait for.
    expect(nextActionOf(partly)).toEqual({ words: "Find a cleaner for the open place.", owner: "dispatch" });
    expect(nextActionOf({ ...partly, coverWithPerson: true })).toEqual({ words: "Decide how to cover the open place.", owner: "you" });
    // The same once the rest of the crew has checked in.
    const underway = { ...partly, execution: "in_progress" as const, coverWithPerson: true };
    expect(attentionOf(underway)).toEqual([{ code: "staffing", words: "1 place has no cleaner on a visit that is under way." }]);
    expect(nextActionOf(underway)?.owner).toBe("you");
  });

  it("counts the summary so the figures overlap rather than add up", () => {
    const rows = [
      { execution: "in_progress" as const, openPlaces: 1, quality: "not_submitted" as const, attention: [{ code: "staffing", words: "" }] },
      { execution: "submitted" as const, openPlaces: 0, quality: "pending" as const, attention: [] },
      { execution: "canceled" as const, openPlaces: 0, quality: "not_submitted" as const, attention: [] },
    ];
    expect(summarize(rows)).toEqual({ scheduled: 2, awaitingConfirmation: 1, inProgress: 1, qualityPending: 1, needsAttention: 1, completed: 0 });
  });
});
