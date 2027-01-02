/**
 * Finance › Team Pay › Set up bank transfers: what a company still has to do before it can pay contractors by ACH from its
 * own Stripe account, its cleared balance, and what Stripe actually charged for each run.
 *
 * Nothing here can send money. Selestial's part of the setup is done by an operator (docs/finance/company-ach.md): Stripe
 * Apps can't yet read a financial account's balance, so there is no in-app way for an Owner to authorize it, and an Owner
 * is never asked for an API key or a bank number.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { owned } from "./lib/access";
import { areaBuilders } from "./lib/builders";
import { currentCleaners } from "./lib/cleaners/current";
import { payoutOf } from "./lib/cleaners/guided";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { askEnrollments, balanceReadValidator, balanceRow, BALANCE_FRESH, committed, contractorTarget, enrollmentReadValidator, enrollmentRow, MINUTE, read, saveBalance, saveEnrollment, usableBalance, type Target } from "./lib/finance/achFunding";
import { achAlert } from "./lib/finance/achRuns";
import { accountWords, contractorWords, LINKS, SETUP_WORDS } from "./lib/finance/achWords";
import { requireFinance } from "./lib/finance/authority";
import * as ach from "./lib/finance/stripeAch";
import { allow } from "./lib/rateLimit";

const { ownerMutation, ownerQuery } = areaBuilders("finance");

type Step = { id: "account" | "verified" | "sending" | "funds" | "contractors"; title: string; state: "done" | "action" | "waiting"; words: string; next: string | null; link: { label: string; href: string } | null };

/** The setup, one step at a time, each with what is true now and the exact next thing to do. */
export const setup = ownerQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "read");
    if (ctx.support) throw userError("Selestial Support can't open a company's payout setup. The Owner can.", "not_allowed");
    const found = ach.configured(ctx.companyId);
    const s = found.ok ? found.sender : null;
    const saved = await balanceRow(ctx, ctx.companyId);
    const balance = s ? usableBalance(saved, s, args.asOf) : null;
    const seen = Boolean(s && saved && saved.account === s.account && saved.mode === s.mode);

    // Someone who left is listed too while the bank list still names them, so it can be taken off.
    const named = (await Promise.all(Object.keys(s?.destinations ?? {}).map((key) => ctx.db.normalizeId("cleaners", key)).map((id) => (id ? ctx.db.get(id) : null)))).filter((c): c is Doc<"cleaners"> => c !== null && c.companyId === ctx.companyId && c.status === "ended");
    const cleaners = [...(await currentCleaners(ctx, ctx.companyId)), ...named].filter((c) => c.engagement === "contractor");
    const contractors = [];
    for (const cleaner of cleaners) {
      const target = s ? await contractorTarget(ctx, s, cleaner, await payoutOf(ctx, ctx.companyId, cleaner._id), args.asOf) : null;
      const checked = await enrollmentRow(ctx, ctx.companyId, cleaner._id);
      contractors.push({
        cleanerId: cleaner._id,
        name: cleaner.name,
        ready: target?.ok ?? false,
        bank: target?.ok ? `Bank ending ${target.last4}` : null,
        ...(target?.ok ? { words: "Stripe confirms ACH to this bank.", next: null } : contractorWords(target?.code ?? "not_enrolled")),
        checkedAt: checked?.checkedAt ?? null,
      });
    }
    contractors.sort((a, b) => Number(a.ready) - Number(b.ready) || a.name.localeCompare(b.name));
    const ready = contractors.filter((c) => c.ready).length;

    const sending = s ? ach.enabled(s) : false;
    const problem = found.ok ? null : SETUP_WORDS[found.problem];
    const unverified = !s ? null : balance!.ok ? null : balance!.code === "not_checked" || balance!.code === "stale" ? { words: "Your Stripe account hasn't been checked in the last 15 minutes.", next: "Choose Check with Stripe." } : accountWords(balance!.code);
    const dashboard = { label: "Open Stripe", href: LINKS.dashboard };
    const steps: Step[] = [
      { id: "account", title: "Payout account connected", state: s ? "done" : "action", words: s ? `Your own Stripe account ${ach.suffix(s.account)}. Selestial holds no money and can't use any other account.` : problem!.words, next: problem?.next ?? null, link: s ? null : { label: "About Stripe Global Payouts", href: LINKS.payouts } },
      { id: "verified", title: "Company verified by Stripe", state: !s ? "waiting" : balance!.ok ? "done" : "action", words: !s ? "Checked once your account is connected." : balance!.ok ? "Open, in the US, and marked as this company's." : unverified!.words, next: unverified?.next ?? null, link: s && !balance!.ok ? dashboard : null },
      { id: "sending", title: "ACH sending", state: sending ? "done" : s ? "action" : "waiting", words: !s ? "Turned on after setup is checked." : sending ? (s.mode === "test" ? "On for the Stripe sandbox. No real money moves." : "On.") : "Turned off for everyone here. Status checks still work.", next: s && !sending ? "Selestial turns this on when the pilot is approved for your company." : null, link: null },
      { id: "funds", title: "Cleared funds", state: !s ? "waiting" : balance!.ok && balance!.availableCents > 0 ? "done" : "action", words: !s ? "Shown once your account is connected." : balance!.ok ? (balance!.availableCents > 0 ? "Money you can send now." : "No cleared money in the account yet.") : "Balance unavailable.", next: s ? (balance!.ok ? "Add money in your Stripe Dashboard. A bank transfer in usually takes up to 2 business days to clear, and a bank debit 3 to 5." : unverified!.next) : null, link: s ? { label: "How to add funds", href: LINKS.funds } : null },
      { id: "contractors", title: "Contractors enrolled", state: !contractors.length ? "waiting" : ready > 0 && ready === contractors.length ? "done" : "action", words: contractors.length ? `${ready} of ${contractors.length} can be paid by ACH.` : "You have no independent contractors.", next: ready === contractors.length ? null : "Each one needs confirmed direct deposit and a bank account enrolled with your Stripe account. See who below.", link: ready === contractors.length ? null : { label: "Adding recipients in Stripe", href: LINKS.recipients } },
    ];
    return {
      configured: s !== null,
      sandbox: s?.mode === "test",
      sending,
      ready: s !== null && sending && balance!.ok && ready > 0,
      pilot: "Pilot setup: Selestial connects your account with you. You are never asked for an API key or a bank number here.",
      steps,
      balance: !s ? null : balance!.ok
        ? { ok: true as const, availableCents: balance!.availableCents, inboundPendingCents: balance!.row.inboundPendingCents ?? null, outboundPendingCents: balance!.row.outboundPendingCents ?? null, committedCents: await committed(ctx, ctx.companyId, { before: args.asOf }), checkedAt: balance!.row.checkedAt }
        : { ok: false as const, words: unverified!.words, checkedAt: seen ? saved!.checkedAt : null },
      limits: s ? { runCents: s.maxRunCents, bufferPerTransferCents: s.reserveCents } : null,
      contractors,
      freshForMs: BALANCE_FRESH,
    };
  },
});

