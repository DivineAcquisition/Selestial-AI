/**
 * What a contractor sees about their own pay, on their own link, once a code has unlocked it (convex/portal.ts): what is on its
 * way and about when, each job not paid yet, and what reached them this month. Their own records only. "Paid" is only what the
 * office confirmed; a payment that was sent says it is on its way.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { bankDaysAfter } from "./bankDays";
import { expectedDates } from "./connectRuns";
import { paymentStage, type PaymentStage } from "./paymentStage";
import { localDateKey, startOfLocalDate } from "./settings";
import { liveStatementLink, statementToken, statementUrl } from "./statementLinks";
import { owedOn, TEAM_PAY_METHOD_WORDS } from "./teamPay";

const DAY = 86_400_000;
export type OwnPayState = "reviewing" | "approved" | "on_the_way" | "paid";

/** About when a run paid by bank transfer reaches them: its own date once the money cleared, an estimate before that. */
const arrivesAt = (batch: Doc<"payReleaseBatches"> | null): number | null => (batch?.collection ? batch.collection.own ? bankDaysAfter(batch.startedAt ?? batch.scheduledFor, 2) : batch.collection.payFrom ?? expectedDates(batch.collection.askedAt ?? batch.scheduledFor).pays : null);

/** What a payment's own stage means to the person waiting for it. Approved and scheduled isn't on its way, and one that needs a look isn't either. */
function reach(stage: PaymentStage): OwnPayState {
  if (stage === "receipt_confirmed") return "paid";
  if (stage === "scheduled" || stage === "checking_funds" || stage === "failed" || stage === "canceled" || stage === "returned") return "approved";
  return stage === "needs_attention" || stage === "unknown" ? "reviewing" : "on_the_way";
}

export async function ownPay(ctx: QueryCtx, company: Doc<"companies">, cleaner: Doc<"cleaners">, now: number) {
  const tz = company.timezone;
  const today = localDateKey(now, tz);
  const month = today.slice(0, 7);
  const monthStart = startOfLocalDate(`${month}-01`, tz);
  const earnings = (await ctx.db.query("earnings").withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id)).order("desc").take(400)).filter((e) => e.status !== "void");
  const payments = await ctx.db.query("teamPayments").withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id)).order("desc").take(100);
  const received = payments.filter((p) => p.status === "paid" && p.provider?.state !== "returned" && (p.paidOn ?? localDateKey(p.paidAt ?? p.createdAt, tz)).startsWith(month));
  const lines: { id: string; kind: "job" | "tip" | "payment"; date: string; label: string; state: OwnPayState; cents: number | null }[] = [];
  const jobOf = async (e: Doc<"earnings">) => {
    const job = await ctx.db.get(e.jobId);
    return { label: job?.serviceSnapshot?.name ?? job?.serviceType ?? "Job", date: localDateKey(e.jobStartsAt, tz) };
  };
  for (const e of earnings) {
    const owed = owedOn(e), waiting = e.status === "calculated" || e.status === "needs_review";
    // What is being paid is listed from its payment below, and what was paid from the month's payments.
    if (!waiting && !owed.jobCents && !owed.lateTipCents) continue;
    // A job nobody has reviewed for months isn't news; one that is approved and unpaid always is.
    if (waiting && e.jobStartsAt < monthStart - 60 * DAY) continue;
    const { label, date } = await jobOf(e);
    if (waiting) lines.push({ id: e._id, kind: "job", date, label, state: "reviewing", cents: e.totalCents });
    if (owed.jobCents) lines.push({ id: e._id, kind: "job", date, label, state: "approved", cents: owed.jobCents });
    if (owed.lateTipCents) lines.push({ id: `${e._id}:tip`, kind: "tip", date, label: `Tip, ${label}`, state: "approved", cents: owed.lateTipCents });
  }
  const going: { stage: PaymentStage; cents: number; at: number | null }[] = [];
  for (const p of payments.filter((x) => x.status === "started")) {
    const batch = p.batchId ? await ctx.db.get(p.batchId) : null, stage = paymentStage(p, batch), state = reach(stage);
    if (state === "on_the_way") going.push({ stage, cents: p.amountCents, at: arrivesAt(batch) });
    for (const part of p.parts) {
      const e = await ctx.db.get(part.earningId);
      if (!e) continue;
      const { label, date } = await jobOf(e), tip = part.jobCents === 0;
      lines.push({ id: `${p._id}:${part.earningId}`, kind: tip ? "tip" : "job", date, label: tip ? `Tip, ${label}` : label, state, cents: part.jobCents + part.tipCents });
    }
  }
  for (const p of received) lines.push({ id: p._id, kind: "payment", date: p.paidOn ?? localDateKey(p.paidAt ?? p.createdAt, tz), label: `Paid by ${p.method === "zelle" || p.method === "venmo" ? TEAM_PAY_METHOD_WORDS[p.method] : TEAM_PAY_METHOD_WORDS[p.method].toLowerCase()}`, state: "paid", cents: p.amountCents });
  lines.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.kind === "payment" ? -1 : 1));
  const link = await liveStatementLink(ctx, company._id, cleaner._id);
  const token = link ? await statementToken(link) : null;
  return {
    today,
    onTheWayCents: going.reduce((s, p) => s + p.cents, 0),
    /** The office has done its part: every payment on its way has left the company. */
    sent: going.length > 0 && going.every((p) => p.stage === "sent" || p.stage === "started"),
    /** The day it is expected by, when that is known. Never shown as a promise. */
    arrivesOn: going.length > 0 && going.every((p) => p.at !== null) ? localDateKey(Math.max(...going.map((p) => p.at!)), tz) : null,
    approvedCents: lines.filter((l) => l.state === "approved").reduce((s, l) => s + (l.cents ?? 0), 0),
    /** What is still to come and what came this month. What is being looked at is listed, and not counted until it's agreed. */
    totalCents: lines.filter((l) => l.state !== "reviewing").reduce((s, l) => s + (l.cents ?? 0), 0),
    lines,
    statementUrl: token ? statementUrl(token) : null,
  };
}
