/**
 * What each activation task actually does, one transactional step at a time (convex/activation.ts runs
 * them). Every step goes through the workspace's own builders and the agents' own workflows, so the
 * drafts, permissions, approvals, billing and outbox are the ones the rest of the product uses.
 *
 * Rules every step keeps:
 *  - It reuses what exists. A draft the owner already has, or edited, is reported and left as it is.
 *  - It only reports what a record shows. A count is a count of rows; nothing says "found" without reading.
 *  - It never sends anything itself. Anything that reaches a person goes through the agent's workflow,
 *    which checks its permission, consent and budget again at that moment.
 *  - A step is one mutation: what it makes and what the task says about it commit together, or neither
 *    does, so a retry never makes a second draft.
 */
import type { UserIdentity } from "convex/server";

import { internal } from "../../_generated/api";
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { createExperience } from "../../bookingExperiences";
import { draftNeed } from "../../hiringNeeds";
import { createAgreement } from "../agreements/store";
import type { MemberAccess } from "../builders";
import { coverJob, type CoverState } from "../dispatch/workflow";
import type { Actor } from "../events";
import { purposesOf } from "../inbox/mailboxes";
import { enqueueRun as enqueueRetentionRun } from "../retention/runs";
import { view as opportunityView } from "../sales/agentOpportunity";
import { activeRun, enqueueRun as enqueueSalesRun } from "../sales/runs";
import { salesSettings } from "../sales/settings";
import { CATEGORY_CHOICES } from "../setup/facts";
import { recordEvent } from "../events";
import { createCampaignFor } from "../marketing/workspace";
import { draftRow as prospectorDraftRow } from "../prospector/settings";
import { SEGMENT_DEFS, type Segment } from "../prospector/spec";
import { checkedRequirements, standardKey, TEMPLATES as STANDARD_TEMPLATES, versionsOf } from "../quality/standards";
import type { Requirement, StandardTemplate } from "../quality/schema";
import { TEMPLATE_WORDS } from "../quality/words";
import { createDraft } from "../services/workflow";
import { TEMPLATES as SERVICE_TEMPLATES } from "../services/templates";
import { liveTaskByKey, openTask, setTaskState } from "../taskState";
import type { Agent } from "../statuses";
import { BATCH_LIMIT, CADENCE_WORDS, inputsKeyOf, recurringOf, roleAsk, workspacesOf, type Snapshot, type TemplateId } from "./plan";
import type { Blocker, Output } from "./schema";
import { engagementFromFacts, UNCONFIRMED_PROVENANCE } from "../recruiter/roleDefinition";
import { prepareAgreementFor } from "../recruiter/onboarding";
import { roleSetOf } from "../recruiter/roleSets";
import { draftPlan } from "../retention/followUpPlan";
import { canonical } from "../services/store";
import { sha256 } from "../agreements/hash";
import { checkedNeed } from "../../hiringNeeds";

export type Step = { at: number; words: string; kind: "done" | "info" | "failed" | "waiting" };
export type Env = {
  ctx: MutationCtx;
  /** The Owner who started the batch, re-checked before this step: the builders write in their name. */
  access: MutationCtx & MemberAccess;
  company: Doc<"companies">;
  activation: Doc<"activations">;
  task: Doc<"activationTasks">;
  snapshot: Snapshot;
  now: number;
};
export type Result =
  | { kind: "done"; state: "completed" | "ready_for_review"; statusLine: string; steps: Step[]; outputs: Output[] }
  | { kind: "watch"; statusLine: string; steps: Step[]; outputs: Output[]; watching: { kind: string; keys: string[]; until: number }; checkAfterMs: number }
  | { kind: "blocked"; state: "waiting_info" | "waiting_connection"; statusLine: string; blocker: Blocker; steps: Step[]; outputs: Output[] };

const MINUTE = 60_000;
const DAY = 86_400_000;
const step = (now: number, words: string, kind: Step["kind"] = "done"): Step => ({ at: now, words, kind });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The builders write as the Owner who started the batch. Only their id and role are read from this. */
export function accessFor(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">): MutationCtx & MemberAccess {
  const identity = { tokenIdentifier: `activation|${member._id}`, subject: member.userId ?? "", issuer: member.userIssuer ?? "selestial" } as UserIdentity;
  return Object.assign(Object.create(Object.getPrototypeOf(ctx)), ctx, { identity, member, company, companyId: company._id, role: "owner" as const });
}

const agentActor = (agent: Agent): Actor => ({ kind: "agent", agent });

// ── Updating a draft after an answer changes ──────────────────────────────────────────────────────────
// A task keeps a hash of exactly what it wrote (madeHash). When its answers change and it runs again, the draft is
// rewritten only if it still matches: a person's edit, a publish or an approval makes it theirs, and it is kept as it is
// with the difference named, for them to decide.

export const hashOf = (value: unknown) => sha256(canonical(value));

/** Whether this task made the record with this id, and nobody has changed it since. */
function stillOurs(task: Doc<"activationTasks">, id: string, content: unknown): boolean {
  return task.madeHash !== undefined && task.outputs.some((o) => o.ref.id === id) && task.madeHash === hashOf(content);
}
/** This task's answers changed since it last finished: only then is anything rewritten. */
const answersChanged = (env: Env) => env.task.inputsKey !== undefined && env.task.inputsKey !== inputsKeyOf(env.task.template as TemplateId, env.snapshot);
const madeEarlier = (task: Doc<"activationTasks">, id: string) => task.outputs.some((o) => o.ref.id === id && o.created);
const keepMade = (env: Env, content: unknown) => env.ctx.db.patch(env.task._id, { madeHash: hashOf(content) });

/**
 * Work started from setup prepares and reviews; it never lets an agent write to a customer, a cleaner or an applicant,
 * even where the Owner already allows that agent to act on its own. That agent's own routine keeps doing so on its own
 * schedule, under the permission they gave it. Work an Owner starts from Home shows its permission first and runs as before.
 */
const actsOnItsOwn = (level: string) => level === "execute" || level === "execute_and_report";
const fromSetup = (env: Env) => env.activation.source === "setup";

/** Records a draft on the setup row too, so going through setup again opens the same draft. */
async function notePrepared(ctx: MutationCtx, companyId: Id<"companies">, patch: Partial<NonNullable<Doc<"companySetups">["prepared"]>>) {
  const setup = await ctx.db
    .query("companySetups")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  if (!setup) return;
  const now = Date.now();
  await ctx.db.patch(setup._id, { prepared: { ...(setup.prepared ?? {}), ...patch }, milestones: { ...setup.milestones, ...(setup.milestones.firstArtifactAt === undefined ? { firstArtifactAt: now } : {}) }, updatedAt: now });
}

const MAIN_CATEGORY = (s: Snapshot) => s.facts.categories.find((value) => ["residential", "commercial", "short_term_rental", "property_management", "post_construction", "specialty"].includes(value)) ?? "residential";
const SERVICE_FOR: Record<string, string> = { residential: "res-standard", commercial: "com-office", short_term_rental: "str-turnover", property_management: "pm-vacant", post_construction: "pc-final", specialty: "res-deep" };

// ── Sales ───────────────────────────────────────────────────────────────────────────────────────────

async function serviceDraft(env: Env): Promise<Result> {
  const { ctx, snapshot: s, now } = env;
  const existingId = s.sales.draftServiceId as Id<"services"> | null;
  const existing = existingId ? await ctx.db.get(existingId) : null;
  if (existing && existing.companyId === env.company._id) {
    return {
      kind: "done",
      state: "ready_for_review",
      statusLine: `Your service draft “${existing.name}” is ready for review.`,
      steps: [step(now, `Found your existing service draft “${existing.name}” and left it exactly as it is.`)],
      outputs: [{ kind: "service_draft", ref: { table: "services", id: existing._id, label: existing.name, href: `/app/services/${existing._id}` }, state: "draft", created: false, ...(existing.origin === "template" ? { flags: ["Example prices from a template: review them before publishing."] } : {}) }],
    };
  }
  const template = SERVICE_TEMPLATES.find((row) => row.id === SERVICE_FOR[MAIN_CATEGORY(s)]) ?? SERVICE_TEMPLATES[0];
  const { serviceId } = await createDraft(env.access, { category: template.category, spec: template.spec, origin: "template", templateId: template.id, via: "workspace", actor: agentActor("sales") });
  await notePrepared(ctx, env.company._id, { serviceId });
  const label = CATEGORY_CHOICES.find((c) => c.value === MAIN_CATEGORY(s))?.label.toLowerCase() ?? "homes";
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: "Your service draft is ready for review.",
    steps: [step(now, `Chose the “${template.spec.name}” starting point because you clean for ${label}.`), step(now, `Created the draft “${template.spec.name}” in Services. It is not published.`)],
    outputs: [{ kind: "service_draft", ref: { table: "services", id: serviceId, label: template.spec.name, href: `/app/services/${serviceId}` }, state: "draft", created: true, flags: ["Example prices from a template: review them before publishing."] }],
  };
}

