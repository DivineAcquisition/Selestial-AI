/**
 * One pay run over Stripe Connect, worked out from the records: whether it can be approved, exactly what the Owner agrees
 * to, and where the company's money and each contractor's pay stand. Reads only; convex/connectPay.ts does the work.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import type { MemberAccess } from "../builders";
import { money } from "../dispatch/pay";
import { userError } from "../errors";
import { DAY, JOBS_EACH, MINUTE } from "./achFunding";
import type { Stage, StageView } from "./achRuns";
import { stopWords } from "./achWords";
import { bankDaysAfter } from "./bankDays";
import { MONTHLY_CENTS, runFee } from "./connectFees";
import { bankWords, bounceWords, payeeWords } from "./connectWords";
import { ownPlatform, ownRow, payPlace, payReady, placeWords, type PayPlatform } from "./ownStripe";
import { besideBilling, connectPlatform, type Mode } from "./stripeConnectPay";

type Ctx = QueryCtx | MutationCtx;
type Batch = Doc<"payReleaseBatches">;
type Gate = { ok: true } | { ok: false; words: string };
type Collection = NonNullable<Batch["collection"]>;
const MOST = 50;
/** What a run waits out after its charge clears, in bank days: a business bank's own time to take a charge back. */
export const HOLD_BANK_DAYS = 2;
/** About how long Stripe takes to clear a charge to a bank. Shown as an estimate only; the run waits for Stripe's own word. */
const CLEARS_BANK_DAYS = 4;

/**
 * Whether what is set up now is what this run was approved with, down to the Stripe account its money is in. Asked in another
 * account, Stripe would truthfully say it knows no such charge, and a company that was charged would look as if it wasn't.
 */
export async function sameSetup(ctx: Ctx, companyId: Id<"companies">, c: Pick<Collection, "mode" | "deployment" | "stripeAccount" | "own">): Promise<boolean> {
  // Asked of the account the run was approved with, whichever way new runs go now: money already in one is never stranded there.
  const found = c.own ? ownPlatform(await ownRow(ctx, companyId)) : connectPlatform();
  return found.ok && found.platform.mode === c.mode && found.platform.deployment === c.deployment && found.platform.account === c.stripeAccount;
}

export async function connectIsTest(ctx: Ctx, companyId: Id<"companies">): Promise<boolean> {
  const found = await payPlace(ctx, companyId);
  return found.ok && found.platform.mode === "test";
}

export async function connectGate(ctx: Ctx & { companyId: Id<"companies">; support?: unknown }): Promise<Gate> {
  const ready = await payReady(ctx, ctx.companyId);
  if (!ready.ok) return { ok: false, words: `${placeWords(ready.problem).words} ${placeWords(ready.problem).next}` };
  return ctx.support ? { ok: false, words: "Selestial Support can't send bank transfers. The Owner can." } : { ok: true };
}

export const bankRow = (ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"connectBanks"> | null> => ctx.db.query("connectBanks").withIndex("by_company", (q) => q.eq("companyId", companyId)).unique();
export const payeeRow = (ctx: Ctx, companyId: Id<"companies">, cleanerId: Id<"cleaners">): Promise<Doc<"connectPayees"> | null> => ctx.db.query("connectPayees").withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId)).unique();

export type ReadyBank = NonNullable<Doc<"connectBanks">["bank"]> & { customer: string };
/** The bank that can be charged now, or why there isn't one. */
export function usableBank(row: Doc<"connectBanks"> | null, mode: Mode): { ok: true; bank: ReadyBank } | { ok: false; code: string } {
  if (row?.owedCents) return { ok: false, code: "bank_owed" };
  if (!row?.bank || !row.customer) return { ok: false, code: row?.problem ?? "bank_none" };
  if (row.mode !== mode) return { ok: false, code: "bank_mode" };
  return row.status === "stopped" ? { ok: false, code: row.problem ?? "bank_problem" } : { ok: true, bank: { ...row.bank, customer: row.customer } };
}

