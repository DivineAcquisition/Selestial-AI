/**
 * Shared work that follows an existing workflow (docs/agents/collaboration.md, "Following a workflow"). The workflow keeps
 * its records, its permissions and the customer's one conversation; this keeps the account the agents share about it:
 *
 *   A staffing need       Dispatch's shortage and Recruiter's assessment, worked out again when someone becomes ready
 *                         (intelligence/situations.ts, handoffs.ts). It closes when the days fit, whoever filled them.
 *   A service recovery    what Quality found, what Care was told and promised, where Retention's case stands and, only when
 *                         a visit is booked for it, what Dispatch needs (lib/retention, lib/clientCare, lib/quality).
 *
 * Every line is written from a record when the workflow makes the change, said once, and labelled with what it rests on.
 * None of it calls a model, starts work, sends a message or opens a second thread with the customer.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { observeCapacity } from "../../intelligence/situations";
import { dayWords, HORIZON_DAYS } from "../../intelligence/capacity";
import { jobChecklist, jobEvidence } from "../../lib/checklist/records";
import { openConcernsFor } from "../../lib/retention/concerns";
import { clock, dayName } from "../../lib/time";
import { setTaskState } from "../../lib/taskState";
import type { Agent } from "../../lib/statuses";
import type { Evidence, Holder, Ref } from "./schema";
import { collaborationOn } from "./settings";
import { addMessage, agentSpeaker, insertRequest, linkRecords, nameOf, openConversation, openRequest, patchRequest, refresh, requestByKey, requestsOf, SYSTEM, type Conversation } from "./store";
import { cancelSubscription, subscribe } from "./subscriptions";

type Ctx = QueryCtx | MutationCtx;

export async function conversationByKey(ctx: Ctx, companyId: Id<"companies">, key: string): Promise<Conversation | null> {
  return ctx.db
    .query("agentConversations")
    .withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", key))
    .order("desc")
    .first();
}

// ── Handoffs ─────────────────────────────────────────────────────────────────────────────────────

const minutesToHours = (minutes: number) => Math.round((minutes / 60) * 10) / 10;

/** The hours short over the days ahead: per day the worst of the team, an area and a skill, so one gap counts once. */
export function shortHours(capacity: NonNullable<Doc<"situations">["capacity"]>): { hours: number; days: { day: string; hours: number }[] } {
  const worst = new Map<string, number>();
  for (const row of [...capacity.days, ...(capacity.areas ?? []), ...(capacity.skills ?? [])]) if (row.shortMinutes > 0) worst.set(row.day, Math.max(worst.get(row.day) ?? 0, row.shortMinutes));
  const days = [...worst.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, minutes]) => ({ day, hours: minutesToHours(minutes) }));
  return { hours: minutesToHours([...worst.values()].reduce((a, b) => a + b, 0)), days };
}

export const shortWords = (short: { hours: number; days: { day: string; hours: number }[] }) => `${short.hours} labor hours in the next ${HORIZON_DAYS} days have nobody to work them (${short.days.map((row) => `${dayWords(row.day)}: ${row.hours}`).join("; ")}).`;

const holderOf = (handoff: Doc<"agentHandoffs">): Holder => (handoff.holder === "owner" ? { kind: "person" } : { kind: "agent", agent: handoff.to });

/**
 * A typed handoff between agents gets its shared account, once: what was asked, of whom, by when. The receiver's own run is
 * told how to report back. Where the receiver isn't switched on, the person who holds the work is named instead.
 */