const PAGE_KIND: Record<string, "residential" | "commercial" | "short_term_rental"> = { residential: "residential", commercial: "commercial", short_term_rental: "short_term_rental", property_management: "residential", post_construction: "commercial", specialty: "residential" };

async function bookingPage(env: Env): Promise<Result> {
  const { ctx, snapshot: s, now } = env;
  const canTake = s.sales.activeServices > 0;
  const flags = canTake ? [] : ["Takes no bookings until it is published with a live service."];
  const existingId = s.sales.bookingPageId as Id<"bookingExperiences"> | null;
  const existing = existingId ? await ctx.db.get(existingId) : null;
  if (existing && existing.companyId === env.company._id) {
    return {
      kind: "done",
      state: existing.status === "published" ? "completed" : "ready_for_review",
      statusLine: existing.status === "published" ? `Your booking page “${existing.name}” is already published.` : `Your booking page “${existing.name}” is ready for review.`,
      steps: [step(now, `Found your booking page “${existing.name}” and left it exactly as it is.`)],
      outputs: [{ kind: "booking_page", ref: { table: "bookingExperiences", id: existing._id, label: existing.name, href: `/app/agents/sales/booking-forms/${existing._id}` }, state: existing.status, created: false, flags }],
    };
  }
  const experienceId = await createExperience(env.access, PAGE_KIND[MAIN_CATEGORY(s)] ?? "residential");
  await notePrepared(ctx, env.company._id, { experienceId });
  const page = await ctx.db.get(experienceId);
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: "Your booking page is ready for review.",
    steps: [step(now, `Created the booking page draft “${page?.name ?? "Booking page"}” in Sales › Booking forms.`), ...(canTake ? [] : [step(now, "It cannot take bookings yet: publish a service first, then the page.", "info")])],
    outputs: [{ kind: "booking_page", ref: { table: "bookingExperiences", id: experienceId, label: page?.name ?? "Booking page", href: `/app/agents/sales/booking-forms/${experienceId}` }, state: "draft", created: true, flags }],
  };
}

const AGREEMENT_FOR: Record<string, "one_time_residential" | "office_janitorial" | "str_turnover"> = { residential: "one_time_residential", commercial: "office_janitorial", short_term_rental: "str_turnover" };

async function agreementDraft(env: Env): Promise<Result> {
  const { ctx, snapshot: s, now } = env;
  const flags = ["Starting text: nobody has reviewed these terms."];
  const existingId = s.sales.agreementId as Id<"agreements"> | null;
  const existing = existingId ? await ctx.db.get(existingId) : null;
  if (existing && existing.companyId === env.company._id) {
    return {
      kind: "done",
      state: "ready_for_review",
      statusLine: `Your agreement “${existing.title}” is ready for review.`,
      steps: [step(now, `Found your agreement “${existing.title}” and left it exactly as it is.`)],
      outputs: [{ kind: "agreement_draft", ref: { table: "agreements", id: existing._id, label: existing.title, href: `/app/agreements/${existing._id}` }, state: existing.workflow, created: false, flags }],
    };
  }
  const agreementId = await createAgreement(env.access, { docType: AGREEMENT_FOR[MAIN_CATEGORY(s)] ?? "one_time_residential", origin: "manual", note: "Prepared by Sales when you started your agents" });
  await notePrepared(ctx, env.company._id, { agreementId });
  const row = await ctx.db.get(agreementId);
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: "Your agreement draft is ready for review.",
    steps: [step(now, `Created the agreement draft “${row?.title ?? "Service agreement"}” from Selestial's starting text.`)],
    outputs: [{ kind: "agreement_draft", ref: { table: "agreements", id: agreementId, label: row?.title ?? "Service agreement", href: `/app/agreements/${agreementId}` }, state: "draft", created: true, flags }],
  };
}

/** Answers built only from what the Owner confirmed. A topic they already answered, or were proposed, is skipped. */
export function proposedAnswersFrom(s: Snapshot): { topic: string; question: string; answer: string; basis: string }[] {
  const out: { topic: string; question: string; answer: string; basis: string }[] = [];
  if (s.facts.areas) out.push({ topic: "Service area", question: "What areas do you serve?", answer: `We serve ${s.facts.areas.replace(/\.$/, "")}.`, basis: "Areas you serve, as you confirmed them" });
  if (s.facts.categories.length) {
    const kinds = s.facts.categories.map((value) => CATEGORY_CHOICES.find((c) => c.value === value)?.label.toLowerCase() ?? value);
    const words = kinds.length === 1 ? kinds[0] : `${kinds.slice(0, -1).join(", ")} and ${kinds[kinds.length - 1]}`;
    out.push({ topic: "Services", question: "What kinds of cleaning do you do?", answer: `We clean ${words}. Tell us about your space and we'll confirm what fits.`, basis: "Who you clean for, as you confirmed it" });
  }
  if (s.facts.phone || s.facts.email) {
    const ways = [s.facts.phone ? `call or text ${s.facts.phone}` : null, s.facts.email ? `email ${s.facts.email}` : null].filter(Boolean).join(", or ");
    out.push({ topic: "Contact", question: "How can I reach you?", answer: `You can ${ways}.`, basis: "Your public contact details, as you confirmed them" });
  }
  return out;
}

async function faqAnswers(env: Env): Promise<Result> {
  const { ctx, company, snapshot: s, now } = env;
  const settings = salesSettings(company);
  const taken = new Set([...settings.answers, ...settings.proposedAnswers].map((row) => row.topic.trim().toLowerCase()));
  const fresh = proposedAnswersFrom(s).filter((row) => !taken.has(row.topic.toLowerCase()));
  const skipped = proposedAnswersFrom(s).length - fresh.length;
  const steps: Step[] = [];
  if (fresh.length) {
    const stored = company.sales ?? {};
    const proposedAnswers = [...(stored.proposedAnswers ?? []), ...fresh.map((row, i) => ({ id: `p${now.toString(36)}${i}`, ...row, proposedAt: now }))].slice(0, 40);
    await ctx.db.patch(company._id, { sales: { ...stored, proposedAnswers, revision: (stored.revision ?? 0) + 1 } });
    steps.push(step(now, `Proposed ${plural(fresh.length, "answer")} from your confirmed details: ${fresh.map((row) => row.topic.toLowerCase()).join(", ")}.`));
  }
  if (skipped) steps.push(step(now, `Left ${plural(skipped, "topic")} you already have an answer or proposal for exactly as ${skipped === 1 ? "it is" : "they are"}.`, "info"));
  const total = salesSettings((await ctx.db.get(company._id)) ?? company).proposedAnswers.length;
  if (total === 0) {
    return { kind: "done", state: "completed", statusLine: "Your Playbook already answers these questions.", steps: steps.length ? steps : [step(now, "Your Playbook already has an answer for every topic your confirmed details cover.")], outputs: [] };
  }
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: `${plural(total, "proposed answer")} ${total === 1 ? "is" : "are"} ready for your approval.`,
    steps,
    outputs: [{ kind: "proposed_answers", ref: { table: "companies", id: company._id, label: "Sales Playbook: proposed answers", href: "/app/agents/sales/playbook#proposed" }, state: "proposed", created: fresh.length > 0, count: total, flags: ["Sales uses none of these until you approve each one."] }],
  };
}

