/**
 * What a visit's client and crew know, for the visit's own screen (Dispatch › Live Jobs): the next message planned, the last
 * one known to have reached the client, what is in the way, who has it, and what became of each notice, person by person.
 *
 * It says what is known and no more. Handed to a provider is not delivered, and nobody is called told because a visit was
 * changed. No address, number, link or amount of pay is in it.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { normalAddress } from "../compliance/recipients";
import { withoutLinks, type Said, type SaidState } from "../field/history";
import { RULES, type NoticeAudience, type NoticeChannel, type RuleKey } from "./catalog";
import { nextReminder } from "./dayOf";
import type { ObligationState } from "./schema";
import { noticeSettingsOf, stateOf } from "./settings";
import { LINK } from "./words";

export type VisitNotice = {
  id: Id<"noticeObligations">;
  rule: RuleKey;
  label: string;
  audience: NoticeAudience;
  name: string;
  state: ObligationState;
  /** Why it is in this state. */
  why: string | null;
  at: number;
  /** Who has it, when it isn't this. */
  owner: string | null;
  /** A person said they told them. */
  told: { by: string; at: number; note: string | null } | null;
  /** The words waiting for approval, with when somebody else is asked. */
  draft: { channel: NoticeChannel; subject: string | null; body: string; dueAt: number } | null;
  attempts: { channel: NoticeChannel; state: SaidState; why: string | null; at: number }[];
  /** Kept so a decision is about the words on the screen, and nothing newer. */
  seen: number;
  taskId: Id<"tasks"> | null;
  can: { approve: boolean; tell: boolean; retry: boolean };
};

export type VisitNotices = {
  running: "off" | "preview" | "on";
  paused: boolean;
  next: { label: string; at: number; owner: string | null } | null;
  lastConfirmed: { label: string; at: number; how: "delivered" | "told"; by: string | null } | null;
  blocker: { id: Id<"noticeObligations">; words: string } | null;
  /** Whose move it is, and by when, while something is in the way. */
  responsible: { who: string; dueAt: number | null; taskId: Id<"tasks"> | null } | null;
  rows: VisitNotice[];
  /** The newest message to each cleaner on the visit, so a crew that only partly knows is seen as that. */
  crew: { assignmentId: Id<"assignments">; name: string; what: string | null; state: SaidState | null; why: string | null; at: number | null }[];
  /** Where the client's own conversation is, when there is one this person may open. */
  conversation: Id<"smsConversations"> | null;
};

const SAID: Record<Doc<"messages">["status"], SaidState> = { queued: "planned", sending: "planned", held: "waiting", sent: "sent", delivered: "delivered", not_sent: "not_sent", failed: "failed", unconfirmed: "unknown" };
/** To-dos belong to a queue, not to one person. */
const QUEUE: Record<string, string> = { customer_care: "Whoever works Customer Care’s to-dos", quality: "Whoever works Quality’s to-dos", finance: "Whoever works Revenue’s to-dos" };
const NEEDS: readonly ObligationState[] = ["awaiting_approval", "blocked", "failed", "unknown"];