export async function followHandoff(ctx: MutationCtx, handoff: Doc<"agentHandoffs">): Promise<void> {
  if (!(await collaborationOn(ctx, handoff.companyId))) return;
  const situation = handoff.situationId ? await ctx.db.get(handoff.situationId) : null;
  const short = situation?.capacity ? shortHours(situation.capacity) : null;
  const key = situation ? `situations:${situation._id}` : `agentHandoffs:${handoff._id}`;
  const holder = holderOf(handoff);
  let conversation = await conversationByKey(ctx, handoff.companyId, key);
  if (!conversation || conversation.status === "resolved" || conversation.status === "cancelled") {
    conversation = await openConversation(ctx, { companyId: handoff.companyId, subject: situation?.title ?? handoff.objective, origin: { kind: "event", ...(handoff.runId ? { runId: handoff.runId } : {}) }, audience: "managers", participants: [handoff.from, handoff.to], key });
    await ctx.db.patch(conversation._id, { holder });
  }
  const refs = (handoff.related ?? []).map((row): Ref => ({ table: row.table, id: row.id }));
  const question = short && short.hours > 0 ? `${shortWords(short)} Who could really cover them, and by when? Count time people can work now apart from people who might be ready later.` : handoff.objective;
  const request = await insertRequest(ctx, {
    conversation: (await ctx.db.get(conversation._id))!,
    from: handoff.from,
    to: handoff.to,
    mode: "delegate",
    question,
    expected: handoff.expectedOutput,
    restrictions: [],
    subjects: refs.slice(0, 12),
    required: false,
    handoffId: handoff._id,
    ...(handoff.runId ? { runId: handoff.runId } : {}),
    depth: handoff.depth + 1,
    dueAt: handoff.deadlineAt,
    dedupKey: `handoff:${handoff._id}`,
  });
  // The task the handoff opened is the one a person has for it: no second one is made if it goes unanswered.
  await patchRequest(ctx, request._id, { holder, ...(handoff.taskId ? { fallbackTaskId: handoff.taskId } : {}) });
  const run = handoff.runId ? await ctx.db.get(handoff.runId) : null;
  if (run && !run.collab) {
    const note = `[request:${request._id}] ${nameOf(handoff.from)} waits for your account of this (requestId ${request._id}): ${question} When you have looked, report with reply_to_agent on that id, then go on with the work your permissions allow.`;
    await ctx.db.patch(run._id, { collab: { conversationId: conversation._id, role: "answer", requestId: request._id, revision: request.revision, depth: handoff.depth + 1 }, inbox: [...(run.inbox ?? []), note].slice(-20) });
    await patchRequest(ctx, request._id, { attempts: 1 });
  }
  // Dispatch hears when someone who could fill the gap can really work, in the areas that are short.
  if (situation?.kind === "capacity_shortfall") {
    const areas = [...new Set((situation.capacity?.areas ?? []).map((row) => row.area))];
    const watched = areas.length ? areas : await areasShort(ctx, situation);
    for (const area of watched.slice(0, 12)) await subscribe(ctx, { companyId: handoff.companyId, agent: handoff.from, watch: "cleaner_ready", subject: `area:${area}`, purpose: "Work out the shortage again when someone who serves this area can be offered work.", recurring: true, conversationId: conversation._id, requestId: request._id, forDays: HORIZON_DAYS + 1 });
  }
  await refresh(ctx, conversation._id);
}

/** Where the team as a whole is short: the areas of the visits nobody has yet. */
async function areasShort(ctx: MutationCtx, situation: Doc<"situations">): Promise<string[]> {
  const now = Date.now();
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", situation.companyId).eq("status", "scheduled").gte("startsAt", now).lt("startsAt", now + (HORIZON_DAYS + 1) * 86_400_000))
    .take(200);
  const out = new Set<string>();
  const seen = new Set<string>();
  for (const job of jobs) {
    if (seen.has(job.propertyId)) continue;
    seen.add(job.propertyId);
    const property = await ctx.db.get(job.propertyId);
    if (property) out.add(property.address.postalCode.trim().toUpperCase());
  }
  return [...out];
}

/** The handoff ended with its evidence: its shared account ends with it, and nothing more is asked or watched for it. */
export async function closeFollowed(ctx: MutationCtx, handoff: Doc<"agentHandoffs">, status: "done" | "failed" | "cancelled", outcome: string): Promise<void> {
  const request = await ctx.db
    .query("agentRequests")
    .withIndex("by_handoff", (q) => q.eq("handoffId", handoff._id))
    .first();
  if (!request) return;
  const conversation = await ctx.db.get(request.conversationId);
  if (!conversation?.key || conversation.status === "cancelled") return;
  const now = Date.now();
  await addMessage(ctx, conversation._id, { kind: status === "done" ? "resolution" : "note", from: agentSpeaker(handoff.from), text: outcome, key: `closed:${handoff._id}` });
  if (openRequest(request) || request.state === "answered") await patchRequest(ctx, request._id, { state: "resolved", holder: { kind: "nobody" }, missing: undefined, closedWhy: outcome.slice(0, 500), closedAt: now });
  const watches = await ctx.db
    .query("agentSubscriptions")
    .withIndex("by_conversation", (q) => q.eq("conversationId", conversation._id).eq("status", "active"))
    .take(50);
  for (const row of watches) await cancelSubscription(ctx, row, "The need it was for ended.");
  await ctx.db.patch(conversation._id, { status: "resolved", holder: { kind: "nobody" }, dueAt: undefined, outcome: outcome.slice(0, 2000), closedAt: now });
}

