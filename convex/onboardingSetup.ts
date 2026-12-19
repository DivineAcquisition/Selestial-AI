/**
 * Team › Cleaners › Onboarding setup: the company's guided onboarding, for the Owner to configure and for
 * the office to follow. The content (what each step shows) is versioned here; which steps a worker has and
 * what an unmet one holds up stay in the requirement template (convex/requirements.ts), so there is one
 * definition of each and the cleaner's page, the profile, reminders and Dispatch agree.
 *
 * Publishing a new version never resets anyone by itself. For each part that changed, the Owner decides
 * whether people who already completed it must do it again, and the decision is kept with the version.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { DOC_TYPES } from "./lib/agreements/catalog";
import { companyMutation, companyQuery, managerQuery, ownerMutation, ownerQuery, type MemberAccess } from "./lib/builders";
import { agreementForWorker, completedModules, journeyOf, payoutOf, trainingOf } from "./lib/cleaners/guided";
import { syncHandoffRequirement } from "./lib/cleaners/handoff";
import { askedSupplies, DEFAULT_CONTENT, normalizeContent, onboardingContentValidator, fingerprint, PAY_METHOD_WORDS, PART_WORDS, partsOf, publishedOf, type OnboardingContent } from "./lib/cleaners/onboarding";
import { agreementTypeFor, companyDefinitions, companyCleaners, companyFacts, liveDefinitions, pinOf, readinessOf } from "./lib/cleaners/records";
import { diffRules, effectWords, normalizeRules, rulesFingerprint } from "./lib/cleaners/draft";
import { readiness } from "./lib/cleaners/readiness";
import { onboardingJourney } from "./lib/cleaners/steps";
import { applyTemplate } from "./lib/cleaners/enroll";
import { ruleSnapshotValidator, type Engagement } from "./lib/cleaners/schema";
import { DEFAULT_DEFINITIONS, fromSnapshot, resolveFor, toSnapshot, type RuleSnapshot } from "./lib/cleaners/settings";
import { bindsTo, requireSame } from "./lib/finance/confirm";
import { TAX_STATE_WORDS } from "./lib/cleaners/tax";
import { STEP_STATE_WORDS, JOURNEY_WORDS } from "./lib/cleaners/steps";
import { linkToken, linkUrl } from "./lib/sales/links";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { isManager, isOwner } from "./lib/roles";
import { optionalText } from "./lib/text";
import { fileUrl } from "./lib/files/intake";

async function configRows(ctx: { db: Parameters<Parameters<typeof companyQuery>[0]["handler"]>[0]["db"]; companyId: Doc<"companies">["_id"] }) {
  return ctx.db
    .query("onboardingConfigs")
    .withIndex("by_company_version", (q) => q.eq("companyId", ctx.companyId))
    .order("desc")
    .take(50);
}

/** The live rules as snapshots: the company's saved rows (retired ones included), or the starting template. */
async function liveRules(ctx: QueryCtx & MemberAccess): Promise<RuleSnapshot[]> {
  const rows = await ctx.db.query("requirementDefinitions").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId)).take(200);
  if (rows.length === 0) return (await liveDefinitions(ctx, ctx.company)).map((def) => toSnapshot(def));
  return rows
    .map((row) => toSnapshot({ ...row, isDefault: false }, row.status))
    .sort((a, b) => a.order - b.order || a.key.localeCompare(b.key));
}

const WORKFORCE_TYPES = DOC_TYPES.filter((type) => type.category === "workforce").map((type) => type.key);

function checkRules(rules: RuleSnapshot[], content: OnboardingContent) {
  return normalizeRules(rules, { agreementTypes: WORKFORCE_TYPES, requiredModules: content.training.modules.filter((m) => m.required).length });
}

function draftOf(rows: Doc<"onboardingConfigs">[]) {
  return rows.find((row) => row.status === "draft") ?? null;
}

