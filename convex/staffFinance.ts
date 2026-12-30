/**
 * Selestial's own money, for staff: what is billed, what was collected, what was refunded or disputed, and
 * whether every payment bought what it paid for.
 *
 * - `overview` is read from Selestial's own records: subscriptions and monthly recurring revenue from billing
 *   sync (Autumn's view), unpaid plans, open disputes and messaging top-ups, and the latest month read from Stripe.
 * - `readMonth` reads one month from Stripe (paid invoices and the balance) and Autumn's catalog, and replaces that
 *   month's snapshot. Nothing is written to Stripe or Autumn.
 * - `companyTimeline` is one company's financial history in one list, newest first.
 *
 * Provider costs and contribution margins per company are in Account economics (convex/economics.ts), which this
 * page links to rather than repeats.
 */
import { v } from "convex/values";
import { catalogDrift, plannedCatalog, type LiveFeature, type LivePlan } from "../billing/catalog.plan";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { billingState } from "./lib/billing/access";
import { listFeatures, listPlans } from "./lib/billing/autumn";
import { APPROVED_INCLUDED_CREDITS, isComplimentaryAutumnPlan, monthlyCentsOf } from "./lib/billing/catalog";
import { customerHintOfCustomer } from "./lib/billing/lock";
import { categoryOf, invoiceRow, type InvoiceCategory } from "./lib/billing/workspace";
import { staffMutation, staffQuery } from "./lib/builders";
import { MONTH_RE, monthRange } from "./lib/economics/costs";
import { userError } from "./lib/errors";
import { setAsideCents } from "./lib/finance/connectRuns";
import { connectPlatform } from "./lib/finance/stripeConnectPay";
import { chargeOfMovement, getPlatformTaxSettings, listPlatformBalanceTransactions, listPlatformPaidInvoices, listPlatformTaxRegistrations } from "./lib/finance/stripe";

const DAY = 86_400_000;
/** Pages of 100 read from Stripe per month: past this, the month is marked partial. */
const MAX_PAGES = 20;
/** Billing accounts the overview reads at once; past this its subscription figures are marked as a floor. */
const ACCOUNT_LIMIT = 4000;
const CUSTOMER_ID = /^company_([a-z0-9]{10,64})$/;
const OPEN_DISPUTES = ["warning_needs_response", "needs_response", "warning_under_review", "under_review"];

const currentMonth = (now: number) => new Date(now).toISOString().slice(0, 7);

// ── The overview ──────────────────────────────────────────────────────────────────────────────────

