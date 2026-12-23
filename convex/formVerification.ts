/**
 * Turnstile on Selestial's public forms, counted for staff (docs/website/03-cloudflare-rollout.md §4.4).
 *
 *  - `record`: one submission's check and what became of it, sent by the web server only, after the visitor has been
 *    answered (src/lib/turnstile/count.ts). Best effort: a count that is lost loses no submission.
 *  - `overview`: the last 14 days, for Staff › Growth › Search.
 *
 * Settings gone wrong (a refused secret, tokens for another host) open one incident per form and reason in Staff ›
 * Operations (lib/operations/detectors.ts), which is what keeps repeats to one alert.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import { serverMutation, staffQuery } from "./lib/builders";
import { verificationFields } from "./lib/formVerification/schema";
import { VERIFIED_FORMS, type VerifiedForm } from "./lib/formVerification/words";
import { allowShared } from "./lib/rateLimit";
import { dayOf } from "./lib/tutorials/content";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const ALL_PER_HOUR = 6000;
export const WINDOW_DAYS = 14;

/** One submission. Refused quietly (never thrown), so a flood can't roll anything back. */
export const record = serverMutation({
  args: { ...verificationFields, ms: v.number(), deployment: v.string() },
  handler: async (ctx, args) => {
    if (!(await allowShared(ctx, "form-verification:all", ALL_PER_HOUR, HOUR))) return { ok: false as const };
    const { form, mode, outcome, reason, business, sample } = args;
    const now = Date.now();
    const day = dayOf(now);
    const host = /^[a-z0-9.-]{1,253}$/.test(args.host) ? args.host : "other";
    const deployment = /^[0-9a-f]{7,12}$/.test(args.deployment) ? args.deployment : "unknown";
    const ms = Number.isFinite(args.ms) ? Math.min(60_000, Math.max(0, Math.round(args.ms))) : 0;
    const row = await ctx.db
      .query("formVerificationDays")
      .withIndex("by_day_outcome", (q) => q.eq("day", day).eq("form", form).eq("mode", mode).eq("host", host).eq("outcome", outcome).eq("reason", reason).eq("business", business).eq("sample", sample))
      .unique();
    if (row) await ctx.db.patch(row._id, { count: row.count + 1, msTotal: row.msTotal + ms, lastAt: now, deployment });
    else await ctx.db.insert("formVerificationDays", { day, form, mode, host, outcome, reason, business, sample, count: 1, msTotal: ms, lastAt: now, deployment });
    return { ok: true as const };
  },
});

type Row = Doc<"formVerificationDays">;
const total = (rows: Row[]) => rows.reduce((sum, row) => sum + row.count, 0);
const by = <K extends string>(rows: Row[], key: (row: Row) => K): Partial<Record<K, number>> => {
  const out: Partial<Record<K, number>> = {};
  for (const row of rows) out[key(row)] = (out[key(row)] ?? 0) + row.count;
  return out;
};
const kept = (row: Row) => row.business === "saved" || row.business === "updated";
const latest = (rows: Row[]) => rows.reduce<Row | null>((best, row) => (!best || row.lastAt > best.lastAt ? row : best), null);
const at = (row: Row | null) => (row ? { at: row.lastAt, host: row.host, deployment: row.deployment } : null);

/** One form's numbers. Live submissions only, except where a field says otherwise. */
function summary(form: VerifiedForm, rows: Row[], thisWeek: string) {
  const live = rows.filter((row) => row.sample === "live" && row.business !== "trapped");
  const observed = live.filter((row) => row.mode === "observe" && kept(row));
  const checked = live.filter((row) => row.outcome !== "missing" && row.outcome !== "skipped");
  return {
    form,
    submissions: total(live),
    /** Kept out of every number here: Selestial's own tests, and submissions that filled in the hidden field. */
    tests: total(rows.filter((row) => row.sample === "test")),
    automation: total(rows.filter((row) => row.sample === "live" && row.business === "trapped")),
    outcomes: by(live, (row) => row.outcome),
    reasons: by(live, (row) => row.reason),
    business: by(live, (row) => row.business),
    /** Saved while observing, and how many of those enforce would have refused. */
    observed: { saved: total(observed), wouldRefuse: total(observed.filter((row) => row.outcome !== "passed")) },
    savedThisWeek: total(live.filter((row) => kept(row) && row.day > thisWeek)),
    savedWeekBefore: total(live.filter((row) => kept(row) && row.day <= thisWeek)),
    averageMs: total(checked) ? Math.round(checked.reduce((sum, row) => sum + row.msTotal, 0) / total(checked)) : null,
    /** Tests included: a labelled test that passes is evidence the check works. */
    last: at(latest(rows)),
    lastPassed: at(latest(rows.filter((row) => row.outcome === "passed"))),
  };
}

export const overview = staffQuery({
  args: {},
  capability: "growth.read",
  handler: async (ctx) => {
    const now = Date.now();
    const since = dayOf(now - (WINDOW_DAYS - 1) * DAY);
    const rows = await ctx.db
      .query("formVerificationDays")
      .withIndex("by_day_outcome", (q) => q.gte("day", since))
      .take(5000);
    const thisWeek = dayOf(now - 7 * DAY);
    const forms = VERIFIED_FORMS.map((form) => rows.filter((row) => row.form === form)).flatMap((mine) => (mine.length ? [summary(mine[0].form, mine, thisWeek)] : []));
    return { days: WINDOW_DAYS, since, daysWithData: new Set(rows.map((row) => row.day)).size, forms };
  },
});