/** Refuses a write that was based on a draft someone else has changed, published or discarded since. */
function requireRevision(draft: Doc<"onboardingConfigs"> | null, revision: number | null): void {
  const current = draft ? (draft.revision ?? 0) : null;
  if (current !== revision) throw userError(draft ? "Another owner changed this draft since you opened it. Load their version, or save yours over it." : "This draft was published or discarded since you opened it. Reload to start from what is published.", "conflict");
}

/** The setup screen: what is in force, the draft if there is one, and what publishing it would change. */
export const get = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await configRows(ctx);
    const published = publishedOf(rows);
    const draft = draftOf(rows);
    const before = partsOf(published.content);
    const after = draft ? partsOf(draft.content) : before;
    const definitions = await companyDefinitions(ctx, ctx.company);
    const saved = (await ctx.db.query("requirementDefinitions").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId)).take(1)).length > 0;
    const keys = new Set(definitions.map((def) => def.key));
    const live = await liveRules(ctx);
    const draftRules = draft?.rules ?? live;
    const updatedBy = draft?.updatedBy ? await ctx.db.get(draft.updatedBy) : null;
    const owner = isOwner(ctx.role);
    return {
      published: { version: published.version, content: published.content, publishedAt: published.publishedAt, reack: published.reack },
      draft: draft
        ? {
            content: draft.content,
            rules: draftRules,
            revision: draft.revision ?? 0,
            updatedAt: draft.updatedAt,
            updatedBy: updatedBy?.name ?? null,
            mine: draft.updatedBy === ctx.member._id,
            // Someone published, or changed the rules outside this draft, since it started: publishing would undo that.
            stale: (draft.baseVersion !== undefined && draft.baseVersion !== published.version) || (draft.rulesBase !== undefined && draft.rulesBase !== rulesFingerprint(live)),
            problems: [...normalizeContent(draft.content).problems, ...checkRules(draftRules, draft.content).problems],
          }
        : null,
      rules: live,
      ruleChanges: draft ? diffRules(live, checkRules(draftRules, draft.content).rules) : [],
      changed: Object.keys(after)
        .filter((key) => after[key] !== before[key] && keys.has(key))
        .map((key) => ({ key, label: PART_WORDS[key] ?? key })),
      history: rows.filter((row) => row.status !== "draft" && !(row.version === 0 && row.baseline)).map((row) => ({ version: row.version, publishedAt: row.publishedAt ?? null, changes: row.changes ?? [], ruleChanges: row.ruleChanges ?? [], note: row.note ?? null })),
      template: {
        startingTemplate: ctx.company.cleaners?.startingTemplate ?? "v1",
        saved,
        steps: definitions.map((def) => ({ key: def.key, label: def.label, kind: def.kind, effect: def.effect, appliesTo: def.appliesTo, officeReview: def.officeReview ?? false, reviewer: def.reviewer, description: def.description ?? null, validForDays: def.validForDays ?? null, providedBy: def.providedBy ?? null, forServices: def.forServices, cleanerCompletes: def.cleanerCompletes, agreementDocType: def.agreementDocType ?? null })),
      },
      /** Selestial's suggested checklist, to preview and adopt through the draft. */
      suggested: DEFAULT_DEFINITIONS.map((def) => toSnapshot(def)),
      agreementTypes: DOC_TYPES.filter((type) => type.category === "workforce").map((type) => ({ key: type.key, label: type.label })),
      payMethods: Object.entries(PAY_METHOD_WORDS).map(([id, words]) => ({ id, ...words })),
      defaults: DEFAULT_CONTENT,
      mayEdit: owner,
    };
  },
});

/**
 * What a new worker of one relationship would be asked to do under a set of rules: the draft being edited (sent as
 * it stands on screen, saved or not) or what is published. Worked out by the same readiness and journey functions
 * the worker's own page uses, from a synthetic new person with nothing done yet. Reads nothing personal and
 * changes nothing.
 */
