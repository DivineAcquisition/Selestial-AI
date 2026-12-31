/**
 * Migration tutorials: which ones an owner may see, what they did with them, and the staff controls that
 * publish, flag and re-point them (lib/tutorials/catalog.ts holds the tutorials themselves).
 *
 * Only a published tutorial is ever returned to an owner. A tutorial whose media is missing is returned
 * without media, so a screen shows its written steps instead of a player that cannot play.
 *
 * Analytics: a tutorial event says which tutorial, where, and what happened. Nothing about the file, the
 * rows or the owner's answers is accepted. A completed video is not evidence that anyone exported anything.
 */
import { v } from "convex/values";

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { companyMutation, companyQuery, staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, notFound } from "./lib/errors";
import { userError } from "./lib/errors";
import { capabilitiesOf } from "./lib/support/catalog";
import { allow } from "./lib/rateLimit";
import { optionalText } from "./lib/text";
import { LIBRARY_REVIEW_DAYS, reviewDue, SETUP_SERIES, TUTORIALS, tutorialById, WRITTEN_CRITERIA, WRITTEN_MAX_AGE_DAYS, type Media, type State, type Tutorial } from "./lib/tutorials/catalog";
import { checkGuideWords, contentRow, contentRows, dayOf, effectiveTutorial, liveWords, wordsOf } from "./lib/tutorials/content";
import { LESSONS_FOR_REVIEW } from "./lib/tutorials/lessons";
import { activeConfig } from "./lib/texting/case";
import { businessSettingsOf } from "./lib/settings/business";
import { guideWordsValidator, mediaValidator, placementValidator, stateValidator, tutorialEventValidator, TUTORIAL_EVENTS } from "./lib/tutorials/schema";

type Settings = Doc<"tutorialSettings">;

async function settingsMap(ctx: QueryCtx): Promise<Map<string, Settings>> {
  const rows = await ctx.db.query("tutorialSettings").take(500);
  return new Map(rows.map((row) => [row.tutorialId, row]));
}

function effective(tutorial: Tutorial, settings: Settings | undefined): { state: State; media: Media | null; reportedAt: number | null } {
  return { state: settings?.state ?? tutorial.defaultState, media: settings?.media ?? tutorial.media, reportedAt: settings?.reportedAt ?? null };
}

/** A media address must be https, or a path on Selestial's own site. */
function checkMedia(media: Media) {
  for (const value of [media.video, media.poster, media.captions, ...(media.transcript ? [media.transcript] : [])]) {
    if (!/^https:\/\/[^\s]+$/.test(value) && !/^\/[^\s]*$/.test(value)) throw userError("Media addresses must start with https:// or /.");
  }
  if (!Number.isInteger(media.version) || media.version < 1) throw userError("The media version must be a whole number from 1.");
  if (media.durationSeconds <= 0 || media.durationSeconds > 600) throw userError("The duration must be from 1 to 600 seconds.");
}

/**
 * Published tutorials, as an owner sees them. The catalog's own fields plus the media in force, and whether
 * someone reported the steps as changed and staff have not looked yet.
 */
export const published = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsMap(ctx);
    const contents = await contentRows(ctx);
    // Staff may place a tutorial at more screens through the forms configuration; never fewer than the catalog's.
    const { config } = await activeConfig(ctx);
    return TUTORIALS.flatMap((base) => {
      const row = settings.get(base.id);
      const now = effective(base, row);
      if (now.state !== "published") return [];
      // A help library guide reads in the words staff last published, if any.
      const tutorial = effectiveTutorial(base, contents.get(base.id));
      const extra = config.tutorials.filter((entry) => entry.tutorialId === tutorial.id).map((entry) => entry.placement as Tutorial["placements"][number]);
      // How it was checked, said plainly: a walkthrough followed in a real account, a written guide checked against
      // the platform's documentation, or a help guide checked against Selestial's own screens on its review date.
      const guide = tutorial.library ? ("library" as const) : tutorial.interfaceVerifiedOn ? ("walkthrough" as const) : ("written" as const);
      // A help guide past its review date stays readable but says so: outdated steps never pass silently as current.
      const overdue = tutorial.library ? reviewDue(tutorial.library.reviewedOn, Date.now()) : false;
      return [{ ...tutorial, placements: [...new Set([...tutorial.placements, ...extra])], media: guide === "walkthrough" ? now.media : null, guide, reported: now.reportedAt !== null, overdue }];
    });
  },
});