export type PayeeTarget = { ok: true; account: string; last4: string } | { ok: false; code: string };
type Place = Pick<PayPlatform, "mode" | "own" | "account">;
/** The company's own Stripe account a payout account has to be in to be paid from here. Undefined: Selestial's. */
export const homeOf = (at: Place): string | undefined => (at.own ? at.account : undefined);
/** Whether a payout account can be paid from here at all: made in this mode and in this very Stripe account. */
export const livesHere = (row: Pick<Doc<"connectPayees">, "mode" | "home">, at: Place): boolean => row.mode === at.mode && row.home === homeOf(at);
export const placeOf = (c: Pick<Collection, "mode" | "own" | "stripeAccount">): Place => ({ mode: c.mode, own: c.own === true, account: c.stripeAccount });
/** Whether this contractor has a payout account of their own that Stripe says can be paid. */
export function usablePayee(cleaner: Pick<Doc<"cleaners">, "engagement">, row: Doc<"connectPayees"> | null, at: Place): PayeeTarget {
  if (cleaner.engagement !== "contractor") return { ok: false, code: "not_contractor" };
  if (!row?.account) return { ok: false, code: "payee_none" };
  if (!livesHere(row, at)) return { ok: false, code: row.mode === at.mode ? "payee_moved" : "payee_mode" };
  return row.status === "ready" && row.last4 ? { ok: true, account: row.account, last4: row.last4 } : { ok: false, code: row.code ?? "payee_unfinished" };
}

/** Puts what earlier refused charges cost back on the company's next run, when the run that carried it collected nothing. */
export async function addFeesDue(ctx: MutationCtx, companyId: Id<"companies">, cents: number): Promise<void> {
  const row = cents > 0 ? await bankRow(ctx, companyId) : null;
  if (row) await ctx.db.patch(row._id, { feesDueCents: (row.feesDueCents ?? 0) + cents });
}

// ── Stripe's $2 a month for each contractor ──

/** The month Stripe counts someone paid on `at` in: it sends their money on to their bank the bank day after. */
export const payoutMonth = (at: number): string => new Date(bankDaysAfter(at, 1)).toISOString().slice(0, 7);
/** When a run charged at `charge` should clear and pay. Estimates: the run waits for Stripe's own word. */
export function expectedDates(charge: number): { charge: number; clears: number; pays: number } {
  const clears = bankDaysAfter(charge, CLEARS_BANK_DAYS);
  return { charge, clears, pays: bankDaysAfter(clears, HOLD_BANK_DAYS) };
}

type Months = NonNullable<Doc<"connectPayees">["months"]>;
/**
 * Which entry covers a month: one for it, or one for a month that is over and that nobody was paid in after all. Its run was
 * charged, or still can be: one whose charge came to nothing doesn't count.
 */
async function covering(ctx: Ctx, months: Months, month: string, now: number): Promise<Months[number] | undefined> {
  const live = async (m: Months[number]) => !["failed", undefined].includes((await ctx.db.get(m.batchId))?.collection?.state);
  for (const m of months) if (m.month === month && (await live(m))) return m;
  for (const m of months) if (!m.paid && m.month < month && m.month < payoutMonth(now) && (await live(m))) return m;
  return undefined;
}
export const monthCovered = async (ctx: Ctx, row: Doc<"connectPayees"> | null, month: string, now: number): Promise<boolean> => (await covering(ctx, row?.months ?? [], month, now)) !== undefined;

const withMonth = (months: Months, entry: Months[number], instead?: Months[number]): Months => [...months.filter((m) => m !== instead && m.month !== entry.month), entry].slice(-6);
/** The run that was just approved carries this month's $2 for them. */
export const chargeMonth = (ctx: MutationCtx, row: Doc<"connectPayees">, month: string, batchId: Id<"payReleaseBatches">): Promise<void> => ctx.db.patch(row._id, { months: withMonth(row.months ?? [], { month, batchId, paid: false }) });