export const overview = staffQuery({
  args: {},
  handler: async (ctx) => {
    const state = billingState();
    if (!state.connected) return { connected: false as const };
    const env = state.env;
    const now = Date.now();

    // Subscriptions, from billing sync: what Autumn says each company is on.
    // This environment's accounts only, and at most ACCOUNT_LIMIT of them: past that one read would grow too large
    // to answer, so the figures say they are a floor instead of failing the page.
    const read = await ctx.db
      .query("billingAccounts")
      .withIndex("by_env_customer", (q) => q.eq("env", env))
      .take(ACCOUNT_LIMIT + 1);
    const accountsPartial = read.length > ACCOUNT_LIMIT;
    const accounts = read.slice(0, ACCOUNT_LIMIT);
    const plans = new Map<string, { plan: string; companies: number; monthlyCents: number }>();
    let mrrCents = 0;
    let trialing = 0;
    let complimentary = 0;
    let pastDue = 0;
    let ending = 0;
    for (const account of accounts) {
      if (!account.autumnPlanId) continue;
      // Founding Partner grants are complimentary: kept out of paying subscriptions and recurring revenue entirely.
      if (isComplimentaryAutumnPlan(account.autumnPlanId)) {
        if (account.plan) complimentary += 1;
        continue;
      }
      const cents = monthlyCentsOf(account.autumnPlanId) ?? 0;
      const inTrial = typeof account.subscription.trialEndsAt === "number" && account.subscription.trialEndsAt > now;
      if (inTrial) trialing += 1;
      if (account.subscription.pastDue) pastDue += 1;
      if (account.subscription.endsAt !== null) ending += 1;
      // Recurring revenue counts paying, renewing plans: not trials, and not plans set to end.
      const counts = !inTrial && account.subscription.endsAt === null;
      if (counts) mrrCents += cents;
      const row = plans.get(account.autumnPlanId) ?? { plan: account.autumnPlanId, companies: 0, monthlyCents: 0 };
      row.companies += 1;
      if (counts) row.monthlyCents += cents;
      plans.set(account.autumnPlanId, row);
    }

    const unpaid = (await ctx.db.query("billingDunning").withIndex("by_resolved_locked", (q) => q.eq("resolvedAt", undefined)).collect()).filter((row) => row.env === env);
    const disputes = await ctx.db
      .query("billingDisputes")
      .withIndex("by_env_opened", (q) => q.eq("env", env).gt("openedAt", now - 365 * DAY))
      .order("desc")
      .take(200);
    const topUps = (await ctx.db.query("messagingTopUps").order("desc").take(500)).filter((row) => row.env === env && row.createdAt > now - 30 * DAY);
    const snapshots = await ctx.db
      .query("financeSnapshots")
      .withIndex("by_env_month", (q) => q.eq("env", env))
      .order("desc")
      .take(12);
    const names = new Map<Id<"companies">, string>();
    const nameOf = async (id: Id<"companies"> | null | undefined) => {
      if (!id) return null;
      if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "A deleted company");
      return names.get(id)!;
    };

    const pay = connectPlatform();
    const theirs = await setAsideCents(ctx);
    return {
      connected: true as const,
      env,
      /** Contractors' money on its way into Selestial's own Stripe balance or waiting in it: never to be withdrawn. Null where contractor pay isn't in it. */
      contractorPayCents: theirs > 0 || (pay.ok && pay.platform.shared) ? theirs : null,
      subscriptions: {
        mrrCents,
        arrCents: mrrCents * 12,
        paying: [...plans.values()].reduce((sum, row) => sum + row.companies, 0) - trialing,
        trialing,
        complimentary,
        pastDue,
        ending,
        byPlan: [...plans.values()].sort((a, b) => b.monthlyCents - a.monthlyCents),
        partial: accountsPartial,
      },
      unpaid: {
        count: unpaid.length,
        cents: unpaid.reduce((sum, row) => sum + row.amountCents, 0),
        locked: unpaid.filter((row) => row.lockedAt !== undefined).length,
        needsAuthentication: unpaid.filter((row) => row.actionRequiredAt !== undefined).length,
      },
      disputes: {
        open: await Promise.all(
          disputes
            .filter((row) => OPEN_DISPUTES.includes(row.status))
            .map(async (row) => ({ disputeId: row.disputeId, companyId: row.companyId ?? null, company: await nameOf(row.companyId), cents: row.amountCents, reason: row.reason, status: row.status, evidenceDueBy: row.evidenceDueBy ?? null, openedAt: row.openedAt })),
        ),
        won: disputes.filter((row) => row.status === "won").length,
        lost: disputes.filter((row) => row.status === "lost").length,
        lostCents: disputes.filter((row) => row.status === "lost").reduce((sum, row) => sum + row.amountCents, 0),
      },
      messaging: {
        topUps: topUps.length,
        cents: topUps.reduce((sum, row) => sum + row.cents, 0),
        automatic: topUps.filter((row) => row.source === "automatic").length,
        reversed: topUps.filter((row) => row.status === "refunded" || row.status === "partly_refunded" || row.status === "disputed").length,
      },
      months: await Promise.all(
        snapshots.map(async (row) => ({
          month: row.month,
          takenAt: row.takenAt,
          currency: row.currency,
          invoices: row.invoices,
          byCategory: row.byCategory,
          balance: row.balance,
          partial: row.partial,
          tax: row.tax,
          catalog: row.catalog,
          unreconciled: await Promise.all(row.unreconciled.map(async (item) => ({ ...item, company: await nameOf(item.companyId) }))),
          problems: row.problems,
        })),
      ),
      currentMonth: currentMonth(now),
    };
  },
});

