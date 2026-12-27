/**
 * The money and the term of a service contract: its fixed monthly fee, each site's month beside its bid, and the end of its
 * agreement.
 *
 * Everything here prepares or records. A month's fee is a draft invoice the Owner issues in Finance; a renewal reminder is a
 * task; a decision about a renewal changes no price, date, visit or agreement. Money is the Owner's to see, as in Finance.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { owned } from "./lib/access";
import { entitledBuilders } from "./lib/builders";
import { commercialVerdict } from "./lib/commercial/access";
import { contractMonth, monthRecords, siteMonth } from "./lib/commercial/actuals";
import { draftDueFees, draftFee, feeFor, feesOf, heldWords, periodRow, siteServices, wholeService } from "./lib/commercial/feeDrafts";
import { addMonth, feeWords, isMonth, monthOf, monthWords, splitProblem } from "./lib/commercial/fees";
import { DEFAULT_REMINDER_DAYS, daysUntil, reminderDue, reminderProblem, termEnd } from "./lib/commercial/renewals";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { requireFinance } from "./lib/finance/authority";
import { isManager, isOwner } from "./lib/roles";
import { todayIn } from "./lib/sales/plans";
import type { ProposalContent } from "./lib/sales/proposalContent";
import { liveTaskByKey, openTask, setTaskState } from "./lib/taskState";
import { optionalText, text } from "./lib/text";

const { companyQuery, managerMutation, ownerMutation, ownerQuery } = entitledBuilders({ feature: "commercial_billing" });

type Ctx = QueryCtx | MutationCtx;
type Contract = Doc<"serviceContracts">;
const DAY = 86_400_000;
const SYSTEM = { kind: "system" } as const;

// ── When the term ends ───────────────────────────────────────────────────────────────────────

type End = { endsOn: string; agreementId?: Id<"agreements">; from: "agreement" | "proposal"; renewsItself: boolean };

/**
 * The contract's end: the signed agreement's own date, or, until one is recorded there, the accepted length counted from
 * the first day of service. Null for month to month, or before service starts.
 */
async function endOf(ctx: Ctx, contract: Contract): Promise<End | null> {
  const setup = await ctx.db.get(contract.setupId);
  const agreement = setup?.agreementId ? await ctx.db.get(setup.agreementId) : null;
  if (agreement && !agreement.archivedAt && !agreement.lifecycle.terminatedOn) {
    const on = agreement.lifecycle.renewalOn ?? agreement.lifecycle.expiresOn;
    if (on) return { endsOn: on, agreementId: agreement._id, from: "agreement", renewsItself: agreement.terms.autoRenew === true };
  }
  const version = await ctx.db
    .query("proposalVersions")
    .withIndex("by_proposal_version", (q) => q.eq("proposalId", contract.proposalId).eq("version", contract.proposalVersion))
    .unique();
  const months = Number(/^(\d+)/.exec((version?.content as ProposalContent | undefined)?.terms.contractTerm ?? "")?.[1] ?? 0);
  const service = wholeService(await siteServices(ctx, contract));
  return months && service ? { endsOn: termEnd(service.from, months), ...(agreement ? { agreementId: agreement._id } : {}), from: "proposal", renewsItself: false } : null;
}

const renewalRow = (ctx: Ctx, contractId: Id<"serviceContracts">, endsOn: string) =>
  ctx.db
    .query("contractRenewals")
    .withIndex("by_contract", (q) => q.eq("contractId", contractId).eq("endsOn", endsOn))
    .unique();

/** The record for this end date. A new date starts with the reminders and owner the last one had. */
async function ensureRenewal(ctx: MutationCtx, contract: Contract, end: End): Promise<Doc<"contractRenewals">> {
  const found = await renewalRow(ctx, contract._id, end.endsOn);
  if (found) {
    if (found.agreementId !== end.agreementId) await ctx.db.patch(found._id, { agreementId: end.agreementId });
    return (await ctx.db.get(found._id))!;
  }
  const last = await ctx.db
    .query("contractRenewals")
    .withIndex("by_contract", (q) => q.eq("contractId", contract._id))
    .order("desc")
    .first();
  const now = Date.now();
  const id = await ctx.db.insert("contractRenewals", { companyId: contract.companyId, contractId: contract._id, ...(end.agreementId ? { agreementId: end.agreementId } : {}), endsOn: end.endsOn, reminderDays: last?.reminderDays ?? [...DEFAULT_REMINDER_DAYS], given: [], ...(last?.ownerId ? { ownerId: last.ownerId } : {}), createdAt: now, updatedAt: now });
  return (await ctx.db.get(id))!;
}

