/**
 * What a campaign's people went on to do, from the company's own records (docs/marketing/04-meta-ads.md, "Numbers"): asked,
 * qualified, asked for a time, confirmed, cancelled, cleaned, and paid. Kept beside what the ad platform reported and never
 * added to it.
 *
 *  - A person counts once, by the first campaign their own record named. Coming back changes nothing.
 *  - A request for a time or a walkthrough isn't a booking. A walkthrough is counted on its own and is never a cleaning.
 *  - Collected money is what arrived on invoices for the work this campaign booked, recurring visits included, less what
 *    was given back. A price on a job isn't money.
 *  - A new paying customer is one whose first payment to the company, ever, was for that work, and who still has something
 *    paid after refunds.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { qualifiedOpportunity } from "./funnel";

type Ctx = QueryCtx | MutationCtx;

/** Selestial's payments are taken in US dollars. An ad account in another currency is never divided into them. */
export const COMPANY_CURRENCY = "USD";

export type Person = {
  kind: "booking_session" | "inquiry";
  recordId: string;
  at: number;
  name: string;
  customerId: string | null;
  qualified: boolean;
  requested: boolean;
  walkthrough: boolean;
  /** One entry per visit or booking agreed, by what names it, so the same one found twice counts once. */
  bookings: { key: string; status: "confirmed" | "cancelled" | "completed"; at: number | null }[];
  responseMinutes: number | null;
  /** Net of refunds, on this campaign's work. */
  collectedCents: number;
  refundedCents: number;
  firstTime: boolean;
  payments: { id: string; amountCents: number; refundedCents: number; at: number }[];
  opportunityId: Id<"salesOpportunities"> | null;
};

export type Outcomes = {
  /** Requests in Sales. */
  inquiries: number;
  /** Everyone who asked for work: the inquiries, and those who finished a request or a booking on your page. */
  asked: number;
  /** Of those, how many have a confirmed cleaning that wasn't cancelled. */
  askedAndBooked: number;
  visits: number;
  qualified: number;
  requested: number;
  walkthroughs: number;
  booked: number;
  cancelled: number;
  completed: number;
  newCustomers: number;
  payingCustomers: number;
  collectedCents: number;
  refundedCents: number;
  /** The middle first-reply time, in minutes, over inquiries that got one. Null when none did. */
  responseMinutes: number | null;
  unanswered: number;
};

export function outcomesOf(people: readonly Person[]): Outcomes {
  const bookings = new Map<string, "confirmed" | "cancelled" | "completed">();
  for (const p of people) for (const b of p.bookings) bookings.set(b.key, b.status);
  const states = [...bookings.values()];
  const inquiries = people.filter((p) => p.kind === "inquiry");
  const asked = people.filter((p) => p.kind === "inquiry" || p.requested || p.bookings.length > 0);
  const answered = inquiries.flatMap((p) => (p.responseMinutes === null ? [] : [p.responseMinutes])).sort((a, b) => a - b);
  // Money belongs to a payment, and a payment to one person here: the same one is never counted through two records.
  const payments = new Map(people.flatMap((p) => p.payments.map((x) => [x.id, x] as const)));
  const paid = new Map<string, { net: number; firstTime: boolean }>();
  const counted = new Set<string>();
  for (const p of people) {
    for (const x of p.payments) {
      if (counted.has(x.id)) continue;
      counted.add(x.id);
      const who = p.customerId ?? p.recordId;
      const held = paid.get(who) ?? { net: 0, firstTime: p.firstTime };
      paid.set(who, { net: held.net + x.amountCents - x.refundedCents, firstTime: held.firstTime || p.firstTime });
    }
  }
  const keeping = [...paid.values()].filter((x) => x.net > 0);
  const middle = answered.length ? answered[Math.floor((answered.length - 1) / 2)] : null;
  return {
    inquiries: inquiries.length,
    asked: asked.length,
    askedAndBooked: asked.filter((p) => p.bookings.some((b) => bookings.get(b.key) !== "cancelled")).length,
    visits: people.length - inquiries.length,
    qualified: inquiries.filter((p) => p.qualified).length,
    requested: people.filter((p) => p.requested).length,
    walkthroughs: people.filter((p) => p.walkthrough).length,
    booked: states.filter((s) => s !== "cancelled").length,
    cancelled: states.filter((s) => s === "cancelled").length,
    completed: states.filter((s) => s === "completed").length,
    payingCustomers: keeping.length,
    newCustomers: keeping.filter((x) => x.firstTime).length,
    collectedCents: [...payments.values()].reduce((sum, x) => sum + x.amountCents - x.refundedCents, 0),
    refundedCents: [...payments.values()].reduce((sum, x) => sum + x.refundedCents, 0),
    responseMinutes: middle,
    unanswered: inquiries.length - answered.length,
  };
}

