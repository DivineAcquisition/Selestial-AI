/**
 * Results by revision for each workflow (docs/workflows/14-results-and-rollout.md). Each reader counts the agent's
 * own records pinned to a published revision and started in the last WINDOW_DAYS, one row per record, and
 * lib/workflows/measure.ts turns them into counts, rates and a comparison. Nothing here changes a record.
 *
 * Owners and Managers see a workflow's results when their plan has its agent and their role reaches its area, the
 * same as All workflows.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { memberMayUse } from "./lib/areas";
import { agentAccessFor } from "./lib/billing/entitlements";
import { workflowBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { rateCardAt } from "./lib/messagingBilling/rates";
import { STAGES as APPLICATION_STAGES } from "./lib/recruiter/schema";
import { measure, WINDOW_DAYS, type Definitions, type MeasuredRow, type Results } from "./lib/workflows/measure";
import { CALLOUT_AUTHORING } from "./workflows";
import { QUOTE_AUTHORING } from "./workflowsSales";
import { APPLICATION_AUTHORING } from "./workflowsRecruiter";
import { COMPLAINT_AUTHORING } from "./workflowsCare";
import { RETURN_OFFER_AUTHORING } from "./workflowsRetention";
import type { WorkflowAuthoring } from "./lib/workflows/authoring";

const { workflowQuery } = workflowBuilders();

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;
/** The most records one reader reads for one status or stage. Results say they are partial past it. */
const READ_LIMIT = 500;

type Reader = { definitions: Definitions; outcomeWords: string; priced: boolean; rows: (ctx: QueryCtx, companyId: Id<"companies">, since: number) => Promise<{ rows: MeasuredRow[]; partial: boolean }> };

const COST = "An estimate: messages sent times today's price of one text. Emails and longer texts can cost more.";

// ── Dispatch: callout cover ──────────────────────────────────────────────────────────────────────────

const callout: Reader = {
  definitions: {
    starts: "Visits that lost their cleaner while a revision was live: one per cover request.",
    outcome: "Covered before the visit started, out of the covers that finished (filled or left to a person). Cancelled visits are not counted.",
    window: `Cover requests opened in the last ${WINDOW_DAYS} days.`,
    dedupe: "One cover request per visit and lost place; a second ask to another cleaner is the same start.",
    cost: "Not counted here: offers to cleaners are billed with Dispatch's usage.",
  },
  outcomeWords: "Covered before the visit",
  priced: false,
  rows: async (ctx, companyId, since) => {
    const rows: MeasuredRow[] = [];
    let partial = false;
    for (const status of ["open", "filled", "unresolved", "cancelled"] as const) {
      const found = await ctx.db
        .query("coverageRequests")
        .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status).gte("openedAt", since))
        .take(READ_LIMIT + 1);
      partial ||= found.length > READ_LIMIT;
      for (const row of found.slice(0, READ_LIMIT)) {
        if (!row.rule) continue;
        const job = status === "filled" ? await ctx.db.get(row.jobId) : null;
        rows.push({
          revision: row.rule.revision,
          test: row.rule.test,
          startedAt: row.openedAt,
          state: status === "open" ? "open" : status === "filled" ? "finished" : status === "unresolved" ? "unresolved" : "stopped",
          outcome: status === "filled" && row.resolvedAt !== undefined && job !== null && row.resolvedAt <= job.startsAt,
          messages: 0,
        });
      }
    }
    return { rows, partial };
  },
};

// ── Sales: quote follow-up ───────────────────────────────────────────────────────────────────────────

const quote: Reader = {
  definitions: {
    starts: "Quoted deals whose reminders ran under a revision: one per deal, however many reminders it got.",
    outcome: "Deals won, out of the deals whose reminders finished. Won while the reminders ran, which is not proof the reminders won them.",
    window: `Deals whose first pinned reminder was planned in the last ${WINDOW_DAYS} days.`,
    dedupe: "Reminders are grouped by deal; the revision is the one the first reminder was planned under.",
    cost: COST,
  },
  outcomeWords: "Deals won",
  priced: true,
  rows: async (ctx, companyId, since) => {
    const byDeal = new Map<Id<"salesOpportunities">, Doc<"salesFollowUps">[]>();
    let partial = false;
    for (const status of ["scheduled", "sent", "proposed", "skipped", "cancelled", "stopped", "failed"] as const) {
      const found = await ctx.db
        .query("salesFollowUps")
        .withIndex("by_company_status_due", (q) => q.eq("companyId", companyId).eq("status", status).gte("dueAt", since))
        .take(READ_LIMIT + 1);
      partial ||= found.length > READ_LIMIT;
      for (const row of found.slice(0, READ_LIMIT)) if (row.purpose === "quote" && row.rule) byDeal.set(row.opportunityId, [...(byDeal.get(row.opportunityId) ?? []), row]);
    }
    const rows: MeasuredRow[] = [];
    for (const [dealId, reminders] of byDeal) {
      const first = reminders.reduce((a, b) => (a.createdAt <= b.createdAt ? a : b));
      if (first.createdAt < since) continue;
      const deal = await ctx.db.get(dealId);
      const open = reminders.some((row) => row.status === "scheduled" || row.status === "proposed");
      const decided = deal?.stage === "won" || deal?.stage === "lost";
      rows.push({
        revision: first.rule!.revision,
        test: first.rule!.test,
        startedAt: first.createdAt,
        state: open ? "open" : decided ? "finished" : reminders.some((row) => row.status === "cancelled") ? "stopped" : "unresolved",
        outcome: deal?.stage === "won",
        messages: reminders.filter((row) => row.status === "sent").length,
      });
    }
    return { rows, partial };
  },
};