/**
 * They were just paid, so now the month is known. If no run was charged for it, this run's own $2 moves to it (it cleared later
 * than expected), and otherwise the $2 goes on the company's next run.
 */
export async function countMonth(ctx: MutationCtx, companyId: Id<"companies">, cleanerId: Id<"cleaners">, batchId: Id<"payReleaseBatches">, now: number): Promise<void> {
  const row = await payeeRow(ctx, companyId, cleanerId);
  if (!row) return;
  const months = row.months ?? [], month = payoutMonth(now);
  const known = (await covering(ctx, months, month, now)) ?? months.find((m) => m.batchId === batchId && !m.paid);
  if (!known) await addFeesDue(ctx, companyId, MONTHLY_CENTS);
  await ctx.db.patch(row._id, { months: withMonth(months, { month, batchId: known?.batchId ?? batchId, paid: true }, known) });
}

// ── The review ───────────────────────────────────────────────────────────────────────────────────

export type OwnFunds = { availableCents: number | null; checkedAt: number | null; shortCents: number };
/** A balance older than this is asked for again before anything is said about it. */
export const FUNDS_FRESH = 15 * MINUTE;
export type ConnectPlan = { gate: Gate; platform: PayPlatform | null; /** Paid from the company's own Stripe balance: what Stripe last said is there, and what is missing for this run. */ own: OwnFunds | null; bank: ReadyBank | null; payees: PayeeTarget[]; /** Contractor pay, and what is charged on top of it. */ cents: number; fee: NonNullable<Batch["collection"]>["fee"]; /** Whose $2 for `month` is on this run. */ firsts: Id<"cleaners">[]; month: string; dates: { charge: number; clears: number; pays: number } };

/** Everything one run stands on, on the server's own records. `now` decides what is still ahead. */
export async function connectPlan(ctx: Ctx & Pick<MemberAccess, "companyId" | "support">, f: { cut: boolean; cleaners: Map<string, { cleaner: Doc<"cleaners"> }> }, going: { cleanerId: Id<"cleaners">; name: string; cents: number; jobs: number }[], now: number, scheduledFor: number | undefined): Promise<ConnectPlan> {
  let gate = await connectGate(ctx);
  const stop = (words: string) => { if (gate.ok) gate = { ok: false, words }; };
  const found = await payPlace(ctx, ctx.companyId);
  const own = found.ok && found.platform.own;
  const charge = scheduledFor ?? now;
  const dates = own ? { charge, clears: charge, pays: charge } : expectedDates(charge), month = payoutMonth(dates.pays);
  const row = own ? null : await bankRow(ctx, ctx.companyId);
  const rows = [];
  for (const g of going) rows.push(await payeeRow(ctx, ctx.companyId, g.cleanerId));
  const firsts: Id<"cleaners">[] = [];
  // From its own account Stripe bills the company itself, so nothing is added to the pay here.
  if (!own) for (const [i, g] of going.entries()) if (!(await monthCovered(ctx, rows[i], month, now))) firsts.push(g.cleanerId);
  const cents = going.reduce((sum, g) => sum + g.cents, 0);
  const dueCents = cents > 0 ? row?.feesDueCents ?? 0 : 0;
  const plan = { cents, fee: own ? { cents: 0, payoutCents: 0, dueCents: 0 } : { ...runFee(going.map((g) => ({ cents: g.cents, first: firsts.includes(g.cleanerId) })), dueCents), dueCents }, firsts, month, dates };
  if (!found.ok) return { ...plan, gate, platform: null, own: null, bank: null, payees: going.map(() => ({ ok: false as const, code: "payee_none" })) };
  const { platform } = found;
  const bank = own ? null : usableBank(row, platform.mode);
  if (bank?.ok === false) stop(`${bankWords(bank.code).words} ${bankWords(bank.code).next}`);
  const payees = [];
  for (const [i, g] of going.entries()) {
    const payee = usablePayee(f.cleaners.get(g.cleanerId)!.cleaner, rows[i], platform);
    payees.push(payee);
    if (!payee.ok) stop(`${g.name}: ${payeeWords(payee.code).words} ${payeeWords(payee.code).next}`);
    if (g.jobs > JOBS_EACH) stop(`${g.name} has more than ${JOBS_EACH} jobs to pay, which is too many for one transfer. Choose an earlier last day and pay them in order.`);
  }
  if (f.cut) stop("There are too many approved jobs to check in one run. Pay some of them first.");
  if (scheduledFor !== undefined && (scheduledFor <= now || scheduledFor > now + 30 * DAY)) stop(`Choose a future time within 30 days, or ${own ? "pay them" : "charge your bank"} now.`);
  if (going.length > MOST || chargeOf(plan) > platform.maxRunCents) stop(`This run is over your limit of ${MOST} contractors and ${money(platform.maxRunCents)}.`);
  const funds = own ? await ownFunds(ctx, ctx.companyId, chargeOf(plan), now) : null;
  // Money may still come in before a later day, and Stripe is asked again just before anything is sent. What is known to be short now can't go now.
  if (funds?.shortCents && scheduledFor === undefined) stop(`Your Stripe balance is ${money(funds.shortCents)} short of this run. Add money in Stripe, untick someone, or pick a later day.`);
  return { ...plan, gate, platform, own: funds, bank: bank?.ok ? bank.bank : null, payees };
}