export const previewJourney = companyQuery({
  args: { engagement: v.union(v.literal("contractor"), v.literal("employee"), v.literal("subcontractor")), rules: v.optional(v.array(ruleSnapshotValidator)), requiredModules: v.number(), asOf: v.number() },
  handler: async (ctx, args) => {
    const source = args.rules ?? (await liveRules(ctx));
    const definitions = fromSnapshot(source.slice(0, 200).map((rule) => ({ ...rule, status: rule.status ?? "active" }))).map((def) => resolveFor(def, args.engagement));
    const rows = definitions.filter((def) => def.appliesTo.includes(args.engagement)).map((def) => ({ key: def.key, status: "not_started" as const }));
    const readinessNow = readiness({ definitions, rows, facts: { status: "onboarding", engagement: args.engagement, weeklyWindows: 0, serviceAreas: 0, agreements: [{ docType: "*", state: "sent" }] }, now: args.asOf });
    const journey = onboardingJourney(readinessNow.requirements, { agreementToSign: true, agreementSignedByWorker: false, taxNeedsWorker: args.engagement === "contractor", trainingModules: args.requiredModules, readiness: readinessNow.state });
    return {
      journey,
      effects: readinessNow.requirements.map((view) => {
        const def = definitions.find((d) => d.key === view.key)!;
        return { key: view.key, label: view.label, kind: view.kind, effect: view.effect, words: effectWords(def), cleanerCompletes: view.cleanerCompletes };
      }),
      summary: readinessNow.summary,
    };
  },
});

/**
 * Saves the Owner's draft: the content and the rules together, so they are previewed, reviewed and published as
 * one. Nothing reaches a cleaner, and no live rule changes, until it is published. `revision` is the draft the
 * editor last saw (null when it started from what is published); a save based on anything older is refused.
 */
export const saveDraft = ownerMutation({
  args: { content: onboardingContentValidator, rules: v.optional(v.array(ruleSnapshotValidator)), revision: v.optional(v.union(v.number(), v.null())) },
  handler: async (ctx, args) => {
    const { content, problems } = normalizeContent(args.content);
    const rows = await configRows(ctx);
    const draft = draftOf(rows);
    // Older editors send no revision: they keep working, without the conflict check.
    if (args.revision !== undefined) requireRevision(draft, args.revision);
    const live = await liveRules(ctx);
    const checked = args.rules ? checkRules(args.rules, content) : null;
    const now = Date.now();
    const revision = (draft?.revision ?? 0) + 1;
    const rules = checked?.rules ?? draft?.rules;
    if (draft) await ctx.db.patch(draft._id, { content, rules, revision, updatedAt: now, updatedBy: ctx.member._id });
    else await ctx.db.insert("onboardingConfigs", { companyId: ctx.companyId, version: -1, status: "draft", content, rules, reack: {}, revision, baseVersion: publishedOf(rows).version, rulesBase: rulesFingerprint(live), updatedAt: now, updatedBy: ctx.member._id });
    return { problems: [...problems, ...(checked?.problems ?? [])], revision, savedAt: now };
  },
});

