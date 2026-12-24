/**
 * What is known about a record right now, for a workflow (catalog.ts names the facts). Read from the records each
 * agent already keeps, at the moment it is asked; nothing here is cached and nothing is written. A fact that can't be
 * told is null, never false.
 */
import type { Doc, Id, TableNames } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { activeSuppressions } from "../../compliance/permissions";
import { normalAddress } from "../../compliance/recipients";
import { applicantLinkState, liveApplicantLink } from "../../recruiter/links";
import { USABLE_CONTACT } from "../../recruiter/schema";
import { isEmail } from "../../text";
import { currentQuote, KIND_OF_SEGMENT, view } from "../../sales/agentOpportunity";
import { quoteService, quoteTotal } from "../../sales/agentQuotes";
import type { ProposalContent } from "../../sales/proposalContent";
import { staffing } from "../../dispatch/crew";
import { OPEN_STATUSES as OPEN_REQUESTS } from "../../clientCare/schema";
import type { Facts } from "./engine";
import type { RecordKind } from "./catalog";

type Ctx = QueryCtx | MutationCtx;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

export type Loaded = {
  kind: RecordKind;
  id: string;
  label: string;
  /** Where a person opens it. */
  path: string;
  facts: Facts;
  /** Records whose events say something changed here. */
  watch: string[];
  about: { table: AboutTable; id: string } | null;
  customer: Doc<"customers"> | null;
  opportunity: Doc<"salesOpportunities"> | null;
  application: Doc<"applications"> | null;
  job: Doc<"jobs"> | null;
  /** Imported from another product and not yet moved over: it follows the rules it was imported under. */
  imported: boolean;
};
type AboutTable = Extract<TableNames, "customers" | "jobs" | "applications" | "salesOpportunities" | "careRequests" | "prospectorOrganizations">;

const WORK_KIND = { residential: "home", commercial: "commercial", short_term_rental: "short_term_rental" } as const;
const kindOfCustomer = (customer: Doc<"customers"> | null) => (customer ? (customer.kind as string) : null);

/** The client wrote to the company, by any channel their record keeps, after this moment. */
async function clientReplied(ctx: Ctx, companyId: Id<"companies">, customerId: Id<"customers">, since: number): Promise<boolean> {
  const text = await ctx.db
    .query("inboundMessages")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId).gt("receivedAt", since))
    .first();
  if (text) return true;
  const requests = await ctx.db
    .query("careRequests")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .order("desc")
    .take(5);
  return requests.some((row) => row.origin !== "staff" && row.lastCustomerAt > since);
}

async function openComplaint(ctx: Ctx, companyId: Id<"companies">, customerId: Id<"customers">): Promise<boolean> {
  const requests = await ctx.db
    .query("careRequests")
    .withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", customerId))
    .order("desc")
    .take(20);
  return requests.some((row) => row.category === "complaint" && OPEN_REQUESTS.includes(row.status));
}

/** Reasons an address is closed because the person asked for it, or the carrier says they did. A bounce is not one. */
const ASKED_TO_STOP: readonly string[] = ["stop_keyword", "unsubscribe", "natural_language", "manual", "complaint", "provider_block"];

/** Whether this client asked not to be contacted, on their own phone or email. A stop on either ends a workflow for them. */
async function optedOut(ctx: Ctx, customer: Doc<"customers"> | null): Promise<boolean | null> {
  if (!customer) return null;
  for (const channel of ["sms", "email"] as const) {
    const address = normalAddress(channel, channel === "sms" ? customer.phone : customer.email);
    if (address && (await activeSuppressions(ctx, customer.companyId, channel, address)).some((row) => ASKED_TO_STOP.includes(row.reason))) return true;
  }
  return false;
}

/** Follow-ups this opportunity has had: messages that left, whoever's path planned them. */
async function followUpsSent(ctx: Ctx, opportunity: Doc<"salesOpportunities"> | null): Promise<number | null> {
  if (!opportunity) return 0;
  const rows = await ctx.db
    .query("messages")
    .withIndex("by_company_opportunity", (q) => q.eq("companyId", opportunity.companyId).eq("opportunityId", opportunity._id))
    .take(300);
  return rows.filter((row) => row.purpose === "sales_follow_up" && (row.status === "sent" || row.status === "delivered")).length;
}

