/**
 * HQ › Release notes (docs/releases/00-runbook.md): drafting product news, choosing who each note is for, and approving
 * exact words to be published, or published and emailed. Reading and drafting need "releases.edit". Everything that lets an
 * email go (approving, resuming, turning sending on) needs "releases.approve", with a second factor from the last ten
 * minutes. Stopping needs only "releases.edit": anyone who can see a mistake can stop it.
 *
 * Nothing here changes the public changelog. An approval waits until the reviewed release that carries the approved words is
 * live, and the worker (convex/releaseWorker.ts) reads the public page to know it. No recipient is ever listed here: only
 * counts, and examples with made-up readers.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { isTimezone } from "./lib/availability";
import { staffMutation, staffQuery } from "./lib/builders";
import { CHANGELOG, type ChangelogEntry } from "./lib/docs/changelog";
import { entryRevision, newestFirst, publicEntry } from "./lib/docs/releaseNotes";
import { userError } from "./lib/errors";
import { audit } from "./lib/growth/records";
import { allow } from "./lib/rateLimit";
import { estimateFor, wordsOf } from "./lib/releases/audience";
import { approvalDigest, buttonFor, destinations, editionEmail, editionProblems, headFor, plainSubject, type Item } from "./lib/releases/content";
import { EDITABLE, FINAL, kick, type Edition } from "./lib/releases/editions";
import { EXAMPLE_READERS, FEATURE_CHOICES, featureName } from "./lib/releases/readers";
import { fits, ruleWords, suggestedRule } from "./lib/releases/rules";
import { FURTHEST, LIVE_WITHIN, nextMonthly, nextWeekly, sendTimeWords, WINDOW } from "./lib/releases/schedule";
import { approvalModeValidator, editionKindValidator, itemValidator, reachValidator, releaseAudienceValidator } from "./lib/releases/schema";
import { ensureSettings, origins, readiness, releaseSettings, sendingOpen } from "./lib/releases/settings";
import { capabilitiesOf } from "./lib/support/catalog";

const EDIT = "releases.edit" as const;
const APPROVE = "releases.approve" as const;
const MINUTE = 60_000;
/** For a preview on a deployment that doesn’t know its own hosts. Nothing can be sent from one. */
const EXAMPLE_ORIGINS = { docs: "https://docs.selestial.io", app: "https://app.selestial.io", site: "https://www.selestial.io" };
const people = (count: number) => (count === 1 ? "1 person" : `${count} people`);

const nameOf = async (ctx: QueryCtx, id: Id<"staff"> | undefined) => {
  const staff = id ? await ctx.db.get(id) : null;
  return staff ? staff.name || staff.email : null;
};

async function editionOr404(ctx: QueryCtx | MutationCtx, id: Id<"releaseEditions">): Promise<Edition> {
  const edition = await ctx.db.get(id);
  if (!edition) throw userError("That edition no longer exists.");
  return edition;
}

/** Where an edition stands with the public changelog, said apart from its email. */
function publicationOf(edition: Edition) {
  const live = new Map(CHANGELOG.map((entry) => [entry.id, entryRevision(entry)]));
  const inRelease = edition.items.every((item) => live.get(item.entry.id) === entryRevision(item.entry));
  const { state, words, checkedAt, liveAt } = edition.publication;
  return { state, words: words ?? null, checkedAt: checkedAt ?? null, liveAt: liveAt ?? null, inRelease };
}

const nameOfEdition = (edition: Edition) => headFor(wordsOf(edition), edition.items).subject || "Untitled";

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

export const overview = staffQuery({
  capability: EDIT,
  args: {},
  handler: async (ctx) => {
    const settings = await releaseSettings(ctx);
    const rows = await ctx.db.query("releaseEditions").withIndex("by_created").order("desc").take(60);
    const open = await sendingOpen(ctx, settings);
    const caps = capabilitiesOf(ctx.staff);
    return {
      editions: rows.map((row) => ({
        id: row._id,
        kind: row.kind,
        audience: row.audience,
        reach: row.reach ?? null,
        status: row.status,
        name: nameOfEdition(row),
        notes: row.items.length,
        mode: row.approval?.mode ?? null,
        sendAt: row.approval?.sendAt ?? row.sendAt ?? null,
        sendWords: (row.approval?.sendAt ?? row.sendAt) ? sendTimeWords((row.approval?.sendAt ?? row.sendAt)!, row.approval?.timezone ?? settings.timezone) : null,
        hold: row.hold?.reason ?? null,
        publication: publicationOf(row),
        updatedAt: row.updatedAt,
      })),
      sending: { open: open.ok, words: open.ok ? "Approved update emails can go." : open.words, on: settings.sending, paused: settings.paused ? { reason: settings.paused.reason, at: settings.paused.at, by: await nameOf(ctx, settings.paused.by) } : null },
      published: newestFirst(CHANGELOG)
        .slice(0, 40)
        .map((entry) => ({ entry: publicEntry(entry), rule: suggestedRule(entry) ?? null })),
      can: { approve: caps.has(APPROVE) },
    };
  },
});

