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
import { readinessOf } from "./lib/finance/holdStaff";
import { checkSend, type PolicyCode } from "./lib/messaging/policy";
import { sendablePhone } from "./lib/messaging/provider";
import { readOnce } from "./lib/readOnce";

const DAY = 86_400_000;
export const READINESS_DAYS = 14;

export const REASONS = {
  held_import: { label: "Imported visits you haven't released", fix: "Check them in Migration, then release the schedule when it is right.", href: "/app/migration" },
  no_cleaner: { label: "Visits with no cleaner", fix: "Offer them to a cleaner, or let Dispatch look.", href: "/app/agents/dispatch/dispatch-board" },
  short_crew: { label: "Visits short of a full crew", fix: "Fill the open places.", href: "/app/agents/dispatch/dispatch-board" },
  cleaner_not_ready: { label: "Accepted cleaners who aren't ready for work", fix: "Finish what each cleaner still needs, or give the visit to someone who is ready.", href: "/app/cleaners" },
  no_contact: { label: "Accepted cleaners Dispatch can't text", fix: "Add a working number, or get their agreement to work texts.", href: "/app/cleaners" },
  payment: { label: "Visits whose card hold needs a decision", fix: "Decide whether each goes ahead, and how it is paid. The crew stays on it until you do.", href: "/app/finance" },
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
    const once = readOnce(ctx);
    // What the company asks of its cleaners is read once for everyone, not again for each of their visits.
    const known = { company: ctx.company, facts: await companyFacts(ctx, ctx.company) };
    type Reach = { /** Why this cleaner can't be texted, or null. */ why: string | null; /** A reason that stops every text, said once for the company. */ all: string | null };
    const askReach = async (cleaner: Doc<"cleaners">): Promise<Reach> => {
      const phone = sendablePhone(cleaner.phone);
      if (!phone) return { why: cleaner.phone ? "their number isn't valid" : "no number on file", all: null };
      const answer = await checkSend(ctx, { companyId: ctx.companyId, channel: "sms", to: phone, recipient: { kind: "cleaner", id: cleaner._id }, category: "operational", origin: "manual", now: args.asOf });
      if (answer.ok || answer.code === "quiet_hours") return { why: null, all: null };
      if (!ABOUT_THEM.includes(answer.code)) return { why: null, all: answer.words };
      return { why: answer.code === "suppressed" ? "they asked not to be texted" : "no recorded agreement to work texts", all: null };
    };
    // Asked once for each cleaner, however many of these visits are theirs.
    const reach = new Map<string, Promise<Reach>>();
    const reachOf = (cleaner: Doc<"cleaners">) => {
      const asked = reach.get(cleaner._id) ?? askReach(cleaner);
      reach.set(cleaner._id, asked);
      return asked;
    };

    // Side by side: one after another, each visit waits for the last and two busy weeks take seconds.
    const checked = await Promise.all(jobs.map(async (job) => {
      const reasons: [ReasonCode, string | null][] = [];
      let stops: string | null = null;
      const rows = await jobAssignments(ctx, job);
      const crew = rows.filter((row) => row.status === "accepted");
      const staff = staffing(job, rows);
      const isHeld = job.migration?.held === true;
      if (isHeld) reasons.push(["held_import", null]);
      if (crew.length === 0) reasons.push(["no_cleaner", staff.offersOut ? `${staff.offersOut} asked, no answer yet` : null]);
      else if (staff.open > 0) reasons.push(["short_crew", `${staff.accepted} of ${staff.required} accepted`]);
      for (const row of crew) {
        const cleaner = await once.db.get(row.cleanerId);
        if (!cleaner) continue;
        const problem = await standingProblem(ctx, job, cleaner, known);
        if (problem) reasons.push(["cleaner_not_ready", `${cleaner.name} ${problem}`]);
        const { why, all } = await reachOf(cleaner);
        if (why) reasons.push(["no_contact", `${cleaner.name}: ${why}`]);
        stops ??= all;
      }
      const payment = await readinessOf(ctx, job);
      if (payment?.needsDecision) reasons.push(["payment", payment.label]);
      if ((await jobApprovals(ctx, job)).some((row) => row.status === "pending")) reasons.push(["approval", null]);
      return { job, reasons, isHeld, stops, customer: (await once.db.get(job.customerId))?.name ?? null };
    }));
    let texting: string | null = null;
    for (const { job, reasons, stops, customer } of checked) {
      texting ??= stops;
      for (const [code, detail] of reasons) found.set(code, [...(found.get(code) ?? []), { jobId: job._id, startsAt: job.startsAt, customer, detail }]);
    }
    const ready = checked.filter((row) => row.reasons.length === 0).length;
    const held = checked.filter((row) => row.isHeld).length;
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