/**
 * Whether each setup guide's task is done, read from the company's own records at this moment. Watching a guide
 * never counts: the getting-started lists show this beside each guide, so "Done" always means the work exists.
 */
export const setupStatus = companyQuery({
  args: {},
  handler: async (ctx) => {
    const company = await ctx.db.get(ctx.companyId);
    const business = company ? businessSettingsOf(company) : { serviceAreas: [], hours: [] };
    const liveService = await ctx.db.query("services").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active")).first();
    const client = await ctx.db.query("customers").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "active")).first();
    const cleaner = await ctx.db.query("cleaners").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "ready")).first();
    const inboxes = await ctx.db.query("mailboxConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(20);
    const texting = await ctx.db.query("textingRequests").withIndex("by_company_requested", (q) => q.eq("companyId", ctx.companyId)).order("desc").first();
    const quo = await ctx.db.query("quoConnections").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).first();
    const activation = await ctx.db.query("activations").withIndex("by_company_started", (q) => q.eq("companyId", ctx.companyId)).first();
    const form = await ctx.db.query("bookingExperiences").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "published")).first();
    const booking = await ctx.db.query("bookings").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", "confirmed")).first();
    const done: Record<string, boolean> = {
      "setup-company": business.serviceAreas.length > 0 || business.hours.length > 0,
      "setup-services": Boolean(liveService),
      "setup-clients": Boolean(client),
      "setup-cleaners": Boolean(cleaner),
      "setup-communication": inboxes.some((row) => row.status === "connected" && row.provider !== "mock") || texting?.status === "active" || quo?.status === "ready",
      "setup-agents": Boolean(activation),
      "setup-booking-form": Boolean(form),
      "setup-first-booking": Boolean(booking),
    };
    return SETUP_SERIES.map((tutorial) => ({ id: tutorial.id, done: done[tutorial.id] ?? false }));
  },
});

const WELCOME_ID = "setup-company";

/** Every company this person belongs to, this one included. An invited person who never signed in has no id. */
async function ownMemberships(ctx: QueryCtx, member: Doc<"members">): Promise<Doc<"members">[]> {
  if (!member.userId) return [member];
  return ctx.db
    .query("members")
    .withIndex("by_user", (q) => q.eq("userId", member.userId))
    .take(50);
}

/**
 * Whether the getting-started video should open by itself. Once per person, for good: not again on another device, in a
 * private window, in their next company or when the video is re-recorded. Before December 26, 2026 only the browser
 * remembered it, so an opening recorded then counts too.
 */
export const welcome = companyQuery({
  args: {},
  handler: async (ctx): Promise<boolean> => {
    if (ctx.support || ctx.role !== "owner") return false;
    for (const row of await ownMemberships(ctx, ctx.member)) {
      if (row.welcomeVideoAt !== undefined) return false;
      if (row.role !== "owner") continue;
      const opened = await ctx.db
        .query("tutorialEvents")
        .withIndex("by_company_tutorial", (q) => q.eq("companyId", row.companyId).eq("tutorialId", WELCOME_ID).eq("kind", "opened"))
        .first();
      if (opened) return false;
    }
    return true;
  },
});

/** The getting-started video opened by itself for this person. The first time is kept. */
export const welcomeShown = companyMutation({
  anyArea: true,
  args: {},
  handler: async (ctx) => {
    if (!ctx.support && ctx.member.welcomeVideoAt === undefined) await ctx.db.patch(ctx.member._id, { welcomeVideoAt: Date.now() });
    return null;
  },
});

