/**
 * The Residential playbook (convex/lib/dispatch/residential.ts): what it would do, shown before anything changes, and
 * the Owner applying, editing or turning it off. A preview reads and works out; it sends, schedules and saves nothing.
 *
 * Applying lays the rules over the company's own for visits at homes. The company's own rules are never written here, so
 * turning it off puts every home back on them, and offices, commercial sites and short-term rentals never move. Each
 * save is kept in the Playbook's history and recorded.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { overlaps } from "./lib/availability";
import { authorityFor } from "./lib/authority";
import { companyQuery, ownerMutation, type MemberAccess } from "./lib/builders";
import { examples, textCounts } from "./lib/dispatch/cadence";
import { coverRuleOf, workflowsOn } from "./lib/dispatch/coverRule";
import { tooClose } from "./lib/dispatch/eligibility";
import { checkedPolicy, dispatchPolicy, POLICY_LIMITS, TEXT_KEYS, type DispatchPolicy, type TextKey } from "./lib/dispatch/policy";
import { SEND_REMINDER } from "./lib/dispatch/prompts";
import { PLAYBOOK_KEYS, RESIDENTIAL_PRESET, stepsOn, withPlaybook, type Playbook, type PlaybookRules, type PlaybookStep } from "./lib/dispatch/residential";
import { checkedSettings, DISPATCH_LIMITS, dispatchSettings } from "./lib/dispatch/settings";
import { checkInNudgeSms, departureSms, reconfirmSms, reminderSms } from "./lib/dispatch/sms";
import { STANDARD_TEXTS, TEXT_FIELDS, TEXT_MAX } from "./lib/dispatch/texts";
import { driveBetween, pointOf, type Point } from "./lib/dispatch/travel";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { keepVersion } from "./lib/playbookHistory";
import { segmentOfKind } from "./lib/properties/requirements";
import { startOfLocalDay, addLocalDays } from "./lib/time";
import type { Step } from "./lib/workflows/custom/types";
import { dispatchPolicyValidator } from "./schema";

type Ctx = (QueryCtx | MutationCtx) & MemberAccess;
type Rules = PlaybookRules;

const DAY = 24 * 60 * 60_000;
const rulesArgs = { settings: v.object({ offerWindowMinutes: v.number(), travelBufferMinutes: v.number() }), policy: dispatchPolicyValidator };

/** What the Owner sent, held to what this playbook may set and to every limit and order the live rules have. */
function checkedRules(company: Doc<"companies">, input: Rules): Rules {
  const { offerWindowMinutes, travelBufferMinutes } = checkedSettings({ ...dispatchSettings(company), ...input.settings });
  const given = Object.fromEntries(PLAYBOOK_KEYS.filter((key) => input.policy[key] !== undefined).map((key) => [key, input.policy[key]])) as Partial<DispatchPolicy>;
  // Checked over the company's own rules, which is what they will lie over.
  const checked = checkedPolicy(company.dispatchPolicy, given);
  return { settings: { offerWindowMinutes, travelBufferMinutes }, policy: Object.fromEntries((Object.keys(given) as (keyof DispatchPolicy)[]).map((key) => [key, checked[key]]).filter(([, value]) => value !== undefined)) as Rules["policy"] };
}

/** The rules homes run on now: the playbook over the company's own, or the company's own. Only the ones the playbook may set. */
function rulesNow(company: Doc<"companies">): Rules {
  const seen = company.residentialPlaybook?.on ? withPlaybook(company, company.residentialPlaybook) : company;
  const settings = dispatchSettings(seen);
  const policy = dispatchPolicy(seen);
  return { settings: { offerWindowMinutes: settings.offerWindowMinutes, travelBufferMinutes: settings.travelBufferMinutes }, policy: Object.fromEntries(PLAYBOOK_KEYS.map((key) => [key, policy[key]])) as Rules["policy"] };
}

// ── What else already messages about a visit ─────────────────────────────────────────────────────

export type Conflict = { kind: "customer_reminder" | "arrival_check" | "cover_rule"; workflowId: Id<"customWorkflows"> | null; name: string; words: string };

/** The facts a step looks at before it goes on. */
function factsIn(step: Step): string[] {
  const groups = step.kind === "wait_for" ? [step.until] : step.kind === "check" ? [step.when] : step.kind === "choose" ? step.options.map((option) => option.when) : [];
  return groups.flatMap((group) => group.conditions.map((condition) => condition.fact));
}

