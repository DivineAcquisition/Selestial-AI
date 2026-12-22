/**
 * Growth journeys: editable, versioned automation for Selestial's own prospects and customers
 * (docs/growth/00-architecture.md, "Journeys").
 *
 * Durability: an enrollment is one row per journey, prospect, mode and trigger occurrence; each step it reaches is a
 * growthStepRuns row keyed enrollment:step, so a repeated run never repeats a step. A worker takes a short lease on
 * the enrollment before it runs a step. Every step is checked again when it runs: the step's stages and conditions,
 * then the send-time policy (consent, suppression, pause, takeover, stage, replies, limits, window). A message step
 * queues a growthMessages row that convex/growthInbox.ts delivers (and checks once more). Under the emergency stop a
 * live message step waits, as it does for the sending window, and runs once the stop is lifted.
 *
 * Dry runs: an enrollment in dry_run mode records what each step would do (a "dry_run" message row and step run)
 * and never sends. It has its own occurrence, so it never blocks a later live enrollment.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { appOrigin } from "./lib/invitations";
import { promotionalAddressProblem } from "./lib/growth/address";
import { CONDITIONS, CUSTOMER_TRIGGERS, MERGE_FIELDS, TEMPLATES, TRIGGER_WORDS, failedCondition, firstName, render, validateSteps, type Step } from "./lib/growth/journeys";
import { checkSend, queueMessage } from "./lib/growth/outbound";
import { audit, cancelJourneyQueued, conversationOf, ensureConversation, growthSettings, openTask } from "./lib/growth/records";
import { stepValidator, triggerValidator } from "./lib/growth/schema";
import { STAGE_KEYS, salesSequencesAllowed } from "./lib/prospects/pipeline";

const MINUTE = 60_000;
const LEASE_MS = 2 * MINUTE;
/** A live step held by the emergency stop is checked again this often, so it goes soon after the stop is lifted. */
const STOP_RECHECK_MS = 15 * MINUTE;

function token(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function callTime(at: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone, weekday: "long", month: "long", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at));
  } catch {
    return new Date(at).toUTCString();
  }
}

/** Merge-field values for one prospect, read at the moment the step runs. */
async function fieldsFor(ctx: MutationCtx, p: Doc<"prospects">) {
  const settings = await growthSettings(ctx);
  const appt = p.currentAppointmentId ? await ctx.db.get(p.currentAppointmentId) : null;
  const upcoming = appt && appt.status === "scheduled" && (appt.startAt ?? 0) > Date.now() ? appt : null;
  const checkout = p.checkoutRef && /^https:\/\//.test(p.checkoutRef) ? p.checkoutRef : null;
  return {
    fields: {
      first_name: firstName(p.name),
      company: p.company ?? null,
      booking_link: settings.bookingUrl ?? null,
      checkout_link: checkout,
      agreed_next_step: p.nextAction ?? null,
      focus: p.triage?.focus ?? null,
      call_time: upcoming?.startAt ? callTime(upcoming.startAt, upcoming.timeZone ?? p.timeZone ?? settings.defaultTimeZone) : null,
      sender_name: settings.senderName,
      app_link: appOrigin(),
    } as Record<string, string | null>,
    upcoming: Boolean(upcoming),
    checkout: Boolean(checkout),
    booking: Boolean(settings.bookingUrl),
  };
}

// ── The worker ───────────────────────────────────────────────────────────────────────────────────

/** Finds due enrollments and runs each one's next step. Called after triggers and by the cron. */
export const kick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    const due = await ctx.db
      .query("growthEnrollments")
      .withIndex("by_due", (q) => q.eq("state", "active").lte("nextRunAt", now))
      .take(40);
    for (const e of due) {
      if (e.lease && e.lease.until > now) continue;
      await ctx.scheduler.runAfter(0, internal.growthJourneys.runStep, { enrollmentId: e._id });
    }
    // Wake up again when the next enrollment falls due within the cron interval.
    const next = await ctx.db
      .query("growthEnrollments")
      .withIndex("by_due", (q) => q.eq("state", "active").gt("nextRunAt", now))
      .first();
    if (next?.nextRunAt && next.nextRunAt < now + 5 * MINUTE) await ctx.scheduler.runAt(next.nextRunAt, internal.growthJourneys.kick, {});
    return due.length;
  },
});

