/**
 * Whether the visits ahead are ready to run, and what stands in the way of each that is not. It reads and counts; it
 * releases, offers and sends nothing. An imported visit stays held until the Owner releases it in Migration
 * (convex/migration.ts release): while held, Dispatch texts nobody about it, issues no link and decides no no-show.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { countBetween, jobsBetween } from "./dispatchViews";
import { companyQuery } from "./lib/builders";
import { companyFacts } from "./lib/cleaners/records";
import { staffing } from "./lib/dispatch/crew";
import { jobAssignments, standingProblem } from "./lib/dispatch/facts";
import { jobApprovals } from "./lib/dispatch/workflow";
import { checkSend, type PolicyCode } from "./lib/messaging/policy";
import { sendablePhone } from "./lib/messaging/provider";

const DAY = 86_400_000;
export const READINESS_DAYS = 14;

export const REASONS = {
  held_import: { label: "Imported visits you haven't released", fix: "Check them in Migration, then release the schedule when it is right.", href: "/app/migration" },
  no_cleaner: { label: "Visits with no cleaner", fix: "Offer them to a cleaner, or let Dispatch look.", href: "/app/agents/dispatch/dispatch-board" },
  short_crew: { label: "Visits short of a full crew", fix: "Fill the open places.", href: "/app/agents/dispatch/dispatch-board" },
  cleaner_not_ready: { label: "Accepted cleaners who aren't ready for work", fix: "Finish what each cleaner still needs, or give the visit to someone who is ready.", href: "/app/cleaners" },
  no_contact: { label: "Accepted cleaners Dispatch can't text", fix: "Add a working number, or get their agreement to work texts.", href: "/app/cleaners" },
  approval: { label: "Visits waiting on your approval", fix: "Decide them in Approvals.", href: "/app/approvals" },
} as const;
export type ReasonCode = keyof typeof REASONS;

/** Refusals about one person. Everything else stops every text, and is said once for the company. */
const ABOUT_THEM: readonly PolicyCode[] = ["no_address", "suppressed", "no_permission"];

export const upcoming = companyQuery({
  args: { asOf: v.number(), days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const from = args.asOf;
    const to = from + Math.min(Math.max(Math.floor(args.days ?? READINESS_DAYS), 1), 30) * DAY;
    const jobs = (await jobsBetween(ctx, from, to)).filter((job) => job.status === "scheduled");
    const found = new Map<ReasonCode, { jobId: Id<"jobs">; startsAt: number; customer: string | null; detail: string | null }[]>();
    const names = new Map<string, string | null>();
    const customerOf = async (id: Id<"customers">) => {
      if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? null);
      return names.get(id) ?? null;
    };
    const cleaners = new Map<string, Doc<"cleaners"> | null>();
    const cleanerOf = async (id: Id<"cleaners">) => {
      if (!cleaners.has(id)) cleaners.set(id, await ctx.db.get(id));
      return cleaners.get(id) ?? null;
    };
    // What the company asks of its cleaners is read once for everyone, not again for each of their visits.
    const known = { company: ctx.company, facts: await companyFacts(ctx, ctx.company) };
    const reach = new Map<string, string | null>();
    let texting: string | null = null;
    /** Why this cleaner can't be texted, or null. A reason that stops every text is kept for the company instead. */
    const unreachable = async (cleaner: Doc<"cleaners">): Promise<string | null> => {
      if (reach.has(cleaner._id)) return reach.get(cleaner._id)!;
      const phone = sendablePhone(cleaner.phone);
      let why: string | null = null;
      if (!phone) why = cleaner.phone ? "their number isn't valid" : "no number on file";
      else {
        const answer = await checkSend(ctx, { companyId: ctx.companyId, channel: "sms", to: phone, recipient: { kind: "cleaner", id: cleaner._id }, category: "operational", origin: "manual", now: args.asOf });
        if (!answer.ok && ABOUT_THEM.includes(answer.code)) why = answer.code === "suppressed" ? "they asked not to be texted" : "no recorded agreement to work texts";
        else if (!answer.ok && answer.code !== "quiet_hours") texting ??= answer.words;
      }
      reach.set(cleaner._id, why);
      return why;
    };

    let ready = 0;
    let held = 0;
    for (const job of jobs) {
      const reasons: [ReasonCode, string | null][] = [];
      const rows = await jobAssignments(ctx, job);
      const crew = rows.filter((row) => row.status === "accepted");
      const staff = staffing(job, rows);
      const isHeld = job.migration?.held === true;
      if (isHeld) {
        held += 1;
        reasons.push(["held_import", null]);
      }
      if (crew.length === 0) reasons.push(["no_cleaner", staff.offersOut ? `${staff.offersOut} asked, no answer yet` : null]);
      else if (staff.open > 0) reasons.push(["short_crew", `${staff.accepted} of ${staff.required} accepted`]);
      for (const row of crew) {
        const cleaner = await cleanerOf(row.cleanerId);
        if (!cleaner) continue;
        const problem = await standingProblem(ctx, job, cleaner, known);
        if (problem) reasons.push(["cleaner_not_ready", `${cleaner.name} ${problem}`]);
        const why = await unreachable(cleaner);
        if (why) reasons.push(["no_contact", `${cleaner.name}: ${why}`]);
      }
      if ((await jobApprovals(ctx, job)).some((row) => row.status === "pending")) reasons.push(["approval", null]);
      if (reasons.length === 0) ready += 1;
      const customer = await customerOf(job.customerId);
      for (const [code, detail] of reasons) found.set(code, [...(found.get(code) ?? []), { jobId: job._id, startsAt: job.startsAt, customer, detail }]);
    }
    if (!texting && ctx.company.pausedAgents.includes("dispatch")) texting = "Dispatch is paused, so it texts nobody until you resume it.";
    const truncated = jobs.length >= 200;
    return {
      from,
      to,
      total: jobs.length,
      ready,
      held,
      /** One reason that stops every text to the team, or null. */
      texting: jobs.length ? texting : null,
      groups: (Object.keys(REASONS) as ReasonCode[]).flatMap((code) => {
        const items = found.get(code);
        return items ? [{ code, ...REASONS[code], visits: new Set(items.map((item) => item.jobId)).size, items: items.slice(0, 25), more: Math.max(0, items.length - 25) }] : [];
      }),
      truncated,
      all: truncated ? await countBetween(ctx, from, to) : null,
    };
  },
});