const taskKey = (row: Pick<Doc<"contractRenewals">, "contractId" | "endsOn">) => `contract-renewal:${row.contractId}:${row.endsOn}`;

/** Gives the reminder that is due, as one task that moves closer. It contacts nobody outside the company. */
async function remind(ctx: MutationCtx, contract: Contract): Promise<boolean> {
  const end = await endOf(ctx, contract);
  if (!end) return false;
  const row = await ensureRenewal(ctx, contract, end);
  if (row.decision) return false;
  const today = todayIn(contract.timezone);
  const due = reminderDue(row.reminderDays, row.given.map((g) => g.days), row.endsOn, today);
  if (!due) return false;
  const now = Date.now();
  const left = daysUntil(row.endsOn, today);
  const customer = await ctx.db.get(contract.customerId);
  const owner = row.ownerId ? await ctx.db.get(row.ownerId) : null;
  const nextAction = `${owner?.status === "active" ? `${owner.name}: ` : ""}decide whether to renew, change or end it. It ${end.renewsItself ? "is set to renew" : "ends"} on ${row.endsOn}, in ${left} ${left === 1 ? "day" : "days"}. Selestial renews and reprices nothing.${row.note ? ` ${row.note}` : ""}`.slice(0, 500);
  const next = row.reminderDays.filter((n) => n < due.at).sort((a, b) => b - a)[0] ?? 0;
  const dueAt = now + Math.max(1, left - next) * DAY;
  const live = await liveTaskByKey(ctx, contract.companyId, taskKey(row));
  if (live) await setTaskState(ctx, live, live.status, { nextAction: live.status === "open" ? nextAction : live.nextAction, waitingOn: live.waitingOn, followUpAt: live.followUpAt, openQuestion: live.openQuestion, dueAt }, SYSTEM, { sameStatus: true });
  else
    await openTask(ctx, {
      companyId: contract.companyId,
      agent: "retention",
      title: `Decide on ${customer?.name ?? "a client"}'s contract`.slice(0, 200),
      nextAction,
      dueAt,
      completionCondition: "A person recorded whether to renew, change or end it. Any new terms are their own signed document.",
      about: { table: "customers", id: contract.customerId },
      key: taskKey(row),
      actor: SYSTEM,
    });
  await ctx.db.patch(row._id, { given: [...row.given, ...due.all.map((days) => ({ days, at: now }))], updatedAt: now });
  await recordEvent(ctx, { companyId: contract.companyId, type: "service_contract.renewal_reminder", actor: SYSTEM, subject: { table: "serviceContracts", id: contract._id }, data: { endsOn: row.endsOn, daysLeft: left } });
  return true;
}

const DECISION_WORDS = { renew: "Renew it", change: "Change the terms", end: "Let it end" } as const;