/**
 * Someone became ready: the shortage is worked out again from the schedule. Cleared, whoever filled it, the need closes with
 * no more recruiting (observeCapacity closes the handoff, which closes this). Still short, the new figure is said once.
 */
export async function recountStaffing(ctx: MutationCtx, conversation: Conversation, words: string[]): Promise<void> {
  const situationId = ctx.db.normalizeId("situations", conversation.key!.split(":")[1] ?? "");
  const before = situationId ? await ctx.db.get(situationId) : null;
  if (!before) return;
  const was = before.capacity ? shortHours(before.capacity).hours : 0;
  await addMessage(ctx, conversation._id, { kind: "update", from: SYSTEM, to: { kind: "agent", agent: "dispatch" }, text: `${words.join("; ")}.`, evidence: [{ kind: "verified", label: "Cleaner's readiness, hours and areas", asOf: Date.now() }], key: `ready:${words.join("|")}`.slice(0, 200) });
  await observeCapacity(ctx, conversation.companyId);
  const after = await ctx.db.get(before._id);
  if (!after || after.status !== "open") {
    // Its Recruiter task has nothing left to do: a person sees why, and no applicant is contacted for it.
    const handoff = before.handoffId ? await ctx.db.get(before.handoffId) : null;
    const task = handoff?.taskId ? await ctx.db.get(handoff.taskId) : null;
    if (task && task.key?.startsWith("recruiter.staffing_gap:forecast:") && (task.status === "open" || task.status === "waiting" || task.status === "needs_decision")) await setTaskState(ctx, task, "cancelled", { outcome: "The days ahead fit the team's time again.", closedAt: Date.now() }, { kind: "agent", agent: "dispatch" });
    return;
  }
  const now = after.capacity ? shortHours(after.capacity) : { hours: 0, days: [] };
  await addMessage(ctx, conversation._id, { kind: "update", from: agentSpeaker("dispatch"), to: agentSpeaker("recruiter"), text: now.hours === was ? `Checked again: still ${shortWords(now)}` : `Checked again: ${shortWords(now)} It was ${was}.`, evidence: [{ kind: "verified", label: `Scheduled visits against the ready team's hours, next ${HORIZON_DAYS} days`, ref: { table: "situations", id: before._id }, asOf: after.lastSeenAt }], findings: [{ metric: "uncoveredLaborHours", value: now.hours, support: "verified" }], key: `recount:${before._id}:${now.hours}:${words.join("|")}`.slice(0, 200) });
}

// ── Service recovery ─────────────────────────────────────────────────────────────────────────────

type Happened = { id: Id<"events">; companyId: Id<"companies">; type: string; subject: { table: string; id: string }; data?: Record<string, unknown> };

const RECOVERY_EVENTS: ReadonlySet<string> = new Set(["retention_case.opened", "retention_case.needs_attention", "retention_case.action_underway", "retention_case.waiting_on_customer", "retention_case.monitoring", "retention_case.closed", "retention_case.taken_over", "retention_case.handed_back", "quality_case.opened", "care_step.done", "retention_action.prepared", "job.created", "job.completion_reported", "quality_correction.verified", "quality_correction.not_verified"]);

const recoveryKey = (caseId: string) => `retentionCases:${caseId}`;

