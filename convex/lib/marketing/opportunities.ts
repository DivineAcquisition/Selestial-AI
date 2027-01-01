/**
 * Opportunity cards for Marketing's Overview. Each one rests on the company's own records and says what it rests
 * on. With too little to go on, there is no card: the Overview says what is missing instead of guessing.
 *
 * Capacity is read, never held: the same check Sales books with (lib/sales/capacity.ts `nearbyDays`).
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { nearbyDays, type CapacityAnswer } from "../sales/capacity";
import { startOfLocalDay } from "../time";
import type { Finding, Goal, ServiceKind } from "./spec";
import type { ServiceFact } from "./records";

const DAY = 24 * 60 * 60 * 1000;

export type Opportunity = {
  id: string;
  title: string;
  why: string;
  evidence: Finding[];
  /** What building a campaign from it starts with. Null for a card that is a warning, not a campaign. */
  start: { goal: Goal; serviceKind?: ServiceKind; postalCodes?: string[] } | null;
  /** Another agent's work, when the card is really theirs. */
  handOff?: { to: "recruiter" | "retention" | "dispatch"; request: string };
  tone: "opportunity" | "caution";
};

/** `ahead` is each day that was asked about, in order, for a screen that draws them. */
export type CapacityRead = { days: number; fits: number; tight: number; full: number; ahead?: { at: number; room: "fits" | "tight" | "full" }[] };

/** Ten days ahead at 10:00 on the company's clock, for a three-hour visit by one cleaner. Null when nothing can be said. */
export async function capacityAhead(ctx: QueryCtx, company: Doc<"companies">, now: number): Promise<CapacityRead | null> {
  // Until a cleaner has said when they work, nobody is free and nobody is busy: that is not a full schedule.
  const hours = await ctx.db.query("availabilityWindows").withIndex("by_company_cleaner", (q) => q.eq("companyId", company._id)).first();
  if (!hours) return null;
  const tomorrow10 = startOfLocalDay(now, company.timezone) + 10 * 60 * 60 * 1000;
  return readCapacity(await nearbyDays(ctx, company, tomorrow10, 180, 1, 10));
}

/** A day the check can't judge is left out of the count. */
export function readCapacity(asked: { startsAt: number; state: CapacityAnswer["state"] }[]): CapacityRead | null {
  const days = asked.filter((d) => d.state !== "unknown");
  // Only the days the company is closed are known: that says nothing about its crews.
  if (days.length < asked.length && days.every((d) => d.state === "closed")) return null;
  const count = (...states: CapacityAnswer["state"][]) => days.filter((d) => states.includes(d.state)).length;
  return { days: days.length, fits: count("fits"), tight: count("tight"), full: count("full", "closed"), ahead: days.map((d) => ({ at: d.startsAt, room: d.state === "fits" || d.state === "tight" ? d.state : ("full" as const) })) };
}

export type JobFacts = { completed: number; recurring: number; revenueCents: number; byService: Map<string, { count: number; revenueCents: number }>; byZip: Map<string, number> };

/** Completed visits in the last 90 days: how many, how many recurring, and where the revenue came from. */
export async function recentJobs(ctx: QueryCtx, company: Doc<"companies">, now: number): Promise<JobFacts> {
  const rows = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", company._id).eq("status", "completed").gte("startsAt", now - 90 * DAY))
    .take(1500);
  const out: JobFacts = { completed: rows.length, recurring: 0, revenueCents: 0, byService: new Map(), byZip: new Map() };
  const zips = new Map<string, string | null>();
  for (const job of rows) {
    if (job.planId) out.recurring += 1;
    out.revenueCents += job.priceCents ?? 0;
    const key = job.serviceSnapshot?.serviceId;
    if (key) {
      const held = out.byService.get(key) ?? { count: 0, revenueCents: 0 };
      out.byService.set(key, { count: held.count + 1, revenueCents: held.revenueCents + (job.priceCents ?? 0) });
    }
    let zip = zips.get(job.propertyId);
    if (zip === undefined) {
      const property = await ctx.db.get(job.propertyId);
      zip = property && property.companyId === company._id ? (property.address?.postalCode ?? null) : null;
      zips.set(job.propertyId, zip);
    }
    if (zip) out.byZip.set(zip, (out.byZip.get(zip) ?? 0) + 1);
  }
  return out;
}

const money = (cents: number) => `$${Math.round(cents / 100).toLocaleString("en-US")}`;

