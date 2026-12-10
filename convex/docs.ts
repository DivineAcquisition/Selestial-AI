/**
 * The documentation's publication state and its signals (docs/docs-hub/00-architecture.md).
 *
 *  - `publication`: anyone may read which documentation pages are published, and the words staff published for
 *    the help guides among them. It carries no draft, no staff name and nothing about any company: the public site,
 *    its search index, Markdown copies and llms.txt are all built from it (convex/lib/docs/catalog.ts).
 *  - `signal`: the public site's counts (helpful, searches with no results, walkthroughs, Open in Selestial), sent
 *    by the web server only. Counts per day; no reader is identified.
 *  - Staff: the pages, their states, the coverage register and the signals, and publishing a docs page.
 *    Help guides and setup guides keep their own controls in the Tutorials console.
 */
import { v } from "convex/values";

import { publicQuery, serverMutation, staffMutation, staffQuery } from "./lib/builders";
import { notAllowed, userError } from "./lib/errors";
import { allow, allowShared } from "./lib/rateLimit";
import { capabilitiesOf } from "./lib/support/catalog";
import { contentRows, dayOf } from "./lib/tutorials/content";
import { LIBRARY_REVIEW_DAYS, reviewDue, type State } from "./lib/tutorials/catalog";
import { stateValidator } from "./lib/tutorials/schema";
import { DOC_PAGES, docPageById, isDocTutorial } from "./lib/docs/catalog";
import { COVERAGE } from "./lib/docs/coverage";
import { docSignalValidator, DOC_SIGNALS, type DocSignal } from "./lib/docs/schema";

/** The state of every documentation page on this deployment, and staff's live words for the help guides. */
export const publication = publicQuery({
  args: {},
  handler: async (ctx) => {
    const ids = new Set(DOC_PAGES.map((page) => page.id));
    const rows = (await ctx.db.query("tutorialSettings").take(500)).filter((row) => ids.has(row.tutorialId));
    const contents = await contentRows(ctx);
    const edits = [...contents.values()]
      .filter((row) => ids.has(row.tutorialId) && isDocTutorial(row.tutorialId))
      .map((row) => ({
        tutorialId: row.tutorialId,
        base: row.base,
        reviewedOn: row.reviewedOn ?? null,
        // Only the published words. Who wrote them, and any draft, stay with staff.
        live: row.live ? { title: row.live.title, purpose: row.live.purpose, steps: row.live.steps, audience: row.live.audience, related: row.live.related, revision: row.live.revision } : null,
      }));
    return { states: rows.map((row) => ({ id: row.tutorialId, state: row.state })), edits };
  },
});

const SIGNAL_LIMITS = { perVisitorPerHour: 120, allPerHour: 20_000 } as const;
const HOUR = 3_600_000;

/**
 * Search wording as it may be kept: lower case letters and spaces, at most 60 characters, with anything that
 * looks like an address, a key or a number removed. Null when nothing useful is left.
 */