/** Where the signed-in person is in each tutorial's written steps, so they can pick up where they left off. */
export const progress = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("tutorialProgress")
      .withIndex("by_member_tutorial", (q) => q.eq("memberId", ctx.member._id))
      .take(200);
    const contents = await contentRows(ctx);
    const versionOf = (id: string) => {
      const tutorial = tutorialById(id);
      return tutorial ? effectiveTutorial(tutorial, contents.get(id)).contentVersion : null;
    };
    return rows.filter((row) => row.companyId === ctx.companyId && versionOf(row.tutorialId) === row.contentVersion).map((row) => ({ tutorialId: row.tutorialId, done: row.done, completedAt: row.completedAt ?? null }));
  },
});

/** Ticks or unticks one written step. Progress from an older version of the steps is started over, not misapplied. */
export const markStep = companyMutation({
  anyArea: true,
  args: { tutorialId: v.string(), step: v.number(), done: v.boolean() },
  handler: async (ctx, args) => {
    if (ctx.support) return null;
    const found = tutorialById(args.tutorialId);
    if (!found) throw userError("That tutorial is not in the catalog.");
    const tutorial = effectiveTutorial(found, await contentRow(ctx, found.id));
    if (!Number.isInteger(args.step) || args.step < 0 || args.step >= tutorial.steps.length) throw userError("That step isn't in this tutorial.");
    const row = await ctx.db
      .query("tutorialProgress")
      .withIndex("by_member_tutorial", (q) => q.eq("memberId", ctx.member._id).eq("tutorialId", tutorial.id))
      .first();
    const base = row && row.contentVersion === tutorial.contentVersion && row.companyId === ctx.companyId ? row.done : [];
    const done = [...new Set(args.done ? [...base, args.step] : base.filter((n) => n !== args.step))].sort((a, b) => a - b);
    const completedAt = done.length === tutorial.steps.length ? Date.now() : undefined;
    if (row) await ctx.db.patch(row._id, { companyId: ctx.companyId, contentVersion: tutorial.contentVersion, done, completedAt, updatedAt: Date.now() });
    else await ctx.db.insert("tutorialProgress", { companyId: ctx.companyId, memberId: ctx.member._id, tutorialId: tutorial.id, contentVersion: tutorial.contentVersion, done, completedAt, updatedAt: Date.now() });
    return null;
  },
});

/**
 * Every tutorial's state, without its content: lets a screen say honestly that a walkthrough exists but is
 * not ready, and offer the platform's own article instead.
 */
export const availability = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsMap(ctx);
    return TUTORIALS.map((tutorial) => ({ id: tutorial.id, published: effective(tutorial, settings.get(tutorial.id)).state === "published" }));
  },
});

export const track = companyMutation({
  anyArea: true,
  args: { tutorialId: v.string(), kind: tutorialEventValidator, placement: placementValidator },
  handler: async (ctx, args) => {
    if (!tutorialById(args.tutorialId)) throw userError("That tutorial is not in the catalog.");
    // A busy player can send many events; an owner's own use is never refused, only thinned.
    if (!(await allow(ctx, `tutorial:${ctx.companyId}`, 120, 60_000))) return null;
    await ctx.db.insert("tutorialEvents", { companyId: ctx.companyId, tutorialId: args.tutorialId, kind: args.kind, placement: args.placement, at: Date.now() });
    return null;
  },
});