/** Reads one month from Stripe and Autumn again (the current month when none is given). */
export const readMonth = staffMutation({
  args: { month: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) throw userError("Billing isn't connected on this deployment.");
    const month = args.month ?? currentMonth(Date.now());
    if (!MONTH_RE.test(month) || month > currentMonth(Date.now())) throw userError("Choose a month up to this one.");
    await ctx.scheduler.runAfter(0, internal.staffFinance.read, { month });
    return month;
  },
});

// ── Reading a month from Stripe and Autumn ──────────────────────────────────────────────────────────

type Paid = { invoiceId: string; number: string | null; cents: number; category: InvoiceCategory; customerHint: string | null; stripeCustomerId: string | null; createdAt: number };

const companyFromHint = (hint: string | null) => CUSTOMER_ID.exec(hint ?? "")?.[1] ?? null;

export const read = internalAction({
  args: { month: v.string() },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return;
    const { from, to } = monthRange(args.month);
    const problems: string[] = [];
    let partial = false;

    // Paid invoices, by what they paid for.
    const paid: Paid[] = [];
    let cursor: string | null = null;
    let currency = "usd";
    for (let page = 0; page < MAX_PAGES; page++) {
      const answer = await listPlatformPaidInvoices(from, to, cursor);
      if (answer.kind !== "ok") {
        problems.push(answer.kind === "unavailable" || answer.kind === "refused" ? `Stripe invoices: ${answer.message}` : "Stripe invoices could not be read.");
        partial = true;
        break;
      }
      for (const raw of answer.data.data) {
        const row = invoiceRow(raw);
        if (!row) continue;
        currency = row.currency || currency;
        const customer = (raw as { customer?: unknown }).customer;
        paid.push({
          invoiceId: row.invoiceId,
          number: row.number,
          cents: row.totalCents,
          category: categoryOf(row.label),
          customerHint: customer && typeof customer === "object" ? customerHintOfCustomer(customer) : null,
          stripeCustomerId: typeof customer === "string" ? customer : customer && typeof customer === "object" && typeof (customer as { id?: unknown }).id === "string" ? (customer as { id: string }).id : null,
          createdAt: row.createdAt,
        });
      }
      const last = answer.data.data.at(-1) as { id?: unknown } | undefined;
      if (!answer.data.has_more || typeof last?.id !== "string") break;
      cursor = last.id;
      if (page === MAX_PAGES - 1) partial = true;
    }

    // The balance: charges, refunds, dispute withdrawals and fees, as Stripe moved the money.
    const balance = { charges: 0, refunds: 0, disputes: 0, fees: 0, net: 0 };
    let [named, unnamed] = [true, false];
    cursor = null;
    for (let page = 0; page < MAX_PAGES; page++) {
      let answer = await listPlatformBalanceTransactions(from, to, cursor, named);
      // A restricted key may not be let read what each movement was for. The figures are read without it, and staff are told.
      if (answer.kind === "refused" && named) answer = await listPlatformBalanceTransactions(from, to, cursor, (named = false));
      if (answer.kind !== "ok") {
        problems.push(answer.kind === "unavailable" || answer.kind === "refused" ? `Stripe balance: ${answer.message}` : "Stripe's balance could not be read.");
        partial = true;
        break;
      }
      // Contractor pay passes through this balance and is no income of Selestial's: its charges, returns and chargebacks are left out.
      const theirs = new Set(await ctx.runQuery(internal.connectPay.contractorCharges, { charges: answer.data.data.flatMap((row) => chargeOfMovement(row) ?? []) }));
      for (const row of answer.data.data) {
        const charge = chargeOfMovement(row);
        if (charge && theirs.has(charge)) continue;
        if (!named && !charge && /refund|dispute|adjustment/.test(`${row.reporting_category} ${row.type}`)) unnamed = true;
        const category = row.reporting_category ?? row.type;
        if (category === "charge" || row.type === "charge" || row.type === "payment") balance.charges += row.amount;
        else if (category === "refund" || row.type === "refund" || row.type === "payment_refund") balance.refunds += -row.amount;
        else if (category === "dispute" || category === "dispute_reversal" || row.type === "adjustment") balance.disputes += -row.amount;
        // Payouts and transfers move money out of the balance; they are not revenue, and are left out.
        if (row.type === "payout" || row.type === "transfer") continue;
        balance.fees += row.fee;
        balance.net += row.net;
      }
      const last = answer.data.data.at(-1);
      if (!answer.data.has_more || !last) break;
      cursor = last.id;
      if (page === MAX_PAGES - 1) partial = true;
    }

    if (unnamed) problems.push("Stripe wouldn't say what each refund and dispute was for, so contractor pay's may be counted. The billing key needs to read charges, refunds and disputes.");

    // Stripe Tax: whether it is on, and where Selestial collects.
    const tax = { status: "unknown", registrations: [] as string[], missing: [] as string[] };
    const settings = await getPlatformTaxSettings();
    if (settings.kind === "ok") {
      tax.status = settings.data.status ?? "unknown";
      tax.missing = (settings.data.status_details?.pending?.missing_fields ?? []).slice(0, 10);
    } else problems.push("Stripe Tax settings could not be read.");
    const registrations = await listPlatformTaxRegistrations();
    if (registrations.kind === "ok") {
      tax.registrations = registrations.data.data.map((row) => {
        const state = Object.values(row.country_options ?? {}).find((option) => option?.state)?.state;
        return state ? `${row.country}-${state}` : row.country;
      });
    }

    // Autumn's catalog against the planned one: what is missing, and what a push would break.
    const catalog: { blocking: string[]; warnings: string[]; missing: string[]; problem?: string } = { blocking: [], warnings: [], missing: [] };
    const [livePlans, liveFeatures] = await Promise.all([listPlans(), listFeatures()]);
    if (livePlans.kind === "ok" && liveFeatures.kind === "ok") {
      // The approved included credits stand in when the catalog's push variables aren't set on this backend.
      const drift = catalogDrift(plannedCatalog({ SELESTIAL_OPERATE_CREDITS: String(APPROVED_INCLUDED_CREDITS.operate), ...process.env }), { plans: (livePlans.data.list ?? livePlans.data.data ?? []) as LivePlan[], features: (liveFeatures.data.list ?? liveFeatures.data.data ?? []) as LiveFeature[] });
      catalog.blocking = drift.blocking.slice(0, 30);
      catalog.warnings = drift.warnings.slice(0, 30);
      catalog.missing = drift.additions.slice(0, 30);
    } else catalog.problem = "Autumn's catalog could not be read.";

    await ctx.runMutation(internal.staffFinance.store, { month: args.month, currency, paid, balance, partial, tax, catalog, problems });
  },
});

