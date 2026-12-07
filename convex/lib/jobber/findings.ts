/**
 * What each agent can honestly notice in the records kept from Jobber (docs/integrations/jobber/phase-3.md).
 *
 * Every finding says what the records show and what they can't: Jobber shares no emails, texts or call
 * history with Selestial, so an old quote is not proof that nobody answered, an unassigned visit is not proof
 * that nobody is going, and a client with nothing booked is not proof that they left. A finding prepares the
 * next step; it never contacts anyone, and historical records never start a backlog of outreach.
 *
 * Reads are bounded (company-scoped indexes with limits). What a limit cuts off is left for the next pass.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { OPEN_STATUSES } from "../clientCare/schema";
import { dayName, when } from "../time";
import type { FindingKind, JobberAgent, RecordKind } from "./schema";

const DAY = 86_400_000;
/** A quote waiting this long is worth a look. Jobber doesn't say when it was sent, so this counts from when it was made. */
export const QUOTE_DAYS = 3;
export const REQUEST_DAYS = 2;
export const COVERAGE_DAYS = 14;
/** How long without a completed visit, with nothing booked, before it's worth asking why. Expected patterns differ. */
export const LAPSE_DAYS = { recurring: 30, commercial: 30, short_term_rental: 60, one_time: 120 } as const;
/** A Care request this soon after a visit may be about that visit. */
const CARE_WINDOW = 7 * DAY;
const MAX_PER_KIND = 50;

const NO_MESSAGES = "Jobber doesn't share its emails, texts or calls with Selestial, so whether anyone has been in touch isn't known.";

export type Draft = {
  key: string;
  kind: FindingKind;
  agent?: JobberAgent;
  headline: string;
  why: string;
  evidence: string[];
  missing: string[];
  records: { kind: RecordKind; jobberId: string; label: string }[];
  customerId?: Id<"customers">;
  next: { words: string; href?: string };
  needs: "nothing" | "decision" | "information" | "permission";
};

/** Jobber's status words, compared without caring how they're written ("AWAITING_RESPONSE", "awaiting response"). */
export const norm = (status?: string) => (status ?? "").toLowerCase().replace(/[^a-z]+/g, "_");
const days = (ms: number) => Math.max(1, Math.floor(ms / DAY));
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const live = (r: Doc<"jobberRecords">) => !r.removedAt && !r.detachedAt;
const done = (r: Doc<"jobberRecords">) => r.completedAt !== undefined || norm(r.status) === "completed";
const clientHref = (id?: Id<"customers">) => (id ? `/app/clients/${id}` : undefined);

type Records = { db: QueryCtx["db"]; companyId: Id<"companies"> };

async function ofKind(ctx: Records, kind: RecordKind, limit: number) {
  const rows = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_kind_jobber", (q) => q.eq("companyId", ctx.companyId).eq("kind", kind))
    .take(limit);
  return rows.filter(live);
}

async function visitsBetween(ctx: Records, from: number, to: number, limit: number) {
  const rows = await ctx.db
    .query("jobberRecords")
    .withIndex("by_company_kind_start", (q) => q.eq("companyId", ctx.companyId).eq("kind", "visit").gte("startsAt", from).lt("startsAt", to))
    .take(limit);
  return rows.filter(live);
}

function nameCache(ctx: Records) {
  const seen = new Map<string, string>();
  return async (id?: Id<"customers">, fallback = "A Jobber client") => {
    if (!id) return fallback;
    if (!seen.has(id)) seen.set(id, (await ctx.db.get(id))?.name ?? fallback);
    return seen.get(id)!;
  };
}

// ── Sales ─────────────────────────────────────────────────────────────────────────────────────────

