/**
 * Conversion feedback (docs/marketing/04-meta-ads.md): with the Owner's yes, tells Meta what became of the leads Meta sent,
 * in the company's own dataset. It is a permission of its own: it is off until the deployment offers it, the Owner connects a
 * dataset, a test event arrives, and the Owner turns it on for the outcomes they choose.
 *
 *  - Only leads from this company's own Instant Forms, by Meta's own lead id. A website booking is not sent: the booking
 *    page doesn't ask people about ad measurement, so there is no permission to rely on.
 *  - Only outcomes after it was turned on, each once, with an id that never changes. Meta's own "lead" event is Meta's and is
 *    never sent again. A quote, a request or a walkthrough is never called a payment.
 *  - Never for someone who asked not to be contacted, and never a name, an address, an answer or a note.
 *
 * Selestial's own advertising (convex/metaConversions.ts) shares no setting, table or code with this.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { entitledBuilders } from "./lib/builders";
import { activeSuppressions } from "./lib/compliance/permissions";
import { normalAddress } from "./lib/compliance/recipients";
import { environment } from "./lib/environment";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireWorkspace, workspaceState } from "./lib/marketing/access";
import { MetaError } from "./lib/marketing/meta";
import { switchedOnHere } from "./lib/marketing/metaCapabilities";
import { MAX_EVENT_AGE, sendStage, sendTest, STAGE_WORDS } from "./lib/marketing/metaDataset";
import { appFor, fetcherFor, grantBinding, lastGrant, liveGrant, type Grant } from "./lib/marketing/metaGrants";
import { COMPANY_CURRENCY } from "./lib/marketing/outcomes";
import { CONVERSION_STAGES, type ConversionStage } from "./lib/marketing/schema";
import { unseal } from "./lib/recruiter/secrets";
import { isOwner } from "./lib/roles";
import { literals } from "./lib/statuses";
import { noteGrant } from "./marketingMetaAccess";

const { companyQuery, ownerMutation } = entitledBuilders({ agent: "marketing" });

const MINUTE = 60_000;
const RETRY_AFTER = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * 60 * MINUTE, 6 * 60 * MINUTE] as const;
/** What the Owner agrees to, word for word, when turning it on. */
export const AGREEMENT = "Selestial will send Meta the lead ID and what happened (qualified, scheduled or paid, with the amount) for people who filled in your Meta forms. Your form's privacy policy must allow this. Turn it off at any time; Meta keeps what it already received.";

/** Whether real events may leave this deployment for this connection. A test backend sends tests only. */
const mayDeliver = (grant: Pick<Grant, "simulated">) => grant.simulated === true || (switchedOnHere("conversions") && environment() === "production");

// ── Testing and turning on ───────────────────────────────────────────────────────────────────────

export const startTest = ownerMutation({
  fullPlan: true,
  args: { testCode: v.string() },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const grant = await liveGrant(ctx, ctx.companyId, "conversions");
    if (!grant || grant.status !== "connected") throw userError("Choose your dataset first.");
    const code = args.testCode.trim().toUpperCase();
    if (!/^TEST[A-Z0-9]{2,20}$/.test(code)) throw userError("Paste the code from Meta Events Manager › Test events. It starts with TEST.");
    await ctx.scheduler.runAfter(0, internal.marketingConversions.test, { grantId: grant._id, testCode: code });
    return null;
  },
});

export const test = internalAction({
  args: { grantId: v.id("marketingMetaGrants"), testCode: v.string() },
  handler: async (ctx, args): Promise<null> => {
    const opened = await open(ctx, args.grantId);
    if (!opened) return null;
    try {
      await sendTest(opened.app, opened.token, opened.datasetId, args.testCode, Date.now(), opened.fetcher);
      await ctx.runMutation(internal.marketingConversions.tested, { grantId: args.grantId, problem: null, lost: false });
    } catch (error) {
      const out = failure(error);
      await ctx.runMutation(internal.marketingConversions.tested, { grantId: args.grantId, problem: out.words, lost: out.lost });
    }
    return null;
  },
});

export const tested = internalMutation({
  args: { grantId: v.id("marketingMetaGrants"), problem: v.union(v.string(), v.null()), lost: v.boolean() },
  handler: async (ctx, args) => {
    await noteGrant(ctx, args.grantId, args.problem === null ? { ok: true } : { ok: false, lost: args.lost, problem: args.problem });
    const row = await ctx.db.get(args.grantId);
    if (row?.status === "connected" && args.problem === null && row.provenAt === undefined) await ctx.db.patch(row._id, { provenAt: Date.now() });
    return null;
  },
});