/** What happened to an edition's emails. Counts only. "Accepted" is the email service taking it; "delivered" is its report that it arrived. */
async function results(ctx: QueryCtx, id: Id<"releaseEditions">) {
  const most = 5000;
  const rows = await ctx.db
    .query("releaseDeliveries")
    .withIndex("by_edition_address", (q) => q.eq("editionId", id))
    .take(most + 1);
  const count = (fits: (row: Doc<"releaseDeliveries">) => boolean) => rows.reduce((sum, row) => sum + (fits(row) ? 1 : 0), 0);
  const why = new Map<string, number>();
  for (const row of rows) if (row.reason && (row.state === "failed" || row.state === "skipped" || row.state === "unconfirmed" || row.state === "bounced")) why.set(row.reason, (why.get(row.reason) ?? 0) + 1);
  return {
    total: rows.length,
    waiting: count((row) => row.state === "queued" || row.state === "sending"),
    accepted: count((row) => row.acceptedAt !== undefined),
    delivered: count((row) => row.deliveredAt !== undefined),
    bounced: count((row) => row.state === "bounced"),
    complained: count((row) => row.complainedAt !== undefined),
    failed: count((row) => row.state === "failed"),
    unconfirmed: count((row) => row.state === "unconfirmed"),
    skipped: count((row) => row.state === "skipped"),
    clicked: count((row) => row.clickedAt !== undefined),
    unsubscribed: count((row) => row.unsubscribedAt !== undefined),
    reasons: [...why].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([words, times]) => ({ words, times })),
    partial: rows.length > most,
  };
}

export const get = staffQuery({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await ctx.db.get(args.editionId);
    if (!edition) return null;
    const settings = await releaseSettings(ctx);
    const words = wordsOf(edition);
    const live = new Map(CHANGELOG.map((entry) => [entry.id, entryRevision(entry)]));
    const caps = capabilitiesOf(ctx.staff);
    const { approval } = edition;
    // Published, and never meant as an email: finished, whatever its status still says.
    const published = approval?.mode === "publish_only" && edition.publication.state === "live";
    return {
      id: edition._id,
      name: nameOfEdition(edition),
      kind: edition.kind,
      audience: edition.audience,
      reach: edition.reach ?? null,
      status: edition.status,
      revision: edition.revision,
      subject: edition.subject,
      preheader: edition.preheader,
      intro: edition.intro,
      cta: edition.cta ?? null,
      /** What stands in for a field left empty. */
      fallback: { ...plainSubject(edition.kind, edition.items), cta: edition.items.length ? buttonFor({ ...words, cta: undefined }, edition.items) : null },
      items: edition.items.map((item) => ({ ...item, rule: item.rule ?? null, evidence: item.evidence ?? null, published: live.get(item.entry.id) === entryRevision(item.entry), ruleWords: ruleWords(item.rule, edition.audience, featureName) })),
      problems: editionProblems(words, CHANGELOG),
      /** Every page the email opens, at the address it will use. */
      destinations: destinations(words, origins() ?? EXAMPLE_ORIGINS),
      features: FEATURE_CHOICES,
      sendAt: edition.sendAt ?? null,
      timezone: settings.timezone,
      sendWords: edition.sendAt ? sendTimeWords(edition.sendAt, settings.timezone) : null,
      approval: approval ? { by: await nameOf(ctx, approval.by), at: approval.at, mode: approval.mode, sendWords: approval.sendAt ? sendTimeWords(approval.sendAt, approval.timezone) : null, untilWords: sendTimeWords(approval.until, approval.timezone), eligible: approval.eligible, excluded: approval.excluded, audienceWords: approval.audienceWords } : null,
      publication: publicationOf(edition),
      hold: edition.hold ?? null,
      pausedFrom: edition.pausedFrom ?? null,
      sending: await sendingOpen(ctx, settings, edition.reach),
      results: edition.startedAt !== undefined ? await results(ctx, edition._id) : null,
      preparedBy: edition.createdBy ? await nameOf(ctx, edition.createdBy) : "Prepared on schedule",
      can: { edit: EDITABLE.includes(edition.status), approve: caps.has(APPROVE) && EDITABLE.includes(edition.status), pause: ["approved", "scheduled", "sending"].includes(edition.status) && !published, withdraw: approval !== undefined && edition.startedAt === undefined && !published && !FINAL.includes(edition.status), resume: caps.has(APPROVE) && edition.status === "paused", cancel: !FINAL.includes(edition.status) && !published },
    };
  },
});

