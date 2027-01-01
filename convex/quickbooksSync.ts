/**
 * Copying the company's invoices, payments and refunds into its own QuickBooks Online company. One way: Selestial to QuickBooks.
 * Nothing in QuickBooks changes anything here. Off until the Owner chooses the accounts and turns it on.
 *
 *   What    invoices issued from the day the Owner chose, what was paid and refunded on them, and their customers
 *           (lib/quickbooks/map.ts says how each is written, and what isn't).
 *   When    every ten minutes, and when the Owner asks. Every payment, refund and credit changes its invoice, so following the
 *           invoices that changed finds everything (`cursor`, moved only once a whole look is done).
 *   Once    `quickbooksRecords` says which record there is which record here, for good. Before asking QuickBooks to make one,
 *           that is written down; if the answer is lost, the record is looked for by Selestial's mark before asking again, and
 *           the request carries the same id, which Intuit answers with what it made the first time.
 *   Checked QuickBooks' total has to be the invoice's. When it isn't, the invoice is listed for the Owner and nothing is paid
 *           against it.
 *   Trouble busy: tried again by itself, later each time. Refused: listed with the reason, for the Owner to try again. Access
 *           ended: everything waits for the reconnect.
 *
 * On a live QuickBooks company it is offered only while QUICKBOOKS_SYNC is "on" for the deployment: it writes in a company's
 * books, so it is proven on an Intuit sandbox company first (docs/integrations/quickbooks.md). A sandbox company may always use it.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx, type QueryCtx } from "./_generated/server";
import { areaBuilders } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { REFUND_COUNTS } from "./lib/finance/ledger";
import { localDateKey, startOfLocalDate } from "./lib/finance/settings";
import { qboPost, qboQuery, quoted } from "./lib/quickbooks/api";
import { centsOf, customerBody, displayName, faultCode, fingerprint, invoiceBody, isReal, ITEM, marker, paymentBody, plainFault, refundBody, TAX_ITEM, type Refs } from "./lib/quickbooks/map";
import { accountKindValidator } from "./lib/quickbooks/schema";
import { quickbooksFetch, withAccess } from "./quickbooks";

const { companyQuery, ownerMutation } = areaBuilders("finance");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** An action has ten minutes. A run stops starting new work well before, and what is left waits for the next. */
const RUN_MS = 5 * MINUTE;
const LEASE_MS = 11 * MINUTE;
/** A change is written down by a transaction that began a moment before it is seen, so each look starts a little earlier. */
const OVERLAP_MS = 2 * MINUTE;
const PAGE = 100;
/** After a busy moment at QuickBooks. After the last, it is the Owner's to try again. */
const AGAIN_MS = [5 * MINUTE, 15 * MINUTE, HOUR, 4 * HOUR, 12 * HOUR, 24 * HOUR];

/** A payment or refund is written with its invoice, never from the line by itself. */
const NEVER = Number.MAX_SAFE_INTEGER;

type Connection = Doc<"quickbooksConnections">;
type Kind = Doc<"quickbooksRecords">["kind"];

export const syncOffered = (connection: Pick<Connection, "environment">) => connection.environment === "sandbox" || process.env.QUICKBOOKS_SYNC?.trim().toLowerCase() === "on";

async function connectionOf(ctx: QueryCtx, companyId: Id<"companies">) {
  return ctx.db.query("quickbooksConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).order("desc").first();
}
/** Turned on, connected and still offered: the only state in which anything is written. */
const working = (connection: Connection | null): connection is Connection & { sync: NonNullable<Connection["sync"]> } => connection !== null && connection.status === "connected" && connection.sync?.on === true && syncOffered(connection);

const recordFor = (ctx: QueryCtx, connection: Connection, kind: Kind, localId: string) =>
  ctx.db.query("quickbooksRecords").withIndex("by_company_realm_local", (q) => q.eq("companyId", connection.companyId).eq("realmId", connection.realmId).eq("kind", kind).eq("localId", localId)).unique();

// ── The Owner's screen ───────────────────────────────────────────────────────────────────────────

const SHOWN = 25;
export const status = companyQuery({
  args: {},
  handler: async (ctx) => {
    const connection = await connectionOf(ctx, ctx.companyId);
    if (!connection || connection.status !== "connected") return null;
    const rows = async (state: Doc<"quickbooksRecords">["state"], most: number) => ctx.db.query("quickbooksRecords").withIndex("by_connection_state", (q) => q.eq("connectionId", connection._id).eq("state", state)).order("desc").take(most);
    const [failed, byHand, waiting] = [await rows("failed", 100), await rows("by_hand", 100), await rows("waiting", 100)];
    const { sync } = connection;
    return {
      offered: syncOffered(connection),
      canManage: ctx.role === "owner",
      accounts: connection.accounts?.rows ?? null,
      sync: sync ? { on: sync.on, from: localDateKey(sync.from, ctx.company.timezone), income: sync.income, deposit: sync.deposit, tax: sync.tax ?? null, lastRunAt: sync.lastRunAt ?? null, running: (sync.leaseUntil ?? 0) > Date.now() } : null,
      waiting: waiting.length,
      /** Each needs someone: the reason, and whether trying again can help. */
      problems: [...failed, ...byHand].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, SHOWN).map((row) => ({ id: row._id, kind: row.kind, label: row.label ?? "A record", words: row.words ?? "QuickBooks refused it.", canRetry: row.state === "failed", at: row.updatedAt })),
      problemCount: failed.length + byHand.length,
    };
  },
});