export const setSending = ownerMutation({
  windDown: true,
  args: { on: v.boolean(), stages: v.array(literals(CONVERSION_STAGES)), agreed: v.optional(v.string()) },
  handler: async (ctx, args) => {
    if (ctx.support) throw userError("Only the Owner decides what is sent to Meta.");
    const grant = await liveGrant(ctx, ctx.companyId, "conversions");
    if (!grant) throw userError("Choose your dataset first.");
    const now = Date.now();
    if (args.on) {
      requireWorkspace(ctx.company);
      if (grant.status !== "connected" || grant.provenAt === undefined) throw userError("Send a test event first. Nothing real goes until Meta has received one.");
      if (!args.stages.length) throw userError("Choose at least one outcome to send.");
      if (args.agreed !== AGREEMENT) throw userError("The wording changed since you read it. Read it again before turning this on.");
      if (!mayDeliver(grant)) throw userError("This deployment sends test events only.");
    }
    // Turned on again later, it starts from then: what happened while it was off is never sent.
    await ctx.db.patch(grant._id, { sending: { on: args.on, stages: [...new Set(args.stages)], agreedBy: ctx.member._id, agreedAt: args.on && !grant.sending?.on ? now : (grant.sending?.agreedAt ?? now) }, updatedAt: now });
    if (!args.on) await skipWaiting(ctx, ctx.companyId, "Turned off before it was sent.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: args.on ? "marketing.conversion_feedback_on" : "marketing.conversion_feedback_off", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { stages: args.stages.join(",") } });
    return null;
  },
});

async function skipWaiting(ctx: MutationCtx, companyId: Id<"companies">, why: string) {
  const rows = await ctx.db.query("marketingConversionEvents").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(500);
  for (const row of rows) if (row.state === "queued") await ctx.db.patch(row._id, { state: "skipped", problem: why, nextAt: undefined, updatedAt: Date.now() });
}

// ── What happened, once each ─────────────────────────────────────────────────────────────────────

/** Every 15 minutes, for each company that turned it on. */
export const sweep = internalMutation({
  // Every connected company, a page at a time; what is due to be sent is looked at once, with the first page.
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<number> => {
    const grants = await ctx.db.query("marketingMetaGrants").withIndex("by_capability_status", (q) => q.eq("capability", "conversions").eq("status", "connected")).paginate({ cursor: args.cursor ?? null, numItems: 100 });
    let queued = 0;
    for (const grant of grants.page) {
      if (!grant.sending?.on || !mayDeliver(grant)) continue;
      await ctx.scheduler.runAfter(queued * 500, internal.marketingConversions.collect, { grantId: grant._id });
      queued += 1;
    }
    if (!grants.isDone) await ctx.scheduler.runAfter(0, internal.marketingConversions.sweep, { cursor: grants.continueCursor });
    if (args.cursor !== undefined) return queued;
    const due = await ctx.db.query("marketingConversionEvents").withIndex("by_state_next", (q) => q.eq("state", "queued").lte("nextAt", Date.now())).take(100);
    for (const row of due) await ctx.scheduler.runAfter(0, internal.marketingConversions.send, { eventRowId: row._id });
    // A sender that died: Meta keeps one event per id, so asking again is safe.
    const stuck = await ctx.db.query("marketingConversionEvents").withIndex("by_state_next", (q) => q.eq("state", "sending").lte("nextAt", Date.now())).take(50);
    for (const row of stuck) await ctx.db.patch(row._id, { state: "queued", nextAt: Date.now(), updatedAt: Date.now() });
    return queued;
  },
});

type Happened = { stage: ConversionStage; at: number; valueCents?: number; paymentId?: Id<"payments"> };

/** The real moments of one lead's inquiry. Read from Sales, the calendar and payments; nothing is worked out from words. */
async function happened(ctx: QueryCtx, row: Doc<"salesOpportunities">): Promise<Happened[]> {
  const out: Happened[] = [];
  const qualifiedAt = [row.qualifiedAt, row.quotedAt].filter((x): x is number => x !== undefined);
  if (qualifiedAt.length) out.push({ stage: "qualified", at: Math.min(...qualifiedAt) });
  const booking = row.bookingId ? await ctx.db.get(row.bookingId) : null;
  if (!booking || booking.companyId !== row.companyId) return out;
  const job = booking.jobId ? await ctx.db.get(booking.jobId) : null;
  if (booking.status === "confirmed" && booking.confirmedAt !== undefined && job?.status !== "cancelled") out.push({ stage: "scheduled", at: booking.confirmedAt });
  const invoiceIds = new Set<string>(booking.invoiceId ? [booking.invoiceId] : []);
  if (job) for (const invoice of await ctx.db.query("invoices").withIndex("by_company_job", (q) => q.eq("companyId", row.companyId).eq("jobId", job._id)).take(10)) invoiceIds.add(invoice._id);
  if (invoiceIds.size && row.customerId) {
    const paid = (await ctx.db.query("payments").withIndex("by_company_customer", (q) => q.eq("companyId", row.companyId).eq("customerId", row.customerId!)).take(200)).filter((p) => p.status === "succeeded" && p.voided === undefined && invoiceIds.has(p.invoiceId));
    const first = paid.sort((a, b) => (a.succeededAt ?? a.createdAt) - (b.succeededAt ?? b.createdAt))[0];
    // What arrived, less anything already given back.
    const kept = first ? first.amountCents - Math.max(0, first.refundedCents) : 0;
    if (first && kept > 0) out.push({ stage: "paid", at: first.succeededAt ?? first.createdAt, valueCents: kept, paymentId: first._id });
  }
  return out;
}

async function askedNotTo(ctx: QueryCtx, companyId: Id<"companies">, customerId: Id<"customers"> | undefined): Promise<boolean> {
  const customer = customerId ? await ctx.db.get(customerId) : null;
  if (!customer) return false;
  for (const channel of ["email", "sms"] as const) {
    const address = normalAddress(channel, channel === "email" ? customer.email : customer.phone);
    if (address && (await activeSuppressions(ctx, companyId, channel, address)).length) return true;
  }
  return false;
}

export const eventIdFor = (stage: ConversionStage, leadId: string) => `sel_${stage}_${leadId}`;

export const collect = internalMutation({
  args: { grantId: v.id("marketingMetaGrants") },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    const company = grant ? await ctx.db.get(grant.companyId) : null;
    if (!grant || !company || grant.status !== "connected" || !grant.sending?.on || !grant.assetId || !mayDeliver(grant) || !workspaceState(company).ok || company.suspendedAt) return { queued: 0 };
    const now = Date.now();
    const leads = await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_state", (q) => q.eq("companyId", grant.companyId).eq("state", "done")).order("desc").take(400);
    let queued = 0;
    for (const lead of leads) {
      const row = lead.opportunityId ? await ctx.db.get(lead.opportunityId) : null;
      // A lead Meta calls organic had no ad to teach.
      if (!row || row.companyId !== grant.companyId || lead.origin === "organic") continue;
      for (const h of await happened(ctx, row)) {
        if (!grant.sending.stages.includes(h.stage) || h.at < grant.sending.agreedAt || now - h.at > MAX_EVENT_AGE || (lead.submittedAt !== undefined && h.at < lead.submittedAt)) continue;
        const eventId = eventIdFor(h.stage, lead.leadId);
        if (await ctx.db.query("marketingConversionEvents").withIndex("by_company_event", (q) => q.eq("companyId", grant.companyId).eq("eventId", eventId)).first()) continue;
        const quiet = await askedNotTo(ctx, grant.companyId, row.customerId);
        const id = await ctx.db.insert("marketingConversionEvents", { companyId: grant.companyId, grantId: grant._id, datasetId: grant.assetId, eventId, stage: h.stage, leadId: lead.leadId, opportunityId: row._id, ...(h.paymentId ? { paymentId: h.paymentId } : {}), occurredAt: h.at, ...(h.valueCents !== undefined ? { valueCents: h.valueCents, currency: COMPANY_CURRENCY } : {}), state: quiet ? "skipped" : "queued", attempts: 0, ...(quiet ? { problem: "They asked not to be contacted, so nothing about them is sent." } : { nextAt: now }), createdAt: now, updatedAt: now });
        if (quiet) continue;
        await ctx.scheduler.runAfter(queued * 100, internal.marketingConversions.send, { eventRowId: id });
        queued += 1;
      }
    }
    return { queued };
  },
});