async function advance(ctx: MutationCtx, e: Doc<"growthEnrollments">, steps: readonly Step[], from: number) {
  const nextIndex = from + 1;
  const now = Date.now();
  if (nextIndex >= steps.length || steps[nextIndex].kind === "end") {
    await ctx.db.patch(e._id, { state: "completed", stepIndex: nextIndex, nextRunAt: undefined, lease: undefined, exitReason: "Finished", updatedAt: now });
    return;
  }
  await ctx.db.patch(e._id, { stepIndex: nextIndex, nextRunAt: now + steps[nextIndex].delayMinutes * MINUTE, lease: undefined, updatedAt: now });
}

export const runStep = internalMutation({
  args: { enrollmentId: v.id("growthEnrollments") },
  handler: async (ctx, args): Promise<string> => {
    const now = Date.now();
    const e = await ctx.db.get(args.enrollmentId);
    if (!e || e.state !== "active" || (e.nextRunAt ?? 0) > now + 1000) return "not_due";
    if (e.lease && e.lease.until > now) return "leased";
    const lease = { token: token(), until: now + LEASE_MS };
    await ctx.db.patch(e._id, { lease });
    const journey = await ctx.db.get(e.journeyId);
    const version = journey
      ? await ctx.db
          .query("growthJourneyVersions")
          .withIndex("by_journey", (q) => q.eq("journeyId", journey._id).eq("version", e.version))
          .first()
      : null;
    if (!journey || !version) {
      await ctx.db.patch(e._id, { state: "failed", exitReason: "The journey or its version no longer exists", lease: undefined, updatedAt: now });
      return "failed";
    }
    // The mode a step runs in now: the enrollment's, held back to a dry run when the journey or Growth automation
    // has since been switched to dry run. A switch can only make an enrollment safer, never make it live.
    const settings = await growthSettings(ctx);
    const mode: "live" | "dry_run" = e.mode === "live" && journey.mode === "live" && settings.automation === "live" ? "live" : "dry_run";
    const steps = version.steps;
    const step = steps[e.stepIndex];
    if (!step || step.kind === "end") {
      await ctx.db.patch(e._id, { state: "completed", nextRunAt: undefined, lease: undefined, exitReason: "Finished", updatedAt: now });
      return "completed";
    }
    const p = await ctx.db.get(e.prospectId);
    if (!p || p.mergedInto) {
      await ctx.db.patch(e._id, { state: "exited", exitReason: "The record was merged or removed", lease: undefined, updatedAt: now });
      return "exited";
    }
    const key = `${e._id}:${step.id}`;
    let run = await ctx.db
      .query("growthStepRuns")
      .withIndex("by_key", (q) => q.eq("key", key))
      .first();
    if (run && run.state !== "waiting" && run.state !== "claimed") {
      // Already done once: never again. Move on.
      await advance(ctx, e, steps, e.stepIndex);
      return "already_ran";
    }
    if (!run) {
      const id = await ctx.db.insert("growthStepRuns", { enrollmentId: e._id, journeyId: journey._id, prospectId: p._id, stepId: step.id, stepIndex: e.stepIndex, mode, key, state: "claimed", attempts: 0, checks: [], createdAt: now, updatedAt: now });
      run = (await ctx.db.get(id))!;
    }
    await ctx.db.patch(run._id, { attempts: run.attempts + 1, updatedAt: now });
    const finishRun = (state: Doc<"growthStepRuns">["state"], detail: string, extra: Partial<Doc<"growthStepRuns">> = {}) => ctx.db.patch(run!._id, { state, detail: detail.slice(0, 300), updatedAt: Date.now(), ...extra });

    // The stage this step was written for.
    const customer = CUSTOMER_TRIGGERS.has(journey.trigger.kind);
    if (step.stages.length ? !step.stages.includes(p.stage) : !customer && !salesSequencesAllowed(p.stage)) {
      await finishRun("skipped", `The opportunity moved on (now ${p.stage.replace(/_/g, " ")})`);
      await ctx.db.patch(e._id, { state: "exited", exitReason: "The stage no longer matches this journey", lease: undefined, updatedAt: now });
      return "exited";
    }
    const conv = await conversationOf(ctx, p._id);
    const facts = await fieldsFor(ctx, p);
    const useful = await ctx.db
      .query("growthEvents")
      .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
      .filter((q) => q.eq(q.field("kind"), "useful_output"))
      .first();
    const failed = failedCondition(step.conditions, { upcomingCall: facts.upcoming, checkoutLink: facts.checkout, bookingLink: facts.booking, repliedSinceEnrolled: (conv?.lastInboundAt ?? 0) > e.enrolledAt, activated: useful !== null });
    if (failed) {
      await finishRun("skipped", `Condition not met: ${failed}`);
      await advance(ctx, e, steps, e.stepIndex);
      return "skipped";
    }

    if (step.kind === "wait") {
      await finishRun("done", "Waited");
      await advance(ctx, e, steps, e.stepIndex);
      return "waited";
    }
    if (step.kind === "task") {
      if (mode === "dry_run") await finishRun("dry_run", `Would open a task: ${step.title}`, { preview: step.title });
      else {
        await openTask(ctx, p._id, step.title, "journey", { detail: `From the journey “${journey.name}”` });
        await finishRun("done", `Task opened: ${step.title}`);
      }
      await advance(ctx, e, steps, e.stepIndex);
      return "task";
    }

    // A message.
    const channel = step.channel!;
    const body = render(step.body ?? "", facts.fields);
    const subject = channel === "email" ? render(step.subject ?? step.title, facts.fields) : null;
    const missing = [...new Set([...body.missing, ...(subject?.missing ?? [])])];
    if (missing.length) {
      // Never sent with a gap. A person sees why.
      await finishRun("escalated", `Missing ${missing.map((m) => MERGE_FIELDS[m] ?? m).join(", ")}`, { preview: body.text.slice(0, 500) });
      if (mode === "live") await openTask(ctx, p._id, `Journey message held: missing ${missing.map((m) => MERGE_FIELDS[m] ?? m).join(", ")}`, "journey", { detail: `“${step.title}” in ${journey.name}` });
      await advance(ctx, e, steps, e.stepIndex);
      return "escalated";
    }
    let verdict = await checkSend(ctx, p, channel, { automated: true, plannedAt: e.updatedAt, customerMessage: customer });
    // The emergency stop holds a live step; it never skips it. The step waits on this enrollment and is checked again
    // after STOP_RECHECK_MS (the kick finds it due), so it goes once the stop is lifted. A dry run still records it.
    if (mode === "live" && verdict.kind === "block" && verdict.checks.some((c) => c.rule === "global_stop" && !c.ok)) verdict = { kind: "wait", until: now + STOP_RECHECK_MS, checks: verdict.checks, why: verdict.why };
    if (verdict.kind === "wait") {
      await finishRun("waiting", verdict.why, { checks: verdict.checks, preview: body.text.slice(0, 500) });
      await ctx.db.patch(e._id, { nextRunAt: verdict.until, lease: undefined, updatedAt: now });
      return "waiting";
    }
    // A dry run records the check result even when it would block, so it can be read later.
    if (mode === "dry_run") {
      const conversation = await ensureConversation(ctx, p._id);
      const messageId = await ctx.db.insert("growthMessages", { conversationId: conversation._id, prospectId: p._id, direction: "outbound", channel, author: { kind: "journey", stepRunId: run._id }, body: body.text, status: "dry_run", attempts: 0, checks: verdict.checks, createdAt: now, stepRunId: run._id, problem: verdict.kind === "block" ? `Would not send: ${verdict.why}` : "Dry run: would send", ...(subject ? { subject: subject.text } : {}) });
      await finishRun("dry_run", verdict.kind === "block" ? `Would not send: ${verdict.why}` : "Would send", { checks: verdict.checks, preview: body.text.slice(0, 500), messageId });
      await advance(ctx, e, steps, e.stepIndex);
      return "dry_run";
    }
    if (verdict.kind === "block") {
      await finishRun("skipped", verdict.why, { checks: verdict.checks, preview: body.text.slice(0, 500) });
      await advance(ctx, e, steps, e.stepIndex);
      return "blocked";
    }
    const messageId = await queueMessage(ctx, { prospectId: p._id, channel, body: body.text, subject: subject?.text, author: { kind: "journey", stepRunId: run._id }, stepRunId: run._id });
    await finishRun("claimed", "Queued for sending", { checks: verdict.checks, preview: body.text.slice(0, 500), messageId });
    await advance(ctx, e, steps, e.stepIndex);
    return "queued";
  },
});