async function sales(ctx: Records, now: number): Promise<Draft[]> {
  const out: Draft[] = [];
  const name = nameCache(ctx);
  const quotes = await ofKind(ctx, "quote", 1000);
  const jobs = await ofKind(ctx, "job", 2000);
  const converted = new Set(jobs.map((j) => j.parent.quoteId).filter(Boolean));
  for (const quote of quotes) {
    if (out.length >= MAX_PER_KIND) break;
    const status = norm(quote.status);
    // Accepted, turned into work, declined or archived: nothing to follow up. Drafts were never sent.
    if (!["awaiting_response", "changes_requested", "sent"].includes(status) || converted.has(quote.jobberId)) continue;
    const age = now - (quote.jobberCreatedAt ?? quote.fetchedAt);
    if (age < QUOTE_DAYS * DAY) continue;
    const who = await name(quote.customerId);
    const label = quote.number ? `Quote #${quote.number}` : "A quote";
    const changes = status === "changes_requested";
    out.push({
      key: `quote_follow_up:${quote.jobberId}`,
      kind: "quote_follow_up",
      agent: "sales",
      headline: changes ? `${who} asked for changes to ${label.toLowerCase()}` : `${label} for ${who} may need a follow-up`,
      why: changes ? "The client is waiting on a revised quote. Until it goes back, the work can't be booked." : "Open quotes are booked work that hasn't been confirmed yet. A timely check-in is often what turns one into a booking.",
      evidence: [`Jobber shows it as ${changes ? "changes requested" : "awaiting a response"}.`, `It was made ${days(age)} days ago${quote.title ? `: ${quote.title}` : ""}.`, "No job in Jobber was made from it."],
      missing: [NO_MESSAGES, "Jobber doesn't say when it was sent, so the age counts from when it was made."],
      records: [{ kind: "quote", jobberId: quote.jobberId, label }],
      customerId: quote.customerId,
      next: { words: changes ? `Revise ${label.toLowerCase()} in Jobber` : `Check your messages with ${who}, then decide whether to follow up`, href: clientHref(quote.customerId) },
      needs: "decision",
    });
  }
  const requests = await ofKind(ctx, "request", 1000);
  for (const request of requests) {
    if (out.length >= MAX_PER_KIND * 2) break;
    if (norm(request.status) !== "new") continue;
    const age = now - (request.jobberCreatedAt ?? request.fetchedAt);
    if (age < REQUEST_DAYS * DAY) continue;
    const who = await name(request.customerId);
    out.push({
      key: `request_waiting:${request.jobberId}`,
      kind: "request_waiting",
      agent: "sales",
      headline: `${who}'s request has had no quote or visit for ${days(age)} days`,
      why: "A new request is someone asking to book. The longer it waits, the more likely they book elsewhere.",
      evidence: [`Jobber still shows the request as new${request.title ? `: ${request.title}` : ""}.`, `It came in ${days(age)} days ago.`],
      missing: [NO_MESSAGES],
      records: [{ kind: "request", jobberId: request.jobberId, label: request.title ?? "Request" }],
      customerId: request.customerId,
      next: { words: "Open the request in Jobber and quote it or book an assessment", href: clientHref(request.customerId) },
      needs: "decision",
    });
  }
  return out;
}

// ── Dispatch ──────────────────────────────────────────────────────────────────────────────────────

async function dispatch(ctx: Records, now: number, timezone: string): Promise<Draft[]> {
  const out: Draft[] = [];
  const name = nameCache(ctx);
  const upcoming = await visitsBetween(ctx, now, now + COVERAGE_DAYS * DAY, 1000);
  for (const visit of upcoming) {
    if (out.length >= MAX_PER_KIND) break;
    if (done(visit) || (visit.assignedUserIds ?? []).length > 0) continue;
    const who = await name(visit.customerId);
    const at = visit.allDay ? dayName(visit.startsAt!, timezone) : when(visit.startsAt!, now, timezone);
    out.push({
      key: `visit_unassigned:${visit.jobberId}`,
      kind: "visit_unassigned",
      agent: "dispatch",
      headline: `${who}'s visit ${at} has no one assigned in Jobber`,
      why: "A visit with no cleaner on it is the most likely to be missed or arrive late.",
      evidence: [`Jobber lists no team member on the visit${visit.title ? ` (${visit.title})` : ""}.`, visit.recurring ? "It's one visit of a recurring job." : "It's a one-off visit."],
      missing: ["Someone may have been arranged outside Jobber.", "Selestial doesn't change assignments in Jobber yet."],
      records: [{ kind: "visit", jobberId: visit.jobberId, label: `Visit ${dayName(visit.startsAt!, timezone)}` }],
      customerId: visit.customerId,
      next: { words: "Assign a team member in Jobber, or confirm who's going", href: "/app/calendar" },
      needs: "decision",
    });
  }
  const unscheduled = (await ofKind(ctx, "visit", 3000)).filter((v) => v.unscheduled && !done(v));
  for (const visit of unscheduled.slice(0, MAX_PER_KIND)) {
    const who = await name(visit.customerId);
    out.push({
      key: `visit_unscheduled:${visit.jobberId}`,
      kind: "visit_unscheduled",
      agent: "dispatch",
      headline: `${who} has a visit with no date in Jobber`,
      why: "Work with no date can't be staffed and is easy to forget.",
      evidence: [`Jobber keeps the visit unscheduled${visit.title ? `: ${visit.title}` : ""}.`],
      missing: ["It may be waiting on the client on purpose."],
      records: [{ kind: "visit", jobberId: visit.jobberId, label: visit.title ?? "Unscheduled visit" }],
      customerId: visit.customerId,
      next: { words: "Give it a date in Jobber, or close it if it's no longer needed", href: clientHref(visit.customerId) },
      needs: "decision",
    });
  }
  return out;
}