/** Everyone one campaign brought, newest first. Bounded: the newest `limit` records and 60 visits of a recurring plan. */
export async function readPeople(ctx: Ctx, companyId: Id<"companies">, campaignId: Id<"marketingCampaigns">, limit = 300): Promise<{ people: Person[]; capped: boolean }> {
  const touches = await ctx.db
    .query("marketingTouches")
    .withIndex("by_campaign", (q) => q.eq("companyId", companyId).eq("campaignId", campaignId))
    .order("desc")
    .take(limit + 1);
  const people: Person[] = [];
  const seen = new Set<string>();
  for (const touch of touches.slice(0, limit)) {
    if (seen.has(touch.recordId)) continue;
    seen.add(touch.recordId);
    const person = touch.kind === "inquiry" ? await fromInquiry(ctx, companyId, touch) : await fromSession(ctx, companyId, touch);
    if (person) people.push(person);
  }
  return { people, capped: touches.length > limit };
}

const jobStatus = (job: Doc<"jobs">): "confirmed" | "cancelled" | "completed" => (job.status === "completed" ? "completed" : job.status === "cancelled" ? "cancelled" : "confirmed");

async function jobOf(ctx: Ctx, companyId: Id<"companies">, id: Id<"jobs"> | undefined): Promise<Doc<"jobs"> | null> {
  const row = id ? await ctx.db.get(id) : null;
  return row && row.companyId === companyId ? row : null;
}

async function fromInquiry(ctx: Ctx, companyId: Id<"companies">, touch: Doc<"marketingTouches">): Promise<Person | null> {
  const id = ctx.db.normalizeId("salesOpportunities", touch.recordId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== companyId) return null;
  const booking = row.bookingId ? await ctx.db.get(row.bookingId) : null;
  const mine = booking && booking.companyId === companyId ? booking : null;
  const job = await jobOf(ctx, companyId, mine?.jobId);
  const bookings: Person["bookings"] = [];
  if (job) bookings.push({ key: `job:${job._id}`, status: mine!.status === "cancelled" ? "cancelled" : jobStatus(job), at: job.startsAt });
  else if (mine && mine.status === "confirmed") bookings.push({ key: `booking:${mine._id}`, status: "confirmed", at: mine.slot.startsAt });
  else if (mine && mine.status === "cancelled") bookings.push({ key: `booking:${mine._id}`, status: "cancelled", at: mine.slot.startsAt });
  const money = await moneyFor(ctx, companyId, { customerId: row.customerId ?? null, jobs: job ? [job] : [], invoiceIds: mine?.invoiceId ? [mine.invoiceId] : [], sessionId: null });
  return {
    kind: "inquiry",
    recordId: touch.recordId,
    at: row.receivedAt ?? touch.at,
    name: row.title,
    customerId: row.customerId ?? null,
    qualified: qualifiedOpportunity(row),
    requested: mine !== null && (mine.status === "requested" || mine.status === "awaiting"),
    walkthrough: false,
    bookings,
    responseMinutes: row.firstResponseAt !== undefined ? Math.max(0, Math.round((row.firstResponseAt - (row.receivedAt ?? row.createdAt)) / 60_000)) : null,
    ...money,
    opportunityId: row._id,
  };
}

async function fromSession(ctx: Ctx, companyId: Id<"companies">, touch: Doc<"marketingTouches">): Promise<Person | null> {
  const id = ctx.db.normalizeId("bookingSessions", touch.recordId);
  const row = id ? await ctx.db.get(id) : null;
  if (!row || row.companyId !== companyId || row.test) return null;
  const job = await jobOf(ctx, companyId, row.jobId);
  const customer = row.customerId ? await ctx.db.get(row.customerId) : null;
  const money = await moneyFor(ctx, companyId, { customerId: row.customerId ?? null, jobs: job ? [job] : [], invoiceIds: row.invoiceId ? [row.invoiceId] : [], sessionId: row._id });
  return {
    kind: "booking_session",
    recordId: touch.recordId,
    at: touch.at,
    name: customer?.name ?? (row.status === "active" ? "Someone on your booking page" : "A booking"),
    customerId: row.customerId ?? null,
    qualified: false,
    requested: row.status === "requested",
    walkthrough: row.status === "requested" && row.mode === "walkthrough_request",
    bookings: job ? [{ key: `job:${job._id}`, status: jobStatus(job), at: job.startsAt }] : [],
    responseMinutes: null,
    ...money,
    opportunityId: null,
  };
}

