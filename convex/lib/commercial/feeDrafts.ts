/**
 * Each month's draft invoice for a contract's fixed fee. A draft only: the Owner reviews and issues it in Finance.
 *
 * A month is billed once: `feePeriods` holds one row for the contract and month, found before anything is made, in the same
 * transaction that makes the invoice. Neither a second run, a changed fee nor a voided invoice makes another by itself.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { recordEvent, type Actor } from "../events";
import { emptyTotals, recompute } from "../finance/ledger";
import { linesTotal } from "../finance/money";
import type { InvoiceLine } from "../finance/schema";
import { settingsOf, settingsRow } from "../finance/settings";
import { controlOn } from "../recurring/controls";
import { todayIn } from "../sales/plans";
import { openTask } from "../taskState";
import { amountFor, daysCovered, firstDay, lastDay, monthsToCheck, monthWords, readyToDraft, type Service } from "./fees";

type Ctx = QueryCtx | MutationCtx;
export type Fee = Doc<"contractFees">;

export const feesOf = (ctx: Ctx, contractId: Id<"serviceContracts">): Promise<Fee[]> =>
  ctx.db
    .query("contractFees")
    .withIndex("by_contract", (q) => q.eq("contractId", contractId))
    .take(100);

/** The fee agreed for a month: the latest version that had started by then. */
export function feeFor(fees: readonly Fee[], month: string): Fee | null {
  return [...fees].filter((fee) => fee.from <= month).sort((a, b) => b.from.localeCompare(a.from) || b.version - a.version)[0] ?? null;
}

export type SiteService = { key: string; label: string; propertyId: Id<"properties">; planId: Id<"recurringPlans">; service: Service; paused: boolean };

/** Each started site and the dates its service runs. */
export async function siteServices(ctx: Ctx, contract: Doc<"serviceContracts">): Promise<SiteService[]> {
  const setup = await ctx.db.get(contract.setupId);
  const out: SiteService[] = [];
  for (const site of setup?.sites ?? []) {
    const plan = site.planId ? await ctx.db.get(site.planId) : null;
    if (plan) out.push({ key: site.key, label: site.label, propertyId: site.propertyId, planId: plan._id, service: { from: plan.startDate, to: plan.endDate ?? null }, paused: plan.status === "paused" || plan.pause !== undefined });
  }
  return out;
}

/** The contract's own service: from its first site's start to its last one's end. */
export function wholeService(sites: readonly SiteService[]): Service | null {
  if (!sites.length) return null;
  const from = sites.map((s) => s.service.from).sort()[0]!;
  const ends = sites.map((s) => s.service.to);
  return { from, to: ends.includes(null) ? null : (ends as string[]).sort().at(-1)! };
}

/**
 * When one undivided price is owed in full: while every site in the contract has service. With a site not started, or one
 * already ended, only part of it is owed, and nobody has said which part.
 */
export function everySite(sites: readonly SiteService[], inContract: number): Service | null {
  if (!sites.length || sites.length < inContract) return null;
  const from = sites.map((s) => s.service.from).sort().at(-1)!;
  const to = sites.flatMap((s) => s.service.to ?? []).sort()[0] ?? null;
  return to && to < from ? null : { from, to };
}

/** Whether every site in service was paused from the month's first day to its last. */
async function pausedAllMonth(ctx: Ctx, sites: readonly SiteService[], month: string): Promise<boolean> {
  const covered = sites.filter((site) => daysCovered(month, site.service));
  if (!covered.length) return false;
  for (const site of covered) {
    const pause = (await ctx.db.get(site.planId))?.pause;
    if (!pause || pause.from > firstDay(month) || (pause.until !== undefined && pause.until < lastDay(month))) return false;
  }
  return true;
}

const sitesInContract = async (ctx: Ctx, contract: Doc<"serviceContracts">) => (await ctx.db.get(contract.setupId))?.sites.length ?? 0;

/** Why a month can't be drafted though some of it had service: the price covers sites that weren't all in service. */
export function heldWords(fee: Fee, month: string, sites: readonly SiteService[], inContract: number): string | null {
  const service = wholeService(sites);
  const some = service ? daysCovered(month, service) : null;
  if (fee.split || !some) return null;
  const all = everySite(sites, inContract);
  const full = all ? daysCovered(month, all) : null;
  return full && full.days === some.days ? null : `One price covers ${inContract} sites, and they weren't all in service for the same days of ${monthWords(month)}. Divide the fee between them, and each site in service is billed its part.`;
}

