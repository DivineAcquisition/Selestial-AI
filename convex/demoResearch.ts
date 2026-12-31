/**
 * Looks at a booked company's own website before its sales call, in the background (docs/sales/demo-follow-up.md,
 * "Company research"). Nothing waits for it, it sends nothing, and it can only offer different words for the one note
 * Malik was already going to send. Selestial's own work: no company's credits, no Prospector campaign, no outreach.
 */
import { v } from "convex/values";

import { usageMeter } from "./lib/ai/meter";
import { paidAi } from "./lib/aiBudget/paid";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, type ActionCtx, type MutationCtx } from "./_generated/server";
import { staffMutation } from "./lib/builders";
import { cleanAnswer, displayCompany } from "./lib/demo/answers";
import { observationFor } from "./lib/demo/research/observe";
import { businessDomain, researchCompany, siteDomain, type Outcome, type Search } from "./lib/demo/research/run";
import { basisOf, researchedNote } from "./lib/demo/sequence/copy";
import { videoOf } from "./lib/demo/sequence/dispatch";
import { bookingOf, isOpen, knownFrom, note, openDemoTask, stepsOf } from "./lib/demo/sequence/engine";
import { sequenceSettings, type SequenceSettings } from "./lib/demo/sequence/settings";
import { DAY } from "./lib/demo/sequence/time";
import { userError } from "./lib/errors";
import { searchAndWrite, searchModel } from "./lib/services/webResearch";

const factValidator = v.object({ kind: v.string(), url: v.string(), excerpt: v.string(), checkedAt: v.number() });
const outcomeValidator = v.object({
  state: v.union(v.literal("matched"), v.literal("conflict"), v.literal("nothing")),
  domain: v.union(v.string(), v.null()),
  siteName: v.union(v.string(), v.null()),
  evidence: v.array(v.string()),
  candidates: v.array(v.object({ domain: v.string(), title: v.string(), why: v.string() })),
  facts: v.array(factValidator),
  why: v.union(v.string(), v.null()),
  searches: v.number(),
  pages: v.number(),
});

const monthStart = (now: number) => Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), 1);

/** Whether this month still has room, by lookups and by searches. */
async function room(ctx: MutationCtx, settings: SequenceSettings, now: number): Promise<{ lookups: boolean; searches: boolean }> {
  const rows = await ctx.db
    .query("demoResearch")
    .withIndex("by_at", (q) => q.gte("at", monthStart(now)))
    .take(1000);
  return { lookups: rows.length < settings.research.monthlyLookups, searches: rows.reduce((sum, row) => sum + row.searches, 0) < settings.research.monthlySearches };
}

async function begin(ctx: MutationCtx, chain: Doc<"demoChains">, input: { automatic: boolean; domain: string | null; from: Doc<"demoResearch">["startedFrom"]; location?: string }): Promise<Id<"demoResearch"> | null> {
  const now = Date.now();
  const booking = await bookingOf(ctx, chain);
  const company = displayCompany(booking?.prep?.company?.value);
  const id = await ctx.db.insert("demoResearch", { chainId: chain._id, state: "queued", ...(company ? { company } : {}), ...(input.domain ? { domain: input.domain } : {}), ...(input.from ? { startedFrom: input.from } : {}), ...(input.location ? { location: input.location } : {}), evidence: [], candidates: [], facts: [], searches: 0, pages: 0, automatic: input.automatic, at: now });
  const why = !company ? "They didn’t give a company name" : !(await room(ctx, await sequenceSettings(ctx), now)).lookups ? "This month’s research limit is reached" : null;
  if (why) {
    await ctx.db.patch(id, { state: "nothing", fallback: why, finishedAt: now });
    return null;
  }
  await ctx.scheduler.runAfter(0, internal.demoResearch.run, { researchId: id });
  return id;
}