export async function visitNotices(ctx: QueryCtx, company: Doc<"companies">, job: Doc<"jobs">, customer: Doc<"customers"> | null, crew: { assignmentId: Id<"assignments">; name: string }[], said: Said[], now: number): Promise<VisitNotices> {
  const settings = await noticeSettingsOf(ctx, company._id);
  const found = await ctx.db
    .query("noticeObligations")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id))
    .order("desc")
    .take(60);
  const people = new Map<string, string>();
  const nameOf = async (id: Id<"cleaners"> | Id<"members">, fallback: string) => {
    if (!people.has(id)) people.set(id, (await ctx.db.get(id))?.name ?? fallback);
    return people.get(id)!;
  };
  const rows: VisitNotice[] = [];
  // Nothing that was only previewed, or that something newer replaced, needs anyone here.
  for (const row of found.filter((one) => one.state !== "preview" && one.state !== "superseded").slice(0, 25)) {
    const attempts = await ctx.db
      .query("messages")
      .withIndex("by_obligation", (q) => q.eq("obligationId", row._id))
      .take(10);
    const sms = Boolean(row.draft?.words.sms) && RULES[row.rule].channels.includes("sms");
    const chosen = row.state === "blocked" && row.code === "not_chosen";
    rows.push({
      id: row._id,
      rule: row.rule,
      label: RULES[row.rule].label,
      audience: row.audience,
      name: row.cleanerId ? await nameOf(row.cleanerId, "A cleaner") : (customer?.name ?? "The client"),
      state: row.state,
      why: row.why ?? null,
      at: row.updatedAt,
      owner: row.owner.kind === "care" || row.owner.kind === "workflow" ? (row.owner.name ?? null) : null,
      told: row.override ? { by: await nameOf(row.override.by, "Someone"), at: row.override.at, note: row.override.note ?? null } : null,
      draft: row.state === "awaiting_approval" && row.draft ? { channel: sms ? "sms" : "email", subject: sms ? null : row.draft.words.subject || null, body: (sms ? row.draft.words.sms : row.draft.words.email).replaceAll(LINK, "[their private link]"), dueAt: row.draft.dueAt } : null,
      attempts: attempts.sort((a, b) => a.queuedAt - b.queuedAt).map((one) => ({ channel: one.channel ?? "sms", state: SAID[one.status], why: one.status === "sent" || one.status === "delivered" || one.status === "queued" ? null : one.problem ? withoutLinks(one.problem) : null, at: one.deliveredAt ?? one.sentAt ?? one.queuedAt })),
      seen: row.updatedAt,
      taskId: row.taskId ?? null,
      can: { approve: row.state === "awaiting_approval", tell: row.state === "awaiting_approval" || row.state === "failed" || row.state === "unknown" || row.state === "blocked" || (row.state === "pending" && row.why !== undefined), retry: !chosen && (row.state === "failed" || row.state === "blocked") },
    });
  }

  const mine = rows.filter((row) => row.audience === "customer");
  type Known = NonNullable<VisitNotices["lastConfirmed"]>;
  const known = [
    ...mine.flatMap((row): Known[] => (row.told ? [{ label: row.label, at: row.told.at, how: "told", by: row.told.by }] : [])),
    // Every message known to have arrived, a notice's and anyone else's alike.
    ...said.filter((row) => row.to === "customer" && row.state === "delivered").map((row): Known => ({ label: row.what, at: row.at, how: "delivered", by: null })),
  ].sort((a, b) => b.at - a.at)[0];
  // The newest thing that stands between the client and the truth about their visit, and who has it.
  const open = job.status === "scheduled" || job.status === "in_progress" || job.status === "cancelled" ? mine.find((row) => NEEDS.includes(row.state) && row.rule !== "visit_summary") : undefined;
  const task = open?.taskId ? await ctx.db.get(open.taskId) : null;
  const live = task && task.status !== "done" && task.status !== "cancelled" ? task : null;

  const reminder = await nextReminder(ctx, company, job, now);
  const waiting = mine.filter((row) => row.state === "pending" && !row.owner)[0];
  const address = customer?.phone ? normalAddress("sms", customer.phone) : null;
  const conversation = address
    ? await ctx.db
        .query("smsConversations")
        .withIndex("by_company_address", (q) => q.eq("companyId", company._id).eq("address", address))
        .first()
    : null;
  return {
    running: stateOf(settings),
    paused: settings?.paused !== undefined,
    next: waiting ? { label: waiting.label, at: waiting.at, owner: null } : reminder ? { label: RULES[reminder.key].label, at: reminder.at, owner: reminder.owner } : null,
    lastConfirmed: known ?? null,
    blocker: open ? { id: open.id, words: open.state === "awaiting_approval" ? `${open.label}: the words are waiting for approval.` : open.state === "unknown" ? `${open.label}: nobody knows whether it went.` : open.why === null ? `${open.label} did not go.` : `${open.label}: ${open.why}` } : null,
    responsible: open ? (open.draft ? { who: "An Owner or Manager", dueAt: open.draft.dueAt, taskId: live?._id ?? null } : live ? { who: QUEUE[live.handoffTo ?? ""] ?? "The office", dueAt: live.dueAt, taskId: live._id } : { who: "Nobody yet", dueAt: null, taskId: null }) : null,
    rows,
    crew: crew.map((member) => {
      const last = said.filter((row) => row.assignmentId === member.assignmentId).at(-1);
      return { ...member, what: last?.what ?? null, state: last?.state ?? null, why: last?.why ?? null, at: last?.at ?? null };
    }),
    conversation: conversation?._id ?? null,
  };
}