export const periodRow = (ctx: Ctx, contractId: Id<"serviceContracts">, period: string) =>
  ctx.db
    .query("feePeriods")
    .withIndex("by_period", (q) => q.eq("contractId", contractId).eq("period", period).eq("purpose", "monthly_fee"))
    .unique();

export type FeeLine = { siteKey: string | null; description: string; cents: number };

/** What a month's invoice says. A divided fee has a line for each site; an undivided one has a single line. */
export function feeLines(fee: Fee, month: string, sites: readonly SiteService[], inContract: number): FeeLine[] {
  const words = (label: string | null, amount: { days: number; of: number }) => `Monthly cleaning${label ? ` · ${label}` : ""} · ${monthWords(month)}${fee.partMonth === "days" && amount.days < amount.of ? ` (${amount.days} of ${amount.of} days)` : ""}`;
  if (!fee.split) {
    const service = heldWords(fee, month, sites, inContract) ? null : everySite(sites, inContract);
    const amount = service ? amountFor(fee.cents, fee.partMonth, month, service) : null;
    return amount ? [{ siteKey: null, description: words(null, amount), cents: amount.cents }] : [];
  }
  return fee.split.flatMap((share) => {
    const site = sites.find((s) => s.key === share.siteKey);
    const amount = site && share.cents > 0 ? amountFor(share.cents, fee.partMonth, month, site.service) : null;
    return amount ? [{ siteKey: share.siteKey, description: words(site!.label, amount), cents: amount.cents }] : [];
  });
}

/** Makes one month's draft if it has none. `again` replaces a voided one, when a person asks. */
export async function draftFee(ctx: MutationCtx, contract: Doc<"serviceContracts">, month: string, actor: Actor, again = false): Promise<Id<"invoices"> | null> {
  const row = await periodRow(ctx, contract._id, month);
  if (row) {
    const invoice = await ctx.db.get(row.invoiceId);
    if (!again || (invoice && invoice.status !== "void")) return null;
  }
  const fee = feeFor(await feesOf(ctx, contract._id), month);
  if (!fee) return null;
  const sites = await siteServices(ctx, contract);
  // Nobody came all month because everybody agreed they wouldn't. Whether that month is owed is in the agreement, not here.
  if (!again && (await pausedAllMonth(ctx, sites, month))) {
    await askOnce(ctx, contract, `contract-fee-paused:${contract._id}:${month}`, `Is ${monthWords(month)}'s fee owed by ${(await ctx.db.get(contract.customerId))?.name ?? "a client"}?`, "Service was paused for the whole month, so its fee wasn't drafted. If the agreement says it is owed, draft it from the contract's Money page.");
    return null;
  }
  const inContract = await sitesInContract(ctx, contract);
  const held = heldWords(fee, month, sites, inContract);
  if (held) {
    await askOnce(ctx, contract, `contract-fee-held:${contract._id}:${month}`, `Divide the monthly fee for ${(await ctx.db.get(contract.customerId))?.name ?? "a client"}`, held);
    return null;
  }
  const drafted = feeLines(fee, month, sites, inContract);
  if (!drafted.length) return null;
  const settings = settingsOf(await settingsRow(ctx, contract.companyId));
  const first = await ctx.db.get(sites[0]!.planId);
  const version = first
    ? await ctx.db
        .query("recurringPlanVersions")
        .withIndex("by_plan_version", (q) => q.eq("planId", first._id))
        .first()
    : null;
  const taxable = version ? settings.taxableServiceIds.includes(version.serviceKey) : false;
  const now = Date.now();
  const lines: InvoiceLine[] = drafted.map((line, i) => ({ id: `fee-${i + 1}`, kind: "service", description: line.description.slice(0, 200), quantity: 1, unitCents: line.cents, amountCents: line.cents, taxable }));
  const base = linesTotal(lines, settings.taxRateBps ?? 0);
  const invoiceId = await ctx.db.insert("invoices", {
    companyId: contract.companyId,
    customerId: contract.customerId,
    ...(sites.length === 1 ? { propertyId: sites[0]!.propertyId } : {}),
    status: "draft",
    lines,
    taxRateBps: settings.taxRateBps ?? 0,
    taxLabel: settings.taxLabel,
    totals: { ...emptyTotals(), ...base, balanceCents: base.totalCents },
    memo: settings.invoiceNote ?? undefined,
    revision: 0,
    contractFee: { contractId: contract._id, period: month, feeVersion: fee.version, lines: drafted.map((line, i) => ({ lineId: `fee-${i + 1}`, ...(line.siteKey ? { siteKey: line.siteKey } : {}), cents: line.cents })) },
    createdAt: now,
    updatedAt: now,
  });
  await recompute(ctx, invoiceId);
  if (row) await ctx.db.patch(row._id, { invoiceId, feeVersion: fee.version, updatedAt: now });
  else await ctx.db.insert("feePeriods", { companyId: contract.companyId, contractId: contract._id, period: month, purpose: "monthly_fee", feeVersion: fee.version, invoiceId, createdAt: now, updatedAt: now });
  await recordEvent(ctx, { companyId: contract.companyId, type: "invoice.created", actor, subject: { table: "invoices", id: invoiceId }, data: { contractId: contract._id, month, feeVersion: fee.version } });
  return invoiceId;
}

