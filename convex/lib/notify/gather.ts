/**
 * Fewer emails, nothing lost (docs/email/00-architecture.md §5, "Gathered notices"). Two kinds of notice come many
 * at a time, one for each text an agent writes, so they are gathered instead of sent one by one:
 *
 *  - Decisions (approval_needed, approval_expiring). The first goes at once. Any that follow within GATHER_MS wait and go
 *    together in one email that lists everything still undecided then. An urgent one, or one that would be left too
 *    little time, never waits: it goes at once, alone.
 *  - What agents did on their own (agent_acted, a closed Retention case, Recruiter's applicant counts). Nobody has to
 *    act, so each person gets one recap a day, late in the company's afternoon.
 *
 * Everything is still in the app the moment it happens. Urgent requests, escalations and replies that need a person are
 * never gathered: they keep their own notices.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { localParts } from "../availability";
import { quietUntil } from "../messaging/policy";
import { addLocalDays, atLocalMinute, startOfLocalDay } from "../time";
import { NIGHT, type NoticeEvent, type NoticeFacts } from "./catalog";

const HOUR = 3_600_000;

/** After an email about waiting decisions, the next one waits this long and brings everything that came meanwhile. */
export const GATHER_MS = 4 * HOUR;
/** A decision the next email would reach with less than this left to decide doesn't wait for it: it goes at once, alone. */
export const TIME_TO_DECIDE_MS = 2 * HOUR;
/** When the daily recap goes, on the company's clock: 5:30 PM. */
export const RECAP_MINUTE = 17 * 60 + 30;
/** The most pieces of work one recap keeps; the rest are counted. */
export const RECAP_ITEMS = 100;

export type NoticeItem = { event: NoticeEvent; ref?: string; key?: string; facts?: NoticeFacts };

/** Whether this notice is one of the things agents did that go in the daily recap. */
export function inRecap(input: Pick<NoticeItem, "event" | "facts">): boolean {
  return input.event === "agent_acted" || input.event === "retention_outcome" || (input.event === "recruiter_activity" && input.facts?.kind === "summary");
}

/** The decision's deadline when it may be gathered with others, or null: one marked urgent, or that can't be read, keeps its own email. */
export async function gathers(ctx: MutationCtx, input: Pick<NoticeItem, "event" | "ref">): Promise<{ decideBy: number } | null> {
  if (input.event !== "approval_needed" && input.event !== "approval_expiring") return null;
  const id = input.ref ? ctx.db.normalizeId("approvals", input.ref) : null;
  const approval = id ? await ctx.db.get(id) : null;
  if (!approval) return null;
  if (input.event === "approval_needed" && approval.proposal?.kind === "agent_runtime" && approval.proposal.urgent) return null;
  return { decideBy: approval.decideBy };
}

/**
 * Where a decision goes: into an email already planned and not yet sent ("joined"), into a new one at `at` (null: now),
 * or by itself now, because waiting for the next email would leave too little time to decide ("alone"). A reminder never
 * waits out the time between emails, only the night.
 */
export async function gatherAt(ctx: MutationCtx, input: { companyId: Id<"companies">; memberId: Id<"members">; event: NoticeEvent; decideBy: number; now: number; timezone: string }): Promise<"joined" | "alone" | { at: number | null }> {
  const { now } = input;
  const recent = (
    await ctx.db
      .query("messages")
      .withIndex("by_company_member", (q) => q.eq("companyId", input.companyId).eq("memberId", input.memberId).gt("queuedAt", now - 24 * HOUR))
      .order("desc")
      .take(100)
  ).filter((row) => row.notice?.event === input.event && row.notice.gathered);
  const last = Math.max(0, ...recent.filter((row) => row.status === "sending" || row.status === "sent" || row.status === "delivered").map((row) => row.sentAt ?? row.attemptedAt ?? row.queuedAt));
  const next = input.event === "approval_needed" ? Math.max(now, last + GATHER_MS) : now;
  const at = quietUntil(next, input.timezone, NIGHT) ?? next;
  if (input.event === "approval_needed" && next > now && at > input.decideBy - TIME_TO_DECIDE_MS) return "alone";
  if (recent.some((row) => row.status === "held" || row.status === "queued")) return "joined";
  return { at: at > now ? at : null };
}

/** The same piece of work however far it got, so its later stage replaces the earlier one. */
function workOf(item: NoticeItem): string {
  return item.event === "agent_acted" ? `${item.event}:${item.ref}:${item.facts?.agent}:${item.facts?.action}` : `${item.event}:${item.ref}:${item.key}`;
}
const sameItem = (a: NoticeItem, b: NoticeItem) => workOf(a) === workOf(b) && a.key === b.key;

export function recapKey(day: string, memberId: Id<"members">): string {
  return `notice:recap:${day}:${memberId}`;
}

async function recapOf(ctx: MutationCtx, companyId: Id<"companies">, dayStart: number, timezone: string, memberId: Id<"members">) {
  const key = recapKey(localParts(dayStart, timezone).day, memberId);
  const row = await ctx.db
    .query("messages")
    .withIndex("by_company_dedupe", (q) => q.eq("companyId", companyId).eq("dedupeKey", key))
    .first();
  return { key, row };
}

/** Whether more can still be added: it hasn't started going, or it is only kept because email isn't connected. */
const open = (row: Doc<"messages">) => row.status === "held" || (row.status === "not_sent" && row.attempts === 0 && row.problem === NO_EMAIL);
export const NO_EMAIL = "Email is not connected.";

/** Adds a piece of work to the recap this person gets next, or says a new recap is needed, and when. */
export async function joinRecap(ctx: MutationCtx, input: { companyId: Id<"companies">; memberId: Id<"members">; item: NoticeItem; now: number; timezone: string }): Promise<{ joined: "added" | "duplicate"; messageId: Id<"messages"> } | { key: string; at: number }> {
  const { item, now, timezone } = input;
  const today = startOfLocalDay(now, timezone);
  const earlier = [await recapOf(ctx, input.companyId, addLocalDays(today, -1, timezone), timezone, input.memberId)];
  for (const dayStart of [today, addLocalDays(today, 1, timezone)]) {
    const at = atLocalMinute(dayStart, RECAP_MINUTE, timezone);
    const found = await recapOf(ctx, input.companyId, dayStart, timezone, input.memberId);
    // A retry that reports the same thing again after its recap went adds nothing to the next one.
    const told = [...earlier, found].find(({ row }) => row?.notice?.items?.some((kept) => sameItem(kept, item)))?.row;
    if (told) return { joined: "duplicate", messageId: told._id };
    if (!found.row && at > now) return { key: found.key, at };
    if (found.row && open(found.row)) {
      const notice = found.row.notice!;
      const items = [...(notice.items ?? [])];
      const index = items.findIndex((kept) => workOf(kept) === workOf(item));
      if (index >= 0) items[index] = item;
      else if (items.length < RECAP_ITEMS) items.push(item);
      const more = (notice.more ?? 0) + (index < 0 && (notice.items ?? []).length >= RECAP_ITEMS ? 1 : 0);
      const first = items[0];
      await ctx.db.patch(found.row._id, { notice: { event: first.event, ...(first.ref ? { ref: first.ref } : {}), ...(first.facts ? { facts: first.facts } : {}), items, ...(more ? { more } : {}) } });
      return { joined: "added", messageId: found.row._id };
    }
    earlier.push(found);
  }
  // Tomorrow's can't have gone already; this is only reached if its row was settled early (an address that stopped working).
  return { joined: "duplicate", messageId: earlier[earlier.length - 1].row!._id };
}