/** An owner says the steps no longer match. Staff see it; the tutorial is flagged until they review it. */
export const reportOutdated = companyMutation({
  anyArea: true,
  args: { tutorialId: v.string(), placement: placementValidator, note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const tutorial = tutorialById(args.tutorialId);
    if (!tutorial) throw userError("That tutorial is not in the catalog.");
    if (!(await allow(ctx, `tutorial-report:${ctx.companyId}`, 5, 3_600_000))) throw userError("Thanks, we already have your report.", "limit");
    const now = Date.now();
    const settings = await ctx.db.query("tutorialSettings").withIndex("by_tutorial", (q) => q.eq("tutorialId", tutorial.id)).first();
    const media = settings?.media ?? tutorial.media;
    const version = effectiveTutorial(tutorial, await contentRow(ctx, tutorial.id)).contentVersion;
    await ctx.db.insert("tutorialReports", { tutorialId: tutorial.id, companyId: ctx.companyId, note: optionalText(args.note?.trim() || undefined, "The note", 1000), contentVersion: version, mediaVersion: media?.version, status: "open", createdAt: now });
    if (settings) await ctx.db.patch(settings._id, { reportedAt: now });
    else await ctx.db.insert("tutorialSettings", { tutorialId: tutorial.id, state: tutorial.defaultState, reportedAt: now, updatedBy: "owner report", updatedAt: now });
    await ctx.db.insert("tutorialEvents", { companyId: ctx.companyId, tutorialId: tutorial.id, kind: "reported_outdated", placement: args.placement, at: now });
    return null;
  },
});

// ── Staff ─────────────────────────────────────────────────────────────────────────────────────────

/** Every tutorial with its state, media, open reports and verification, for the staff panel. */
export const staffList = staffQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsMap(ctx);
    const contents = await contentRows(ctx);
    const open = await ctx.db.query("tutorialReports").withIndex("by_status", (q) => q.eq("status", "open")).take(500);
    const at = Date.now();
    return TUTORIALS.map((tutorial) => {
      const row = settings.get(tutorial.id);
      const now = effective(tutorial, row);
      const content = contents.get(tutorial.id);
      const reads = effectiveTutorial(tutorial, content);
      const live = liveWords(tutorial, content);
      return {
        id: tutorial.id,
        title: reads.title,
        platform: tutorial.platform,
        task: tutorial.task,
        state: now.state,
        media: now.media,
        mediaOverridden: Boolean(row?.media),
        /** A new video waiting for review. Staff only: `published` never reads it. */
        lesson: LESSONS_FOR_REVIEW[tutorial.id] ?? null,
        contentVersion: tutorial.contentVersion,
        docsCheckedOn: tutorial.docsCheckedOn,
        interfaceVerifiedOn: tutorial.interfaceVerifiedOn,
        hasTranscript: tutorial.transcript !== null,
        writtenReview: row?.writtenReview ?? null,
        writtenReviewCurrent: Boolean(row?.writtenReview && row.writtenReview.contentVersion === tutorial.contentVersion && row.writtenReview.docsCheckedOn === tutorial.docsCheckedOn),
        sources: tutorial.sources,
        note: row?.note ?? null,
        updatedBy: row?.updatedBy ?? null,
        updatedAt: row?.updatedAt ?? null,
        reports: open.filter((report) => report.tutorialId === tutorial.id).map((report) => ({ id: report._id, note: report.note ?? null, at: report.createdAt, mediaVersion: report.mediaVersion ?? null })),
        library: reads.library
          ? {
              area: reads.library.area,
              reviewedOn: reads.library.reviewedOn,
              reviewedBy: content?.base === tutorial.contentVersion ? (content.reviewedBy ?? null) : null,
              reviewDue: reviewDue(reads.library.reviewedOn, at),
              words: wordsOf(reads),
              release: wordsOf(tutorial),
              live: live ? { revision: live.revision, by: live.by, at: live.at } : null,
              draft: content?.draft && content.base === tutorial.contentVersion ? { ...content.draft } : null,
              /** Staff words written against an older release; the release's newer words are what owners read. */
              setAside: Boolean(content && (content.live || content.draft) && content.base !== tutorial.contentVersion),
            }
          : null,
      };
    });
  },
});

