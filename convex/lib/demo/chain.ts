/**
 * A demo booking's reschedule chain (convex/demoBookings.ts): a reschedule is a new booking that points back at
 * the one it replaced. Read-only helpers shared by the confirmation page, Meta's "Schedule" and Staff reports.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { sha256 } from "../agreements/hash";
import { isGhlUid } from "./ghl";
import { isIclosedUid } from "./iclosed";

const HOPS = 10;

export async function byUid(ctx: QueryCtx | MutationCtx, uid: string): Promise<Doc<"demoBookings"> | null> {
  return ctx.db
    .query("demoBookings")
    .withIndex("by_uid", (q) => q.eq("uid", uid))
    .unique();
}

/** A short, stable, non-reversible reference to a booking (letters and digits only). Shared with the browser. */
export function conversionRef(uid: string): string {
  return sha256(`selestial.booking-conversion.v1:${uid}`).slice(0, 24);
}

export function scheduleEventId(rootUid: string): string {
  return `schedule_${conversionRef(rootUid)}`;
}

/** Every booking of a reschedule chain, first one first, ending at `row`. */
export async function chainTo(ctx: QueryCtx | MutationCtx, row: Doc<"demoBookings">): Promise<Doc<"demoBookings">[]> {
  const chain = [row];
  let at = row;
  for (let hop = 0; at.rescheduledFrom && hop < HOPS; hop += 1) {
    const previous = await byUid(ctx, at.rescheduledFrom);
    if (!previous || chain.some((r) => r._id === previous._id)) break;
    chain.unshift(previous);
    at = previous;
  }
  return chain;
}

/** The booking a chain leads to now (reschedules followed forward). */
export async function currentOf(ctx: QueryCtx | MutationCtx, row: Doc<"demoBookings">): Promise<Doc<"demoBookings">> {
  let at = row;
  for (let hop = 0; at.rescheduledTo && hop < HOPS; hop += 1) {
    const next = await byUid(ctx, at.rescheduledTo);
    if (!next || next._id === at._id) break;
    at = next;
  }
  return at;
}

/** When the chain was first confirmed: the moment the appointment was booked, kept through reschedules. */
export function firstVerifiedAt(chain: Doc<"demoBookings">[]): number | undefined {
  const times = chain.map((r) => r.verifiedAt).filter((t): t is number => t !== undefined);
  return times.length ? Math.min(...times) : undefined;
}

/** The advertising choice for the chain: the newest one any of its bookings carried. */
export function chainConsent(chain: Doc<"demoBookings">[]): NonNullable<Doc<"demoBookings">["meta"]> | null {
  let best: NonNullable<Doc<"demoBookings">["meta"]> | null = null;
  for (const row of chain) {
    if (!row.meta) continue;
    if (!best || (row.meta.consentAt ?? 0) >= (best.consentAt ?? 0)) best = row.meta;
  }
  return best;
}

/** Which calendar took the booking. Cal.com rows from before the field existed have none. */
export function providerOf(row: Doc<"demoBookings">): "cal" | "ghl" | "iclosed" {
  return row.provider ?? (isGhlUid(row.uid) ? "ghl" : isIclosedUid(row.uid) ? "iclosed" : "cal");
}