export async function renewalView(ctx: Ctx, contract: Contract) {
  const end = await endOf(ctx, contract);
  if (!end) return null;
  const row = await renewalRow(ctx, contract._id, end.endsOn);
  const owner = row?.ownerId ? await ctx.db.get(row.ownerId) : null;
  const by = row?.decision ? await ctx.db.get(row.decision.by) : null;
  return {
    endsOn: end.endsOn,
    from: end.from,
    renewsItself: end.renewsItself,
    daysLeft: daysUntil(end.endsOn, todayIn(contract.timezone)),
    reminderDays: [...(row?.reminderDays ?? DEFAULT_REMINDER_DAYS)].sort((a, b) => b - a),
    given: row?.given ?? [],
    owner: owner?.status === "active" ? { id: owner._id, name: owner.name } : null,
    note: row?.note ?? null,
    decision: row?.decision ? { kind: row.decision.kind, words: DECISION_WORDS[row.decision.kind], note: row.decision.note ?? null, by: by?.name ?? "Someone", at: row.decision.at } : null,
  };
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────

async function contractRow(ctx: QueryCtx, contract: Contract, withMoney: boolean) {
  const customer = await ctx.db.get(contract.customerId);
  const sites = await siteServices(ctx, contract);
  const today = todayIn(contract.timezone);
  const ended = sites.length > 0 && sites.every((site) => site.service.to !== null && site.service.to < today);
  const fee = withMoney ? feeFor(await feesOf(ctx, contract._id), monthOf(today)) : null;
  return { id: contract._id, setupId: contract.setupId, client: customer?.name ?? "A client", sites: sites.map((site) => site.label), state: ended ? ("ended" as const) : contract.status, fee: fee ? { cents: fee.cents, timing: fee.timing } : null, renewal: ended ? null : await renewalView(ctx, contract) };
}

/** Every contract, the ones ending soonest first. Fees show to the Owner only. */
export const contracts = companyQuery({
  args: {},
  handler: async (ctx) => {
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_billing");
    if (!verdict.ok) return { allowed: false as const, why: verdict.words };
    const found = await ctx.db
      .query("serviceContracts")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId))
      .take(201);
    const rows: Awaited<ReturnType<typeof contractRow>>[] = [];
    for (const contract of found.slice(0, 200)) rows.push(await contractRow(ctx, contract, isOwner(ctx.role)));
    const soon = (row: (typeof rows)[number]) => (row.renewal && !row.renewal.decision && row.renewal.daysLeft >= 0 ? row.renewal.daysLeft : Infinity);
    rows.sort((a, b) => soon(a) - soon(b) || a.client.localeCompare(b.client));
    return { allowed: true as const, rows, more: found.length > 200, role: ctx.role };
  },
});

/** The end of one contract's term, for the people who plan around it. */
export const renewal = companyQuery({
  args: { contractId: v.id("serviceContracts") },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    if (!(await commercialVerdict(ctx, ctx.company, "commercial_billing")).ok) return null;
    const members = isManager(ctx.role) ? await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(200) : [];
    return { canManage: isManager(ctx.role), view: await renewalView(ctx, contract), members: members.filter((row) => row.status === "active").map((row) => ({ id: row._id, name: row.name })) };
  },
});

/** One contract's month: the fee and its invoice, and each site beside its bid. The Owner's only: it holds pay and margins. */
export const month = ownerQuery({
  args: { contractId: v.id("serviceContracts"), month: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    const contract = await owned(ctx, args.contractId);
    const verdict = await commercialVerdict(ctx, ctx.company, "commercial_billing");
    if (!verdict.ok) return { allowed: false as const, why: verdict.words };
    const now = monthOf(todayIn(contract.timezone));
    if (args.month !== undefined && !isMonth(args.month)) throw userError("Choose a month.");
    const shown = args.month ?? now;
    const services = await siteServices(ctx, contract);
    const started = wholeService(services);
    const fees = await feesOf(ctx, contract._id);
    const fee = feeFor(fees, shown);
    const sites = [];
    const records = await monthRecords(ctx, contract, shown);
    for (const site of services.slice(0, 25)) sites.push(await siteMonth(ctx, ctx.company, contract, site, shown, records));
    const invoice = await contractMonth(ctx, contract, shown);
    return {
      allowed: true as const,
      month: shown,
      now,
      first: started ? monthOf(started.from) : now,
      fee: fee ? { version: fee.version, cents: fee.cents, timing: fee.timing, partMonth: fee.partMonth, split: fee.split ?? null, words: feeWords(fee), agreed: fee.agreed, from: fee.from } : null,
      later: fees.filter((row) => row.from > shown).map((row) => ({ version: row.version, cents: row.cents, from: row.from, agreed: row.agreed })),
      invoice,
      /** Why this month isn't drafted though it had service. */
      held: fee && !invoice ? heldWords(fee, shown, services, (await ctx.db.get(contract.setupId))?.sites.length ?? 0) : null,
      sites,
      siteLabels: ((await ctx.db.get(contract.setupId))?.sites ?? []).map((site) => ({ key: site.key, label: site.label })),
    };
  },
});

// ── The fee ───────────────────────────────────────────────────────────────────────────────

const splitValidator = v.array(v.object({ siteKey: v.string(), cents: v.number() }));

/**
 * A new fee from a later month, once the client has agreed to it. It is a new version: months already drafted keep theirs,
 * and the signed agreement isn't changed, so a change to it is still its own signed document.
 */