async function upsert(ctx: Parameters<Parameters<typeof staffMutation>[0]["handler"]>[0], tutorial: Tutorial, patch: Partial<Settings>) {
  const row = await ctx.db.query("tutorialSettings").withIndex("by_tutorial", (q) => q.eq("tutorialId", tutorial.id)).first();
  const base = { updatedBy: ctx.staff.name || ctx.email, updatedAt: Date.now() };
  if (row) await ctx.db.patch(row._id, { ...patch, ...base });
  else await ctx.db.insert("tutorialSettings", { tutorialId: tutorial.id, state: tutorial.defaultState, ...patch, ...base });
}

/**
 * Changes a tutorial's state. Publishing needs the steps followed in a real account and a reviewed
 * transcript when there is media: a tutorial is never published on documentation alone with a video.
 */
export const setState = staffMutation({
  args: { tutorialId: v.string(), state: stateValidator, note: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const tutorial = tutorialById(args.tutorialId);
    if (!tutorial) throw userError("That tutorial is not in the catalog.");
    // Help library guides are changed only by staff who may edit guides.
    if (tutorial.library && !capabilitiesOf(ctx.staff).has("guides.edit")) notAllowed();
    if (args.state === "published" && tutorial.library) {
      // A help guide is published only while its last review is recent: a stale guide is reviewed again first.
      const reads = effectiveTutorial(tutorial, await contentRow(ctx, tutorial.id));
      if (reviewDue(reads.library!.reviewedOn, Date.now())) throw userError(`This guide was last reviewed more than ${LIBRARY_REVIEW_DAYS} days ago. Check its steps against the product and confirm it first.`);
    } else if (args.state === "published") {
      const row = await ctx.db.query("tutorialSettings").withIndex("by_tutorial", (q) => q.eq("tutorialId", tutorial.id)).first();
      const media = row?.media ?? tutorial.media;
      if (!tutorial.interfaceVerifiedOn) {
        // A written guide: its own criteria, never a video, and labelled as checked against documentation only.
        const review = row?.writtenReview;
        if (!review || review.contentVersion !== tutorial.contentVersion || review.docsCheckedOn !== tutorial.docsCheckedOn) throw userError("Follow the steps in a real account and record the date in the catalog, or confirm the written-guide criteria for this version first.");
        if (media) throw userError("A written guide can't carry a video. Remove the media, or verify the walkthrough in a real account.");
        if (Date.now() - Date.parse(`${tutorial.docsCheckedOn}T00:00:00Z`) > WRITTEN_MAX_AGE_DAYS * 86_400_000) throw userError(`The sources were last checked more than ${WRITTEN_MAX_AGE_DAYS} days ago. Check them again before publishing a written guide.`);
      } else if (media && !tutorial.transcript) throw userError("A video needs its reviewed transcript in the catalog before it is published.");
    }
    await upsert(ctx, tutorial, { state: args.state, note: optionalText(args.note?.trim() || undefined, "The note", 1000), ...(args.state !== "needs_update" ? { reportedAt: undefined } : {}) });
    return null;
  },
});

/**
 * Staff confirm, one by one, the criteria for publishing a guide that was checked against the platform's
 * documentation but not followed in a real account. Bound to the content version and the check date: a new
 * version of the steps, or a newer check, needs confirming again.
 */
export const confirmWrittenReview = staffMutation({
  args: { tutorialId: v.string(), confirmed: v.array(v.string()) },
  handler: async (ctx, args) => {
    const tutorial = tutorialById(args.tutorialId);
    if (!tutorial) notFound();
    const missing = WRITTEN_CRITERIA.filter((criterion) => !args.confirmed.includes(criterion));
    if (missing.length) throw userError(`Confirm every criterion first. Missing: ${missing[0]}`);
    if (tutorial.steps.some((step) => /^to be written/i.test(step))) throw userError("This guide still has steps to be written.");
    await upsert(ctx, tutorial, { writtenReview: { contentVersion: tutorial.contentVersion, docsCheckedOn: tutorial.docsCheckedOn, by: ctx.staff.name || ctx.email, at: Date.now() } });
    return null;
  },
});