// ── Staff: list, edit, publish ──────────────────────────────────────────────────────────────────

export const list = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const journeys = await ctx.db.query("growthJourneys").take(100);
    const rows = [];
    for (const j of journeys) {
      const active = await ctx.db
        .query("growthEnrollments")
        .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("state", "active"))
        .take(501);
      const paused = await ctx.db
        .query("growthEnrollments")
        .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("state", "paused"))
        .take(501);
      rows.push({ id: j._id, key: j.key, name: j.name, description: j.description, trigger: j.trigger.kind, triggerWords: TRIGGER_WORDS[j.trigger.kind], mode: j.mode, published: j.publishedVersion ?? null, unpublishedChanges: await hasDraftChanges(ctx, j), steps: j.draft.length, active: Math.min(active.length, 500), paused: Math.min(paused.length, 500), capped: active.length > 500 || paused.length > 500, customer: CUSTOMER_TRIGGERS.has(j.trigger.kind) });
    }
    const settings = await growthSettings(ctx);
    const missing = TEMPLATES.filter((t) => !journeys.some((j) => j.key === t.key)).map((t) => ({ key: t.key, name: t.name, description: t.description }));
    return { journeys: rows.sort((a, b) => TEMPLATES.findIndex((t) => t.key === a.key) - TEMPLATES.findIndex((t) => t.key === b.key)), automation: settings.automation, stopped: Boolean(settings.stopped), templatesAvailable: missing };
  },
});

