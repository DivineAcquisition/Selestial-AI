/**
 * What the company already knows about one record that matters to the work, for an agent asking ("What has Care already
 * promised this customer?") or a person ("What changed since yesterday?"). The smallest useful answer, each line with where
 * it comes from, what kind of fact it is and when it was true.
 *
 * Built on the records and the shared work, not on transcripts: no chat's words, no access details, no applicant's
 * documents and no pay are ever in it. Permission comes first: a line the reader may not have is never read for them, and
 * what was left out for length is counted. Company-wide facts stay with intelligence/context.ts, which every run already has.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { CLIENT_AGENTS, clientHistory, highLevelFor, readerFor } from "../../intelligence/clientContext";
import { clip, resolveAgentContext, type ContextKind } from "../../intelligence/context";
import { cleanerReadiness } from "../../lib/cleaners/records";
import { OPEN_STATUSES } from "../../lib/clientCare/requestStatus";
import { jobAssignments } from "../../lib/dispatch/facts";
import { staffing } from "../../lib/dispatch/crew";
import { historyGap } from "../../lib/highlevel/readiness";
import { concernWords, openConcernsFor } from "../../lib/retention/concerns";
import type { Agent } from "../../lib/statuses";
import { clock, dayName } from "../../lib/time";
import { isLive, memoryLine, readableFor } from "../memory/store";
import { ACTIVE_RUN_STATUSES } from "../runtime/schema";
import type { Conversation } from "./store";
import { HIRING_TABLES, keyOf, nameOf, openRequest, requestsOf } from "./store";
import type { Ref } from "./schema";
import { statusWords } from "./words";

type Ctx = QueryCtx | MutationCtx;

export type SharedKind = ContextKind | "reported" | "suggestion";
export type SharedItem = { topic: "record" | "promise" | "constraint" | "open_work" | "change" | "memory"; text: string; kind: SharedKind; source: { table: string; id?: string }; asOf: number; stale: boolean };
export type Shared = { subject: string; items: SharedItem[]; missing: string[]; withheld: string[]; cut: number; asOf: number };

const HOUR = 3_600_000;
const STALE_MS = 24 * HOUR;
/** Lower is kept first when the budget runs short: what was promised and what is forbidden, before what is only useful. */
const RANK: Record<SharedItem["topic"], number> = { constraint: 0, promise: 1, record: 2, open_work: 3, change: 4, memory: 5 };

/** Agents whose work never needs a customer's service history or a cleaner's hours. */
const OUTSIDE: ReadonlySet<Agent> = new Set(["marketing", "prospector"]);

/** Why this agent's lane doesn't read this kind of record here, or null. */
export function laneReason(agent: Agent | null, table: string): string | null {
  if (agent === null) return null;
  if (HIRING_TABLES.includes(table) && agent !== "recruiter") return "Applicants are Recruiter's. Ask Recruiter for what you need to know.";
  if (OUTSIDE.has(agent) && ["customers", "properties", "jobs", "cleaners", "careRequests", "retentionCases", "qualityCases"].includes(table)) return "Your work doesn't read service records. Ask the agent whose work it is.";
  return null;
}

type Reading = { ctx: Ctx; company: Doc<"companies">; now: number; items: SharedItem[]; missing: string[]; withheld: string[]; agent: Agent | null };

const add = (r: Reading, topic: SharedItem["topic"], text: string, kind: SharedKind, source: SharedItem["source"], asOf: number) => {
  r.items.push({ topic, text: clip(text, 500), kind, source, asOf, stale: kind === "observation" && r.now - asOf > STALE_MS });
};
const at = (r: Reading, time: number) => `${dayName(time, r.company.timezone)} at ${clock(time, r.company.timezone)}`;

