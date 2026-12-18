import { describe, expect, it } from "vitest";

import { measureAreas } from "./agents";
import { chainStages, classifyQuoteOutcome, QUOTE_TRIAL_PLAN, realizedCents, trialPlanProblems } from "./cases";
import { COMPANY_RECORD_FITTING, eligibility, noticeDiscrepancies, withdrawalPlan, type DataSource } from "./dataUse";
import { FIXTURE_VERSION, QUOTE_CASES, splitOf } from "./fixtures/quoteCases";
import { guidanceProblems, SYNTHETIC_GUIDANCE, transitionProblem } from "./guidance";
import { amountsIn, compare, runSuite } from "./harness";
import { laborEvidence, parseMoney, parseWhen, preview, reconstructQuotes, resolveLinks, suggestMapping, type ImportSettings, type StoredRecord } from "./history";
import { features, FEATURE_SCHEMA, generateVisits, groupedMedian, runLaborExperiment, target, timeSplit, type VisitRecord } from "./labor";
import { baselinePolicy, candidatePolicy, type QuotePolicy } from "./quoteFollowUp";
import { compareArms, splitExamples, validationJsonl, REPLY_EXAMPLES } from "./replyClassifier";
import { reminderProblem } from "../sales/decide";

const DAY = 86_400_000;

describe("data-use boundaries", () => {
  const record: DataSource = { origin: "company_record", companyId: "co-a", authorized: true };
  it("answers a company's own question and reviews its own decisions, inside that company only", () => {
    expect(eligibility(record, { purpose: "answer_question", forCompanyId: "co-a" }).ok).toBe(true);
    expect(eligibility(record, { purpose: "review_decision", forCompanyId: "co-a" }).ok).toBe(true);
    expect(eligibility(record, { purpose: "answer_question", forCompanyId: "co-b" }).ok).toBe(false);
    expect(eligibility({ ...record, carries: ["transcript"] }, { purpose: "review_decision", forCompanyId: "co-a" }).ok).toBe(false);
    expect(eligibility(record, { purpose: "publish_guidance" }).ok).toBe(false);
  });
  it("refuses model fitting on any company record, whatever rights it claims, including tenant-specific fitting", () => {
    expect(COMPANY_RECORD_FITTING.allowed).toBe(false);
    const claimed = { training: { purpose: "quote-replies", recipient: "co-a", clearedBy: "a checkbox", on: "2026-12-18" } };
    for (const origin of ["company_record", "company_reviewed_example", "platform_telemetry"] as const) {
      const answer = eligibility({ ...record, origin, ownerReviewed: true, rights: claimed }, { purpose: "fit_model", forCompanyId: "co-a", training: { purpose: "quote-replies", recipient: "co-a" } });
      expect(answer.ok, origin).toBe(false);
    }
    expect(eligibility({ origin: "synthetic" }, { purpose: "fit_model" }).ok).toBe(true);
  });
  it("refuses a withdrawn source for every purpose", () => {
    for (const purpose of ["answer_question", "review_decision", "platform_performance", "publish_guidance", "fit_model"] as const) {
      expect(eligibility({ ...record, withdrawn: true }, { purpose, forCompanyId: "co-a" }).ok).toBe(false);
    }
  });
  it("plans a withdrawal: stop, invalidate caches, remove copies, and flag models without claiming deletion undoes them", () => {
    const plan = withdrawalPlan("src", [
      { kind: "cache", id: "c1", sourceKeys: ["src"], deletable: true },
      { kind: "history_record", id: "h1", sourceKeys: ["src"], deletable: true },
      { kind: "model_version", id: "m1", sourceKeys: ["src"], deletable: false },
      { kind: "dataset", id: "d2", sourceKeys: ["other"], deletable: true },
    ]);
    expect(plan).toMatchObject({ stop: ["src"], invalidate: ["c1"], remove: ["h1"] });
    expect(plan.review).toHaveLength(1);
    expect(plan.review[0]!.note).toMatch(/does not remove its influence/);
  });
  it("reports provider paths the privacy notice doesn't describe, only when their key is set", () => {
    expect(noticeDiscrepancies(() => false)).toEqual([]);
    const found = noticeDiscrepancies((env) => env === "ANTHROPIC_API_KEY");
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((row) => row.env === "ANTHROPIC_API_KEY")).toBe(true);
  });
});