async function inquiryFollowThrough(env: Env, phase: "start" | "check"): Promise<Result> {
  const { ctx, company, task, now } = env;
  if (phase === "start") {
    const keys: string[] = [];
    let skipped = 0;
    if (fromSetup(env) && env.snapshot.sales.firstBatchDecided && actsOnItsOwn(env.snapshot.sales.replyLevel)) {
      return summarizeInquiries(env, [], [step(now, `Read ${plural(env.snapshot.sales.openInquiries, "open inquiry", "open inquiries")}. You already allow Sales to reply on its own, so its routine works them; setup sent nothing.`, "info")]);
    }
    for (const id of env.snapshot.sales.inquiryIds.slice(0, BATCH_LIMIT.inquiries)) {
      const row = await ctx.db.get(id as Id<"salesOpportunities">);
      const opp = row && row.companyId === company._id ? opportunityView(row) : null;
      // Checked again now: a person may have taken it, it may have closed, or Sales may already be on it.
      if (!opp || opp.agent.takeover || (await activeRun(ctx, opp))) {
        skipped += 1;
        continue;
      }
      const key = `activation:${env.activation._id}:${opp._id}`;
      await enqueueSalesRun(ctx, opp, { trigger: "manual", key });
      keys.push(key);
    }
    const steps: Step[] = [step(now, `Read ${plural(env.snapshot.sales.openInquiries, "open inquiry", "open inquiries")}: ${keys.length} ${keys.length === 1 ? "was" : "were"} missing a next step.`)];
    if (skipped) steps.push(step(now, `Left ${plural(skipped, "inquiry", "inquiries")} alone: a person or Sales' own routine is already on ${skipped === 1 ? "it" : "them"}.`, "info"));
    const remaining = env.snapshot.sales.inquiryIds.length - keys.length - skipped;
    if (remaining > 0) steps.push(step(now, `Sales' routine check picks up the other ${remaining}.`, "info"));
    if (!keys.length) return summarizeInquiries(env, [], steps);
    return { kind: "watch", statusLine: "Reviewing imported inquiries.", steps, outputs: [], watching: { kind: "sales_runs", keys, until: now + 30 * MINUTE }, checkAfterMs: 15_000 };
  }
  // check: read each run back from its own record.
  const runs = (await Promise.all((task.watching?.keys ?? []).map((key) => ctx.db.query("salesRuns").withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", key)).first()))).filter((row): row is Doc<"salesRuns"> => row !== null);
  const pending = runs.filter((row) => row.status === "queued" || row.status === "running");
  if (pending.length && now < (task.watching?.until ?? 0)) {
    return { kind: "watch", statusLine: `Reviewing imported inquiries: ${runs.length - pending.length} of ${runs.length} done.`, steps: [], outputs: task.outputs, watching: task.watching!, checkAfterMs: 20_000 };
  }
  // Only a run that finished counts as reviewed: skipped, failed and unfinished runs are each said separately below.
  const reviewed = runs.filter((row) => row.status === "done").length;
  const steps: Step[] = [step(now, reviewed ? `Sales reviewed ${plural(reviewed, "inquiry", "inquiries")} that ${reviewed === 1 ? "was" : "were"} missing a next step.` : "Sales did not finish reviewing any inquiry in this pass.", reviewed ? "done" : "info")];
  for (const run of runs.filter((row) => row.status === "skipped").slice(0, 3)) steps.push(step(now, run.result ?? "Sales skipped one inquiry.", "info"));
  const failed = runs.filter((row) => row.status === "failed");
  if (failed.length) steps.push(step(now, `${plural(failed.length, "inquiry", "inquiries")} could not be reviewed: ${failed[0].result ?? "Sales stopped."}`, "failed"));
  if (pending.length) steps.push(step(now, `${plural(pending.length, "review")} took longer than expected; Sales' routine check finishes ${pending.length === 1 ? "it" : "them"}.`, "info"));
  // What Sales' own executions charged for these runs, read back from billing's record.
  const charges = [];
  for (const run of runs) {
    const execution = run.executionId ? await ctx.db.get(run.executionId) : null;
    if (execution) charges.push({ executionId: execution._id, credits: execution.credits, state: execution.state });
  }
  await ctx.db.patch(task._id, { charges });
  return summarizeInquiries(env, runs, steps);
}

/** What waits on the owner across open inquiries, counted from Sales' own prepared actions. Nothing is estimated. */
async function summarizeInquiries(env: Env, runs: Doc<"salesRuns">[], steps: Step[]): Promise<Result> {
  const { ctx, company, task, now } = env;
  const waiting = [
    ...(await ctx.db
      .query("salesActions")
      .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "prepared"))
      .take(200)),
    ...(await ctx.db
      .query("salesActions")
      .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "awaiting_approval"))
      .take(200)),
  ];
  const ranIds = new Set(runs.map((row) => row._id));
  const sent = (
    await ctx.db
      .query("salesActions")
      .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "sent"))
      .take(200)
  ).filter((row) => row.runId !== undefined && ranIds.has(row.runId));
  const opps = new Set(waiting.map((row) => row.opportunityId)).size;
  if (waiting.length) steps.push(step(now, `${plural(opps, "inquiry", "inquiries")} ${opps === 1 ? "has" : "have"} ${plural(waiting.length, "prepared follow-up")} waiting for your review. Nothing was sent without your permission.`));
  if (sent.length) steps.push(step(now, `Sent ${plural(sent.length, "message")} you allowed Sales to send on its own.`));
  if (!waiting.length && !sent.length) steps.push(step(now, "Every open inquiry is waiting on the customer or already has its next step.", "info"));
  const approvals = waiting.map((row) => row.approvalId).filter((id): id is Id<"approvals"> => id !== undefined);
  if (approvals.length) await ctx.db.patch(task._id, { approvals: [...new Set([...task.approvals, ...approvals])] });
  const outputs: Output[] = [];
  if (waiting.length) outputs.push({ kind: "follow_up_drafts", ref: { table: "salesActions", id: waiting[0]._id, label: `${plural(opps, "inquiry", "inquiries")} with follow-up drafts`, href: "/app/agents/sales/pipeline" }, state: "awaiting your review", created: runs.length > 0, count: opps });
  if (sent.length) outputs.push({ kind: "follow_ups_sent", ref: { table: "salesActions", id: sent[0]._id, label: `${plural(sent.length, "follow-up")} sent`, href: "/app/agents/sales/pipeline" }, state: "sent", created: true, count: sent.length });
  return {
    kind: "done",
    state: waiting.length ? "ready_for_review" : "completed",
    statusLine: waiting.length ? `${plural(opps, "inquiry", "inquiries")} ${opps === 1 ? "has" : "have"} follow-up drafts ready.` : sent.length ? `Sales followed up on ${plural(sent.length, "inquiry", "inquiries")}.` : "Your open inquiries are all waiting on customers or already handled.",
    steps,
    outputs,
  };
}

// ── Recruiter ───────────────────────────────────────────────────────────────────────────────────────

/** Role titles setup offers, as the role is named. */
const ROLE_TITLES: Record<string, string> = { residential_cleaner: "Residential cleaner", commercial_cleaner: "Commercial cleaner", turnover_cleaner: "Turnover cleaner", team_lead: "Cleaning team lead" };
const DAY_WORDS: Record<string, string> = { weekdays: "weekdays", weekends: "weekends", evenings: "evenings", overnight: "overnight" };

/** Employee or contractor as the Owner chose it for this role in setup (lib/setup/path.ts hiring.engagement), if they did. */
function chosenEngagement(s: Snapshot): "employee" | "contractor" | null {
  const value = s.role?.engagement;
  return value === "employee" || value === "contractor" ? value : null;
}

/** What the Owner must say before a role can be drafted, or null: the planner's own rule (lib/activation/plan.ts roleAsk). */
export function roleQuestionFor(s: Snapshot): string | null {
  return roleAsk(s);
}

/**
 * The role draft, from templates, the Owner's answers for this role in setup (title, openings, days, pay as words in
 * provenance; never an approved rate) and their confirmed facts. Before December 2026 every setup role was "Cleaner"
 * with one opening.
 */
export function roleDraftFor(s: Snapshot) {
  const role = s.role ?? { title: null, openings: null, engagement: null, days: [], pay: null, payFrequency: null };
  const chosen = chosenEngagement(s);
  const known = chosen ? { engagement: chosen, confirmed: true } : engagementFromFacts(s.facts.workforce);
  if ("ask" in known) throw new Error("roleDraftFor needs a known engagement: ask the Owner first (roleQuestionFor).");
  const contractor = known.engagement === "contractor";
  const confirmed = known.confirmed;
  const kinds = s.facts.categories.length ? s.facts.categories : ["residential"];
  const what = kinds.map((value) => CATEGORY_CHOICES.find((c) => c.value === value)?.label.toLowerCase() ?? value).join(", ");
  const questions = [
    { key: "transport", label: "Do you have reliable transportation to get to each job?", kind: "yes_no" as const, required: true },
    ...(contractor ? [{ key: "supplies", label: "Can you bring your own cleaning supplies and equipment?", kind: "yes_no" as const, required: false }] : []),
    ...(kinds.includes("short_term_rental") ? [{ key: "same_day", label: "Can you work same-day turnovers between guest check-out and check-in?", kind: "yes_no" as const, required: false }] : []),
    ...(kinds.includes("commercial") ? [{ key: "evenings", label: "Can you work evenings after business hours?", kind: "yes_no" as const, required: false }] : []),
  ];
  const days = role.days.map((day) => DAY_WORDS[day]).filter(Boolean);
  // Recorded only when the Owner chose this role's engagement in setup: what they stated, field by field. Openings they
  // didn't state stay unrecorded, so the role can't be opened until they say (lib/recruiter/setup.ts roleBlockers).
  const provenance = chosen
    ? [
        ...(role.title ? [{ field: "title", source: "owner" as const }] : [{ field: "title", source: "suggested" as const, note: "Prepared by setup. Rename it if it isn't right." }]),
        ...(role.openings !== null ? [{ field: "openings", source: "owner" as const, ...(role.openings === 0 ? { note: "No current opening: a pipeline of applicants." } : {}) }] : []),
        { field: "engagement", source: "owner" as const },
        ...(days.length ? [{ field: "requiredAvailability", source: "owner" as const }] : []),
        ...(role.pay ? [{ field: "pay", source: "owner" as const, note: `${role.pay}${role.payFrequency ? `, paid ${role.payFrequency}` : ""}. Not an approved rate until pay is approved for the role.` }] : []),
      ]
    : null;
  return {
    title: role.title ? (ROLE_TITLES[role.title] ?? "Cleaner") : "Cleaner",
    responsibilities: `Clean ${what} for ${s.companyName} to the company's checklist, arrive on time, and report anything unusual at a visit.`,
    location: s.facts.location ?? s.facts.areas ?? "Your service area",
    requiredAvailability: days.length ? `Available ${days.join(", ")}. Tell us the days and hours you can usually work.` : "Tell us the days and hours you can usually work.",
    engagement: contractor ? ("contractor" as const) : ("employee" as const),
    // A pipeline without a current opening is stored as one opening (a role always has at least one); provenance says so.
    openings: role.openings && role.openings > 0 ? role.openings : 1,
    confirmed,
    provenance,
    questions,
    criteria: [
      { key: "experience", label: "Paid cleaning experience", field: "experienceYears", test: { kind: "person_reviews" as const }, fixed: false },
      { key: "availability", label: "Available on the days you need", field: "availableDays", test: { kind: "person_reviews" as const }, fixed: false },
      { key: "transport_ok", label: "Has reliable transportation", field: "q.transport", test: { kind: "is_true" as const }, fixed: false },
    ],
  };
}