/** Published workflows that touch the same moments, so an Owner sees who sends what before applying. Nothing is changed. */
async function alreadyCovered(ctx: Ctx): Promise<Conflict[]> {
  const out: Conflict[] = [];
  if (!workflowsOn(ctx.company)) return out;
  const live = await ctx.db
    .query("customWorkflows")
    .withIndex("by_company_live_trigger", (q) => q.eq("companyId", ctx.companyId).eq("liveTrigger", "visit_booked").eq("state", "live"))
    .take(50);
  for (const workflow of live) {
    const revision = await ctx.db
      .query("customWorkflowRevisions")
      .withIndex("by_workflow_revision", (q) => q.eq("workflowId", workflow._id).eq("revision", workflow.liveRevision ?? 0))
      .first();
    if (!revision) continue;
    const { steps } = revision.definition;
    if (steps.some((step) => step.kind === "action" && step.action === "care.message_client")) out.push({ kind: "customer_reminder", workflowId: workflow._id, name: workflow.name, words: "Already reminds your customers of their visits. It keeps doing that. This playbook texts cleaners only, so nobody hears twice." });
    if (steps.some((step) => factsIn(step).includes("arrived"))) out.push({ kind: "arrival_check", workflowId: workflow._id, name: workflow.name, words: "Already tells a person when nobody has checked in. Dispatch tells you too, so one missing check-in comes to you twice. Pause one of them." });
  }
  const cover = coverRuleOf(ctx.company);
  if (cover) out.push({ kind: "cover_rule", workflowId: null, name: "Cover a cleaner callout", words: `Runs cover for a cleaner who drops out (revision ${cover.revision}). It stays in charge of who is asked and when you hear. Only its answer time comes from here, for places lost from now on.` });
  return out;
}

// ── What the time between visits would change ────────────────────────────────────────────────────

const LOOK_AHEAD_DAYS = 14;
const VISITS_READ = 200;

/**
 * Which cleaners the time between visits, with the drive, would leave out of the visits at homes in the next two weeks,
 * who are not left out now. Visits already accepted are never changed; this is about who could be asked.
 */
async function travelImpact(ctx: Ctx, draft: Rules, now: number) {
  const company = ctx.company;
  const jobs = (
    await ctx.db
      .query("jobs")
      .withIndex("by_company_start", (q) => q.eq("companyId", company._id).gte("startsAt", now).lt("startsAt", now + LOOK_AHEAD_DAYS * DAY))
      .take(VISITS_READ)
  ).filter((job) => job.status === "scheduled");
  const cleaners = await ctx.db
    .query("cleaners")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "ready"))
    .take(200);
  const places = new Map<string, { home: boolean; point: Point | null; postalCode: string }>();
  const held = new Map<string, { startsAt: number; endsAt: number; propertyId: Id<"properties">; jobId: Id<"jobs"> }[]>();
  for (const job of jobs) {
    if (!places.has(job.propertyId)) {
      const property = await ctx.db.get(job.propertyId);
      places.set(job.propertyId, { home: property !== null && segmentOfKind(property.kind) === "residential", point: pointOf(property), postalCode: property?.address.postalCode.trim().toUpperCase() ?? "" });
    }
    for (const row of await ctx.db.query("assignments").withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", job._id)).take(20)) {
      if (row.status !== "accepted" && row.status !== "offered") continue;
      held.set(row.cleanerId, [...(held.get(row.cleanerId) ?? []), { startsAt: job.startsAt, endsAt: job.endsAt, propertyId: job.propertyId, jobId: job._id }]);
    }
  }
  const current = rulesNow(company);
  const drives = new Map<string, number | null>();
  const drive = async (a: Id<"properties">, b: Id<"properties">) => {
    const key = [a, b].sort().join(":");
    if (!drives.has(key)) drives.set(key, await driveBetween(ctx, company._id, places.get(a)!.point, places.get(b)!.point));
    return drives.get(key)!;
  };
  const visits: { jobId: Id<"jobs">; startsAt: number; cleaners: { name: string; reason: string }[] }[] = [];
  const affected = new Set<string>();
  const homes = jobs.filter((job) => places.get(job.propertyId)!.home);
  for (const job of homes) {
    const span = { startsAt: job.startsAt, endsAt: job.endsAt };
    const out: { name: string; reason: string }[] = [];
    for (const cleaner of cleaners) {
      const mine = held.get(cleaner._id) ?? [];
      // Already on this visit, or asked about it: there is nothing to ask them.
      if (mine.some((other) => other.jobId === job._id)) continue;
      const near = mine.filter((other) => other.startsAt < job.endsAt + DAY / 4 && other.endsAt > job.startsAt - DAY / 4);
      if (near.length === 0 || near.some((other) => overlaps(other, span))) continue;
      if (!cleaner.serviceAreas.includes(places.get(job.propertyId)!.postalCode) || job.requiredSkills.some((skill) => !cleaner.skills.includes(skill))) continue;
      const others: Parameters<typeof tooClose>[0] = [];
      for (const other of near) others.push({ startsAt: other.startsAt, endsAt: other.endsAt, samePlace: other.propertyId === job.propertyId, driveMinutes: draft.policy.driveTime || current.policy.driveTime ? await drive(other.propertyId, job.propertyId) : null });
      const check = (rules: Rules) => tooClose(others, { span, travelBufferMinutes: rules.settings.travelBufferMinutes, driveTime: rules.policy.driveTime === true });
      const reason = check(current) === null ? check(draft) : null;
      if (reason) {
        out.push({ name: cleaner.name, reason });
        affected.add(cleaner._id);
      }
    }
    if (out.length) visits.push({ jobId: job._id, startsAt: job.startsAt, cleaners: out });
  }
  return { days: LOOK_AHEAD_DAYS, visitsAtHomes: homes.length, visits: visits.slice(0, 10), visitsAffected: visits.length, cleanersAffected: affected.size, unmapped: new Set(homes.filter((job) => places.get(job.propertyId)!.point === null).map((job) => job.propertyId as string)).size, truncated: jobs.length === VISITS_READ };
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