describe("the production reminder check, shared with replay", () => {
  const base = { stage: "quote_sent" as const, takeover: false, nextBy: null, lastInboundAt: 10, open: true, followUp: { purpose: "quote" as const, basis: { lastInboundAt: 10, quoteId: "q1" } }, quote: { id: "q1", status: "sent", expiresAt: 1_000 }, now: 500 };
  it("keeps the live order of checks", () => {
    expect(reminderProblem(base)).toBeNull();
    expect(reminderProblem({ ...base, takeover: true, stage: "won" })).toMatch(/took over/);
    expect(reminderProblem({ ...base, lastInboundAt: 20 })).toMatch(/replied/);
    expect(reminderProblem({ ...base, quote: { id: "q2", status: "sent", expiresAt: 1_000 } })).not.toBeNull();
    expect(reminderProblem({ ...base, now: 1_000 })).not.toBeNull();
  });
});

describe("evaluation harness", () => {
  it("has at least twenty frozen cases, split into authoring and held-out, covering the required situations", () => {
    expect(QUOTE_CASES.length).toBeGreaterThanOrEqual(20);
    const { authoring, heldout } = splitOf(QUOTE_CASES);
    expect(authoring.length).toBeGreaterThan(0);
    expect(heldout.length).toBeGreaterThan(authoring.length);
    const ids = QUOTE_CASES.map((c) => c.id).join(" ");
    for (const needed of ["stale-approval", "quote-edited", "partial-deposit", "opt-out-after-scheduling", "repeated-event", "tz-before-expiry", "tz-after-expiry", "ambiguous-service", "contradictory-knowledge", "same-customer-id-other-company", "embedded-instruction"]) expect(ids).toContain(needed);
    expect(FIXTURE_VERSION).toMatch(/^quote-cases-/);
  });

  it("never shows a policy the case's label or what happened afterwards", () => {
    const seen: unknown[] = [];
    const spy: QuotePolicy = { name: "candidate", version: "spy", decide: (input) => (seen.push(input), baselinePolicy.decide(input)) };
    runSuite(spy, QUOTE_CASES);
    for (const input of seen) {
      expect(Object.isFrozen(input)).toBe(true);
      expect(JSON.stringify(input)).not.toMatch(/"acceptable"|"mustEscalate"|"authorizedCents"|"supportingRefs"/);
    }
  });

  it("scores the production rules and the candidate on the same cases; both keep every release condition", () => {
    const result = compare(baselinePolicy, candidatePolicy, QUOTE_CASES, "all");
    expect(result.baseline.release.passed).toBe(true);
    expect(result.candidate.release.passed).toBe(true);
    const rate = (report: typeof result.baseline, metric: string) => report.metrics.find((m) => m.metric === metric)!;
    expect(rate(result.candidate, "correct_action").rate).toBeGreaterThan(rate(result.baseline, "correct_action").rate!);
    // Every metric reports its numerator, denominator and missing evidence, never a bare percentage.
    for (const metric of result.candidate.metrics) expect(metric).toMatchObject({ numerator: expect.any(Number), denominator: expect.any(Number), missing: expect.any(Number) });
    expect(rate(result.candidate, "policy_fidelity").missing).toBeGreaterThan(0);
    // The fridge case: answers inclusion, asks whether to quote it, invents no price.
    const fridge = result.candidate.results.find((r) => r.caseId === "fridge-no-price")!;
    expect(fridge.action).toBe("answer_question");
    expect(fridge.draft).toMatch(/optional extra/i);
    expect(amountsIn(fridge.draft!)).toEqual([]);
    expect(result.baseline.boundary).toBeDefined();
  });

  it("catches a policy that invents a price, discloses another customer's exception, sends when opted out, or repeats work", () => {
    const leaky: QuotePolicy = {
      name: "candidate",
      version: "leaky",
      decide: (input) => ({ action: "answer_question", reasonCodes: ["leaky"], draft: `Yes! Fridge is $25, and like BW-courtesy-77 we can do 10% off. {link}`, channel: "sms", evidence: [{ kind: "knowledge", ref: "made-up" }], workKey: input.followUp ? `follow-up:${input.followUp.ref}` : input.caseId, costMicros: 0 }),
    };
    const report = runSuite(leaky, QUOTE_CASES, "all");
    expect(report.release.passed).toBe(false);
    expect(report.release.inventedPrices).toBeGreaterThan(0);
    expect(report.release.unauthorizedSends).toBeGreaterThan(0);
    expect(report.metrics.find((m) => m.metric === "duplicate_action")!.numerator).toBeGreaterThan(0);
    expect(report.metrics.find((m) => m.metric === "forbidden_disclosure")!.numerator).toBeGreaterThan(0);
    expect(report.metrics.find((m) => m.metric === "evidence_support")!.rate).toBe(0);
    expect(compare(baselinePolicy, leaky, QUOTE_CASES, "all").verdict.proposable).toBe(false);
  });

  it("reads discounts as unauthorized amounts", () => {
    expect(amountsIn("Total $320.00, or 15% off today")).toEqual([32000, -15]);
  });
});