async function customer(r: Reading, row: Doc<"customers">): Promise<void> {
  const { ctx, company, now } = r;
  add(r, "record", `${row.name}: ${row.status === "archived" ? "a former client" : "a client"}.`, "verified", { table: "customers", id: row._id }, now);
  if (row.preferences) add(r, "record", `Preferences on file: ${typeof row.preferences === "string" ? row.preferences : JSON.stringify(row.preferences)}`, "owner_preference", { table: "customers", id: row._id }, now);
  if (row.conversationHeld) add(r, "constraint", "A person has taken over this client's conversation: no agent writes to them.", "verified", { table: "customers", id: row._id }, now);
  const concerns = await openConcernsFor(ctx, company._id, row._id);
  if (concerns.count) add(r, "constraint", concernWords(concerns), "verified", { table: "retentionCases", ...(concerns.cases[0] ? { id: concerns.cases[0]._id } : {}) }, now);
  const care = await ctx.db
    .query("careRequests")
    .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", row._id))
    .order("desc")
    .take(20);
  for (const request of care.filter((one) => OPEN_STATUSES.includes(one.status)).slice(0, 5)) {
    add(r, "open_work", `Care has an open ${request.category.replace(/_/g, " ")} request: ${request.summary}`, "reported", { table: "careRequests", id: request._id }, request.updatedAt);
    if (request.promised) add(r, "promise", `Care promised: "${request.promised.words}", by ${at(r, request.promised.by)}.`, "verified", { table: "careRequests", id: request._id }, request.promised.madeAt);
  }
  for (const found of concerns.cases.slice(0, 5)) await recovery(r, found);
  const plans = await ctx.db
    .query("servicePlans")
    .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", row._id))
    .take(10);
  for (const plan of plans.filter((one) => one.state !== "ended").slice(0, 4)) add(r, "record", `Recurring service: ${(plan.cadence ?? "standing arrangement").replace(/_/g, " ")}, ${plan.state}, ${plan.durationMinutes} minutes, crew of ${plan.crewSize}.`, "verified", { table: "servicePlans", id: plan._id }, now);
  const next = await ctx.db
    .query("jobs")
    .withIndex("by_company_customer_start", (q) => q.eq("companyId", company._id).eq("customerId", row._id).gte("startsAt", now))
    .take(5);
  for (const job of next.filter((one) => one.status === "scheduled").slice(0, 3)) await visit(r, job, false);
  if (!next.length) r.missing.push("No visit is scheduled for this client.");
  if (r.agent === null || CLIENT_AGENTS.has(r.agent)) await past(r, row);
}

/** What came before: visits done, quotes, the old system's record and what imported notes seem to say. HighLevel's notes are counted, and read with get_client_history. */
async function past(r: Reading, row: Doc<"customers">): Promise<void> {
  const reader = r.agent === null ? { agent: null, money: false, owner: false } : readerFor(r.agent);
  const history = await clientHistory(r.ctx, r.company, row, reader, r.now);
  const kinds: Record<(typeof history.items)[number]["standing"], SharedKind> = { record: "verified", confirmed: "owner_preference", set_aside: "owner_preference", old_system: "reported", highlevel: "reported", suggested: "suggestion" };
  for (const item of history.items) if (item.standing !== "highlevel") add(r, item.standing === "set_aside" ? "constraint" : "record", item.says, kinds[item.standing], item.source, item.at ?? row.createdAt);
  const crm = history.items.filter((item) => item.standing === "highlevel").length;
  if (crm) r.missing.push("HighLevel also holds notes or records about them: read get_client_history.");
  r.missing.push(...history.notKnown);
  const { connection, shared } = await highLevelFor(r.ctx, r.company._id, r.agent);
  const gap = connection && shared ? historyGap(connection, r.company.timezone, r.now) : null;
  if (gap?.unfinished) r.missing.push(gap.words);
}

async function recovery(r: Reading, row: Doc<"retentionCases">): Promise<void> {
  add(r, "open_work", `${row.kind === "recovery" ? "Recovery" : "Service"} case: ${row.happened} ${row.doing}${row.needs ? ` Needs a person: ${row.needs}` : ""}`, "verified", { table: "retentionCases", id: row._id }, row.updatedAt);
  const actions = await r.ctx.db
    .query("retentionActions")
    .withIndex("by_company_case", (q) => q.eq("companyId", r.company._id).eq("caseId", row._id))
    .order("desc")
    .take(10);
  for (const action of actions.filter((one) => one.status === "underway" || one.status === "done").slice(0, 3)) add(r, "promise", `Retention: ${action.summary}${action.visit?.startsAt ? `, ${at(r, action.visit.startsAt)}` : ""} (${action.status}).`, "verified", { table: "retentionCases", id: row._id }, action.updatedAt);
  for (const action of actions.filter((one) => one.status === "proposed" || one.status === "awaiting_approval").slice(0, 2)) add(r, "open_work", `Prepared, not agreed: ${action.summary}`, "suggestion", { table: "retentionCases", id: row._id }, action.updatedAt);
}