const conversationFacts = async (ctx: Ctx, companyId: Id<"companies">, customer: Doc<"customers"> | null, opportunity: Doc<"salesOpportunities"> | null, since: number) => ({
  replied: opportunity ? (opportunity.lastInboundAt ?? 0) > since || (customer ? await clientReplied(ctx, companyId, customer._id, since) : false) : customer ? await clientReplied(ctx, companyId, customer._id, since) : null,
  with_person: Boolean(opportunity?.followUps === "paused") || customer?.conversationHeld !== undefined,
  opted_out: await optedOut(ctx, customer),
});

/** Reads one record. Null: it is gone, or isn't this company's. */
export async function loadRecord(ctx: Ctx, company: Doc<"companies">, kind: RecordKind, id: string, since: number, now = Date.now()): Promise<Loaded | null> {
  const mine = <T extends { companyId: Id<"companies"> }>(row: T | null): T | null => (row && row.companyId === company._id ? row : null);
  const base = { kind, id, about: null, customer: null, opportunity: null, application: null, job: null, imported: false };

  if (kind === "application") {
    const row = mine(await ctx.db.get(id as Id<"applications">));
    if (!row) return null;
    const applicant = await ctx.db.get(row.applicantId);
    const need = row.needId ? await ctx.db.get(row.needId) : null;
    const link = await liveApplicantLink(ctx, row, "apply");
    const sent = row.invitedAt ?? since;
    return {
      ...base,
      label: `${applicant?.name ?? "An applicant"}${need ? `, ${need.title}` : ""}`,
      path: `/app/agents/recruiter/applicants?open=${row._id}`,
      about: { table: "applications", id: row._id },
      application: row,
      watch: [row._id, row.applicantId, ...(row.needId ? [row.needId] : [])],
      facts: {
        submitted: row.submittedAt !== undefined,
        started: row.formStartedAt !== undefined,
        role_open: need ? need.status === "open" : null,
        role_closed: need ? need.status !== "open" : null,
        link_works: link !== null && applicantLinkState(link, now) === "active",
        email_works: USABLE_CONTACT.includes(row.contact.status) && Boolean(row.contact.address && isEmail(row.contact.address)) && row.contact.bouncedAt === undefined,
        question_waiting: row.questionSince !== undefined,
        // An application that moved past the form is a person's or Recruiter's next decision, not something to chase.
        ended: row.stage === "withdrawn" || row.stage === "closed" || row.redactedAt !== undefined,
        with_person: row.withPersonSince !== undefined,
        opted_out: applicant ? Boolean(applicant.doNotContact) : null,
        reminders_sent: row.followUpsSent,
        days_since_link: (now - sent) / DAY,
        role: need?.title ?? row.roleSeen ?? null,
      },
    };
  }

  if (kind === "quote") {
    const row = mine(await ctx.db.get(id as Id<"salesQuotes">));
    if (!row) return null;
    const customer = mine(await ctx.db.get(row.customerId));
    const opportunity = row.opportunityId ? mine(await ctx.db.get(row.opportunityId)) : null;
    const seen = opportunity ? view(opportunity) : null;
    const current = seen ? await currentQuote(ctx, seen) : null;
    return {
      ...base,
      label: `${customer?.name ?? "A customer"}, ${quoteService(row)}`,
      path: row.opportunityId ? `/app/agents/sales/pipeline?open=${row.opportunityId}` : "/app/agents/sales/pipeline",
      about: opportunity ? { table: "salesOpportunities", id: opportunity._id } : customer ? { table: "customers", id: customer._id } : null,
      customer,
      opportunity,
      watch: [row._id, row.customerId, ...(row.opportunityId ? [row.opportunityId] : [])],
      facts: {
        amount: quoteTotal(row),
        work_kind: seen ? WORK_KIND[seen.agent.kind] : kindOfCustomer(customer),
        service_pattern: row.kind === "one_time" ? "one_time" : "recurring",
        accepted: row.status === "accepted" || row.acceptance !== undefined,
        booked: opportunity?.stage === "won" || opportunity?.bookingId !== undefined,
        declined: row.status === "declined" || opportunity?.stage === "lost",
        // A reminder about a quote that a newer one replaced would name the wrong price.
        no_longer_valid: ["expired", "withdrawn", "superseded"].includes(row.status) || (row.status === "sent" && row.expiresAt <= now) || (current !== null && current._id !== row._id),
        ...(await conversationFacts(ctx, company._id, customer, opportunity, since)),
        days_left: (row.expiresAt - now) / DAY,
        follow_ups_sent: await followUpsSent(ctx, opportunity),
      },
    };
  }

  if (kind === "proposal") {
    const row = mine(await ctx.db.get(id as Id<"proposals">));
    if (!row) return null;
    const customer = mine(await ctx.db.get(row.customerId));
    const opportunity = row.opportunityId ? mine(await ctx.db.get(row.opportunityId)) : null;
    const version = await ctx.db
      .query("proposalVersions")
      .withIndex("by_proposal_version", (q) => q.eq("proposalId", row._id).eq("version", row.sentVersion || row.latestVersion))
      .unique();
    const content = version?.content as ProposalContent | undefined;
    const monthly = content?.totals.fixedMonthlyEstimateCents ?? null;
    const perVisit = content?.sites.every((site) => site.priceCents !== null) ? content.sites.reduce((sum, site) => sum + (site.priceCents ?? 0), 0) : null;
    return {
      ...base,
      label: `${customer?.name ?? "A customer"}, ${row.title}`,
      path: opportunity ? `/app/agents/sales/pipeline?open=${opportunity._id}` : "/app/agents/sales/quotes-proposals",
      about: opportunity ? { table: "salesOpportunities", id: opportunity._id } : customer ? { table: "customers", id: customer._id } : null,
      customer,
      opportunity,
      watch: [row._id, row.customerId, ...(row.opportunityId ? [row.opportunityId] : [])],
      facts: {
        // What the customer agrees to each month, plus the first charge: the larger of what the proposal says. Not known when a site has no price.
        amount: content && !content.totals.anyVariable && monthly !== null ? monthly + content.totals.initialCents : perVisit !== null ? perVisit + (content?.totals.initialCents ?? 0) : null,
        work_kind: opportunity ? WORK_KIND[KIND_OF_SEGMENT[opportunity.segment]] : kindOfCustomer(customer),
        accepted: row.status === "accepted",
        declined: row.status === "declined" || opportunity?.stage === "lost",
        no_longer_valid: ["expired", "withdrawn", "superseded"].includes(row.status) || ((row.status === "sent" || row.status === "changes_requested") && row.expiresAt !== undefined && row.expiresAt <= now),
        changes_requested: row.status === "changes_requested",
        viewed: row.firstViewedAt !== undefined,
        ...(await conversationFacts(ctx, company._id, customer, opportunity, since)),
        days_left: row.expiresAt === undefined ? null : (row.expiresAt - now) / DAY,
        follow_ups_sent: await followUpsSent(ctx, opportunity),
      },
    };
  }

  if (kind === "inquiry") {
    const row = mine(await ctx.db.get(id as Id<"salesOpportunities">));
    if (!row) return null;
    const customer = row.customerId ? mine(await ctx.db.get(row.customerId)) : null;
    const seen = view(row);
    const quote = seen ? await currentQuote(ctx, seen) : null;
    return {
      ...base,
      label: customer?.name ?? row.title,
      path: `/app/agents/sales/pipeline?open=${row._id}`,
      about: { table: "salesOpportunities", id: row._id },
      customer,
      opportunity: row,
      watch: [row._id, ...(row.customerId ? [row.customerId] : [])],
      facts: {
        work_kind: WORK_KIND[row.kind ?? KIND_OF_SEGMENT[row.segment]],
        estimate: quote ? quoteTotal(quote) : (row.estimateCents ?? null),
        quoted: (quote !== null && quote.sentAt !== undefined) || row.milestone === "proposal_sent" || row.stage === "won",
        won: row.stage === "won",
        lost: row.stage === "lost",
        answered: row.firstResponseAt !== undefined,
        ...(await conversationFacts(ctx, company._id, customer, row, since)),
        follow_ups_sent: await followUpsSent(ctx, row),
      },
    };
  }

  if (kind === "visit" || kind === "cover") {
    const request = kind === "cover" ? mine(await ctx.db.get(id as Id<"coverageRequests">)) : null;
    if (kind === "cover" && !request) return null;
    const job = mine(await ctx.db.get(request ? request.jobId : (id as Id<"jobs">)));
    if (!job) return null;
    const customer = mine(await ctx.db.get(job.customerId));
    const assignments = await ctx.db
      .query("assignments")
      .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
      .take(200);
    const shared = { ...base, customer, job, imported: job.migration?.held === true, about: { table: "jobs" as const, id: job._id }, path: `/app/agents/dispatch/dispatch-board?open=${job._id}`, label: `${customer?.name ?? "A client"}, ${job.serviceType}` };
    const hours_until = (job.startsAt - now) / HOUR;
    if (request) {
      const task = await ctx.db
        .query("tasks")
        .withIndex("by_company_key", (q) => q.eq("companyId", company._id).eq("key", `dispatch.cover:${job._id}`))
        .order("desc")
        .first();
      return {
        ...shared,
        watch: [request._id, job._id],
        facts: {
          work_kind: kindOfCustomer(customer),
          price: job.priceCents ?? null,
          hours_until,
          covered: request.status === "filled",
          search_ended: request.status === "unresolved",
          asked: new Set(assignments.filter((row) => row.coverageRequestId === request._id).map((row) => row.cleanerId)).size,
          cancelled: request.status === "cancelled" || job.status === "cancelled",
          // A person who took the visit's cover task over. Dispatch asking for a decision is not that.
          with_person: task?.withPersonSince !== undefined && task.status !== "done" && task.status !== "cancelled" && request.status === "open",
        },
      };
    }
    return {
      ...shared,
      watch: [job._id, job.customerId, ...assignments.filter((row) => row.status === "accepted" || row.status === "offered").map((row) => row._id as string)],
      facts: {
        work_kind: kindOfCustomer(customer),
        price: job.priceCents ?? null,
        hours_until,
        staffed: staffing(job, assignments).open === 0,
        arrived: assignments.some((row) => row.checkIn !== undefined),
        reported_done: job.completionReportedAt !== undefined || job.status === "completed",
        cancelled: job.status === "cancelled" || job.skipped === true,
        recurring: job.planId !== undefined,
        open_complaint: await openComplaint(ctx, company._id, job.customerId),
        replied: await clientReplied(ctx, company._id, job.customerId, since),
        with_person: customer?.conversationHeld !== undefined,
        opted_out: await optedOut(ctx, customer),
      },
    };
  }

  if (kind === "client") {
    const row = mine(await ctx.db.get(id as Id<"customers">));
    if (!row) return null;
    const ahead = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer_start", (q) => q.eq("companyId", company._id).eq("customerId", row._id).gt("startsAt", now))
      .take(20);
    const last = await ctx.db
      .query("jobs")
      .withIndex("by_company_customer_start", (q) => q.eq("companyId", company._id).eq("customerId", row._id).lte("startsAt", now))
      .order("desc")
      .take(20);
    const lastDone = last.find((job) => job.status === "completed" || job.completionReportedAt !== undefined);
    return {
      ...base,
      label: row.name,
      path: `/app/clients/${row._id}`,
      about: { table: "customers", id: row._id },
      customer: row,
      watch: [row._id],
      facts: {
        work_kind: kindOfCustomer(row),
        visit_ahead: ahead.some((job) => job.status !== "cancelled" && !job.skipped),
        open_complaint: await openComplaint(ctx, company._id, row._id),
        days_since_visit: lastDone ? (now - lastDone.startsAt) / DAY : null,
        former: row.relationship === "former" || row.archivedAt !== undefined,
        replied: await clientReplied(ctx, company._id, row._id, since),
        with_person: row.conversationHeld !== undefined,
        opted_out: await optedOut(ctx, row),
      },
    };
  }

  if (kind === "client_request") {
    const row = mine(await ctx.db.get(id as Id<"careRequests">));
    if (!row) return null;
    const customer = mine(await ctx.db.get(row.customerId));
    return {
      ...base,
      label: `${customer?.name ?? "A client"}: ${row.summary}`.slice(0, 120),
      path: `/app/agents/customer-care/requests?open=${row._id}`,
      about: { table: "careRequests", id: row._id },
      customer,
      job: row.jobId ? mine(await ctx.db.get(row.jobId)) : null,
      watch: [row._id, row.customerId],
      facts: {
        category: row.category,
        urgent: row.urgency === "urgent",
        answered: row.updatesSent > 0,
        resolved: row.status === "resolved" || row.status === "closed_no_action",
        with_person: row.owner.kind === "member",
      },
    };
  }

  const org = mine(await ctx.db.get(id as Id<"prospectorOrganizations">));
  if (!org) return null;
  const contacts = await ctx.db
    .query("prospectorContacts")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .take(50);
  const places = await ctx.db
    .query("prospectorLocations")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .take(100);
  return {
    ...base,
    label: org.name,
    path: `/app/agents/prospector/accounts?account=${org._id}`,
    about: { table: "prospectorOrganizations", id: org._id },
    watch: [org._id],
    facts: {
      interested: org.qualifiedAt !== undefined,
      asked_to_stop: org.stage === "do_not_contact" || contacts.some((row) => row.state === "opted_out" || row.state === "do_not_contact"),
      with_sales: org.owner === "sales",
      set_aside: org.stage === "set_aside" || org.setAsideReason !== undefined,
      paused: org.pausedAt !== undefined,
      locations: Math.max(1, places.length),
    },
  };
}
