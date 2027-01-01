/**
 * All workflows in one place (docs/workflows/10-all-workflows.md): every workflow the company has, where it stands,
 * and the work running under a published revision, record by record, with what a person can do about each one. It
 * reads the agents' own records and links to them; each intervention is the agent's own (taking a visit or an
 * application over, handing it back, cancelling a reminder), checked again by that agent when it is used.
 *
 * The workflows themselves are still built in each agent's Playbook: this page finds them, it doesn't edit them.
 */
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { memberMayUse } from "./lib/areas";
import { agentAccessFor } from "./lib/billing/entitlements";
import { workflowBuilders, type MemberAccess } from "./lib/builders";
import { coverKey } from "./lib/dispatch/workflow";
import { liveTaskByKey } from "./lib/taskState";
import { IN_FLIGHT_LIMIT, workflowState } from "./lib/workflows/store";
import { workflowsOn } from "./lib/dispatch/coverRule";
import { CALLOUT_AUTHORING } from "./workflows";
import { QUOTE_AUTHORING } from "./workflowsSales";
import { APPLICATION_AUTHORING } from "./workflowsRecruiter";
import { COMPLAINT_AUTHORING } from "./workflowsCare";
import { RETURN_OFFER_AUTHORING } from "./workflowsRetention";
import { OPEN_STATUSES } from "./lib/clientCare/schema";
import type { WorkflowAuthoring } from "./lib/workflows/authoring";
import { quoteReminderDesign } from "./lib/sales/quoteRule";
import { openFinding } from "./lib/recruiter/findings";
import { nextReminderAttempt } from "./lib/recruiter/reminderRule";
import { QUOTE_REMINDER_SPEC, withoutPersonalLine } from "./lib/workflows/messageDesign";

/**
 * The words a waiting reminder will use, for a person to change before it goes: their own, if they already changed
 * them, else the published wording's template (Sales fills in the quote's details when it goes).
 */
type Wording = { subject: string; body: string; edited: boolean; editedBy: string | null };

/**
 * The next reminder Recruiter has prepared for an applicant: its words, for a person to change through Recruiter's own
 * control (recruiterFindings.saveDraft), and whether it can be skipped (not the last one).
 */
type ApplicantReminder = { findingId: Id<"recruiterFindings">; attempt: number; of: number; dueAt: number | null; subject: string; body: string; edited: boolean; canSkip: boolean };

const { workflowQuery } = workflowBuilders();

/** How many records of each kind the page lists. The count above each list says when there are more. */
const SHOWN = 50;

type Entry = WorkflowAuthoring<unknown>;
const ENTRIES = [CALLOUT_AUTHORING, QUOTE_AUTHORING, APPLICATION_AUTHORING, COMPLAINT_AUTHORING, RETURN_OFFER_AUTHORING] as unknown as readonly Entry[];

/** The agents whose work is not a workflow yet, and what they follow instead. */
const PLAYBOOK_AGENTS = [
  { agent: "quality", name: "Quality", href: "/app/agents/quality/playbook", words: "Reviews, evidence requests and corrections follow Quality's Playbook." },
  { agent: "marketing", name: "Marketing", href: "/app/agents/marketing/playbook", words: "Campaigns and content plans are drafts a person reviews. Ads are set up by a person." },
] as const;

type Running =
  | { kind: "cover"; id: Id<"jobs">; who: string; when: number; revision: number; withPerson: boolean; next: string }
  | { kind: "quote_reminder"; id: Id<"salesFollowUps">; record: Id<"salesOpportunities">; who: string; when: number; revision: number; withPerson: boolean; next: string; wording: Wording; canSkip: boolean }
  | { kind: "applicant"; id: Id<"applications">; who: string; when: number; revision: number; withPerson: boolean; next: string; reminder: ApplicantReminder | null }
  | { kind: "complaint"; id: Id<"careRequests">; who: string; when: number; revision: number; withPerson: boolean; next: string }
  | { kind: "return_offer"; id: Id<"retentionCases">; who: string; when: number; revision: number; withPerson: boolean; next: string };

async function nameOf(ctx: QueryCtx, customerId: Id<"customers"> | undefined): Promise<string> {
  const customer = customerId ? await ctx.db.get(customerId) : null;
  return customer?.name ?? "A customer";
}

