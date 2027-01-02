/**
 * What frames every one of Prospector's five views (docs/prospector/08-five-views.md): whether they are on, the counts on the tabs, the credits
 * left, and the one thing above the list that can't wait. The strip says one thing at a time: something that stopped or failed, then a
 * person who wrote back, then a bid about to close, then an approval, then the campaign to go on with.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { agentState } from "./access";
import { approvalCurrent, campaignPath, campaignsOf } from "./campaigns";
import { spendOf } from "./credits";
import { mailboxView, outreachMailboxOf } from "./mailbox";
import { closingSoon, listOpportunities } from "./opportunities";
import { isStopped, STOP_WORDS } from "./release";
import { settingsOf } from "./settings";
import { repliesPage } from "./workspace";

type Ctx = QueryCtx | MutationCtx;
const PATH = "/app/agents/prospector";

export type Strip = { tone: "stop" | "reply" | "bid" | "approval" | "resume"; title: string; words: string | null; press: string; href: string; /** What makes it this one, so putting it away doesn't put the next one away. */ key: string };

async function stripOf(ctx: QueryCtx, company: Doc<"companies">, settings: Doc<"prospectorSettings"> | null, waiting: { id: string; organizationId: Id<"prospectorOrganizations">; organization: string }[], now: number): Promise<Strip | null> {
  const campaigns = await campaignsOf(ctx, company._id);
  const live = campaigns.find((row) => row.status === "active" || row.status === "paused") ?? null;
  if (settings?.status === "active") {
    const state = agentState(company, settings);
    if (!state.ok && state.code === "paused") return { tone: "stop", key: "paused", title: "Prospector is paused", words: "Nothing is researched or sent.", press: "Agent Controls", href: "/app/settings/agents?agent=prospector" };
    if (isStopped("outreach", company._id) && live?.status === "active") return { tone: "stop", key: "stopped", title: "Outreach is stopped", words: STOP_WORDS.outreach, press: "See the campaign", href: campaignPath(live._id) };
    if (settings.outreachPauseReason && (settings.outreachPausedUntil ?? 0) > now) return { tone: "stop", key: `bounce:${settings.outreachPausedUntil}`, title: "New outreach is paused", words: settings.outreachPauseReason, press: "See why", href: `${PATH}?view=operations` };
    const mailbox = await outreachMailboxOf(ctx, company._id);
    const box = mailboxView(mailbox);
    if (live?.status === "active" && !box.ok) return { tone: "stop", key: `mailbox:${box.state}`, title: "Emails are waiting", words: box.words, press: "Fix sending", href: "/app/settings/connected-apps" };
  }
  if (waiting.length) return { tone: "reply", key: `reply:${waiting[0]!.id}`, title: waiting.length === 1 ? `${waiting[0]!.organization} wrote back` : `${waiting.length} businesses wrote back`, words: null, press: "Read", href: waiting.length === 1 ? `${PATH}/conversations?account=${waiting[0]!.organizationId}` : `${PATH}/conversations` };
  const closing = (await closingSoon(ctx, company._id, now))[0];
  if (closing) return { tone: "bid", key: `bid:${closing.id}:${closing.deadlineAt}`, title: "A bid you follow closes soon", words: closing.title, press: "Open it", href: `${PATH}/opportunities?open=${closing.id}` };
  const approval = (await ctx.db.query("approvals").withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", "pending").gt("decideBy", now)).take(100)).find((row) => row.action.startsWith("prospector."));
  if (approval) return { tone: "approval", key: `approval:${approval._id}`, title: approval.summary, words: "Nothing goes until it is decided.", press: "Review", href: `/app/approvals?open=approval:${approval._id}` };
  if (live?.status === "paused") return { tone: "resume", key: `paused:${live._id}:${live.version}`, title: `“${live.name}” is paused`, words: live.pausedReason ?? null, press: approvalCurrent(live) ? "Resume it" : "Review it", href: campaignPath(live._id) };
  const draft = campaigns.find((row) => row.status === "draft");
  if (!live && draft) return { tone: "resume", key: `draft:${draft._id}`, title: `Finish “${draft.name}”`, words: null, press: "Go on", href: campaignPath(draft._id) };
  return null;
}

/** `whole`: this person sees the whole company, so also what it has left to spend. */
export async function shellOf(ctx: QueryCtx, company: Doc<"companies">, now: number, whole: boolean) {
  const settings = await settingsOf(ctx, company._id);
  const replies = await repliesPage(ctx, company._id, { limit: 20 });
  const rows = replies.started ? replies.rows : [];
  const waiting = rows.filter((row) => row.unread || row.waitingForYou || row.needsReview);
  const spend = settings && whole ? await spendOf(ctx, company, settings.limits.monthlyCreditCap, now) : null;
  const opportunities = await listOpportunities(ctx, company, {}, now);
  return {
    started: settings !== null,
    status: settings?.status ?? ("not_started" as const),
    counts: { opportunities: opportunities.counts.all, replies: waiting.length },
    credits: spend ? { remaining: spend.remaining, used: spend.used, held: spend.reserved, cap: spend.cap, wallet: spend.wallet } : null,
    strip: await stripOf(ctx, company, settings, waiting, now),
  };
}

/** Campaigns as a list: where each stands, how far along it is, what stops it and the one next step. Counts from its own threads. */
export async function campaignRows(ctx: Ctx, companyId: Id<"companies">, now: number) {
  const out = [];
  for (const row of await campaignsOf(ctx, companyId, 200)) {
    const [selected, enrolled, threads] = await Promise.all([
      ctx.db.query("prospectorEnrollments").withIndex("by_campaign_state", (q) => q.eq("campaignId", row._id).eq("state", "selected")).take(501),
      ctx.db.query("prospectorEnrollments").withIndex("by_campaign_state", (q) => q.eq("campaignId", row._id).eq("state", "enrolled")).take(501),
      ctx.db.query("prospectorSequences").withIndex("by_campaign_state", (q) => q.eq("campaignId", row._id)).take(501),
    ]);
    const wrote = threads.filter((thread) => thread.state === "answering" || ["replied", "handed_off", "declined", "opted_out"].includes(thread.stopReason ?? ""));
    const due = threads.filter((thread) => thread.state === "scheduled" && thread.nextSendAt !== undefined).map((thread) => thread.nextSendAt!);
    const unsure = threads.filter((thread) => thread.stopReason === "unconfirmed" || thread.stopReason === "failed").length;
    const chosen = selected.length + enrolled.length;
    const current = approvalCurrent(row);
    const standing = row.status === "draft" ? (chosen > 0 && row.firstOrganizationId ? ("awaiting_review" as const) : ("draft" as const)) : row.status === "active" ? ("running" as const) : row.status === "paused" ? (current ? ("paused" as const) : ("awaiting_review" as const)) : ("archived" as const);
    out.push({ id: row._id, name: row.name, standing, chosen, emailed: threads.filter((thread) => thread.sent > 0).length, wrote: wrote.length, unsure, nextSendAt: row.status === "active" && due.length ? Math.max(now, Math.min(...due)) : null, why: row.pausedReason ?? null, version: row.version, updatedAt: row.updatedAt, href: campaignPath(row._id), capped: threads.length > 500 });
  }
  return out;
}