export const store = internalMutation({
  args: {
    month: v.string(),
    currency: v.string(),
    paid: v.array(v.object({ invoiceId: v.string(), number: v.union(v.string(), v.null()), cents: v.number(), category: v.union(v.literal("subscriptions"), v.literal("credits"), v.literal("messaging"), v.literal("other")), customerHint: v.union(v.string(), v.null()), stripeCustomerId: v.union(v.string(), v.null()), createdAt: v.number() })),
    balance: v.object({ charges: v.number(), refunds: v.number(), disputes: v.number(), fees: v.number(), net: v.number() }),
    partial: v.boolean(),
    tax: v.object({ status: v.string(), registrations: v.array(v.string()), missing: v.array(v.string()) }),
    catalog: v.object({ blocking: v.array(v.string()), warnings: v.array(v.string()), missing: v.array(v.string()), problem: v.optional(v.string()) }),
    problems: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return;
    const env = state.env;
    const byCategory = { subscriptions: 0, credits: 0, messaging: 0, other: 0 };
    const unreconciled: Doc<"financeSnapshots">["unreconciled"] = [];
    for (const row of args.paid) {
      byCategory[row.category] += row.cents;
      if (row.cents <= 0) continue;
      const problem = await reconcileOne(ctx, env, row);
      if (problem) unreconciled.push({ invoiceId: row.invoiceId, number: row.number, companyId: problem.companyId, cents: row.cents, category: row.category, problem: problem.words });
    }
    const existing = await ctx.db
      .query("financeSnapshots")
      .withIndex("by_env_month", (q) => q.eq("env", env).eq("month", args.month))
      .first();
    const doc = { env, month: args.month, takenAt: Date.now(), currency: args.currency, invoices: args.paid.length, byCategory, balance: args.balance, partial: args.partial, tax: args.tax, catalog: args.catalog, unreconciled: unreconciled.slice(0, 200), problems: args.problems };
    if (existing) await ctx.db.replace(existing._id, doc);
    else await ctx.db.insert("financeSnapshots", doc);
  },
});