async function covers(ctx: QueryCtx, companyId: Id<"companies">): Promise<Running[]> {
  const open = await ctx.db
    .query("coverageRequests")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "open"))
    .take(IN_FLIGHT_LIMIT + 1);
  const out: Running[] = [];
  for (const row of open.filter((one) => one.rule && !one.workflowRunId).slice(0, SHOWN)) {
    const job = await ctx.db.get(row.jobId);
    if (!job) continue;
    const task = await liveTaskByKey(ctx, companyId, coverKey(job._id));
    const withPerson = task?.withPersonSince !== undefined && task?.withPersonSince !== null;
    out.push({ kind: "cover", id: job._id, who: await nameOf(ctx, job.customerId), when: job.startsAt, revision: row.rule!.revision, withPerson, next: withPerson ? "You have this visit. Dispatch asks nobody until you hand it back." : "Dispatch is finding cover for this visit." });
  }
  return out;
}

async function quoteReminders(ctx: QueryCtx, companyId: Id<"companies">): Promise<Running[]> {
  const waiting = await ctx.db
    .query("salesFollowUps")
    .withIndex("by_company_status_due", (q) => q.eq("companyId", companyId).eq("status", "scheduled"))
    .take(IN_FLIGHT_LIMIT + 1);
  const out: Running[] = [];
  for (const row of waiting.filter((one) => one.purpose === "quote" && one.rule).slice(0, SHOWN)) {
    const opportunity = await ctx.db.get(row.opportunityId);
    const withPerson = opportunity?.followUps === "paused";
    out.push({
      kind: "quote_reminder",
      id: row._id,
      record: row.opportunityId,
      who: await nameOf(ctx, row.customerId),
      when: row.dueAt,
      revision: row.rule!.revision,
      withPerson,
      next: `Quote reminder ${row.attempt} of ${row.maxAttempts}.${row.personWording ? " In a person's own words." : ""}`,
      wording: await quoteWording(ctx, row),
      canSkip: row.attempt < row.maxAttempts && !withPerson,
    });
  }
  return out;
}

async function quoteWording(ctx: QueryCtx, row: Doc<"salesFollowUps">): Promise<Wording> {
  if (row.personWording) {
    const member = await ctx.db.get(row.personWording.by);
    return { subject: row.personWording.subject, body: row.personWording.body, edited: true, editedBy: member?.name ?? null };
  }
  const company = await ctx.db.get(row.companyId);
  const design = company ? quoteReminderDesign(company, row.rule) : { mode: "standard" as const };
  const own = (design.mode === "exact" || design.mode === "personalize") && design.body;
  return { subject: (own && design.subject) || QUOTE_REMINDER_SPEC.standard.subject, body: own ? withoutPersonalLine(design.body!) : QUOTE_REMINDER_SPEC.standard.body, edited: false, editedBy: null };
}

async function applicants(ctx: QueryCtx, companyId: Id<"companies">): Promise<Running[]> {
  const invited = await ctx.db
    .query("applications")
    .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", "invited"))
    .take(IN_FLIGHT_LIMIT + 1);
  const out: Running[] = [];
  for (const row of invited.filter((one) => one.reminderRule && !one.reminderRule.endedAt).slice(0, SHOWN)) {
    const [applicant, need] = await Promise.all([ctx.db.get(row.applicantId), row.needId ? ctx.db.get(row.needId) : null]);
    const planned = row.reminderRule!.hours.length;
    const withPerson = row.withPersonSince !== undefined;
    out.push({
      kind: "applicant",
      id: row._id,
      who: `${applicant?.name ?? "An applicant"}${need ? `, ${need.title}` : ""}`,
      when: row.invitedAt ?? row.appliedAt,
      revision: row.reminderRule!.revision,
      withPerson,
      next: withPerson
        ? "You have this application. Recruiter sends nothing until you hand it back."
        : `${Math.min(row.followUpsSent, planned)} of ${planned} ${planned === 1 ? "reminder" : "reminders"} sent${row.remindersSkipped ? `, ${row.remindersSkipped} skipped` : ""}; the form isn't finished yet.`,
      reminder: withPerson ? null : await preparedReminder(ctx, row, planned),
    });
  }
  return out;
}

