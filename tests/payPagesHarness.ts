/**
 * What the pay pages ask beyond a pay run, for one company, from the real queries: every tab of jobs, each job, each person,
 * and the two notes an Owner can send. The screens' checks (tests/team-pay/run.mjs) answer from it.
 */
import { api } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { PERIOD } from "./achHarness";
import type { ConnectCompany } from "./connectPayHarness";
import type { company, T } from "./harness";

type As = Awaited<ReturnType<typeof company>>["as"];
const FILTERS = ["review", "approved", "started", "paid", "all"] as const;

export async function payPages(t: T, as: As, companyId: Id<"companies">) {
  const overviews = Object.fromEntries(await Promise.all(FILTERS.map(async (filter) => [filter, await as.query(api.teamPay.overview, { companyId, filter })] as const)));
  const ids = await t.run(async (ctx) => ({
    earnings: (await ctx.db.query("earnings").collect()).filter((e) => e.companyId === companyId).map((e) => e._id),
    cleaners: (await ctx.db.query("cleaners").collect()).filter((c) => c.companyId === companyId).map((c) => c._id),
    started: (await ctx.db.query("teamPayments").collect()).filter((p) => p.companyId === companyId && p.status === "started").map((p) => p._id),
  }));
  const each = async <K extends string, V>(keys: readonly K[], read: (key: K) => Promise<V>) => Object.fromEntries(await Promise.all(keys.map(async (key) => [key, await read(key)] as const)));
  const payments: Record<string, unknown> = {};
  for (const row of overviews.review.owed) payments[row.cleanerId] = await as.query(api.teamPay.paymentPreview, { companyId, cleanerId: row.cleanerId, earningIds: (await as.query(api.teamPay.cleaner, { companyId, cleanerId: row.cleanerId }))!.rows.filter((r) => r.owedCents > 0).map((r) => r.id) });
  const texts: Record<string, unknown> = {};
  for (const channel of ["sms", "email"] as const) {
    for (const cleanerId of ids.cleaners) texts[`bank:${cleanerId}:${channel}`] = await as.query(api.payTexts.preview, { companyId, about: { kind: "bank", cleanerId }, channel });
    for (const paymentId of ids.started) texts[`receipt:${paymentId}:${channel}`] = await as.query(api.payTexts.preview, { companyId, about: { kind: "receipt", paymentId }, channel });
  }
  return { overviews, earnings: await each(ids.earnings, (earningId) => as.query(api.teamPay.earning, { companyId, earningId })), people: await each(ids.cleaners, (cleanerId) => as.query(api.teamPay.cleaner, { companyId, cleanerId })), payments, texts };
}

/** Everything the pay pages ask at this moment, for one company that pays by bank transfer. */
export async function payAnswers(s: ConnectCompany, who?: Id<"cleaners">[], period = PERIOD) {
  const args = { ...s.ask({ who }), ...period };
  return {
    now: Date.now(), period,
    "payRelease:view": await s.as.query(api.payRelease.view, { companyId: s.companyId, ...period, asOf: Date.now() }),
    "payAch:setup": await s.as.query(api.payAch.setup, { companyId: s.companyId, asOf: Date.now() }),
    "connectPay:setup": await s.setup(),
    "payRelease:batches": await s.runs(),
    "payAutopay:panel": await s.as.query(api.payAutopay.panel, { companyId: s.companyId, asOf: Date.now() }),
    ...(await payPages(s.t, s.as, s.companyId)),
    previews: {
      now: await s.as.query(api.payRelease.preview, args),
      later: await s.as.query(api.payRelease.preview, { ...args, scheduledLocal: { on: "2027-03-12", time: "09:00" } }),
      outside: await s.as.query(api.payRelease.preview, { ...args, route: "outside" }),
    },
  };
}

/** A private link is a way in, even a made-up one: the screens only need to know there is one. */
export const withoutLinks = (text: string) => text.replace(/(https:\/\/link\.selestial\.test\/[a-z/]+\/)[\w.~-]+/g, "$1example");