export const changeFee = ownerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), version: v.number(), cents: v.number(), split: v.optional(splitValidator), from: v.string(), clientAgreed: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "draft");
    const contract = await owned(ctx, args.contractId);
    const fees = await feesOf(ctx, contract._id);
    const last = [...fees].sort((a, b) => b.version - a.version)[0];
    if (!last) throw userError("This contract is billed by the visit. A fixed fee is agreed in a proposal the client accepts.");
    if (last.version !== args.version) throw userError("The fee was changed after you opened this. Reload to see it, then make your change again.");
    if (!Number.isSafeInteger(args.cents) || args.cents <= 0 || args.cents > 10_000_000) throw userError("Enter the fee as an amount above zero, up to $100,000.");
    if (!isMonth(args.from) || args.from <= monthOf(todayIn(contract.timezone))) throw userError("A new fee starts with a later month.");
    if (await periodRow(ctx, contract._id, args.from)) throw userError(`${monthWords(args.from)} already has an invoice. Choose a later month.`);
    const keys = ((await ctx.db.get(contract.setupId))?.sites ?? []).map((site) => site.key);
    const split = args.split ?? (keys.length === 1 ? [{ siteKey: keys[0]!, cents: args.cents }] : undefined);
    const problem = split ? splitProblem(args.cents, split, keys) : null;
    if (problem) throw userError(problem);
    const agreed = text(args.clientAgreed, "How the client agreed", 300);
    await ctx.db.insert("contractFees", { companyId: ctx.companyId, contractId: contract._id, version: last.version + 1, cents: args.cents, timing: last.timing, partMonth: last.partMonth, ...(split ? { split } : {}), from: args.from, agreed, by: ctx.member._id, createdAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.fee_changed", actor: byMember(ctx), subject: { table: "serviceContracts", id: contract._id }, data: { version: last.version + 1, cents: args.cents, from: args.from } });
    return { version: last.version + 1 };
  },
});

/** Divides one price between its sites, for margins and for the lines on later invoices. The client's total doesn't change. */
export const divideFee = ownerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), version: v.number(), split: splitValidator },
  handler: async (ctx, args) => {
    requireFinance(ctx, "draft");
    const contract = await owned(ctx, args.contractId);
    const fee = (await feesOf(ctx, contract._id)).find((row) => row.version === args.version);
    if (!fee) throw userError("That fee no longer exists. Reload and try again.");
    if (fee.split) throw userError("This fee is already divided. A different division starts with a new fee.");
    const setup = await ctx.db.get(contract.setupId);
    const problem = splitProblem(fee.cents, args.split, (setup?.sites ?? []).map((site) => site.key));
    if (problem) throw userError(problem);
    await ctx.db.patch(fee._id, { split: args.split });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.fee_divided", actor: byMember(ctx), subject: { table: "serviceContracts", id: contract._id }, data: { version: fee.version } });
    return null;
  },
});

/** Drafts a month again after its invoice was voided. A month with a live invoice keeps it. */
export const draftAgain = ownerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), month: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "draft");
    const contract = await owned(ctx, args.contractId);
    if (!isMonth(args.month)) throw userError("Choose a month.");
    const row = await periodRow(ctx, contract._id, args.month);
    const invoice = row ? await ctx.db.get(row.invoiceId) : null;
    if (!row || !invoice) throw userError("This month has no invoice yet. It is drafted when it is due.");
    if (invoice.status !== "void") return { invoiceId: invoice._id, existing: true };
    const invoiceId = await draftFee(ctx, contract, args.month, byMember(ctx), true);
    if (!invoiceId) throw userError("There was no service to bill in that month.");
    return { invoiceId, existing: false };
  },
});

/** The Owner says the recorded expenses are all there were, so a month with none means none were spent. */
export const confirmCosts = ownerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), siteKey: v.string(), month: v.string(), complete: v.boolean() },
  handler: async (ctx, args) => {
    const contract = await owned(ctx, args.contractId);
    const setup = await ctx.db.get(contract.setupId);
    if (!isMonth(args.month) || !setup?.sites.some((site) => site.key === args.siteKey)) throw userError("That site or month isn't in this contract.");
    const row = await ctx.db
      .query("siteMonths")
      .withIndex("by_site_month", (q) => q.eq("contractId", contract._id).eq("siteKey", args.siteKey).eq("month", args.month))
      .unique();
    if (args.complete && !row) await ctx.db.insert("siteMonths", { companyId: ctx.companyId, contractId: contract._id, siteKey: args.siteKey, month: args.month, costsComplete: { by: ctx.member._id, at: Date.now() } });
    if (!args.complete && row) await ctx.db.delete(row._id);
    return null;
  },
});