async function forOwner(ctx: MutationCtx & { companyId: Id<"companies"> }): Promise<Connection> {
  const connection = await connectionOf(ctx, ctx.companyId);
  if (!connection || connection.status !== "connected") throw userError("QuickBooks isn't connected.");
  if (!syncOffered(connection)) throw userError("Copying to QuickBooks isn't available yet.");
  return connection;
}

/** Reads the company's accounts again, for one just added in QuickBooks. */
export const readAccounts = ownerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    const connection = await forOwner(ctx);
    await ctx.scheduler.runAfter(0, internal.quickbooksSync.loadAccounts, { connectionId: connection._id });
    return null;
  },
});

/** Turns it on, or changes the accounts. `from` can only be moved earlier: what was copied stays copied. */
export const turnOn = ownerMutation({
  fullPlan: true,
  args: { incomeId: v.string(), depositId: v.string(), taxId: v.union(v.string(), v.null()), from: v.string() },
  handler: async (ctx, args) => {
    const connection = await forOwner(ctx);
    const pick = (kind: "income" | "deposit" | "tax", id: string) => {
      const row = connection.accounts?.rows.find((account) => account.kind === kind && account.id === id);
      if (!row) throw userError("Choose each account from the list. If one is missing, read your accounts again.");
      return { id: row.id, name: row.name };
    };
    const income = pick("income", args.incomeId);
    const deposit = pick("deposit", args.depositId);
    const tax = args.taxId === null ? undefined : pick("tax", args.taxId);
    const now = Date.now();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(args.from)) throw userError("Choose the day to start from.");
    const day = startOfLocalDate(args.from, ctx.company.timezone);
    if (day > now) throw userError("Start from today or an earlier day.");
    const before = connection.sync;
    const from = before ? Math.min(before.from, day) : day;
    await ctx.db.patch(connection._id, {
      sync: {
        on: true, from, income, deposit, ...(tax ? { tax } : {}),
        // A product follows its account: with another account chosen, it is set again in QuickBooks (ensureItem).
        ...(before?.itemId && before.income.id === income.id ? { itemId: before.itemId } : {}),
        ...(before?.taxItemId && before.tax && before.tax.id === tax?.id ? { taxItemId: before.taxItemId } : {}),
        cursor: before && from === before.from ? before.cursor : from,
        // A run under way keeps its hold, and reads the new accounts from its next invoice on.
        ...(before?.leaseUntil !== undefined ? { leaseUntil: before.leaseUntil } : {}),
        ...(before?.lastRunAt !== undefined ? { lastRunAt: before.lastRunAt } : {}),
        turnedOnBy: ctx.member._id, turnedOnAt: now,
      },
    });
    // An invoice that waited for the tax account can go now.
    if (tax && !before?.tax) await againAll(ctx, connection);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "quickbooks.sync_on", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { from: args.from, income: income.name, deposit: deposit.name, tax: tax?.name ?? null } });
    await ctx.scheduler.runAfter(0, internal.quickbooksSync.run, { connectionId: connection._id });
    return null;
  },
});

export const pause = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await connectionOf(ctx, ctx.companyId);
    if (!connection?.sync?.on) return null;
    await ctx.db.patch(connection._id, { sync: { ...connection.sync, on: false } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "quickbooks.sync_off", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

export const syncNow = ownerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    const connection = await forOwner(ctx);
    if (!connection.sync?.on) throw userError("Turn on copying to QuickBooks first.");
    await ctx.scheduler.runAfter(0, internal.quickbooksSync.run, { connectionId: connection._id });
    return null;
  },
});