async function preparedReminder(ctx: QueryCtx, application: Doc<"applications">, planned: number): Promise<ApplicantReminder | null> {
  const finding = await openFinding(ctx, application._id);
  const prepared = finding?.prepared;
  if (!finding || !prepared || prepared.kind !== "reminder" || (finding.status !== "scheduled" && finding.status !== "ready")) return null;
  const attempt = prepared.attempt ?? nextReminderAttempt(application);
  return { findingId: finding._id, attempt, of: planned, dueAt: finding.scheduledFor ?? null, subject: prepared.subject, body: prepared.body, edited: prepared.writtenBy === "person", canSkip: attempt < planned };
}

async function complaints(ctx: QueryCtx, companyId: Id<"companies">): Promise<Running[]> {
  const out: Running[] = [];
  for (const status of OPEN_STATUSES) {
    const rows = await ctx.db
      .query("careRequests")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(IN_FLIGHT_LIMIT + 1);
    for (const row of rows) {
      if (row.category !== "complaint" || !row.complaintRule || out.length >= SHOWN) continue;
      const withPerson = row.owner.kind === "member";
      const checkIns = row.complaintRule.waits.length - 1;
      out.push({
        kind: "complaint",
        id: row._id,
        who: row.authority.name,
        when: row.createdAt,
        revision: row.complaintRule.revision,
        withPerson,
        next: withPerson
          ? "You have this request. Care writes nothing to the client until you hand it back."
          : row.status === "waiting_owner"
            ? "Waiting on you: the review is taking longer than promised."
            : `${Math.min(row.complaintCheckIns ?? 0, checkIns)} of ${checkIns} ${checkIns === 1 ? "check-in" : "check-ins"} sent; Quality and Retention are reviewing.`,
      });
    }
  }
  return out;
}

async function returnOffers(ctx: QueryCtx, companyId: Id<"companies">): Promise<Running[]> {
  const rows = await ctx.db
    .query("retentionCases")
    .withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "reactivation"))
    .order("desc")
    .take(IN_FLIGHT_LIMIT + 1);
  const out: Running[] = [];
  for (const row of rows.filter((one) => one.status !== "closed" && one.returnOfferRule && !one.returnOfferRule.endedAt).slice(0, SHOWN)) {
    const withPerson = row.heldBy !== undefined;
    out.push({ kind: "return_offer", id: row._id, who: await nameOf(ctx, row.customerId), when: row.createdAt, revision: row.returnOfferRule!.revision, withPerson, next: withPerson ? "You have this case. Retention sends nothing until you hand it back." : row.needs ?? row.doing });
  }
  return out;
}

const RUNNING: Record<string, (ctx: QueryCtx, companyId: Id<"companies">) => Promise<Running[]>> = {
  callout_cover: covers,
  quote_follow_up: quoteReminders,
  application_reminders: applicants,
  complaint_handling: complaints,
  return_offers: returnOffers,
};

function included(company: Doc<"companies">, agent: string): boolean {
  return agentAccessFor(company, agent as Parameters<typeof agentAccessFor>[1]).executable;
}

/** May this person see this workflow: their plan has the agent and their role reaches its area. */
function visible(ctx: QueryCtx & MemberAccess, entry: Entry): boolean {
  return included(ctx.company, entry.contract.agent) && memberMayUse(ctx.member, ctx.role, entry.area);
}

export const overview = workflowQuery({
  args: {},
  handler: async (ctx) => {
    const company = ctx.company;
    const workflows = [];
    for (const entry of ENTRIES.filter((one) => visible(ctx, one))) {
      const state = await workflowState(ctx, company, entry.def);
      const running = state.live.revision > 0 || state.inFlight.count > 0 ? await RUNNING[entry.name](ctx, company._id) : [];
      workflows.push({
        name: entry.name,
        title: entry.contract.title,
        agent: entry.agentName,
        href: entry.href,
        reaches: entry.contract.reaches.words,
        liveRevision: state.live.revision,
        paused: state.paused !== null,
        held: state.paused?.held === true && !state.paused.stopped,
        stopped: Boolean(state.paused?.stopped),
        draftVersion: state.draft?.version ?? null,
        inFlight: state.inFlight,
        running,
      });
    }
    return {
      enabled: workflowsOn(company),
      timezone: company.timezone,
      workflows,
      playbookOnly: PLAYBOOK_AGENTS.filter((row) => included(company, row.agent)).map(({ agent, name, href, words }) => ({ agent, name, href, words })),
    };
  },
});