export const discardDraft = ownerMutation({
  args: { revision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const draft = draftOf(await configRows(ctx));
    if (draft && args.revision !== undefined) requireRevision(draft, args.revision);
    if (draft) {
      await ctx.db.delete(draft._id);
      await recordEvent(ctx, { companyId: ctx.companyId, type: "onboarding.draft_discarded", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    }
    return null;
  },
});

/** Writes the draft's rules over the company's rows: changed rows patched, new ones added, missing ones retired. */
async function applyRules(ctx: MutationCtx & MemberAccess, rules: RuleSnapshot[], live: RuleSnapshot[]) {
  let rows = await ctx.db.query("requirementDefinitions").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId)).take(200);
  const now = Date.now();
  if (rows.length === 0) {
    // The starting template becomes the company's own rows, exactly as it was, before the draft is applied.
    for (const rule of live) await ctx.db.insert("requirementDefinitions", { companyId: ctx.companyId, ...rule, updatedBy: ctx.member._id, updatedAt: now });
    rows = await ctx.db.query("requirementDefinitions").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId)).take(200);
  }
  const wanted = new Set(rules.map((rule) => rule.key));
  for (const rule of rules) {
    const row = rows.find((item) => item.key === rule.key);
    const wordsChanged = rule.kind === "acknowledgment" && row && (row.description ?? "").trim() !== (rule.description ?? "").trim();
    const fields = { ...rule, wordsChangedAt: wordsChanged ? now : (row?.wordsChangedAt ?? rule.wordsChangedAt), updatedBy: ctx.member._id, updatedAt: now };
    if (row) {
      if (fingerprint(toSnapshot({ ...row, isDefault: false }, row.status)) !== fingerprint({ ...rule, wordsChangedAt: fields.wordsChangedAt })) await ctx.db.patch(row._id, fields);
    } else await ctx.db.insert("requirementDefinitions", { companyId: ctx.companyId, ...fields });
  }
  for (const row of rows) if (!wanted.has(row.key) && row.status === "active") await ctx.db.patch(row._id, { status: "retired", updatedBy: ctx.member._id, updatedAt: now });
}

/**
 * Publishes the draft as the next version, content and rules together, in one transaction. Refused when the
 * draft changed since it was reviewed, when another version was published or the rules were changed outside it
 * since it started, or when anything in it is incomplete. People already added keep the version they follow;
 * the new one reaches them only through "apply to existing people". `again` names the changed parts that people
 * moved to this version must do again; every other completion stands.
 */
export const publish = ownerMutation({
  args: { again: v.array(v.string()), note: v.optional(v.string()), revision: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const rows = await configRows(ctx);
    const draft = draftOf(rows);
    if (!draft) throw userError("There is no draft to publish.");
    if (args.revision !== undefined) requireRevision(draft, args.revision);
    const published = publishedOf(rows);
    const live = await liveRules(ctx);
    if (draft.baseVersion !== undefined && draft.baseVersion !== published.version) throw userError(`Version ${published.version} was published after this draft started. Review the draft again before publishing.`, "conflict");
    if (draft.rules && draft.rulesBase !== undefined && draft.rulesBase !== rulesFingerprint(live)) throw userError("The checklist was changed outside this draft after it started. Review the draft again before publishing, so that change isn't undone.", "conflict");
    const { content, problems } = normalizeContent(draft.content);
    const checked = draft.rules ? checkRules(draft.rules, content) : null;
    const all = [...problems, ...(checked?.problems ?? [])];
    if (all.length) throw userError(all.join(" "));
    const before = partsOf(published.content);
    const after = partsOf(content);
    const changedKeys = Object.keys(after).filter((key) => after[key] !== before[key]);
    const ruleChanges = checked ? diffRules(live, checked.rules) : [];
    const version = Math.max(0, ...rows.filter((row) => row.status !== "draft").map((row) => row.version)) + 1;
    const now = Date.now();
    // The version being replaced keeps the rules it had, so everyone pinned to it keeps exactly those. The first
    // time, it also becomes the baseline that people added before versioned rules follow.
    const hasBaseline = rows.some((row) => row.baseline);
    const current = rows.find((row) => row.status === "published" && row.version === published.version);
    if (current && !current.rules) await ctx.db.patch(current._id, { rules: live, ...(hasBaseline ? {} : { baseline: true }) });
    else if (!current && !rows.some((row) => row.version === 0 && row.status !== "draft")) await ctx.db.insert("onboardingConfigs", { companyId: ctx.companyId, version: 0, status: "superseded", content: published.content, reack: {}, rules: live, ...(hasBaseline ? {} : { baseline: true }), note: "What was in force before the first published version.", updatedAt: now });
    if (checked) await applyRules(ctx, checked.rules, live);
    const rulesNow = await liveRules(ctx);
    const reack = { ...published.reack };
    for (const key of args.again) if (changedKeys.includes(key)) reack[key] = version;
    for (const row of rows.filter((item) => item.status === "published")) await ctx.db.patch(row._id, { status: "superseded" });
    const changes = changedKeys.map((key) => ({ key, label: PART_WORDS[key] ?? key, again: args.again.includes(key) }));
    const grouped = new Map<string, { key: string; label: string; words: string; roles: Engagement[] }>();
    for (const change of ruleChanges) {
      const id = `${change.key}:${change.change}:${change.details.join("|")}`;
      const row = grouped.get(id) ?? { key: change.key, label: change.label, words: `${change.change === "added" ? "Added" : change.change === "removed" ? "Removed" : "Changed"}: ${change.details.join("; ")}`, roles: [] };
      row.roles.push(change.role);
      grouped.set(id, row);
    }
    await ctx.db.patch(draft._id, { version, status: "published", content, reack, changes, rules: rulesNow, ruleChanges: [...grouped.values()].slice(0, 60), note: optionalText(args.note, "Note", 300), publishedBy: ctx.member._id, publishedAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "onboarding.published", actor: byMember(ctx), subject: { table: "onboardingConfigs", id: draft._id }, data: { version, askedAgain: changes.filter((c) => c.again).length, ruleChanges: ruleChanges.length } });
    return { version, changes, ruleChanges: [...grouped.values()] };
  },
});

