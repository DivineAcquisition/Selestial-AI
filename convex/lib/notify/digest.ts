/**
 * The weekly summary's numbers (convex/lib/email/templates/platform.ts › weeklyDigestEmail). Every figure
 * is a count or a sum read from the company's records for the week; nothing is estimated, written by a
 * model, or claimed that the records don't show. An empty week says so.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { dayOf } from "../email/templates/shared";
import { AGENT_PROFILES } from "../departments";
import { keptCents } from "../finance/invoiceState";

const DAY = 86_400_000;
const WEEK = 7 * DAY;

export async function weeklyDigestData(ctx: MutationCtx, company: Doc<"companies">, member: Doc<"members">, weekStart: number) {
  const weekEnd = weekStart + WEEK;
  const jobs = await ctx.db
    .query("jobs")
    .withIndex("by_company_start", (q) => q.eq("companyId", company._id).gte("startsAt", weekStart).lt("startsAt", weekEnd))
    .take(2000);
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_company_succeeded", (q) => q.eq("companyId", company._id).gte("succeededAt", weekStart).lt("succeededAt", weekEnd))
    .take(2000);
  const decided: Doc<"approvals">[] = [];
  for (const status of ["approved", "changed", "skipped"] as const) {
    const rows = await ctx.db
      .query("approvals")
      .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", status).gte("decideBy", weekStart - WEEK))
      .take(500);
    decided.push(...rows.filter((a) => a.decidedAt !== undefined && a.decidedAt >= weekStart && a.decidedAt < weekEnd));
  }
  const pending = await ctx.db
    .query("approvals")
    .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", company._id).eq("status", "pending"))
    .take(50);
  const applicants = await ctx.db
    .query("applicants")
    .withIndex("by_company_created", (q) => q.eq("companyId", company._id).gte("createdAt", weekStart).lt("createdAt", weekEnd))
    .take(500);
  const won = await ctx.db
    .query("salesOpportunities")
    .withIndex("by_company_stage", (q) => q.eq("companyId", company._id).eq("stage", "won").gte("updatedAt", weekStart).lt("updatedAt", weekEnd))
    .take(500);

  const highlevel = await highlevelWeek(ctx, company, weekStart, weekEnd);

  const role = member.role;
  // Approvals are decided by Owners and Managers; Office sees the count only.
  const waiting =
    role === "office"
      ? []
      : pending
          .sort((a, b) => a.decideBy - b.decideBy)
          .map((a) => ({ label: a.summary, detail: `${AGENT_PROFILES[a.agent].name} · decide by ${dayOf(a.decideBy, company.timezone).replace(/, \d{4}$/, "")}`, path: `/app/approvals?open=approval:${a._id}` }));

  return {
    weekStart,
    weekEnd: weekEnd - 1,
    visitsDone: jobs.filter((j) => j.status === "completed").length,
    visitsCancelled: jobs.filter((j) => j.status === "cancelled").length,
    paidCents: payments.filter((p) => p.status === "succeeded").reduce((sum, p) => sum + keptCents(p), 0),
    decisionsMade: decided.length,
    waiting,
    sections: [
      {
        heading: "Sales",
        summary: won.length ? `${won.length} ${won.length === 1 ? "customer" : "customers"} said yes this week.` : undefined,
        items: [],
        empty: "No new customers were won this week.",
      },
      {
        heading: "Hiring",
        summary: applicants.length ? `${applicants.length} new ${applicants.length === 1 ? "applicant" : "applicants"} this week.` : undefined,
        items: applicants.length ? [{ label: "Review applicants", path: "/app/agents/recruiter" }] : [],
        empty: "No new applicants this week.",
      },
      ...(highlevel ? [highlevel] : []),
    ],
  };
}

/** The most of a week's HighLevel messages read for the summary. */
const HIGHLEVEL_WEEK_ROWS = 5000;

/**
 * What came in through the company's HighLevel this week, counted from the messages Selestial read: what agents were
 * handed, what a person answered there, calls missed, and contacts waiting to be matched. Nothing when HighLevel isn't
 * turned on. History read at connection is context and isn't counted.
 */
async function highlevelWeek(ctx: MutationCtx, company: Doc<"companies">, weekStart: number, weekEnd: number) {
  const connections = await ctx.db
    .query("highlevelConnections")
    .withIndex("by_company", (q) => q.eq("companyId", company._id))
    .take(10);
  const connection = connections.find((row) => row.status !== "disconnected" && row.setup.activatedAt !== undefined);
  if (!connection) return null;
  const read = await ctx.db
    .query("highlevelMessages")
    .withIndex("by_company_occurred", (q) => q.eq("companyId", company._id).gte("occurredAt", weekStart).lt("occurredAt", weekEnd))
    .take(HIGHLEVEL_WEEK_ROWS);
  // A week busier than what is read: every count below is then the least it was, and says so.
  const floor = read.length === HIGHLEVEL_WEEK_ROWS ? " or more" : "";
  const rows = read.filter((row) => !row.historical);
  const incoming = rows.filter((row) => row.direction === "incoming");
  const handed = incoming.filter((row) => row.processing === "routed" && row.routedTo.length > 0).length;
  const sent = rows.filter((row) => row.direction === "outgoing" && row.origin === "selestial").length;
  const people = rows.filter((row) => row.direction === "outgoing" && row.origin === "highlevel_user" && row.channel !== "call").length;
  const missed = incoming.filter((row) => (row.channel === "call" || row.channel === "voicemail") && row.processing === "routed").length;
  const waiting = await ctx.db
    .query("highlevelContacts")
    .withIndex("by_company_state", (q) => q.eq("companyId", company._id).eq("state", "review"))
    .take(100);
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  const counted = (n: number, one: string, many: string) => `${n.toLocaleString("en-US")}${floor} ${n === 1 && !floor ? one : many}`;
  const lines = [
    incoming.length ? `${counted(incoming.length, "message or call", "messages and calls")} came in; agents were handed ${handed.toLocaleString("en-US")}${floor}.` : null,
    sent ? `Agents sent ${counted(sent, "reply", "replies")} through HighLevel.` : null,
    people ? `Your team answered ${counted(people, "time", "times")} in HighLevel.` : null,
    missed ? `${counted(missed, "missed call or voicemail", "missed calls or voicemails")} got a callback task.` : null,
  ].filter((line): line is string => line !== null);
  return {
    heading: "HighLevel",
    summary: lines.length ? lines.join(" ") : undefined,
    items: waiting.length ? [{ label: `${plural(waiting.length, "contact matches", "contacts match")}${waiting.length === 100 ? " or more" : ""} no one yet`, detail: "Their messages wait until you say who they are", path: "/app/settings/connected-apps/highlevel" }] : [],
    empty: "Nothing came in through HighLevel this week.",
  };
}

/** Monday 00:00 of the week before `now`, on the company's clock, as a timestamp. */
export function lastWeekStart(now: number, timezone: string): number {
  const local = new Date(new Date(now).toLocaleString("en-US", { timeZone: timezone }));
  const offset = now - local.getTime();
  const dayOfWeek = (local.getDay() + 6) % 7; // Monday 0
  const mondayLocal = new Date(local.getFullYear(), local.getMonth(), local.getDate() - dayOfWeek - 7, 0, 0, 0, 0);
  return mondayLocal.getTime() + offset;
}
