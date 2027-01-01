/**
 * What happened at one building lately, in short words: what agents did, what cleaners answered and what the office changed.
 * It is read from the events each of those already left, on the building's own clock. A kind of event with no words here is left out:
 * the full record is on the visit itself. It never says what anyone is paid, or what a cleaner wrote when they called out.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { AGENT_PROFILES } from "../departments";
import { jobAssignments } from "../dispatch/facts";
import { coverTasks } from "../dispatch/workflow";
import type { Agent } from "../statuses";
import { siteTimezone } from "./facilities";

type Ctx = QueryCtx | MutationCtx;
export type Happened = { id: Id<"events">; at: number; who: { kind: "agent" | "person" | "cleaner"; name: string; agent: Agent | null }; /** "asked Omar for Friday", said after the name. */ text: string; detail: string | null; jobId: Id<"jobs"> | null };

const DAY = 86_400_000;
const MOST = 60;
/** "Wednesday" for the days ahead, "Dec 9" for a day behind or further off, so one word never means two days. */
const dayWords = (at: number, now: number, timezone: string) => new Intl.DateTimeFormat("en-US", at > now - DAY / 2 && at < now + 6 * DAY ? { timeZone: timezone, weekday: "long" } : { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));
const listed = new Intl.ListFormat("en-US", { type: "conjunction" });
const together = (names: string[]) => listed.format(names).replace(/, and /, " and ");
const CHANGED: Record<string, string> = { details: "how the building runs", closures: "the closed days", team: "the crew" };

export async function buildingHistory(ctx: Ctx, company: Doc<"companies">, property: Doc<"properties">, jobs: Doc<"jobs">[], nameOf: (id: Id<"cleaners">) => Promise<string>, now: number): Promise<Happened[]> {
  const timezone = siteTimezone(property, company);
  const first = async (id: Id<"cleaners">) => (await nameOf(id)).trim().split(/\s+/)[0]!;
  const about = new Map<string, { job: Doc<"jobs">; cleanerId?: Id<"cleaners">; pick?: boolean }>();
  await Promise.all(
    jobs.map(async (job) => {
      about.set(job._id, { job });
      const [assignments, tasks] = await Promise.all([jobAssignments(ctx, job), coverTasks(ctx, job)]);
      for (const row of assignments) about.set(row._id, { job, cleanerId: row.cleanerId });
      const approvals = await Promise.all(
        tasks.map((task) =>
          ctx.db
            .query("approvals")
            .withIndex("by_company_task", (q) => q.eq("companyId", company._id).eq("taskId", task._id))
            .take(20),
        ),
      );
      for (const row of approvals.flat()) if (row.proposal?.kind === "offer_assignment") about.set(row._id, { job, cleanerId: row.proposal.cleanerId, pick: true });
    }),
  );
  const facility = await ctx.db
    .query("facilities")
    .withIndex("by_company_property", (q) => q.eq("companyId", company._id).eq("propertyId", property._id))
    .first();
  const subjects = [...about.keys(), ...(facility ? [facility._id as string] : [])];
  const events = (
    await Promise.all(
      subjects.map((id) =>
        ctx.db
          .query("events")
          .withIndex("by_company_subject_at", (q) => q.eq("companyId", company._id).eq("subjectId", id).lte("at", now))
          .order("desc")
          .take(12),
      ),
    )
  )
    .flat()
    .sort((a, b) => b.at - a.at || b._creationTime - a._creationTime);

  const members = new Map<string, string>();
  const actorOf = async (event: Doc<"events">): Promise<Happened["who"] | null> => {
    if (event.actor.kind === "agent") return { kind: "agent", name: AGENT_PROFILES[event.actor.agent].name, agent: event.actor.agent };
    if (event.actor.kind !== "member") return null;
    const id = event.actor.memberId;
    if (!members.has(id)) members.set(id, (await ctx.db.get(id))?.name ?? "Someone");
    return { kind: "person", name: members.get(id)!, agent: null };
  };

  const out: Happened[] = [];
  const asked = new Map<string, { row: Happened; names: string[] }>();
  for (const event of events) {
    if (out.length >= MOST) break;
    const [table, what] = [event.subject.table, event.type.split(".")[1]];
    const data = (event.data ?? {}) as Record<string, unknown>;
    const actor = await actorOf(event);
    const push = (who: Happened["who"] | null, text: string | null | undefined, detail: string | null = null, jobId: Id<"jobs"> | null = null) => {
      if (who && text) out.push({ id: event._id, at: event.at, who, text, detail, jobId });
    };
    if (table === "facilities") {
      const parts = String(data.changed ?? "").split(", ").filter((part) => part in CHANGED);
      if (event.type === "facility.updated" && parts.length) push(actor, `changed ${together(parts.map((part) => CHANGED[part]!))}`);
      else push(actor, { file_added: "added a floor plan", file_removed: "removed a floor plan" }[what!]);
      continue;
    }
    const found = about.get(event.subjectId);
    if (!found) continue;
    const { job, cleanerId } = found;
    const when = dayWords(job.startsAt, now, timezone);
    if (table === "jobs") {
      const issues = typeof data.issues === "number" ? data.issues : 0;
      if (event.type === "site_inspection.completed") push(actor, `checked ${when}'s visit`, issues ? `${issues} ${issues === 1 ? "issue" : "issues"}` : "Passed", job._id);
      else push(actor, { rescheduled: `moved the visit to ${when}`, cancelled: `cancelled ${when}'s visit`, completed: `closed ${when}'s visit` }[what!], null, job._id);
      continue;
    }
    if (!cleanerId) continue;
    const name = await first(cleanerId);
    const cleaner: Happened["who"] = { kind: "cleaner", name: await nameOf(cleanerId), agent: null };
    if (table === "approvals") {
      if (what === "requested") push(actor ?? { kind: "agent", name: AGENT_PROFILES.dispatch.name, agent: "dispatch" }, `picked ${name} for ${when}`, null, job._id);
      else push(actor, { approved: `said yes to ${name} for ${when}`, skipped: `passed on ${name} for ${when}`, changed: `chose another way than ${name} for ${when}` }[what!], null, job._id);
      continue;
    }
    if (table !== "assignments" || event.type.startsWith("dispatch.")) continue;
    if (what === "offered") {
      // Everyone asked for one shift at the same time is one thing that happened.
      const key = `${actor?.name}:${job._id}`;
      const last = asked.get(key);
      if (last && last.row.at - event.at < 2 * 60_000) {
        last.names.unshift(name);
        last.row.text = `asked ${together(last.names)} for ${when}`;
        continue;
      }
      push(actor, `asked ${name} for ${when}`, null, job._id);
      const row = out.at(-1);
      if (row?.id === event._id) asked.set(key, { row, names: [name] });
    }
    else if (what === "cancelled") {
      if (data.cause === "dropped") push(cleaner, `can't come ${when}`, null, job._id);
      else if (data.cause === "no_show") push(cleaner, `didn't come ${when}`, null, job._id);
      else if (data.cause === "released") push(actor, `took ${name} off ${when}`, null, job._id);
    } else
      push(
        cleaner,
        { accepted: `said yes to ${when}`, declined: `said no to ${when}`, expired: `didn't answer about ${when}`, checked_in: `arrived for ${when}'s visit`, delay_reported: `is running late for ${when}`, delay_recorded: `is running late for ${when}`, completion_submitted: `finished ${when}'s visit` }[what!],
        null,
        job._id,
      );
  }
  return out;
}
