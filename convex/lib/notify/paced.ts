/**
 * Fewer emails about agents' work. A proposal or an "Act and notify me" report is not worth an email of its own each
 * time: the first goes at once, and what follows within the gap goes together in the next one. Every item is in the
 * app the moment it happens; only the email waits.
 *
 * Pressing proposals never wait: work happening soon, a short deadline, or a price, refund or hiring decision that is
 * read on its own.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { needsOneByOne } from "../approvalReasons";
import type { NoticeEvent, NoticeFacts } from "./catalog";
import { noticeKey, notifyMembers, recipientsFor, type NoticeInput } from "./route";

const HOUR = 3_600_000;
/** The least time between two grouped emails of one kind to one person. */
export const NOTICE_GAP = 4 * HOUR;
/** A proposal with less time than this to decide is told at once. */
const PRESSING_WITHIN = 4 * HOUR;
/** The most reports one grouped email keeps. */
const MAX_REPORTS = 50;

export function isPressing(approval: Pick<Doc<"approvals">, "proposal" | "action" | "decideBy" | "createdAt">): boolean {
  if (approval.proposal?.kind === "agent_runtime" && approval.proposal.urgent) return true;
  return needsOneByOne(approval) || approval.decideBy - approval.createdAt <= PRESSING_WITHIN;
}

/** This person's newest grouped notices of one kind: the one still to go, and when the last one went. */
export async function groupedNotices(ctx: MutationCtx, companyId: Id<"companies">, memberId: Id<"members">, event: NoticeEvent, except?: Id<"messages">) {
  const recent = await ctx.db
    .query("messages")
    .withIndex("by_company_member", (q) => q.eq("companyId", companyId).eq("memberId", memberId))
    .order("desc")
    .take(200);
  const grouped = recent.filter((m) => m._id !== except && m.notice?.event === event && m.notice.facts?.grouped === true);
  const waiting = grouped.find((m) => m.status === "queued" || m.status === "held") ?? null;
  const went = grouped.filter((m) => m.attemptedAt !== undefined && m.status !== "not_sent" && m._id !== waiting?._id);
  return { waiting, lastAt: went.length ? Math.max(...went.map((m) => m.attemptedAt!)) : null };
}

export type Report = { agent: string; action: string | null; kind: string | null; key: string };

export function reportsOf(facts: NoticeFacts | undefined): Report[] {
  if (typeof facts?.reports !== "string") return [];
  try {
    return JSON.parse(facts.reports) as Report[];
  } catch {
    return [];
  }
}

/**
 * Plans a grouped notice for each person it reaches: now, or once the gap since their last one has passed. While one is
 * waiting nothing more is planned: a proposal is read from the queue when it goes, and a report is added to its list.
 */
export async function notifyGrouped(ctx: MutationCtx, input: NoticeInput & { event: "approval_needed" | "agent_acted" }): Promise<void> {
  const now = input.now ?? Date.now();
  for (const member of await recipientsFor(ctx, input)) {
    const { waiting, lastAt } = await groupedNotices(ctx, input.companyId, member._id, input.event);
    const key = noticeKey(input, member._id);
    const report: Report = { agent: String(input.facts?.agent ?? ""), action: typeof input.facts?.action === "string" ? input.facts.action : null, kind: typeof input.facts?.kind === "string" ? input.facts.kind : null, key };
    if (waiting?.notice) {
      if (input.event === "agent_acted") {
        const reports = reportsOf(waiting.notice.facts);
        const told = await ctx.db
          .query("messages")
          .withIndex("by_company_dedupe", (q) => q.eq("companyId", input.companyId).eq("dedupeKey", key))
          .first();
        // Kept in full up to the cap, and counted past it, so the email never says fewer than happened.
        if (!told && !reports.some((r) => r.key === key)) {
          const count = (typeof waiting.notice.facts?.count === "number" ? waiting.notice.facts.count : reports.length) + 1;
          await ctx.db.patch(waiting._id, { notice: { ...waiting.notice, facts: { ...waiting.notice.facts, count, reports: JSON.stringify([...reports, report].slice(0, MAX_REPORTS)) } } });
        }
      }
      continue;
    }
    const facts: NoticeFacts = { ...input.facts, grouped: true, ...(input.event === "agent_acted" ? { count: 1, reports: JSON.stringify([report]) } : {}) };
    await notifyMembers(ctx, { ...input, facts, only: [member._id], also: undefined, ...(lastAt !== null && lastAt + NOTICE_GAP > now ? { notBefore: lastAt + NOTICE_GAP } : {}) });
  }
}