async function againAll(ctx: MutationCtx, connection: Connection) {
  const rows = await ctx.db.query("quickbooksRecords").withIndex("by_connection_state", (q) => q.eq("connectionId", connection._id).eq("state", "failed")).take(500);
  for (const row of rows) await ctx.db.patch(row._id, { state: "waiting", tries: 0, nextAt: 0, updatedAt: Date.now() });
}

/** Tries everything QuickBooks refused again, once what stopped it is put right there. */
export const tryAgain = ownerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    const connection = await forOwner(ctx);
    if (!connection.sync?.on) throw userError("Turn on copying to QuickBooks first.");
    await againAll(ctx, connection);
    await ctx.scheduler.runAfter(0, internal.quickbooksSync.run, { connectionId: connection._id });
    return null;
  },
});

// ── Accounts ─────────────────────────────────────────────────────────────────────────────────────

const ACCOUNT_KINDS: Record<string, readonly ("income" | "deposit" | "tax")[]> = { Income: ["income"], "Other Income": ["income"], Bank: ["deposit"], "Other Current Asset": ["deposit"], "Other Current Liability": ["tax"] };

export const loadAccounts = internalAction({
  args: { connectionId: v.id("quickbooksConnections") },
  handler: async (ctx, args): Promise<boolean> => {
    const read = await withAccess(ctx, args.connectionId, (access) => qboQuery<{ Id?: string; FullyQualifiedName?: string; Name?: string; AccountType?: string }>({ ...access, fetcher: quickbooksFetch, entity: "Account", where: "Active = true", max: 1000 }));
    if (!read.ok) return false;
    const rows = read.value.flatMap((row) => (row.Id && (row.FullyQualifiedName ?? row.Name) ? (ACCOUNT_KINDS[row.AccountType ?? ""] ?? []).map((kind) => ({ id: row.Id!, name: (row.FullyQualifiedName ?? row.Name)!.slice(0, 200), kind })) : []));
    await ctx.runMutation(internal.quickbooksSync.saveAccounts, { connectionId: args.connectionId, rows });
    return true;
  },
});

export const saveAccounts = internalMutation({
  args: { connectionId: v.id("quickbooksConnections"), rows: v.array(v.object({ id: v.string(), name: v.string(), kind: accountKindValidator })) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (connection?.status === "connected") await ctx.db.patch(connection._id, { accounts: { at: Date.now(), rows: args.rows.sort((a, b) => a.name.localeCompare(b.name)) } });
    return null;
  },
});

// ── Finding what changed ─────────────────────────────────────────────────────────────────────────