/**
 * Moves a company that never saved its own template onto the guided starting template. People already
 * onboarding keep every record; new steps apply to new people, and to others only when applied on purpose.
 * Kept for older screens: the editor adopts the suggestion through its draft instead.
 */
export const useGuided = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const saved = (await ctx.db.query("requirementDefinitions").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId)).take(1)).length > 0;
    if (saved) throw userError("Your company has its own checklist. Use \"Restore Selestial's template\" on the checklist to add the guided steps.");
    await ctx.db.patch(ctx.companyId, { cleaners: { ...(ctx.company.cleaners ?? {}), startingTemplate: "guided" } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "onboarding.guided_template", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId } });
    return null;
  },
});

// ── Applying a published version to people already added ─────────────────────────────────────────

type Impact = { cleanerId: Id<"cleaners">; name: string; engagement: Engagement; from: number; newSteps: string[]; again: string[]; work: "unchanged" | "loses" | "gains"; payment: "unchanged" | "loses" | "gains"; blockers: string[] };

async function impacts(ctx: QueryCtx & MemberAccess, only: Id<"cleaners">[] | null): Promise<{ to: number; people: Impact[] }> {
  const facts = await companyFacts(ctx, ctx.company);
  const to = facts.versions.current.onboarding.version;
  const people: Impact[] = [];
  const cleaners = only ? (await Promise.all(only.map((id) => owned(ctx, id)))) : await companyCleaners(ctx, ctx.companyId);
  const now = Date.now();
  for (const cleaner of cleaners) {
    if (cleaner.status === "ended") continue;
    const from = pinOf(cleaner, facts.versions);
    if (from === to) continue;
    const rows = facts.requirements.get(cleaner._id) ?? [];
    const have = new Set(rows.map((row) => row.key));
    const current = facts.versions.current.definitions.filter((def) => def.appliesTo.includes(cleaner.engagement));
    const newSteps = current.filter((def) => !have.has(def.key));
    const before = readinessOf(cleaner, facts, ctx.company, now);
    const moved = { ...cleaner, onboardingVersion: to };
    const added = newSteps.map((def) => ({ _id: `new:${def.key}`, _creationTime: now, companyId: ctx.companyId, cleanerId: cleaner._id, key: def.key, status: "not_started", updatedAt: now }) as unknown as Doc<"workerRequirements">);
    const after = readinessOf(moved, { ...facts, requirements: new Map([[cleaner._id, [...rows, ...added]]]) }, ctx.company, now);
    const reack = facts.versions.current.onboarding.reack;
    const again = rows.filter((row) => row.status === "accepted" && (reack[row.key] ?? 0) > from).map((row) => current.find((def) => def.key === row.key)?.label ?? row.key);
    const shift = (a: boolean, b: boolean) => (a === b ? "unchanged" : a ? "loses" : "gains") as Impact["work"];
    people.push({ cleanerId: cleaner._id, name: cleaner.name, engagement: cleaner.engagement, from, newSteps: newSteps.map((def) => def.label), again, work: shift(before.eligible, after.eligible), payment: shift(before.payoutReady, after.payoutReady), blockers: after.blockers.map((view) => view.label) });
  }
  return { to, people: people.sort((a, b) => a.name.localeCompare(b.name)) };
}