/** What a role says, for telling an untouched draft from one a person changed. */
const roleContent = (need: Doc<"hiringNeeds">) => ({ title: need.title, responsibilities: need.responsibilities, location: need.location, requiredAvailability: need.requiredAvailability, engagement: need.engagement, openings: need.openings, status: need.status, questions: need.questions ?? null, criteria: need.criteria ?? null, compensation: need.compensation ?? null, formId: need.formId ?? null, rev: need.rev ?? 0 });

/**
 * The role's own document: a contractor agreement or an offer letter, from the company's approved template when it has
 * one, through the same builder the role list uses (lib/recruiter/onboarding.ts). An edited, reviewed or sent document
 * is never touched. Pay the Owner described in words is left as a decision, never copied into a term.
 */
async function roleDocuments(env: Env): Promise<Result> {
  const { ctx, snapshot: s, now } = env;
  const needId = (s.recruiter.openNeedId ?? s.recruiter.draftNeedId) as Id<"hiringNeeds"> | null;
  const need = needId ? await ctx.db.get(needId) : null;
  if (!need || need.companyId !== env.company._id) {
    const words = roleQuestionFor(s) ?? "Draft the role first: its document is made for exactly that role.";
    return { kind: "blocked", state: "waiting_info", statusLine: "The role's document waits for the role.", blocker: { kind: "information", words, action: { label: "Describe your roles", href: "/app/agents/recruiter/hiring-setup#roles" } }, steps: [step(now, words, "waiting")], outputs: [] };
  }
  const listed = (await roleSetOf(ctx, env.company._id))?.roles.find((row) => row.needId === need._id)?.agreementId ?? null;
  const mine = env.task.outputs.find((o) => o.kind === "role_document")?.ref.id;
  const existing = listed ?? (mine ? ctx.db.normalizeId("agreements", mine) : null);
  const made = await prepareAgreementFor(env.access, need, existing, { ...(s.role?.pay ? { payWords: s.role.pay } : {}), ...(s.role?.payFrequency ? { payFrequency: s.role.payFrequency } : {}) });
  const agreement = made.agreementId ? await ctx.db.get(made.agreementId) : null;
  if (!agreement) {
    const words = made.missing[0] ?? "Choose whether this role is for employees or independent contractors.";
    return { kind: "blocked", state: "waiting_info", statusLine: "The role's document waits for your choice.", blocker: { kind: "information", words, action: { label: "Choose for this role", href: "/app/agents/recruiter/hiring-setup#roles" } }, steps: [step(now, words, "waiting")], outputs: [] };
  }
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: made.words.endsWith(".") ? made.words : `${made.words}.`,
    steps: [step(now, `${made.words}, for the role “${need.title}”.`), ...(made.missing.length ? [step(now, `Left ${plural(made.missing.length, "term")} for you to decide.`, "waiting")] : [])],
    outputs: [{ kind: "role_document", ref: { table: "agreements", id: agreement._id, label: agreement.title, href: `/app/agreements/${agreement._id}` }, state: agreement.workflow, created: existing === null || madeEarlier(env.task, agreement._id), flags: ["A draft: nothing is approved, sent or signed.", ...made.missing.slice(0, 4)] }],
  };
}

async function roleDraft(env: Env): Promise<Result> {
  const { ctx, snapshot: s, now } = env;
  for (const id of [s.recruiter.openNeedId, s.recruiter.draftNeedId]) {
    const need = id ? await ctx.db.get(id as Id<"hiringNeeds">) : null;
    if (need && need.companyId === env.company._id) {
      const content = roleContent(need);
      if (answersChanged(env) && need.status === "draft" && !roleQuestionFor(s) && stillOurs(env.task, need._id, content)) {
        const { provenance, ...draft } = roleDraftFor(s);
        await ctx.db.patch(need._id, { ...checkedNeed(draft), ...(provenance ? { provenance } : {}) });
        await keepMade(env, roleContent((await ctx.db.get(need._id))!));
        return {
          kind: "done",
          state: "ready_for_review",
          statusLine: `Your role “${draft.title}” was updated from your new answers.`,
          steps: [step(now, `Updated the draft role to “${draft.title}”, because you changed your hiring answers and hadn't edited it.`)],
          outputs: [{ kind: "hiring_role", ref: { table: "hiringNeeds", id: need._id, label: `${draft.title}: role and application form`, href: "/app/agents/recruiter/hiring-setup#roles" }, state: "draft, not published", created: true, flags: ["Draft: applicants can't apply and nobody is invited until you open the role.", "Pay is not set."] }],
        };
      }
      const open = need.status === "open";
      const words = open ? "open to applicants" : need.status === "paused" ? "paused, not taking applications" : "draft, not published";
      return {
        kind: "done",
        state: open ? "completed" : "ready_for_review",
        statusLine: open ? `Your open role “${need.title}” already has an application form.` : `Your role “${need.title}” is ready for review.`,
        steps: [step(now, `Found your role “${need.title}” (${words}) and left it exactly as it is.`)],
        outputs: [{ kind: "hiring_role", ref: { table: "hiringNeeds", id: need._id, label: `${need.title}: role and application form`, href: "/app/agents/recruiter/hiring-setup#roles" }, state: words, created: madeEarlier(env.task, need._id), ...(answersChanged(env) ? { flags: ["You changed your hiring answers after this role was edited, so it was kept as you left it. Check it against your new answers."] } : {}) }],
      };
    }
  }
  const ask = roleQuestionFor(s);
  if (ask) {
    return {
      kind: "blocked",
      state: "waiting_info",
      statusLine: "Recruiter needs to know who you're hiring.",
      blocker: { kind: "information", words: ask, action: { label: "Describe your roles", href: "/app/agents/recruiter/hiring-setup#roles" } },
      steps: [step(now, ask, "waiting")],
      outputs: [],
    };
  }
  const { provenance, ...draft } = roleDraftFor(s);
  const needId = await draftNeed(ctx, env.company._id, env.access.member, draft, agentActor("recruiter"));
  // What the Owner stated for this role; without an answer and without confirmed facts, the choice stays open on the role.
  if (provenance) await ctx.db.patch(needId, { provenance });
  else if (!draft.confirmed) await ctx.db.patch(needId, { provenance: UNCONFIRMED_PROVENANCE });
  await notePrepared(ctx, env.company._id, { hiringNeedId: needId });
  await keepMade(env, roleContent((await ctx.db.get(needId))!));
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: "Your application form is ready.",
    steps: [
      step(now, draft.confirmed ? `Drafted the role “${draft.title}” as ${draft.engagement === "contractor" ? "independent contractor" : "employee"} work, from how you said your cleaners work.` : `Drafted the role “${draft.title}”. You haven't said whether it's for employees or contractors, or how many people: choose both on the role before it can open.`),
      step(now, `Built its application form with ${plural(draft.questions.length, "screening question")} and ${plural(draft.criteria.length, "requirement")} a person reviews.`),
      step(now, "Left pay unset: you approve pay for the role yourself.", "info"),
    ],
    outputs: [{ kind: "hiring_role", ref: { table: "hiringNeeds", id: needId, label: `${draft.title}: role and application form`, href: "/app/agents/recruiter/hiring-setup#roles" }, state: "draft, not published", created: true, flags: ["Draft: applicants can't apply and nobody is invited until you open the role.", "Pay is not set."] }],
  };
}