// ── Recruiter: application reminders ─────────────────────────────────────────────────────────────────

const AFTER_SUBMIT: ReadonlySet<string> = new Set(APPLICATION_STAGES.slice(APPLICATION_STAGES.indexOf("application_submitted")));

const applications: Reader = {
  definitions: {
    starts: "Applicants invited while a revision was live: one per application.",
    outcome: "Applications completed, out of the applicants whose reminders finished.",
    window: `Applicants invited in the last ${WINDOW_DAYS} days.`,
    dedupe: "One row per application; every reminder to the same applicant counts towards it.",
    cost: COST,
  },
  outcomeWords: "Applications completed",
  priced: true,
  rows: async (ctx, companyId, since) => {
    const rows: MeasuredRow[] = [];
    let partial = false;
    for (const stage of APPLICATION_STAGES) {
      const found = await ctx.db
        .query("applications")
        .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage))
        .take(READ_LIMIT + 1);
      partial ||= found.length > READ_LIMIT;
      for (const row of found.slice(0, READ_LIMIT)) {
        if (!row.reminderRule || row.invitedAt === undefined || row.invitedAt < since) continue;
        const submitted = row.submittedAt !== undefined || AFTER_SUBMIT.has(stage);
        const waiting = stage === "invited" || stage === "application_started";
        rows.push({
          revision: row.reminderRule.revision,
          test: row.reminderRule.test,
          startedAt: row.invitedAt,
          state: submitted ? "finished" : waiting ? (row.withPersonSince !== undefined ? "unresolved" : "open") : "stopped",
          outcome: submitted,
          replied: submitted || row.questionSince !== undefined,
          messages: row.followUpsSent,
        });
      }
    }
    return { rows, partial };
  },
};

// ── Care: complaint handling ─────────────────────────────────────────────────────────────────────────

const complaints: Reader = {
  definitions: {
    starts: "Complaints Care acknowledged while a revision was live: one per request.",
    outcome: "Resolved with the client, out of the complaints that finished (resolved, or waiting on the Owner after the last check-in).",
    window: `Complaints acknowledged in the last ${WINDOW_DAYS} days.`,
    dedupe: "One row per request; a client writing again adds to the same request.",
    cost: COST,
  },
  outcomeWords: "Resolved",
  priced: true,
  rows: async (ctx, companyId, since) => {
    const found = await ctx.db
      .query("careRequests")
      .withIndex("by_company_updated", (q) => q.eq("companyId", companyId).gte("updatedAt", since))
      .take(READ_LIMIT * 4 + 1);
    const rows: MeasuredRow[] = [];
    for (const row of found.slice(0, READ_LIMIT * 4)) {
      if (row.category !== "complaint" || !row.complaintRule || row.createdAt < since) continue;
      rows.push({
        revision: row.complaintRule.revision,
        test: row.complaintRule.test,
        startedAt: row.createdAt,
        state: row.status === "resolved" ? "finished" : row.status === "closed_no_action" ? "stopped" : row.status === "waiting_owner" ? "unresolved" : "open",
        outcome: row.status === "resolved",
        // The acknowledgment and each check-in.
        messages: 1 + (row.complaintCheckIns ?? 0),
      });
    }
    return { rows, partial: found.length > READ_LIMIT * 4 };
  },
};

// ── Retention: return offers ─────────────────────────────────────────────────────────────────────────

const CAME_BACK: ReadonlySet<string> = new Set(["reactivated", "recurring_started", "subsequent_service_completed"]);