async function applyFacts(impact: { to: number; people: Impact[] }) {
  return { to: impact.to, people: impact.people.map((p) => `${p.cleanerId}:${p.from}:${p.newSteps.length}:${p.again.length}:${p.work}:${p.payment}`).join(",") };
}

/** Who is on an earlier version, and exactly what moving each of them would change. Nothing is changed here. */
export const applyPreview = ownerQuery({
  args: { cleanerIds: v.optional(v.array(v.id("cleaners"))) },
  handler: async (ctx, args) => {
    const impact = await impacts(ctx, args.cleanerIds ?? null);
    return {
      to: impact.to,
      people: impact.people,
      counts: { people: impact.people.length, losesWork: impact.people.filter((p) => p.work === "loses").length, losesPayment: impact.people.filter((p) => p.payment === "loses").length, newSteps: impact.people.filter((p) => p.newSteps.length).length, again: impact.people.filter((p) => p.again.length).length },
      bindsTo: await bindsTo("onboarding.apply", await applyFacts(impact)),
    };
  },
});

/**
 * Moves the chosen people onto the published version, exactly as previewed: anything that changed since the
 * preview refuses the whole request. Each person's new steps are added and the move is recorded on their
 * history. Nobody is reset: what they completed stands, except parts the version asked to be done again.
 */
export const applyToExisting = ownerMutation({
  args: { cleanerIds: v.array(v.id("cleaners")), bindsTo: v.string() },
  handler: async (ctx, args) => {
    if (args.cleanerIds.length === 0) throw userError("Choose who to apply it to.");
    if (args.cleanerIds.length > 200) throw userError("Apply to up to 200 people at a time.");
    const impact = await impacts(ctx, args.cleanerIds);
    await requireSame(args.bindsTo, "onboarding.apply", await applyFacts(impact));
    let steps = 0;
    for (const person of impact.people) {
      const cleaner = (await ctx.db.get(person.cleanerId))!;
      await ctx.db.patch(cleaner._id, { onboardingVersion: impact.to, updatedAt: Date.now() });
      steps += await applyTemplate(ctx, ctx.company, { ...cleaner, onboardingVersion: impact.to }, byMember(ctx));
      await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.onboarding_version_applied", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id }, data: { from: person.from, to: impact.to, newSteps: person.newSteps.length, again: person.again.length } });
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "onboarding.applied_to_existing", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { version: impact.to, people: impact.people.length, steps } });
    return { moved: impact.people.length, steps };
  },
});

// ── One cleaner, for the office ──────────────────────────────────────────────────────────────────