/** Asks Stripe again about the balance and every enrolled contractor. Reads only, and only this company's account. */
export const refresh = ownerMutation({
  args: {},
  handler: async (ctx) => {
    requireFinance(ctx, "read");
    if (!ach.sender(ctx.companyId)) return { asked: false, words: "Your payout account isn't connected yet." };
    if (!(await allow(ctx, `ach_refresh:${ctx.companyId}`, 10, 5 * MINUTE))) return { asked: false, words: "Checked several times just now. Try again in a few minutes." };
    await ctx.scheduler.runAfter(0, internal.payAch.probe, { companyId: ctx.companyId });
    return { asked: true, words: null };
  },
});

export const probeWork = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, { companyId }): Promise<{ mode: ach.Mode; account: string; targets: Target[] } | null> => {
    const s = ach.sender(companyId);
    if (!s) return null;
    const targets = [];
    for (const [id, d] of Object.entries(s.destinations)) {
      const cleanerId = ctx.db.normalizeId("cleaners", id);
      const cleaner = cleanerId ? await ctx.db.get(cleanerId) : null;
      // A contractor of another company in the list is never asked about.
      if (!cleaner || cleaner.companyId !== companyId) continue;
      targets.push({ cleanerId: cleaner._id, binding: ach.enrolledAs(d, s.mode), recipient: d.recipient, bank: d.bank });
    }
    return { mode: s.mode, account: s.account, targets };
  },
});