/** What Stripe last said is in the company's own balance, if that is recent enough to go by. */
export async function ownFunds(ctx: Ctx, companyId: Id<"companies">, needs: number, now: number): Promise<OwnFunds> {
  const row = await ownRow(ctx, companyId);
  if (row?.availableCents === undefined || row.checkedAt === undefined || now - row.checkedAt > FUNDS_FRESH) return { availableCents: null, checkedAt: row?.checkedAt ?? null, shortCents: 0 };
  return { availableCents: row.availableCents, checkedAt: row.checkedAt, shortCents: Math.max(0, needs - row.availableCents) };
}

/** What of a run's charge is the company's fees, never contractor pay. */
export const feesOf = ({ fee }: Pick<NonNullable<Batch["collection"]>, "fee">): number => fee.cents + fee.payoutCents + fee.dueCents;
/** What the company's bank is charged for this run. */
export const chargeOf = (plan: Pick<ConnectPlan, "cents" | "fee">): number => plan.cents + feesOf(plan);

/** What the approval is bound to: who approves, which bank is charged how much, and each contractor's own account and amounts. */
export const connectBinding = (plan: ConnectPlan, owner: string, amounts: string[]) => ({
  owner, environment: plan.platform ? `${plan.platform.deployment}|${plan.platform.mode}|${plan.platform.account}|${plan.platform.maxRunCents}` : "", source: plan.bank ? `${plan.bank.customer}|${plan.bank.id}|${plan.bank.mandate}` : plan.own ? "own" : "",
  destinations: plan.payees.map((p) => (p.ok ? `${p.account}:${p.last4}` : `blocked:${p.code}`)).join("|"), amounts: amounts.join("|"), charge: chargeOf(plan), currency: "usd", fees: `${plan.fee.cents}+${plan.fee.payoutCents}+${plan.fee.dueCents}`, month: plan.month, terms: 3,
});

export const connectSource = (plan: ConnectPlan): string => plan.own ? `Your company's Stripe balance${plan.platform?.mode === "test" ? " (test money only)" : ""}` : (plan.bank ? `${plan.bank.name} account ending ${plan.bank.last4}${plan.platform?.mode === "test" ? " (test money only)" : ""}` : "No company bank connected");
const dateWords = (at: number, tz: string) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: tz });