/**
 * Whether one paid invoice bought what it paid for in Selestial's records: a company to tie it to, and then a plan
 * on Autumn's record, a messaging top-up or a credit purchase. Null when it reconciles.
 */
async function reconcileOne(ctx: MutationCtx, env: Doc<"billingAccounts">["env"], row: { invoiceId: string; category: InvoiceCategory; customerHint: string | null; stripeCustomerId: string | null; createdAt: number }): Promise<{ companyId: Id<"companies"> | null; words: string } | null> {
  let companyId: Id<"companies"> | null = null;
  if (row.stripeCustomerId) {
    const profile = await ctx.db
      .query("billingProfiles")
      .withIndex("by_env_customer", (q) => q.eq("env", env).eq("stripeCustomerId", row.stripeCustomerId!))
      .first();
    companyId = profile?.companyId ?? null;
  }
  if (!companyId) {
    const raw = companyFromHint(row.customerHint);
    const id = raw ? ctx.db.normalizeId("companies", raw) : null;
    if (id && (await ctx.db.get(id))) companyId = id;
  }
  if (!companyId) return { companyId: null, words: "No company matches this Stripe customer." };

  if (row.category === "messaging") {
    const topUp = await ctx.db
      .query("messagingTopUps")
      .withIndex("by_invoice", (q) => q.eq("invoiceId", row.invoiceId))
      .first();
    return topUp ? null : { companyId, words: "Messaging funds were paid for, and no top-up is recorded against this invoice." };
  }
  if (row.category === "credits") {
    const intents = await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", companyId!))
      .order("desc")
      .take(200);
    const found = intents.some((intent) => intent.kind === "top_up" && (intent.invoiceId === row.invoiceId || intent.stripeInvoiceId === row.invoiceId || (intent.stage === "done" && Math.abs(intent.updatedAt - row.createdAt) < DAY)));
    return found ? null : { companyId, words: "AI credits were paid for, and no credit purchase is recorded for this company around that time." };
  }
  if (row.category === "subscriptions") {
    const account = await ctx.db
      .query("billingAccounts")
      .withIndex("by_company_env", (q) => q.eq("companyId", companyId!).eq("env", env))
      .unique();
    // A plan paid in the last 35 days should still be on Autumn's record; older ones may have ended since.
    if (row.createdAt > Date.now() - 35 * DAY && !account?.autumnPlanId) return { companyId, words: "A plan was paid for this period, and billing sync shows no plan on Autumn's record." };
  }
  return null;
}

// ── One company's history ────────────────────────────────────────────────────────────────────────

type Entry = { at: number; kind: "invoice" | "unpaid" | "dispute" | "messaging" | "purchase" | "event"; title: string; detail: string | null; cents: number | null; href: string | null };

