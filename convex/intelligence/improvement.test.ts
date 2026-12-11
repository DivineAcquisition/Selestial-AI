/**
 * @vitest-environment edge-runtime
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { company, dispatchCleaner, dispatchJob, dispatchPlace, HOUR, JOB_START, NOW, refusal, start, type T } from "../../tests/harness";
import { api, internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { NOT_ALLOWED } from "../lib/errors";
import { LIVE_RULES } from "./capacity";
import { CATEGORY_OF, compareJudgements, exposed, guardrailVerdict, measuresFrom, metricsFrom, outcomeProposalsFrom, proposalsFrom, type ApprovalSignal, type OutcomeSignal, type RunSignal } from "./improvement";

const DAY = 86_400_000;

function signals(n: number, fields: Partial<ApprovalSignal> & { outcome: ApprovalSignal["outcome"] }, companies = ["a", "b"]): ApprovalSignal[] {
  return Array.from({ length: n }, (_, i) => ({ companyId: companies[i % companies.length]!, agent: "dispatch", action: "dispatch.offer_job", reason: null, carriedOutFailed: false, ...fields }));
}

describe("improvement rules (pure)", () => {
  it("counts outcomes per action and keeps only reason labels", () => {
    const [m] = metricsFrom([...signals(6, { outcome: "skipped", reason: "Not now" }), ...signals(4, { outcome: "approved" })]);
    expect(m).toMatchObject({ agent: "dispatch", action: "dispatch.offer_job", decided: 10, skipped: 6, approved: 4, companies: 2, reasons: [{ label: "Not now", count: 6 }] });
  });

  it("raises a proposal only past the threshold, with enough decisions, at two companies or more", () => {
    const often = metricsFrom([...signals(6, { outcome: "skipped", reason: "Not now" }), ...signals(4, { outcome: "approved" })]);
    const [p] = proposalsFrom(often, []);
    expect(p).toMatchObject({ key: "often_skipped:dispatch.offer_job", kind: "often_skipped", evidence: { decided: 10, matched: 6, rate: 0.6, companies: 2 } });
    expect(p!.recommendation).toContain('Most often: "Not now" (6)');

    expect(proposalsFrom(metricsFrom(signals(9, { outcome: "skipped" })), [])).toEqual([]);
    expect(proposalsFrom(metricsFrom(signals(20, { outcome: "skipped" }, ["only-one"])), [])).toEqual([]);
    expect(proposalsFrom(metricsFrom([...signals(4, { outcome: "skipped" }), ...signals(6, { outcome: "approved" })]), [])).toEqual([]);
  });

  it("finds approvals that fail when carried out, and situations Owners dismiss", () => {
    const failing = metricsFrom([...signals(7, { outcome: "approved" }), ...signals(3, { outcome: "approved", carriedOutFailed: true })]);
    expect(proposalsFrom(failing, []).map((p) => p.kind)).toEqual(["fails_when_carried_out"]);
    const closed = Array.from({ length: 10 }, (_, i) => ({ companyId: i % 2 ? "a" : "b", kind: "capacity_shortfall", ownerDismissed: i < 5 }));
    expect(proposalsFrom([], closed)).toMatchObject([{ kind: "situations_dismissed", key: "situations_dismissed:capacity_shortfall", evidence: { decided: 10, matched: 5 } }]);
  });

  it("measures what happened after the work, not how often people approved, and leaves out one-company agents", () => {
    const outcome = (i: number, state: string, extra: Partial<OutcomeSignal> = {}): OutcomeSignal => ({ companyId: i % 2 ? "a" : "b", agent: "recruiter", workflow: "applicant_follow_up", state, attempts: 1, createdAt: 0, closedAt: 10 * 3_600_000, outcomeKind: null, ...extra });
    const outcomes = [outcome(0, "verified"), outcome(1, "verified", { closedAt: 30 * 3_600_000 }), outcome(2, "not_achieved", { attempts: 2 }), outcome(3, "owner_needed", { outcomeKind: "complained" }), { ...outcome(4, "verified"), agent: "sales" as const, companyId: "a" }];
    const runs: RunSignal[] = [{ companyId: "a", agent: "recruiter", status: "done", costMicros: 3000, providerFailure: false }, { companyId: "b", agent: "recruiter", status: "failed", costMicros: 0, providerFailure: true }];
    // People approved every proposal: approval rate says 100%, and verified completion says otherwise.
    const approvals = signals(4, { outcome: "approved", agent: "recruiter" as const, action: "recruiter.reply" });
    const m = measuresFrom({ approvals, outcomes, runs, gaps: [{ companyId: "a", agent: "recruiter", blocking: true }] });
    expect(m.agents).toEqual([
      expect.objectContaining({ agent: "recruiter", companies: 2, closed: 4, verified: 2, notAchieved: 1, repeated: 1, medianHoursToVerified: 20, approvalRate: 1, corrections: 0, runsDone: 1, runsFailed: 1, providerFailures: 1, costMicrosPerVerified: 1500, optOuts: 1, gaps: 1 }),
    ]);
    expect(m.withheld).toBe(1);
  });

  it("raises outcome, provider and missing-information proposals, each in its own category", () => {
    const outcomes: OutcomeSignal[] = Array.from({ length: 10 }, (_, i) => ({ companyId: i % 2 ? "a" : "b", agent: "sales", workflow: "quote_follow_up", state: i < 2 ? "verified" : "not_achieved", attempts: 1, createdAt: 0, closedAt: 1, outcomeKind: null }));
    const runs: RunSignal[] = Array.from({ length: 10 }, (_, i) => ({ companyId: i % 2 ? "a" : "b", agent: "dispatch", status: i < 3 ? "failed" : "done", costMicros: 0, providerFailure: i < 3 }));
    const gaps = Array.from({ length: 10 }, (_, i) => ({ companyId: i % 2 ? "a" : "b", agent: "recruiter" as const, blocking: true }));
    const drafts = outcomeProposalsFrom({ outcomes, runs, gaps });
    expect(drafts.map((d) => [d.kind, CATEGORY_OF[d.kind], d.evidence.matched, d.evidence.decided])).toEqual([
      ["rarely_verified", "agent_performance", 2, 10],
      ["provider_failures", "infrastructure", 3, 10],
      ["missing_context", "missing_context", 10, 10],
    ]);
    // At one company only, none of them is raised.
    expect(outcomeProposalsFrom({ outcomes: outcomes.map((o) => ({ ...o, companyId: "a" })), runs: [], gaps: [] })).toEqual([]);
  });

  it("counts a pattern at one company as that company's preference, never a product proposal", () => {
    const one = signals(10, { outcome: "skipped" }, ["a"]);
    expect(proposalsFrom(metricsFrom(one), [])).toEqual([]);
    expect(measuresFrom({ approvals: one, outcomes: [], runs: [], gaps: [] }).companyPreferences).toBe(1);
  });

  it("samples companies stably, compares judgements and trips guardrails", () => {
    expect(exposed("c1", "exp", 10_000)).toBe(true);
    expect(exposed("c1", "exp", 0)).toBe(false);
    expect(exposed("c1", "exp", 5000)).toBe(exposed("c1", "exp", 5000));
    const share = Array.from({ length: 2000 }, (_, i) => exposed(`company-${i}`, "exp", 2000)).filter(Boolean).length / 2000;
    expect(share).toBeGreaterThan(0.15);
    expect(share).toBeLessThan(0.25);

    expect(compareJudgements(null, null)).toBe("agree");
    expect(compareJudgements(null, { severity: "watch" })).toBe("variantOnly");
    expect(compareJudgements({ severity: "critical" }, null)).toBe("baselineOnly");
    expect(compareJudgements({ severity: "critical" }, { severity: "warning" })).toBe("severityDiffers");

    const guardrail = { maxVariantOnlyRate: 0.25, minPasses: 50 };
    const tally = (passes: number, variantOnly: number) => ({ passes, agree: passes - variantOnly, variantOnly, baselineOnly: 0, severityDiffers: 0 });
    expect(guardrailVerdict({ tally: tally(40, 30), guardrail, startedAt: 0, now: DAY })).toBeNull();
    expect(guardrailVerdict({ tally: tally(60, 30), guardrail, startedAt: 0, now: DAY })).toMatchObject({ stop: "suspended" });
    expect(guardrailVerdict({ tally: tally(60, 1), guardrail, startedAt: 0, now: 29 * DAY })).toMatchObject({ stop: "stopped" });
  });
});

const ADMIN_A = { subject: "user_admin_a", email: "a@selestial.example", emailVerified: true, name: "Ada Admin", fva: [1, 1] };
const ADMIN_B = { subject: "user_admin_b", email: "b@selestial.example", emailVerified: true, name: "Bo Admin", fva: [1, 1] };
const SUPPORT = { subject: "user_support", email: "s@selestial.example", emailVerified: true, name: "Sam Support", fva: [1, 1] };

async function addStaff(t: T, who: typeof ADMIN_A, role: "admin" | "support") {
  await t.run((ctx) => ctx.db.insert("staff", { userId: who.subject, email: who.email, name: who.name, role, status: "active", addedAt: NOW, addedBy: "console" }));
  return t.withIdentity(who);
}

describe("continuous improvement (real Convex functions)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("turns what people did with proposals into one proposal for staff, minimized, decided by an admin only", async () => {
    const t = start();
    const alpha = await company(t, "owner-a", "Alpha Cleaning");
    const beta = await company(t, "owner-b", "Beta Cleaning");
    await t.run(async (ctx) => {
      for (let i = 0; i < 12; i += 1) {
        const companyId = i % 2 ? alpha.companyId : beta.companyId;
        const skipped = i < 8;
        await ctx.db.insert("approvals", {
          companyId,
          agent: "sales",
          action: "sales.follow_up",
          summary: `Follow up with Dana Whitfield about the quote ${i}`,
          reason: "Quiet for three days",
          status: skipped ? "skipped" : "approved",
          decideBy: NOW + DAY,
          decidedAt: NOW - HOUR,
          ...(skipped ? { reasonCode: "not_now", note: "Dana is on holiday, call 555-0100" } : {}),
          createdAt: NOW - DAY,
        });
      }
    });
    await t.mutation(internal.intelligence.api.review, {});
    const admin = await addStaff(t, ADMIN_A, "admin");
    const support = await addStaff(t, SUPPORT, "support");
    const view = await support.query(api.intelligence.api.improvement, {});
    expect(view.canDecide).toBe(false);
    expect(view.proposals.open).toHaveLength(1);
    expect(view.proposals.open[0]).toMatchObject({ kind: "often_skipped", agent: "sales", action: "sales.follow_up", evidence: { decided: 12, matched: 8, companies: 2, reasons: [{ label: "Not now", count: 8 }] } });
    const stored = JSON.stringify(await t.run((ctx) => ctx.db.query("improvementProposals").collect()));
    for (const text of ["Dana", "555-0100", "holiday", "Alpha", "Beta"]) expect(stored).not.toContain(text);

    // Running again refreshes the same proposal.
    await t.mutation(internal.intelligence.api.review, {});
    expect(await t.run((ctx) => ctx.db.query("improvementProposals").collect())).toHaveLength(1);

    const id = view.proposals.open[0]!.id;
    expect(await refusal(support.mutation(api.intelligence.api.decideProposal, { proposalId: id, decision: "accepted" }))).toBe(NOT_ALLOWED);
    await admin.mutation(api.intelligence.api.decideProposal, { proposalId: id, decision: "accepted", note: "Add a holiday check" });
    const after = await admin.query(api.intelligence.api.improvement, {});
    expect(after.proposals.open).toHaveLength(0);
    expect(after.proposals.decided[0]).toMatchObject({ status: "accepted", note: "Add a holiday check" });
    // A company's own people see none of it.
    expect(await refusal(alpha.as.query(api.intelligence.api.improvement, {}))).toBeTruthy();
  });

  it("runs a shadow experiment only once another admin approves it, never acts on it, and suspends it at the guardrail", async () => {
    const t = start();
    const a = await addStaff(t, ADMIN_A, "admin");
    const b = await addStaff(t, ADMIN_B, "admin");
    const { as, companyId } = await company(t, "owner-a", "Alpha Cleaning");
    const place = await dispatchPlace(as, companyId);
    await dispatchCleaner(as, companyId, "Rosa");
    // 6 hours of 9 on two Tuesdays: under the live 90%, over a variant's 50%, so only the variant sees a busy stretch.
    for (const week of [0, 7 * DAY]) for (let i = 0; i < 3; i += 1) await dispatchJob(as, companyId, place, { startsAt: JOB_START + week + i * 2 * HOUR, endsAt: JOB_START + week + (i + 1) * 2 * HOUR });

    const bad = { hypothesis: "Flag busy days sooner so owners can plan.", nearCapacity: LIVE_RULES.nearCapacity, criticalWithinDays: LIVE_RULES.criticalWithinDays, exposureBps: 2000 };
    expect(await refusal(a.mutation(api.intelligence.api.proposeExperiment, bad))).toMatch(/live rules/);
    expect(await refusal(a.mutation(api.intelligence.api.proposeExperiment, { ...bad, nearCapacity: 0.5, exposureBps: 5000 }))).toMatch(/sample/);
    const { experimentId, key } = await a.mutation(api.intelligence.api.proposeExperiment, { ...bad, nearCapacity: 0.5 });

    // Proposed is not running: a capacity pass records nothing for it.
    await t.mutation(internal.intelligence.api.observe, { companyId });
    expect(await t.run((ctx) => ctx.db.query("experimentObservations").collect())).toHaveLength(0);

    expect(await refusal(a.mutation(api.intelligence.api.approveExperiment, { experimentId: experimentId as Id<"experiments"> }))).toMatch(/Another staff admin/);
    await b.mutation(api.intelligence.api.approveExperiment, { experimentId });
    // For the test, put this company in the sample and let one pass count.
    await t.run((ctx) => ctx.db.patch(experimentId, { exposureBps: exposed(companyId, key, 2000) ? 2000 : 10_000, guardrail: { maxVariantOnlyRate: 0.25, minPasses: 1 } }));

    expect(await t.mutation(internal.intelligence.api.observe, { companyId })).toMatchObject({ outcome: "none" });
    const [obs] = await t.run((ctx) => ctx.db.query("experimentObservations").collect());
    expect(obs).toMatchObject({ companyId, passes: 1, variantOnly: 1 });
    // Shadow only: no situation, decision, handoff or notice came of it.
    expect(await t.run((ctx) => ctx.db.query("situations").collect())).toHaveLength(0);
    expect(await t.run((ctx) => ctx.db.query("decisionRecords").collect())).toHaveLength(0);

    const reviewed = await t.mutation(internal.intelligence.api.review, {});
    expect(reviewed.experiments).toEqual({ tallied: 1, ended: 1 });
    const view = await a.query(api.intelligence.api.improvement, {});
    expect(view.experiments[0]).toMatchObject({ status: "suspended", endedBy: "guardrail", results: { companies: 1, passes: 1, variantOnly: 1 } });

    // The company's export carries its own tally.
    expect(await t.run((ctx) => ctx.db.query("experimentObservations").withIndex("by_company_experiment", (q) => q.eq("companyId", companyId)).collect())).toHaveLength(1);
  });

  it("lets the proposing admin approve when there is no other admin, and stops on request", async () => {
    const t = start();
    const a = await addStaff(t, ADMIN_A, "admin");
    const { experimentId } = await a.mutation(api.intelligence.api.proposeExperiment, { hypothesis: "Treat four days out as critical.", nearCapacity: 0.9, criticalWithinDays: 4, exposureBps: 500 });
    await a.mutation(api.intelligence.api.approveExperiment, { experimentId });
    await a.mutation(api.intelligence.api.stopExperiment, { experimentId, why: "Enough seen." });
    const view = await a.query(api.intelligence.api.improvement, {});
    expect(view.experiments[0]).toMatchObject({ status: "stopped", endedBy: "staff", endedWhy: "Enough seen.", approved: true });
  });
});