/** The playbook as it stands: whether it is on, the rules homes run on, Selestial's preset, and what limits each value has. */
export const view = companyQuery({
  args: {},
  handler: async (ctx) => {
    const playbook = ctx.company.residentialPlaybook ?? null;
    const by = playbook ? await ctx.db.get(playbook.updatedBy) : null;
    const reminders = await authorityFor(ctx, ctx.companyId, SEND_REMINDER);
    return {
      /** Null until an Owner first applies it. Turned off, what was set is kept here and applies to nothing. */
      applied: playbook ? { on: playbook.on, revision: playbook.revision, appliedAt: playbook.appliedAt, updatedAt: playbook.updatedAt, by: by?.companyId === ctx.companyId ? by.name : null } : null,
      /** What homes run on now. */
      rules: rulesNow(ctx.company),
      saved: playbook ? { settings: playbook.settings, policy: { ...rulesNow(ctx.company).policy, ...playbook.policy } } : null,
      preset: { settings: RESIDENTIAL_PRESET.settings, policy: { ...rulesNow(ctx.company).policy, ...RESIDENTIAL_PRESET.policy } },
      canEdit: ctx.role === "owner",
      /** Whether each text about a visit waits for a person, goes on its own, or doesn't go. */
      reminders: reminders.kind === "level" ? reminders.level : reminders.kind === "paused" ? ("paused" as const) : ("off" as const),
      limits: { ...POLICY_LIMITS, offerWindowMinutes: DISPATCH_LIMITS.offerWindowMinutes, travelBufferMinutes: DISPATCH_LIMITS.travelBufferMinutes },
      texts: { standard: STANDARD_TEXTS, fields: TEXT_FIELDS, max: TEXT_MAX },
      timezone: ctx.company.timezone,
    };
  },
});

/** What these rules would do, with nothing sent: three example mornings, each text as worded, the counts, who else messages, and who the drive would rule out. */
export const preview = companyQuery({
  args: { ...rulesArgs, asOf: v.number() },
  handler: async (ctx, args) => {
    const company = ctx.company;
    let draft: Rules;
    try {
      draft = checkedRules(company, { settings: args.settings, policy: args.policy });
    } catch (error) {
      const message = (error as { data?: { message?: unknown } }).data?.message;
      if (typeof message !== "string") throw error;
      return { ok: false as const, problem: message };
    }
    const show = (rules: Rules) => {
      const seen = withPlaybook(company, rules);
      return { settings: dispatchSettings(seen), policy: dispatchPolicy(seen) };
    };
    // Ten in the morning, two days out, on the company's clock.
    const startsAt = addLocalDays(startOfLocalDay(args.asOf, company.timezone), 2, company.timezone) + 10 * 60 * 60_000;
    const mornings = examples(startsAt, show(draft), true);
    const words = { company: { name: company.name, timezone: company.timezone }, job: { startsAt, endsAt: startsAt + 2 * 60 * 60_000, serviceType: "Standard clean", arrivalWindowMinutes: 0, requiredCrew: 2 }, cleaner: "Alex Kim" };
    const policy = show(draft).policy;
    const link = (body: string) => body.replace("{link}", "[their own link]");
    const texts: Record<TextKey, { on: boolean; body: string }> = {
      reconfirm: { on: policy.reconfirmLeadMinutes > 0, body: link(reconfirmSms({ ...words, own: policy.texts.reconfirm })) },
      reminder: { on: policy.reminderEnabled, body: link(reminderSms({ ...words, own: policy.texts.reminder })) },
      departure: { on: policy.departureLeadMinutes > 0, body: link(departureSms({ ...words, own: policy.texts.departure })) },
      checkInNudge: { on: true, body: link(checkInNudgeSms({ ...words, own: policy.texts.checkInNudge })) },
    };
    return {
      ok: true as const,
      timezone: company.timezone,
      examples: mornings,
      texts: TEXT_KEYS.map((key) => ({ key, ...texts[key] })),
      /** Texts one cleaner gets for one visit, now and under these rules: when it goes to plan, and at the most. */
      counts: { now: textCounts(startsAt, show(rulesNow(company)), true), then: textCounts(startsAt, show(draft), true) },
      conflicts: await alreadyCovered(ctx),
      travel: await travelImpact(ctx, draft, args.asOf),
    };
  },
});