/** The same steps the cleaner sees, with what the office needs to act on each. Sensitive parts follow role. */
export const forCleaner = managerQuery({
  args: { cleanerId: v.id("cleaners"), asOf: v.number() },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    const g = await journeyOf(ctx, ctx.company, cleaner, args.asOf);
    const owner = isOwner(ctx.role);
    const payout = await payoutOf(ctx, ctx.companyId, cleaner._id);
    const equipment = g.readiness.requirements.find((view) => view.kind === "equipment");
    const suppliesRow = equipment ? g.rows.find((row) => row.key === equipment.key) : undefined;
    const answers = suppliesRow?.evidence?.supplies;
    const asked = askedSupplies(g.onboarding.content);
    const trainingKey = g.readiness.requirements.find((view) => view.kind === "training")?.key;
    const done = completedModules(await trainingOf(ctx, ctx.companyId, cleaner._id), (trainingKey && g.onboarding.reack[trainingKey]) || 0);
    const signer = g.agreement?.request?.signers.find((s) => s.email === ctx.member.email.trim().toLowerCase() && s.status !== "signed");
    return {
      journey: { ...g.journey, words: JOURNEY_WORDS[g.journey.state] },
      stepWords: STEP_STATE_WORDS,
      phoneVerifiedAt: cleaner.phoneVerified?.at ?? null,
      agreement: g.agreement ? { id: g.agreement.agreement._id, title: g.agreement.agreement.title, workflow: g.agreement.agreement.workflow, workerSignedAt: g.agreement.signer?.signature?.at ?? null, youCanCountersign: Boolean(signer) } : null,
      supplies: answers ? { have: asked.filter((item) => answers[item.id] === "have").map((item) => item.label), missing: asked.filter((item) => answers[item.id] === "missing").map((item) => item.label) } : null,
      training: g.onboarding.content.training.modules.map((module) => ({ key: module.key, title: module.title, required: module.required, completed: done.has(module.key) })),
      payout: payout ? { method: PAY_METHOD_WORDS[payout.method].label, status: payout.status, handle: owner ? (payout.handle ?? null) : null, mailingAddress: owner ? (payout.mailingAddress ?? null) : null, recordedAt: payout.recordedAt } : null,
      tax: g.readiness.requirements.some((view) => view.kind === "tax")
        ? {
            status: g.tax?.status ?? (g.taxPlan.form === "w9" ? "awaiting_information" : "not_applicable"),
            words: TAX_STATE_WORDS[g.tax?.status ?? (g.taxPlan.form === "w9" ? "awaiting_information" : "not_applicable")],
            reason: g.taxPlan.form === "none" ? g.taxPlan.reason : g.taxKeyReady ? null : "Secure tax collection is not set up on this deployment (TAX_ID_KEY), so nothing is asked of the worker yet.",
            problem: owner ? (g.tax?.problem ?? null) : null,
            legalName: owner ? (g.tax?.legalName ?? null) : null,
            tinLast4: owner ? (g.tax?.tinLast4 ?? null) : null,
            hasDocument: Boolean(g.tax?.documentId),
          }
        : null,
      mayConfirmPay: owner,
    };
  },
});

/** Finance's decision: the worker's pay preference is right and may be used. Payments are still made in Team Pay. */
export const confirmPayout = ownerMutation({
  args: { cleanerId: v.id("cleaners") },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    const payout = await payoutOf(ctx, ctx.companyId, cleaner._id);
    if (!payout) throw userError("They have not chosen how to be paid yet.");
    const now = Date.now();
    if (payout.status !== "confirmed") await ctx.db.patch(payout._id, { status: "confirmed", confirmedBy: ctx.member._id, confirmedAt: now });
    const defs = (await companyDefinitions(ctx, ctx.company)).filter((def) => def.kind === "payment");
    for (const def of defs) {
      const row = (await ctx.db.query("workerRequirements").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id).eq("key", def.key)).take(1))[0];
      if (!row || row.status === "accepted" || row.status === "waived") continue;
      await ctx.db.patch(row._id, { status: "accepted", reviewedAt: now, reviewedBy: ctx.member._id, acceptedAt: now, reviewNote: `${PAY_METHOD_WORDS[payout.method].label} confirmed in Revenue.`, updatedAt: now });
      await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.requirement_accepted", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id }, data: { key: def.key } });
      await syncHandoffRequirement(ctx, cleaner, def.key, true, byMember(ctx), "Pay preference confirmed.");
    }
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.payout_preference_confirmed", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id }, data: { method: payout.method } });
    return null;
  },
});