// ── Retention ─────────────────────────────────────────────────────────────────────────────────────

async function retention(ctx: Records, now: number, timezone: string): Promise<Draft[]> {
  const visits = await visitsBetween(ctx, now - 400 * DAY, now + 400 * DAY, 6000);
  const jobs = await ofKind(ctx, "job", 2000);
  const recurringClients = new Set(jobs.filter((j) => j.recurring && !["archived", "closed"].includes(norm(j.status))).map((j) => j.customerId).filter(Boolean));
  const last = new Map<Id<"customers">, Doc<"jobberRecords">>();
  const booked = new Set<Id<"customers">>();
  for (const visit of visits) {
    if (!visit.customerId) continue;
    if (done(visit)) {
      const at = visit.completedAt ?? visit.startsAt ?? 0;
      const before = last.get(visit.customerId);
      if (!before || (before.completedAt ?? before.startsAt ?? 0) < at) last.set(visit.customerId, visit);
    } else if ((visit.startsAt ?? 0) >= now || visit.unscheduled) booked.add(visit.customerId);
  }
  const out: Draft[] = [];
  for (const [customerId, visit] of last) {
    if (out.length >= MAX_PER_KIND) break;
    if (booked.has(customerId)) continue;
    const customer = await ctx.db.get(customerId);
    if (!customer || customer.companyId !== ctx.companyId || customer.archivedAt) continue;
    const recurring = recurringClients.has(customerId);
    const pattern = customer.kind === "commercial" || customer.kind === "property_manager" ? "commercial" : customer.kind === "short_term_rental" ? "short_term_rental" : recurring ? "recurring" : "one_time";
    const at = visit.completedAt ?? visit.startsAt ?? now;
    const gap = now - at;
    if (gap < LAPSE_DAYS[pattern] * DAY) continue;
    const words = { recurring: "recurring home client", commercial: "commercial client", short_term_rental: "short-term rental client", one_time: "one-time client" }[pattern];
    out.push({
      key: `service_lapsed:${customerId}`,
      kind: "service_lapsed",
      agent: "retention",
      headline: pattern === "one_time" ? `${customer.name} may be ready to book again` : `${customer.name} has nothing booked after their last visit`,
      why: pattern === "one_time" ? "One-time clients who were happy often book again when asked at the right moment." : "A regular client with no next visit may have paused, moved, or gone elsewhere. Asking early is what keeps them.",
      evidence: [`Their last completed visit in Jobber was ${dayName(at, timezone)}, ${days(gap)} days ago.`, "Jobber shows no upcoming or unscheduled visit for them.", `Treated as a ${words}${recurring ? " (they have a recurring job in Jobber)" : ""}.`],
      missing: [NO_MESSAGES, "They may have paused on purpose, or booked in a way Jobber doesn't show."],
      records: [{ kind: "visit", jobberId: visit.jobberId, label: `Last visit ${dayName(at, timezone)}` }],
      customerId: customer._id,
      next: { words: `Look at ${customer.name}'s history before deciding whether to reach out`, href: clientHref(customer._id) },
      needs: "decision",
    });
  }
  return out;
}

// ── Care ──────────────────────────────────────────────────────────────────────────────────────────

async function care(ctx: Records, timezone: string): Promise<Draft[]> {
  const out: Draft[] = [];
  for (const status of OPEN_STATUSES) {
    const requests = await ctx.db
      .query("careRequests")
      .withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status))
      .take(200);
    for (const request of requests) {
      if (out.length >= MAX_PER_KIND) return out;
      const visits = await ctx.db
        .query("jobberRecords")
        .withIndex("by_company_customer_kind", (q) => q.eq("companyId", ctx.companyId).eq("customerId", request.customerId).eq("kind", "visit"))
        .take(500);
      const before = visits
        .filter((v) => live(v) && v.startsAt !== undefined && v.startsAt <= request.createdAt && request.createdAt - v.startsAt <= CARE_WINDOW)
        .sort((a, b) => b.startsAt! - a.startsAt!)[0];
      if (!before) continue;
      const customer = await ctx.db.get(request.customerId);
      const who = customer?.name ?? "A client";
      out.push({
        key: `care_after_visit:${request._id}`,
        kind: "care_after_visit",
        agent: "care",
        headline: `${who}'s open request may be about their Jobber visit on ${dayName(before.startsAt!, timezone)}`,
        why: "Knowing which visit a concern is about tells Care who was there and what was done.",
        evidence: [`The request came in ${days(request.createdAt - before.startsAt!)} days after that visit: "${request.summary}"`, (before.assignedUserIds ?? []).length ? `Jobber lists ${plural(before.assignedUserIds!.length, "team member")} on the visit.` : "Jobber lists no team member on the visit."],
        missing: ["A visit marked complete in Jobber doesn't show how the clean went.", "The request may be about something else."],
        records: [{ kind: "visit", jobberId: before.jobberId, label: `Visit ${dayName(before.startsAt!, timezone)}` }],
        customerId: request.customerId,
        next: { words: "Open the request and check it against that visit", href: `/app/clients/${request.customerId}` },
        needs: "information",
      });
    }
  }
  return out;
}