// ── Saving ───────────────────────────────────────────────────────────────────────────────────────

/** The playbook as the history keeps it. */
const kept = (playbook: Playbook | undefined) => (playbook?.on ? { on: true, settings: playbook.settings, policy: playbook.policy } : { on: false });

async function save(ctx: MutationCtx & MemberAccess, input: Rules, expectedRevision: number | null): Promise<{ revision: number }> {
  const current = ctx.company.residentialPlaybook;
  if ((current?.revision ?? null) !== expectedRevision) throw userError("Someone else changed this playbook since you opened it. Look at it again before you save.", "conflict");
  const now = Date.now();
  const rules = checkedRules(ctx.company, input);
  // A step that starts now applies from now: visits whose time for it has already passed are not sent it.
  const wasOn = stepsOn(current?.on ? withPlaybook(ctx.company, current).dispatchPolicy! : (ctx.company.dispatchPolicy ?? {}));
  const isOn = stepsOn(rules.policy);
  const since: Partial<Record<PlaybookStep, number>> = { ...current?.since };
  for (const step of Object.keys(isOn) as PlaybookStep[]) if (isOn[step] && !wasOn[step]) since[step] = now;
  const next: Playbook = { on: true, revision: (current?.revision ?? 0) + 1, appliedAt: current?.on ? current.appliedAt : now, updatedAt: now, updatedBy: ctx.member._id, ...rules, ...(Object.keys(since).length ? { since } : {}) };
  await ctx.db.patch(ctx.companyId, { residentialPlaybook: next });
  await keepVersion(ctx, { companyId: ctx.companyId, agent: "dispatch", memberId: ctx.member._id, before: { homes: kept(current) }, after: { homes: { on: true, ...rules } } });
  await recordEvent(ctx, { companyId: ctx.companyId, type: current?.on ? "company.residential_playbook_changed" : "company.residential_playbook_applied", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { revision: next.revision } });
  return { revision: next.revision };
}

/** Applies the playbook, or saves an edit to it. `expectedRevision` is what the screen showed: null when it was never applied. */
export const apply = ownerMutation({
  fullPlan: true,
  args: { ...rulesArgs, expectedRevision: v.union(v.number(), v.null()) },
  handler: async (ctx, args) => save(ctx, { settings: args.settings, policy: args.policy }, args.expectedRevision),
});

/**
 * Takes the playbook off. Homes go back to the company's own rules at once, for visits already booked too. Offers already
 * out keep the time they gave, and nothing already sent is taken back.
 */
export const turnOff = ownerMutation({
  fullPlan: true,
  args: { expectedRevision: v.number() },
  handler: async (ctx, args) => {
    const current = ctx.company.residentialPlaybook;
    if (!current?.on) return null;
    if (current.revision !== args.expectedRevision) throw userError("Someone else changed this playbook since you opened it. Look at it again before you turn it off.", "conflict");
    await ctx.db.patch(ctx.companyId, { residentialPlaybook: { ...current, on: false, revision: current.revision + 1, updatedAt: Date.now(), updatedBy: ctx.member._id } });
    await keepVersion(ctx, { companyId: ctx.companyId, agent: "dispatch", memberId: ctx.member._id, before: { homes: kept(current) }, after: { homes: { on: false } } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "company.residential_playbook_turned_off", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { revision: current.revision } });
    return null;
  },
});