/** How many it would reach now, how many not and why, and each different email that would go. Read apart from `get`: it is the slow part. */
export const audience = staffQuery({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await ctx.db.get(args.editionId);
    if (!edition) return null;
    const words = wordsOf(edition);
    const estimate = await estimateFor(ctx, words, edition._id);
    return { ...estimate, versions: estimate.versions.map((version) => ({ count: version.count, all: version.entryIds.length === edition.items.length, subject: headFor(words, pick(edition.items, version.entryIds)).subject, titles: pick(edition.items, version.entryIds).map((item) => item.entry.title) })) };
  },
});

const pick = (items: readonly Item[], ids: readonly string[]) => items.filter((item) => ids.includes(item.entry.id));

/** The email as made-up readers would get it. Its links are the real ones; the unsubscribe link in it does nothing. */
export const preview = staffQuery({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await ctx.db.get(args.editionId);
    if (!edition) return null;
    const words = wordsOf(edition);
    const at = origins() ?? EXAMPLE_ORIGINS;
    const frame = { origins: at, preferencesUrl: `${at.app}/app/settings/notifications`, ...(edition.reach ? {} : { unsubscribeUrl: `${at.site}/n/unsubscribe#example` }) };
    const mail = (items: Item[]) => (items.length ? { ...editionEmail(words, items, frame), titles: items.map((item) => item.entry.title) } : null);
    return [
      { id: "all", label: "Someone who gets every note", email: mail([...edition.items]) },
      ...EXAMPLE_READERS.map((reader) => ({ id: reader.id, label: reader.label, email: mail(edition.items.filter((item) => fits(item.rule, edition.audience, reader.facts))) })),
    ];
  },
});

export const settings = staffQuery({
  capability: EDIT,
  args: {},
  handler: async (ctx) => {
    const row = await releaseSettings(ctx);
    const ready = await readiness(ctx);
    return { sending: row.sending, paused: row.paused ? { reason: row.paused.reason, at: row.paused.at } : null, timezone: row.timezone, weekly: row.weekly, monthly: row.monthly, ready, allReady: ready.every((check) => check.ok), can: { approve: capabilitiesOf(ctx.staff).has(APPROVE) } };
  },
});

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────

/** The words given for a note already public are always the public ones: this never holds a second version of them. */
function cleanItems(items: readonly Item[]): Item[] {
  const live = new Map(CHANGELOG.map((entry) => [entry.id, entry]));
  return items.map(({ entry, rule, evidence }) => ({ entry: trimmed(live.get(entry.id) ?? entry), ...(rule ? { rule } : {}), ...(evidence && (evidence.note.trim() || evidence.availableOn) ? { evidence: { availableOn: evidence.availableOn.trim(), note: evidence.note.trim().slice(0, 500), ...(evidence.reference?.trim() ? { reference: evidence.reference.trim().slice(0, 300) } : {}) } } : {}) }));
}

function trimmed(entry: ChangelogEntry): ChangelogEntry {
  return publicEntry({ ...entry, id: entry.id.trim(), title: entry.title.trim(), body: entry.body.trim(), who: entry.who?.trim() || undefined, steps: entry.steps?.map((step) => step.trim()).filter(Boolean), links: entry.links.map((link) => ({ label: link.label.trim(), href: link.href.trim() })) });
}

