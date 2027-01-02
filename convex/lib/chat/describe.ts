/**
 * One record in a few words, for whoever is asking: its label, what they may read of it, and where to open it. Company
 * Chat's tools, attached context and agents' shared work all use this one. Apart from the tools (tools.ts) so a screen that
 * only names records doesn't load every tool with them.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { jobAssignments } from "../dispatch/facts";
import { money } from "../dispatch/pay";
import { coverKey } from "../dispatch/workflow";
import { amountRequested, invoiceState, STATE_WORDS as FINANCE_STATE_WORDS } from "../finance/invoiceState";
import { qualityTaskHidden } from "../quality/cases";
import { isOwner, type Role } from "../roles";
import { view } from "../sales/agentOpportunity";
import { liveTaskByKey } from "../taskState";
import { clock, dayName } from "../time";
import { describeOpportunity, opportunityLink } from "./pipelineTools";
import type { Link, RecordRef } from "./schema";

/**
 * The tasks this person may see. A restricted Quality case's task names the customer and the concern, so it stays
 * with those who may see the case, in Chat as on the Tasks page and the overview (platform review P2-068).
 */
export async function visibleTasks(ctx: (QueryCtx | MutationCtx) & { role: Role; member?: Pick<Doc<"members">, "_id"> }, rows: Doc<"tasks">[]): Promise<Doc<"tasks">[]> {
  const out: Doc<"tasks">[] = [];
  for (const row of rows) if (!(await taskHidden(ctx, row))) out.push(row);
  return out;
}

/** Without a member to check against (a caller that names only a role), only the Owner sees a restricted case's task. */
export function taskHidden(ctx: (QueryCtx | MutationCtx) & { role: Role; member?: Pick<Doc<"members">, "_id"> }, task: Doc<"tasks">): Promise<boolean> {
  return qualityTaskHidden(ctx, task, { role: ctx.role, memberId: ctx.member?._id ?? ("" as Id<"members">) });
}

export async function nameOf(ctx: (QueryCtx | MutationCtx) & { company: Doc<"companies"> }, id: Id<"customers"> | Id<"cleaners"> | undefined): Promise<string> {
  if (!id) return "—";
  const row = await ctx.db.get(id);
  return row && row.companyId === ctx.company._id ? row.name : "Unknown";
}

export const when = (at: number, timezone: string) => `${dayName(at, timezone)} ${clock(at, timezone)}`;

export type RecordTable = "customers" | "properties" | "cleaners" | "jobs" | "tasks" | "applications" | "hiringNeeds" | "invoices" | "salesOpportunities";