/** The sentence the Owner agrees to. It names the amount, the bank, the day and what happens to what isn't used. */
export function connectConsent(plan: ConnectPlan, company: string, tz: string): string {
  const { charge } = plan.dates;
  if (!plan.bank && !plan.own) return placeFirst(plan);
  const terms = !plan.bank ? `I authorize ${money(plan.cents)} to be paid to these contractors from ${company}'s own Stripe balance on ${dateWords(charge, tz)}. Stripe charges our company its fees for this, and nothing comes off their pay. A payment that has gone out can't be called back.` : `I authorize Selestial to charge ${money(chargeOf(plan))} once to ${company}'s ${plan.bank.name} account ending ${plan.bank.last4} on ${dateWords(charge, tz)}: ${money(plan.cents)} for these contractors, paid after it clears, and ${money(feesOf(plan))} in fees, which aren't returned. Pay that isn't sent goes back to that account. Our company covers a charge our bank takes back, and what that costs.`;
  return plan.platform?.mode === "test" ? `Test money only: nothing real is charged or paid. ${terms}` : terms;
}
const placeFirst = (plan: ConnectPlan): string => (plan.platform?.own === false ? "Connect your company bank first." : "Finish setting up bank transfers first.");

/** The approved run's money and accounts, exactly as reviewed. Refused if any part of it is missing. */
export function connectApproved(plan: ConnectPlan | undefined, startsAt: number): { collection: NonNullable<Batch["collection"]>; payees: { mode: Mode; account: string; last4: string }[] } {
  if (!plan?.gate.ok || !plan.platform || !(plan.platform.own ? plan.own : plan.bank)) throw userError("Review the run again.");
  const { mode, deployment, account: stripeAccount } = plan.platform;
  const payees = plan.payees.map((p) => { if (!p.ok) throw userError("Review the run again."); return { mode, account: p.account, last4: p.last4 }; });
  if (!plan.bank) return { collection: { mode, deployment, stripeAccount, own: true, last4: "", bankName: "your Stripe balance", cents: chargeOf(plan), fee: plan.fee, state: "ready", token: 0, leaseUntil: 0, nextAt: startsAt }, payees };
  return {
    collection: { mode, deployment, stripeAccount, customer: plan.bank.customer, bank: plan.bank.id, mandate: plan.bank.mandate, last4: plan.bank.last4, bankName: plan.bank.name, cents: chargeOf(plan), fee: plan.fee, state: "ready", token: 0, leaseUntil: 0, nextAt: startsAt },
    payees,
  };
}

// ── Where a run stands ───────────────────────────────────────────────────────────────────────────

type Payment = Doc<"teamPayments">;
/** Out of Selestial's hands: Stripe made it, or may have. */
export const wentOut = (p: Payment | null): boolean => p?.provider?.ref !== undefined || p?.provider?.state === "uncertain";

export function connectRecipientStage(p: Payment | null, batch: Pick<Batch, "status" | "undo" | "collection" | "stopped">): StageView {
  const provider = p?.provider;
  const c = batch.collection;
  if (!p || !provider || !c) return { stage: "canceled", words: "This payment's record is gone.", next: null, action: null };
  const code = provider.failureCode ?? batch.undo?.code ?? "";
  const state = provider.state === "reserved" && batch.undo ? batch.undo.state : provider.state;
  switch (state) {
    case "reserved":
      if (batch.status === "scheduled") return { stage: "scheduled", words: c.own ? "Approved and set aside. Not sent yet." : "Approved and set aside. Your bank hasn't been charged yet.", next: null, action: "cancel_run" };
      if (c.state === "asked" || c.state === "processing") return { stage: "collecting", words: "Paid once the money from your bank clears.", next: null, action: "cancel_run" };
      if (c.state === "held") return { stage: "clearing", words: "The money cleared. They're paid when the hold ends.", next: null, action: "cancel_run" };
      return { stage: "processing", words: "Next in line to be paid.", next: null, action: "cancel_run" };
    case "uncertain":
      return { stage: "unknown", words: "No answer from Stripe yet. It stays reserved, and Selestial looks for it before anything else.", next: null, action: "check" };
    case "submitted":
      return p.status === "paid"
        ? { stage: "receipt_confirmed", words: "You confirmed they received it.", next: null, action: null }
        : { stage: "sent", words: "In their payout account. Stripe sends it on to their bank, usually within 2 business days.", next: "Confirm it once the contractor says it arrived.", action: "confirm_receipt" };
    case "canceled":
      return { stage: "canceled", words: "Canceled. Not sent, and their pay is owed again.", next: null, action: null };
    case "returned":
      return { stage: "returned", words: "It was taken back out of their payout account. Their pay is owed again.", next: c.own ? "Look at it in your Stripe account before paying them again." : "Contact Selestial Support to find out why before paying them again.", action: null };
    case "failed":
      return { stage: "failed", words: `Not sent. ${batch.stopped ? "" : `${stopWords(code).words} `}Their pay is owed again.`, next: batch.stopped ? null : stopWords(code).next, action: "review_again" };
    default:
      return { stage: "needs_attention", words: "Check this payment.", next: null, action: "check" };
  }
}

