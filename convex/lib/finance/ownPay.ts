/**
 * What a contractor sees about their own pay, on their own link, once a code has unlocked it (convex/portal.ts): what is on its
 * way and about when, each job not paid yet, and what reached them this month. Their own records only. "Paid" is only what the
 * office confirmed; a payment that was sent says it is on its way.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { expectedDates } from "./connectRuns";
import { localDateKey, startOfLocalDate } from "./settings";
import { liveStatementLink, statementToken, statementUrl } from "./statementLinks";
import { owedOn, TEAM_PAY_METHOD_WORDS } from "./teamPay";

const DAY = 86_400_000;
export type OwnPayState = "reviewing" | "approved" | "on_the_way" | "paid";

/** About when a run paid by bank transfer reaches them: its own date once the money cleared, an estimate before that. */
async function arrivesAt(ctx: QueryCtx, payment: Doc<"teamPayments">): Promise<number | null> {
  const batch = payment.batchId ? await ctx.db.get(payment.batchId) : null;
  if (!batch?.collection) return null;
  return batch.collection.payFrom ?? expectedDates(batch.collection.askedAt ?? batch.scheduledFor).pays;
}

export async function ownPay(ctx: QueryCtx, company: Doc<"companies">, cleaner: Doc<"cleaners">, now: number) {
  const tz = company.timezone;
  const today = localDateKey(now, tz);
  const month = today.slice(0, 7);
  const monthStart = startOfLocalDate(`${month}-01`, tz);
  const earnings = (await ctx.db.query("earnings").withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id)).order("desc").take(400)).filter((e) => e.status !== "void");
  const payments = await ctx.db.query("teamPayments").withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id).eq("cleanerId", cleaner._id)).order("desc").take(100);
  const started = payments.filter((p) => p.status === "started");
  const received = payments.filter((p) => p.status === "paid" && p.provider?.state !== "returned" && (p.paidOn ?? localDateKey(p.paidAt ?? p.createdAt, tz)).startsWith(month));
  const lines: { id: string; kind: "job" | "tip" | "payment"; date: string; label: string; state: OwnPayState; cents: number | null }[] = [];
  for (const e of earnings) {
    const lateTipCents = owedOn(e).lateTipCents;
    if (e.status === "paid" && !lateTipCents) continue;
    // A job nobody has reviewed for months isn't news; one that is approved and unpaid always is.
    if ((e.status === "calculated" || e.status === "needs_review") && e.jobStartsAt < monthStart - 60 * DAY) continue;
    const job = await ctx.db.get(e.jobId);
    const label = job?.serviceSnapshot?.name ?? job?.serviceType ?? "Job";
    const date = localDateKey(e.jobStartsAt, tz);
    if (e.status !== "paid") lines.push({ id: e._id, kind: "job", date, label, state: e.status === "payment_started" ? "on_the_way" : e.status === "approved" ? "approved" : "reviewing", cents: e.status === "payment_started" ? (e.approved?.totalCents ?? e.totalCents) : e.totalCents });
    if (lateTipCents) lines.push({ id: `${e._id}:tip`, kind: "tip", date, label: `Tip, ${label}`, state: "approved", cents: lateTipCents });
  }
  for (const p of received) lines.push({ id: p._id, kind: "payment", date: p.paidOn ?? localDateKey(p.paidAt ?? p.createdAt, tz), label: `Paid by ${p.method === "zelle" || p.method === "venmo" ? TEAM_PAY_METHOD_WORDS[p.method] : TEAM_PAY_METHOD_WORDS[p.method].toLowerCase()}`, state: "paid", cents: p.amountCents });
  lines.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : a.kind === "payment" ? -1 : 1));
  const dates = await Promise.all(started.map((p) => arrivesAt(ctx, p)));
  const latest = dates.length && dates.every((d) => d !== null) ? Math.max(...(dates as number[])) : null;
  const link = await liveStatementLink(ctx, company._id, cleaner._id);
  const token = link ? await statementToken(link) : null;
  return {
    today,
    onTheWayCents: started.reduce((s, p) => s + p.amountCents, 0),
    /** The day it is expected by, when that is known. Never shown as a promise. */
    arrivesOn: latest === null ? null : localDateKey(latest, tz),
    approvedCents: lines.filter((l) => l.state === "approved").reduce((s, l) => s + (l.cents ?? 0), 0),
    /** What is still to come and what came this month. Jobs being reviewed are listed, and not counted until they're agreed. */
    totalCents: lines.filter((l) => l.state !== "reviewing").reduce((s, l) => s + (l.cents ?? 0), 0),
    lines,
    statementUrl: token ? statementUrl(token) : null,
  };
}
