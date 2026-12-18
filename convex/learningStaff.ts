/**
 * Staff › Learning (docs/learning/00-architecture.md): the evaluation harness on synthetic cases, its run history and
 * release decisions, industry guidance, offline experiments, the same measures for every agent across companies
 * (counts only, under the shared minimum-company rule), and the provider paths that differ from the privacy notice.
 *
 * Staff see no company's content here. Approving a run records a decision: it does not change a policy, send anything
 * or deploy anything. Adopting a candidate in production is a reviewed code change; the last approved run stays the
 * one to roll back to.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { staffMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { measureAreas } from "./lib/learning/agents";
import { noticeDiscrepancies, privacyPosition, COMPANY_RECORD_FITTING } from "./lib/learning/dataUse";
import { FIXTURE_VERSION, QUOTE_CASES } from "./lib/learning/fixtures/quoteCases";
import { guidanceProblems, SYNTHETIC_GUIDANCE, transitionProblem, type GuidanceStatus } from "./lib/learning/guidance";
import { compare, HARNESS_VERSION } from "./lib/learning/harness";
import { runLaborExperiment } from "./lib/learning/labor";
import { baselinePolicy, candidatePolicy } from "./lib/learning/quoteFollowUp";
import { CLASSIFIER_FIXTURE_VERSION, compareArms } from "./lib/learning/replyClassifier";

const DAY = 86_400_000;

function runView(row: Doc<"learningEvalRuns">) {
  return { id: row._id, workflow: row.workflow, status: row.status, harnessVersion: row.harnessVersion, fixtureVersion: row.fixtureVersion, baseline: row.baseline, candidate: row.candidate, split: row.split, report: row.report, note: row.note ?? null, createdAt: row.createdAt, decidedAt: row.decidedAt ?? null, offlineCostMicros: row.offlineCostMicros };
}

export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const runs = await ctx.db.query("learningEvalRuns").withIndex("by_workflow_created", (q) => q.eq("workflow", "quote_follow_up")).order("desc").take(20);
    const approved = await ctx.db.query("learningEvalRuns").withIndex("by_workflow_status", (q) => q.eq("workflow", "quote_follow_up").eq("status", "approved")).order("desc").take(5);
    const guidance = await ctx.db.query("industryGuidance").order("desc").take(100);
    const datasets = await ctx.db.query("learningDatasets").order("desc").take(20);
    // Counts across companies, under the shared rule: an area with too few companies or decisions shows no rate.
    const since = Date.now() - 90 * DAY;
    const closed = await ctx.db.query("outcomeRecords").withIndex("by_open_window", (q) => q.eq("open", false).gte("windowEndsAt", since)).take(5000);
    const open = await ctx.db.query("outcomeRecords").withIndex("by_open_window", (q) => q.eq("open", true)).take(2000);
    const env = (name: string) => Boolean(process.env[name]);
    return {
      runs: runs.map(runView),
      current: approved[0] ? runView(approved[0]) : null,
      previous: approved[1] ? runView(approved[1]) : null,
      guidance: guidance.map((g) => ({ id: g._id, key: g.key, version: g.version, title: g.title, topic: g.topic, text: g.text, status: g.status, synthetic: g.synthetic, attribution: g.attribution, mine: g.author === ctx.staff._id, problems: guidanceProblems(g.text), publishedAt: g.publishedAt ?? null })),
      datasets: datasets.map((d) => ({ id: d._id, key: d.key, kind: d.kind, status: d.status, manifest: d.manifest, createdAt: d.createdAt, retiredAt: d.retiredAt ?? null })),
      agents: measureAreas([...closed, ...open].map((o) => ({ companyId: o.companyId, workflow: o.workflow, state: o.state, open: o.open, legacy: !o.rulesVersion })), "platform"),
      dataUse: { privacy: privacyPosition(), fitting: COMPANY_RECORD_FITTING, discrepancies: noticeDiscrepancies(env) },
    };
  },
});

/** Runs the harness on the frozen synthetic suite: held-out cases and all cases, baseline against candidate. */
export const runSuite = staffMutation({
  args: {},
  handler: async (ctx) => {
    const heldout = compare(baselinePolicy, candidatePolicy, QUOTE_CASES, "heldout");
    const all = compare(baselinePolicy, candidatePolicy, QUOTE_CASES, "all");
    const runId = await ctx.db.insert("learningEvalRuns", {
      workflow: "quote_follow_up",
      harnessVersion: HARNESS_VERSION,
      fixtureVersion: FIXTURE_VERSION,
      baseline: baselinePolicy.version,
      candidate: candidatePolicy.version,
      split: "heldout",
      report: { heldout, all },
      status: heldout.verdict.proposable ? "proposed" : "recorded",
      ranBy: ctx.staff._id,
      offlineCostMicros: 0,
      createdAt: Date.now(),
    });
    return { runId, verdict: heldout.verdict };
  },
});