async function hasDraftChanges(ctx: QueryCtx, j: Doc<"growthJourneys">): Promise<boolean> {
  if (j.publishedVersion === undefined) return true;
  const version = await ctx.db
    .query("growthJourneyVersions")
    .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("version", j.publishedVersion!))
    .first();
  return !version || JSON.stringify(version.steps) !== JSON.stringify(j.draft);
}

export const detail = staffQuery({
  capability: "growth.read",
  args: { journeyId: v.id("growthJourneys") },
  handler: async (ctx, args) => {
    const j = await ctx.db.get(args.journeyId);
    if (!j) return null;
    const versions = await ctx.db
      .query("growthJourneyVersions")
      .withIndex("by_journey", (q) => q.eq("journeyId", j._id))
      .order("desc")
      .take(20);
    const enrollments = [];
    for (const state of ["active", "paused", "failed", "completed", "exited"] as const) {
      const rows = await ctx.db
        .query("growthEnrollments")
        .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("state", state))
        .order("desc")
        .take(state === "active" || state === "paused" ? 50 : 15);
      for (const e of rows) {
        const p = await ctx.db.get(e.prospectId);
        enrollments.push({ id: e._id, prospectId: e.prospectId, title: p ? (p.company ?? p.name ?? p.email ?? "Unnamed") : "Removed", state: e.state, mode: e.mode, version: e.version, stepIndex: e.stepIndex, nextRunAt: e.nextRunAt ?? null, reason: e.exitReason ?? null, enrolledAt: e.enrolledAt });
      }
    }
    const runs = await ctx.db
      .query("growthStepRuns")
      .withIndex("by_state", (q) => q.eq("state", "failed"))
      .order("desc")
      .take(100);
    const sample = await ctx.db.query("prospects").withIndex("by_updated").order("desc").take(1);
    return {
      id: j._id,
      key: j.key,
      name: j.name,
      description: j.description,
      trigger: j.trigger.kind,
      triggerWords: TRIGGER_WORDS[j.trigger.kind],
      customer: CUSTOMER_TRIGGERS.has(j.trigger.kind),
      draft: j.draft,
      mode: j.mode,
      onPublish: j.onPublish,
      published: j.publishedVersion ?? null,
      changed: await hasDraftChanges(ctx, j),
      problems: validateSteps(j.draft, STAGE_KEYS),
      versions: versions.map((ver) => ({ version: ver.version, at: ver.publishedAt, note: ver.note ?? null, steps: ver.steps.length })),
      enrollments,
      failures: runs.filter((r) => r.journeyId === j._id).slice(0, 20).map((r) => ({ id: r._id, prospectId: r.prospectId, step: r.stepId, detail: r.detail ?? null, at: r.updatedAt })),
      conditions: Object.entries(CONDITIONS).map(([key, words]) => ({ key, words })),
      mergeFields: Object.entries(MERGE_FIELDS).map(([key, words]) => ({ key, words })),
      stages: STAGE_KEYS,
      sampleProspectId: sample[0]?._id ?? null,
    };
  },
});