/**
 * A month already drafted whose service changed since: a site started or ended in it. A draft nobody has touched is
 * brought up to date. One a person edited or issued is theirs, so they are told and it stays as it is.
 */
async function followChanges(ctx: MutationCtx, contract: Doc<"serviceContracts">, month: string, fees: readonly Fee[], sites: readonly SiteService[]): Promise<void> {
  const row = await periodRow(ctx, contract._id, month);
  const invoice = row ? await ctx.db.get(row.invoiceId) : null;
  const fee = fees.find((f) => f.version === row?.feeVersion);
  if (!row || !fee || !invoice?.contractFee || invoice.status === "void") return;
  const want = feeLines(fee, month, sites, await sitesInContract(ctx, contract));
  const had = invoice.contractFee.lines;
  if (want.length === had.length && want.every((line) => had.some((h) => (h.siteKey ?? null) === line.siteKey && h.cents === line.cents))) return;
  const now = Date.now();
  if (invoice.status === "draft" && invoice.revision === 0 && want.length) {
    const taxable = invoice.lines[0]?.taxable ?? false;
    const lines: InvoiceLine[] = want.map((line, i) => ({ id: `fee-${i + 1}`, kind: "service", description: line.description.slice(0, 200), quantity: 1, unitCents: line.cents, amountCents: line.cents, taxable }));
    await ctx.db.patch(invoice._id, { lines, contractFee: { ...invoice.contractFee, lines: want.map((line, i) => ({ lineId: `fee-${i + 1}`, ...(line.siteKey ? { siteKey: line.siteKey } : {}), cents: line.cents })) }, updatedAt: now });
    await recompute(ctx, invoice._id);
    return;
  }
  const key = `contract-fee-changed:${contract._id}:${month}:${want.map((line) => `${line.siteKey ?? ""}${line.cents}`).join(",")}`;
  await askOnce(ctx, contract, key, `Check ${monthWords(month)}'s fee for ${(await ctx.db.get(contract.customerId))?.name ?? "a client"}`, "A site started or ended service after this month's invoice was made. Add what is owed, or credit what isn't, in Finance.");
}

/** One task for one thing, whether or not it is still open. */
async function askOnce(ctx: MutationCtx, contract: Doc<"serviceContracts">, key: string, title: string, nextAction: string): Promise<void> {
  if (await ctx.db.query("tasks").withIndex("by_company_key", (q) => q.eq("companyId", contract.companyId).eq("key", key)).first()) return;
  await openTask(ctx, {
    companyId: contract.companyId,
    agent: "sales",
    title: title.slice(0, 200),
    nextAction,
    dueAt: Date.now() + 3 * 86_400_000,
    completionCondition: "The month is billed for the service it had, or a person decided it is right as it is.",
    about: { table: "customers", id: contract.customerId },
    key,
    actor: { kind: "system" },
  });
}

/** Drafts every month that is ready and has none, this month and the two before it. */
export async function draftDueFees(ctx: MutationCtx, contract: Doc<"serviceContracts">): Promise<number> {
  const fees = await feesOf(ctx, contract._id);
  if (!fees.length || !(await controlOn(ctx, contract.companyId, "make_invoices"))) return 0;
  const sites = await siteServices(ctx, contract);
  const service = wholeService(sites);
  if (!service) return 0;
  const today = todayIn(contract.timezone);
  let made = 0;
  for (const month of monthsToCheck(today)) {
    await followChanges(ctx, contract, month, fees, sites);
    const fee = feeFor(fees, month);
    if (fee && readyToDraft(fee.timing, month, service, today) && daysCovered(month, service) && (await draftFee(ctx, contract, month, { kind: "system" }))) made += 1;
  }
  return made;
}
