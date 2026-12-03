/**
 * Help library guides as they read now: the release's words (library.ts), or the words staff published since
 * (tutorialContent). Every reader of a guide goes through `effectiveTutorial`, so owners, the guide window, step
 * progress and (later) the support assistant all see the same version.
 *
 * A release that rewrites a guide wins over an older staff edit: staff words are tied to the release version
 * they were written against (`base`), and set aside when the release moves on. Staff see that in the console.
 */
import type { Doc } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { AUDIENCES, relatedLinkProblem, reviewDue, type Audience, type RelatedLink, type Tutorial } from "./catalog";

export type GuideWords = { title: string; purpose: string; steps: string[]; audience: Audience[]; related: RelatedLink[] };
export type ContentRow = Doc<"tutorialContent">;

export const GUIDE_LIMITS = { title: 100, purpose: 300, step: 600, steps: 20, related: 8 } as const;

export async function contentRows(ctx: QueryCtx): Promise<Map<string, ContentRow>> {
  const rows = await ctx.db.query("tutorialContent").take(200);
  return new Map(rows.map((row) => [row.tutorialId, row]));
}

export async function contentRow(ctx: QueryCtx, tutorialId: string): Promise<ContentRow | null> {
  return await ctx.db
    .query("tutorialContent")
    .withIndex("by_tutorial", (q) => q.eq("tutorialId", tutorialId))
    .first();
}

/** Staff's published words, if they were written against this release's version of the guide. */
export function liveWords(tutorial: Tutorial, row: ContentRow | null | undefined): (GuideWords & { revision: number; by: string; at: number }) | null {
  const live = row?.live;
  if (!tutorial.library || !row || !live || row.base !== tutorial.contentVersion) return null;
  return live;
}

/** The later of two YYYY-MM-DD dates. */
function later(a: string, b: string | undefined): string {
  return b && b > a ? b : a;
}

/**
 * A tutorial as it reads now. Only help library guides change: staff's live words replace the release's, and
 * the version moves on with each published revision, so step progress against older words starts over.
 */
export function effectiveTutorial(tutorial: Tutorial, row: ContentRow | null | undefined): Tutorial {
  if (!tutorial.library) return tutorial;
  const live = liveWords(tutorial, row);
  return {
    ...tutorial,
    ...(live ? { title: live.title, purpose: live.purpose, steps: live.steps } : {}),
    contentVersion: tutorial.contentVersion * 1000 + (live?.revision ?? 0),
    library: {
      ...tutorial.library,
      ...(live ? { audience: live.audience, related: live.related } : {}),
      reviewedOn: later(tutorial.library.reviewedOn, row?.base === tutorial.contentVersion ? row.reviewedOn : undefined),
    },
  };
}

export function wordsOf(tutorial: Tutorial): GuideWords {
  return { title: tutorial.title, purpose: tutorial.purpose, steps: tutorial.steps, audience: tutorial.library?.audience ?? [], related: tutorial.library?.related ?? [] };
}

/** Checks and tidies words a staff member typed. Every problem is said in the console's own terms. */
export function checkGuideWords(words: GuideWords): GuideWords {
  const title = words.title.trim();
  const purpose = words.purpose.trim();
  if (!title || title.length > GUIDE_LIMITS.title) throw userError(`The title needs 1 to ${GUIDE_LIMITS.title} characters.`);
  if (!purpose || purpose.length > GUIDE_LIMITS.purpose) throw userError(`The summary needs 1 to ${GUIDE_LIMITS.purpose} characters.`);
  const steps = words.steps.map((step) => step.trim()).filter(Boolean);
  if (!steps.length || steps.length > GUIDE_LIMITS.steps) throw userError(`A guide needs 1 to ${GUIDE_LIMITS.steps} steps.`);
  if (steps.some((step) => step.length > GUIDE_LIMITS.step)) throw userError(`Each step can be up to ${GUIDE_LIMITS.step} characters.`);
  if (steps.some((step) => /^to be written/i.test(step))) throw userError("A step still says it is to be written.");
  const audience = [...new Set(words.audience)].filter((who) => (AUDIENCES as readonly string[]).includes(who));
  if (!audience.length) throw userError("Choose who the guide is for.");
  if (words.related.length > GUIDE_LIMITS.related) throw userError(`A guide can have up to ${GUIDE_LIMITS.related} related links.`);
  const related = words.related.map((link) => ({ label: link.label.trim(), href: link.href.trim() }));
  for (const link of related) {
    const problem = relatedLinkProblem(link);
    if (problem) throw userError(problem);
  }
  return { title, purpose, steps, audience, related };
}

/** Today in UTC, YYYY-MM-DD: the review date written on a guide. */
export function dayOf(now: number): string {
  return new Date(now).toISOString().slice(0, 10);
}

/** Published help guides the support assistant may rely on: published and reviewed recently enough. */
export function trustworthy(tutorial: Tutorial, now: number): boolean {
  return Boolean(tutorial.library) && !reviewDue(tutorial.library!.reviewedOn, now);
}