export const probe = internalAction({
  args: { companyId: v.id("companies") },
  handler: async (ctx, { companyId }): Promise<void> => {
    const work = await ctx.runQuery(internal.payAch.probeWork, { companyId });
    if (!work) return;
    const answer = await read(ach.balance(companyId, work));
    const enrollments = await askEnrollments(companyId, work.mode, work.targets);
    await ctx.runMutation(internal.payAch.saveProbe, { companyId, mode: work.mode, account: work.account, balance: answer.ok ? { ok: true as const, balance: answer.value } : answer, enrollments });
  },
});

export const saveProbe = internalMutation({
  args: { companyId: v.id("companies"), mode: v.union(v.literal("test"), v.literal("live")), account: v.string(), balance: balanceReadValidator, enrollments: v.array(enrollmentReadValidator) },
  handler: async (ctx, args) => {
    const s = ach.sender(args.companyId);
    // The setup changed while Stripe was answering: that answer is about something else.
    if (!s || s.account !== args.account || s.mode !== args.mode) return;
    await saveBalance(ctx, args.companyId, args, args.balance);
    for (const row of args.enrollments) {
      const before = await enrollmentRow(ctx, args.companyId, row.cleanerId);
      await saveEnrollment(ctx, args.companyId, row.cleanerId, row.binding, row.answer);
      const cleaner = await ctx.db.get(row.cleanerId);
      const target = cleaner ? await contractorTarget(ctx, s, cleaner, await payoutOf(ctx, args.companyId, cleaner._id), Date.now()) : null;
      if (before?.status === "verified" && target && !target.ok && target.code !== "unavailable")
        await achAlert(ctx, args.companyId, `bank:${row.cleanerId}:${row.binding}:${target.code}`, "A contractor's bank details need another look", "Their pay details changed, or Stripe no longer confirms their bank. They can't be paid by bank transfer until it's verified again.");
    }
  },
});

/**
 * What Stripe actually charged for one run, from the company's own Stripe statement. It is a record for reconciling: it
 * moves no money, changes no pay, and replaces what was entered before with the earlier figure kept in the history.
 */
export const recordFees = ownerMutation({
  args: { batchId: v.id("payReleaseBatches"), cents: v.number(), reference: v.string() },
  handler: async (ctx, args) => {
    requireFinance(ctx, "edit");
    const batch = await owned(ctx, args.batchId);
    if (batch.route !== "live_provider" || batch.startedAt === undefined) throw userError("Stripe fees belong to a bank transfer run that was sent.");
    if (!Number.isSafeInteger(args.cents) || args.cents < 0 || args.cents > 10_000_000) throw userError("Enter the fees in dollars and cents.");
    const reference = args.reference.trim().slice(0, 120);
    if (reference.length < 3) throw userError("Say where the figure comes from, such as the statement's month.");
    const before = batch.actualFees?.cents ?? null;
    await ctx.db.patch(batch._id, { actualFees: { cents: args.cents, reference, by: ctx.member._id, at: Date.now() } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "team_pay.fees_recorded", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId as Id<"companies"> }, data: { batchId: batch._id, cents: args.cents, before } });
    return null;
  },
});
