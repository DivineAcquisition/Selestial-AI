/**
 * Cleaners › Onboarding: who acts next on each person's onboarding, and what an invitation would send.
 *
 * The queue is grouped by who acts next: the office (something to check or record), the cleaner after the
 * office asked for changes, the cleaner, and people whose steps are all done. Every row reads the same journey
 * the cleaner's own page, the profile, Recruiter's reminders and Dispatch read (lib/cleaners/guided.ts), so
 * they agree on the next task. Issues are labelled by what they hold up: all work, one kind of service, or
 * payment only. No amount, method or rate appears here, for any role.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { owned } from "./lib/access";
import { companyQuery, managerQuery } from "./lib/builders";
import { effectWords } from "./lib/cleaners/draft";
import { ENGAGEMENT_WORDS } from "./lib/cleaners/enroll";
import { journeyOf, journeyWith } from "./lib/cleaners/guided";
import { channelsFor, preferredContactChannel } from "./lib/cleaners/outbox";
import { cleanerLinks, maskAddress, portalLinksConfigured, portalLinkState } from "./lib/cleaners/portal";
import { companyCleaners, companyFacts, readinessOf, rulesFor } from "./lib/cleaners/records";
import { engagementValidator } from "./lib/cleaners/schema";
import { cleanersSettings, resolveFor } from "./lib/cleaners/settings";
import type { StepState } from "./lib/cleaners/steps";
import { isManager } from "./lib/roles";

export type QueueGroup = "office_review" | "changes_requested" | "cleaner_action" | "complete";

export type QueueRow = {
  cleanerId: Id<"cleaners">;
  name: string;
  engagement: string;
  status: Doc<"cleaners">["status"];
  group: QueueGroup;
  progress: { done: number; total: number };
  /** Their steps in order, as their own page shows them: who each one waits on is in its state. */
  steps: { id: string; title: string; state: StepState }[];
  nextStep: string | null;
  reason: string;
  officeTasks: string[];
  lastActivity: number;
  issues: { allWork: string[]; service: { label: string; services: string[] }[]; payOnly: string[] };
  eligibleForWork: boolean;
  remindable: boolean;
};

export const GROUP_WORDS: Record<QueueGroup, { title: string; body: string }> = {
  office_review: { title: "Office review", body: "Something they sent is waiting for a person, or a step only the office can record is open." },
  changes_requested: { title: "Changes requested", body: "The office sent a step back with what to change. The cleaner acts next." },
  cleaner_action: { title: "Cleaner action", body: "Steps the cleaner completes from their link." },
  complete: { title: "Complete", body: "Every step is done. A person makes the engagement active." },
};

/** At most this many people are worked out per read; beyond it the queue says it is capped. */
const QUEUE_CAP = 300;

export const queue = companyQuery({
  args: { asOf: v.number() },
  handler: async (ctx, args) => {
    const facts = await companyFacts(ctx, ctx.company);
    const cleaners = (await companyCleaners(ctx, ctx.companyId)).filter((c) => c.status !== "ended");
    const manager = isManager(ctx.role);
    const rows: QueueRow[] = [];
    let capped = false;
    let counted = 0;
    for (const cleaner of cleaners) {
      const readiness = readinessOf(cleaner, facts, ctx.company, args.asOf);
      const unmet = readiness.requirements.filter((view) => !view.met);
      // Active people with nothing open are not onboarding: they are not in the queue.
      if (cleaner.status !== "onboarding" && unmet.length === 0) continue;
      if (counted >= QUEUE_CAP) {
        capped = true;
        break;
      }
      counted += 1;
      const own = rulesFor(cleaner, facts.versions);
      const reqRows = facts.requirements.get(cleaner._id) ?? [];
      const g = await journeyWith(ctx, ctx.company, cleaner, { readiness, ...own }, args.asOf);
      const checking = g.journey.steps.filter((step) => step.state === "office_review");
      const waiting = g.journey.steps.filter((step) => step.state === "waiting_on_office");
      const sentBack = g.journey.steps.filter((step) => step.state === "needs_changes");
      const cleanerTodo = g.journey.steps.filter((step) => step.state === "todo" && !step.locked);
      // Office-recorded requirements (no portal step) that are still open.
      const officeOnly = unmet.filter((view) => !view.cleanerCompletes && !view.fromRecord && !g.journey.steps.some((step) => step.keys.includes(view.key)));
      const submitted = unmet.filter((view) => view.state === "awaiting_review" && !checking.some((step) => step.keys.includes(view.key)));
      // Who acts next: something they sent waits for a person first; then a step sent back; then their own steps;
      // then only office work (an agreement to send, something to record).
      const group: QueueGroup = checking.length || submitted.length ? "office_review" : sentBack.length ? "changes_requested" : cleanerTodo.length ? "cleaner_action" : waiting.length || officeOnly.length ? "office_review" : unmet.length ? "cleaner_action" : "complete";
      const nextStep =
        group === "office_review"
          ? (checking[0]?.title ?? submitted[0]?.label ?? waiting[0]?.title ?? officeOnly[0]?.label)
          : group === "changes_requested"
            ? sentBack[0].title
            : group === "cleaner_action"
              ? (g.journey.steps.find((step) => step.id === g.journey.next)?.title ?? cleanerTodo[0]?.title ?? unmet[0]?.label)
              : null;
      const reason =
        group === "office_review"
          ? checking.length || submitted.length
            ? "They finished it; a person checks it before it counts."
            : "Waiting on the office before they can continue."
          : group === "changes_requested"
            ? (sentBack[0].changes ?? "Sent back with changes to make.")
            : group === "cleaner_action"
              ? "They complete it from their link."
              : cleaner.status === "onboarding"
                ? "Every step is done. Make the engagement active when you're ready."
                : "Done.";
      // What the office owns on this person besides the next step, so it is never hidden behind the cleaner's work.
      const officeTasks = [...waiting.map((step) => step.title), ...officeOnly.map((view) => view.label)];
      const lastActivity = Math.max(cleaner.createdAt, ...reqRows.map((row) => Math.max(row.updatedAt, row.submittedAt ?? 0)));
      rows.push({
        cleanerId: cleaner._id as Id<"cleaners">,
        name: cleaner.name,
        engagement: ENGAGEMENT_WORDS[cleaner.engagement],
        status: cleaner.status,
        group,
        progress: { done: g.journey.finished, total: g.journey.total },
        steps: g.journey.steps.map((step) => ({ id: step.id, title: step.title, state: step.state })),
        nextStep: nextStep ?? null,
        reason,
        officeTasks,
        lastActivity,
        // What each open issue holds up, kept apart: all work, one kind of service, or payment only.
        issues: {
          allWork: readiness.blockers.map((view) => view.label),
          service: readiness.serviceBlockers.map((view) => ({ label: view.label, services: view.forServices })),
          payOnly: readiness.paymentBlockers.map((view) => view.label),
        },
        eligibleForWork: readiness.eligible,
        // A reminder may mention only steps the cleaner can act on (journey.actionable), and only a manager sends one.
        // Someone brought in by a migration is never messaged until the Owner releases the team, so it isn't offered.
        remindable: manager && !cleaner.migration?.held && g.journey.actionable.length > 0 && (group === "cleaner_action" || group === "changes_requested") && channelsFor(cleaner, cleanersSettings(ctx.company).followUpChannels).length > 0,
      });
    }
    const order: QueueGroup[] = ["office_review", "changes_requested", "cleaner_action", "complete"];
    rows.sort((a, b) => order.indexOf(a.group) - order.indexOf(b.group) || a.lastActivity - b.lastActivity);
    return {
      rows,
      groups: order.map((group) => ({ group, ...GROUP_WORDS[group], count: rows.filter((row) => row.group === group).length })),
      active: rows.filter((row) => row.group !== "complete").length,
      capped,
      mayRemind: manager,
    };
  },
});