export function connectRunStage(batch: Batch, stages: readonly Stage[], scheduledWords: string, tz: string): { stage: Stage; words: string } {
  const c = batch.collection!;
  const count = (stage: Stage) => stages.filter((s) => s === stage).length;
  const out = count("sent") + count("receipt_confirmed");
  if (c.bounced && c.bounced.paidOutCents > 0) return { stage: "needs_attention", words: `Your bank took back the money after contractors were paid. They keep their pay.` };
  if (batch.stopped) return { stage: "failed", words: `Nobody was paid. ${stopWords(batch.stopped.code).words}` };
  if (batch.status === "canceled") return { stage: "canceled", words: c.own ? "Canceled. Nothing was sent." : "Canceled before your bank was charged." };
  if (batch.status === "scheduled") return { stage: "scheduled", words: c.own ? `Sends from your Stripe balance ${scheduledWords}` : `Charges your bank ${scheduledWords}` };
  const undone = batch.undo ? "Canceled. " : "";
  if (c.state === "asked") return { stage: "collecting", words: undone ? `${undone}Selestial is making sure your bank wasn't charged.` : `Asking your bank for ${money(c.cents)}.` };
  if (c.state === "processing") return { stage: "collecting", words: `${undone}${money(c.cents)} is on its way from your bank. This usually takes about ${CLEARS_BANK_DAYS} business days.${undone ? " It goes back to you once it clears." : ""}` };
  if (c.state === "held") return { stage: "clearing", words: undone ? `${undone}Your money cleared and goes back to your bank after ${dateWords(c.payFrom!, tz)}.` : `Your money cleared. Contractors are paid ${dateWords(c.payFrom!, tz)}.` };
  if (count("unknown") || count("returned")) return { stage: "needs_attention", words: `${out} of ${stages.length} paid. Something needs a look.` };
  if (c.state === "paying" && count("processing")) return { stage: "processing", words: `Paying contractors: ${out} of ${stages.length} done.` };
  if (out === 0) return { stage: "canceled", words: "Nobody was paid from this run." };
  if (out < stages.length) return { stage: "partial", words: `${out} of ${stages.length} paid.` };
  return count("receipt_confirmed") === stages.length ? { stage: "receipt_confirmed", words: "You confirmed every contractor received it." } : { stage: "sent", words: "Sent to everyone. Confirm each one when it arrives." };
}

const aboutWhen = (charge: number) => { const { clears, pays } = expectedDates(charge); return { clears, pays }; };