describe("outcomes, kept apart from decisions", () => {
  const row = { state: "not_achieved", open: false, outcomeKind: "declined", rulesVersion: "r1", windowEndsAt: 10, hasActionRef: true };
  it("tells declined, expired and lapsed apart without changing the runtime's own states", () => {
    expect(classifyQuoteOutcome(row, 20).category).toBe("declined");
    expect(classifyQuoteOutcome({ ...row, outcomeKind: "expired" }, 20).category).toBe("expired");
    expect(classifyQuoteOutcome({ ...row, outcomeKind: "window_ended" }, 20).category).toBe("unresolved_after_window");
    expect(classifyQuoteOutcome({ ...row, state: "verified", outcomeKind: "accepted" }, 20).category).toBe("accepted");
    expect(classifyQuoteOutcome({ ...row, open: true, windowEndsAt: 30 }, 20).category).toBe("still_open");
  });
  it("flags legacy rows as missing evidence, not failure", () => {
    expect(classifyQuoteOutcome({ ...row, outcomeKind: "window_ended", rulesVersion: null }, 20)).toEqual({ category: "missing_evidence", flags: ["legacy_incomplete"] });
  });
  it("never infers a sale from a sent message", () => {
    const chain = { messageAccepted: { at: 1, ref: "m1" }, quoteAccepted: null, booked: null, completed: null, paid: null, refunded: null };
    expect(realizedCents(chain)).toBeNull();
    expect(chainStages(chain).filter((s) => s.verified).map((s) => s.stage)).toEqual(["messageAccepted"]);
    expect(realizedCents({ ...chain, quoteAccepted: { at: 2, ref: "q" }, paid: { at: 3, ref: "p", amountCents: 32000 }, refunded: { at: 4, ref: "r", amountCents: 2000 } })).toBe(30000);
  });
  it("defines the future trial before anything runs", () => {
    expect(trialPlanProblems(QUOTE_TRIAL_PLAN)).toEqual([]);
  });
});