/** Money on the invoices for this work: its own visit, the visits of the plan it started, and an online booking's own invoice. */
async function moneyFor(ctx: Ctx, companyId: Id<"companies">, work: { customerId: Id<"customers"> | null; jobs: Doc<"jobs">[]; invoiceIds: Id<"invoices">[]; sessionId: Id<"bookingSessions"> | null }): Promise<Pick<Person, "collectedCents" | "refundedCents" | "firstTime" | "payments">> {
  const none = { collectedCents: 0, refundedCents: 0, firstTime: false, payments: [] };
  if (!work.customerId || (!work.jobs.length && !work.invoiceIds.length)) return none;
  const jobs = new Set<string>(work.jobs.map((j) => j._id));
  for (const job of work.jobs) {
    if (!job.planId) continue;
    const visits = await ctx.db.query("jobs").withIndex("by_company_plan", (q) => q.eq("companyId", companyId).eq("planId", job.planId)).take(60);
    for (const visit of visits) jobs.add(visit._id);
  }
  const all = await ctx.db.query("payments").withIndex("by_company_customer", (q) => q.eq("companyId", companyId).eq("customerId", work.customerId!)).take(300);
  const arrived = all.filter((p) => p.status === "succeeded" && p.voided === undefined);
  if (!arrived.length) return none;
  const mine: typeof arrived = [];
  const invoices = new Map<string, Doc<"invoices"> | null>();
  for (const payment of arrived) {
    if (!invoices.has(payment.invoiceId)) invoices.set(payment.invoiceId, await ctx.db.get(payment.invoiceId));
    const invoice = invoices.get(payment.invoiceId);
    if (!invoice || invoice.companyId !== companyId) continue;
    const covers = work.invoiceIds.includes(invoice._id) || (invoice.jobId !== undefined && jobs.has(invoice.jobId)) || (invoice.coveredJobIds ?? []).some((j) => jobs.has(j)) || (work.sessionId !== null && invoice.bookingSessionId === work.sessionId);
    if (covers) mine.push(payment);
  }
  if (!mine.length) return none;
  const when = (p: Doc<"payments">) => p.succeededAt ?? p.createdAt;
  const first = arrived.reduce((a, b) => (when(b) < when(a) ? b : a));
  const back = (p: Doc<"payments">) => Math.min(p.amountCents, Math.max(0, p.refundedCents) + (p.dispute && /lost/i.test(p.dispute.status) ? p.dispute.amountCents : 0));
  const payments = mine.map((p) => ({ id: p._id as string, amountCents: p.amountCents, refundedCents: back(p), at: when(p) })).sort((a, b) => a.at - b.at);
  return { payments, collectedCents: payments.reduce((sum, p) => sum + p.amountCents - p.refundedCents, 0), refundedCents: payments.reduce((sum, p) => sum + p.refundedCents, 0), firstTime: mine.some((p) => p._id === first._id) };
}

// ── The numbers, each with what it is divided by ────────────────────────────────────────────────────

export type Spend = { spendCents: number | null; impressions: number | null; linkClicks: number | null; currency: string | null; platformLeads: number | null };

export type Economics = {
  ctr: number | null;
  cpcCents: number | null;
  cplCents: number | null;
  qualifiedRate: number | null;
  bookingRate: number | null;
  costPerBookingCents: number | null;
  cacCents: number | null;
  roas: number | null;
  /** Why a figure is missing, by its name. */
  why: Partial<Record<"ctr" | "cpcCents" | "cplCents" | "qualifiedRate" | "bookingRate" | "costPerBookingCents" | "cacCents" | "roas", string>>;
};

/** What each figure means, shown beside it. */
export const DEFINITIONS: Record<keyof Omit<Economics, "why">, string> = {
  ctr: "Link clicks ÷ impressions, both as Meta counted them.",
  cpcCents: "Spend ÷ link clicks.",
  cplCents: "Spend ÷ people who asked for work through this campaign, in your own records: Sales inquiries, and requests or bookings finished on your page. Each request once.",
  qualifiedRate: "Inquiries that reached a quote ÷ inquiries.",
  bookingRate: "People who asked and have a confirmed cleaning that wasn't cancelled ÷ people who asked. A request or a walkthrough isn't a booking.",
  costPerBookingCents: "Spend ÷ confirmed cleanings, not cancelled.",
  cacCents: "Spend ÷ customers whose first payment ever was for this campaign's work, and wasn't all refunded.",
  roas: "Money collected on this campaign's work, less refunds ÷ spend.",
};