export type TimelineStep = { id: "charged" | "cleared" | "paid" | "returned" | "bounced"; label: string; at: number | null; done: boolean; words: string | null };
/** The company's money in order: charged, cleared, paid out, and anything that went back. Only what is known, never a guess. */
export function connectTimeline(batch: Batch): { cents: number; feeCents: number; /** From the company's own Stripe balance. */ own: boolean; bank: string; payFrom: number | null; /** About when it clears and when contractors are paid. An estimate, for the steps still to come. */ about: { clears: number; pays: number }; steps: TimelineStep[] } {
  const c = batch.collection!;
  const past = (states: string[]) => states.includes(c.state);
  // From its own account there is one step: the money leaves the company's balance for the contractors.
  if (c.own) return { cents: c.cents, feeCents: 0, own: true, bank: c.bankName, payFrom: null, about: { clears: batch.scheduledFor, pays: batch.scheduledFor }, steps: [{ id: "paid", label: batch.undo ? "Stopped" : "Sent to your contractors", at: c.state === "done" ? (batch.startedAt ?? null) : null, done: c.state === "done", words: null }] };
  const steps: TimelineStep[] = [{ id: "charged", label: `${money(c.cents)} charged`, at: c.intent ? c.askedAt ?? null : null, done: c.intent !== undefined, words: null }];
  if (c.bounced) steps.push({ id: "bounced", label: c.clearedAt ? "Bank took it back" : "Bank refused", at: c.bounced.at, done: true, words: `${bounceWords(c.bounced.reason)}.` });
  if (!c.bounced || c.clearedAt) steps.splice(1, 0, { id: "cleared", label: "Money cleared", at: c.clearedAt ?? null, done: c.clearedAt !== undefined, words: null });
  if (!c.bounced && !batch.undo) steps.push({ id: "paid", label: "Contractors paid", at: null, done: past(["returning", "done"]), words: null });
  if (c.returned) steps.push({ id: "returned", label: `${money(c.returned.cents + (c.returnedBefore ?? 0))} back to your bank`, at: c.returned.at, done: c.returned.state === "succeeded", words: c.returned.state === "failed" ? "Stripe couldn't return it. Selestial has to send it another way." : c.returned.state === "succeeded" ? null : "On its way back." });
  else if (batch.undo && !c.bounced && c.intent) steps.push({ id: "returned", label: "Back to your bank", at: null, done: false, words: null });
  return { cents: c.cents, feeCents: feesOf(c), own: false, bank: `${c.bankName} ending ${c.last4}`, payFrom: c.payFrom ?? null, about: aboutWhen(c.askedAt ?? batch.scheduledFor), steps };
}

// ── What of the balance is contractors' ──────────────────────────────────────────────────────────

/** What of a run really went back to the company's bank. A return Stripe refused, or never made, didn't. */
export const wentBack = (c: NonNullable<Batch["collection"]>) => (c.returnedBefore ?? 0) + (c.returned?.ref !== undefined && c.returned.state !== "failed" ? c.returned.cents : 0);
export const outCents = (rows: readonly Payment[]) => rows.filter((p) => wentOut(p) && p.provider!.state !== "returned").reduce((sum, p) => sum + p.amountCents, 0);

/**
 * Money companies were charged for contractor pay that is on its way into the Stripe balance or waiting in it: to be paid, or
 * to go back. It isn't Selestial's, so nobody may withdraw it or pay anything else with it. It counts from the moment the bank
 * is asked, because Stripe may have the money hours before Selestial hears, and only what Stripe confirmed has left is taken
 * off: this may say too much is contractors', never too little. The fees, once cleared, are Selestial's.
 * It is read from the runs themselves: with the contractor pay key pulled, replaced or refused, the money is still theirs.
 */
export async function setAsideCents(ctx: Ctx): Promise<number> {
  let cents = 0;
  for (const state of ["asked", "processing", "held", "paying", "returning"] as const)
    for await (const batch of ctx.db.query("payReleaseBatches").withIndex("by_collection", (q) => q.eq("collection.state", state))) {
      const c = batch.collection!;
      // What a company pays from its own account is never in Selestial's.
      if (c.own || c.bounced || !besideBilling({ mode: c.mode, account: c.stripeAccount })) continue;
      let out = wentBack(c);
      for (const r of batch.recipients) {
        const sent = (await ctx.db.get(r.paymentId))?.provider;
        if (sent?.ref !== undefined && sent.state !== "returned") out += r.amountCents;
      }
      cents += Math.max(0, c.cents - feesOf(c) - out);
    }
  return cents;
}