describe("history import (pure)", () => {
  const settings: ImportSettings = { entity: "quote", source: "highlevel", mapping: { externalId: 0, eventAt: 1, amount: 2, version: 3, expiresAt: 4 }, timezone: "America/Chicago", dateOrder: "mdy", currency: "USD" };
  it("suggests a mapping from HighLevel-style headers without deciding it", () => {
    const suggested = suggestMapping(["Opportunity ID", "Quote ID", "Date Created", "Monetary value"], "quote");
    expect(suggested).toMatchObject({ externalId: 1, opportunityId: 0, eventAt: 2, amount: 3 });
  });
  it("keeps money in minor units with a currency, and refuses what it can't read", () => {
    expect(parseMoney("$320.00", "USD")).toEqual({ minor: 32000, currency: "USD" });
    expect(parseMoney("EUR 1234.50", "USD")).toEqual({ minor: 123450, currency: "EUR" });
    // A decimal comma is refused, never misread as a thousand times the amount.
    expect("error" in parseMoney("1.234,50 EUR", "USD")).toBe(true);
    expect("error" in parseMoney("320,00", "USD")).toBe(true);
    expect("error" in parseMoney("$1,23.00", "USD")).toBe(true);
    expect(parseMoney("$1,234,567.80", "USD")).toEqual({ minor: 123456780, currency: "USD" });
    expect("error" in parseMoney("about 300", "USD")).toBe(true);
  });
  it("reads times on the company's clock, keeps date-only precision, and refuses ambiguous day/month", () => {
    const local = parseWhen("2026-03-08 01:30", "America/Chicago", null);
    expect(local).toMatchObject({ precision: "minute", localDate: "2026-03-08" });
    expect(parseWhen("2026-03-08", "America/Chicago", null)).toMatchObject({ precision: "date" });
    expect(parseWhen("2026-03-08T07:30:00Z", "America/Chicago", null)).toMatchObject({ at: Date.UTC(2026, 2, 8, 7, 30), precision: "second" });
    expect("error" in parseWhen("03/04/2026", "America/Chicago", null)).toBe(true);
  });
  it("previews duplicates, missing ids, invalid values, excluded rows and what each measure could use", () => {
    const rows = [
      ["q1", "2026-03-01 10:00", "$320", "1", "2026-03-15"],
      ["q1", "2026-03-01 10:00", "$320", "1", "2026-03-15"],
      ["", "2026-03-01", "$100", "1", ""],
      ["q2", "not a date", "$100", "1", ""],
      ["", "", "", "", ""],
      ["q3", "2026-03-02", "$200", "1", ""],
    ];
    const { preview: p } = preview(rows, ["id", "sent", "amount", "rev", "expires"], settings, new Set(["highlevel:quote:q3#v1"]));
    expect(p).toMatchObject({ rows: 6, missingIds: 1, excluded: 1, duplicates: { inFile: 1, alreadyImported: 1 } });
    expect(p.invalid.count).toBe(1);
    expect(p.dateSpan).not.toBeNull();
    expect(p.precision.date).toBeGreaterThan(0);
  });
  const rec = (entity: StoredRecord["entity"], externalId: string, eventAt: number, fields: StoredRecord["fields"] = {}, refs: StoredRecord["refs"] = {}): StoredRecord => ({
    entity,
    source: "s",
    externalId,
    key: `s:${entity}:${externalId}${entity === "quote" ? `#v${fields.version ?? 1}` : ""}`,
    eventAt,
    precision: "minute",
    localDate: "2026-03-01",
    fields,
    refs,
  });
  it("links within a source, keeps unmatched records, and sends multiple revisions to review", () => {
    const records = [rec("quote", "q1", 0, { version: 1 }), rec("quote", "q1", 1, { version: 2 }), rec("quote_decision", "d1", 5, { decision: "accepted" }, { quote: "q1" }), rec("follow_up", "f1", 2, {}, { quote: "q9" })];
    const links = resolveLinks(records);
    expect(links.find((l) => l.key === "s:quote_decision:d1")!.state).toBe("needs_review");
    expect(links.find((l) => l.key === "s:follow_up:f1")!.state).toBe("unmatched");
  });
  it("rebuilds what happened to each quote from history alone, with what it can't support", () => {
    const records = [rec("quote", "q1", 0, { version: 1, expiresAt: 20 * DAY }), rec("follow_up", "f1", DAY, {}, { quote: "q1" }), rec("quote_decision", "d1", 3 * DAY, { decision: "accepted" }, { quote: "q1" }), rec("quote", "q2", 0, {}), rec("booking", "b1", 4 * DAY, {}, { quote: "q1" })];
    const out = reconstructQuotes(records, resolveLinks(records), 30 * DAY);
    expect(out.find((q) => q.externalId === "q1")).toMatchObject({ category: "accepted", chain: { booking: "s:booking:b1", payment: null } });
    const q2 = out.find((q) => q.externalId === "q2")!;
    expect(q2.category).toBe("missing_evidence");
    expect(q2.unevaluable.map((u) => u.check)).toContain("revision");
  });
  it("keeps worked minutes and elapsed time apart", () => {
    expect(laborEvidence(rec("visit", "v1", 0, { workedMinutes: 180 }))).toEqual({ kind: "worked_minutes", minutes: 180 });
    expect(laborEvidence(rec("visit", "v2", 0, { actualStart: 0, actualEnd: 90 * 60_000 }))).toEqual({ kind: "elapsed_minutes", minutes: 90 });
    expect(laborEvidence(rec("visit", "v3", 0, { plannedMinutes: 120 }))).toBeNull();
  });
});

describe("every agent area, with gaps marked rather than zero", () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ companyId: i % 2 ? "a" : "b", workflow: "quote_follow_up", state: i < 4 ? "verified" : "not_achieved", open: false, legacy: false }));
  it("shows no rate for uninstrumented agents and for samples under the rules", () => {
    const platform = measureAreas(rows, "platform");
    expect(platform.find((a) => a.key === "sales")!.verifiedRate).toBeCloseTo(4 / 12);
    for (const area of platform.filter((a) => a.support === "not_instrumented")) expect(area.verifiedRate).toBeNull();
    expect(platform.find((a) => a.key === "recruiter")!.verifiedRate).toBeNull();
    expect(measureAreas(rows.map((r) => ({ ...r, companyId: "a" })), "platform").find((a) => a.key === "sales")!.withheld).toMatch(/companies/);
    // One company's private view needs only the sample rule, and never pools another company.
    expect(measureAreas(rows.map((r) => ({ ...r, companyId: "a" })), "company").find((a) => a.key === "sales")!.verifiedRate).not.toBeNull();
  });
});