/** Creates the ten starting journeys that don't exist yet. Each starts off, unpublished. */
export const seedTemplates = staffMutation({
  capability: "growth.edit",
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let made = 0;
    for (const t of TEMPLATES) {
      const existing = await ctx.db
        .query("growthJourneys")
        .withIndex("by_key", (q) => q.eq("key", t.key))
        .first();
      if (existing) continue;
      await ctx.db.insert("growthJourneys", { key: t.key, name: t.name, description: t.description, trigger: { kind: t.trigger }, draft: t.steps, draftChangedAt: now, mode: "off", onPublish: "finish_on_old", updatedBy: ctx.staff._id, createdAt: now, updatedAt: now });
      made += 1;
    }
    return made;
  },
});

export const saveDraft = staffMutation({
  capability: "growth.edit",
  args: { journeyId: v.id("growthJourneys"), name: v.string(), description: v.string(), steps: v.array(stepValidator), onPublish: v.union(v.literal("finish_on_old"), v.literal("move_to_new"), v.literal("exit")) },
  handler: async (ctx, args) => {
    const j = await ctx.db.get(args.journeyId);
    if (!j) throw userError("That journey no longer exists.");
    if (!args.name.trim()) throw userError("Name the journey.");
    const problems = validateSteps(args.steps, STAGE_KEYS);
    // A draft may be saved with problems (it's a working copy); publishing refuses them.
    await ctx.db.patch(j._id, { name: args.name.trim().slice(0, 80), description: args.description.trim().slice(0, 300), draft: args.steps, onPublish: args.onPublish, draftChangedAt: Date.now(), updatedBy: ctx.staff._id, updatedAt: Date.now() });
    return { problems };
  },
});

export const create = staffMutation({
  capability: "growth.edit",
  args: { name: v.string(), trigger: triggerValidator },
  handler: async (ctx, args) => {
    if (!args.name.trim()) throw userError("Name the journey.");
    const now = Date.now();
    return ctx.db.insert("growthJourneys", { key: `custom_${now.toString(36)}`, name: args.name.trim().slice(0, 80), description: "", trigger: args.trigger, draft: [{ id: "first", kind: "task", title: "First step", delayMinutes: 0, stages: [], conditions: [] }], draftChangedAt: now, mode: "off", onPublish: "finish_on_old", updatedBy: ctx.staff._id, createdAt: now, updatedAt: now });
  },
});

/**
 * Publishes the working copy as a new immutable version. What happens to people already in the journey follows
 * its onPublish choice: finish on the version they started (default), move to the new one at the same step (by step
 * id; exit when the step is gone), or exit.
 */