export const companyTimeline = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const state = billingState();
    const company = await ctx.db.get(args.companyId);
    if (!company) return null;
    if (!state.connected) return { company: company.name, plan: null, entries: [] as Entry[], workspaceReadAt: null };
    const env = state.env;
    const entries: Entry[] = [];
    const account = await ctx.db
      .query("billingAccounts")
      .withIndex("by_company_env", (q) => q.eq("companyId", args.companyId).eq("env", env))
      .unique();
    const profile = await ctx.db
      .query("billingProfiles")
      .withIndex("by_company_env", (q) => q.eq("companyId", args.companyId).eq("env", env))
      .unique();
    const invoices = await ctx.db
      .query("billingInvoices")
      .withIndex("by_company_env_created", (q) => q.eq("companyId", args.companyId).eq("env", env))
      .order("desc")
      .take(100);
    for (const row of invoices) entries.push({ at: row.createdAt, kind: "invoice", title: `${row.label}${row.number ? ` · ${row.number}` : ""}`, detail: row.refundedCents > 0 ? `${row.status}, ${(row.refundedCents / 100).toFixed(2)} refunded` : row.status, cents: row.totalCents, href: row.hostedUrl });
    const unpaid = await ctx.db
      .query("billingDunning")
      .withIndex("by_company_resolved", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .take(50);
    for (const row of unpaid) {
      entries.push({ at: row.firstFailedAt, kind: "unpaid", title: row.actionRequiredAt !== undefined ? "Renewal waiting for the bank's approval" : `Plan payment failed (${row.attempts} attempt${row.attempts === 1 ? "" : "s"})`, detail: row.resolvedAt !== undefined ? `Resolved: ${row.resolution ?? "closed"}` : row.lockedAt !== undefined ? "Account locked" : (row.lastFailure ?? "Open"), cents: row.amountCents, href: row.hostedUrl });
    }
    const disputes = await ctx.db
      .query("billingDisputes")
      .withIndex("by_company", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .take(50);
    for (const row of disputes) entries.push({ at: row.openedAt, kind: "dispute", title: `Payment disputed (${row.reason.replace(/_/g, " ")})`, detail: row.status.replace(/_/g, " "), cents: row.amountCents, href: null });
    const topUps = await ctx.db
      .query("messagingTopUps")
      .withIndex("by_company_created", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .take(50);
    for (const row of topUps) entries.push({ at: row.createdAt, kind: "messaging", title: row.source === "automatic" ? "Messaging funds added automatically" : "Messaging funds added", detail: row.status.replace(/_/g, " "), cents: row.cents, href: row.invoiceUrl ?? null });
    const intents = await ctx.db
      .query("billingIntents")
      .withIndex("by_company_created", (q) => q.eq("companyId", args.companyId))
      .order("desc")
      .take(50);
    for (const row of intents) {
      if (row.kind === "portal" || row.kind === "payment_method") continue;
      entries.push({ at: row.createdAt, kind: "purchase", title: { plan_change: `Plan change${row.planId ? ` to ${row.planId}` : ""}`, top_up: "AI credit purchase", messaging_top_up: "Messaging funds purchase", cancel: "Cancellation", uncancel: "Cancellation withdrawn" }[row.kind] ?? row.kind, detail: row.stage.replace(/_/g, " "), cents: null, href: null });
    }
    entries.sort((a, b) => b.at - a.at);
    return {
      company: company.name,
      plan: account?.autumnPlanId ?? null,
      monthlyCents: monthlyCentsOf(account?.autumnPlanId) ?? null,
      pastDue: account?.subscription.pastDue ?? false,
      periodEnd: account?.subscription.periodEnd ?? null,
      messagingCents: account?.messaging ? Math.round(account.messaging.remaining / 100) : null,
      credits: account?.credits?.remaining ?? null,
      workspaceReadAt: profile?.fetchedAt ?? null,
      entries: entries.slice(0, 200),
    };
  },
});

/** Reads one company's invoices and payment methods from Stripe again, for the timeline. */
export const refreshCompany = staffMutation({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    if (!(await ctx.db.get(args.companyId))) throw userError("No such company.", "not_found");
    await ctx.scheduler.runAfter(0, internal.billingWorkspace.refreshFor, { companyId: args.companyId });
    return null;
  },
});

/** For tests: the snapshot stored for a month. */
export const snapshotFor = internalQuery({
  args: { month: v.string() },
  handler: async (ctx, args) => {
    const state = billingState();
    if (!state.connected) return null;
    return ctx.db
      .query("financeSnapshots")
      .withIndex("by_env_month", (q) => q.eq("env", state.env).eq("month", args.month))
      .first();
  },
});