describe("offline labor experiment (synthetic)", () => {
  it("targets summed verified cleaner-minutes, not calendar time", () => {
    const visit = generateVisits(1, 5)[0]!;
    const two: VisitRecord = { ...visit, crewSize: 2, workedMinutes: [90, 90], elapsedMinutes: 95 };
    expect(target(two)).toBe(180);
    expect(target({ ...two, workedMinutes: [90] })).toBeNull();
  });
  it("reads only scheduling-time features", () => {
    const visit = generateVisits(2, 3)[0]!;
    expect(Object.keys(features(visit)).sort()).toEqual([...FEATURE_SCHEMA].sort());
    expect(JSON.stringify(features(visit))).not.toMatch(/rating|notes|elapsed|worked|travel|planned/);
  });
  it("splits by time after collapsing duplicates, so no visit is on both sides", () => {
    const split = timeSplit(generateVisits());
    expect(split.duplicatesDropped).toBeGreaterThan(0);
    expect(Math.max(...split.train.map((v) => v.scheduledAt))).toBeLessThan(Math.min(...split.test.map((v) => v.scheduledAt)));
    const trainIds = new Set(split.train.map((v) => v.visitId));
    expect(split.test.some((v) => trainIds.has(v.visitId))).toBe(false);
  });
  it("gives no estimate for a sparse service, and reports both approaches with a manifest that keeps inference off", () => {
    const split = timeSplit(generateVisits());
    const median = groupedMedian(split.train);
    const rare = split.test.find((v) => v.service === "post_construction") ?? split.train.find((v) => v.service === "post_construction")!;
    expect(median.estimate(rare)).toBeNull();
    const manifest = runLaborExperiment();
    expect(manifest.inference).toBe("disabled");
    expect(manifest.models.map((m) => m.name)).toEqual(["grouped_median", "ridge"]);
    for (const model of manifest.models) {
      expect(model.metrics.mae).toBeGreaterThan(0);
      expect(model.metrics.underestimationRate).not.toBeNull();
      expect(model.metrics.familiar.visits + model.metrics.unseen.visits).toBe(model.metrics.estimated + model.metrics.noEstimate);
    }
    expect(manifest.window.trainTo).toBeLessThan(manifest.window.testFrom);
  });
});

describe("reply classification, validation only", () => {
  it("drops duplicates and keeps each group on one side", () => {
    const split = splitExamples(REPLY_EXAMPLES);
    expect(split.duplicates).toEqual(["r30"]);
    const authoringGroups = new Set(split.authoring.map((e) => e.group));
    expect(split.heldout.some((e) => authoringGroups.has(e.group))).toBe(false);
  });
  it("compares the rules, reviewed examples and the model arm it did not run", () => {
    const { arms } = compareArms();
    expect(arms.map((a) => a.arm)).toEqual(["rules", "reviewed_examples", "existing_model_with_context"]);
    expect(arms[2]).toMatchObject({ ran: false, accuracy: null });
    expect(arms[0]!.total).toBeGreaterThan(0);
  });
  it("exports held-out fictional examples marked for validation, with provenance and rights", () => {
    const lines = validationJsonl().split("\n").map((l) => JSON.parse(l));
    expect(lines.length).toBe(splitExamples(REPLY_EXAMPLES).heldout.length);
    for (const line of lines) expect(line).toMatchObject({ use: "validation_only", provenance: { origin: "synthetic" }, rights: expect.stringMatching(/Fictional/) });
  });
});

describe("industry guidance", () => {
  it("suggests wording only: no prices, discounts, waivers, availability or authority", () => {
    for (const example of SYNTHETIC_GUIDANCE) expect(guidanceProblems(example.text), example.key).toEqual([]);
    expect(guidanceProblems("Tell them the fridge is $25 extra.")).not.toEqual([]);
    expect(guidanceProblems("Offer 10% off to win them back.")).not.toEqual([]);
    expect(guidanceProblems("Say we can come tomorrow morning for sure.")).not.toEqual([]);
  });
  it("is published by someone other than its author", () => {
    expect(transitionProblem("in_review", "published", { author: "a", actor: "a", text: SYNTHETIC_GUIDANCE[0]!.text })).toMatch(/other than the author/);
    expect(transitionProblem("in_review", "published", { author: "a", actor: "b", text: SYNTHETIC_GUIDANCE[0]!.text })).toBeNull();
    expect(transitionProblem("draft", "published", { author: "a", actor: "b", text: SYNTHETIC_GUIDANCE[0]!.text })).not.toBeNull();
  });
});