/** The one automatic look, once per booking however often it moves. Only from the domain of a business email address. */
export const start = internalMutation({
  args: { chainId: v.id("demoChains"), automatic: v.boolean() },
  handler: async (ctx, args) => {
    const settings = await sequenceSettings(ctx);
    const chain = await ctx.db.get(args.chainId);
    if (!chain || settings.mode === "off" || settings.research.mode === "off" || chain.state !== "upcoming") return null;
    const earlier = await ctx.db
      .query("demoResearch")
      .withIndex("by_chain", (q) => q.eq("chainId", chain._id))
      .first();
    if (earlier) return null;
    // A website Selestial already holds for this exact person counts as given; a contact's email domain does too.
    const prospect = await ctx.db
      .query("prospects")
      .withIndex("by_email", (q) => q.eq("email", chain.email))
      .first();
    const site = prospect && !prospect.mergedInto && prospect.website ? siteDomain(prospect.website) : null;
    const domain = site ?? businessDomain(chain.email);
    return begin(ctx, chain, { automatic: true, domain, from: site ? "staff_url" : domain ? "email_domain" : "search" });
  },
});

export const claim = internalMutation({
  args: { researchId: v.id("demoResearch") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.researchId);
    if (!row || row.state !== "queued" || !row.company) return null;
    const chain = await ctx.db.get(row.chainId);
    const settings = await sequenceSettings(ctx);
    if (!chain || chain.state !== "upcoming" || settings.research.mode === "off") {
      await ctx.db.patch(row._id, { state: "nothing", fallback: "The appointment changed first", finishedAt: Date.now() });
      return null;
    }
    await ctx.db.patch(row._id, { state: "running" });
    const booking = await bookingOf(ctx, chain);
    const cached = row.domain
      ? await ctx.db
          .query("demoResearchCache")
          .withIndex("by_domain", (q) => q.eq("domain", row.domain!))
          .first()
      : null;
    const fresh = cached && Date.now() - cached.at < 7 * DAY ? { siteName: cached.siteName, facts: cached.facts } : null;
    return { company: row.company, domain: row.domain ?? null, location: row.location ?? null, focus: booking?.focus ?? null, cached: fresh, maySearch: (await room(ctx, settings, Date.now())).searches };
  },
});

/** The company's name and a place it gave, and nothing else, go to the search. */
const search = (ctx: ActionCtx): Search => async ({ company, location }) => {
  const meter = usageMeter(paidAi(ctx, { payer: { platform: "demo_research" }, agent: "platform", what: "platform.demo_research" }));
  const { pages } = await searchAndWrite({ question: `What is the official website of the cleaning company named "${company}"? Name the site and one other page about the same business.`, geography: location, service: null, maxSearches: 1, model: searchModel(0) }, meter);
  return pages.map((page) => ({ url: page.url, title: page.title ?? "" }));
};
const searchReady = () => process.env.DEMO_RESEARCH_SEARCH?.trim().toLowerCase() === "on";

export const run = internalAction({
  args: { researchId: v.id("demoResearch") },
  handler: async (ctx, args): Promise<string> => {
    const input = await ctx.runMutation(internal.demoResearch.claim, args);
    if (!input) return "not_now";
    const { maySearch, ...about } = input;
    const outcome = await researchCompany(about, { go: (url, init) => fetch(url, init), search: maySearch && searchReady() ? search(ctx) : null, now: () => Date.now() });
    await ctx.runMutation(internal.demoResearch.finish, { researchId: args.researchId, outcome });
    return outcome.state;
  },
});