/**
 * What inviting would send: the published journey this person follows (never a draft), who does each step,
 * what each holds up, the channel and masked address, and anything that must be fixed first. Nothing is sent.
 * Without a cleaner: what someone of that relationship type would be asked if added now.
 */
export const invitePreview = managerQuery({
  args: { cleanerId: v.optional(v.id("cleaners")), engagement: v.optional(engagementValidator), asOf: v.number() },
  handler: async (ctx, args) => {
    const settings = cleanersSettings(ctx.company);
    const missing: string[] = [];
    if (!portalLinksConfigured()) missing.push("Portal links aren't set up on this deployment (ACTION_LINK_SECRET), so there is no link to send.");
    if (args.cleanerId) {
      const cleaner = await owned(ctx, args.cleanerId);
      if (cleaner.status === "ended") missing.push("This engagement has ended. Engage them again before inviting.");
      const g = await journeyOf(ctx, ctx.company, cleaner, args.asOf);
      const channel = await preferredContactChannel(ctx, cleaner, settings.followUpChannels);
      if (!channel) missing.push("There is no mobile number or email on file. Add one first, or invite and copy the link.");
      const address = channel === "sms" ? cleaner.phone : channel === "email" ? cleaner.email : undefined;
      const live = (await cleanerLinks(ctx, ctx.companyId, cleaner._id)).find((link) => link.purpose === "portal" && portalLinkState(link, args.asOf) === "active");
      const agreementStep = g.journey.steps.find((step) => step.type === "signature" && step.state === "waiting_on_office");
      if (agreementStep) missing.push(`Their agreement isn't sent for signature yet. They can start the other steps; prepare and send it in Agreements so "${agreementStep.title}" can be done.`);
      return {
        name: cleaner.name,
        engagement: ENGAGEMENT_WORDS[cleaner.engagement],
        version: g.onboarding.version,
        steps: g.journey.steps.map((step) => ({ id: step.id, title: step.title, state: step.state, who: step.state === "office_review" || step.state === "waiting_on_office" ? ("office" as const) : ("cleaner" as const), blocksWork: step.blocksWork })),
        officeTasks: g.readiness.requirements.filter((view) => !view.met && !view.cleanerCompletes && !view.fromRecord).map((view) => view.label),
        channel: channel ?? null,
        to: channel && address ? maskAddress(channel, address) : null,
        replaces: live ? { issuedAt: live.issuedAt } : null,
        linkDays: settings.portalLinkDays,
        missing,
      };
    }
    const engagement = args.engagement ?? "contractor";
    const facts = await companyFacts(ctx, ctx.company);
    const defs = facts.versions.current.definitions.filter((def) => def.appliesTo.includes(engagement)).map((def) => resolveFor(def, engagement));
    return {
      name: null,
      engagement: ENGAGEMENT_WORDS[engagement],
      version: facts.versions.current.onboarding.version,
      steps: defs.map((def) => ({ id: def.key, title: def.label, state: "todo" as const, who: def.cleanerCompletes ? ("cleaner" as const) : ("office" as const), blocksWork: def.effect === "blocks_assignments" && def.forServices.length === 0, effect: effectWords(def) })),
      officeTasks: defs.filter((def) => !def.cleanerCompletes).map((def) => def.label),
      channel: null,
      to: null,
      replaces: null,
      linkDays: settings.portalLinkDays,
      missing,
    };
  },
});