export const publish = staffMutation({
  capability: "growth.publish",
  args: { journeyId: v.id("growthJourneys"), note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const j = await ctx.db.get(args.journeyId);
    if (!j) throw userError("That journey no longer exists.");
    const problems = validateSteps(j.draft, STAGE_KEYS);
    if (problems.length) throw userError(`Fix before publishing: ${problems[0]}`);
    if (j.mode === "live" && sendsEmail(j.draft)) {
      // Editing email a live journey already sends carries on; adding email to one that sent none is new promotional email.
      const live = await ctx.db
        .query("growthJourneyVersions")
        .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("version", j.publishedVersion ?? 0))
        .first();
      if (!live || !sendsEmail(live.steps)) await requirePromotionalAddress(ctx);
    }
    const version = (j.publishedVersion ?? 0) + 1;
    const now = Date.now();
    await ctx.db.insert("growthJourneyVersions", { journeyId: j._id, version, steps: j.draft, publishedBy: ctx.staff._id, publishedAt: now, ...(args.note?.trim() ? { note: args.note.trim().slice(0, 200) } : {}) });
    await ctx.db.patch(j._id, { publishedVersion: version, updatedBy: ctx.staff._id, updatedAt: now });
    let moved = 0;
    if (j.publishedVersion !== undefined && j.onPublish !== "finish_on_old") {
      for (const state of ["active", "paused"] as const) {
        const rows = await ctx.db
          .query("growthEnrollments")
          .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("state", state))
          .take(500);
        const old = await ctx.db
          .query("growthJourneyVersions")
          .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("version", j.publishedVersion!))
          .first();
        for (const e of rows) {
          if (j.onPublish === "exit") {
            await ctx.db.patch(e._id, { state: "exited", exitReason: `Version ${version} was published`, lease: undefined, updatedAt: now });
            continue;
          }
          const stepId = old?.steps[e.stepIndex]?.id;
          const index = stepId ? j.draft.findIndex((s) => s.id === stepId) : -1;
          if (index < 0) await ctx.db.patch(e._id, { state: "exited", exitReason: `Version ${version} removed their step`, lease: undefined, updatedAt: now });
          else await ctx.db.patch(e._id, { version, stepIndex: index, updatedAt: now });
          moved += 1;
        }
      }
    }
    await audit(ctx, ctx.staff._id, "journey_published", `${j.name} v${version} (${j.onPublish}${moved ? `, ${moved} enrollments changed` : ""})`);
    return version;
  },
});

const sendsEmail = (steps: Doc<"growthJourneyVersions">["steps"]) => steps.some((step) => step.kind === "message" && step.channel === "email");

async function requirePromotionalAddress(ctx: MutationCtx): Promise<void> {
  const problem = await promotionalAddressProblem(ctx);
  if (problem) throw userError(problem);
}

/** Turns a published journey off, to dry run, or live. Live sends only while Growth automation is also live. */
export const setMode = staffMutation({
  capability: "growth.publish",
  args: { journeyId: v.id("growthJourneys"), mode: v.union(v.literal("off"), v.literal("dry_run"), v.literal("live")) },
  handler: async (ctx, args) => {
    const j = await ctx.db.get(args.journeyId);
    if (!j) throw userError("That journey no longer exists.");
    if (args.mode !== "off" && j.publishedVersion === undefined) throw userError("Publish the journey first.");
    if (args.mode === "live" && j.mode !== "live") {
      const version = await ctx.db
        .query("growthJourneyVersions")
        .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("version", j.publishedVersion!))
        .first();
      if (version && sendsEmail(version.steps)) await requirePromotionalAddress(ctx);
    }
    await ctx.db.patch(j._id, { mode: args.mode, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    // What it queued while live was planned for a live journey: off or a dry run, none of it goes (claim checks again).
    if (args.mode !== "live") await cancelJourneyQueued(ctx, j._id, args.mode === "off" ? "The journey was turned off" : "The journey was switched to a dry run");
    if (args.mode === "off") {
      for (const state of ["active", "paused"] as const) {
        const rows = await ctx.db
          .query("growthEnrollments")
          .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("state", state))
          .take(500);
        for (const e of rows) await ctx.db.patch(e._id, { state: "exited", exitReason: "The journey was turned off", lease: undefined, updatedAt: Date.now() });
      }
    }
    await audit(ctx, ctx.staff._id, "journey_mode", `${j.name}: ${j.mode} → ${args.mode}`);
    return null;
  },
});