/** A short, role-appropriate description of one record. Null when it is not this company's. Used for tools and attached context. */
export async function describeRecord(ctx: (QueryCtx | MutationCtx) & { company: Doc<"companies">; role: Role; member?: Pick<Doc<"members">, "_id"> }, table: RecordTable, id: string): Promise<{ label: string; data: Record<string, unknown>; record?: RecordRef; link?: Link } | null> {
  const tz = ctx.company.timezone;
  // Finance is the Owner's: anyone else gets nothing about an invoice, as if it were not there.
  if (table === "invoices" && !isOwner(ctx.role)) return null;
  const normalized = ctx.db.normalizeId(table, id);
  const row = normalized ? ((await ctx.db.get(normalized)) as (Doc<RecordTable> & { companyId: Id<"companies"> }) | null) : null;
  if (!row || row.companyId !== ctx.company._id) return null;
  switch (table) {
    case "customers": {
      const customer = row as Doc<"customers">;
      const properties = await ctx.db.query("properties").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20);
      const jobs = await ctx.db.query("jobs").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).order("desc").take(10);
      // What the profile shows this person, and no more: never access details, private notes or office notes; billing only for the Owner.
      const contacts = await ctx.db.query("clientContacts").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20);
      const plans = await ctx.db.query("servicePlans").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20);
      const planRows = [];
      for (const plan of plans.filter((p) => p.state !== "ended")) planRows.push({ planId: plan._id, service: (await ctx.db.get(plan.serviceId))?.name ?? "A service", kind: plan.kind, state: plan.state, cadence: plan.cadence, price: plan.priceCents === null ? "set per visit" : money(plan.priceCents), bookedThrough: plan.bookedThrough ?? null });
      const deals = (await ctx.db.query("salesOpportunities").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20)).filter((d) => d.stage !== "won" && d.stage !== "lost");
      const salesPlans = (await ctx.db.query("recurringPlans").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(20)).filter((p) => p.status !== "ended");
      const openTasks = await visibleTasks(ctx, (await ctx.db.query("tasks").withIndex("by_company_about", (q) => q.eq("companyId", ctx.company._id).eq("about.id", customer._id)).take(30)).filter((t) => t.status !== "done" && t.status !== "cancelled"));
      const invoices = isOwner(ctx.role) ? (await ctx.db.query("invoices").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).take(200)).filter((i) => i.status === "open") : [];
      return {
        label: `client ${customer.name}`,
        data: {
          customerId: customer._id,
          name: customer.name,
          type: customer.type ?? null,
          kind: customer.kind,
          status: customer.status,
          relationship: customer.relationship ?? (customer.status === "archived" ? "former" : "active"),
          email: customer.email ?? null,
          phone: customer.phone ?? null,
          communication: customer.communication ?? null,
          preferences: customer.preferences ?? null,
          contacts: contacts.filter((c) => c.status === "active").map((c) => ({ contactId: c._id, name: c.name, title: c.title ?? null, roles: c.roles, email: c.email ?? null, phone: c.phone ?? null })),
          properties: properties.map((p) => ({ propertyId: p._id, label: p.label ?? null, kind: p.kind, city: p.address.city, postalCode: p.address.postalCode, status: p.status })),
          plans: planRows,
          salesPlans: salesPlans.map((p) => ({ planId: p._id, status: p.status, startDate: p.startDate, endDate: p.endDate ?? null, billing: p.billing, managedIn: "Sales" })),
          openDeals: deals.map((d) => ({ opportunityId: d._id, title: d.title, stage: d.stage, milestone: d.milestone ?? null, nextAction: d.nextAction ?? null, nextActionAt: d.nextActionAt ? when(d.nextActionAt, tz) : null })),
          openTasks: openTasks.map((t) => ({ taskId: t._id, title: t.title, status: t.status, nextAction: t.nextAction ?? null })),
          recentVisits: jobs.map((job) => ({ jobId: job._id, when: when(job.startsAt, tz), service: job.serviceType, status: job.status, price: job.priceCents === undefined ? "not set" : money(job.priceCents) })),
          conversation: customer.conversationHeld ? "A person has taken over this client's conversation: do not draft agent follow-ups." : null,
          billing: isOwner(ctx.role) ? { openInvoices: invoices.length, owedCents: invoices.reduce((sum, i) => sum + Math.max(0, i.totals.balanceCents), 0) } : "Shown to the Owner only.",
          accessDetails: "Kept on the property page for Owners and Managers. Never shared in Chat.",
        },
        link: { href: `/app/clients/${customer._id}`, label: `Open ${customer.name}` },
      };
    }
    case "properties": {
      const property = row as Doc<"properties">;
      // Access instructions (codes, keys, alarms) and office notes never go into Chat, for any role.
      return {
        label: `property ${property.label ?? property.address.line1}`,
        data: { propertyId: property._id, customerId: property.customerId, customer: await nameOf(ctx, property.customerId), address: property.address, kind: property.kind, details: property.details ?? null, parking: property.parking ?? null, crewNotes: property.crewNotes ?? null, clientNotes: property.clientNotes ?? null, accessDetails: property.accessInstructions ? "On file. Kept on the property page for Owners and Managers; never shared in Chat." : "None on file." },
        link: { href: `/app/clients/${property.customerId}/properties/${property._id}`, label: "Open the property" },
      };
    }
    case "cleaners": {
      const cleaner = row as Doc<"cleaners">;
      const windows = await ctx.db.query("availabilityWindows").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.company._id).eq("cleanerId", cleaner._id)).take(30);
      const away = await ctx.db.query("timeOff").withIndex("by_company_cleaner_end", (q) => q.eq("companyId", ctx.company._id).eq("cleanerId", cleaner._id).gt("endsAt", Date.now())).take(20);
      return {
        label: `cleaner ${cleaner.name}`,
        data: {
          cleanerId: cleaner._id,
          name: cleaner.name,
          status: cleaner.status,
          engagement: cleaner.engagement,
          skills: cleaner.skills,
          serviceAreas: cleaner.serviceAreas,
          availability: windows.map((w) => ({ weekday: w.weekday, from: w.startMinute, to: w.endMinute })),
          timeAway: away.map((row) => ({ timeOffId: row._id, from: when(row.startsAt, tz), until: when(row.endsAt, tz) })),
          // Pay is the Owner's to see.
          pay: isOwner(ctx.role) ? (cleaner.pay ?? null) : "Shown to the Owner only.",
        },
        link: { href: "/app/cleaners", label: "Cleaners" },
      };
    }
    case "jobs": {
      const job = row as Doc<"jobs">;
      const assignments = await jobAssignments(ctx, job);
      const crew = await Promise.all(assignments.map(async (a) => ({ assignmentId: a._id, cleanerId: a.cleanerId, cleaner: await nameOf(ctx, a.cleanerId), status: a.status })));
      const task = await liveTaskByKey(ctx, ctx.company._id, coverKey(job._id));
      return {
        label: `the visit on ${when(job.startsAt, tz)}`,
        data: { jobId: job._id, customerId: job.customerId, propertyId: job.propertyId, when: when(job.startsAt, tz), ends: clock(job.endsAt, tz), customer: await nameOf(ctx, job.customerId), service: job.serviceType, scope: job.scope, status: job.status, price: job.priceCents === undefined ? "not set" : money(job.priceCents), requiredCrew: job.requiredCrew ?? 1, crew, coverageTask: task ? { status: task.status, nextAction: task.nextAction ?? null } : null },
        record: { kind: "job", id: job._id },
      };
    }
    case "tasks": {
      const task = row as Doc<"tasks">;
      // A restricted Quality case's task reads as not there to someone who may not see the case.
      if (await taskHidden(ctx, task)) return null;
      return { label: `task "${task.title}"`, data: { taskId: task._id, agent: task.agent, title: task.title, status: task.status, nextAction: task.nextAction ?? null, due: when(task.dueAt, tz), question: task.openQuestion ?? null, completionCondition: task.completionCondition, outcome: task.outcome ?? null }, record: { kind: "task", id: task._id } };
    }
    case "applications": {
      const application = row as Doc<"applications">;
      const applicant = await ctx.db.get(application.applicantId);
      const need = application.needId ? await ctx.db.get(application.needId) : null;
      return { label: `the application from ${applicant?.name ?? "an applicant"}`, data: { applicationId: application._id, applicant: applicant?.name ?? null, role: need?.title ?? application.roleSeen ?? null, stage: application.stage, nextAction: application.nextAction ?? null }, link: { href: "/app/agents/recruiter/applicants", label: "Applicants" } };
    }
    case "invoices": {
      const invoice = row as Doc<"invoices">;
      const now = Date.now();
      return {
        label: `invoice ${invoice.number ?? "(draft)"}`,
        data: { invoiceId: invoice._id, number: invoice.number ?? null, customer: await nameOf(ctx, invoice.customerId), state: FINANCE_STATE_WORDS[invoiceState(invoice, now)], total: money(invoice.totals.totalCents), balance: money(invoice.totals.balanceCents), askingFor: money(amountRequested(invoice)), processing: money(invoice.totals.processingCents), due: invoice.dueAt ? when(invoice.dueAt, tz) : null, note: "Use explain_invoice for payments, credits and messages." },
        link: { href: `/app/finance?tab=invoices&invoice=${invoice._id}`, label: `Open ${invoice.number ?? "the invoice"}` },
      };
    }
    case "salesOpportunities": {
      const opportunity = view(row as Doc<"salesOpportunities">);
      if (!opportunity) return null;
      const described = await describeOpportunity(ctx, opportunity, "full");
      return { label: `the sales opportunity for ${described.customer}`, data: described, link: opportunityLink(opportunity._id, described.customer) };
    }
    case "hiringNeeds": {
      const need = row as Doc<"hiringNeeds">;
      return { label: `the role "${need.title}"`, data: { needId: need._id, title: need.title, status: need.status, openings: need.openings, engagement: need.engagement, location: need.location, payApproved: Boolean(need.compensation), pay: isOwner(ctx.role) ? (need.compensation?.pay ?? null) : need.compensation ? "Approved; shown to the Owner." : null }, link: { href: "/app/agents/recruiter/hiring-needs", label: "Hiring Needs" } };
    }
  }
}

/** A count that stopped at the most that is read: "100 or more", never "100" as if it were all. */
export const atLeast = (count: number, most: number): string | number => (count >= most ? `${most} or more` : count);
