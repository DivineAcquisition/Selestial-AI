/**
 * The facts a notice may state, worked out from the record: who it is to, when the visit is on its own building's clock,
 * and the private page a client can open. Nothing here is guessed; a value the record doesn't have isn't given.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { atSiteClock } from "../commercial/facilities";
import type { Actor } from "../events";
import { greetingName } from "../greeting";
import { publicIdentity } from "../messaging/identity";
import { careLinkState, issueCareLink } from "../retention/links";
import { retentionSettings } from "../retention/settings";
import type { Vars } from "./words";

type Ctx = QueryCtx | MutationCtx;
const MINUTE = 60_000;
const DAY = 86_400_000;

/** "9 AM", "9:30 AM". */
export function shortClock(at: number, timezone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at)).replace(":00", "").replace(/\u202f/g, " ");
}

/** "Thursday, January 14". */
export const longDay = (at: number, timezone: string): string => new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", month: "long", day: "numeric" }).format(new Date(at));
/** "Jan 14". */
export const shortDay = (at: number, timezone: string): string => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));

/** "between 9 and 11 AM", "between 11 AM and 1 PM", or "at 9 AM" for a visit with no window. */
export function windowWords(job: Pick<Doc<"jobs">, "startsAt" | "arrivalWindowMinutes">, timezone: string): string {
  const width = job.arrivalWindowMinutes ?? 0;
  const from = shortClock(job.startsAt, timezone);
  if (width <= 0) return `at ${from}`;
  const to = shortClock(job.startsAt + width * MINUTE, timezone);
  const [a, aHalf] = from.split(" ");
  return aHalf && to.endsWith(` ${aHalf}`) ? `between ${a} and ${to}` : `between ${from} and ${to}`;
}

export type Timed = Pick<Doc<"jobs">, "startsAt" | "arrivalWindowMinutes" | "propertyId">;

export async function whenOf(ctx: Ctx, company: Pick<Doc<"companies">, "timezone">, job: Timed): Promise<{ when: string; day: string; window: string; timezone: string; zone: string }> {
  const at = await atSiteClock(ctx, company, job);
  // The clock is named only where it isn't the company's own, so a client in another time zone is never told the wrong hour.
  const zone = at.zone ? ` ${at.zone}` : "";
  const window = `${windowWords(job, at.timezone)}${zone}`;
  const day = longDay(job.startsAt, at.timezone);
  return { when: `${day}, ${window}`, day, window, timezone: at.timezone, zone };
}

/** What the visit is for, as a thing a sentence can be about: "Deep clean", but "standard visit" where the record only says "standard". */
export function serviceOf(job: Pick<Doc<"jobs">, "serviceType" | "serviceSnapshot">): string {
  const name = (job.serviceSnapshot?.name ?? job.serviceType).trim() || "cleaning";
  return /(?:clean|cleaning|cleanup|clean-up|service|visit|turnover|wash|washing|care|maintenance|inspection|package|plan)s?$/i.test(name) ? name : `${name} visit`;
}

/** What every notice about a visit can say. Null when the business has no usable name to sign with. */
export async function visitVars(ctx: Ctx, company: Doc<"companies">, person: Pick<Doc<"customers">, "name"> | Pick<Doc<"cleaners">, "name">, job: Doc<"jobs">): Promise<(Vars & { first_name: string; company: string; service: string; when: string; day: string; window: string }) | null> {
  const identity = await publicIdentity(ctx, company);
  if (!identity.name) return null;
  const { when, day, window } = await whenOf(ctx, company, job);
  return { first_name: greetingName(person.name), company: identity.name, service: serviceOf(job), when, day, window };
}

/**
 * The client's own page for one visit (convex/retentionCare.ts visitPage): its time, what to do before it, a way to say how
 * to get in and to ask for a change. The visit's messages all carry the same link, so a later one never closes an earlier
 * one. It ends some days after the visit, or when a person revokes it.
 */
export async function visitPageLink(ctx: MutationCtx, company: Doc<"companies">, job: Doc<"jobs">, actor: Actor): Promise<Id<"retentionLinks">> {
  const now = Date.now();
  const days = Math.max(retentionSettings(company).linkDays, 3);
  const until = Math.max(job.startsAt, job.endsAt) + days * DAY;
  const known = (
    await ctx.db
      .query("retentionLinks")
      .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", job.customerId))
      .order("desc")
      .take(50)
  ).find((row) => row.purpose === "visit" && row.jobId === job._id && careLinkState(row, now) === "active");
  if (known) {
    // A visit moved later keeps its page open for as long after it.
    if (known.expiresAt < until) await ctx.db.patch(known._id, { expiresAt: until });
    return known._id;
  }
  const issued = await issueCareLink(ctx, { companyId: company._id, purpose: "visit", customerId: job.customerId, propertyId: job.propertyId, jobId: job._id, days, actor });
  if (until > issued.expiresAt) await ctx.db.patch(issued._id, { expiresAt: until });
  return issued._id;
}
