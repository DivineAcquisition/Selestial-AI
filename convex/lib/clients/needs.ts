/**
 * Which clients need a person now, and why, for the front of Clients ("4 need you").
 *
 * It counts only what is waiting on someone. Work an agent has in hand is not here, however open it is: it is under
 * "Being worked on" on the client's own page, and the directory's wider filters (companyAttention in signals.ts) still find it.
 *
 *  - crew: a visit in the next 14 days without its full crew, when it is two days away or less, or Dispatch is not working on it.
 *  - approval: something an agent asked an Owner or Manager to approve about the client. Only they are told.
 *  - decision: work an agent stopped to ask about.
 *  - person: work a person took or was handed, and work whose day has passed.
 *  - deal: a deal in Sales whose next step is past due.
 *  - setup: an active client with no address, or with no plan and no visit yet, or a plan that was never started.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { AGENT_PROFILES } from "../departments";
import { staffing } from "../dispatch/crew";
import { coverKey } from "../dispatch/workflow";
import { liveTaskByKey } from "../taskState";
import { propertiesOf } from "./directory";
import type { ClientView } from "./schema";

const DAY = 24 * 60 * 60 * 1000;
/** A visit this close needs a person to know it is short, whoever is looking for a cleaner. */
const SOON = 2 * DAY;
const AHEAD = 14 * DAY;
const MOST = 500;

export type NeedKind = "crew" | "approval" | "decision" | "person" | "deal" | "setup";
export type Need = { kind: NeedKind; text: string; at: number; ref: { kind: "job" | "task" | "approval"; id: string } | null };

const ORDER: Record<NeedKind, number> = { crew: 0, approval: 1, decision: 2, person: 3, deal: 4, setup: 5 };
const before = (a: Need, b: Need) => ORDER[a.kind] - ORDER[b.kind] || a.at - b.at;

const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];
/** "One cleaner short", or "No cleaner yet" when nobody has said yes. */
export function shortWords(crew: { accepted: number; open: number }): string {
  if (crew.accepted === 0) return "No cleaner yet";
  return `${NUMBERS[crew.open] ?? crew.open} cleaner${crew.open === 1 ? "" : "s"} short`;
}

/** Whether a person, not an agent, holds this work now: taken, handed over, asked about, stopped, or past its day. */
export function waitsOnPerson(task: Doc<"tasks">, company: Doc<"companies">, now: number): "decision" | "person" | null {
  if (task.status === "needs_decision") return "decision";
  if (task.status !== "open" && task.status !== "waiting") return null;
  if (task.withPersonSince !== undefined || task.handoffTo !== undefined || !AGENT_PROFILES[task.agent].built || company.pausedAgents.includes(task.agent)) return "person";
  return task.dueAt < now ? "person" : null;
}

/** The most pressing need of each client, by client. Read from visits, tasks, approvals, deals and the directory, capped. */
export async function companyNeeds(ctx: QueryCtx, company: Doc<"companies">, manager: boolean): Promise<Map<Id<"customers">, Need>> {
  const companyId = company._id;
  const now = Date.now();
  const found = new Map<Id<"customers">, Need>();
  const add = (id: Id<"customers"> | null | undefined, need: Need) => {
    if (!id) return;
    const has = found.get(id);
    if (!has || before(need, has) < 0) found.set(id, need);
  };
  const known = new Map<string, Id<"customers"> | null>();
  const clientOf = async (about: Doc<"tasks">["about"] | Doc<"approvals">["about"]): Promise<Id<"customers"> | null> => {
    if (!about) return null;
    const kept = known.get(about.id);
    if (kept !== undefined) return kept;
    let id: Id<"customers"> | null = null;
    if (about.table === "customers") id = about.id as Id<"customers">;
    else if (about.table === "properties" || about.table === "jobs" || about.table === "salesOpportunities") {
      const row = await ctx.db.get(about.id as Id<"properties"> | Id<"jobs"> | Id<"salesOpportunities">);
      id = row && row.companyId === companyId ? (row.customerId ?? null) : null;
    }
    known.set(about.id, id);
    return id;
  };

  const upcoming = await ctx.db
    .query("jobs")
    .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gte("startsAt", now).lt("startsAt", now + AHEAD))
    .take(MOST);
  for (const job of upcoming) {
    if (found.get(job.customerId)?.kind === "crew") continue;
    const crew = staffing(
      job,
      await ctx.db
        .query("assignments")
        .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", job._id))
        .take(30),
    );
    if (crew.open === 0) continue;
    if (job.startsAt - now > SOON) {
      const cover = await liveTaskByKey(ctx, companyId, coverKey(job._id));
      if (cover && !waitsOnPerson(cover, company, now)) continue;
    }
    add(job.customerId, { kind: "crew", text: shortWords(crew), at: job.startsAt, ref: { kind: "job", id: job._id } });
  }

  if (manager) {
    const approvals = await ctx.db
      .query("approvals")
      .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", "pending"))
      .take(MOST);
    for (const row of approvals) {
      const about = row.about ?? (row.taskId ? (await ctx.db.get(row.taskId))?.about : undefined);
      add(await clientOf(about), { kind: "approval", text: "Waiting for your yes", at: row.decideBy, ref: { kind: "approval", id: row._id } });
    }
  }

  for (const status of ["needs_decision", "open", "waiting"] as const) {
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_company_status_due", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(MOST);
    for (const task of tasks) {
      // Finding a crew is counted by its visit, above.
      if (task.key?.startsWith("dispatch.cover:")) continue;
      const waits = waitsOnPerson(task, company, now);
      if (waits) add(await clientOf(task.about), { kind: waits, text: task.title, at: task.dueAt, ref: { kind: "task", id: task._id } });
    }
  }

  for (const stage of ["new", "qualifying", "quoting"] as const) {
    const deals = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage))
      .take(MOST);
    for (const deal of deals) if (deal.customerId && deal.nextActionAt !== undefined && deal.nextActionAt < now) add(deal.customerId, { kind: "deal", text: deal.nextAction?.trim() || "Waiting on a follow-up", at: deal.nextActionAt, ref: null });
  }

  const setup = await ctx.db
    .query("clientViews")
    .withIndex("by_company_view_name", (q) => q.eq("companyId", companyId).eq("view", "all"))
    .filter((q) => q.eq(q.field("needsSetup"), true))
    .take(MOST);
  for (const row of setup) if (!found.has(row.customerId)) add(row.customerId, { kind: "setup", text: (await propertiesOf(ctx, companyId, row.customerId)).length ? "Nothing set up yet" : "No address yet", at: row.createdAt, ref: null });
  return found;
}

/** The clients who need someone, most pressing first, in one view of the directory. "all" here takes in people who aren't clients yet. */
export async function needRows(ctx: QueryCtx, company: Doc<"companies">, manager: boolean, view: ClientView) {
  const needs = [...(await companyNeeds(ctx, company, manager)).entries()].sort((a, b) => before(a[1], b[1]));
  const rows: { row: Doc<"clientViews">; need: Need }[] = [];
  for (const [customerId, need] of needs) {
    const views = await ctx.db
      .query("clientViews")
      .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", customerId))
      .take(12);
    const row = view === "all" ? views.find((v) => v.view === "all" || v.view === "prospects") : views.find((v) => v.view === view);
    // A client put away or no longer served needs nobody here; their own page still shows what is open.
    if (row && row.relationship !== "former") rows.push({ row, need });
  }
  return rows;
}