/** Records a release decision. It changes no policy and deploys nothing. Approval needs an admin. */
export const decideRun = staffMutation({
  args: { runId: v.id("learningEvalRuns"), decision: v.union(v.literal("approved"), v.literal("rejected")), note: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.runId);
    if (!row) notFound();
    if (row.status !== "proposed") throw userError("Only a proposed run can be decided.");
    if (args.note.trim().length < 8) throw userError("Say why, in a sentence.");
    const report = row.report as { heldout?: { candidate?: { release?: { passed?: boolean } } } };
    if (args.decision === "approved" && report.heldout?.candidate?.release?.passed !== true) throw userError("A run whose release conditions failed cannot be approved.");
    await ctx.db.patch(row._id, { status: args.decision, note: args.note.trim().slice(0, 500), decidedBy: ctx.staff._id, decidedAt: Date.now() });
    return { status: args.decision };
  },
});

/** Rolls back the current approval: the previous approved run is current again. Nothing in production changes by itself. */
export const rollbackRun = staffMutation({
  args: { runId: v.id("learningEvalRuns"), note: v.string() },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.runId);
    if (!row) notFound();
    if (row.status !== "approved") throw userError("Only an approved run can be rolled back.");
    await ctx.db.patch(row._id, { status: "rolled_back", note: args.note.trim().slice(0, 500) || "Rolled back.", decidedBy: ctx.staff._id, decidedAt: Date.now() });
    const previous = await ctx.db.query("learningEvalRuns").withIndex("by_workflow_status", (q) => q.eq("workflow", row.workflow).eq("status", "approved")).order("desc").first();
    return { current: previous?._id ?? null };
  },
});

// ── Industry guidance ───────────────────────────────────────────────────────────────────────────

export const draftGuidance = staffMutation({
  args: { key: v.string(), topic: v.string(), title: v.string(), text: v.string(), origin: v.union(v.literal("original_guidance"), v.literal("licensed_guidance"), v.literal("independently_cleared")), attribution: v.string(), synthetic: v.boolean() },
  handler: async (ctx, args) => {
    const key = args.key.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9-]{1,59}$/.test(key)) throw userError("Use a short key in lowercase letters, digits and dashes.");
    if (args.attribution.trim().length < 4) throw userError("Say who wrote it and on what basis.");
    const latest = await ctx.db.query("industryGuidance").withIndex("by_key_version", (q) => q.eq("key", key)).order("desc").first();
    const now = Date.now();
    const id = await ctx.db.insert("industryGuidance", {
      key,
      version: (latest?.version ?? 0) + 1,
      title: args.title.trim().slice(0, 120),
      text: args.text.trim().slice(0, 2000),
      topic: args.topic.trim().slice(0, 80),
      status: "draft",
      attribution: { origin: args.origin, note: args.attribution.trim().slice(0, 300) },
      synthetic: args.synthetic,
      author: ctx.staff._id,
      createdAt: now,
      updatedAt: now,
    });
    return { id };
  },
});