async function applicantReview(env: Env, phase: "start" | "check"): Promise<Result> {
  const { ctx, company, task, now } = env;
  const mailboxes = (
    await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", company._id))
      .take(20)
  ).filter((row) => row.status === "connected" && purposesOf(row).includes("hiring"));
  if (phase === "start") {
    if (!mailboxes.length) {
      return {
        kind: "blocked",
        state: "waiting_connection",
        statusLine: "Waiting for your hiring inbox.",
        blocker: { kind: "connection", words: "I prepared your hiring application. Connect your hiring inbox to identify applicants who should receive it.", action: { label: "Connect your hiring inbox", href: "/app/agents/recruiter/applicants" } },
        steps: [],
        outputs: [],
      };
    }
    if (fromSetup(env) && env.snapshot.recruiter.openNeeds > 0 && actsOnItsOwn(env.snapshot.recruiter.inviteLevel)) {
      return {
        kind: "done",
        state: "completed",
        statusLine: env.snapshot.recruiter.applications ? `${plural(env.snapshot.recruiter.applications, "application")} on file. Recruiter keeps reading your inbox.` : "Recruiter already reads your hiring inbox every 10 minutes.",
        steps: [step(now, "You already allow Recruiter to invite applicants on its own, so its routine reads the inbox; setup invited nobody.", "info")],
        outputs: env.snapshot.recruiter.applications ? [{ kind: "applicants", ref: { table: "companies", id: company._id, label: "Applicants on file", href: "/app/agents/recruiter/applicants" }, state: "filed", created: false, count: env.snapshot.recruiter.applications }] : [],
      };
    }
    for (const mailbox of mailboxes) await ctx.scheduler.runAfter(0, internal.recruiterInbox.sync, { connectionId: mailbox._id });
    return {
      kind: "watch",
      statusLine: "Reading your hiring inbox.",
      steps: [step(now, `Asked Recruiter to read ${mailboxes.length === 1 ? mailboxes[0].address : plural(mailboxes.length, "hiring inbox", "hiring inboxes")} now.`)],
      outputs: [],
      watching: { kind: "inbox", keys: mailboxes.map((row) => `${row._id}@${row.lastSyncAt ?? 0}`), until: now + 10 * MINUTE },
      checkAfterMs: 20_000,
    };
  }
  const keys = task.watching?.keys ?? [];
  let finished = 0;
  const problems: string[] = [];
  for (const key of keys) {
    const [id, since] = key.split("@");
    const row = await ctx.db.get(id as Id<"mailboxConnections">);
    if (!row || row.companyId !== company._id) continue;
    if ((row.lastSyncAt ?? 0) > Number(since)) finished += 1;
    else if (row.status !== "connected") problems.push(`${row.address} stopped working.`);
  }
  if (finished + problems.length < keys.length && now < (task.watching?.until ?? 0)) {
    return { kind: "watch", statusLine: "Reading your hiring inbox.", steps: [], outputs: task.outputs, watching: task.watching!, checkAfterMs: 30_000 };
  }
  const applications = await ctx.db
    .query("applications")
    .withIndex("by_company_stage", (q) => q.eq("companyId", company._id))
    .take(500);
  const fresh = applications.filter((row) => row._creationTime >= task.createdAt);
  const openNeeds = await ctx.db
    .query("hiringNeeds")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "open"))
    .take(1);
  const steps: Step[] = [step(now, finished ? "Read your hiring inbox." : "Your hiring inbox did not finish reading in time; Recruiter's routine check continues.", finished ? "done" : "info")];
  for (const problem of problems) steps.push(step(now, problem, "failed"));
  if (!fresh.length) {
    steps.push(step(now, finished ? "No new applications were in the inbox. Recruiter keeps checking every 10 minutes." : "No applications have been filed yet. Recruiter keeps reading your inbox every 10 minutes.", "info"));
    return { kind: "done", state: "completed", statusLine: finished ? "No new applicants yet. Recruiter keeps checking your inbox." : "Your hiring inbox is still being read. Recruiter keeps checking it.", steps, outputs: [] };
  }
  steps.push(step(now, `Filed ${plural(fresh.length, "application")} from the people who applied.`));
  if (!openNeeds.length) steps.push(step(now, "Nobody was invited: no role is open yet.", "info"));
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: `${plural(fresh.length, "applicant")} filed from your hiring inbox.`,
    steps,
    outputs: [{ kind: "applicants", ref: { table: "applications", id: fresh[0]._id, label: `${plural(fresh.length, "new applicant")}`, href: "/app/agents/recruiter/applicants" }, state: "filed", created: true, count: fresh.length }],
  };
}

// ── Dispatch ────────────────────────────────────────────────────────────────────────────────────────

const COVER_GROUP: Record<CoverState, "covered" | "offered" | "decision" | "gap" | "skip"> = {
  covered: "covered",
  underway: "skip",
  gone: "skip",
  held: "skip",
  closed: "skip",
  offer_out: "offered",
  offered: "offered",
  awaiting_decision: "decision",
  proposed: "decision",
  with_person: "decision",
  off: "gap",
  no_candidate: "gap",
  too_late: "gap",
  paused: "gap",
  too_early: "skip",
};

/** Setup's coverage review: what is uncovered, read from the schedule. It offers no visit and assigns nobody. */
function coverageReport(env: Env): Result {
  const d = env.snapshot.dispatch;
  const covered = d.upcomingJobs - d.uncoveredJobs;
  const steps: Step[] = [step(env.now, `Checked coverage for ${plural(d.upcomingJobs, "upcoming visit")}: ${covered} already ${covered === 1 ? "has" : "have"} every cleaner needed.`)];
  if (d.uncoveredJobs) steps.push(step(env.now, "Offered no visit to anyone: open Dispatch to choose who covers each one.", "info"));
  if (d.uncoveredJobs && !d.readyCleaners) steps.push(step(env.now, "No cleaner is marked ready for work yet, so there is nobody to offer them to.", "waiting"));
  return {
    kind: "done",
    state: d.uncoveredJobs ? "ready_for_review" : "completed",
    statusLine: d.uncoveredJobs ? `${plural(d.uncoveredJobs, "upcoming visit")} ${d.uncoveredJobs === 1 ? "needs" : "need"} a cleaner.` : "Every upcoming visit is covered.",
    steps,
    outputs: [{ kind: "coverage_plan", ref: { table: "jobs", id: d.uncoveredJobIds[0] ?? "schedule", label: "Coverage for the next two weeks", href: "/app/schedule" }, state: d.uncoveredJobs ? `${d.uncoveredJobs} need coverage` : "covered", created: false, count: d.uncoveredJobs }],
  };
}

async function coverageReview(env: Env): Promise<Result> {
  if (fromSetup(env)) return coverageReport(env);
  const { ctx, now } = env;
  const ids = env.snapshot.dispatch.uncoveredJobIds.slice(0, BATCH_LIMIT.jobs);
  const groups: Record<"covered" | "offered" | "decision" | "gap" | "skip", Id<"jobs">[]> = { covered: [], offered: [], decision: [], gap: [], skip: [] };
  for (const id of ids) groups[COVER_GROUP[await coverJob(ctx, id as Id<"jobs">)]].push(id as Id<"jobs">);
  const covered = env.snapshot.dispatch.upcomingJobs - env.snapshot.dispatch.uncoveredJobs;
  const steps: Step[] = [step(now, `Checked coverage for ${plural(env.snapshot.dispatch.upcomingJobs, "upcoming visit")}: ${covered} already had every cleaner they need.`)];
  if (groups.offered.length) steps.push(step(now, `Offered ${plural(groups.offered.length, "visit")} to eligible cleaners, as your permissions allow.`));
  if (groups.decision.length) steps.push(step(now, `Prepared ${plural(groups.decision.length, "offer")} for your approval.`));
  if (groups.gap.length) steps.push(step(now, `${plural(groups.gap.length, "visit")} still ${groups.gap.length === 1 ? "has" : "have"} no cleaner Dispatch can offer.`, "waiting"));
  if (env.snapshot.dispatch.uncoveredJobs > ids.length) steps.push(step(now, `Dispatch's routine check works the other ${env.snapshot.dispatch.uncoveredJobs - ids.length}.`, "info"));
  const needs = groups.gap.length + groups.decision.length;
  const outputs: Output[] = [{ kind: "coverage_plan", ref: { table: "jobs", id: ids[0] ?? env.snapshot.dispatch.uncoveredJobIds[0] ?? "schedule", label: "Coverage for the next two weeks", href: "/app/schedule" }, state: needs ? `${needs} need coverage` : "covered or offered", created: true, count: needs }];
  return {
    kind: "done",
    state: needs ? "ready_for_review" : "completed",
    statusLine: needs
      ? `${plural(needs, "upcoming job")} ${needs === 1 ? "needs" : "need"} coverage.`
      : !ids.length
        ? "Every upcoming visit is covered."
        : groups.offered.length === ids.length
          ? "Every uncovered visit now has an offer out."
          : groups.offered.length
            ? `${plural(groups.offered.length, "visit")} now ${groups.offered.length === 1 ? "has" : "have"} an offer out. The rest are covered or already with a person.`
            : "Dispatch checked your upcoming visits. The uncovered ones are already covered or with a person.",
    steps,
    outputs,
  };
}

/** One open item in an agent's own queue per real gap. An item still open from before is reused. */
async function gapTask(env: Env, agent: Agent, key: string, title: string, nextAction: string, completion: string): Promise<Output> {
  const existing = await liveTaskByKey(env.ctx, env.company._id, key);
  const taskId = existing?._id ?? (await openTask(env.ctx, { companyId: env.company._id, agent, title, nextAction, dueAt: env.now + 3 * DAY, completionCondition: completion, key, actor: agentActor(agent) }));
  return { kind: "checklist_item", ref: { table: "tasks", id: taskId, label: title, href: `/app/agents/${agent}?open=task:${taskId}` }, state: "open", created: !existing };
}

/**
 * A gap found earlier and since fixed: its item is closed, rather than left open and overdue in the agent's queue
 * (platform review P1-008: nothing ever closed these items).
 */