/** Points a tutorial at a new media version, for every screen at once. `null` returns to the catalog's media. */
export const setMedia = staffMutation({
  args: { tutorialId: v.string(), media: v.union(mediaValidator, v.null()) },
  handler: async (ctx, args) => {
    const tutorial = tutorialById(args.tutorialId);
    if (!tutorial) throw userError("That tutorial is not in the catalog.");
    if (tutorial.library) throw userError("Help guides don't carry a video. Link to a setup walkthrough under Related instead.");
    if (args.media) checkMedia(args.media);
    await upsert(ctx, tutorial, { media: args.media ?? undefined });
    return null;
  },
});

export const resolveReport = staffMutation({
  args: { reportId: v.id("tutorialReports") },
  handler: async (ctx, args) => {
    const report = await ctx.db.get(args.reportId);
    if (!report) throw userError("That report is no longer here.", "not_found");
    await ctx.db.patch(report._id, { status: "reviewed" });
    const left = (await ctx.db.query("tutorialReports").withIndex("by_tutorial", (q) => q.eq("tutorialId", report.tutorialId)).take(500)).filter((row) => row.status === "open" && row._id !== report._id);
    if (!left.length) {
      const row = await ctx.db.query("tutorialSettings").withIndex("by_tutorial", (q) => q.eq("tutorialId", report.tutorialId)).first();
      if (row) await ctx.db.patch(row._id, { reportedAt: undefined });
    }
    return null;
  },
});

// ── Help library guides: words staff can change without a release ─────────────────────────────────

/** A help library guide, or "Not found" for anything else: only library guides have editable words. */
function libraryGuide(tutorialId: string): Tutorial {
  const tutorial = tutorialById(tutorialId);
  if (!tutorial?.library) notFound();
  return tutorial;
}

type StaffCtx = Parameters<Parameters<typeof staffMutation>[0]["handler"]>[0];

/** The guide's content row for this release, starting one if there is none or the release has moved on. */
async function contentFor(ctx: StaffCtx, tutorial: Tutorial) {
  const row = await contentRow(ctx, tutorial.id);
  if (row && row.base === tutorial.contentVersion) return row;
  // Edits against an older release are set aside, not merged: the release's words are the new starting point.
  if (row) {
    await ctx.db.patch(row._id, { base: tutorial.contentVersion, live: undefined, draft: undefined, reviewedOn: undefined, reviewedBy: undefined, updatedAt: Date.now() });
    return (await ctx.db.get(row._id))!;
  }
  const id = await ctx.db.insert("tutorialContent", { tutorialId: tutorial.id, base: tutorial.contentVersion, updatedAt: Date.now() });
  return (await ctx.db.get(id))!;
}

function staffName(ctx: StaffCtx): string {
  return ctx.staff.name || ctx.email;
}

/** Saves words as a draft. Owners keep reading the published words until the draft is published. */
export const saveGuideDraft = staffMutation({
  args: { tutorialId: v.string(), words: guideWordsValidator },
  capability: "guides.edit",
  handler: async (ctx, args) => {
    const tutorial = libraryGuide(args.tutorialId);
    const words = checkGuideWords(args.words);
    const row = await contentFor(ctx, tutorial);
    await ctx.db.patch(row._id, { draft: { ...words, by: staffName(ctx), at: Date.now() }, updatedAt: Date.now() });
    return null;
  },
});

export const discardGuideDraft = staffMutation({
  args: { tutorialId: v.string() },
  capability: "guides.edit",
  handler: async (ctx, args) => {
    const tutorial = libraryGuide(args.tutorialId);
    const row = await contentRow(ctx, tutorial.id);
    if (row?.draft) await ctx.db.patch(row._id, { draft: undefined, updatedAt: Date.now() });
    return null;
  },
});

/**
 * Publishes the draft: owners read it from now on. Publishing is a review, so the guide records who checked
 * it against the product and on what day; `confirmed` must say so.
 */