export const create = staffMutation({
  capability: EDIT,
  args: { kind: editionKindValidator, audience: releaseAudienceValidator, reach: v.optional(reachValidator), entryIds: v.array(v.string()) },
  handler: async (ctx, args): Promise<Id<"releaseEditions">> => {
    const now = Date.now();
    const settings = await ensureSettings(ctx);
    const chosen = newestFirst(CHANGELOG).filter((entry) => args.entryIds.includes(entry.id) && entry.audience === args.audience);
    const items = chosen.map((entry) => ({ entry: publicEntry(entry), ...(suggestedRule(entry) ? { rule: suggestedRule(entry)! } : {}) }));
    const sendAt = args.kind === "weekly" ? nextWeekly(now, settings.timezone, settings.weekly) : args.kind === "monthly" ? nextMonthly(now, settings.timezone, settings.monthly) : undefined;
    const id = await ctx.db.insert("releaseEditions", { kind: args.kind, audience: args.audience, ...(args.reach ? { reach: args.reach } : {}), key: "", status: "draft", subject: "", preheader: "", intro: "", items, revision: 1, ...(sendAt ? { sendAt } : {}), publication: { state: "not_checked" }, createdBy: ctx.staff._id, updatedBy: ctx.staff._id, createdAt: now, updatedAt: now });
    await ctx.db.patch(id, { key: `by-hand:${id}` });
    await audit(ctx, ctx.staff._id, "release_drafted", `${args.reach ? "service notice" : args.kind}, ${args.audience}, ${items.length} notes`);
    return id;
  },
});