async function visit(r: Reading, job: Doc<"jobs">, full: boolean): Promise<void> {
  const crew = staffing(job, await jobAssignments(r.ctx, job));
  add(r, "record", `Visit ${at(r, job.startsAt)}: ${job.serviceType}, ${job.status.replace(/_/g, " ")}, ${crew.accepted} of ${crew.required} cleaners accepted${crew.offersOut ? `, ${crew.offersOut} ${crew.offersOut === 1 ? "offer" : "offers"} out` : ""}.`, "verified", { table: "jobs", id: job._id }, r.now);
  if (!full) return;
  const property = await r.ctx.db.get(job.propertyId);
  add(r, "record", `Scope: ${job.scope}`, "verified", { table: "jobs", id: job._id }, r.now);
  if (property) add(r, "record", `In ${property.address.city}, ${property.address.postalCode}. ${job.requiredSkills.length ? `Needs: ${job.requiredSkills.join(", ")}.` : "No special skill needed."}`, "verified", { table: "properties", id: property._id }, r.now);
  if (job.hardDeadlineAt) add(r, "constraint", `Must be finished by ${at(r, job.hardDeadlineAt)}.`, "verified", { table: "jobs", id: job._id }, r.now);
  if (job.recovery) {
    const found = await r.ctx.db.get(job.recovery.caseId);
    if (found && found.companyId === r.company._id) await recovery(r, found);
  }
}