/** Every ten minutes: each company that turned it on. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    let started = 0;
    for await (const connection of ctx.db.query("quickbooksConnections").withIndex("by_status", (q) => q.eq("status", "connected"))) {
      if (!working(connection) || (connection.sync.leaseUntil ?? 0) > Date.now()) continue;
      // Spread out, so many companies don't all begin in the same moment.
      await ctx.scheduler.runAfter((started % 60) * 1_000, internal.quickbooksSync.run, { connectionId: connection._id });
      started += 1;
    }
    return started;
  },
});

/** One run at a time for a company. Null: another has it, or it isn't on. */
export const claim = internalMutation({
  args: { connectionId: v.id("quickbooksConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    const now = Date.now();
    if (!working(connection) || (connection.sync.leaseUntil ?? 0) > now) return null;
    await ctx.db.patch(connection._id, { sync: { ...connection.sync, leaseUntil: now + LEASE_MS } });
    return { at: now, since: Math.max(connection.sync.from, connection.sync.cursor - OVERLAP_MS) };
  },
});

export const release = internalMutation({
  args: { connectionId: v.id("quickbooksConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (connection?.sync) await ctx.db.patch(connection._id, { sync: { ...connection.sync, leaseUntil: undefined, lastRunAt: Date.now() } });
    return null;
  },
});

/** One page of invoices that changed since the last whole look. Those that are to be copied, or were, are put in line. */
export const collect = internalMutation({
  args: { connectionId: v.id("quickbooksConnections"), since: v.number(), paginationOpts: paginationOptsValidator, at: v.number() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!working(connection)) return { done: true, cursor: "" };
    const page = await ctx.db.query("invoices").withIndex("by_company_updated", (q) => q.eq("companyId", connection.companyId).gte("updatedAt", args.since)).paginate(args.paginationOpts);
    for (const invoice of page.page) {
      if (invoice.issuedAt === undefined || invoice.issuedAt < connection.sync.from) continue;
      const row = await recordFor(ctx, connection, "invoice", invoice._id);
      const dealt = row !== null && (row.sourceAt ?? 0) >= invoice.updatedAt;
      // In line already, or done with as it is now. One left by an earlier connection to this QuickBooks company is taken up here.
      if (row && (row.connectionId === connection._id ? row.state === "waiting" || dealt : dealt && row.state !== "failed")) continue;
      if (row) await ctx.db.patch(row._id, { connectionId: connection._id, state: "waiting", tries: 0, nextAt: 0, updatedAt: Date.now() });
      // One voided before it was ever copied has nothing there to void.
      else if (invoice.status !== "void") {
        const customer = await ctx.db.get(invoice.customerId);
        await ctx.db.insert("quickbooksRecords", { companyId: connection.companyId, connectionId: connection._id, realmId: connection.realmId, kind: "invoice", localId: invoice._id, state: "waiting", label: [invoice.number, customer?.name].filter(Boolean).join(" · ").slice(0, 200), tries: 0, nextAt: 0, updatedAt: Date.now() });
      }
    }
    if (page.isDone) await ctx.db.patch(connection._id, { sync: { ...connection.sync, cursor: args.at } });
    return { done: page.isDone, cursor: page.continueCursor };
  },
});

export const due = internalQuery({
  args: { connectionId: v.id("quickbooksConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!working(connection)) return [];
    const rows = await ctx.db.query("quickbooksRecords").withIndex("by_connection_state", (q) => q.eq("connectionId", connection._id).eq("state", "waiting").lte("nextAt", Date.now())).take(20);
    return rows.filter((row) => row.kind === "invoice").map((row) => row._id);
  },
});

// ── One invoice, with everything on it ───────────────────────────────────────────────────────────

export const family = internalQuery({
  args: { recordId: v.id("quickbooksRecords") },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.recordId);
    const connection = record ? await ctx.db.get(record.connectionId) : null;
    if (!working(connection)) return "paused" as const;
    if (!record || record.state !== "waiting") return null;
    const invoiceId = ctx.db.normalizeId("invoices", record.localId);
    const invoice = invoiceId ? await ctx.db.get(invoiceId) : null;
    const company = await ctx.db.get(record.companyId);
    const customer = invoice ? await ctx.db.get(invoice.customerId) : null;
    if (!invoice || !company || !customer || invoice.companyId !== record.companyId) return null;
    const [companyId, tz] = [invoice.companyId, company.timezone];
    const credits = await ctx.db.query("invoiceCredits").withIndex("by_company_invoice", (q) => q.eq("companyId", companyId).eq("invoiceId", invoice._id)).take(200);
    const payments = await ctx.db.query("payments").withIndex("by_company_invoice", (q) => q.eq("companyId", companyId).eq("invoiceId", invoice._id)).take(200);
    const refunds = await ctx.db.query("refunds").withIndex("by_company_invoice", (q) => q.eq("companyId", companyId).eq("invoiceId", invoice._id)).take(200);
    const sandbox = connection.environment === "sandbox";
    const real = new Set(payments.filter((payment) => isReal(payment, sandbox)).map((payment) => payment._id));
    return {
      connection, record, invoice, customer, credits,
      issuedOn: localDateKey(invoice.issuedAt ?? invoice.createdAt, tz),
      dueOn: invoice.dueAt ? localDateKey(invoice.dueAt, tz) : null,
      customerRecord: await recordFor(ctx, connection, "customer", customer._id),
      payments: await Promise.all(
        payments.filter((payment) => real.has(payment._id) && payment.amountCents > 0 && (payment.status === "succeeded" || payment.status === "voided")).sort((a, b) => (a.succeededAt ?? a.createdAt) - (b.succeededAt ?? b.createdAt))
          .map(async (payment) => ({ payment, on: payment.manual?.receivedOn ?? localDateKey(payment.succeededAt ?? payment.createdAt, tz), record: await recordFor(ctx, connection, "payment", payment._id) })),
      ),
      refunds: await Promise.all(refunds.filter((refund) => REFUND_COUNTS.includes(refund.status) && real.has(refund.paymentId)).map(async (refund) => ({ refund, on: localDateKey(refund.settledAt ?? refund.createdAt, tz), record: await recordFor(ctx, connection, "refund", refund._id) }))),
    };
  },
});
type Family = Exclude<Awaited<ReturnType<typeof familyOf>>, null | "paused">;
const familyOf = (ctx: ActionCtx, recordId: Id<"quickbooksRecords">) => ctx.runQuery(internal.quickbooksSync.family, { recordId });

const partValidator = v.object({ connectionId: v.id("quickbooksConnections"), kind: v.union(v.literal("customer"), v.literal("invoice"), v.literal("payment"), v.literal("refund")), localId: v.string() });