/** Adds the five labelled synthetic examples as drafts, once each. */
export const seedSyntheticGuidance = staffMutation({
  args: {},
  handler: async (ctx) => {
    let added = 0;
    const now = Date.now();
    for (const example of SYNTHETIC_GUIDANCE) {
      const existing = await ctx.db.query("industryGuidance").withIndex("by_key_version", (q) => q.eq("key", example.key)).first();
      if (existing) continue;
      await ctx.db.insert("industryGuidance", { key: example.key, version: 1, title: example.title, text: example.text, topic: example.topic, status: "draft", attribution: { origin: "original_guidance", note: "Synthetic example written by Selestial for development." }, synthetic: true, author: ctx.staff._id, createdAt: now, updatedAt: now });
      added++;
    }
    return { added };
  },
});

/** Moves guidance along its lifecycle. Publishing needs an admin who is not the author, and text that passes the checks. */
export const moveGuidance = staffMutation({
  args: { id: v.id("industryGuidance"), to: v.union(v.literal("in_review"), v.literal("draft"), v.literal("published"), v.literal("withdrawn")) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) notFound();
    if (args.to === "published" && ctx.staff.role !== "admin") throw userError("Only an admin publishes guidance.");
    const problem = transitionProblem(row.status as GuidanceStatus, args.to, { author: row.author, actor: ctx.staff._id, text: row.text });
    if (problem) throw userError(problem);
    const now = Date.now();
    if (args.to === "published") {
      // The version it replaces stays readable, marked superseded, so earlier citations still resolve.
      const live = (await ctx.db.query("industryGuidance").withIndex("by_key_version", (q) => q.eq("key", row.key)).take(50)).filter((g) => g.status === "published");
      for (const old of live) await ctx.db.patch(old._id, { status: "superseded", supersededBy: row.version, updatedAt: now });
      await ctx.db.patch(row._id, { status: "published", reviewer: ctx.staff._id, publishedAt: now, updatedAt: now });
    } else await ctx.db.patch(row._id, { status: args.to, updatedAt: now, ...(args.to === "withdrawn" ? { withdrawnAt: now } : {}) });
    return { status: args.to };
  },
});

// ── Offline experiments (synthetic only; production inference is off) ──────────────────────────

export const recordExperiments = staffMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const labor = runLaborExperiment();
    const replies = compareArms();
    const out: string[] = [];
    for (const [key, kind, manifest] of [
      [labor.key, "labor_estimate", labor],
      [CLASSIFIER_FIXTURE_VERSION, "reply_classifier_validation", { key: CLASSIFIER_FIXTURE_VERSION, origin: "synthetic", heldout: replies.split.heldout.length, authoring: replies.split.authoring.length, duplicatesDropped: replies.split.duplicates, arms: replies.arms.map((arm) => ({ arm: arm.arm, ran: arm.ran, correct: arm.correct, total: arm.total, accuracy: arm.accuracy, abstained: arm.abstained, perLabel: arm.perLabel })), trainingJobs: "none", inference: "disabled" }],
    ] as const) {
      const existing = await ctx.db.query("learningDatasets").withIndex("by_key", (q) => q.eq("key", key)).first();
      if (existing && existing.status === "experiment") {
        await ctx.db.patch(existing._id, { manifest });
        continue;
      }
      await ctx.db.insert("learningDatasets", { key, kind, manifest, status: "experiment", sourceKeys: ["synthetic"], createdBy: ctx.staff._id, createdAt: now });
      out.push(key);
    }
    return { added: out };
  },
});

export const retireDataset = staffMutation({
  args: { id: v.id("learningDatasets") },
  adminOnly: true,
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row) notFound();
    if (row.status === "retired") throw userError("Already retired.");
    await ctx.db.patch(row._id, { status: "retired", retiredAt: Date.now() });
    return { status: "retired" as const };
  },
});