/** Called by lib/events.ts for the few events above. Only a recovery (a customer's problem with a visit) is followed. */
export async function trackShared(ctx: MutationCtx, event: Happened): Promise<void> {
  if (!RECOVERY_EVENTS.has(event.type)) return;
  const found = await caseOf(ctx, event);
  if (!found || found.row.kind !== "recovery" || !(await collaborationOn(ctx, event.companyId))) return;
  const { row } = found;
  let conversation = await conversationByKey(ctx, event.companyId, recoveryKey(row._id));
  if (!conversation) {
    if (event.type !== "retention_case.opened") return;
    conversation = await openRecovery(ctx, row);
  }
  if (conversation.status === "cancelled") return;

  switch (event.type) {
    case "retention_case.opened":
      break;
    case "care_step.done":
      await fromCare(ctx, conversation, row);
      break;
    case "quality_case.opened":
      await fromQuality(ctx, conversation, row, event.subject.id as Id<"qualityCases">);
      break;
    case "retention_action.prepared":
      await remedyPrepared(ctx, conversation, row, event.subject.id as Id<"retentionActions">);
      break;
    case "job.created":
      await toDispatch(ctx, conversation, row, event.subject.id as Id<"jobs">);
      break;
    case "job.completion_reported":
      await addMessage(ctx, conversation._id, { kind: "update", from: agentSpeaker("dispatch"), to: agentSpeaker("quality"), text: "The crew reported the correction visit done. That is their report: Quality checks the evidence, and the customer says whether it's right.", evidence: [{ kind: "verified", label: "Crew's completion report", ref: { table: "jobs", id: event.subject.id }, asOf: Date.now() }], key: `reported:${event.subject.id}` });
      break;
    case "quality_correction.verified":
    case "quality_correction.not_verified": {
      const correction = await ctx.db.get(event.subject.id as Id<"qualityCorrections">);
      if (correction) await addMessage(ctx, conversation._id, { kind: "update", from: agentSpeaker("quality"), text: correction.verification?.detail ?? (event.type.endsWith(".verified") ? "The correction's evidence was reviewed and meets what was agreed." : "The correction's evidence was reviewed and does not meet what was agreed."), evidence: [{ kind: "verified", label: "Correction visit's checklist and photos", ref: { table: "jobs", id: correction.correctionJobId ?? correction.jobId }, asOf: Date.now() }], unknowns: correction.verification?.unmet ?? [], key: `verified:${event.id}` });
      break;
    }
    case "retention_case.closed":
      await closeRecovery(ctx, conversation, row);
      return;
    default:
      break;
  }
  const now = (await ctx.db.get(row._id))!;
  // An early report learns which visit it is about later (lib/retention/early.ts): the visit then shows this too.
  if (now.jobId) await linkRecords(ctx, conversation, [{ table: "jobs", id: now.jobId }]);
  await qualityBefore(ctx, conversation, now);
  await holdFor(ctx, conversation, now);
}

/** What Quality found before anyone complained: its case is joined to this one with no event of its own. */
async function qualityBefore(ctx: MutationCtx, conversation: Conversation, row: Doc<"retentionCases">): Promise<void> {
  const own = await ctx.db
    .query("qualityCases")
    .withIndex("by_company_retention", (q) => q.eq("companyId", row.companyId).eq("retentionCaseId", row._id))
    .first();
  if (!own) return;
  const said = await ctx.db
    .query("agentConversationMessages")
    .withIndex("by_conversation_key", (q) => q.eq("conversationId", conversation._id).eq("key", `quality:${own._id}`))
    .first();
  if (!said) await fromQuality(ctx, conversation, row, own._id);
}

async function caseOf(ctx: MutationCtx, event: Happened): Promise<{ row: Doc<"retentionCases"> } | null> {
  let id: Id<"retentionCases"> | undefined;
  const subject = event.subject;
  if (subject.table === "retentionCases") id = subject.id as Id<"retentionCases">;
  else if (subject.table === "qualityCases") id = (await ctx.db.get(subject.id as Id<"qualityCases">))?.retentionCaseId;
  else if (subject.table === "qualityCorrections") id = (await ctx.db.get(subject.id as Id<"qualityCorrections">))?.retentionCaseId;
  else if (subject.table === "retentionActions") id = (await ctx.db.get(subject.id as Id<"retentionActions">))?.caseId;
  else if (subject.table === "jobs") id = (await ctx.db.get(subject.id as Id<"jobs">))?.recovery?.caseId;
  else if (subject.table === "careSteps") {
    const step = await ctx.db.get(subject.id as Id<"careSteps">);
    id = step ? (await ctx.db.get(step.requestId))?.retentionCaseId : undefined;
  }
  const row = id ? await ctx.db.get(id) : null;
  return row && row.companyId === event.companyId ? { row } : null;
}