// ── What stops agents from acting ─────────────────────────────────────────────────────────────────

async function gaps(ctx: Records, now: number, agents: JobberAgent[]): Promise<Draft[]> {
  const out: Draft[] = [];
  const clients = await ofKind(ctx, "client", 5000);
  const held = clients.filter((c) => !c.customerId && c.match);
  if (held.length) {
    out.push({
      key: "clients_to_review",
      kind: "clients_to_review",
      headline: `${plural(held.length, "Jobber client")} may already be in Selestial`,
      why: "Until you decide, these clients aren't linked, so agents don't see their Jobber work.",
      evidence: [`${plural(held.length, "client")} share an email, phone or name with a Selestial client.`],
      missing: ["Selestial doesn't merge clients on a guess."],
      records: held.slice(0, 10).map((c) => ({ kind: "client" as const, jobberId: c.jobberId, label: c.name ?? "Client" })),
      next: { words: "Review them: same client, or a new one", href: "/app/settings/jobber?tab=review" },
      needs: "decision",
    });
  }
  if (agents.includes("dispatch")) {
    const users = await ofKind(ctx, "user", 500);
    const unlinked = users.filter((u) => !u.cleanerId && !u.archived);
    const suggested = unlinked.filter((u) => u.suggestedCleanerId);
    if (unlinked.length) {
      out.push({
        key: "team_to_link",
        kind: "team_to_link",
        agent: "dispatch",
        headline: `${plural(unlinked.length, "Jobber team member")} ${unlinked.length === 1 ? "isn't" : "aren't"} linked to a cleaner`,
        why: "Dispatch can only count a cleaner's Jobber visits, so they're never booked twice, once you confirm who they are.",
        evidence: [suggested.length ? `${plural(suggested.length, "has a suggested match", "have a suggested match")} by email or phone.` : "None match a cleaner by email or phone."],
        missing: ["A Jobber user isn't always a cleaner: some are office staff or owners."],
        records: unlinked.slice(0, 10).map((u) => ({ kind: "user" as const, jobberId: u.jobberId, label: u.name ?? "Team member" })),
        next: { words: "Confirm or skip each match", href: "/app/settings/jobber?tab=review" },
        needs: "decision",
      });
    }
  }
  const upcoming = await visitsBetween(ctx, now, now + COVERAGE_DAYS * DAY, 1000);
  const soon = new Set(upcoming.map((v) => v.parent.clientId).filter(Boolean));
  // An erased client's details are gone on purpose (convex/lib/trust/erase.ts), not missing.
  const unreachable = clients.filter((c) => soon.has(c.jobberId) && !c.email && !c.phone && !c.erasedAt);
  if (unreachable.length) {
    out.push({
      key: "contact_missing",
      kind: "contact_missing",
      agent: agents.includes("dispatch") ? "dispatch" : agents[0],
      headline: `${plural(unreachable.length, "client")} with visits coming up ${unreachable.length === 1 ? "has" : "have"} no phone or email in Jobber`,
      why: "Without a way to reach them, no one can confirm a time or tell them about a change.",
      evidence: [`${plural(unreachable.length, "client")} with a visit in the next ${COVERAGE_DAYS} days.`],
      missing: ["Their details may be kept somewhere other than Jobber."],
      records: unreachable.slice(0, 10).map((c) => ({ kind: "client" as const, jobberId: c.jobberId, label: c.name ?? "Client" })),
      next: { words: "Add a phone or email in Jobber; it comes over by itself" },
      needs: "information",
    });
  }
  return out;
}

/** Every finding the records support right now, for the agents the Owner turned on. */
export async function findingsFor(ctx: Records, agents: JobberAgent[], timezone: string, now: number): Promise<Draft[]> {
  const out: Draft[] = [];
  if (agents.includes("sales")) out.push(...(await sales(ctx, now)));
  if (agents.includes("dispatch")) out.push(...(await dispatch(ctx, now, timezone)));
  if (agents.includes("retention")) out.push(...(await retention(ctx, now, timezone)));
  if (agents.includes("care")) out.push(...(await care(ctx, timezone)));
  out.push(...(await gaps(ctx, now, agents)));
  return out;
}