/** Any change makes a new revision and takes away an approval. What is approved, sending or finished can't be changed. */
export const save = staffMutation({
  capability: EDIT,
  args: {
    editionId: v.id("releaseEditions"),
    revision: v.number(),
    subject: v.string(),
    preheader: v.string(),
    intro: v.string(),
    cta: v.optional(v.object({ label: v.string(), href: v.string() })),
    items: v.array(itemValidator),
    sendAt: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const edition = await editionOr404(ctx, args.editionId);
    if (!EDITABLE.includes(edition.status)) throw userError("This edition is approved. Take the approval back first, then change it.");
    if (edition.revision !== args.revision) throw userError("Someone else changed this edition since you opened it. Read their version first.");
    if (args.items.length > 12) throw userError("That’s more notes than one email holds.");
    const cta = args.cta && (args.cta.label.trim() || args.cta.href.trim()) ? { label: args.cta.label.trim(), href: args.cta.href.trim() } : undefined;
    await ctx.db.patch(edition._id, { subject: args.subject.trim().slice(0, 200), preheader: args.preheader.trim().slice(0, 300), intro: args.intro.trim().slice(0, 1000), cta, items: cleanItems(args.items), sendAt: args.sendAt, revision: edition.revision + 1, approval: undefined, publication: { state: "not_checked" }, status: "draft", hold: undefined, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    return { revision: edition.revision + 1 };
  },
});

export const submit = staffMutation({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await editionOr404(ctx, args.editionId);
    if (edition.status !== "draft") return null;
    await ctx.db.patch(edition._id, { status: "needs_review", updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "release_submitted", `${nameOfEdition(edition)} (revision ${edition.revision})`);
    return null;
  },
});

/**
 * One person's explicit yes, to one revision, one audience and one time, and to publication alone or with an email. The
 * revision and the count shown on their screen come with it, so nobody approves what they weren't looking at.
 */
export const approve = staffMutation({
  capability: APPROVE,
  args: { editionId: v.id("releaseEditions"), revision: v.number(), mode: approvalModeValidator, sendAt: v.optional(v.number()), eligible: v.number() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const edition = await editionOr404(ctx, args.editionId);
    // Pressing it twice is one approval.
    if (edition.approval && edition.approval.revision === args.revision && edition.approval.mode === args.mode && !EDITABLE.includes(edition.status)) return null;
    if (!EDITABLE.includes(edition.status)) throw userError("This edition isn’t waiting for an approval.");
    if (edition.revision !== args.revision) throw userError("This edition changed since you opened it. Read it again, then approve it.");
    const words = wordsOf(edition);
    const problems = editionProblems(words, CHANGELOG);
    if (problems.length) throw userError(problems[0]);
    const settings = await ensureSettings(ctx);
    let sendAt: number | undefined;
    let estimate = { eligible: 0, excluded: 0 };
    if (args.mode !== "publish_only") {
      const open = await sendingOpen(ctx, settings, edition.reach);
      if (!open.ok) throw userError(`An email can’t be approved yet. ${open.words}`);
      if (args.mode === "schedule") {
        sendAt = args.sendAt;
        if (sendAt === undefined || sendAt < now + 5 * MINUTE || sendAt > now + FURTHEST) throw userError("Choose a time at least five minutes and at most 60 days from now.");
      }
      estimate = await estimateFor(ctx, words, edition._id);
      if (estimate.eligible === 0) throw userError("Nobody would get this email. Publish only, or change who it is for.");
      if (estimate.eligible !== args.eligible) throw userError(`This now reaches ${people(estimate.eligible)}, not the ${args.eligible} you were shown. Look again, then approve it.`);
    }
    const how = { mode: args.mode, sendAt, timezone: settings.timezone };
    const until = sendAt !== undefined ? sendAt + WINDOW : now + (args.mode === "publish_only" ? FURTHEST : LIVE_WITHIN);
    const audienceWords = [...new Set(words.items.map((item) => ruleWords(item.rule, words.audience, featureName)))].join("; ");
    const digest = approvalDigest(words, how);
    await ctx.db.patch(edition._id, {
      status: args.mode === "schedule" ? "scheduled" : "approved",
      approval: { by: ctx.staff._id, at: now, revision: edition.revision, digest, ...how, until, eligible: estimate.eligible, excluded: estimate.excluded, audienceWords: audienceWords.slice(0, 600) },
      publication: { state: "not_checked" },
      hold: undefined,
      updatedAt: now,
    });
    await audit(ctx, ctx.staff._id, args.mode === "publish_only" ? "release_approved_publish_only" : "release_approved_email", `${nameOfEdition(edition)} (revision ${edition.revision}), ${args.mode === "publish_only" ? "publication only" : `${people(estimate.eligible)}, ${sendAt ? sendTimeWords(sendAt, settings.timezone) : "when it is live"}. For: ${audienceWords.slice(0, 200)}`}. Fingerprint ${digest.slice(0, 16)}`);
    await ctx.scheduler.runAfter(0, internal.releaseWorker.check, { editionId: edition._id });
    if (sendAt !== undefined) await ctx.scheduler.runAt(sendAt, internal.releaseWorker.check, { editionId: edition._id });
    return null;
  },
});

/** Before anything went: back to a draft that can be changed, with no approval. */
export const withdraw = staffMutation({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await editionOr404(ctx, args.editionId);
    if (edition.startedAt !== undefined || FINAL.includes(edition.status)) throw userError("This edition has already started going. Pause it or cancel the rest instead.");
    if (EDITABLE.includes(edition.status)) return null;
    await ctx.db.patch(edition._id, { status: "needs_review", approval: undefined, pausedFrom: undefined, hold: undefined, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "release_approval_withdrawn", nameOfEdition(edition));
    return null;
  },
});

export const pause = staffMutation({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions"), reason: v.string() },
  handler: async (ctx, args) => {
    const edition = await editionOr404(ctx, args.editionId);
    if (edition.status !== "approved" && edition.status !== "scheduled" && edition.status !== "sending") return null;
    const now = Date.now();
    const reason = args.reason.trim().slice(0, 200) || "Paused";
    await ctx.db.patch(edition._id, { status: "paused", pausedFrom: edition.status, hold: { at: now, reason }, updatedBy: ctx.staff._id, updatedAt: now });
    await audit(ctx, ctx.staff._id, "release_paused", `${nameOfEdition(edition)}: ${reason}`);
    return null;
  },
});

/** Goes on from where it stopped, once the public page has been read again. A time that passed meanwhile needs a new approval. */
export const resume = staffMutation({
  capability: APPROVE,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await editionOr404(ctx, args.editionId);
    if (edition.status !== "paused") return null;
    const now = Date.now();
    await ctx.db.patch(edition._id, { status: edition.pausedFrom ?? "approved", pausedFrom: undefined, hold: undefined, publication: { ...edition.publication, state: "not_checked" }, updatedBy: ctx.staff._id, updatedAt: now });
    await audit(ctx, ctx.staff._id, "release_resumed", nameOfEdition(edition));
    await ctx.scheduler.runAfter(0, internal.releaseWorker.check, { editionId: edition._id });
    return null;
  },
});

/** Final. What went stays sent; nobody else gets it, and its notes can go in a later digest. */
export const cancel = staffMutation({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    const edition = await editionOr404(ctx, args.editionId);
    if (FINAL.includes(edition.status)) return null;
    const now = Date.now();
    await ctx.db.patch(edition._id, { status: "canceled", pausedFrom: undefined, hold: undefined, finishedAt: now, updatedBy: ctx.staff._id, updatedAt: now });
    await audit(ctx, ctx.staff._id, "release_canceled", nameOfEdition(edition));
    return null;
  },
});