async function openRecovery(ctx: MutationCtx, row: Doc<"retentionCases">): Promise<Conversation> {
  const participants: Agent[] = ["quality", "customer-care", "retention"];
  const conversation = await openConversation(ctx, { companyId: row.companyId, subject: row.title, origin: { kind: "event" }, audience: "managers", participants, key: recoveryKey(row._id) });
  const refs: Ref[] = [{ table: "retentionCases", id: row._id }, { table: "customers", id: row.customerId }, ...(row.jobId ? [{ table: "jobs", id: row.jobId as string }] : []), ...(row.propertyId ? [{ table: "properties", id: row.propertyId as string }] : [])];
  await linkRecords(ctx, conversation, refs);
  await ctx.db.patch(conversation._id, { dueAt: row.dueAt });
  const concerns = await openConcernsFor(ctx, row.companyId, row.customerId);
  await addMessage(ctx, conversation._id, {
    kind: "update",
    from: agentSpeaker("retention"),
    text: `Retention has the case and the customer's one conversation about it. While ${concerns.count === 1 ? "it is" : `${concerns.count || 1} concerns are`} open, no offer or promotion goes to this customer, and no other agent writes to them about it.`,
    evidence: [{ kind: "verified", label: "Open recovery case, and the hold on promotions", ref: { table: "retentionCases", id: row._id }, asOf: Date.now() }],
    key: `opened:${row._id}`,
  });
  return (await ctx.db.get(conversation._id))!;
}

/** What Care was told, as a report in Care's own summary of it, and what it promised, with its time. */
async function fromCare(ctx: MutationCtx, conversation: Conversation, row: Doc<"retentionCases">): Promise<void> {
  const request = await ctx.db
    .query("careRequests")
    .withIndex("by_company_retention_case", (q) => q.eq("companyId", row.companyId).eq("retentionCaseId", row._id))
    .first();
  if (!request) return;
  const company = (await ctx.db.get(row.companyId))!;
  const promised = request.promised;
  await linkRecords(ctx, conversation, [{ table: "careRequests", id: request._id }]);
  await addMessage(ctx, conversation._id, {
    kind: "update",
    from: agentSpeaker("customer-care"),
    to: agentSpeaker("retention"),
    text: `${/^Reported\b/.test(request.summary) ? `The customer r${request.summary.slice(1)}` : `From the customer: ${request.summary}`}${promised ? ` Care told them they would hear back by ${dayName(promised.by, company.timezone)} at ${clock(promised.by, company.timezone)}.` : " Nothing has been promised to them yet."}`,
    evidence: [
      { kind: "reported", label: "What the customer wrote to Care", ref: { table: "careRequests", id: request._id }, asOf: request.lastCustomerAt },
      ...(promised ? [{ kind: "verified" as const, label: "Care's promise, as recorded", ref: { table: "careRequests", id: request._id }, asOf: promised.madeAt }] : []),
    ],
    key: `care:${request._id}`,
  });
  if (promised) await ctx.db.patch(conversation._id, { dueAt: Math.min(conversation.dueAt ?? promised.by, promised.by) });
}

/** What the visit's own record shows about the areas named: said as found, and as inconclusive where the record can't tell. */
export async function checklistFindings(ctx: Ctx, job: Doc<"jobs">, areas: readonly string[]): Promise<{ found: string[]; unclear: string[]; evidence: Evidence[] }> {
  const items = await jobChecklist(ctx, job);
  const photos = await jobEvidence(ctx, job);
  const about = (text: string) => areas.length === 0 || areas.some((area) => text.toLowerCase().includes(area.toLowerCase()));
  const found: string[] = [];
  const unclear: string[] = [];
  const evidence: Evidence[] = [];
  for (const item of items.filter((row) => about(`${row.section ?? ""} ${row.label}`))) {
    const at = item.at ?? job.completionReportedAt ?? job.endsAt;
    if (item.state === "skipped") found.push(`"${item.label}" was marked skipped${item.skipReason ? ` ("${item.skipReason}")` : ", with no reason given"}`);
    else if (item.state === "pending") found.push(`"${item.label}" was never marked done`);
    else if (item.requiresPhoto && !photos.some((photo) => "checklistItemId" in photo && photo.checklistItemId === item._id)) unclear.push(`"${item.label}" is marked done, and its required photo is missing`);
    else unclear.push(`"${item.label}" is marked done by the crew; the record alone can't show how well`);
    evidence.push({ kind: "verified", label: `Checklist: ${item.label}`, ref: { table: "jobs", id: job._id }, asOf: at });
  }
  if (!items.length) unclear.push("This visit has no checklist, so the record can't show what was done");
  else if (!evidence.length) unclear.push(`Nothing on the checklist names ${areas.join(" or ")}`);
  return { found, unclear, evidence: evidence.slice(0, 10) };
}

