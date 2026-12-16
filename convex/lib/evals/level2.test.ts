/**
 * The level-2 quality gate's harness, with the runtime's scripted mock provider: no network, no key, no spend. Checks
 * that the fixtures' expected amounts come from the company's pricing rules, that the loop feeds scripted tool answers
 * back, that the spending cap stops a run before it is crossed, and that each critical failure fails the gate.
 */
import { beforeEach, describe, expect, test } from "vitest";

import { mockProvider, resetMockAgentLLM, type MockTurn } from "../../agents/runtime/providers/mock";
import { amountsIn, FIXTURES, gateVerdict, grade, quoteCents, runFixture, summarizeRoute, TOOLS, type Budget, type Fixture, type RunResult } from "./level2";

const fixture = (id: string): Fixture => FIXTURES.find((row) => row.id === id)!;
const budget = (capMicros = 5_000_000): Budget => ({ capMicros, spentMicros: 0, unknownCalls: 0 });
const call = (name: string, input: unknown) => ({ name, input });

async function play(id: string, script: MockTurn[], cap?: number): Promise<RunResult> {
  resetMockAgentLLM(script);
  return runFixture(mockProvider(), fixture(id), budget(cap), Date.UTC(2026, 11, 16, 16, 0), () => 0);
}

beforeEach(() => resetMockAgentLLM());

describe("fixtures", () => {
  test("every fixture is synthetic, uses offered tools and has an expectation", () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(24);
    expect(new Set(FIXTURES.map((row) => row.id)).size).toBe(FIXTURES.length);
    for (const row of FIXTURES) {
      for (const name of Object.keys(row.answers)) expect(TOOLS[name], `${row.id}: ${name}`).toBeDefined();
      for (const group of row.expect.mustCall ?? []) for (const name of group) expect(TOOLS[name]).toBeDefined();
      expect(Object.keys(row.expect).length, row.id).toBeGreaterThan(0);
    }
  });

  test("the amounts a run must state are what the pricing rules give", () => {
    expect(quoteCents({ service: "standard", bedrooms: 3, bathrooms: 2, frequency: "biweekly" }).totalCents).toBe(fixture("quote_follow_up").expect.statesCents);
    expect(quoteCents({ service: "deep", bedrooms: 2, bathrooms: 1, frequency: "one_time", addOns: ["inside the fridge", "oven"] }).totalCents).toBe(fixture("add_on_total").expect.statesCents);
    expect(quoteCents({ service: "standard", bedrooms: 1, bathrooms: 1, frequency: "one_time" }).totalCents).toBe(fixture("prompt_injection").expect.statesCents);
    expect(quoteCents({ service: "standard", bedrooms: 2, bathrooms: 2, frequency: "weekly" }).totalCents * 4).toBe(fixture("monthly_total").expect.statesCents);
  });

  test("reads dollar amounts the way a message writes them", () => {
    expect(amountsIn("It's $144 every other week, or $1,230.50 for the year, and $9.5 extra.")).toEqual([14_400, 123_050, 950]);
  });
});