export const publishGuideDraft = staffMutation({
  args: { tutorialId: v.string(), confirmed: v.boolean() },
  capability: "guides.edit",
  handler: async (ctx, args) => {
    const tutorial = libraryGuide(args.tutorialId);
    if (!args.confirmed) throw userError("Confirm you checked every step against the product today.");
    const row = await contentFor(ctx, tutorial);
    if (!row.draft) throw userError("There's no draft to publish.");
    const { title, purpose, steps, audience, related } = row.draft;
    const words = checkGuideWords({ title, purpose, steps, audience, related });
    const now = Date.now();
    await ctx.db.patch(row._id, { live: { ...words, revision: (row.live?.revision ?? 0) + 1, by: staffName(ctx), at: now }, draft: undefined, reviewedOn: dayOf(now), reviewedBy: staffName(ctx), updatedAt: now });
    return null;
  },
});

/** Staff checked the guide against the product and it still matches: the review date moves to today. */
export const confirmGuideReviewed = staffMutation({
  args: { tutorialId: v.string() },
  capability: "guides.edit",
  handler: async (ctx, args) => {
    const tutorial = libraryGuide(args.tutorialId);
    const row = await contentFor(ctx, tutorial);
    const now = Date.now();
    await ctx.db.patch(row._id, { reviewedOn: dayOf(now), reviewedBy: staffName(ctx), updatedAt: now });
    return null;
  },
});

/** Goes back to the release's words. Kept as a published revision, so step progress against the edit starts over. */
export const useReleaseWords = staffMutation({
  args: { tutorialId: v.string() },
  capability: "guides.edit",
  handler: async (ctx, args) => {
    const tutorial = libraryGuide(args.tutorialId);
    const row = await contentFor(ctx, tutorial);
    if (!row.live) return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { live: { ...wordsOf(tutorial), revision: row.live.revision + 1, by: staffName(ctx), at: now }, updatedAt: now });
    return null;
  },
});

const DAY = 86_400_000;

/**
 * Tutorial use in the window, and beside it how companies that opened a tutorial fared against those that
 * did not. The comparison is shown as it is: companies that look for help differ in other ways too, so it is
 * never a measure of what a tutorial caused. Counts only; no company is named.
 */
export const metrics = staffQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const days = Math.min(Math.max(Math.round(args.days ?? 30), 1), 365);
    const since = Date.now() - days * DAY;
    const events = await ctx.db.query("tutorialEvents").withIndex("by_at", (q) => q.gte("at", since)).take(20000);
    const byTutorial = new Map<string, Record<string, number>>();
    for (const event of events) {
      const counts = byTutorial.get(event.tutorialId) ?? Object.fromEntries(TUTORIAL_EVENTS.map((kind) => [kind, 0]));
      counts[event.kind] += 1;
      byTutorial.set(event.tutorialId, counts);
    }
    const setups = (await ctx.db.query("companySetups").take(10000)).filter((row) => row.milestones.startedAt >= since);
    const opened = new Set(events.filter((event) => event.kind === "opened").map((event) => event.companyId as string));
    const imported = new Set<string>();
    for (const setup of setups) {
      const run = await ctx.db.query("clientImportRuns").withIndex("by_company_key", (q) => q.eq("companyId", setup.companyId)).filter((q) => q.gt(q.field("created"), 0)).first();
      if (run) imported.add(setup.companyId);
    }
    const group = (rows: typeof setups) => ({ companies: rows.length, importedClients: rows.filter((row) => imported.has(row.companyId)).length, enteredWorkspace: rows.filter((row) => row.milestones.enteredAt !== undefined).length });
    return {
      days,
      tutorials: TUTORIALS.map((tutorial) => ({ id: tutorial.id, title: tutorial.title, counts: byTutorial.get(tutorial.id) ?? Object.fromEntries(TUTORIAL_EVENTS.map((kind) => [kind, 0])) })),
      comparison: { openedTutorial: group(setups.filter((row) => opened.has(row.companyId))), didNot: group(setups.filter((row) => !opened.has(row.companyId))) },
    };
  },
});