/** Runs a journey for one contact as a dry run: every step is checked and recorded, nothing is sent. */
export const dryRun = staffMutation({
  capability: "growth.edit",
  args: { journeyId: v.id("growthJourneys"), prospectId: v.id("prospects"), immediate: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const j = await ctx.db.get(args.journeyId);
    if (!j || j.publishedVersion === undefined) throw userError("Publish the journey before a dry run.");
    const version = await ctx.db
      .query("growthJourneyVersions")
      .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("version", j.publishedVersion!))
      .first();
    if (!version) throw userError("The published version is missing.");
    const now = Date.now();
    const id = await ctx.db.insert("growthEnrollments", { journeyId: j._id, version: version.version, prospectId: args.prospectId, mode: "dry_run", occurrence: `manual:${now}`, state: "active", stepIndex: 0, nextRunAt: args.immediate === false ? now + version.steps[0].delayMinutes * MINUTE : now, anchorAt: now, enrolledAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.growthJourneys.runStep, { enrollmentId: id });
    return id;
  },
});

export const resumeEnrollment = staffMutation({
  capability: "growth.edit",
  args: { enrollmentId: v.id("growthEnrollments") },
  handler: async (ctx, args) => {
    const e = await ctx.db.get(args.enrollmentId);
    if (!e || e.state !== "paused") throw userError("Only a paused journey can be resumed.");
    const p = await ctx.db.get(e.prospectId);
    if (p?.automationPausedAt) throw userError("Automation is paused for this contact. Resume it first.");
    const conv = p ? await conversationOf(ctx, p._id) : null;
    if (conv?.takeover) throw userError("A person has this conversation. Release it first.");
    // The step it was waiting on runs now and is checked again; anything out of date is skipped then.
    await ctx.db.patch(e._id, { state: "active", nextRunAt: Date.now(), exitReason: undefined, lease: undefined, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.growthJourneys.runStep, { enrollmentId: e._id });
    return null;
  },
});

export const exitEnrollment = staffMutation({
  capability: "growth.edit",
  args: { enrollmentId: v.id("growthEnrollments") },
  handler: async (ctx, args) => {
    const e = await ctx.db.get(args.enrollmentId);
    if (!e || (e.state !== "active" && e.state !== "paused")) return null;
    await ctx.db.patch(e._id, { state: "exited", exitReason: "Stopped by staff", lease: undefined, updatedAt: Date.now() });
    return null;
  },
});

/** Enroll one contact by hand in a live (or dry-run) journey. */
export const enroll = staffMutation({
  capability: "growth.send",
  args: { journeyId: v.id("growthJourneys"), prospectId: v.id("prospects") },
  handler: async (ctx, args) => {
    const j = await ctx.db.get(args.journeyId);
    if (!j || j.publishedVersion === undefined || j.mode === "off") throw userError("Publish the journey and turn it on first.");
    const settings = await growthSettings(ctx);
    const version = await ctx.db
      .query("growthJourneyVersions")
      .withIndex("by_journey", (q) => q.eq("journeyId", j._id).eq("version", j.publishedVersion!))
      .first();
    if (!version) throw userError("The published version is missing.");
    const now = Date.now();
    const mode = j.mode === "live" && settings.automation === "live" ? "live" : "dry_run";
    const id: Id<"growthEnrollments"> = await ctx.db.insert("growthEnrollments", { journeyId: j._id, version: version.version, prospectId: args.prospectId, mode, occurrence: `manual:${now}`, state: "active", stepIndex: 0, nextRunAt: now + version.steps[0].delayMinutes * MINUTE, anchorAt: now, enrolledAt: now, updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.growthJourneys.kick, {});
    return { id, mode };
  },
});