export const checkNow = staffMutation({
  capability: EDIT,
  args: { editionId: v.id("releaseEditions") },
  handler: async (ctx, args) => {
    if (!(await allow(ctx, `release-check:${ctx.staff._id}`, 30, 60 * MINUTE))) throw userError("That’s a lot of checks in an hour. It is also checked every five minutes by itself.");
    await ctx.scheduler.runAfter(0, internal.releaseWorker.check, args);
    return null;
  },
});

// ── Settings ─────────────────────────────────────────────────────────────────────────────────────

const minuteOk = (minute: number) => Number.isInteger(minute) && minute >= 0 && minute < 24 * 60;

export const saveSettings = staffMutation({
  capability: APPROVE,
  args: { timezone: v.string(), weekly: v.object({ prepare: v.boolean(), weekday: v.number(), minute: v.number() }), monthly: v.object({ prepare: v.boolean(), minute: v.number() }) },
  handler: async (ctx, args) => {
    if (!isTimezone(args.timezone)) throw userError("That time zone isn’t recognised.");
    if (!minuteOk(args.weekly.minute) || !minuteOk(args.monthly.minute) || !Number.isInteger(args.weekly.weekday) || args.weekly.weekday < 0 || args.weekly.weekday > 6) throw userError("Choose a day and a time.");
    const row = await ensureSettings(ctx);
    await ctx.db.patch(row._id, { ...args, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "release_settings", `${args.timezone}; weekly drafts ${args.weekly.prepare ? "on" : "off"}, monthly drafts ${args.monthly.prepare ? "on" : "off"}`);
    return null;
  },
});

/** On only when everything it needs is in place, and only by typing it. Editions approved before stay as they were approved. */
export const setSending = staffMutation({
  capability: APPROVE,
  args: { on: v.boolean(), confirm: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const row = await ensureSettings(ctx);
    if (args.on) {
      if (args.confirm !== "SEND") throw userError("Type SEND to let approved product news go.");
      const missing = (await readiness(ctx)).filter((check) => !check.ok);
      if (missing.length) throw userError(`Not ready yet. ${missing[0].label}: ${missing[0].words}`);
    }
    await ctx.db.patch(row._id, { sending: args.on, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, args.on ? "release_sending_on" : "release_sending_off", args.on ? "Every check passed" : "Turned off");
    if (args.on) await kickAll(ctx);
    return null;
  },
});

/** The stop for everything, at once. An email already handed to the email service can't be called back. */
export const pauseAll = staffMutation({
  capability: EDIT,
  args: { reason: v.string() },
  handler: async (ctx, args) => {
    const row = await ensureSettings(ctx);
    const reason = args.reason.trim().slice(0, 200) || "Paused";
    await ctx.db.patch(row._id, { paused: { by: ctx.staff._id, at: Date.now(), reason }, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "release_all_paused", reason);
    return null;
  },
});

export const resumeAll = staffMutation({
  capability: APPROVE,
  args: {},
  handler: async (ctx) => {
    const row = await ensureSettings(ctx);
    if (!row.paused) return null;
    await ctx.db.patch(row._id, { paused: undefined, updatedBy: ctx.staff._id, updatedAt: Date.now() });
    await audit(ctx, ctx.staff._id, "release_all_resumed", `Lifted: ${row.paused.reason}`);
    await kickAll(ctx);
    return null;
  },
});

async function kickAll(ctx: MutationCtx) {
  const sending = await ctx.db
    .query("releaseEditions")
    .withIndex("by_status", (q) => q.eq("status", "sending"))
    .take(20);
  for (const edition of sending) await kick(ctx, edition._id, Date.now());
}