const over = (top: number | null, bottom: number | null): number | null => (top !== null && bottom !== null && bottom > 0 ? top / bottom : null);

export function economics(spend: Spend, o: Outcomes): Economics {
  const why: Economics["why"] = {};
  const need = (name: keyof Economics["why"], value: number | null, reason: string) => {
    if (value === null) why[name] = reason;
    return value;
  };
  const s = spend.spendCents;
  const noSpend = "No spend has been reported.";
  const cents = (value: number | null) => (value === null ? null : Math.round(value));
  // Dollars collected over another currency's spend isn't a return. Costs stay in the ad account's own currency.
  const sameMoney = spend.currency === null || spend.currency === COMPANY_CURRENCY;
  return {
    ctr: need("ctr", over(spend.linkClicks, spend.impressions), "No impressions reported."),
    cpcCents: need("cpcCents", cents(over(s, spend.linkClicks)), s === null ? noSpend : "No link clicks reported."),
    cplCents: need("cplCents", cents(over(s, o.asked)), s === null ? noSpend : "Nobody has asked yet."),
    qualifiedRate: need("qualifiedRate", over(o.qualified, o.inquiries), "No inquiries yet."),
    bookingRate: need("bookingRate", over(o.askedAndBooked, o.asked), "Nobody has asked yet."),
    costPerBookingCents: need("costPerBookingCents", cents(over(s, o.booked)), s === null ? noSpend : "No confirmed cleanings yet."),
    cacCents: need("cacCents", cents(over(s, o.newCustomers)), s === null ? noSpend : "No new customer has paid yet."),
    roas: need("roas", sameMoney ? over(o.collectedCents, s) : null, !sameMoney ? `The ad account is in ${spend.currency} and payments are in ${COMPANY_CURRENCY}. They aren't mixed.` : s === null ? noSpend : "Nothing has been spent."),
    why,
  };
}

/** What the evidence says is wrong, and what to do. Nothing here changes spending. */
export type Signal = { key: "slow_reply" | "poor_booking" | "untracked" | "full" | "waiting_leads"; says: string; do: string; href: string };

export function signals(input: { campaignId: string; spend: Spend; outcomes: Outcomes; targetMinutes: number | null; stuckLeads: number; servicesAhead: number | null }): Signal[] {
  const o = input.outcomes;
  const out: Signal[] = [];
  if (input.stuckLeads) out.push({ key: "waiting_leads", says: `${input.stuckLeads} ${input.stuckLeads === 1 ? "lead hasn't" : "leads haven't"} reached Sales.`, do: "See what stopped them and try again.", href: "/app/agents/marketing/results?view=forms" });
  const target = input.targetMinutes ?? 30;
  if (o.inquiries >= 3 && ((o.responseMinutes !== null && o.responseMinutes > target) || o.unanswered >= Math.ceil(o.inquiries / 2)))
    out.push({ key: "slow_reply", says: o.unanswered >= Math.ceil(o.inquiries / 2) ? `${o.unanswered} of ${o.inquiries} people haven't had a reply.` : `The middle first reply takes ${o.responseMinutes} minutes. You aim for ${target}.`, do: "Answer the ones waiting before spending more.", href: "/app/agents/sales/pipeline" });
  if (o.asked >= 20 && o.askedAndBooked / o.asked < 0.1) out.push({ key: "poor_booking", says: `${o.askedAndBooked} of ${o.asked} people who asked have a confirmed cleaning.`, do: "Look at the quote and the offer with Sales. More of the same leads won't fix it.", href: "/app/agents/sales/quotes-proposals" });
  if ((input.spend.linkClicks ?? 0) >= 50 && o.inquiries + o.visits === 0) out.push({ key: "untracked", says: `Meta counted ${input.spend.linkClicks} link clicks and nothing arrived here with this campaign's name.`, do: "Check the link in the ad. It needs the tracked address below.", href: `/app/agents/marketing/results?view=campaigns-meta&campaign=${input.campaignId}` });
  if (input.servicesAhead !== null && input.servicesAhead <= 0) out.push({ key: "full", says: "Your crews have no room for more visits in the next two weeks.", do: "Hold spending or add cleaners before asking for more leads.", href: "/app/agents/dispatch" });
  return out;
}