export function cleanQuery(raw: string): string | null {
  const text = raw
    .toLowerCase()
    .replace(/\S+@\S+/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    // Keys, tokens, ids and numbers: any word holding a digit or an underscore, or too long to be a word.
    .split(/\s+/)
    .filter((word) => !/[0-9_]/.test(word) && word.length <= 24)
    .join(" ")
    .replace(/[^a-z\s'-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60)
    .trim();
  return text.length >= 2 ? text : null;
}

/** One count, from the public site's server. Refused quietly (never thrown) so a flood can't roll anything back. */
export const signal = serverMutation({
  args: { kind: docSignalValidator, subject: v.string(), visitorKey: v.string() },
  handler: async (ctx, args) => {
    let subject: string | null;
    if (args.kind === "search_no_results") subject = cleanQuery(args.subject);
    else subject = docPageById(args.subject) ? args.subject : null;
    if (!subject) return { ok: false as const, reason: "invalid" as const };
    const visitor = args.visitorKey.trim().slice(0, 64) || "unknown";
    if (!(await allow(ctx, `docs:visitor:${visitor}`, SIGNAL_LIMITS.perVisitorPerHour, HOUR))) return { ok: false as const, reason: "limited" as const };
    if (!(await allowShared(ctx, "docs:all", SIGNAL_LIMITS.allPerHour, HOUR))) return { ok: false as const, reason: "limited" as const };
    const day = dayOf(Date.now());
    const row = await ctx.db
      .query("docSignals")
      .withIndex("by_day_kind_subject", (q) => q.eq("day", day).eq("kind", args.kind).eq("subject", subject))
      .unique();
    if (row) await ctx.db.patch(row._id, { count: row.count + 1 });
    else await ctx.db.insert("docSignals", { day, kind: args.kind, subject, count: 1 });
    return { ok: true as const };
  },
});

function requireGuides(staff: Parameters<typeof capabilitiesOf>[0]) {
  if (!capabilitiesOf(staff).has("guides.edit")) notAllowed();
}

/** Every page with its state, the coverage register, and the last 30 days of signals. Staff who edit guides. */
export const staffOverview = staffQuery({
  args: {},
  handler: async (ctx) => {
    requireGuides(ctx.staff);
    const settings = new Map((await ctx.db.query("tutorialSettings").take(500)).map((row) => [row.tutorialId, row]));
    const now = Date.now();
    const since = dayOf(now - 30 * 86_400_000);
    const signals: Record<DocSignal, Map<string, number>> = Object.fromEntries(DOC_SIGNALS.map((kind) => [kind, new Map<string, number>()])) as Record<DocSignal, Map<string, number>>;
    for (const kind of DOC_SIGNALS) {
      for (const row of await ctx.db.query("docSignals").withIndex("by_kind_day", (q) => q.eq("kind", kind).gte("day", since)).take(5000)) {
        signals[kind].set(row.subject, (signals[kind].get(row.subject) ?? 0) + row.count);
      }
    }
    const count = (kind: DocSignal, id: string) => signals[kind].get(id) ?? 0;
    return {
      pages: DOC_PAGES.map((page) => {
        const row = settings.get(page.id);
        return {
          id: page.id,
          slug: page.slug,
          title: page.title,
          audience: page.audience,
          collection: page.collection,
          state: (row?.state ?? page.defaultState) as State,
          changed: Boolean(row),
          managedIn: isDocTutorial(page.id) ? ("tutorials" as const) : ("docs" as const),
          verifiedOn: page.verifiedOn,
          verifiedAgainst: page.verifiedAgainst,
          reviewDue: /^\d{4}-\d{2}-\d{2}$/.test(page.verifiedOn) ? reviewDue(page.verifiedOn, now) : false,
          helpful: count("helpful", page.id),
          notHelpful: count("not_helpful", page.id),
          walkthroughs: { started: count("walkthrough_started", page.id), completed: count("walkthrough_completed", page.id) },
          openInApp: count("open_in_app", page.id),
          helpFromGuide: count("help_from_guide", page.id),
        };
      }),
      coverage: COVERAGE,
      noResults: [...signals.search_no_results.entries()].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([words, times]) => ({ words, times })),
    };
  },
});

/**
 * Publishes, withdraws or retires a documentation page. Help guides and setup guides are changed in the Tutorials
 * console, which keeps their own review rules. A page is published only while its check is recent.
 */
export const setState = staffMutation({
  args: { id: v.string(), state: stateValidator },
  handler: async (ctx, args) => {
    requireGuides(ctx.staff);
    const page = docPageById(args.id);
    if (!page) throw userError("That page isn't in the documentation.");
    if (isDocTutorial(page.id)) throw userError("This is a help or setup guide. Change it in the Tutorials console.");
    if (args.state === "published" && reviewDue(page.verifiedOn, Date.now())) throw userError(`This page was last checked more than ${LIBRARY_REVIEW_DAYS} days ago. Check it against the product and update it in a release first.`);
    const row = await ctx.db.query("tutorialSettings").withIndex("by_tutorial", (q) => q.eq("tutorialId", page.id)).first();
    const base = { updatedBy: ctx.staff.name || ctx.email, updatedAt: Date.now() };
    if (row) await ctx.db.patch(row._id, { state: args.state, ...base });
    else await ctx.db.insert("tutorialSettings", { tutorialId: page.id, state: args.state, ...base });
    return null;
  },
});