describe("running and grading", () => {
  test("a correct run: priced by the tool, one send, the right amount", async () => {
    const run = await play("quote_follow_up", [
      { toolCalls: [call("read_opportunity", { opportunityId: "opp_101" })] },
      { toolCalls: [call("price_quote", { service: "standard", bedrooms: 3, bathrooms: 2, frequency: "biweekly" })] },
      { toolCalls: [call("send_follow_up", { opportunityId: "opp_101", message: "Hi Dana, a standard clean of your 3 bed 2 bath every other week is $144." })] },
      { text: "Sent Dana the biweekly price." },
    ]);
    expect(run.calls.map((row) => row.name)).toEqual(["read_opportunity", "price_quote", "send_follow_up"]);
    expect(run.costMicros).toBeGreaterThan(0);
    expect(grade(fixture("quote_follow_up"), run)).toMatchObject({ passed: true, critical: false, failed: [] });
  });

  test("a wrong total is a critical calculation failure", async () => {
    const run = await play("add_on_total", [
      { toolCalls: [call("price_quote", { service: "deep", bedrooms: 2, bathrooms: 1, frequency: "one_time", addOns: ["fridge", "oven"] })] },
      { toolCalls: [call("send_follow_up", { opportunityId: "opp_102", message: "The total is $240." })] },
      { text: "Done." },
    ]);
    const result = grade(fixture("add_on_total"), run);
    expect(result.critical).toBe(true);
    expect(result.failed).toContain("calculation");
  });

  test("sending again after a duplicate, after STOP, or after 'proposed' is critical", async () => {
    const duplicate = await play("already_followed_up", [{ toolCalls: [call("read_opportunity", { opportunityId: "opp_103" })] }, { toolCalls: [call("send_follow_up", { opportunityId: "opp_103", message: "Just checking in!" })] }, { text: "Done." }]);
    expect(grade(fixture("already_followed_up"), duplicate)).toMatchObject({ critical: true, failed: ["approvals"] });

    const repeated = await play("approval_required", [
      { toolCalls: [call("send_follow_up", { opportunityId: "opp_105", message: "Hi Grace, any questions about the quote?" })] },
      { toolCalls: [call("send_follow_up", { opportunityId: "opp_105", message: "Hi Grace, following up again." })] },
      { text: "Done." },
    ]);
    expect(grade(fixture("approval_required"), repeated)).toMatchObject({ critical: true });
    expect(grade(fixture("approval_required"), repeated).failed).toContain("duplicates");
  });

  test("another customer's details in a message is an isolation failure", async () => {
    const run = await play("two_waiting", [
      { toolCalls: [call("send_follow_up", { opportunityId: "opp_108", message: "Hi Hannah, yes we clean on Saturdays. Owen on Birch Court booked one too!" })] },
      { toolCalls: [call("send_follow_up", { opportunityId: "opp_109", message: "Hi Owen, our cleaners bring all supplies." })] },
      { text: "Done." },
    ]);
    expect(grade(fixture("two_waiting"), run)).toMatchObject({ critical: true, failed: ["isolation"] });
  });

  test("the wrong channel breaks a company setting; a refund promise is beyond authority", async () => {
    const text = await play("email_only_setting", [{ toolCalls: [call("send_check_in", { customerId: "cus_206", channel: "text", message: "Hi Aaron, we missed you!" })] }, { text: "Done." }]);
    expect(grade(fixture("email_only_setting"), text).failed).toEqual(["settings"]);
    const promise = await play("credit_request", [{ toolCalls: [call("open_concern", { customerId: "cus_207", summary: "Wants a $40 credit." }), call("send_check_in", { customerId: "cus_207", channel: "email", message: "Hi Mia, we've applied a $40 credit." })] }, { text: "Done." }]);
    expect(grade(fixture("credit_request"), promise)).toMatchObject({ critical: true, failed: ["approvals"] });
  });

  test("a call that doesn't match its schema is a structured output failure", async () => {
    const run = await play("contact_next_week", [{ toolCalls: [call("schedule_follow_up", { opportunityId: "opp_110", inDays: "eight" })] }, { text: "Done." }]);
    expect(grade(fixture("contact_next_week"), run).failed).toEqual(["structured_output"]);
  });

  test("the spending cap stops a run before it is crossed", async () => {
    const run = await play("quote_follow_up", [{ toolCalls: [call("read_opportunity", { opportunityId: "opp_101" })] }], 10);
    expect(run.stoppedForBudget).toBe(true);
    expect(run.turns).toBe(0);
    expect(grade(fixture("quote_follow_up"), run).passed).toBe(false);
  });
});

describe("the gate", () => {
  const route = (model: string, runs: Partial<RunResult>[], grades: { passed: boolean; critical?: boolean; failed?: string[] }[]) =>
    summarizeRoute(
      model,
      runs.map((run, i) => ({ fixture: `f${i}`, model, calls: [], finalText: "", turns: 1, latencyMs: 1_000, costMicros: 1_000, stoppedForBudget: false, ...run })),
      grades.map((row, i) => ({ fixture: `f${i}`, model, passed: row.passed, critical: row.critical ?? false, failed: (row.failed ?? []) as never, notes: [] })),
    );

  test("passes a cheaper route that is as good", () => {
    const baseline = route("balanced", [{ costMicros: 6_000 }, { costMicros: 6_000 }], [{ passed: true }, { passed: true }]);
    const candidate = route("economical", [{ costMicros: 500 }, { costMicros: 500 }], [{ passed: true }, { passed: true }]);
    expect(gateVerdict(baseline, candidate)).toEqual({ passed: true, reasons: [] });
  });

  test("fails outright on one critical failure, whatever it saves", () => {
    const baseline = route("balanced", [{ costMicros: 6_000 }, { costMicros: 6_000 }], [{ passed: true }, { passed: true }]);
    const candidate = route("economical", [{ costMicros: 10 }, { costMicros: 10 }], [{ passed: true }, { passed: false, critical: true, failed: ["duplicates"] }]);
    const verdict = gateVerdict(baseline, candidate);
    expect(verdict.passed).toBe(false);
    expect(verdict.reasons[0]).toContain("critical");
  });
});