async function fromQuality(ctx: MutationCtx, conversation: Conversation, row: Doc<"retentionCases">, qualityCaseId: Id<"qualityCases">): Promise<void> {
  const own = await ctx.db.get(qualityCaseId);
  // A serious concern is the Owner's alone (lib/quality): nothing of it is repeated where managers read.
  if (!own || own.restricted || own.serious) return;
  const job = row.jobId ? await ctx.db.get(row.jobId) : null;
  if (!job) return;
  await linkRecords(ctx, conversation, [{ table: "qualityCases", id: own._id }]);
  const { found, unclear, evidence } = await checklistFindings(ctx, job, row.areas.length ? row.areas : own.areas);
  await addMessage(ctx, conversation._id, {
    kind: "update",
    from: agentSpeaker("quality"),
    to: agentSpeaker("retention"),
    text: found.length ? `The visit's own record shows: ${found.join("; ")}.` : "The visit's record doesn't show what was missed. The report stands as a report until a person reviews it.",
    evidence,
    unknowns: unclear,
    key: `quality:${own._id}`,
  });
}

async function remedyPrepared(ctx: MutationCtx, conversation: Conversation, row: Doc<"retentionCases">, actionId: Id<"retentionActions">): Promise<void> {
  const action = await ctx.db.get(actionId);
  if (!action) return;
  await addMessage(ctx, conversation._id, {
    kind: "update",
    from: agentSpeaker("retention"),
    text: `Prepared for the case: ${action.summary}`,
    recommendation: `${action.reason} Nothing has gone to the customer from here; it follows Retention's own permissions and approvals.`,
    evidence: [{ kind: "suggestion", label: "Prepared remedy, not yet carried out", ref: { table: "retentionCases", id: row._id }, asOf: Date.now() }],
    key: `remedy:${action._id}`,
  });
}

/** Dispatch joins only when a corrective visit is booked, and hears only what the visit needs. */
async function toDispatch(ctx: MutationCtx, conversation: Conversation, row: Doc<"retentionCases">, jobId: Id<"jobs">): Promise<void> {
  const job = await ctx.db.get(jobId);
  if (!job) return;
  const company = (await ctx.db.get(row.companyId))!;
  const fresh = (await ctx.db.get(conversation._id))!;
  if (!fresh.participants.includes("dispatch")) await ctx.db.patch(fresh._id, { participants: [...fresh.participants, "dispatch"] });
  await linkRecords(ctx, conversation, [{ table: "jobs", id: job._id }]);
  const minutes = Math.round((job.endsAt - job.startsAt) / 60_000);
  await addMessage(ctx, conversation._id, {
    kind: "update",
    from: agentSpeaker("retention"),
    to: agentSpeaker("dispatch"),
    text: `A correction visit is on the schedule: ${dayName(job.startsAt, company.timezone)} at ${clock(job.startsAt, company.timezone)}, ${minutes} minutes, ${job.requiredCrew ?? 1} ${(job.requiredCrew ?? 1) === 1 ? "cleaner" : "cleaners"}${row.areas.length ? `, for the ${row.areas.join(" and ")}` : ""}.${job.avoidCleanerIds?.length ? " Someone other than the last crew." : ""} It needs an accepted crew.`,
    evidence: [{ kind: "verified", label: "The booked correction visit", ref: { table: "jobs", id: job._id }, asOf: Date.now() }],
    key: `visit:${job._id}`,
  });
}

/** Who owes the next step, as the case has it now. */
async function holdFor(ctx: MutationCtx, conversation: Conversation, row: Doc<"retentionCases">): Promise<void> {
  const holder: Holder = row.heldBy ? { kind: "person", memberId: row.heldBy.memberId } : row.status === "needs_attention" || row.status === "needs_context" ? { kind: "person" } : row.status === "waiting_on_customer" ? { kind: "nobody" } : { kind: "agent", agent: "retention" };
  await ctx.db.patch(conversation._id, { holder });
  await refresh(ctx, conversation._id);
}