/** A short-lived address for the finished tax document, for the Owner. Each download is recorded. */
export const taxDocument = ownerMutation({
  args: { cleanerId: v.id("cleaners") },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    const doc = (await ctx.db.query("taxDocuments").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id)).take(1))[0];
    if (!doc?.documentId || doc.status !== "completed") throw userError("The document is not ready.");
    const url = await fileUrl(ctx, doc.documentId);
    if (!url) throw userError("The document is no longer available.");
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.tax_document_downloaded", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id } });
    return { url };
  },
});

/** Tries again to make a document that failed. The worker's answers and certification are reused, never remade. */
export const retryTaxDocument = ownerMutation({
  args: { cleanerId: v.id("cleaners") },
  handler: async (ctx, args) => {
    await retryTaxDocumentFor(ctx, (await owned(ctx, args.cleanerId))._id);
    return null;
  },
});

/**
 * Tries the failed tax document again: shared with Help & Support's fixes (convex/lib/support/fixes.ts). The
 * worker's answers and certification are reused, never remade.
 */
export async function retryTaxDocumentFor(ctx: MutationCtx & { companyId: Id<"companies"> }, cleanerId: Id<"cleaners">): Promise<void> {
  const doc = (await ctx.db.query("taxDocuments").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleanerId)).take(1))[0];
  if (!doc || doc.status !== "failed" || !doc.certification) throw userError("There is nothing to try again.");
  await ctx.db.patch(doc._id, { status: "preparing", problem: undefined, updatedAt: Date.now() });
  await ctx.scheduler.runAfter(0, internal.cleanerOnboarding.prepareTaxDocument, { docId: doc._id });
}

/** Your own signing link for the worker's agreement, when you are a signer who has not signed. You sign as yourself. */
export const countersignLink = companyMutation({
  args: { cleanerId: v.id("cleaners") },
  handler: async (ctx, args) => {
    if (!isManager(ctx.role)) throw userError("Your role cannot sign for the company.", "not_allowed");
    const cleaner = await owned(ctx, args.cleanerId);
    const defs = await companyDefinitions(ctx, ctx.company);
    const def = defs.find((item) => item.kind === "agreement");
    const onboarding = (await journeyOf(ctx, ctx.company, cleaner, Date.now())).onboarding;
    const a = await agreementForWorker(ctx, ctx.company, cleaner, onboarding, def ? agreementTypeFor(def, cleaner.engagement, onboarding) : undefined);
    if (!a?.request) throw userError("There is no signing request open for their agreement.");
    const email = ctx.member.email.trim().toLowerCase();
    const link = (await ctx.db.query("agreementSigningLinks").withIndex("by_company_request", (q) => q.eq("companyId", ctx.companyId).eq("requestId", a.request!._id)).take(20)).find((row) => row.signerEmail === email);
    if (!link) throw userError("You are not a signer on this agreement. The person named as the company's signer signs it.");
    if (link.signature) throw userError("You have already signed it.");
    const token = await linkToken("sign", link.publicId);
    if (!token) throw userError("Signing links are not set up on this deployment.");
    return { url: linkUrl("sign", token) };
  },
});

/** How many people in the company have completed each versioned part, so a republish decision is informed. */
export const completions = managerQuery({
  args: {},
  handler: async (ctx) => {
    const cleaners = await companyCleaners(ctx, ctx.companyId);
    const rows = await ctx.db.query("workerRequirements").withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId)).take(15000);
    const live = new Set(cleaners.map((c) => c._id as string));
    const out: Record<string, number> = {};
    for (const row of rows) if (live.has(row.cleanerId) && row.status === "accepted" && PART_WORDS[row.key]) out[row.key] = (out[row.key] ?? 0) + 1;
    return out;
  },
});