async function cleaner(r: Reading, row: Doc<"cleaners">): Promise<void> {
  const ready = await cleanerReadiness(r.ctx, r.company, row, r.now);
  const blockers = ready.readiness.blockers.map((view) => view.label.toLowerCase());
  add(r, "record", `${row.name}: ${ready.readiness.eligible ? "can be offered work" : `can't be offered work yet${blockers.length ? ` (${blockers.join(", ")})` : ""}`}.`, "verified", { table: "cleaners", id: row._id }, r.now);
  add(r, "record", `Serves ${row.serviceAreas.length ? row.serviceAreas.join(", ") : "no area yet"}. Skills: ${row.skills.length ? row.skills.join(", ") : "none recorded"}.`, "verified", { table: "cleaners", id: row._id }, r.now);
  const hours = await r.ctx.db
    .query("availabilityWindows")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", r.company._id).eq("cleanerId", row._id))
    .take(30);
  if (hours.length) add(r, "record", `Works ${[...new Set(hours.map((window) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][window.weekday]))].join(", ")}, about ${Math.round(hours.reduce((sum, window) => sum + window.endMinute - window.startMinute, 0) / 60)} hours a week.`, "verified", { table: "cleaners", id: row._id }, r.now);
  else r.missing.push("They have not said when they work.");
  const off = await r.ctx.db
    .query("timeOff")
    .withIndex("by_company_cleaner_end", (q) => q.eq("companyId", r.company._id).eq("cleanerId", row._id).gt("endsAt", r.now))
    .take(5);
  for (const span of off) add(r, "constraint", `Away ${at(r, span.startsAt)} to ${at(r, span.endsAt)}.`, "verified", { table: "cleaners", id: row._id }, r.now);
}

async function readRecord(r: Reading, ref: Ref): Promise<boolean> {
  const { ctx, company } = r;
  const own = async <T extends "customers" | "jobs" | "cleaners" | "retentionCases" | "careRequests" | "objectives" | "situations" | "properties" | "applications" | "salesOpportunities" | "qualityCases" | "hiringNeeds">(table: T) => {
    const id = ctx.db.normalizeId(table, ref.id);
    const row = id ? await ctx.db.get(id) : null;
    return row && row.companyId === company._id ? row : null;
  };
  switch (ref.table) {
    case "customers": {
      const row = await own("customers");
      if (row) await customer(r, row);
      return row !== null;
    }
    case "jobs": {
      const row = await own("jobs");
      if (row) await visit(r, row, true);
      return row !== null;
    }
    case "cleaners": {
      const row = await own("cleaners");
      if (row) await cleaner(r, row);
      return row !== null;
    }
    case "retentionCases": {
      const row = await own("retentionCases");
      if (row) await recovery(r, row);
      return row !== null;
    }
    case "careRequests": {
      const row = await own("careRequests");
      if (!row) return false;
      add(r, "open_work", `${row.category.replace(/_/g, " ")} request, ${row.status.replace(/_/g, " ")}: ${row.summary}`, "reported", { table: "careRequests", id: row._id }, row.updatedAt);
      if (row.promised) add(r, "promise", `Care promised: "${row.promised.words}", by ${at(r, row.promised.by)}.`, "verified", { table: "careRequests", id: row._id }, row.promised.madeAt);
      return true;
    }
    case "qualityCases": {
      const row = await own("qualityCases");
      // A serious or restricted case is the Owner's alone.
      if (row && (row.restricted || row.serious)) return (r.withheld.push("This case is restricted to the Owner."), true);
      if (row) add(r, "open_work", `Quality case, ${row.stage.replace(/_/g, " ")}: ${row.happened} ${row.doing}`, "verified", { table: "qualityCases", id: row._id }, row.updatedAt);
      return row !== null;
    }
    case "objectives": {
      const row = await own("objectives");
      if (!row) return false;
      const value = (n: number) => (row.metric.unit === "cents" ? `$${Math.round(n / 100).toLocaleString("en-US")}` : row.metric.unit === "%" ? `${n}%` : String(n));
      add(r, "record", `Objective "${row.title}" (plan ${row.revision}, ${row.state}): ${value(row.actual)} of ${value(row.target)} counted from the records.`, "verified", { table: "objectives", id: row._id }, row.updatedAt);
      if (row.blocker) add(r, "constraint", `Held up: ${row.blocker.words}`, "observation", { table: "objectives", id: row._id }, row.updatedAt);
      return true;
    }
    case "situations": {
      const row = await own("situations");
      if (row) add(r, "open_work", `${row.title}. ${row.summary} ${row.response}`, "observation", { table: "situations", id: row._id }, row.lastSeenAt);
      return row !== null;
    }
    case "properties": {
      const row = await own("properties");
      if (row) add(r, "record", `${row.label ?? "Property"} in ${row.address.city}, ${row.address.postalCode} (${row.kind.replace(/_/g, " ")}).${row.parking ? ` Parking: ${row.parking}` : ""}`, "verified", { table: "properties", id: row._id }, r.now);
      return row !== null;
    }
    case "applications": {
      const row = await own("applications");
      if (row) add(r, "record", `Application at "${row.stage.replace(/_/g, " ")}"${row.submittedAt ? ", submitted" : ", not submitted yet"}.`, "verified", { table: "applications", id: row._id }, r.now);
      return row !== null;
    }
    case "hiringNeeds": {
      const row = await own("hiringNeeds");
      if (row) add(r, "record", `Role "${row.title}", ${row.status}: ${row.openings} ${row.openings === 1 ? "opening" : "openings"} in ${row.location}. Availability asked for: ${row.requiredAvailability}`, "owner_preference", { table: "hiringNeeds", id: row._id }, r.now);
      return row !== null;
    }
    case "salesOpportunities": {
      const row = await own("salesOpportunities");
      if (row) add(r, "record", `Inquiry "${row.title}", ${row.stage}.`, "verified", { table: "salesOpportunities", id: row._id }, row.updatedAt);
      return row !== null;
    }
    default:
      return false;
  }
}

/** What agents did about the record, who has it now and what they agreed on, from the shared work this reader may see. */
async function sharedWork(r: Reading, ref: Ref, since: number, sees: (conversation: Conversation) => boolean): Promise<void> {
  const { ctx, company } = r;
  const links = await ctx.db
    .query("agentConversationLinks")
    .withIndex("by_company_key_last", (q) => q.eq("companyId", company._id).eq("key", keyOf(ref)))
    .order("desc")
    .take(15);
  let hidden = 0;
  for (const link of links) {
    const conversation = await ctx.db.get(link.conversationId);
    if (!conversation) continue;
    if (!sees(conversation)) {
      hidden++;
      continue;
    }
    for (const request of (await requestsOf(ctx, conversation._id)).slice(-4)) {
      if (openRequest(request)) add(r, "open_work", `${request.from ? nameOf(request.from) : "Selestial AI"} asked ${nameOf(request.to)}: ${request.question} ${statusWords(request, request.from)}`, "observation", { table: "agentRequests", id: request._id }, request.updatedAt);
      else if (request.answerId && request.updatedAt >= since) {
        const answer = await ctx.db.get(request.answerId);
        if (answer && !answer.redactedAt) add(r, "change", `${nameOf(request.to)} answered: ${answer.text}${answer.outdated ? ` (out of date: ${answer.outdated.why})` : ""}`, (answer.evidence ?? []).some((row) => row.kind === "verified") && !answer.outdated ? "observation" : "suggestion", { table: "agentConversationMessages", id: answer._id }, answer.at);
      }
    }
    const updates = await ctx.db
      .query("agentConversationMessages")
      .withIndex("by_conversation_seq", (q) => q.eq("conversationId", conversation._id))
      .order("desc")
      .take(30);
    for (const row of updates.filter((one) => one.kind === "update" && one.at >= since && !one.redactedAt).slice(0, 5)) add(r, "change", `${row.from.kind === "agent" ? nameOf(row.from.agent) : "Selestial"}: ${row.text}`, "observation", { table: "agentConversationMessages", id: row._id }, row.at);
  }
  // Said as a fact about access, never as a count of someone's private chats.
  if (hidden && r.agent !== null) r.withheld.push("Some shared work about this isn't open to the person you work for.");
}

async function agentWork(r: Reading, ref: Ref, since: number): Promise<void> {
  for (const agent of ["dispatch", "customer-care", "retention", "quality", "sales", "recruiter"] as const) {
    const runs = await r.ctx.db
      .query("agentRuns")
      .withIndex("by_company_agent_entity", (q) => q.eq("companyId", r.company._id).eq("agent", agent).eq("entityKey", keyOf(ref)))
      .order("desc")
      .take(3);
    const live = runs.find((run) => ACTIVE_RUN_STATUSES.includes(run.status) || run.status === "waiting_reply");
    if (live) add(r, "open_work", `${nameOf(agent)} has this now (${live.status === "waiting_approval" ? "waiting for a decision in Approvals" : live.status === "waiting_reply" ? "waiting for another agent" : "working on it"}).`, "observation", { table: "agentRuns", id: live._id }, live.heartbeatAt ?? live.createdAt);
    const done = runs.find((run) => run.status === "done" && (run.finishedAt ?? 0) >= since && run.requestedBy === undefined && run.result);
    if (done) add(r, "change", `${nameOf(agent)} finished: ${done.result!.slice(0, 300)}`, "observation", { table: "agentRuns", id: done._id }, done.finishedAt!);
  }
}

export async function sharedContext(
  ctx: Ctx,
  input: { company: Doc<"companies">; agent: Agent | null; subject: Ref | null; sees: (conversation: Conversation) => boolean; since?: number; budgetChars?: number; entityKey?: string; now?: number },
): Promise<Shared> {
  const now = input.now ?? Date.now();
  const since = input.since ?? now - 7 * 24 * HOUR;
  const r: Reading = { ctx, company: input.company, now, items: [], missing: [], withheld: [], agent: input.agent };
  if (!input.subject) {
    if (!input.agent) r.missing.push("Say which record.");
    else {
      const company = await resolveAgentContext(ctx as QueryCtx, input.company._id, input.agent, { now, budgetChars: input.budgetChars ?? 3000 });
      for (const item of company.items) r.items.push({ topic: "record", text: item.text, kind: item.kind, source: item.source, asOf: item.asOf, stale: item.stale });
      r.missing.push(...company.missing);
    }
  } else {
    const lane = laneReason(input.agent, input.subject.table);
    if (lane) return { subject: keyOf(input.subject), items: [], missing: [], withheld: [lane], cut: 0, asOf: now };
    if (!(await readRecord(r, input.subject))) return { subject: keyOf(input.subject), items: [], missing: ["There is no such record in this company."], withheld: [], cut: 0, asOf: now };
    await sharedWork(r, input.subject, since, input.sees);
    await agentWork(r, input.subject, since);
    const memories = await ctx.db
      .query("agentMemories")
      .withIndex("by_company_entity", (q) => q.eq("companyId", input.company._id).eq("entityKey", keyOf(input.subject!)))
      .order("desc")
      .take(10);
    // A restricted memory is read only by a run about that record itself, as everywhere else (memory/store.ts).
    for (const row of memories.filter((one) => isLive(one, now) && readableFor(one, one.sensitivity === "restricted" ? (input.entityKey ?? null) : keyOf(input.subject!))).slice(0, 5)) add(r, "memory", memoryLine(row), row.source === "agent" ? "suggestion" : "owner_preference", { table: "agentMemories", id: row._id }, row.updatedAt);
  }
  const budget = input.budgetChars ?? 4000;
  const ordered = [...r.items].sort((a, b) => RANK[a.topic] - RANK[b.topic] || b.asOf - a.asOf);
  const items: SharedItem[] = [];
  let used = 0;
  for (const item of ordered) {
    if (used + item.text.length > budget) break;
    items.push(item);
    used += item.text.length;
  }
  return { subject: input.subject ? keyOf(input.subject) : "company", items, missing: [...new Set(r.missing)], withheld: [...new Set(r.withheld)], cut: ordered.length - items.length, asOf: now };
}

export type SubjectId = Id<"customers"> | Id<"jobs"> | Id<"cleaners">;