export function opportunities(input: { capacity: CapacityRead | null; jobs: JobFacts; services: ServiceFact[]; rating: { stars: number; count: number } | null; readyCleaners: number }): Opportunity[] {
  const out: Opportunity[] = [];
  const { capacity, jobs, services } = input;
  if (capacity && capacity.days > 0) {
    if (capacity.fits >= 4) {
      out.push({
        id: "open_capacity",
        title: `Room on ${capacity.fits} of the next ${capacity.days} days`,
        why: "Crews are free. A short campaign for one-time and deep cleans can fill the gaps without overbooking.",
        evidence: [{ statement: `The booking capacity check found room for a 3-hour visit at 10:00 on ${capacity.fits} of the next ${capacity.days} days (${capacity.tight} tight, ${capacity.full} full or closed).`, basis: "record" }],
        start: { goal: "fill_open_dates", serviceKind: "residential_one_time" },
        tone: "opportunity",
      });
    } else if (capacity.fits + capacity.tight <= 2) {
      out.push({
        id: "no_capacity",
        title: "The schedule is nearly full",
        why: "More demand now would mean leads you can't serve. Hold demand campaigns, or grow the team first.",
        evidence: [{ statement: `The booking capacity check found room on ${capacity.fits} of the next ${capacity.days} days (${capacity.tight} tight).`, basis: "record" }, { statement: `${input.readyCleaners} cleaner${input.readyCleaners === 1 ? " is" : "s are"} ready for work.`, basis: "record" }],
        start: null,
        handOff: { to: "recruiter", request: "Marketing found the schedule nearly full for the next 10 days. Consider hiring before new campaigns run." },
        tone: "caution",
      });
    }
  }
  if (jobs.completed >= 10) {
    const share = jobs.recurring / jobs.completed;
    if (share < 0.4) {
      out.push({
        id: "grow_recurring",
        title: `${Math.round(share * 100)}% of recent visits are recurring`,
        why: "Recurring customers fill the schedule predictably. A recurring-plan offer to new customers can raise the share.",
        evidence: [{ statement: `${jobs.recurring} of ${jobs.completed} visits completed in the last 90 days were part of a recurring plan.`, basis: "record" }],
        start: { goal: "more_recurring", serviceKind: "residential_recurring" },
        tone: "opportunity",
      });
    }
    const top = [...jobs.byService.entries()].sort((a, b) => b[1].revenueCents - a[1].revenueCents)[0];
    const service = top ? services.find((s) => s.key === top[0]) : undefined;
    if (top && service && top[1].count >= 5) {
      out.push({
        id: `top_service:${service.key}`,
        title: `${service.name} brings the most revenue`,
        why: "It already sells. Promoting what works is usually cheaper than creating demand for something new.",
        evidence: [{ statement: `${top[1].count} completed visits and ${money(top[1].revenueCents)} in the last 90 days, of ${money(jobs.revenueCents)} in all.`, basis: "record" }],
        start: { goal: "promote_service" },
        tone: "opportunity",
      });
    }
    const zips = [...jobs.byZip.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
    if (zips.length >= 2 && zips[0][1] >= 3) {
      out.push({
        id: "best_areas",
        title: `Most of your work is in ${zips.slice(0, 3).map(([zip]) => zip).join(", ")}`,
        why: "Advertising where you already work keeps travel short and crews close together.",
        evidence: [{ statement: zips.map(([zip, n]) => `${zip}: ${n} visit${n === 1 ? "" : "s"}`).join("; ") + " (completed, last 90 days).", basis: "record" }],
        start: { goal: "more_bookings", postalCodes: zips.map(([zip]) => zip) },
        tone: "opportunity",
      });
    }
  }
  if (input.rating && input.rating.count >= 5 && input.rating.stars >= 4.5) {
    out.push({
      id: "reviews_proof",
      title: `${input.rating.stars.toFixed(1)} stars from ${input.rating.count} Google reviews`,
      why: "A strong rating is proof you can use, once you confirm it in Marketing's Playbook.",
      evidence: [{ statement: `Average of ${input.rating.count} reviews on your Google Business Profile, as last read.`, basis: "record" }],
      start: { goal: "more_bookings" },
      tone: "opportunity",
    });
  }
  return out;
}

/** The average and count of the company's Google reviews, as last read. Null with none. */
export async function ratingOf(ctx: QueryCtx, company: Doc<"companies">): Promise<{ stars: number; count: number } | null> {
  const rows = await ctx.db
    .query("googleReviews")
    .withIndex("by_company_created", (q) => q.eq("companyId", company._id))
    .order("desc")
    .take(500);
  if (!rows.length) return null;
  return { stars: rows.reduce((sum, r) => sum + r.stars, 0) / rows.length, count: rows.length };
}