// ── Renewals ──────────────────────────────────────────────────────────────────────────────

async function currentRenewal(ctx: MutationCtx & { companyId: Id<"companies"> }, contractId: Id<"serviceContracts">, endsOn: string) {
  const contract = await owned(ctx, contractId);
  const end = await endOf(ctx, contract);
  if (!end) throw userError("This contract has no end date yet. It runs month to month, or its service hasn't started.");
  if (end.endsOn !== endsOn) throw userError(`The end date changed to ${end.endsOn} after you opened this. Look again before you decide.`);
  return { contract, row: await ensureRenewal(ctx, contract, end) };
}

/** Who is reminded, when, and a note for them. */
export const planRenewal = managerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), endsOn: v.string(), reminderDays: v.array(v.number()), ownerId: v.union(v.id("members"), v.null()), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { row } = await currentRenewal(ctx, args.contractId, args.endsOn);
    const problem = reminderProblem(args.reminderDays);
    if (problem) throw userError(problem);
    if (args.ownerId && (await owned(ctx, args.ownerId)).status !== "active") throw userError("Choose someone who is active in your company.");
    await ctx.db.patch(row._id, { reminderDays: [...args.reminderDays].sort((a, b) => b - a), ownerId: args.ownerId ?? undefined, note: optionalText(args.note, "The note", 300), updatedAt: Date.now() });
    return null;
  },
});

/** Records a decision, or takes it back. It changes nothing else: the new terms are a proposal or an agreement of their own. */
export const decideRenewal = managerMutation({
  fullPlan: true,
  args: { contractId: v.id("serviceContracts"), endsOn: v.string(), decision: v.union(v.literal("renew"), v.literal("change"), v.literal("end"), v.null()), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const { contract, row } = await currentRenewal(ctx, args.contractId, args.endsOn);
    const now = Date.now();
    const note = optionalText(args.note, "The note", 500);
    await ctx.db.patch(row._id, { decision: args.decision ? { kind: args.decision, ...(note ? { note } : {}), by: ctx.member._id, at: now } : undefined, updatedAt: now });
    const live = args.decision ? await liveTaskByKey(ctx, ctx.companyId, taskKey(row)) : null;
    if (live) await setTaskState(ctx, live, "done", { outcome: `${DECISION_WORDS[args.decision!]}.${note ? ` ${note}` : ""}`.slice(0, 500), closedAt: now, withPersonSince: null }, byMember(ctx));
    await recordEvent(ctx, { companyId: ctx.companyId, type: "service_contract.renewal_decided", actor: byMember(ctx), subject: { table: "serviceContracts", id: contract._id }, data: { endsOn: row.endsOn, decision: args.decision ?? "undecided" } });
    return null;
  },
});

// ── Every few hours ─────────────────────────────────────────────────────────────────────────

/**
 * Drafts the fees that are due and gives the reminders that are due, a page of contracts at a time. A company that moved to
 * a plan without these keeps both for the contracts it already has: its clients still owe their fee.
 */
export const sweep = internalMutation({
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const page = await ctx.db.query("serviceContracts").paginate({ cursor: args.cursor ?? null, numItems: 20 });
    for (const contract of page.page) await ctx.scheduler.runAfter(0, internal.commercialBilling.one, { contractId: contract._id });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.commercialBilling.sweep, { cursor: page.continueCursor });
  },
});

export const one = internalMutation({
  args: { contractId: v.id("serviceContracts") },
  handler: async (ctx, args) => {
    const contract = await ctx.db.get(args.contractId);
    const company = contract ? await ctx.db.get(contract.companyId) : null;
    if (!contract || !company || company.closingAt !== undefined || company.deletedAt !== undefined || company.suspendedAt) return null;
    const today = todayIn(contract.timezone);
    const service = wholeService(await siteServices(ctx, contract));
    // A contract over for more than two months has nothing left to draft or decide.
    if (service?.to && monthOf(service.to) < addMonth(monthOf(today), -2)) return null;
    return { drafted: await draftDueFees(ctx, contract), reminded: service?.to && service.to < today ? false : await remind(ctx, contract) };
  },
});