// ── Sending ──────────────────────────────────────────────────────────────────────────────────────

function failure(error: unknown): { retry: boolean; lost: boolean; words: string } {
  if (!(error instanceof MetaError)) return { retry: true, lost: false, words: "Meta could not be reached." };
  if (error.kind === "auth") return { retry: false, lost: true, words: "Meta no longer accepts Selestial's access to your dataset. The Owner reconnects it." };
  if (error.kind === "forbidden") return { retry: false, lost: false, words: "Meta doesn't let Selestial send to this dataset. In Events Manager, check that you manage it, then connect it again." };
  if (error.retryable) return { retry: true, lost: false, words: "Meta had a problem. It will be tried again." };
  return { retry: false, lost: false, words: "Meta didn't take the event." };
}

async function open(ctx: { runQuery: import("./_generated/server").ActionCtx["runQuery"] }, grantId: Id<"marketingMetaGrants">) {
  const row = await ctx.runQuery(internal.marketingMetaAccess.access, { grantId });
  const app = appFor(row);
  const token = row?.capability === "conversions" && row.sealedToken ? await unseal(row.sealedToken, grantBinding(grantId)) : null;
  return row && app && token && row.assetId ? { app, token, datasetId: row.assetId, fetcher: fetcherFor(row) } : null;
}