async function closeGap(env: Env, key: string, outcome: string) {
  const task = await liveTaskByKey(env.ctx, env.company._id, key);
  if (task && task.status !== "done" && task.status !== "cancelled") await setTaskState(env.ctx, task, "done", { outcome, closedAt: env.now, withPersonSince: null }, { kind: "system" });
}

async function readiness(env: Env): Promise<Result> {
  const s = env.snapshot;
  const outputs: Output[] = [];
  if (s.dispatch.readyCleaners > 0) await closeGap(env, "activation.ready:cleaners", "A cleaner is ready for work.");
  if (s.dispatch.cleanersWithoutAvailability === 0) await closeGap(env, "activation.ready:availability", "Every ready cleaner has weekly availability.");
  if (s.dispatch.canText) await closeGap(env, "activation.ready:texting", "Texting is ready to send job offers.");
  if (s.dispatch.readyCleaners === 0) outputs.push(await gapTask(env, "dispatch", "activation.ready:cleaners", "Add cleaners who are ready for work", "Add your cleaners and mark the ones ready for assignments.", "At least one cleaner is ready for work."));
  if (s.dispatch.cleanersWithoutAvailability > 0) outputs.push(await gapTask(env, "dispatch", "activation.ready:availability", `Set weekly availability for ${plural(s.dispatch.cleanersWithoutAvailability, "cleaner")}`, "Confirm the days and hours each ready cleaner can work.", "Every ready cleaner has weekly availability."));
  if (!s.dispatch.canText) outputs.push(await gapTask(env, "dispatch", "activation.ready:texting", "Set up texting so job offers reach cleaners", "Finish the texting number and registration in Settings › Compliance.", "Texting is ready to send job offers."));
  if (!outputs.length) {
    return { kind: "done", state: "completed", statusLine: "Dispatch has what it needs to offer work.", steps: [step(env.now, `Checked: ${plural(s.dispatch.readyCleaners, "ready cleaner")}, each with availability, and texting is set up.`)], outputs: [] };
  }
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: `Your coverage-readiness checklist has ${plural(outputs.length, "item")}.`,
    steps: [step(env.now, `Found ${plural(outputs.length, "gap")} that stop Dispatch from offering work, and put each in Dispatch's queue.`)],
    outputs,
  };
}

// ── Retention ───────────────────────────────────────────────────────────────────────────────────────

const PLAN_HREF = "/app/agents/retention/playbook#follow-up-plan";

async function followUpPlan(env: Env): Promise<Result> {
  const { ctx, snapshot: s, now } = env;
  const r = recurringOf(s);
  const company = (await ctx.db.get(env.company._id))!;
  const before = company.retention?.followUpPlan;
  const key = inputsKeyOf("retention.follow_up_plan", s);
  const cadence = r.cadence ? CADENCE_WORDS[r.cadence] : null;
  const counted = r.oneTimeCustomers ? `${plural(r.oneTimeCustomers, "customer")} on record had a visit in the last 90 days and ${r.oneTimeCustomers === 1 ? "has" : "have"} no recurring plan.` : "No past customers without a recurring plan are on record yet, so it lists nobody. Import customers and their visits to see who it covers.";
  const flags = (created: boolean) => [counted, ...(r.lapseDays === null && created ? ["60 days is a starting point: confirm it."] : []), "A private draft: nothing is sent, and Retention prepares no offers from it until you turn that on."];
  const output = (state: string, created: boolean, extra: string[] = []): Output => ({ kind: "follow_up_plan", ref: { table: "companies", id: company._id, label: "Customer follow-up plan", href: PLAN_HREF }, state, created, count: r.oneTimeCustomers, flags: [...extra, ...flags(created)] });
  if (before && (before.editedAt !== undefined || before.reviewedAt !== undefined || before.inputsKey === key)) {
    const theirs = before.editedAt !== undefined || before.reviewedAt !== undefined;
    const differs = before.inputsKey !== key;
    return {
      kind: "done",
      state: before.reviewedAt !== undefined && !differs ? "completed" : "ready_for_review",
      statusLine: before.reviewedAt !== undefined && !differs ? "Your follow-up plan is reviewed." : "Your follow-up plan is ready for review.",
      steps: [step(now, theirs ? "Found your follow-up plan and left it exactly as you made it." : "Your follow-up plan already matches your answers.")],
      outputs: [output(before.reviewedAt !== undefined ? "reviewed" : "draft", madeEarlier(env.task, company._id), differs ? [`Your answers changed since you edited it${cadence ? `: you now want customers back ${cadence}` : ""}. It was kept as you left it.`] : [])],
    };
  }
  const plan = draftPlan({ company: company.name, cadence: r.cadence, lapseDays: r.lapseDays, channels: r.channels, eligible: r.oneTimeCustomers, inputsKey: key, now, before });
  await ctx.db.patch(company._id, { retention: { ...(company.retention ?? {}), followUpPlan: plan } });
  await recordEvent(ctx, { companyId: company._id, type: before ? "retention.follow_up_plan_updated" : "retention.follow_up_plan_drafted", actor: agentActor("retention"), subject: { table: "companies", id: company._id }, data: { cadence: plan.cadence ?? "none", eligible: plan.eligible } });
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: before ? "Your follow-up plan was updated from your new answers." : "Your follow-up plan is ready for review.",
    steps: [step(now, `${before ? "Updated" : "Drafted"} a plan and message for ${cadence ? `customers who could come back ${cadence}` : "bringing past customers back"}, after ${plan.lapseDays} days without a visit.`), step(now, counted, "info")],
    outputs: [output("draft", true)],
  };
}

async function retentionReview(env: Env, phase: "start" | "check"): Promise<Result> {
  const { ctx, company, task, now } = env;
  const key = `activation:${env.activation._id}`;
  if (phase === "start") {
    await enqueueRetentionRun(ctx, { companyId: company._id, kind: "reconcile", key });
    return { kind: "watch", statusLine: "Reviewing completed services and recurring plans.", steps: [step(now, "Asked Retention to reconcile your visits, plans, billing and agreements.")], outputs: [], watching: { kind: "retention_runs", keys: [key], until: now + 15 * MINUTE }, checkAfterMs: 15_000 };
  }
  const run = await ctx.db
    .query("retentionRuns")
    .withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", key))
    .first();
  if (run && (run.status === "queued" || run.status === "running") && now < (task.watching?.until ?? 0)) {
    return { kind: "watch", statusLine: "Reviewing completed services and recurring plans.", steps: [], outputs: task.outputs, watching: task.watching!, checkAfterMs: 20_000 };
  }
  const signals = await ctx.db
    .query("retentionSignals")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "open"))
    .take(200);
  const attention = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "needs_attention"))
    .take(200);
  // Only a run that finished reconciled anything. A run still waiting (Retention paused after the start), replaced by
  // Retention's own routine run, or missing, is said as such: the routine check does the reconciling.
  const reconciled = run?.status === "done";
  const steps: Step[] = [
    reconciled
      ? step(now, "Reconciled your visits, plans, billing and agreements.")
      : run?.status === "failed"
        ? step(now, "Retention could not finish reconciling; its routine check tries again.", "failed")
        : step(now, "Retention has not finished reconciling yet; its routine check continues.", "info"),
  ];
  if (!signals.length && !attention.length) {
    steps.push(step(now, reconciled ? "Nothing needs follow-through right now." : "Nothing is waiting on you so far.", "info"));
    return { kind: "done", state: "completed", statusLine: reconciled ? "Retention found nothing that needs follow-through right now." : "Retention is still checking your completed visits and plans.", steps, outputs: [] };
  }
  if (signals.length) steps.push(step(now, `Found ${plural(signals.length, "signal")} worth a look.`));
  if (attention.length) steps.push(step(now, `${plural(attention.length, "customer case")} ${attention.length === 1 ? "needs" : "need"} your decision.`, "waiting"));
  const first = attention[0] ?? null;
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: attention.length ? `${plural(attention.length, "customer case")} ${attention.length === 1 ? "needs" : "need"} your decision.` : `${plural(signals.length, "retention signal")} ready to review.`,
    steps,
    outputs: [
      {
        kind: "retention_cases",
        ref: first ? { table: "retentionCases", id: first._id, label: first.title, href: `/app/agents/retention/needs-attention?case=${first._id}` } : { table: "retentionSignals", id: signals[0]._id, label: `${plural(signals.length, "signal")} to review`, href: "/app/agents/retention" },
        state: first ? "needs your decision" : "open",
        created: true,
        count: attention.length || signals.length,
      },
    ],
  };
}