/** Written down before QuickBooks is asked to make something. Answers whether it was asked before without an answer being kept. */
export const asking = internalMutation({
  args: { ...partValidator.fields, label: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!working(connection)) return { go: false as const };
    const row = await recordFor(ctx, connection, args.kind, args.localId);
    const now = Date.now();
    if (row) await ctx.db.patch(row._id, { askedAt: now, updatedAt: now });
    else await ctx.db.insert("quickbooksRecords", { companyId: connection.companyId, connectionId: connection._id, realmId: connection.realmId, kind: args.kind, localId: args.localId, state: "waiting", askedAt: now, label: args.label, tries: 0, nextAt: NEVER, updatedAt: now });
    return { go: true as const, askedBefore: row?.askedAt !== undefined && row.remoteId === undefined, refusals: row?.refusals ?? 0 };
  },
});

/** QuickBooks refused to make it, so nothing was made. The next try is a request of its own: Intuit may answer an old one with its old refusal. */
export const refused = internalMutation({
  args: partValidator.fields,
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    const row = connection ? await recordFor(ctx, connection, args.kind, args.localId) : null;
    if (row) await ctx.db.patch(row._id, { askedAt: undefined, refusals: (row.refusals ?? 0) + 1 });
    return null;
  },
});

export const wrote = internalMutation({
  args: { ...partValidator.fields, remoteId: v.optional(v.string()), fingerprint: v.optional(v.string()), state: v.optional(v.union(v.literal("synced"), v.literal("voided"), v.literal("by_hand"))), words: v.optional(v.string()), label: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    const row = await recordFor(ctx, connection, args.kind, args.localId);
    // The invoice's own row stays in line until everything on it is done (settle).
    const change = { connectionId: connection._id, ...(args.remoteId ? { remoteId: args.remoteId, askedAt: undefined } : {}), ...(args.fingerprint ? { fingerprint: args.fingerprint } : {}), ...(args.state ? { state: args.state } : {}), words: args.words, ...(args.label ? { label: args.label } : {}), updatedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, change);
    else await ctx.db.insert("quickbooksRecords", { companyId: connection.companyId, realmId: connection.realmId, kind: args.kind, localId: args.localId, state: "synced", tries: 0, nextAt: 0, ...change });
    return null;
  },
});

export const saveItem = internalMutation({
  args: { connectionId: v.id("quickbooksConnections"), which: v.union(v.literal("itemId"), v.literal("taxItemId")), id: v.string(), accountId: v.string() },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    // Another account may have been chosen while it was being made.
    const now = args.which === "itemId" ? connection?.sync?.income.id : connection?.sync?.tax?.id;
    if (connection?.sync && now === args.accountId) await ctx.db.patch(connection._id, { sync: { ...connection.sync, [args.which]: args.id } });
    return null;
  },
});

/** The end of one try at an invoice. */
export const settle = internalMutation({
  args: { recordId: v.id("quickbooksRecords"), sourceAt: v.number(), outcome: v.union(v.literal("synced"), v.literal("voided"), v.literal("busy"), v.literal("failed"), v.literal("by_hand")), words: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.recordId);
    if (!row || row.state !== "waiting") return null;
    const now = Date.now();
    if (args.outcome === "busy" && row.tries < AGAIN_MS.length) await ctx.db.patch(row._id, { tries: row.tries + 1, nextAt: now + AGAIN_MS[row.tries], words: args.words, updatedAt: now });
    else await ctx.db.patch(row._id, { state: args.outcome === "busy" ? "failed" : args.outcome, sourceAt: args.sourceAt, words: args.outcome === "synced" || args.outcome === "voided" ? undefined : args.words, nextAt: 0, updatedAt: now });
    return null;
  },
});

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────

/** Why this invoice stops here. `end`: no other can go either. */
class Stop extends Error {
  constructor(readonly outcome: "busy" | "failed" | "by_hand", message: string, readonly end = false) {
    super(message);
  }
}

type Row = { Id?: string; SyncToken?: string; TotalAmt?: number; PrivateNote?: string; DisplayName?: string; PrimaryEmailAddr?: { Address?: string }; IncomeAccountRef?: { value?: string } };
type Entity = "Customer" | "Invoice" | "Payment" | "RefundReceipt" | "Item";

