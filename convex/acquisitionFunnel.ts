/**
 * HQ › Sales › Ad tracking, "Campaign funnel": Selestial's own acquisition numbers for one calendar month (UTC), from its
 * own records, by first campaign visit. Admins only. Everything here is Selestial's measurement, not Meta's
 * attribution; the two count differently and can disagree.
 *
 *   Confirmed appointments  booking chains the calendar's webhook confirmed that month (a reschedule is the same
 *                           appointment). Cancelled ones are counted apart.
 *   Attended                recorded by the person who ran the call (demoBookings.markAttended), the only source.
 *   Qualified sales calls   attended, and the booking questions scored a strong or potential full-platform fit
 *                           (convex/lib/demo/fit.ts). Calls without answers aren't counted as qualified.
 *   Registrations           new companies created by their Owner (acquisitionJourneys.registeredAt).
 *   Trial activations       a card-required trial Autumn showed running (acquisitionJourneys.trialActivatedAt).
 *   First operational value the first genuine applicant (acquisitionJourneys.firstApplicantAt).
 *   Paying customers        first successful plan payments (revenueEvents first_payment), with their value
 *                           without tax. Renewals, upgrades and top-ups are never new customers.
 *   Costs                   only from the spend an admin entered for the month (acquisitionSpend); never read from
 *                           an ad account, so nothing here touches the Marketing Agent's connections.
 *   Website visitors        not stored by Selestial: Vercel Web Analytics has them.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { touchLabel, type Touch } from "./lib/attribution/model";
import { billingState } from "./lib/billing/access";
import { staffMutation, staffQuery } from "./lib/builders";
import { chainTo, currentOf, firstVerifiedAt } from "./lib/demo/chain";
import { notAllowed, userError } from "./lib/errors";
import { spendIn } from "./lib/growth/spend";

const DAY = 86_400_000;
const MONTH = /^(20[2-9][0-9])-(0[1-9]|1[0-2])$/;

export function monthBounds(month: string): { start: number; end: number } | null {
  const match = MONTH.exec(month);
  if (!match) return null;
  const year = Number(match[1]);
  const index = Number(match[2]) - 1;
  return { start: Date.UTC(year, index, 1), end: Date.UTC(year, index + 1, 1) };
}

type CampaignRow = { label: string; appointments: number; attended: number; registrations: number; trials: number; paying: number; cents: Record<string, number> };

const QUALIFIED_TIERS = new Set(["strong", "potential"]);

function bookingLabel(chain: Doc<"demoBookings">[]): string {
  const first = chain.find((row) => row.touches?.first)?.touches?.first ?? chain.find((row) => row.touches?.last)?.touches?.last;
  if (first) return touchLabel(first) ?? "Unattributed";
  const source = chain.find((row) => row.attribution?.source || row.attribution?.campaign)?.attribution;
  return source ? [source.source ?? "?", source.medium ?? "?", source.campaign ?? "?"].join(" / ") : "Unattributed";
}

async function appointmentsIn(ctx: QueryCtx, start: number, end: number) {
  // A booking is confirmed minutes after it is first seen; a month and a week back covers any delay.
  const rows = await ctx.db
    .query("demoBookings")
    .withIndex("by_first_seen", (q) => q.gte("firstSeenAt", start - 38 * DAY).lt("firstSeenAt", end))
    .take(3000);
  const seen = new Set<string>();
  const out: { root: Doc<"demoBookings">; current: Doc<"demoBookings">; chain: Doc<"demoBookings">[] }[] = [];
  for (const row of rows) {
    if (row.verifiedAt === undefined) continue;
    const current = await currentOf(ctx, row);
    const chain = await chainTo(ctx, current);
    const root = chain[0];
    if (seen.has(root._id)) continue;
    const at = firstVerifiedAt(chain);
    if (at === undefined || at < start || at >= end) continue;
    seen.add(root._id);
    out.push({ root, current, chain });
  }
  return { list: out, capped: rows.length >= 3000 };
}

export const funnel = staffQuery({
  args: { month: v.string() },
  handler: async (ctx, args) => {
    if (ctx.staff.role !== "admin") notAllowed();
    const bounds = monthBounds(args.month);
    if (!bounds) throw userError("Choose a month as YYYY-MM.");
    const { start, end } = bounds;
    const billing = billingState();
    const env = billing.connected ? billing.env : "production";
    const campaigns = new Map<string, CampaignRow>();
    const row = (label: string) => {
      const existing = campaigns.get(label);
      if (existing) return existing;
      const fresh: CampaignRow = { label, appointments: 0, attended: 0, registrations: 0, trials: 0, paying: 0, cents: {} };
      campaigns.set(label, fresh);
      return fresh;
    };

    // Appointments.
    const appointments = await appointmentsIn(ctx, start, end);
    let cancelled = 0;
    let attended = 0;
    let noShow = 0;
    let unrecorded = 0;
    let qualified = 0;
    let withAdsChoice = 0;
    for (const { current, chain } of appointments.list) {
      const label = bookingLabel(chain);
      const entry = row(label);
      if (current.status === "cancelled") {
        cancelled += 1;
        continue;
      }
      entry.appointments += 1;
      if (chain.some((r) => r.meta?.adsAllowed)) withAdsChoice += 1;
      if (current.attended === true) {
        attended += 1;
        entry.attended += 1;
        const tier = [...chain].reverse().find((r) => r.fit?.tier)?.fit?.tier;
        if (tier && QUALIFIED_TIERS.has(tier)) qualified += 1;
      } else if (current.attended === false) noShow += 1;
      else unrecorded += 1;
    }

    // Registrations, trials, first value: one row per company.
    const journeys = await ctx.db.query("acquisitionJourneys").take(10000);
    const label = (touch: Touch | undefined) => touchLabel(touch) ?? "Unattributed";
    let registrations = 0;
    let trials = 0;
    let firstApplicants = 0;
    for (const journey of journeys) {
      const inMonth = (at: number | undefined) => at !== undefined && at >= start && at < end;
      if (inMonth(journey.registeredAt)) {
        registrations += 1;
        row(label(journey.first)).registrations += 1;
      }
      if (inMonth(journey.trialActivatedAt)) {
        trials += 1;
        row(label(journey.first)).trials += 1;
      }
      if (inMonth(journey.firstApplicantAt)) firstApplicants += 1;
    }

    // Paying customers, from verified first payments.
    const payments = await ctx.db
      .query("revenueEvents")
      .withIndex("by_env_kind_time", (q) => q.eq("env", env).eq("kind", "first_payment").gte("occurredAt", start).lt("occurredAt", end))
      .take(5000);
    const revenue: Record<string, number> = {};
    for (const payment of payments) {
      revenue[payment.currency] = (revenue[payment.currency] ?? 0) + payment.valueCents;
      const entry = row(label(payment.first));
      entry.paying += 1;
      entry.cents[payment.currency] = (entry.cents[payment.currency] ?? 0) + payment.valueCents;
    }

    // Conversion events that didn't reach Meta, made this month.
    const events = await ctx.db
      .query("metaEvents")
      .withIndex("by_created", (q) => q.gte("createdAt", start).lt("createdAt", end))
      .take(5000);
    const failed = events.filter((e) => e.status === "failed").length;
    const schedules = events.filter((e) => e.eventName === "Schedule");

    const spendRow = await ctx.db
      .query("acquisitionSpend")
      .withIndex("by_month_channel", (q) => q.eq("month", args.month).eq("channel", "meta"))
      .first();
    // One reading of both spend tables (lib/growth/spend.ts), so this page and Growth › Revenue show the same cost.
    const reading = await spendIn(ctx, start, end);
    const currencies = Object.keys(reading.byCurrency);
    const currency = reading.byCurrency.USD !== undefined || !currencies.length ? "USD" : currencies[0];
    const spend = reading.source === "none" ? null : { cents: reading.byCurrency[currency], currency: currency.toLowerCase(), note: spendRow?.note ?? null, updatedAt: spendRow?.updatedAt ?? null };
    const per = (count: number) => (spend && count > 0 ? Math.round(spend.cents / count) : null);
    const bookedCalls = appointments.list.length - cancelled;

    return {
      month: args.month,
      env,
      websiteVisitors: null as number | null,
      appointments: { confirmed: bookedCalls, cancelled, attended, noShow, unrecorded, qualified, withAdsChoice, capped: appointments.capped },
      registrations,
      trials,
      firstApplicants,
      paying: payments.length,
      revenue,
      spend,
      spendDetail: { source: reading.source, notes: reading.notes, conflict: reading.conflict, timezone: reading.timezone, monthlyFigureCents: spendRow?.amountCents ?? null },
      costs: { perAppointment: per(bookedCalls), perRegistration: per(registrations), perPayingCustomer: per(payments.length) },
      delivery: { failed, scheduleQueued: schedules.length, scheduleAccepted: schedules.filter((e) => e.status === "accepted").length },
      byCampaign: [...campaigns.values()].filter((c) => c.appointments + c.registrations + c.trials + c.paying > 0).sort((a, b) => b.paying - a.paying || b.appointments - a.appointments || b.registrations - a.registrations).slice(0, 30),
    };
  },
});

/** An admin enters (or corrects) Selestial's Meta ad spend for a month. Zero clears nothing: it is a real figure. */
export const setSpend = staffMutation({
  args: { month: v.string(), amountCents: v.number(), note: v.optional(v.string()) },
  adminOnly: true,
  handler: async (ctx, args) => {
    if (!monthBounds(args.month)) throw userError("Choose a month as YYYY-MM.");
    if (!Number.isFinite(args.amountCents) || args.amountCents < 0 || args.amountCents > 100_000_000_00) throw userError("Enter the month's spend in dollars.");
    const note = args.note?.trim().slice(0, 200) || undefined;
    const existing = await ctx.db
      .query("acquisitionSpend")
      .withIndex("by_month_channel", (q) => q.eq("month", args.month).eq("channel", "meta"))
      .first();
    const fields = { amountCents: Math.round(args.amountCents), currency: "usd", note, enteredBy: ctx.staff._id, updatedAt: Date.now() };
    if (existing) await ctx.db.patch(existing._id, fields);
    else await ctx.db.insert("acquisitionSpend", { month: args.month, channel: "meta", ...fields });
    return null;
  },
});