export const finish = internalMutation({
  args: { researchId: v.id("demoResearch"), outcome: outcomeValidator },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.researchId);
    if (!row || row.state !== "running") return;
    const outcome: Outcome = args.outcome;
    const now = Date.now();
    const chain = await ctx.db.get(row.chainId);
    const booking = chain ? await bookingOf(ctx, chain) : null;
    if (!chain || !booking) return;
    const settings = await sequenceSettings(ctx);
    const known = knownFrom(booking);
    const pick = outcome.state === "matched" ? observationFor(outcome.facts, known.focus, known.topic) : null;
    const base = { domain: outcome.domain ?? undefined, evidence: outcome.evidence, candidates: outcome.candidates, facts: outcome.facts, searches: outcome.searches, pages: outcome.pages, finishedAt: now };
    if (outcome.state === "matched" && outcome.domain && outcome.siteName) {
      const cached = await ctx.db
        .query("demoResearchCache")
        .withIndex("by_domain", (q) => q.eq("domain", outcome.domain!))
        .first();
      if (!cached) await ctx.db.insert("demoResearchCache", { domain: outcome.domain, siteName: outcome.siteName, facts: outcome.facts, at: now });
      else if (now - cached.at >= 7 * DAY) await ctx.db.patch(cached._id, { siteName: outcome.siteName, facts: outcome.facts, at: now });
    }
    if (!pick) {
      await ctx.db.patch(row._id, { ...base, state: outcome.state, fallback: outcome.why ?? "The website says nothing that bears on what they asked for" });
      if (outcome.state === "conflict") await openDemoTask(ctx, chain._id, `research:${chain._id}`, "Which website is this company’s?", "Pick it on the booking, or leave it: the note goes with their booking answers only.");
      return;
    }
    const { entry } = pick;
    const observation = { kind: entry.kind, subject: entry.subject, sentence: entry.sentence, question: entry.question, offer: entry.offer };
    const card = { ...base, state: "matched" as const, observation, relevance: entry.relevance, unanswered: entry.unanswered, scenario: entry.scenario };
    const prep = (await stepsOf(ctx, chain._id)).find((step) => step.kind === "prep");
    // The note is written once. If it has gone, or a person has already written it, this stays on the card for the call.
    const late = !prep || !isOpen(prep) ? "The note had already gone, or isn’t going" : prep.draft ? "Staff had already written the note" : chain.state !== "upcoming" ? "The appointment changed" : null;
    if (late || !prep) {
      await ctx.db.patch(row._id, { ...card, fallback: late ?? undefined });
      return;
    }
    const words = researchedNote(known, observation, { video: videoOf(settings) });
    const byRule = settings.research.mode === "approved_sentences";
    await ctx.db.patch(prep._id, { draft: { subject: words.subject, body: words.body, source: "research", basis: basisOf(known), at: now, ...(byRule ? { approvedAt: now } : {}) }, updatedAt: now });
    await ctx.db.patch(row._id, card);
    await note(ctx, chain._id, "research", byRule ? "A checked fact from their website was used in the note" : "A researched note is waiting for approval");
    if (!byRule) await openDemoTask(ctx, chain._id, `draft:${chain._id}`, "A researched note is ready to approve", "If nobody does in time, the standard note goes instead.");
  },
});

/** Staff name the website, or the place the person gave, and it's looked up again. Never automatic, at most three times. */
export const lookAgain = staffMutation({
  capability: "growth.edit",
  args: { chainId: v.id("demoChains"), website: v.optional(v.string()), location: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const chain = await ctx.db.get(args.chainId);
    if (!chain) throw userError("That booking has no follow-up.");
    if ((await sequenceSettings(ctx)).research.mode === "off") throw userError("Company research is turned off.");
    const rows = await ctx.db
      .query("demoResearch")
      .withIndex("by_chain", (q) => q.eq("chainId", chain._id))
      .collect();
    if (rows.filter((row) => !row.automatic).length >= 3) throw userError("This booking was already looked up three times.");
    if (rows.some((row) => row.state === "queued" || row.state === "running")) throw userError("It’s being looked up now.");
    const domain = args.website?.trim() ? siteDomain(args.website) : null;
    if (args.website?.trim() && !domain) throw userError("Enter the company’s own website, like example.com.");
    const location = cleanAnswer(args.location ?? "", 80) || undefined;
    if (!domain && !location) throw userError("Add the website, or the city and state they told you.");
    await note(ctx, chain._id, "research", domain ? `Staff named their website: ${domain}` : "Staff added the place they gave", ctx.staff._id);
    await begin(ctx, chain, { automatic: false, domain, from: domain ? "staff_url" : "search", location });
    return null;
  },
});

/** The finding is wrong or unwanted: its words leave the note and the card says so. */
export const discard = staffMutation({
  capability: "growth.edit",
  args: { researchId: v.id("demoResearch") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.researchId);
    if (!row) return null;
    await ctx.db.patch(row._id, { state: "discarded", observation: undefined, fallback: "Discarded by staff", reviewedBy: ctx.staff._id });
    for (const step of await stepsOf(ctx, row.chainId)) if (isOpen(step) && step.draft?.source === "research") await ctx.db.patch(step._id, { draft: undefined, updatedAt: Date.now() });
    if (row.domain) {
      const cached = await ctx.db
        .query("demoResearchCache")
        .withIndex("by_domain", (q) => q.eq("domain", row.domain!))
        .collect();
      for (const entry of cached) await ctx.db.delete(entry._id);
    }
    await note(ctx, row.chainId, "research", "Research discarded", ctx.staff._id);
    return null;
  },
});