function writer(ctx: ActionCtx, connectionId: Id<"quickbooksConnections">) {
  const ask = async <T>(call: (access: Parameters<Parameters<typeof withAccess<T>>[2]>[0]) => Promise<T>): Promise<T> => {
    const answer = await withAccess(ctx, connectionId, call);
    if (answer.ok) return answer.value;
    if (answer.kind === "transient") throw new Stop("busy", answer.message);
    if (answer.kind === "rejected") throw new Stop(faultCode(answer.message) === "610" ? "by_hand" : "failed", answer.message);
    throw new Stop("busy", answer.message, true);
  };
  const find = (entity: Entity, where: string) => ask((access) => qboQuery<Row>({ ...access, fetcher: quickbooksFetch, entity, where }));
  const post = async (entity: Entity, body: unknown, options: { requestId?: string; query?: Record<string, string> } = {}): Promise<Row & { Id: string }> => {
    const answer = await ask((access) => qboPost<Record<string, Row>>({ ...access, fetcher: quickbooksFetch, path: entity.toLowerCase(), body, ...options }));
    const row = answer[entity];
    if (!row?.Id) throw new Stop("busy", "QuickBooks answered without saying what it wrote.");
    return row as Row & { Id: string };
  };
  /** As it is in QuickBooks now. Gone: the bookkeeper deleted it, and it is not put back. */
  const now = async (entity: Entity, id: string) => {
    const [row] = await find(entity, `Id = ${quoted(id)}`);
    if (!row?.Id) throw new Stop("by_hand", plainFault("[610]"));
    return row as Row & { Id: string };
  };
  /**
   * Makes a record once. `lookup` finds one by its own fields when an earlier answer was lost, and Selestial's mark on it says
   * whether it is this one.
   */
  const once = async (part: { kind: Kind; localId: string; label?: string }, entity: Entity, body: Record<string, unknown>, lookup: string): Promise<Row & { Id: string; found: boolean }> => {
    const start = await ctx.runMutation(internal.quickbooksSync.asking, { connectionId, ...part });
    if (!start.go) throw new Stop("busy", "Copying to QuickBooks was paused.", true);
    if (start.askedBefore) {
      const known = (await find(entity, lookup)).find((row) => row.PrivateNote?.includes(marker(part.kind, part.localId)));
      if (known?.Id) return { ...known, Id: known.Id, found: true };
    }
    // The same id until it is refused, so an answer Intuit remembers is given again instead of a second record.
    try {
      return { ...(await post(entity, body, { requestId: `sel-${part.kind[0]}-${part.localId}-${start.refusals}` })), found: start.askedBefore };
    } catch (error) {
      if (error instanceof Stop && error.outcome !== "busy") await ctx.runMutation(internal.quickbooksSync.refused, { connectionId, kind: part.kind, localId: part.localId });
      throw error;
    }
  };
  return { ask, find, post, now, once };
}
type Writer = ReturnType<typeof writer>;

/** The product Selestial's lines are on, posting to the chosen account. Found by name, and pointed at that account if it isn't. */
async function ensureItem(ctx: ActionCtx, write: Writer, connection: Connection, which: "itemId" | "taxItemId", name: string, accountId: string): Promise<string> {
  const kept = connection.sync?.[which];
  if (kept) return kept;
  const [found] = await write.find("Item", `Name = ${quoted(name)}`);
  let id = found?.Id;
  const made = { Name: name, Type: "Service", IncomeAccountRef: { value: accountId } };
  if (!id) id = (await write.post("Item", made, { requestId: `sel-item-${fingerprint([connection.realmId, made])}` })).Id;
  if (found?.Id && found.IncomeAccountRef?.value !== accountId) await write.post("Item", { Id: found.Id, SyncToken: found.SyncToken, sparse: true, Name: name, IncomeAccountRef: { value: accountId } });
  await ctx.runMutation(internal.quickbooksSync.saveItem, { connectionId: connection._id, which, id, accountId });
  return id;
}

/** This client in QuickBooks: the one linked, or theirs by name when nothing says it is someone else, or a new one. */
async function ensureCustomer(ctx: ActionCtx, write: Writer, { connection, customer, customerRecord }: Family): Promise<string> {
  if (customerRecord?.remoteId) return customerRecord.remoteId;
  const link = (remoteId: string) => ctx.runMutation(internal.quickbooksSync.wrote, { connectionId: connection._id, kind: "customer", localId: customer._id, remoteId, state: "synced", label: customer.name });
  const own = displayName(customer.name) || "Client";
  const short = customer._id.slice(-6);
  const same = (a?: string, b?: string) => !a || !b || a.trim().toLowerCase() === b.trim().toLowerCase();
  for (const name of [own, displayName(customer.name, ` (${short})`)]) {
    const [found] = await write.find("Customer", `DisplayName = ${quoted(name)}`);
    if (found?.Id) {
      const taken = await ctx.runQuery(internal.quickbooksSync.linkedTo, { connectionId: connection._id, remoteId: found.Id });
      if ((taken === null || taken === customer._id) && same(found.PrimaryEmailAddr?.Address, customer.email)) return (await link(found.Id), found.Id);
      continue;
    }
    try {
      const body = customerBody(customer, name);
      const { Id } = await write.post("Customer", body, { requestId: `sel-c-${fingerprint([customer._id, body])}` });
      await link(Id);
      return Id;
    } catch (error) {
      // The name belongs to a supplier, an employee or someone made inactive: theirs, with a mark of its own.
      if (!(error instanceof Stop) || faultCode(error.message) !== "6240") throw error;
    }
  }
  throw new Stop("failed", `QuickBooks already has someone called ${own}, and no other name was accepted.`);
}