const returnOffers: Reader = {
  definitions: {
    starts: "Former customers Retention prepared an offer for while a revision was live: one per case.",
    outcome: "Came back (a service completed after the offer), out of the offers that finished. Associated with the offer, not proof it caused the return.",
    window: `Offers prepared in the last ${WINDOW_DAYS} days.`,
    dedupe: "One case per former customer; the follow-up is part of the same case.",
    cost: COST,
  },
  outcomeWords: "Came back",
  priced: true,
  rows: async (ctx, companyId, since) => {
    const found = await ctx.db
      .query("retentionCases")
      .withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "reactivation"))
      .order("desc")
      .take(READ_LIMIT + 1);
    // How long each decided offer waited for a person. The action lets go of its approval once decided, so the
    // decided approvals are read by what they were about.
    const waited = new Map<string, number>();
    for (const status of ["approved", "changed", "skipped"] as const) {
      const decided = await ctx.db
        .query("approvals")
        .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", status).gte("decideBy", since))
        .take(READ_LIMIT);
      for (const approval of decided) {
        if (approval.action !== "retention.reactivation_offer" || approval.decidedAt === undefined || approval.proposal?.kind !== "retention_action") continue;
        waited.set(approval.proposal.actionId, (approval.decidedAt - approval.createdAt) / HOUR);
      }
    }
    const rows: MeasuredRow[] = [];
    for (const row of found.slice(0, READ_LIMIT)) {
      if (!row.returnOfferRule || row.createdAt < since) continue;
      const actions = await ctx.db
        .query("retentionActions")
        .withIndex("by_company_case", (q) => q.eq("companyId", companyId).eq("caseId", row._id))
        .take(20);
      const offers = actions.filter((action) => action.kind === "return_offer");
      const approvalHours = offers.flatMap((action) => (waited.has(action._id) ? [waited.get(action._id)!] : []));
      const code = row.outcome?.code;
      const replied = code === "handled_by_person" || (row.status === "needs_attention" && (row.doing ?? "").startsWith("They wrote"));
      const declined = offers.length > 0 && offers.every((action) => action.status === "declined" || action.status === "cancelled");
      rows.push({
        revision: row.returnOfferRule.revision,
        test: row.returnOfferRule.test,
        startedAt: row.createdAt,
        // A case waiting on the approval of its own offer is still running; one that needs a person for anything else
        // came to a person.
        state: row.status === "closed" ? (declined || code === "declined_contact" ? "stopped" : "finished") : replied || (row.status === "needs_attention" && !offers.some((action) => action.status === "awaiting_approval")) ? "unresolved" : "open",
        outcome: code !== undefined && CAME_BACK.has(code),
        replied,
        messages: offers.filter((action) => action.status === "done").length,
        approvalHours,
      });
    }
    return { rows, partial: found.length > READ_LIMIT };
  },
};

const READERS: Record<string, Reader> = { callout_cover: callout, quote_follow_up: quote, application_reminders: applications, complaint_handling: complaints, return_offers: returnOffers };
const ENTRIES = [CALLOUT_AUTHORING, QUOTE_AUTHORING, APPLICATION_AUTHORING, COMPLAINT_AUTHORING, RETURN_OFFER_AUTHORING] as unknown as readonly WorkflowAuthoring<unknown>[];

/** What a workflow's reader needs to count its starts, for one-setting tests (convex/workflowsTests.ts) as well. */
export function readerFor(workflow: string): { outcomeWords: string; textCents: (now: number) => number | null; rows: Reader["rows"] } | null {
  const reader = READERS[workflow];
  if (!reader) return null;
  return { outcomeWords: reader.outcomeWords, textCents: (now) => (reader.priced ? rateCardAt(now).rates.sms_out / 100 : null), rows: reader.rows };
}

/** One workflow's results by revision, for the last WINDOW_DAYS; null when the plan or role doesn't reach it. */
export const results = workflowQuery({
  args: { workflow: v.string() },
  handler: async (ctx, args): Promise<(Results & { title: string; outcomeWords: string; partial: boolean }) | null> => {
    const entry = ENTRIES.find((one) => one.name === args.workflow);
    const reader = READERS[args.workflow];
    if (!entry || !reader) throw userError("There is no workflow by that name.");
    const reachable = agentAccessFor(ctx.company, entry.contract.agent as Parameters<typeof agentAccessFor>[1]).executable && memberMayUse(ctx.member, ctx.role, entry.area);
    if (!reachable) return null;
    const now = Date.now();
    const since = now - WINDOW_DAYS * DAY;
    const { rows, partial } = await reader.rows(ctx, ctx.companyId, since);
    const textCents = reader.priced ? rateCardAt(now).rates.sms_out / 100 : null;
    return { ...measure(rows, { since, definitions: reader.definitions, textCents, outcomeWords: reader.outcomeWords }), title: entry.contract.title, outcomeWords: reader.outcomeWords, partial };
  },
});
