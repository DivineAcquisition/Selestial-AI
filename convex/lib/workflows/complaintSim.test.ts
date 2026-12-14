/**
 * The Test run for "Handle a client's complaint" (lib/workflows/complaintSim.ts) against the rules Care never breaks:
 * no findings, fault or money in its words, no more check-ins than the schedule has, nothing after the client opts out
 * or a person takes over, no time promised on a serious concern, and a return offer held while the complaint is open.
 */
import { describe, expect, it } from "vitest";

import { complaintProblem, NEVER_SAID, scheduleSummary, type ComplaintSettings } from "../clientCare/complaintRule";
import { complaintScenarios, simulateComplaint } from "./complaintSim";

const TZ = "America/Chicago";
const PLAYBOOK: ComplaintSettings = { waits: [24, 24, 24, 24], seriousHours: 4 };
const cases = (facts = { intakeAutomatic: true, updatesAutomatic: true }) => complaintScenarios({ companyName: "Oak Street Cleaning", sender: "Oak Street Cleaning", tone: "warm", timezone: TZ, facts });
const byKey = (key: string, facts?: Parameters<typeof cases>[0]) => cases(facts).find((row) => row.key === key)!;

describe("the complaint Test run", () => {
  it("passes every case on Care's Playbook schedule and on the shortest and longest schedules", () => {
    for (const settings of [PLAYBOOK, { waits: [1], seriousHours: 1 }, { waits: [72, 72, 72, 72, 72, 72, 72], seriousHours: 24 }]) {
      for (const facts of [{ intakeAutomatic: true, updatesAutomatic: true }, { intakeAutomatic: true, updatesAutomatic: false }, { intakeAutomatic: false, updatesAutomatic: false }]) {
        for (const scenario of cases(facts)) {
          const run = simulateComplaint(settings, scenario);
          expect(run.broken, `${scenario.key} ${JSON.stringify(settings)} ${JSON.stringify(facts)}`).toEqual([]);
          for (const entry of run.trace) if (entry.message) expect(entry.message.body).not.toMatch(NEVER_SAID);
        }
      }
    }
  });

  it("sends the schedule's check-ins, then hands the request to a person", () => {
    const run = simulateComplaint(PLAYBOOK, byKey("review_runs_long"));
    expect(run.trace.filter((entry) => entry.step === "check_in")).toHaveLength(3);
    expect(run.outcome.kind).toBe("with_person");
    expect(run.texts).toBe(4);
    expect(simulateComplaint({ waits: [6], seriousHours: 4 }, byKey("review_runs_long")).texts).toBe(1);
  });

  it("prepares check-ins for a person when updates ask first, and everything when intake does", () => {
    const asks = simulateComplaint(PLAYBOOK, byKey("review_runs_long", { intakeAutomatic: true, updatesAutomatic: false }));
    expect(asks.trace.filter((entry) => entry.step === "approve")).toHaveLength(3);
    expect(asks.texts).toBe(1);
    const intake = simulateComplaint(PLAYBOOK, byKey("review_runs_long", { intakeAutomatic: false, updatesAutomatic: true }));
    expect(intake).toMatchObject({ texts: 0, outcome: { kind: "approval" } });
  });

  it("promises a serious concern no time, and sends it straight to the Owner", () => {
    const run = simulateComplaint(PLAYBOOK, byKey("serious"));
    const ack = run.trace.find((entry) => entry.step === "acknowledge")!;
    expect(ack.message!.body).toContain("passed this straight to the owner");
    expect(ack.message!.body).not.toMatch(/update you by/);
    expect(run.trace.some((entry) => entry.step === "owner")).toBe(true);
  });

  it("holds a return offer due during the review, and stops after an opt-out or a takeover", () => {
    expect(simulateComplaint(PLAYBOOK, byKey("offer_held")).trace.some((entry) => entry.step === "held")).toBe(true);
    for (const key of ["opt_out", "person_takes_over"]) {
      const run = simulateComplaint(PLAYBOOK, byKey(key));
      expect(run.outcome.kind).toBe("stopped");
      expect(run.texts).toBe(1);
    }
    const again = simulateComplaint(PLAYBOOK, byKey("writes_again"));
    expect(again.trace.find((entry) => entry.step === "wrote_again")?.message?.body).toContain("I've added that to the review.");
  });

  it("checks the schedule's limits and says it in words", () => {
    expect(complaintProblem(PLAYBOOK)).toBeNull();
    expect(complaintProblem({ waits: [], seriousHours: 4 })).toMatch(/at least one update/);
    expect(complaintProblem({ waits: [1, 2, 3, 4, 5, 6, 7, 8], seriousHours: 4 })).toMatch(/At most 6 check-ins/);
    expect(complaintProblem({ waits: [24, 73], seriousHours: 4 })).toMatch(/after check-in 1/);
    expect(complaintProblem({ waits: [24], seriousHours: 25 })).toMatch(/serious concern/);
    expect(scheduleSummary(PLAYBOOK.waits)).toBe("First update in 1 day, then 3 check-ins 1 day apart");
    expect(scheduleSummary([2])).toBe("First update in 2 hours, then it comes to you");
  });
});