export const linkedTo = internalQuery({
  args: { connectionId: v.id("quickbooksConnections"), remoteId: v.string() },
  handler: async (ctx, args): Promise<string | null> => {
    const connection = await ctx.db.get(args.connectionId);
    if (!connection) return null;
    const rows = ctx.db.query("quickbooksRecords").withIndex("by_company_realm_local", (q) => q.eq("companyId", connection.companyId).eq("realmId", connection.realmId).eq("kind", "customer"));
    for await (const row of rows) if (row.remoteId === args.remoteId) return row.localId;
    return null;
  },
});

async function writeInvoice(ctx: ActionCtx, write: Writer, family: Family): Promise<"synced" | "voided"> {
  const { connection, record, invoice, credits } = family;
  const at = { connectionId: connection._id };
  const sync = connection.sync!;
  if (invoice.status === "void") {
    if (!record.remoteId) {
      // Asked for once and never answered, then voided here: if it was made, it is voided there too.
      const lost = record.askedAt === undefined ? undefined : (await write.find("Invoice", `DocNumber = ${quoted((invoice.number ?? "").slice(0, 21))}`)).find((row) => row.PrivateNote?.includes(marker("invoice", invoice._id)));
      if (lost?.Id) await write.post("Invoice", { Id: lost.Id, SyncToken: lost.SyncToken }, { query: { operation: "void" } });
    } else if (record.fingerprint !== "void") {
      const there = await write.now("Invoice", record.remoteId);
      await write.post("Invoice", { Id: there.Id, SyncToken: there.SyncToken }, { query: { operation: "void" } });
      await ctx.runMutation(internal.quickbooksSync.wrote, { ...at, kind: "invoice", localId: invoice._id, fingerprint: "void" });
    }
    return "voided";
  }

  const refs: Refs = { customer: await ensureCustomer(ctx, write, family), item: await ensureItem(ctx, write, connection, "itemId", ITEM, sync.income.id) };
  if (invoice.totals.taxCents > 0 && sync.tax) refs.taxItem = await ensureItem(ctx, write, connection, "taxItemId", TAX_ITEM, sync.tax.id);
  const made = invoiceBody({ invoice, credits, issuedOn: family.issuedOn, dueOn: family.dueOn, refs });
  if (!made.ok) throw new Stop("failed", made.words);
  const print = fingerprint(made.body);
  let remoteId = record.remoteId;
  if (record.fingerprint !== print || !remoteId) {
    const change = async (id: string) => {
      const there = await write.now("Invoice", id);
      return write.post("Invoice", { ...made.body, Id: there.Id, SyncToken: there.SyncToken, sparse: true });
    };
    let there: Row & { Id: string };
    if (remoteId) there = await change(remoteId);
    else {
      const first = await write.once({ kind: "invoice", localId: invoice._id }, "Invoice", made.body, `DocNumber = ${quoted((invoice.number ?? "").slice(0, 21))}`);
      await ctx.runMutation(internal.quickbooksSync.wrote, { ...at, kind: "invoice", localId: invoice._id, remoteId: first.Id });
      // One made by an earlier try may say what the invoice said then.
      there = first.found ? await change(first.Id) : first;
    }
    remoteId = there.Id;
    const total = centsOf(there.TotalAmt);
    if (total !== made.cents) throw new Stop("failed", `QuickBooks shows ${total === null ? "no total" : `$${(total / 100).toFixed(2)}`} for this invoice and Selestial shows $${(made.cents / 100).toFixed(2)}. Its payments wait until they agree. Look at its lines and tax in QuickBooks.`);
    await ctx.runMutation(internal.quickbooksSync.wrote, { ...at, kind: "invoice", localId: invoice._id, remoteId, fingerprint: print });
  }

  let open = made.cents;
  for (const { payment, on, record: known } of family.payments) {
    const part = { kind: "payment" as const, localId: payment._id, label: `Payment on ${invoice.number ?? "an invoice"}` };
    if (payment.status === "voided") {
      if (!known?.remoteId || known.state === "voided") continue;
      const there = await write.now("Payment", known.remoteId);
      await write.post("Payment", { Id: there.Id, SyncToken: there.SyncToken, sparse: true }, { query: { operation: "update", include: "void" } });
      await ctx.runMutation(internal.quickbooksSync.wrote, { ...at, ...part, state: "voided" });
      continue;
    }
    if (!known?.remoteId) {
      const { Id } = await write.once(part, "Payment", paymentBody({ payment, on, openCents: open, invoiceRef: remoteId, customerRef: refs.customer, depositRef: sync.deposit.id }), `CustomerRef = ${quoted(refs.customer)} and TxnDate = ${quoted(on)}`);
      await ctx.runMutation(internal.quickbooksSync.wrote, { ...at, ...part, remoteId: Id, state: "synced" });
    }
    open = Math.max(0, open - payment.amountCents);
  }
  for (const { refund, on, record: known } of family.refunds) {
    if (known?.remoteId || known?.state === "by_hand") continue;
    const part = { kind: "refund" as const, localId: refund._id, label: `Refund on ${invoice.number ?? "an invoice"}` };
    // Money went back and the customer still owes it. QuickBooks has no one record for that.
    if (!refund.alsoCredit) {
      await ctx.runMutation(internal.quickbooksSync.wrote, { ...at, ...part, state: "by_hand", words: `$${(refund.amountCents / 100).toFixed(2)} was refunded on ${new Date(`${on}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" })} and the customer still owes it. Record that in QuickBooks by hand.` });
      continue;
    }
    const { Id } = await write.once(part, "RefundReceipt", refundBody({ refund, on, number: invoice.number ?? null, customerRef: refs.customer, itemRef: refs.item, depositRef: sync.deposit.id }), `TxnDate = ${quoted(on)}`);
    await ctx.runMutation(internal.quickbooksSync.wrote, { ...at, ...part, remoteId: Id, state: "synced" });
  }
  return "synced";
}

export const run = internalAction({
  args: { connectionId: v.id("quickbooksConnections") },
  handler: async (ctx, args): Promise<null> => {
    const { connectionId } = args;
    const claimed = await ctx.runMutation(internal.quickbooksSync.claim, { connectionId });
    if (!claimed) return null;
    let more = false;
    let ended = false;
    try {
      for (let cursor: string | null = null; ; ) {
        const page: { done: boolean; cursor: string } = await ctx.runMutation(internal.quickbooksSync.collect, { connectionId, since: claimed.since, at: claimed.at, paginationOpts: { cursor, numItems: PAGE } });
        if (page.done) break;
        cursor = page.cursor;
      }
      const write = writer(ctx, connectionId);
      work: for (;;) {
        const rows = await ctx.runQuery(internal.quickbooksSync.due, { connectionId });
        if (!rows.length) break;
        for (const recordId of rows) {
          if (Date.now() - claimed.at > RUN_MS) {
            more = true;
            break work;
          }
          const family = await familyOf(ctx, recordId);
          if (family === "paused") break work;
          if (!family) {
            await ctx.runMutation(internal.quickbooksSync.settle, { recordId, sourceAt: Date.now(), outcome: "by_hand", words: "The invoice isn't in Selestial any more." });
            continue;
          }
          const sourceAt = family.invoice.updatedAt;
          try {
            await ctx.runMutation(internal.quickbooksSync.settle, { recordId, sourceAt, outcome: await writeInvoice(ctx, write, family) });
          } catch (error) {
            const stop = error instanceof Stop ? error : new Stop("busy", "Something went wrong on our side while copying this.");
            if (!(error instanceof Stop)) console.error("quickbooksSync", recordId, error instanceof Error ? error.message : "failed");
            // Access ended, or it was paused: nothing is wrong with this invoice, and it waits as it was.
            if (stop.end) {
              ended = true;
              break work;
            }
            await ctx.runMutation(internal.quickbooksSync.settle, { recordId, sourceAt, outcome: stop.outcome, words: plainFault(stop.message) });
          }
        }
      }
      // QuickBooks answered: what it refused is on the list by itself, and isn't the connection's trouble.
      if (!ended) await ctx.runMutation(internal.quickbooks.markChecked, { connectionId });
    } finally {
      await ctx.runMutation(internal.quickbooksSync.release, { connectionId });
    }
    if (more) await ctx.scheduler.runAfter(0, internal.quickbooksSync.run, { connectionId });
    return null;
  },
});