async function careSetup(env: Env): Promise<Result> {
  const s = env.snapshot;
  const outputs: Output[] = [];
  if (s.retention.guaranteeWritten) await closeGap(env, "activation.care:guarantee", "The guarantee is written in the Retention Playbook.");
  if (s.retention.reviewLink) await closeGap(env, "activation.care:review_link", "A review link is set in the Retention Playbook.");
  if (!s.retention.guaranteeWritten) outputs.push(await gapTask(env, "retention", "activation.care:guarantee", "Write your service guarantee in your own words", "Add the guarantee Retention may offer when a visit falls short, in the Retention Playbook.", "The guarantee is written in the Retention Playbook."));
  if (!s.retention.reviewLink) outputs.push(await gapTask(env, "retention", "activation.care:review_link", "Add the link where customers leave reviews", "Add your review link in the Retention Playbook, so every customer's feedback invitation can point to it.", "A review link is set in the Retention Playbook."));
  const feedback: Output = {
    kind: "feedback_request",
    ref: { table: "companies", id: env.company._id, label: "Feedback request after a customer's first visit", href: "/app/agents/retention/playbook" },
    state: s.retention.feedbackAfterFirst ? "on" : "off",
    created: false,
    flags: [`Sent only after a completed visit; Retention ${s.retention.feedbackLevel === "propose" ? "asks you first" : s.retention.feedbackLevel === "off" ? "is not allowed to send it" : "may send it under your permissions"}.`],
  };
  const steps: Step[] = [step(env.now, `Checked your feedback request: it is ${s.retention.feedbackAfterFirst ? "on" : "off"} after a customer's first visit.`)];
  if (outputs.length) steps.push(step(env.now, `Put ${plural(outputs.length, "missing piece")} of your recovery workflow in Retention's queue.`));
  return {
    kind: "done",
    state: outputs.length ? "ready_for_review" : "completed",
    statusLine: outputs.length ? `Your feedback and recovery checklist has ${plural(outputs.length, "item")}.` : "Your feedback form and recovery workflow are ready.",
    steps,
    outputs: [feedback, ...outputs],
  };
}

// ── The four workspace agents ───────────────────────────────────────────────────────────────────────
// Each first draft is made by the agent's own builder, in its own workspace, from templates and the Owner's setup
// answers. Each finds what is already there first and leaves it exactly as it is, so a second batch makes nothing twice.

/** Setup's "where would you share it" choices are all unpaid channels: a first brief never carries ad spend. */
const UNPAID_SHARING = ["email", "social", "google_business", "print"];

const campaignContent = async (ctx: MutationCtx, row: Doc<"marketingCampaigns">) => {
  const version = row.currentVersionId ? await ctx.db.get(row.currentVersionId) : null;
  return { name: row.name, goal: row.goal ?? null, serviceKind: row.serviceKind ?? null, channel: row.channel ?? null, state: row.state, number: version?.number ?? null, revision: version?.revision ?? null, stages: version?.stages ?? null };
};

async function campaignDraft(env: Env): Promise<Result> {
  const { ctx, now } = env;
  const w = workspacesOf(env.snapshot).marketing;
  const existing = (
    await ctx.db
      .query("marketingCampaigns")
      .withIndex("by_company_updated", (q) => q.eq("companyId", env.company._id))
      .order("desc")
      .take(50)
  ).find((row) => row.state !== "archived" && row.external === undefined); // A campaign only followed from the ad account isn't a brief.
  const refresh = existing && answersChanged(env) && stillOurs(env.task, existing._id, await campaignContent(ctx, existing)) ? existing : null;
  if (existing && !refresh) {
    return {
      kind: "done",
      state: "ready_for_review",
      statusLine: `Your campaign “${existing.name}” is in Marketing.`,
      steps: [step(now, `Found your campaign “${existing.name}” and left it exactly as it is.`)],
      outputs: [{ kind: "campaign_draft", ref: { table: "marketingCampaigns", id: existing._id, label: existing.name, href: `/app/agents/marketing/campaigns/${existing._id}` }, state: existing.state, created: madeEarlier(env.task, existing._id), ...(answersChanged(env) ? { flags: [`You changed what to promote after this campaign was edited, so it was kept as you left it.${w.offer ? ` Your answer now is “${w.offer}”.` : ""}`] } : {}) }],
    };
  }
  const categories = env.snapshot.facts.categories;
  const serviceKind = categories.length && categories.every((c) => c === "commercial") ? ("commercial" as const) : categories.length && categories.every((c) => c === "short_term_rental") ? ("short_term_rental" as const) : undefined;
  const organic = w.channels.some((c) => UNPAID_SHARING.includes(c));
  const name = w.offer ? `Promote ${w.offer}` : undefined;
  // An untouched brief from older answers is set aside for a new one: archived, never deleted.
  if (refresh) await ctx.db.patch(refresh._id, { state: "archived", updatedAt: now });
  const campaignId = await createCampaignFor(env.access, { name, ...(w.offer ? { goal: "promote_service" as const } : {}), ...(serviceKind ? { serviceKind } : {}), ...(organic ? { channel: "organic" as const } : {}) });
  const made = await ctx.db.get(campaignId);
  if (made) await keepMade(env, await campaignContent(ctx, made));
  const label = made?.name ?? name ?? "Campaign draft";
  const steps = [step(now, refresh ? `Replaced the untouched brief “${refresh.name}” with “${label}”, because you changed your answers. The old one is in Marketing's archive.` : `Started the draft campaign “${label}” in Marketing from your service areas and services.`)];
  if (organic) steps.push(step(now, "Set it to unpaid sharing, as you chose in setup. It carries no ad budget."));
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: "Your campaign brief is ready for review.",
    steps,
    outputs: [
      {
        kind: "campaign_draft",
        ref: { table: "marketingCampaigns", id: campaignId, label, href: `/app/agents/marketing/campaigns/${campaignId}` },
        state: "draft",
        created: true,
        flags: ["Goal, audience and tracking come from your records. The copy isn't written yet: ask Marketing for it when you're ready.", "Nothing is launched, posted or spent until you approve and launch it.", "Already advertising on Facebook or Instagram? Keep those campaigns: connect the ad account in Marketing, under Results › Ad accounts."],
      },
    ],
  };
}

/** Setup's commercial choices, as Prospector's own segments. */
const SEGMENTS_FOR: Record<string, Segment[]> = {
  offices: ["office"],
  medical: ["medical", "dental"],
  property_managers: ["property_management"],
  schools: ["education", "childcare"],
  retail: ["retail", "restaurant"],
  gyms: ["fitness"],
};

const strategyContent = (row: Doc<"prospectorSettings">) => ({ status: row.status, mode: row.mode, targets: row.targets, customSegments: row.customSegments, roles: row.roles, serviceIds: row.serviceIds, claims: row.claims, excluded: row.excludedPostalCodes, limits: row.limits, senderName: row.senderName ?? null, postalAddress: row.postalAddress ?? null, sources: row.sources });

async function strategyDraft(env: Env): Promise<Result> {
  const { ctx, now } = env;
  const href = "/app/agents/prospector/strategy";
  const existing = await ctx.db
    .query("prospectorSettings")
    .withIndex("by_company", (q) => q.eq("companyId", env.company._id))
    .first();
  const chosen = [...new Set(workspacesOf(env.snapshot).prospector.segments.flatMap((value) => SEGMENTS_FOR[value] ?? []))];
  if (existing && chosen.length && answersChanged(env) && existing.status === "draft" && stillOurs(env.task, existing._id, strategyContent(existing))) {
    await ctx.db.patch(existing._id, { targets: chosen, prefilled: existing.prefilled.filter((field) => field !== "targets"), updatedAt: now });
    await keepMade(env, strategyContent((await ctx.db.get(existing._id))!));
    return {
      kind: "done",
      state: "ready_for_review",
      statusLine: "Your Prospector strategy was updated from your new answers.",
      steps: [step(now, `Changed the kinds of business to ${chosen.map((t) => SEGMENT_DEFS[t].label).join(", ")}, because you changed your answers and hadn't edited the draft.`)],
      outputs: [{ ...env.task.outputs[0], state: "draft", created: true }],
    };
  }
  if (existing) {
    const active = existing.status === "active";
    return {
      kind: "done",
      state: active ? "completed" : "ready_for_review",
      statusLine: active ? "Prospector is already working from the strategy you confirmed." : "Your Prospector strategy is ready for you to confirm.",
      steps: [step(now, active ? "Found the strategy you confirmed and left it exactly as it is." : "Found your draft strategy and left it exactly as it is.")],
      outputs: [{ kind: "strategy_draft", ref: { table: "prospectorSettings", id: existing._id, label: "Prospector targeting strategy", href }, state: active ? "confirmed" : "draft", created: madeEarlier(env.task, existing._id), ...(answersChanged(env) ? { flags: ["You changed which businesses you want after this strategy was edited, so it was kept as you left it."] } : {}) }],
    };
  }
  const row = await prospectorDraftRow(ctx, env.company, now);
  const stated = chosen;
  const id = await ctx.db.insert("prospectorSettings", stated.length ? { ...row, targets: stated, prefilled: row.prefilled.filter((field) => field !== "targets") } : row);
  await keepMade(env, strategyContent((await ctx.db.get(id))!));
  await recordEvent(ctx, { companyId: env.company._id, type: "prospector.onboarding_started", actor: agentActor("prospector"), subject: { table: "prospectorSettings", id }, data: { via: "activation" } });
  const targets = stated.length ? stated : row.targets;
  const flags = ["A draft only: Prospector researches no business and sends nothing until you confirm this strategy and approve its first email."];
  if (!row.serviceIds.length) flags.push("No published commercial service yet, so Prospector has nothing it may offer. Publish one in Services first.");
  if (!row.postalAddress) flags.push("Every prospecting email must carry your postal address. Add it before you confirm.");
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: "Your Prospector strategy is ready for you to confirm.",
    steps: [
      step(now, targets.length ? `Drafted a strategy for ${plural(targets.length, "kind")} of business: ${targets.map((t) => (t in SEGMENT_DEFS ? SEGMENT_DEFS[t as Segment].label : t)).join(", ")}.` : "Drafted a strategy. Choose the kinds of business to approach in Prospector."),
      step(now, stated.length ? "Used the kinds of business you chose in setup." : "Suggested the kinds of business from your published commercial services."),
    ],
    outputs: [{ kind: "strategy_draft", ref: { table: "prospectorSettings", id, label: "Prospector targeting strategy", href }, state: "draft", created: true, flags }],
  };
}