export const claim = internalMutation({
  args: { eventRowId: v.id("marketingConversionEvents") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.eventRowId);
    if (!row || row.state !== "queued") return null;
    const grant = await ctx.db.get(row.grantId);
    const company = await ctx.db.get(row.companyId);
    const now = Date.now();
    const skip = async (why: string) => {
      await ctx.db.patch(row._id, { state: "skipped", problem: why, nextAt: undefined, updatedAt: now });
      return null;
    };
    // Everything that allowed it, again: the Owner may have turned it off or changed the dataset since.
    if (!grant || !company || grant.companyId !== row.companyId || grant.status !== "connected" || !grant.sending?.on || !grant.sending.stages.includes(row.stage) || grant.assetId !== row.datasetId || !mayDeliver(grant) || !workspaceState(company).ok) return skip("It isn't switched on any more.");
    if (now - row.occurredAt > MAX_EVENT_AGE) return skip("Meta takes events for seven days, and this is older.");
    const opportunity = await ctx.db.get(row.opportunityId);
    if (await askedNotTo(ctx, row.companyId, opportunity?.customerId)) return skip("They asked not to be contacted, so nothing about them is sent.");
    await ctx.db.patch(row._id, { state: "sending", attempts: row.attempts + 1, nextAt: now + 10 * MINUTE, updatedAt: now });
    return { grantId: row.grantId, event: { eventId: row.eventId, stage: row.stage, leadId: row.leadId, occurredAt: row.occurredAt, ...(row.valueCents !== undefined ? { valueCents: row.valueCents, currency: row.currency } : {}) } };
  },
});

export const send = internalAction({
  args: { eventRowId: v.id("marketingConversionEvents") },
  handler: async (ctx, args): Promise<null> => {
    const claimed = await ctx.runMutation(internal.marketingConversions.claim, { eventRowId: args.eventRowId });
    if (!claimed) return null;
    const opened = await open(ctx, claimed.grantId);
    let outcome: { state: "sent" } | { state: "failed"; retry: boolean; lost: boolean; words: string };
    if (!opened) outcome = { state: "failed", retry: false, lost: true, words: "The stored access to your dataset can't be opened. The Owner reconnects it." };
    else {
      try {
        await sendStage(opened.app, opened.token, opened.datasetId, claimed.event, opened.fetcher);
        outcome = { state: "sent" };
      } catch (error) {
        outcome = { state: "failed", ...failure(error) };
      }
    }
    await ctx.runMutation(internal.marketingConversions.answered, { eventRowId: args.eventRowId, ok: outcome.state === "sent", retry: outcome.state === "failed" && outcome.retry, lost: outcome.state === "failed" && outcome.lost, words: outcome.state === "failed" ? outcome.words : "" });
    return null;
  },
});

export const answered = internalMutation({
  args: { eventRowId: v.id("marketingConversionEvents"), ok: v.boolean(), retry: v.boolean(), lost: v.boolean(), words: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.eventRowId);
    if (!row || row.state !== "sending") return null;
    const now = Date.now();
    const wait = RETRY_AFTER[row.attempts - 1];
    if (args.ok) await ctx.db.patch(row._id, { state: "sent", problem: undefined, nextAt: undefined, updatedAt: now });
    else if (args.retry && wait !== undefined) await ctx.db.patch(row._id, { state: "queued", problem: args.words, nextAt: now + wait, updatedAt: now });
    else await ctx.db.patch(row._id, { state: "rejected", problem: args.words, nextAt: undefined, updatedAt: now });
    await noteGrant(ctx, row.grantId, args.ok ? { ok: true } : { ok: false, lost: args.lost, problem: args.words });
    return null;
  },
});

// ── What the screens show ────────────────────────────────────────────────────────────────────────

export const status = companyQuery({
  args: {},
  handler: async (ctx) => {
    const grant = await lastGrant(ctx, ctx.companyId, "conversions");
    const live = grant?.status === "connected" || grant?.status === "needs_attention";
    const rows = await ctx.db.query("marketingConversionEvents").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(50);
    return {
      connected: live,
      status: grant?.status ?? null,
      dataset: live && grant?.assetId ? { id: grant.assetId, name: grant.assetName ?? "" } : null,
      testedAt: grant?.provenAt ?? null,
      sending: live ? { on: grant?.sending?.on ?? false, stages: grant?.sending?.stages ?? [] } : null,
      problem: live ? (grant?.problem ?? null) : null,
      delivers: live && grant ? mayDeliver(grant) : false,
      agreement: AGREEMENT,
      stages: CONVERSION_STAGES.map((id) => ({ id, ...STAGE_WORDS[id] })),
      canChange: isOwner(ctx.role) && !ctx.support,
      events: rows.map((r) => ({ id: r._id, stage: r.stage, state: r.state, occurredAt: r.occurredAt, valueCents: r.valueCents ?? null, problem: r.problem ?? null })),
    };
  },
});