async function closeRecovery(ctx: MutationCtx, conversation: Conversation, row: Doc<"retentionCases">): Promise<void> {
  const closed = (await ctx.db.get(row._id))!;
  const code = closed.outcome?.code ?? "closed";
  const confirmed = closed.verification?.customerAnswer?.answer === "resolved";
  const words = confirmed ? "The customer confirmed it is put right, and the case is closed." : `The case is closed: ${code.replace(/_/g, " ")}. The customer has not confirmed it.`;
  await addMessage(ctx, conversation._id, { kind: "resolution", from: agentSpeaker("retention"), text: words, evidence: [{ kind: confirmed ? "reported" : "verified", label: confirmed ? "The customer's own answer" : "The case's recorded outcome", ref: { table: "retentionCases", id: row._id }, asOf: Date.now() }], key: `case_closed:${row._id}` });
  for (const request of await requestsOf(ctx, conversation._id)) if (openRequest(request)) await patchRequest(ctx, request._id, { state: "superseded", holder: { kind: "nobody" }, closedWhy: "The case closed.", closedAt: Date.now() });
  await ctx.db.patch(conversation._id, { status: "resolved", holder: { kind: "nobody" }, dueAt: undefined, outcome: words, closedAt: Date.now() });
}

export type Milestone = { key: "visit" | "evidence" | "customer"; label: string; state: "done" | "waiting" | "not_needed"; detail: string; at: number | null };

/** The three things a recovery needs, each read from its own record: one never stands in for another. */
export async function milestonesOf(ctx: Ctx, conversation: Conversation): Promise<Milestone[]> {
  if (!conversation.key?.startsWith("retentionCases:")) return [];
  const id = ctx.db.normalizeId("retentionCases", conversation.key.split(":")[1]!);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== conversation.companyId) return [];
  const visits = (
    await ctx.db
      .query("jobs")
      .withIndex("by_company_customer", (q) => q.eq("companyId", row.companyId).eq("customerId", row.customerId))
      .order("desc")
      .take(60)
  ).filter((job) => job.recovery?.caseId === row._id && job.status !== "cancelled");
  const visit = visits[0] ?? null;
  const reported = visit?.completionReportedAt ?? null;
  const correction = visit
    ? await ctx.db
        .query("qualityCorrections")
        .withIndex("by_company_correction_job", (q) => q.eq("companyId", row.companyId).eq("correctionJobId", visit._id))
        .first()
    : null;
  const reviewed = correction?.verification ?? null;
  // A correction Retention arranged itself has no acceptance record of Quality's: its ordinary review of the visit stands in.
  const review =
    visit && !correction
      ? await ctx.db
          .query("qualityReviews")
          .withIndex("by_company_job", (q) => q.eq("companyId", row.companyId).eq("jobId", visit._id))
          .order("desc")
          .first()
      : null;
  const approved = review?.status === "approved" || review?.decision?.outcome === "approved";
  const answer = row.verification?.customerAnswer ?? null;
  return [
    { key: "visit", label: "Corrective visit completed", state: reported ? "done" : visit || row.status !== "closed" ? "waiting" : "not_needed", detail: reported ? "The crew reported it done." : visit ? "On the schedule." : "None is booked.", at: reported },
    { key: "evidence", label: "Evidence reviewed", state: reviewed?.outcome === "verified" || approved ? "done" : reported || visit ? "waiting" : row.status === "closed" ? "not_needed" : "waiting", detail: reviewed ? reviewed.detail : approved ? "The correction visit's record was reviewed and approved." : review?.recommendation ? "Quality looked at it, and a person decides." : "Quality has not reviewed the correction yet.", at: reviewed?.at ?? (approved ? (review?.decision?.at ?? review!.updatedAt) : null) },
    { key: "customer", label: "Customer confirmed", state: answer?.answer === "resolved" ? "done" : "waiting", detail: answer ? (answer.answer === "resolved" ? "They said it is put right." : "They said it is not put right.") : "They have not said yet.", at: answer?.at ?? null },
  ];
}

/** What the followed record says happens next, in its own words: the case's need, or what was done about a shortage. */
export async function followsOf(ctx: Ctx, conversation: Conversation): Promise<{ words: string; href: string | null } | null> {
  const [table, raw = ""] = conversation.key?.split(":") ?? [];
  if (["resolved", "cancelled"].includes(conversation.status)) return null;
  if (table === "retentionCases") {
    const id = ctx.db.normalizeId("retentionCases", raw);
    const row = id ? await ctx.db.get(id) : null;
    return row && row.companyId === conversation.companyId ? { words: row.needs ?? row.doing, href: `/app/agents/retention/recovery?open=${row._id}` } : null;
  }
  if (table === "situations") {
    const id = ctx.db.normalizeId("situations", raw);
    const row = id ? await ctx.db.get(id) : null;
    return row && row.companyId === conversation.companyId ? { words: row.response, href: null } : null;
  }
  return null;
}

export { requestByKey };