const ESCALATE_WORDS: Record<string, string> = { complaints: "complaints about a clean", refunds: "refund or credit requests", damage: "damage reports", cancellations: "cancellations" };

async function playbookCheck(env: Env): Promise<Result> {
  const w = workspacesOf(env.snapshot).care;
  const outputs: Output[] = [];
  const policyKey = "activation.care:change_policy";
  const contactKey = "activation.care:escalation_contact";
  if (w.changePolicy) await closeGap(env, policyKey, "A change and cancellation notice is set in Care's Playbook.");
  else outputs.push(await gapTask(env, "customer-care", policyKey, "Set your change and cancellation notice", "Say how much notice a customer gives to change or skip a visit, and any late-change fee, in Care's Playbook. Care quotes only what you set.", "A change and cancellation notice is set in Care's Playbook."));
  if (w.escalationContacts > 0) await closeGap(env, contactKey, "Care knows who to bring in.");
  else outputs.push(await gapTask(env, "customer-care", contactKey, "Choose who Care brings in", "Pick the people Care hands a request to when only a person can decide, in Care's Playbook.", "Care knows who to bring in."));
  const asked = w.escalate.map((value) => ESCALATE_WORDS[value]).filter(Boolean);
  const playbook: Output = {
    kind: "care_playbook",
    ref: { table: "companies", id: env.company._id, label: "Care's Playbook", href: "/app/agents/customer-care/care-setup" },
    state: w.playbookSaved ? "saved" : "defaults",
    created: false,
    flags: [...(asked.length ? [`You asked for ${asked.join(", ")} to come to you. Check Care's Playbook brings them to you.`] : []), "No refund or credit is ever made automatically."],
  };
  const steps: Step[] = [step(env.now, w.playbookSaved ? "Checked Care's Playbook as you saved it." : "Checked Care's Playbook: it still has Selestial's defaults.")];
  if (outputs.length) steps.push(step(env.now, `Put ${plural(outputs.length, "policy", "policies")} only you can decide in Care's queue.`));
  return {
    kind: "done",
    state: outputs.length ? "ready_for_review" : "completed",
    statusLine: outputs.length ? `Care's Playbook needs ${plural(outputs.length, "decision")} from you.` : "Care's Playbook has what it needs.",
    steps,
    outputs: [playbook, ...outputs],
  };
}

/** The starting template that fits who they clean for. A mix starts from the residential one, and says so. */
function standardTemplateFor(categories: string[]): StandardTemplate {
  if (categories.length && categories.every((c) => c === "commercial" || c === "post_construction")) return "commercial";
  if (categories.length && categories.every((c) => c === "short_term_rental")) return "str_turnover";
  return "residential_recurring";
}

/** Photos are asked for only when the Owner chose them in setup: otherwise a photo requirement is advisory, or left out. */
export function withEvidenceChoice(requirements: Requirement[], evidence: string | null): Requirement[] {
  const photo = (r: Requirement) => r.kind === "required_evidence" && r.evidence?.photoKind !== undefined;
  if (evidence === "checklist_photos") return requirements;
  if (evidence === "checklist") return requirements.filter((r) => !photo(r));
  return requirements.map((r) => (photo(r) ? { ...r, level: "advisory" as const } : r));
}

const standardContent = (row: Doc<"qualityStandards">) => ({ status: row.status, name: row.name, template: row.template ?? null, requirements: row.requirements, remedy: row.remedy ?? null });

async function standardDraft(env: Env): Promise<Result> {
  const { ctx, now } = env;
  const href = "/app/agents/quality/standards";
  let existing: Doc<"qualityStandards"> | null = null;
  for (const status of ["published", "draft"] as const) {
    const row = await ctx.db
      .query("qualityStandards")
      .withIndex("by_company_status", (q) => q.eq("companyId", env.company._id).eq("status", status))
      .order("desc")
      .first();
    if (row && (!existing || row.updatedAt > existing.updatedAt)) existing = row;
  }
  const refresh = existing && existing.status === "draft" && answersChanged(env) && stillOurs(env.task, existing._id, standardContent(existing)) ? existing : null;
  if (existing && !refresh) {
    return {
      kind: "done",
      state: existing.status === "published" ? "completed" : "ready_for_review",
      statusLine: existing.status === "published" ? `Quality checks visits against “${existing.name}”.` : `Your standard “${existing.name}” is ready for review.`,
      steps: [step(now, `Found your standard “${existing.name}” and left it exactly as it is.`)],
      outputs: [{ kind: "quality_standard", ref: { table: "qualityStandards", id: existing._id, label: existing.name, href }, state: existing.status, created: madeEarlier(env.task, existing._id), ...(answersChanged(env) && existing.status === "draft" ? { flags: ["You changed what a cleaner should show after this standard was edited, so it was kept as you left it."] } : {}) }],
    };
  }
  const categories = env.snapshot.facts.categories;
  const template = standardTemplateFor(categories);
  const evidence = workspacesOf(env.snapshot).quality.evidence;
  const key = standardKey("company");
  const versions = await versionsOf(ctx, env.company._id, key);
  const requirements = checkedRequirements(withEvidenceChoice(STANDARD_TEMPLATES[template].requirements, evidence), "company");
  const name = "Company standard";
  if (refresh) await ctx.db.patch(refresh._id, { template, requirements, updatedAt: now });
  const id = refresh?._id ?? (await ctx.db.insert("qualityStandards", { companyId: env.company._id, level: "company", key, version: (versions[0]?.version ?? 0) + 1, status: "draft", name, template, requirements, createdBy: agentActor("quality"), createdAt: now, updatedAt: now }));
  await keepMade(env, standardContent((await ctx.db.get(id))!));
  await recordEvent(ctx, { companyId: env.company._id, type: "quality_standard.drafted", actor: agentActor("quality"), subject: { table: "qualityStandards", id }, data: { level: "company", via: "activation" } });
  const flags = ["A draft: no visit is reviewed against it until you publish it."];
  if (template === "residential_recurring" && categories.some((c) => c === "commercial")) flags.push("You also clean commercial sites: add a Commercial standard for those services in Quality, from its template.");
  if (evidence !== "checklist_photos") flags.push(evidence === "checklist" ? "No photos are required, as you chose." : "Photos are suggested, not required, until you choose otherwise.");
  return {
    kind: "done",
    state: "ready_for_review",
    statusLine: refresh ? "Your quality standard was updated from your new answers." : "Your quality standard is ready for review.",
    steps: [step(now, `Started from the “${TEMPLATE_WORDS[template]}” template because of who you clean for.`), step(now, `Drafted “${name}” in Quality with ${plural(requirements.length, "requirement")}. It is not published.`)],
    outputs: [{ kind: "quality_standard", ref: { table: "qualityStandards", id, label: name, href }, state: "draft", created: true, flags }],
  };
}

/** Runs one step of a task. "check" is called again for tasks waiting on an agent's own workflow. */
export async function runStep(env: Env, phase: "start" | "check"): Promise<Result> {
  switch (env.task.template as TemplateId) {
    case "sales.service_draft":
      return serviceDraft(env);
    case "sales.booking_page":
      return bookingPage(env);
    case "sales.agreement_draft":
      return agreementDraft(env);
    case "sales.faq_answers":
      return faqAnswers(env);
    case "sales.inquiry_follow_through":
      return inquiryFollowThrough(env, phase);
    case "recruiter.role_draft":
      return roleDraft(env);
    case "recruiter.role_documents":
      return roleDocuments(env);
    case "recruiter.applicant_review":
      return applicantReview(env, phase);
    case "dispatch.coverage_review":
      return coverageReview(env);
    case "dispatch.readiness":
      return readiness(env);
    case "retention.follow_up_plan":
      return followUpPlan(env);
    case "retention.review":
      return retentionReview(env, phase);
    case "retention.care_setup":
      return careSetup(env);
    case "marketing.campaign_draft":
      return campaignDraft(env);
    case "prospector.strategy_draft":
      return strategyDraft(env);
    case "care.playbook_check":
      return playbookCheck(env);
    case "quality.standard_draft":
      return standardDraft(env);
  }
}
