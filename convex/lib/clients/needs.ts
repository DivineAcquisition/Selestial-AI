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
import type { ClientView } from "./schema";

const DAY = 24 * 60 * 60 * 1000;
/** A visit this close needs a person to know it is short, whoever is looking for a cleaner. */
const SOON = 2 * DAY;
const AHEAD = 14 * DAY;
const MOST = 500;

export type NeedKind = "crew" | "approval" | "decision" | "person" | "deal" | "setup";
export type Need = { kind: NeedKind; text: string; at: number; ref: { kind: "job" | "task" | "approval"; id: string } | null };

const ORDER: Record<NeedKind, number> = { crew: 0, approval: 1, decision: 2, person: 3, deal: 4, setup: 5 };
const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
/** Two that are just as pressing always come in the same order, however the lookups finish, so a list never shuffles. */
const before = (a: Need, b: Need) => ORDER[a.kind] - ORDER[b.kind] || a.at - b.at || byText(a.ref?.id ?? "", b.ref?.id ?? "");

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

/**
 * The most pressing need of each client, by client. Read from visits, tasks, approvals, deals and the directory, capped.
 * What does not depend on something else is asked for together: one lookup after another took seconds for a big company.
 */
export async function companyNeeds(ctx: QueryCtx, company: Doc<"companies">, manager: boolean): Promise<Map<Id<"customers">, Need>> {
  const companyId = company._id;
  const now = Date.now();
  const found = new Map<Id<"customers">, Need>();
  const add = (id: Id<"customers"> | null | undefined, need: Need) => {
    if (!id) return;
    const has = found.get(id);
    if (!has || before(need, has) < 0) found.set(id, need);
  };
  const known = new Map<string, Promise<Id<"customers"> | null>>();
  const clientOf = (about: Doc<"tasks">["about"] | Doc<"approvals">["about"]): Promise<Id<"customers"> | null> => {
    if (!about) return Promise.resolve(null);
    const kept = known.get(about.id);
    if (kept) return kept;
    const read = async () => {
      if (about.table === "customers") return about.id as Id<"customers">;
      if (about.table !== "properties" && about.table !== "jobs" && about.table !== "salesOpportunities") return null;
      const row = await ctx.db.get(about.id as Id<"properties"> | Id<"jobs"> | Id<"salesOpportunities">);
      return row && row.companyId === companyId ? (row.customerId ?? null) : null;
    };
    const id = read();
    known.set(about.id, id);
    return id;
  };

  const crews = async () => {
    const upcoming = await ctx.db
      .query("jobs")
      .withIndex("by_company_status_start", (q) => q.eq("companyId", companyId).eq("status", "scheduled").gte("startsAt", now).lt("startsAt", now + AHEAD))
      .take(MOST);
    await Promise.all(
      upcoming.map(async (job) => {
        const crew = staffing(
          job,
          await ctx.db
            .query("assignments")
            .withIndex("by_company_job", (q) => q.eq("companyId", companyId).eq("jobId", job._id))
            .take(30),
        );
        if (crew.open === 0) return;
        if (job.startsAt - now > SOON) {
          const cover = await liveTaskByKey(ctx, companyId, coverKey(job._id));
          if (cover && !waitsOnPerson(cover, company, now)) return;
        }
        add(job.customerId, { kind: "crew", text: shortWords(crew), at: job.startsAt, ref: { kind: "job", id: job._id } });
      }),
    );
  };

  const approvals = async () => {
    if (!manager) return;
    const rows = await ctx.db
      .query("approvals")
      .withIndex("by_company_status_decideBy", (q) => q.eq("companyId", companyId).eq("status", "pending"))
      .take(MOST);
    await Promise.all(
      rows.map(async (row) => {
        const about = row.about ?? (row.taskId ? (await ctx.db.get(row.taskId))?.about : undefined);
        add(await clientOf(about), { kind: "approval", text: "Waiting for your yes", at: row.decideBy, ref: { kind: "approval", id: row._id } });
      }),
    );
  };

  const work = async (status: "needs_decision" | "open" | "waiting") => {
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_company_status_due", (q) => q.eq("companyId", companyId).eq("status", status))
      .take(MOST);
    await Promise.all(
      tasks.map(async (task) => {
        // Finding a crew is counted by its visit, above.
        if (task.key?.startsWith("dispatch.cover:")) return;
        const waits = waitsOnPerson(task, company, now);
        if (waits) add(await clientOf(task.about), { kind: waits, text: task.title, at: task.dueAt, ref: { kind: "task", id: task._id } });
      }),
    );
  };

  const sales = async (stage: "new" | "qualifying" | "quoting") => {
    const deals = await ctx.db
      .query("salesOpportunities")
      .withIndex("by_company_stage", (q) => q.eq("companyId", companyId).eq("stage", stage))
      .take(MOST);
    for (const deal of deals) if (deal.customerId && deal.nextActionAt !== undefined && deal.nextActionAt < now) add(deal.customerId, { kind: "deal", text: deal.nextAction?.trim() || "Waiting on a follow-up", at: deal.nextActionAt, ref: null });
  };

  const setup = async () => {
    const rows = await ctx.db
      .query("clientViews")
      .withIndex("by_company_view_setup", (q) => q.eq("companyId", companyId).eq("view", "all").eq("needsSetup", true))
      .take(MOST);
    // Whether it is the address that is missing is said once the client's own row is read (clients.needYou).
    for (const row of rows) add(row.customerId, { kind: "setup", text: "Nothing set up yet", at: row.createdAt, ref: null });
  };

  await Promise.all([crews(), approvals(), work("needs_decision"), work("open"), work("waiting"), sales("new"), sales("qualifying"), sales("quoting"), setup()]);
  return found;
}

/** The clients who need someone, most pressing first, in one view of the directory. "all" here takes in people who aren't clients yet. */
export async function needRows(ctx: QueryCtx, company: Doc<"companies">, manager: boolean, view: ClientView) {
  const needs = [...(await companyNeeds(ctx, company, manager)).entries()].sort((a, b) => before(a[1], b[1]) || byText(a[0], b[0]));
  const rows = await Promise.all(
    needs.map(async ([customerId, need]) => {
      const views = await ctx.db
        .query("clientViews")
        .withIndex("by_company_customer", (q) => q.eq("companyId", company._id).eq("customerId", customerId))
        .take(12);
      const row = view === "all" ? views.find((v) => v.view === "all" || v.view === "prospects") : views.find((v) => v.view === view);
      // A client put away or no longer served needs nobody here; their own page still shows what is open.
      return row && row.relationship !== "former" ? [{ row, need }] : [];
    }),
  );
  return rows.flat();
}
