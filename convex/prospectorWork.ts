/**
 * Prospector's research batches, worked in small steps (docs/prospector/02-architecture.md §Runs).
 *
 * A batch is one `prospectorRuns` row with the seven steps a person sees. `advance` leases it, asks `plan` what
 * the current step needs, does any network work outside a transaction (a data source, a business's own website),
 * writes what it learned, and then yields: the run goes back on the queue and the next piece is scheduled. Each
 * piece is small, so no action runs long, and a crash loses at most one piece, which the sweep picks up again.
 *
 *  1. find: the company's own uploaded or added businesses first, then its data sources, once per batch.
 *  2. fit: the free checks (lib/prospector/fit.ts). A business that can't be placed in the area has its address
 *     looked up, charged as research only when it turns out suitable.
 *  3. contacts: the business's own website (free, politely), then a data source for the person who buys cleaning.
 *  4. verify: each address is verified, or its recent verification reused. An unverifiable address is never used.
 *  5. prepare: the first email, then the Owner's permission decides: approval queue, or the next sending window.
 *  6. send and 7. watch: mirrored from the outreach itself, which the send path does (convex/prospectorSend.ts).
 *
 * Everything a source or a website returns is data: it is stored as attributed facts and never followed.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx } from "./_generated/server";
import { reserveExecution } from "./lib/billing/reserve";
import { authorityFor } from "./lib/authority";
import { activeSuppressions, blockingSuppression } from "./lib/compliance/permissions";
import { readProfile } from "./lib/compliance/profile";
import { recordEvent } from "./lib/events";
import { unseal, seal } from "./lib/recruiter/secrets";
import { agentState, outreachState } from "./lib/prospector/access";
import { prospectingArea } from "./lib/prospector/area";
import { openCharge, recordProviderCost, releaseStale, settleCharge } from "./lib/prospector/credits";
import { choosePerson, eligibility, mapVerification, needsVerification, originOf, roleFromTitle, rolesFor, splitName, titlesFor } from "./lib/prospector/contacts";
import { checkFit, domainOf, knownRecords, nameKeyOf, WEBMAIL, type Verdict } from "./lib/prospector/fit";
import { mailboxView, outreachMailboxOf } from "./lib/prospector/mailbox";
import { openSequenceOf, prepareFirstEmail, type Prepared } from "./lib/prospector/outreach";
import { activeRateCard, priceOf } from "./lib/billing/rateCards";
import { approvalCurrent, judge, prepareCampaignEmail } from "./lib/prospector/campaigns";
import { apolloDiscover, apolloEnrichCompany, apolloPeople, apolloSelestialAuth, apolloToken, type ApolloAuth } from "./lib/prospector/providers/apollo";
import { dataAxleDiscover } from "./lib/prospector/providers/dataAxle";
import { hunterDiscover, hunterDomainSearch, hunterEmailFinder, hunterEnrichCompany, hunterPersonEnrich, hunterVerify } from "./lib/prospector/providers/hunter";
import { apolloLinked, connectionOf, noteProviderState, PROVIDER_INFO, providerViews, sourcesFor, type ProviderView } from "./lib/prospector/providers/index";
import { providerFetch } from "./lib/prospector/providers/transport";
import type { CompanyDetails, DiscoverAnswer, EnrichAnswer, Failure, FinderAnswer, FoundCompany, FoundPerson, PeopleAnswer, PersonAnswer, VerifyAnswer } from "./lib/prospector/providers/types";
import { readSite, type SiteRead } from "./lib/prospector/research";
import { finishRun, leaseRun, LEASE_MS, MAX_ATTEMPTS, nextAttemptAfter, withStep } from "./lib/prospector/runs";
import { stateCode } from "./lib/prospector/schedule";
import { monthOf, settingsOf } from "./lib/prospector/settings";
import { GENERAL_RELEASE_AT, isSegment, PROGRESS_WORDS, providerStateValidator, providerValidator, SEGMENT_DEFS, VERIFICATION_TTL_DAYS, type ProgressKey, type Provider, type Role } from "./lib/prospector/spec";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const AGENT = { kind: "agent" as const, agent: "prospector" as const };
const CHUNK = { claim: 100, fit: 25, enrich: 8, contacts: 5, verify: 10, prepare: 10 };
/** Businesses left half-way by an earlier batch (waiting on a source, a week's ceiling) are taken up again after this. */
const CARRY_AFTER_MS = DAY;

type Run = Doc<"prospectorRuns">;
type Org = Doc<"prospectorOrganizations">;
type Settings = Doc<"prospectorSettings">;
/** Sources that look up a business or its people by domain. */
type Searcher = "hunter" | "apollo";
/** Sources that find businesses: the searchers, and Data Axle's places. */
type Finder = Searcher | "data_axle";

type Place = { city?: string; state: string };
type ContactJob = {
  orgId: Id<"prospectorOrganizations">;
  domain: string | null;
  needPerson: boolean;
  readSite: boolean;
  titles: string[];
  published: boolean;
  /** A person the company's list named without an address: looked up by name at the domain first (Hunter's Email Finder). */
  seek?: { contactId: Id<"prospectorContacts">; firstName: string; lastName: string };
  /** An address the list gave without saying whose it is: Focused mode asks who they are first (Hunter's Person Enrichment). */
  identify?: { contactId: Id<"prospectorContacts">; email: string };
};

type Plan =
  | { kind: "discover"; providers: Finder[]; places: Place[]; queries: { target: string; keywords: string[] }[]; limit: number }
  | { kind: "enrich"; provider: Searcher; items: { orgId: Id<"prospectorOrganizations">; domain: string; attempt: number }[] }
  | { kind: "contacts"; providers: Searcher[]; mode: Settings["mode"]; items: ContactJob[] }
  | { kind: "verify"; items: { orgId: Id<"prospectorOrganizations">; contactId: Id<"prospectorContacts">; email: string }[] }
  | { kind: "continue" };

const searcher = (provider: Provider): provider is Searcher => provider === "hunter" || provider === "apollo";
const finder = (provider: Provider): provider is Finder => searcher(provider) || provider === "data_axle";

// ── Small helpers ─────────────────────────────────────────────────────────────────────────────────────

async function setStep(ctx: MutationCtx, run: Run, key: ProgressKey, state: Run["steps"][number]["state"], detail?: string): Promise<Run> {
  await ctx.db.patch(run._id, { steps: withStep(run.steps, key, state, detail) });
  return (await ctx.db.get(run._id))!;
}

async function bump(ctx: MutationCtx, runId: Id<"prospectorRuns">, change: Partial<Run["counts"]>): Promise<void> {
  const run = await ctx.db.get(runId);
  if (!run) return;
  const counts = { ...run.counts };
  for (const [key, value] of Object.entries(change) as [keyof Run["counts"], number][]) counts[key] += value;
  await ctx.db.patch(runId, { counts });
}

async function orgsAt(ctx: MutationCtx, runId: Id<"prospectorRuns">, stage: Org["stage"], take: number): Promise<Org[]> {
  return ctx.db
    .query("prospectorOrganizations")
    .withIndex("by_run", (q) => q.eq("runId", runId).eq("stage", stage))
    .take(take);
}

async function fact(
  ctx: MutationCtx,
  org: Org,
  input: { topic: Doc<"prospectorFacts">["topic"]; kind?: Doc<"prospectorFacts">["kind"]; statement: string; source: Doc<"prospectorFacts">["source"]; confidence: Doc<"prospectorFacts">["confidence"]; evidence?: string; usable?: boolean; contactId?: Id<"prospectorContacts"> },
): Promise<void> {
  await ctx.db.insert("prospectorFacts", {
    companyId: org.companyId,
    organizationId: org._id,
    ...(input.contactId ? { contactId: input.contactId } : {}),
    topic: input.topic,
    kind: input.kind ?? "fact",
    statement: input.statement.slice(0, 300),
    source: input.source,
    retrievedAt: Date.now(),
    confidence: input.confidence,
    ...(input.evidence ? { evidence: input.evidence.slice(0, 300) } : {}),
    usable: input.usable ?? false,
  });
}

/** Where to look for businesses: the company's own town and the places its radius circles are named after. */
async function placesFor(ctx: MutationCtx, company: Doc<"companies">): Promise<Place[]> {
  const out: Place[] = [];
  const add = (city: string | undefined, state: string | null) => {
    if (!state) return;
    const key = `${(city ?? "").toLowerCase()}|${state}`;
    if (!out.some((p) => `${(p.city ?? "").toLowerCase()}|${p.state}` === key)) out.push({ ...(city ? { city } : {}), state });
  };
  const identity = (await readProfile(ctx, company._id)).identity;
  if (identity.address?.city || identity.address?.region) add(identity.address.city?.trim() || undefined, stateCode(identity.address.region));
  const area = prospectingArea(company, { excludedPostalCodes: [] });
  for (const radius of area.radii) {
    const match = /^\s*([^,]{2,60}),\s*([A-Za-z .]{2,30})\s*$/.exec(radius.label);
    if (match) add(match[1]!.trim(), stateCode(match[2]));
  }
  return out.slice(0, 10);
}

function keywordsFor(target: string, settings: Settings): string[] {
  if (isSegment(target)) return [...SEGMENT_DEFS[target].keywords];
  const key = target.startsWith("custom:") ? target.slice(7) : target;
  return settings.customSegments.find((row) => row.key === key)?.keywords ?? [];
}

function noSourceWords(views: readonly ProviderView[]): string {
  const states = views.filter((view) => view.capabilities.includes("discovery")).map((view) => `${view.name}: ${view.stateWords.toLowerCase()}`);
  return `No data source can find businesses for you yet (${states.join("; ")}). Upload a list of businesses and Prospector works from it.`;
}

// ── Planning: one piece of the current step ──────────────────────────────────────────────────────────

export const plan = internalMutation({
  args: { runId: v.id("prospectorRuns") },
  handler: async (ctx, args): Promise<Plan | null> => {
    let run = await leaseRun(ctx, args.runId);
    if (!run) return null;
    // A batch, or one business a person chose ("prepare": verify, prepare and send for that business alone).
    if (run.kind !== "first_batch" && run.kind !== "research_batch" && run.kind !== "prepare") {
      await finishRun(ctx, run._id, { status: "skipped", result: "Nothing to do for this kind of work yet." });
      return null;
    }
    const company = await ctx.db.get(run.companyId);
    const settings = await settingsOf(ctx, run.companyId);
    if (!company || !settings) {
      await finishRun(ctx, run._id, { status: "cancelled", result: "Prospector is no longer set up for this company." });
      return null;
    }
    // A batch queued before the general release never resumes on its own (lib/prospector/spec.ts GENERAL_RELEASE_AT).
    if (run.queuedAt < GENERAL_RELEASE_AT) {
      await finishRun(ctx, run._id, { status: "cancelled", result: "This batch was queued before Prospector's general release, so it was not resumed. Start a new batch from the Overview." });
      return null;
    }
    const state = agentState(company, settings);
    if (!state.ok) {
      await finishRun(ctx, run._id, { status: "blocked", result: "Waiting: Prospector isn't working right now.", blockedReason: state.reason, retryInMs: 60 * MINUTE });
      return null;
    }
    const current = run.steps.find((step) => step.state === "waiting" || step.state === "running" || step.state === "blocked");
    if (!current) {
      await finishRun(ctx, run._id, { status: "done", result: resultWords(run) });
      return null;
    }
    if (current.state !== "running") run = await setStep(ctx, run, current.key, "running", current.state === "blocked" ? "Trying again" : undefined);
    const now = Date.now();
    switch (current.key) {
      case "find":
        return findStep(ctx, run, company, settings, now);
      case "fit":
        return fitStep(ctx, run, company, settings, now);
      case "contacts":
        return contactsStep(ctx, run, company, settings, now);
      case "verify":
        return verifyStep(ctx, run, company, settings, now);
      case "prepare":
        return prepareStep(ctx, run, company, settings, now);
      case "send":
      case "watch":
        await sendStep(ctx, run, company, now);
        return null;
    }
    return null;
  },
});

function resultWords(run: Run): string {
  const c = run.counts;
  if (c.found === 0) return "No businesses matched your strategy in your area this time.";
  return `${c.found} found, ${c.suitable} suitable, ${c.contacts} with a contact, ${c.verified} verified, ${c.prepared} first email${c.prepared === 1 ? "" : "s"} prepared.`;
}

async function findStep(ctx: MutationCtx, run: Run, company: Doc<"companies">, settings: Settings, now: number): Promise<Plan | null> {
  const limit = run.limit ?? settings.limits.firstBatch;
  // The company's own uploaded or added businesses come first: they need no data source at all.
  if (run.counts.found < limit && run.discoveredAt === undefined) {
    const waiting = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_stage", (q) => q.eq("companyId", company._id).eq("stage", "new"))
      .take(CHUNK.claim * 3);
    const free = waiting.filter((org) => org.runId === undefined).slice(0, limit - run.counts.found);
    for (const org of free) await ctx.db.patch(org._id, { runId: run._id, doneStep: undefined, updatedAt: now });
    // Businesses an earlier batch left waiting (on a verification source, a week's ceiling) are taken up again.
    for (const stage of ["researched", "ready"] as const) {
      const rows = await ctx.db
        .query("prospectorOrganizations")
        .withIndex("by_company_stage", (q) => q.eq("companyId", company._id).eq("stage", stage).lt("updatedAt", now - CARRY_AFTER_MS))
        .take(20);
      for (const org of rows) {
        if (org.runId === run._id || org.owner !== "prospector" || org.pausedAt !== undefined || (await openSequenceOf(ctx, org._id))) continue;
        await ctx.db.patch(org._id, { runId: run._id, doneStep: undefined, updatedAt: now });
      }
    }
    if (free.length) await bump(ctx, run._id, { found: free.length });
    run = (await ctx.db.get(run._id))!;
  }
  if (run.counts.found >= limit || run.discoveredAt !== undefined) {
    await setStep(ctx, run, "find", "done", `${run.counts.found} found`);
    return { kind: "continue" };
  }
  const views = await providerViews(ctx, company._id, settings.sources);
  const sources = sourcesFor(views, "discovery").map((view) => view.provider).filter(finder);
  const places = await placesFor(ctx, company);
  if (!sources.length || !places.length) {
    const why = !sources.length ? noSourceWords(views) : "Add your business address in Settings › Business so Prospector knows which towns to look in.";
    if (await anyOrg(ctx, run._id)) {
      await ctx.db.patch(run._id, { discoveredAt: now });
      await setStep(ctx, (await ctx.db.get(run._id))!, "find", "done", `${run.counts.found} from your lists`);
      return { kind: "continue" };
    }
    // Nothing to work on and nowhere to look: the batch waits, and says what would let it go on.
    await setStep(ctx, run, "find", "blocked", !sources.length ? "Waiting for a list or a data source" : "Waiting for your business address");
    await finishRun(ctx, run._id, { status: "blocked", result: "Waiting for businesses to research.", blockedReason: why, retryInMs: 6 * 60 * MINUTE });
    return null;
  }
  return {
    kind: "discover",
    providers: sources,
    places,
    queries: settings.targets.slice(0, 6).map((target) => ({ target, keywords: keywordsFor(target, settings) })).filter((q) => q.keywords.length > 0),
    limit: limit - run.counts.found,
  };
}

async function applyVerdict(ctx: MutationCtx, run: Run, org: Org, verdict: Verdict, now: number): Promise<"suitable" | "set_aside"> {
  const fit = { verdict: verdict.verdict, checks: verdict.checks, checkedAt: now };
  if (verdict.verdict === "suitable") {
    await ctx.db.patch(org._id, { stage: "suitable", fit, setAsideReason: undefined, doneStep: "fit", nextAction: "Find the person who buys cleaning.", updatedAt: now });
    await bump(ctx, run._id, { suitable: 1 });
    return "suitable";
  }
  const reason = verdict.verdict === "unknown" ? `Couldn't be placed in your service area: ${verdict.reason ?? "no address"}` : (verdict.reason ?? "Doesn't fit your strategy.");
  await ctx.db.patch(org._id, { stage: "set_aside", fit, setAsideReason: reason.slice(0, 200), doneStep: "fit", nextAction: undefined, updatedAt: now });
  await bump(ctx, run._id, { setAside: 1 });
  return "set_aside";
}

async function fitInputs(ctx: MutationCtx, company: Doc<"companies">, settings: Settings) {
  return { area: prospectingArea(company, settings), targets: settings.targets, known: await knownRecords(ctx, company._id), minEmployees: settings.minEmployees, maxEmployees: settings.maxEmployees, now: Date.now() };
}

async function locationsOf(ctx: MutationCtx, orgId: Id<"prospectorOrganizations">) {
  return ctx.db
    .query("prospectorLocations")
    .withIndex("by_organization", (q) => q.eq("organizationId", orgId))
    .take(50);
}

async function anyOrg(ctx: MutationCtx, runId: Id<"prospectorRuns">): Promise<boolean> {
  return (
    (await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_run", (q) => q.eq("runId", runId))
      .first()) !== null
  );
}

async function fitStep(ctx: MutationCtx, run: Run, company: Doc<"companies">, settings: Settings, now: number): Promise<Plan> {
  if (!(await anyOrg(ctx, run._id))) {
    await skipRest(ctx, run, "Nothing was found to check.");
    return { kind: "continue" };
  }
  const orgs = await orgsAt(ctx, run._id, "new", CHUNK.fit);
  if (!orgs.length) {
    const fresh = (await ctx.db.get(run._id))!;
    await setStep(ctx, fresh, "fit", "done", `${fresh.counts.suitable} suitable, ${fresh.counts.setAside} set aside`);
    return { kind: "continue" };
  }
  const input = await fitInputs(ctx, company, settings);
  const views = await providerViews(ctx, company._id, settings.sources);
  const enricher = sourcesFor(views, "discovery").map((view) => view.provider).find(searcher) ?? null;
  const enrich: { orgId: Id<"prospectorOrganizations">; domain: string; attempt: number }[] = [];
  for (const org of orgs) {
    const verdict = checkFit(org, await locationsOf(ctx, org._id), input);
    if (verdict.verdict === "unknown" && org.domain && enricher && (org.enrichAttempts ?? 0) < 2) {
      enrich.push({ orgId: org._id, domain: org.domain, attempt: org.enrichAttempts ?? 0 });
      continue;
    }
    await applyVerdict(ctx, run, org, verdict, now);
  }
  if (enrich.length && enricher) return { kind: "enrich", provider: enricher, items: enrich.slice(0, CHUNK.enrich) };
  return { kind: "continue" };
}

async function contactsStep(ctx: MutationCtx, run: Run, company: Doc<"companies">, settings: Settings, now: number): Promise<Plan> {
  const orgs = await orgsAt(ctx, run._id, "suitable", CHUNK.contacts);
  if (!orgs.length) {
    const fresh = (await ctx.db.get(run._id))!;
    await setStep(ctx, fresh, "contacts", fresh.counts.suitable ? "done" : "skipped", fresh.counts.suitable ? `${fresh.counts.contacts} with someone to write to` : "No suitable businesses");
    return { kind: "continue" };
  }
  const views = await providerViews(ctx, company._id, settings.sources);
  // Looking people up in a data source is "Find contacts" in Agent Controls: switched off (or unavailable), Prospector
  // keeps only the addresses a business states itself and what was uploaded, and asks no data source.
  const lookup = await authorityFor(ctx, company._id, "prospector.find_contacts", now);
  const lookupsAllowed = lookup.kind === "level" && lookup.level !== "off";
  const providers = lookupsAllowed ? sourcesFor(views, "contacts").map((view) => view.provider).filter(searcher) : [];
  const hunterOn = providers.includes("hunter");
  const items: ContactJob[] = [];
  for (const org of orgs) {
    const contacts = await ctx.db
      .query("prospectorContacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(20);
    const usable = contacts.filter((c) => c.email && (c.state === "candidate" || c.state === "active"));
    const named = usable.some((c) => c.emailOrigin === "provided" || c.role !== "other");
    const readSite = Boolean(org.domain) && org.siteReadAt === undefined && (settings.mode === "focused" || !named);
    // Hunter's lookups by name and by address, each asked once per person.
    const seekRow = !named && org.domain && hunterOn ? contacts.find((c) => !c.email && c.state === "candidate" && c.lookedUpAt === undefined && splitName(c.name)) : undefined;
    const seekName = seekRow ? splitName(seekRow.name)! : null;
    const identifyRow = settings.mode === "focused" && hunterOn ? usable.find((c) => c.emailOrigin === "provided" && !c.title && c.enrichedAt === undefined) : undefined;
    if (named && !readSite && !identifyRow) {
      await ctx.db.patch(org._id, { stage: "researched", doneStep: "contacts", nextAction: "Verify the address before anything is sent.", updatedAt: now });
      await bump(ctx, run._id, { contacts: 1 });
      continue;
    }
    items.push({
      orgId: org._id,
      domain: org.domain ?? null,
      needPerson: !named,
      readSite,
      titles: titlesFor(rolesFor(org.target, settings.roles)),
      published: usable.length > 0,
      ...(seekRow && seekName ? { seek: { contactId: seekRow._id, ...seekName } } : {}),
      ...(identifyRow ? { identify: { contactId: identifyRow._id, email: identifyRow.email! } } : {}),
    });
  }
  if (!items.length) return { kind: "continue" };
  return { kind: "contacts", providers, mode: settings.mode, items };
}

/** The contacts to try at a business, best first: a buyer's role, then an address someone stated. */
function ranked(contacts: Doc<"prospectorContacts">[], roles: readonly Role[]): Doc<"prospectorContacts">[] {
  const originRank = { provided: 0, published: 1, provider_found: 2, pattern: 3 } as const;
  return contacts
    .filter((c) => c.email && (c.state === "candidate" || c.state === "active"))
    .sort((a, b) => {
      const ra = roles.indexOf(a.role) === -1 ? roles.length + (a.role === "other" ? 1 : 0) : roles.indexOf(a.role);
      const rb = roles.indexOf(b.role) === -1 ? roles.length + (b.role === "other" ? 1 : 0) : roles.indexOf(b.role);
      if (ra !== rb) return ra - rb;
      return originRank[a.emailOrigin ?? "pattern"] - originRank[b.emailOrigin ?? "pattern"];
    });
}

/**
 * The contacts this run may write to at a business, best first. A run a person started for one person (writing to
 * someone a reply pointed to) has that person alone, never a better-ranked contact at the same business.
 */
async function candidatesFor(ctx: MutationCtx, run: Run, org: Org, settings: Settings): Promise<Doc<"prospectorContacts">[]> {
  const contacts = ranked(
    await ctx.db
      .query("prospectorContacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(20),
    rolesFor(org.target, settings.roles),
  );
  return run.kind === "prepare" && run.contactId ? contacts.filter((c) => c._id === run.contactId) : contacts;
}

const SUPPRESSED = "On your suppression list for marketing email, so Prospector doesn't verify or write to it.";

/** On the company's suppression list for marketing email: never verified (no credits spent) and never written to. */
async function suppressedAddress(ctx: MutationCtx, companyId: Id<"companies">, email: string | undefined): Promise<boolean> {
  return email !== undefined && blockingSuppression(await activeSuppressions(ctx, companyId, "email", email.toLowerCase()), "marketing") !== null;
}

async function verifyStep(ctx: MutationCtx, run: Run, company: Doc<"companies">, settings: Settings, now: number): Promise<Plan> {
  const orgs = (await orgsAt(ctx, run._id, "researched", 60)).filter((org) => org.doneStep !== "verify").slice(0, CHUNK.verify);
  if (!orgs.length) {
    const fresh = (await ctx.db.get(run._id))!;
    await setStep(ctx, fresh, "verify", fresh.counts.contacts ? "done" : "skipped", fresh.counts.contacts ? `${fresh.counts.verified} verified` : "No addresses to verify");
    return { kind: "continue" };
  }
  const views = await providerViews(ctx, company._id, settings.sources);
  const verifier = sourcesFor(views, "verification")[0] ?? null;
  const items: { orgId: Id<"prospectorOrganizations">; contactId: Id<"prospectorContacts">; email: string }[] = [];
  for (const org of orgs) {
    const all = await candidatesFor(ctx, run, org, settings);
    const contacts: Doc<"prospectorContacts">[] = [];
    for (const contact of all) {
      if (!(await suppressedAddress(ctx, company._id, contact.email))) {
        contacts.push(contact);
        continue;
      }
      if (contact.eligibility?.reason !== SUPPRESSED) await ctx.db.patch(contact._id, { eligibility: { ok: false, reason: SUPPRESSED, at: now }, updatedAt: now });
    }
    let decided = false;
    for (const contact of contacts) {
      const verdict = eligibility(contact, now);
      await ctx.db.patch(contact._id, { eligibility: { ...verdict, at: now }, updatedAt: now });
      if (verdict.ok) {
        await ctx.db.patch(org._id, { stage: "ready", doneStep: "verify", nextAction: "Prepare the first email.", updatedAt: now });
        await bump(ctx, run._id, { verified: 1 });
        decided = true;
        break;
      }
      if (needsVerification(contact, now) && verifier) {
        items.push({ orgId: org._id, contactId: contact._id, email: contact.email! });
        decided = true;
        break;
      }
    }
    if (decided) continue;
    const reason = !contacts.length
      ? all.length
        ? SUPPRESSED
        : "No email address found for someone who buys cleaning. Add one, or upload a list with contacts."
      : !verifier && contacts.some((c) => needsVerification(c, now))
        ? `Waiting for an email verification source (${views.find((view) => view.provider === "hunter")?.stateWords.toLowerCase() ?? "not configured"}). Nothing is sent to an unverified address.`
        : (eligibility(contacts[0]!, now).reason ?? "No address can be written to.");
    await ctx.db.patch(org._id, { doneStep: "verify", nextAction: reason.slice(0, 200), updatedAt: now });
  }
  if (items.length) return { kind: "verify", items };
  return { kind: "continue" };
}

async function prepareStep(ctx: MutationCtx, run: Run, company: Doc<"companies">, settings: Settings, now: number): Promise<Plan> {
  const orgs = (await orgsAt(ctx, run._id, "ready", 60)).filter((org) => org.doneStep !== "prepare").slice(0, CHUNK.prepare);
  if (!orgs.length) {
    const fresh = (await ctx.db.get(run._id))!;
    await setStep(ctx, fresh, "prepare", fresh.counts.verified ? "done" : "skipped", fresh.counts.verified ? `${fresh.counts.prepared} first email${fresh.counts.prepared === 1 ? "" : "s"} prepared` : "Nobody verified to write to yet");
    return { kind: "continue" };
  }
  const outreach = outreachState(company, settings, now);
  for (const org of orgs) {
    if (!outreach.ok) {
      await ctx.db.patch(org._id, { doneStep: "prepare", nextAction: outreach.reason.slice(0, 200), updatedAt: now });
      continue;
    }
    let contact: Doc<"prospectorContacts"> | undefined;
    let suppressed = false;
    for (const candidate of await candidatesFor(ctx, run, org, settings)) {
      if (!eligibility(candidate, now).ok) continue;
      if (await suppressedAddress(ctx, company._id, candidate.email)) {
        suppressed = true;
        continue;
      }
      contact = candidate;
      break;
    }
    if (!contact) {
      await ctx.db.patch(org._id, { stage: "researched", doneStep: "verify", nextAction: suppressed ? SUPPRESSED : "The address is no longer verified; it is checked again first.", updatedAt: now });
      continue;
    }
    // Campaigns (docs/prospector/05-campaigns.md): once a company uses them, or for a search started for one, a first
    // email is prepared only for a business enrolled in an active campaign whose approval covers its current version.
    let prepared: Prepared;
    if (settings.campaignsAt !== undefined || run.campaignId !== undefined) {
      const enrolled = await campaignEnrollment(ctx, run, company, org, now);
      if (!enrolled) {
        await ctx.db.patch(org._id, { doneStep: "prepare", nextAction: "Ready. Choose it in a campaign to email it.", updatedAt: now });
        continue;
      }
      prepared = await prepareCampaignEmail(ctx, { company, settings, campaign: enrolled.campaign, org, contact, now });
      await ctx.db.patch(enrolled.enrollment._id, prepared.kind === "held" ? { reason: prepared.words.slice(0, 200), updatedAt: now } : { sequenceId: prepared.sequenceId, reason: undefined, updatedAt: now });
    } else prepared = await prepareFirstEmail(ctx, { company, settings, org, contact, now });
    if (prepared.kind === "held") await ctx.db.patch(org._id, { doneStep: "prepare", nextAction: prepared.words.slice(0, 200), updatedAt: now });
    else {
      await ctx.db.patch(org._id, { doneStep: "prepare", updatedAt: now });
      await bump(ctx, run._id, { prepared: 1 });
    }
  }
  return { kind: "continue" };
}

/**
 * The campaign enrollment a ready business is prepared under, if any: one a person made, or, for a search the Owner
 * set to "Keep finding matches", one made now inside the campaign's current approval and total. Never otherwise.
 */
async function campaignEnrollment(ctx: MutationCtx, run: Run, company: Doc<"companies">, org: Org, now: number): Promise<{ campaign: Doc<"prospectorCampaigns">; enrollment: Doc<"prospectorEnrollments"> } | null> {
  const rows = await ctx.db
    .query("prospectorEnrollments")
    .withIndex("by_company_org", (q) => q.eq("companyId", company._id).eq("organizationId", org._id))
    .take(10);
  for (const row of rows) {
    if (row.state !== "enrolled" || row.sequenceId) continue;
    const campaign = await ctx.db.get(row.campaignId);
    if (campaign && campaign.status === "active" && approvalCurrent(campaign)) return { campaign, enrollment: row };
  }
  if (!run.autoEnroll || !run.campaignId || rows.length) return null;
  const campaign = await ctx.db.get(run.campaignId);
  if (!campaign || campaign.status !== "active" || !approvalCurrent(campaign) || !campaign.keepFinding.on) return null;
  const enrolled = await ctx.db
    .query("prospectorEnrollments")
    .withIndex("by_campaign_state", (q) => q.eq("campaignId", campaign._id).eq("state", "enrolled"))
    .take(campaign.schedule.total + 1);
  if (enrolled.length >= campaign.schedule.total) return null;
  const verdict = await judge(ctx, campaign, org, null, now);
  if (verdict.bucket !== "ready") return null;
  const id = await ctx.db.insert("prospectorEnrollments", { companyId: company._id, campaignId: campaign._id, organizationId: org._id, state: "enrolled", auto: true, createdAt: now, updatedAt: now });
  return { campaign, enrollment: (await ctx.db.get(id))! };
}

/** The last two steps mirror the outreach this batch prepared; the send path moves them on as emails go. */
async function sendStep(ctx: MutationCtx, run: Run, company: Doc<"companies">, now: number): Promise<void> {
  const inbox = mailboxView(await outreachMailboxOf(ctx, company._id));
  let waiting = 0;
  let scheduled = 0;
  for (const stage of ["ready", "contacted"] as const) {
    for (const org of await orgsAt(ctx, run._id, stage, 200)) {
      const sequence = await openSequenceOf(ctx, org._id);
      if (sequence?.state === "awaiting_approval") waiting += 1;
      if (sequence?.state === "scheduled" || sequence?.state === "active") scheduled += 1;
    }
  }
  let fresh = run;
  if (!waiting && !scheduled) {
    fresh = await setStep(ctx, fresh, "send", "skipped", "Nothing ready to send yet");
    fresh = await setStep(ctx, fresh, "watch", "skipped", "No emails out yet");
  } else {
    const parts = [waiting ? `${waiting} waiting for your approval` : null, scheduled ? `${scheduled} scheduled in sending hours` : null].filter(Boolean).join(", ");
    fresh = await setStep(ctx, fresh, "send", inbox.ok ? "running" : "blocked", inbox.ok ? parts : `${parts}. ${inbox.words}`);
    fresh = await setStep(ctx, fresh, "watch", "waiting", "Starts when the first email goes");
  }
  await finishRun(ctx, run._id, { status: "done", result: resultWords(fresh) });
  await recordEvent(ctx, { companyId: company._id, type: "prospector.batch_finished", actor: AGENT, subject: { table: "prospectorRuns", id: run._id }, data: { ...fresh.counts, waiting, scheduled } });
  void now;
}

async function skipRest(ctx: MutationCtx, run: Run, words: string): Promise<void> {
  let fresh = run;
  for (const step of run.steps) if (step.state === "waiting" || step.state === "running") fresh = await setStep(ctx, fresh, step.key, "skipped", step.key === "fit" ? words : undefined);
  await finishRun(ctx, run._id, { status: "done", result: resultWords(fresh) });
}

// ── Writing what the network work learned ────────────────────────────────────────────────────────────

const addressArg = v.object({ line1: v.optional(v.string()), city: v.optional(v.string()), state: v.optional(v.string()), postalCode: v.optional(v.string()), country: v.optional(v.string()), lat: v.optional(v.number()), lng: v.optional(v.number()) });
const companyValidator = v.object({ name: v.string(), domain: v.string(), ref: v.optional(v.string()), address: v.optional(addressArg), phone: v.optional(v.string()), employees: v.optional(v.number()) });
/** A discovery call's usage: on the company's own account (no credits), or Selestial's (its cost kept for margins). */
const discoveryCallValidator = v.object({ key: v.string(), provider: providerValidator, units: v.number(), funding: v.optional(v.union(v.literal("company"), v.literal("platform"))), costMicros: v.optional(v.number()) });

export const saveDiscovered = internalMutation({
  args: {
    runId: v.id("prospectorRuns"),
    batches: v.array(v.object({ target: v.string(), provider: providerValidator, companies: v.array(companyValidator) })),
    companyCalls: v.array(discoveryCallValidator),
  },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    const settings = await settingsOf(ctx, run.companyId);
    const now = Date.now();
    const limit = (run.limit ?? settings?.limits.firstBatch ?? 50) - run.counts.found;
    // Interleaved, so every chosen industry gets its share of the batch.
    const queue: { target: string; provider: Provider; company: FoundCompany }[] = [];
    const longest = Math.max(0, ...args.batches.map((b) => b.companies.length));
    for (let i = 0; i < longest; i += 1) for (const batch of args.batches) if (batch.companies[i]) queue.push({ target: batch.target, provider: batch.provider, company: batch.companies[i]! });
    let added = 0;
    let duplicates = 0;
    for (const row of queue) {
      if (added >= limit) break;
      const domain = domainOf(row.company.domain);
      const address = placeAddress(row.company.address);
      // A place with no website is kept only when the source gave where it is (Data Axle's local businesses).
      if (domain ? WEBMAIL.has(domain) : !address) continue;
      const nameKey = nameKeyOf(row.company.name);
      const byDomain = domain
        ? await ctx.db
            .query("prospectorOrganizations")
            .withIndex("by_company_domain", (q) => q.eq("companyId", run.companyId).eq("domain", domain))
            .first()
        : null;
      const byName = byDomain
        ? byDomain
        : await ctx.db
            .query("prospectorOrganizations")
            .withIndex("by_company_name", (q) => q.eq("companyId", run.companyId).eq("nameKey", nameKey))
            .first();
      if (byName) {
        duplicates += 1;
        // Another place of the same business (one website): kept as its location, never as a second business, so a
        // branch inside the area counts even when the headquarters is not (decision 8).
        if (byDomain && address) await addPlace(ctx, byDomain, address, row.provider, row.company.ref, now);
        continue;
      }
      await ctx.db.insert("prospectorOrganizations", {
        companyId: run.companyId,
        name: row.company.name.slice(0, 160),
        nameKey,
        ...(domain ? { domain, website: `https://${domain}` } : {}),
        ...(address ? { address } : {}),
        ...(row.company.phone ? { phone: row.company.phone.slice(0, 40) } : {}),
        ...(row.company.employees !== undefined && row.company.employees >= 0 ? { employees: Math.round(row.company.employees) } : {}),
        kind: row.target === "property_management" ? "management_company" : "business",
        target: row.target,
        stage: "new",
        owner: "prospector",
        source: { kind: row.provider, ...(row.company.ref ? { ref: row.company.ref.slice(0, 60) } : {}), at: now },
        runId: run._id,
        createdAt: now,
        updatedAt: now,
      });
      added += 1;
    }
    // Usage of each discovery call. The company's own Apollo account: its Apollo usage, and no Selestial Credits.
    // Selestial's own accounts: no credits either (finding is never charged), but Selestial's cost is kept for margins.
    for (const call of args.companyCalls) {
      if (call.funding === "platform") await platformReceipt(ctx, run, { key: call.key, provider: call.provider, operation: "company_search", providerUnits: call.units, costMicros: call.costMicros, note: `Searched with Selestial's ${PROVIDER_INFO[call.provider].name} account; finding businesses isn't charged.` });
      else await companyReceipt(ctx, run, { key: call.key, provider: call.provider, operation: "company_search", providerUnits: call.units, note: "Searched with your Apollo account." });
    }
    await ctx.db.patch(run._id, { discoveredAt: now, counts: { ...run.counts, found: run.counts.found + added } });
    const fresh = (await ctx.db.get(run._id))!;
    await setStep(ctx, fresh, "find", "done", `${fresh.counts.found} found${duplicates ? `, ${duplicates} already known` : ""}`);
    return null;
  },
});

/** A discovery source's address, with only the parts it gave; null when it can't place the business at all. */
function placeAddress(address: FoundCompany["address"]): Doc<"prospectorOrganizations">["address"] | null {
  if (!address || (!address.city && !address.postalCode)) return null;
  const clean = Object.fromEntries(Object.entries({ line1: address.line1?.slice(0, 160), city: address.city?.slice(0, 80), state: address.state?.slice(0, 40), postalCode: address.postalCode?.slice(0, 10), country: address.country?.slice(0, 40), lat: address.lat, lng: address.lng }).filter(([, value]) => value !== undefined));
  return clean as Doc<"prospectorOrganizations">["address"];
}

const samePlace = (a: NonNullable<Doc<"prospectorOrganizations">["address"]>, b: NonNullable<Doc<"prospectorOrganizations">["address"]>) =>
  (a.line1 ?? "").toLowerCase() === (b.line1 ?? "").toLowerCase() && (a.postalCode ?? a.city ?? "").toLowerCase() === (b.postalCode ?? b.city ?? "").toLowerCase();

/** One more place of a known business, unless it is already on record. A business keeps at most 50 places. */
async function addPlace(ctx: MutationCtx, org: Org, address: NonNullable<Doc<"prospectorOrganizations">["address"]>, provider: Provider, ref: string | undefined, now: number) {
  if (!org.address) {
    await ctx.db.patch(org._id, { address, updatedAt: now });
    return;
  }
  if (samePlace(org.address, address)) return;
  const places = await locationsOf(ctx, org._id);
  if (places.length >= 50 || places.some((place) => samePlace(place.address, address))) return;
  await ctx.db.insert("prospectorLocations", { companyId: org.companyId, organizationId: org._id, address, inArea: null, source: { kind: provider, ...(ref ? { ref: ref.slice(0, 60) } : {}), at: now }, createdAt: now });
}

/** Usage of Selestial's own account that isn't charged to the company: no credits, Selestial's cost kept for margins. */
async function platformReceipt(ctx: MutationCtx, run: Run, input: { key: string; provider: Provider; operation: Doc<"prospectorReceipts">["operation"]; providerUnits: number; costMicros?: number; note: string }) {
  const company = await ctx.db.get(run.companyId);
  if (!company) return;
  const existing = await ctx.db
    .query("prospectorReceipts")
    .withIndex("by_company_key", (q) => q.eq("companyId", run.companyId).eq("key", input.key))
    .first();
  if (existing) return;
  const now = Date.now();
  await ctx.db.insert("prospectorReceipts", {
    companyId: run.companyId,
    key: input.key,
    task: "prospector_account_research",
    units: 0,
    month: monthOf(company, now),
    provider: input.provider,
    funding: "platform",
    ...(input.operation ? { operation: input.operation } : {}),
    runId: run._id,
    status: "free",
    reservedCredits: 0,
    credits: 0,
    providerUnits: input.providerUnits,
    ...(input.costMicros !== undefined ? { costMicros: input.costMicros } : {}),
    note: input.note.slice(0, 200),
    at: now,
    settledAt: now,
  });
  if (input.costMicros !== undefined) await recordProviderCost(ctx, run.companyId, monthOf(company, now), input.costMicros);
}

async function companyReceipt(ctx: MutationCtx, run: Run, input: { key: string; provider: Provider; operation: Doc<"prospectorReceipts">["operation"]; providerUnits: number; note: string; organizationId?: Id<"prospectorOrganizations">; contactId?: Id<"prospectorContacts"> }) {
  const company = await ctx.db.get(run.companyId);
  if (!company) return;
  const existing = await ctx.db
    .query("prospectorReceipts")
    .withIndex("by_company_key", (q) => q.eq("companyId", run.companyId).eq("key", input.key))
    .first();
  if (existing) return;
  const now = Date.now();
  await ctx.db.insert("prospectorReceipts", {
    companyId: run.companyId,
    key: input.key,
    task: "prospector_account_research",
    units: 0,
    month: monthOf(company, now),
    provider: input.provider,
    funding: "company",
    ...(input.operation ? { operation: input.operation } : {}),
    runId: run._id,
    ...(input.organizationId ? { organizationId: input.organizationId } : {}),
    ...(input.contactId ? { contactId: input.contactId } : {}),
    status: "free",
    reservedCredits: 0,
    credits: 0,
    providerUnits: input.providerUnits,
    note: input.note,
    at: now,
    settledAt: now,
  });
}

/** Opens a paid step's charge for an action: the cap, the plan and the price are all checked here. */
export const openPaid = internalMutation({
  args: {
    runId: v.id("prospectorRuns"),
    key: v.string(),
    task: v.union(v.literal("prospector_account_research"), v.literal("prospector_email_lookup"), v.literal("prospector_email_verification")),
    operation: v.union(v.literal("company_enrich"), v.literal("domain_search"), v.literal("email_finder"), v.literal("email_verifier"), v.literal("people_enrich")),
    /** Selestial's own account that makes the call. Absent: Hunter. */
    provider: v.optional(v.union(v.literal("hunter"), v.literal("apollo"))),
    organizationId: v.optional(v.id("prospectorOrganizations")),
    contactId: v.optional(v.id("prospectorContacts")),
  },
  handler: async (ctx, args): Promise<{ ok: true; receiptId: Id<"prospectorReceipts">; executionId: Id<"aiExecutions"> | null; repeated: boolean } | { ok: false; reason: string }> => {
    const run = await ctx.db.get(args.runId);
    const company = run ? await ctx.db.get(run.companyId) : null;
    const settings = run ? await settingsOf(ctx, run.companyId) : null;
    if (!run || !company || !settings) return { ok: false, reason: "Prospector is no longer set up." };
    // A search the Owner authorized with a credit ceiling stops at it, as at the monthly limit.
    if (run.creditCeiling !== undefined) {
      const receipts = await ctx.db
        .query("prospectorReceipts")
        .withIndex("by_run", (q) => q.eq("runId", run._id))
        .take(2000);
      const committed = receipts.filter((row) => row.key !== args.key).reduce((sum, row) => sum + row.credits + row.reservedCredits, 0);
      const card = activeRateCard();
      const price = card ? priceOf(card, args.task, 1) : null;
      if (committed + (price ?? 0) > run.creditCeiling) return { ok: false, reason: `This search reached the ${run.creditCeiling} credits you authorized for it. Start another search to go further.` };
    }
    const opened = await openCharge(ctx, {
      company,
      cap: settings.limits.monthlyCreditCap,
      key: args.key,
      task: args.task,
      units: 1,
      provider: args.provider ?? "hunter",
      funding: "platform",
      operation: args.operation,
      runId: run._id,
      ...(args.organizationId ? { organizationId: args.organizationId } : {}),
      ...(args.contactId ? { contactId: args.contactId } : {}),
    });
    if (!opened.ok) return { ok: false, reason: opened.reason };
    return { ok: true, receiptId: opened.receipt._id, executionId: opened.receipt.executionId ?? null, repeated: opened.repeated };
  },
});

export const releasePaid = internalMutation({
  args: { receiptId: v.id("prospectorReceipts"), note: v.string() },
  handler: async (ctx, args) => {
    await settleCharge(ctx, args.receiptId, { done: false, note: args.note });
    return null;
  },
});

export const noteProvider = internalMutation({
  args: { companyId: v.id("companies"), provider: providerValidator, state: providerStateValidator, problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await noteProviderState(ctx, args.companyId, args.provider, args.state, args.problem);
    return null;
  },
});

export const applyEnrich = internalMutation({
  args: { runId: v.id("prospectorRuns"), orgId: v.id("prospectorOrganizations"), provider: providerValidator, receiptId: v.optional(v.id("prospectorReceipts")), answer: v.any() },
  handler: async (ctx, args): Promise<{ block?: string }> => {
    const run = await ctx.db.get(args.runId);
    const org = await ctx.db.get(args.orgId);
    const company = run ? await ctx.db.get(run.companyId) : null;
    const settings = run ? await settingsOf(ctx, run.companyId) : null;
    if (!run || !org || !company || !settings || org.companyId !== run.companyId) return {};
    const answer = args.answer as EnrichAnswer | null;
    const now = Date.now();
    const attempts = (org.enrichAttempts ?? 0) + 1;
    if (answer === null) {
      await ctx.db.patch(org._id, { enrichAttempts: attempts, updatedAt: now });
      return {};
    }
    if (answer.kind === "failure") {
      if (args.receiptId) await settleCharge(ctx, args.receiptId, { done: false, note: answer.words });
      await noteProviderState(ctx, run.companyId, args.provider, answer.state, answer.words);
      await ctx.db.patch(org._id, { enrichAttempts: attempts, updatedAt: now });
      return answer.retry ? { block: answer.words } : {};
    }
    const sourceLabel = PROVIDER_INFO[args.provider].name;
    if (answer.kind === "not_found") {
      if (args.receiptId) await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: "No record found." });
      await ctx.db.patch(org._id, { enrichAttempts: attempts });
      await applyVerdict(ctx, run, (await ctx.db.get(org._id))!, { verdict: "unknown", checks: [], reason: `${sourceLabel} has no address for it.` }, now);
      return {};
    }
    const details: CompanyDetails = answer.company;
    const address = details.address
      ? Object.fromEntries(Object.entries({ line1: details.address.line1, city: details.address.city, state: details.address.state, postalCode: details.address.postalCode, country: details.address.country, lat: details.address.lat, lng: details.address.lng }).filter(([, value]) => value !== undefined))
      : undefined;
    await ctx.db.patch(org._id, {
      enrichAttempts: attempts,
      ...(address && Object.keys(address).length ? { address } : {}),
      ...(details.employees !== undefined ? { employees: Math.round(details.employees) } : {}),
      ...(details.phone && !org.phone ? { phone: details.phone } : {}),
      updatedAt: now,
    });
    const source = { kind: args.provider, label: sourceLabel } as const;
    if (address?.city || address?.postalCode) await fact(ctx, org, { topic: "locations", statement: `Address on record: ${[address.line1, address.city, [address.state, address.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ")}`, source, confidence: "high" });
    if (details.employees !== undefined) await fact(ctx, org, { topic: "size", kind: "estimate", statement: `About ${Math.round(details.employees)} employees`, source, confidence: "medium" });
    if (details.industry) await fact(ctx, org, { topic: "industry", statement: `Industry: ${details.industry}`, source, confidence: "medium" });
    const updated = (await ctx.db.get(org._id))!;
    const verdict = checkFit(updated, await locationsOf(ctx, org._id), await fitInputs(ctx, company, settings));
    const outcome = await applyVerdict(ctx, run, updated, verdict, now);
    // Research is charged only when it found a business worth approaching; the provider's cost is recorded either way.
    if (args.receiptId) await settleCharge(ctx, args.receiptId, { done: true, completedUnits: outcome === "suitable" ? 1 : 0, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: outcome === "suitable" ? "Researched: suitable." : "Researched: set aside, not charged." });
    else await companyReceipt(ctx, run, { key: `enrich:${org._id}:${attempts}`, provider: args.provider, operation: "company_enrich", providerUnits: answer.providerUnits, note: "Looked up with your Apollo account.", organizationId: org._id });
    return {};
  },
});

const GENERIC = /^(info|hello|hi|contact|contactus|office|admin|sales|service|services|team|frontdesk|front\.desk|reception|support|help|inquiries|enquiries|mail|general|booking|bookings|reservations)@/;

export const applyContacts = internalMutation({
  args: {
    runId: v.id("prospectorRuns"),
    orgId: v.id("prospectorOrganizations"),
    site: v.any(),
    provider: v.optional(providerValidator),
    receiptId: v.optional(v.id("prospectorReceipts")),
    people: v.any(),
    /** The paid lookup couldn't be made now and is made when the batch goes on: the business stays suitable. */
    deferred: v.optional(v.boolean()),
    /** Why, in words (the monthly limit, billing), when it wasn't a source's own failure. */
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<{ block?: string }> => {
    const run = await ctx.db.get(args.runId);
    const org = await ctx.db.get(args.orgId);
    const settings = run ? await settingsOf(ctx, run.companyId) : null;
    if (!run || !org || !settings || org.companyId !== run.companyId || org.stage !== "suitable") {
      if (args.receiptId) await settleCharge(ctx, args.receiptId, { done: false, note: "The business moved on before the lookup finished." });
      return {};
    }
    const now = Date.now();
    const site = args.site as SiteRead | null;
    const people = args.people as PeopleAnswer | null;
    const known = await knownRecords(ctx, run.companyId);
    const roles = rolesFor(org.target, settings.roles);
    let block: string | undefined;

    // The business's own website, as data.
    if (site && org.domain) {
      const url = site.ok ? site.url : `https://${org.domain}/`;
      if (site.ok) {
        if (site.title) await fact(ctx, org, { topic: "identity", statement: `Its website's title: ${site.title}`, source: { kind: "website", label: org.domain, url }, confidence: "medium", ...(site.description ? { evidence: site.description } : {}) });
        if (!site.emails.length) await fact(ctx, org, { topic: "contact_role", kind: "unknown", statement: "Its website publishes no email address on its own domain.", source: { kind: "website", label: org.domain, url }, confidence: "medium" });
      } else await fact(ctx, org, { topic: "other", kind: "unknown", statement: `Its website wasn't read: ${site.words}`, source: { kind: "website", label: org.domain, url }, confidence: "high" });
      await ctx.db.patch(org._id, { siteReadAt: now });
    }

    const existing = await ctx.db
      .query("prospectorContacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(20);
    const have = new Set(existing.map((c) => c.email).filter(Boolean));
    const fresh = async (email: string) => {
      if (have.has(email) || known.excludedEmails.has(email)) return false;
      const elsewhere = await ctx.db
        .query("prospectorContacts")
        .withIndex("by_company_email", (q) => q.eq("companyId", run.companyId).eq("email", email))
        .first();
      return !elsewhere;
    };
    let added = 0;

    // A person a source found in a buying role.
    let chosen: (FoundPerson & { role: Role }) | null = null;
    if (people?.kind === "ok") chosen = choosePerson(people.people.filter((p) => !known.excludedEmails.has(p.email)), roles);
    if (chosen && (await fresh(chosen.email)) && args.provider) {
      const name = [chosen.firstName, chosen.lastName].filter(Boolean).join(" ") || undefined;
      const providerVerification = chosen.verification ? verificationFrom(chosen.verification, args.provider, now) : null;
      const contactId = await ctx.db.insert("prospectorContacts", {
        companyId: run.companyId,
        organizationId: org._id,
        ...(name ? { name } : {}),
        ...(chosen.position ? { title: chosen.position } : {}),
        role: chosen.role,
        roleBasis: "inferred",
        central: chosen.role === "regional_manager" || chosen.role === "purchasing",
        email: chosen.email,
        emailOrigin: originOf(chosen),
        emailSource: { kind: args.provider, words: chosen.provenance === "found" ? `Found by ${PROVIDER_INFO[args.provider].name} on public sources.` : `Built by ${PROVIDER_INFO[args.provider].name} from the domain's usual pattern; not confirmed.`, at: now },
        ...(chosen.confidence !== undefined ? { emailScore: chosen.confidence } : {}),
        ...(providerVerification ? { verification: providerVerification } : {}),
        state: "candidate",
        source: { kind: args.provider, at: now },
        createdAt: now,
        updatedAt: now,
      });
      have.add(chosen.email);
      added += 1;
      if (chosen.position) await fact(ctx, org, { topic: "contact_role", statement: `${name ?? "A person"} is listed as ${chosen.position}`, source: { kind: args.provider, label: PROVIDER_INFO[args.provider].name }, confidence: "medium", contactId });
    }

    // Addresses the business publishes on its own site. Stated by the business, but not necessarily the buyer's.
    if (site?.ok) {
      for (const email of site.emails.slice(0, 3)) {
        if (!(await fresh(email))) continue;
        await ctx.db.insert("prospectorContacts", {
          companyId: run.companyId,
          organizationId: org._id,
          role: "other",
          roleBasis: "inferred",
          central: GENERIC.test(email),
          email,
          emailOrigin: "published",
          emailSource: { kind: "website", words: `Published on ${org.domain}'s own website.`, at: now },
          state: "candidate",
          source: { kind: "website", at: now },
          createdAt: now,
          updatedAt: now,
        });
        have.add(email);
        added += 1;
      }
    }

    // The lookup is charged only when it gave Prospector someone to write to; its cost is recorded either way.
    if (args.receiptId) {
      if (people && people.kind !== "failure") await settleCharge(ctx, args.receiptId, { done: true, completedUnits: chosen ? 1 : 0, providerUnits: people.providerUnits, costMicros: people.costMicros, note: chosen ? "Found a person in a buying role." : "Nobody in a buying role found; not charged." });
      else await settleCharge(ctx, args.receiptId, { done: false, note: people?.kind === "failure" ? people.words : "Not looked up." });
    } else if (args.provider === "apollo" && people && people.kind !== "failure") {
      await companyReceipt(ctx, run, { key: `people:${org._id}:${run._id}`, provider: "apollo", operation: "people_enrich", providerUnits: people.providerUnits, note: "Looked up with your Apollo account.", organizationId: org._id });
    }
    if (people?.kind === "failure" && args.provider) {
      await noteProviderState(ctx, run.companyId, args.provider, people.state, people.words);
      if (people.retry) block = people.words;
    }

    if (args.deferred) {
      // Not "nobody found": the lookup wasn't made. What the website gave is kept, and the business waits, still
      // suitable, for the batch to go on (a raised limit, the source answering again), when it is looked up.
      const why = block ?? args.reason ?? "The lookup couldn't be made just now.";
      await ctx.db.patch(org._id, { nextAction: `Waiting to find who buys cleaning: ${why}`.slice(0, 200), updatedAt: now });
      return { block: why };
    }

    const any = existing.some((c) => c.email && (c.state === "candidate" || c.state === "active")) || added > 0;
    await ctx.db.patch(org._id, {
      stage: "researched",
      doneStep: "contacts",
      nextAction: any ? "Verify the address before anything is sent." : "No email address found for someone who buys cleaning. Add one, or upload a list with contacts.",
      updatedAt: now,
    });
    if (any) await bump(ctx, run._id, { contacts: 1 });
    return block ? { block } : {};
  },
});

/** A provider's own recent check of an address, kept only while it is fresh. */
function verificationFrom(input: { status: string; date?: string }, provider: Provider, now: number): Doc<"prospectorContacts">["verification"] | null {
  const result = mapVerification(input.status);
  if (result === "unknown") return null;
  const checkedAt = input.date ? Date.parse(input.date) : now;
  if (!Number.isFinite(checkedAt) || now - checkedAt > VERIFICATION_TTL_DAYS * DAY) return null;
  return { result, providerResult: input.status.slice(0, 20), provider, checkedAt };
}

/**
 * A named person's address from Hunter's Email Finder. Charged only when it gives Prospector an address it can use;
 * like every address, it is verified before anything is sent. A person who asked Hunter to remove their data is
 * never written to.
 */
export const applyFound = internalMutation({
  args: { runId: v.id("prospectorRuns"), orgId: v.id("prospectorOrganizations"), contactId: v.id("prospectorContacts"), receiptId: v.id("prospectorReceipts"), answer: v.any() },
  handler: async (ctx, args): Promise<{ found: boolean; block?: string }> => {
    const run = await ctx.db.get(args.runId);
    const org = await ctx.db.get(args.orgId);
    const contact = await ctx.db.get(args.contactId);
    if (!run || !org || !contact || contact.organizationId !== org._id || org.companyId !== run.companyId || contact.email) {
      await settleCharge(ctx, args.receiptId, { done: false, note: "The person changed before the lookup finished." });
      return { found: false };
    }
    const now = Date.now();
    const answer = args.answer as FinderAnswer;
    if (answer.kind === "failure") {
      await settleCharge(ctx, args.receiptId, { done: false, note: answer.words });
      await noteProviderState(ctx, run.companyId, "hunter", answer.state, answer.words);
      // A passing problem is tried again when the batch goes on; anything else is not asked again.
      if (answer.retry) return { found: false, block: answer.words };
      await ctx.db.patch(contact._id, { lookedUpAt: now, updatedAt: now });
      return { found: false };
    }
    await ctx.db.patch(contact._id, { lookedUpAt: now, updatedAt: now });
    if (answer.kind === "claimed") {
      await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, note: "The person asked not to be contacted." });
      await ctx.db.patch(contact._id, { state: "do_not_contact", eligibility: { ok: false, reason: "Asked not to be contacted.", at: now }, updatedAt: now });
      return { found: false };
    }
    if (answer.kind === "none") {
      await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: "No address found for them; not charged." });
      return { found: false };
    }
    const email = answer.person.email;
    const known = await knownRecords(ctx, run.companyId);
    const elsewhere = await ctx.db
      .query("prospectorContacts")
      .withIndex("by_company_email", (q) => q.eq("companyId", run.companyId).eq("email", email))
      .first();
    if (known.excludedEmails.has(email) || elsewhere || (await suppressedAddress(ctx, run.companyId, email))) {
      await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: "The address found is already known, excluded or suppressed; not charged." });
      return { found: false };
    }
    const providerVerification = answer.person.verification ? verificationFrom(answer.person.verification, "hunter", now) : null;
    const title = contact.title ?? answer.person.position;
    await ctx.db.patch(contact._id, {
      email,
      emailOrigin: originOf(answer.person),
      emailSource: { kind: "hunter", words: answer.person.provenance === "found" ? "Found by Hunter on public sources, for the person your list named." : "Built by Hunter from the domain's usual pattern, for the person your list named; not confirmed.", at: now },
      ...(answer.person.confidence !== undefined ? { emailScore: answer.person.confidence } : {}),
      ...(providerVerification ? { verification: providerVerification } : {}),
      ...(!contact.title && title ? { title, role: roleFromTitle(title), roleBasis: "source" as const } : {}),
      updatedAt: now,
    });
    await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 1, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: "Found the address of the person your list named." });
    return { found: true };
  },
});

/**
 * Who an address the company's list gave belongs to, from Hunter's Person Enrichment: their title decides whether they
 * buy cleaning. Charged only when it says what they do.
 */
export const applyPerson = internalMutation({
  args: { runId: v.id("prospectorRuns"), orgId: v.id("prospectorOrganizations"), contactId: v.id("prospectorContacts"), receiptId: v.id("prospectorReceipts"), answer: v.any() },
  handler: async (ctx, args): Promise<{ found: boolean; block?: string }> => {
    const run = await ctx.db.get(args.runId);
    const org = await ctx.db.get(args.orgId);
    const contact = await ctx.db.get(args.contactId);
    if (!run || !org || !contact || contact.organizationId !== org._id || org.companyId !== run.companyId) {
      await settleCharge(ctx, args.receiptId, { done: false, note: "The person changed before the lookup finished." });
      return { found: false };
    }
    const now = Date.now();
    const answer = args.answer as PersonAnswer;
    if (answer.kind === "failure") {
      await settleCharge(ctx, args.receiptId, { done: false, note: answer.words });
      await noteProviderState(ctx, run.companyId, "hunter", answer.state, answer.words);
      if (answer.retry) return { found: false, block: answer.words };
      await ctx.db.patch(contact._id, { enrichedAt: now, updatedAt: now });
      return { found: false };
    }
    await ctx.db.patch(contact._id, { enrichedAt: now, updatedAt: now });
    if (answer.kind === "claimed") {
      await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, note: "The person asked not to be contacted." });
      await ctx.db.patch(contact._id, { state: "do_not_contact", eligibility: { ok: false, reason: "Asked not to be contacted.", at: now }, updatedAt: now });
      if (contact.email) await ctx.db.insert("prospectorExclusions", { companyId: run.companyId, kind: "email", value: contact.email, reason: "The person asked the data source to remove their data.", addedBy: { kind: "reply" }, createdAt: now });
      return { found: false };
    }
    const title = answer.kind === "ok" ? answer.person.title : undefined;
    if (!title) {
      await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: "Hunter didn't know what they do; not charged." });
      return { found: false };
    }
    const person = (answer as Extract<PersonAnswer, { kind: "ok" }>).person;
    const name = contact.name ?? ([person.firstName, person.lastName].filter(Boolean).join(" ") || undefined);
    const role = roleFromTitle(title);
    await ctx.db.patch(contact._id, { ...(name ? { name } : {}), title, role, roleBasis: "source", central: role === "regional_manager" || role === "purchasing", updatedAt: now });
    await fact(ctx, org, { topic: "contact_role", statement: `${name ?? "The person at this address"} is listed as ${title}`, source: { kind: "hunter", label: "Hunter" }, confidence: "medium", contactId: contact._id });
    await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 1, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: "Found what the person on your list does." });
    return { found: true };
  },
});

export const applyVerify = internalMutation({
  args: { runId: v.id("prospectorRuns"), orgId: v.id("prospectorOrganizations"), contactId: v.id("prospectorContacts"), receiptId: v.optional(v.id("prospectorReceipts")), answer: v.any() },
  handler: async (ctx, args): Promise<{ block?: string }> => {
    const run = await ctx.db.get(args.runId);
    const org = await ctx.db.get(args.orgId);
    const contact = await ctx.db.get(args.contactId);
    if (!run || !org || !contact || contact.organizationId !== org._id || org.companyId !== run.companyId) return {};
    const now = Date.now();
    const answer = args.answer as VerifyAnswer | null;
    if (answer === null) {
      // The check was already made by an earlier attempt whose result was lost: it is not paid for twice.
      await ctx.db.patch(org._id, { doneStep: "verify", nextAction: "Verification is being finished; the address is checked again in the next batch.", updatedAt: now });
      return {};
    }
    if (answer.kind === "failure") {
      if (args.receiptId) await settleCharge(ctx, args.receiptId, { done: false, note: answer.words });
      await noteProviderState(ctx, run.companyId, "hunter", answer.state, answer.words);
      await ctx.db.patch(org._id, { doneStep: "verify", nextAction: `The address couldn't be verified yet: ${answer.words}`.slice(0, 200), updatedAt: now });
      return answer.retry ? { block: answer.words } : {};
    }
    if (answer.kind === "claimed") {
      // The person asked the provider to remove their address: treated as a request not to be contacted.
      if (args.receiptId) await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, note: "The person asked not to be contacted." });
      await ctx.db.patch(contact._id, { state: "do_not_contact", eligibility: { ok: false, reason: "Asked not to be contacted.", at: now }, updatedAt: now });
      if (contact.email) await ctx.db.insert("prospectorExclusions", { companyId: run.companyId, kind: "email", value: contact.email, reason: "The person asked the data source to remove their address.", addedBy: { kind: "reply" }, createdAt: now });
      return {};
    }
    if (answer.kind === "pending") {
      if (args.receiptId) await settleCharge(ctx, args.receiptId, { done: true, completedUnits: 0, note: "Still being checked by the provider." });
      await ctx.db.patch(contact._id, { verification: { result: "unknown", providerResult: "pending", provider: "hunter", checkedAt: now }, updatedAt: now });
      return {};
    }
    const result = mapVerification(answer.status);
    const counted = result !== "unknown";
    let receiptId = args.receiptId;
    if (receiptId) {
      const settled = await settleCharge(ctx, receiptId, { done: true, completedUnits: counted ? 1 : 0, providerUnits: answer.providerUnits, costMicros: answer.costMicros, note: `Verification: ${answer.status}.` });
      receiptId = settled?._id;
    }
    const rechecked = contact.verification?.result === "unknown" ? true : undefined;
    await ctx.db.patch(contact._id, {
      verification: { result, providerResult: answer.status, provider: "hunter", checkedAt: now, ...(receiptId ? { receiptId } : {}), ...(rechecked ? { rechecked } : {}) },
      updatedAt: now,
    });
    return {};
  },
});

/** A run that can't go on now: its current step shows why, and it is looked at again later. */
export const blockRun = internalMutation({
  args: { runId: v.id("prospectorRuns"), reason: v.string(), retryInMs: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    const step = run.steps.find((s) => s.state === "running");
    if (step) await setStep(ctx, run, step.key, "blocked", args.reason.slice(0, 160));
    await finishRun(ctx, run._id, { status: "blocked", result: `Waiting: ${PROGRESS_WORDS[step?.key ?? "find"].toLowerCase()} paused.`, blockedReason: args.reason, retryInMs: args.retryInMs ?? 30 * MINUTE });
    return null;
  },
});

/** One piece is done: the run goes back on the queue and the next piece is scheduled. */
export const yieldRun = internalMutation({
  args: { runId: v.id("prospectorRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run || run.status !== "running") return null;
    await ctx.db.patch(run._id, { status: "queued", leaseUntil: undefined, attempts: 0, nextAttemptAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.prospectorWork.advance, { runId: run._id });
    return null;
  },
});

// ── The company's own Apollo account ────────────────────────────────────────────────────────────────

export const apolloCredential = internalQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const provider = await connectionOf(ctx, args.companyId, "apollo");
    // A passing problem a call ran into leaves the account connected; the planner waits it out (providerViews).
    if (!provider || !apolloLinked(provider)) return null;
    const row = await ctx.db
      .query("prospectorProviderCredentials")
      .withIndex("by_provider", (q) => q.eq("providerId", provider._id))
      .first();
    if (!row) return null;
    return { providerId: provider._id, sealedAccessToken: row.sealedAccessToken, sealedRefreshToken: row.sealedRefreshToken ?? null, expiresAt: row.expiresAt ?? null };
  },
});

export const storeApolloTokens = internalMutation({
  args: { companyId: v.id("companies"), providerId: v.id("prospectorProviders"), sealedAccessToken: v.string(), sealedRefreshToken: v.optional(v.string()), scopes: v.array(v.string()), expiresAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const provider = await ctx.db.get(args.providerId);
    if (!provider || provider.companyId !== args.companyId) return null;
    const old = await ctx.db
      .query("prospectorProviderCredentials")
      .withIndex("by_provider", (q) => q.eq("providerId", provider._id))
      .take(5);
    for (const row of old) await ctx.db.delete(row._id);
    await ctx.db.insert("prospectorProviderCredentials", { companyId: args.companyId, providerId: provider._id, sealedAccessToken: args.sealedAccessToken, ...(args.sealedRefreshToken ? { sealedRefreshToken: args.sealedRefreshToken } : {}), scopes: args.scopes, ...(args.expiresAt ? { expiresAt: args.expiresAt } : {}), createdAt: Date.now() });
    return null;
  },
});

export const apolloBound = (companyId: Id<"companies">) => `prospector:apollo:${companyId}`;

/**
 * The company's Apollo token, refreshed when it is about to lapse. When it can't be used, the failure that stopped it,
 * with its own state (so a passing problem at Apollo's token endpoint isn't recorded as a lapsed connection).
 */
async function apolloAccess(ctx: ActionCtx, companyId: Id<"companies">): Promise<string | Failure> {
  const row = await ctx.runQuery(internal.prospectorWork.apolloCredential, { companyId });
  if (!row) return unavailable("apollo");
  const bound = apolloBound(companyId);
  if (row.expiresAt === null || row.expiresAt > Date.now() + 10 * MINUTE) return (await unseal(row.sealedAccessToken, bound)) ?? unavailable("apollo");
  const refresh = row.sealedRefreshToken ? await unseal(row.sealedRefreshToken, bound) : null;
  if (!refresh) {
    const lapsed: Failure = { kind: "failure", state: "missing_permission", words: "Apollo's connection lapsed. Reconnect Apollo from Prospector's data sources.", retry: false };
    await ctx.runMutation(internal.prospectorWork.noteProvider, { companyId, provider: "apollo", state: lapsed.state, problem: lapsed.words });
    return lapsed;
  }
  const answer = await apolloToken({ grant: "refresh_token", refreshToken: refresh });
  if (!answer.ok) {
    await ctx.runMutation(internal.prospectorWork.noteProvider, { companyId, provider: "apollo", state: answer.failure.state, problem: answer.failure.words });
    return answer.failure;
  }
  const sealedAccessToken = await seal(answer.tokens.accessToken, bound);
  const sealedRefreshToken = answer.tokens.refreshToken ? await seal(answer.tokens.refreshToken, bound) : null;
  if (!sealedAccessToken) return unavailable("apollo");
  await ctx.runMutation(internal.prospectorWork.storeApolloTokens, { companyId, providerId: row.providerId, sealedAccessToken, ...(sealedRefreshToken ? { sealedRefreshToken } : {}), scopes: answer.tokens.scopes, ...(answer.tokens.expiresAt ? { expiresAt: answer.tokens.expiresAt } : {}) });
  return answer.tokens.accessToken;
}

type Apollo = { auth: ApolloAuth; funding: "company" | "platform" };

/** How Apollo is reached for this company: its own connected account first, otherwise Selestial's (decision 10). */
async function apolloFor(ctx: ActionCtx, companyId: Id<"companies">): Promise<Apollo | Failure> {
  // A company that connected its own account is never moved onto Selestial's without telling: while that connection
  // stands, its problems (a passing outage, a refresh that failed) are its own, and the work waits for them.
  const linked = await ctx.runQuery(internal.prospectorWork.apolloCredential, { companyId });
  if (linked) {
    const token = await apolloAccess(ctx, companyId);
    return typeof token === "string" ? { auth: { kind: "oauth", token }, funding: "company" } : token;
  }
  const key = apolloSelestialAuth();
  return key ? { auth: key, funding: "platform" } : unavailable("apollo");
}

const isApollo = (apollo: Apollo | Failure | null | undefined): apollo is Apollo => !!apollo && "auth" in apollo;
const onSelestial = (apollo: Apollo | Failure | null | undefined): apollo is Apollo => isApollo(apollo) && apollo.funding === "platform";

// ── The worker ────────────────────────────────────────────────────────────────────────────────────────

const unavailable = (provider: Finder): Failure => ({ kind: "failure", state: "missing_permission", words: `${PROVIDER_INFO[provider].name} can't be used right now.`, retry: false });
const fetcher = (url: string, init: RequestInit) => providerFetch(url, init, 10_000);

/** Holds the credits with Autumn for a paid step. A refusal releases the receipt and says why. */
async function hold(ctx: ActionCtx, opened: { receiptId: Id<"prospectorReceipts">; executionId: Id<"aiExecutions"> | null }): Promise<string | null> {
  if (!opened.executionId) return null;
  const held = await reserveExecution(ctx, opened.executionId);
  if (held.ok) return null;
  await ctx.runMutation(internal.prospectorWork.releasePaid, { receiptId: opened.receiptId, note: held.message });
  return held.message;
}

async function discover(ctx: ActionCtx, runId: Id<"prospectorRuns">, companyId: Id<"companies">, plan: Extract<Plan, { kind: "discover" }>): Promise<string | null> {
  const batches: { target: string; provider: Provider; companies: FoundCompany[] }[] = [];
  const companyCalls: { key: string; provider: Provider; units: number; funding: "company" | "platform"; costMicros?: number }[] = [];
  // Ask for more than the batch needs: the fit checks set some aside.
  const each = Math.max(5, Math.min(100, Math.ceil((plan.limit * 2) / Math.max(1, plan.queries.length))));
  let apollo: Apollo | Failure | undefined;
  let lastFailure: Failure | null = null;
  for (const query of plan.queries) {
    for (const provider of plan.providers) {
      let answer: DiscoverAnswer;
      const input = { places: plan.places, keywords: query.keywords, limit: each };
      if (provider === "apollo") {
        apollo = apollo === undefined ? await apolloFor(ctx, companyId) : apollo;
        answer = isApollo(apollo) ? await apolloDiscover(apollo.auth, input) : apollo;
        if (answer.kind === "ok" && isApollo(apollo)) companyCalls.push({ key: `discover:${runId}:${query.target}:apollo`, provider, units: answer.providerUnits ?? 1, funding: apollo.funding, ...(answer.costMicros !== undefined ? { costMicros: answer.costMicros } : {}) });
      } else if (provider === "data_axle") {
        answer = await dataAxleDiscover(input);
        if (answer.kind === "ok") companyCalls.push({ key: `discover:${runId}:${query.target}:data_axle`, provider, units: answer.providerUnits ?? answer.companies.length, funding: "platform", ...(answer.costMicros !== undefined ? { costMicros: answer.costMicros } : {}) });
      } else answer = await hunterDiscover(input);
      if (answer.kind === "ok") {
        batches.push({ target: query.target, provider, companies: answer.companies.slice(0, 100) });
        break;
      }
      lastFailure = answer;
      await ctx.runMutation(internal.prospectorWork.noteProvider, { companyId, provider, state: answer.state, problem: answer.words });
    }
  }
  if (!batches.length && lastFailure?.retry) return lastFailure.words;
  await ctx.runMutation(internal.prospectorWork.saveDiscovered, { runId, batches, companyCalls });
  return null;
}

async function enrich(ctx: ActionCtx, runId: Id<"prospectorRuns">, companyId: Id<"companies">, plan: Extract<Plan, { kind: "enrich" }>): Promise<string | null> {
  const apollo = plan.provider === "apollo" ? await apolloFor(ctx, companyId) : null;
  for (const item of plan.items) {
    let answer: EnrichAnswer;
    let receiptId: Id<"prospectorReceipts"> | undefined;
    // Selestial's own account (Hunter, or Apollo without a company connection) is metered in credits.
    const paid = plan.provider === "hunter" || onSelestial(apollo);
    if (paid) {
      const opened = await ctx.runMutation(internal.prospectorWork.openPaid, { runId, key: `enrich:${item.orgId}:${item.attempt}`, task: "prospector_account_research", operation: "company_enrich", provider: plan.provider, organizationId: item.orgId });
      if (!opened.ok) return opened.reason;
      if (opened.repeated) {
        // An earlier attempt's answer was lost. It is not paid for twice; the next attempt asks again.
        await ctx.runMutation(internal.prospectorWork.applyEnrich, { runId, orgId: item.orgId, provider: plan.provider, answer: null });
        continue;
      }
      const refused = await hold(ctx, opened);
      if (refused) return refused;
      receiptId = opened.receiptId;
      answer = plan.provider === "hunter" ? await hunterEnrichCompany(item.domain) : await apolloEnrichCompany((apollo as Apollo).auth, item.domain);
    } else {
      answer = isApollo(apollo) ? await apolloEnrichCompany(apollo.auth, item.domain) : (apollo ?? unavailable("apollo"));
    }
    const applied = await ctx.runMutation(internal.prospectorWork.applyEnrich, { runId, orgId: item.orgId, provider: plan.provider, ...(receiptId ? { receiptId } : {}), answer });
    if (applied.block) return applied.block;
  }
  return null;
}

async function contacts(ctx: ActionCtx, runId: Id<"prospectorRuns">, companyId: Id<"companies">, plan: Extract<Plan, { kind: "contacts" }>): Promise<string | null> {
  let apollo: Apollo | Failure | undefined;
  let blocked: string | null = null;
  for (const item of plan.items) {
    // Once a lookup is refused or a source is down, the rest wait for the batch to go on: none is given up on.
    if (blocked) break;
    const site = item.readSite && item.domain ? await readSite(fetcher, item.domain) : null;
    let people: PeopleAnswer | null = null;
    let provider: Searcher | undefined;
    let receiptId: Id<"prospectorReceipts"> | undefined;
    // The lookup couldn't be made now (the monthly limit, billing, a source that is down): the business stays
    // suitable and is looked up when the batch goes on, rather than being recorded as having nobody to write to.
    let deferred = false;
    // A person the company's list named: their own address, looked up by name, comes before anyone a search finds.
    let foundByName = false;
    if (item.seek && item.domain) {
      const step = await paidLookup(ctx, runId, { key: `finder:${item.seek.contactId}`, task: "prospector_email_lookup", operation: "email_finder", orgId: item.orgId, contactId: item.seek.contactId }, async (receiptId) => {
        const answer = await hunterEmailFinder(item.domain!, item.seek!.firstName, item.seek!.lastName);
        return ctx.runMutation(internal.prospectorWork.applyFound, { runId, orgId: item.orgId, contactId: item.seek!.contactId, receiptId, answer });
      });
      if (step.blocked) {
        blocked = step.blocked;
        deferred = true;
      }
      foundByName = step.found;
    }
    // An address the list gave without saying whose: who it belongs to decides whether they buy cleaning.
    if (item.identify && !deferred) {
      const step = await paidLookup(ctx, runId, { key: `person:${item.identify.contactId}`, task: "prospector_account_research", operation: "people_enrich", orgId: item.orgId, contactId: item.identify.contactId }, async (receiptId) => {
        const answer = await hunterPersonEnrich(item.identify!.email);
        return ctx.runMutation(internal.prospectorWork.applyPerson, { runId, orgId: item.orgId, contactId: item.identify!.contactId, receiptId, answer });
      });
      if (step.blocked) {
        blocked = step.blocked;
        deferred = true;
      }
    }
    // Broader outreach is light: an address the business publishes is enough. Focused looks for the buyer by name.
    const published = (site?.ok ? site.emails.length : 0) > 0 || item.published || foundByName;
    const look = !deferred && !foundByName && item.needPerson && item.domain && !(plan.mode === "broader" && published);
    if (look) {
      for (const source of plan.providers) {
        if (source === "apollo") apollo = apollo === undefined ? await apolloFor(ctx, companyId) : apollo;
        if (source === "hunter" || (source === "apollo" && onSelestial(apollo))) {
          const opened = await ctx.runMutation(internal.prospectorWork.openPaid, { runId, key: source === "hunter" ? `lookup:${item.orgId}` : `lookup:${item.orgId}:apollo`, task: "prospector_email_lookup", operation: source === "hunter" ? "domain_search" : "people_enrich", provider: source, organizationId: item.orgId });
          if (!opened.ok) {
            blocked = opened.reason;
            deferred = true;
            break;
          }
          if (opened.repeated) break;
          const refused = await hold(ctx, opened);
          if (refused) {
            blocked = refused;
            deferred = true;
            break;
          }
          receiptId = opened.receiptId;
          people = source === "hunter" ? await hunterDomainSearch(item.domain!) : await apolloPeople((apollo as Apollo).auth, item.domain!, item.titles);
        } else {
          people = isApollo(apollo) ? await apolloPeople(apollo.auth, item.domain!, item.titles) : (apollo ?? unavailable("apollo"));
        }
        provider = source;
        if (people.kind !== "failure") break;
        if (receiptId) {
          // Released as failed: nothing was charged, and the next try at this lookup opens it again.
          await ctx.runMutation(internal.prospectorWork.releasePaid, { receiptId, note: people.words });
          receiptId = undefined;
        }
        await ctx.runMutation(internal.prospectorWork.noteProvider, { companyId, provider: source, state: people.state, problem: people.words });
      }
      // Every source failed, and the last for a passing reason: tried again later, not given up on.
      if (people?.kind === "failure" && people.retry) deferred = true;
    }
    const applied: { block?: string } = await ctx.runMutation(internal.prospectorWork.applyContacts, { runId, orgId: item.orgId, site, people, ...(provider ? { provider } : {}), ...(receiptId ? { receiptId } : {}), ...(deferred ? { deferred: true, reason: blocked ?? undefined } : {}) });
    if (applied.block) blocked = applied.block;
  }
  return blocked;
}

/**
 * One paid Hunter lookup for one person: opened against the monthly limit, held, made, then applied (which settles
 * the charge). A lookup an earlier attempt already made is not made again. `blocked` means it couldn't be made now.
 */
async function paidLookup(
  ctx: ActionCtx,
  runId: Id<"prospectorRuns">,
  input: { key: string; task: "prospector_email_lookup" | "prospector_account_research"; operation: "email_finder" | "people_enrich"; orgId: Id<"prospectorOrganizations">; contactId: Id<"prospectorContacts"> },
  make: (receiptId: Id<"prospectorReceipts">) => Promise<{ found: boolean; block?: string }>,
): Promise<{ found: boolean; blocked?: string }> {
  const opened = await ctx.runMutation(internal.prospectorWork.openPaid, { runId, key: input.key, task: input.task, operation: input.operation, provider: "hunter", organizationId: input.orgId, contactId: input.contactId });
  if (!opened.ok) return { found: false, blocked: opened.reason };
  if (opened.repeated) return { found: false };
  const refused = await hold(ctx, opened);
  if (refused) return { found: false, blocked: refused };
  const applied = await make(opened.receiptId);
  return { found: applied.found, ...(applied.block ? { blocked: applied.block } : {}) };
}

async function verify(ctx: ActionCtx, runId: Id<"prospectorRuns">, plan: Extract<Plan, { kind: "verify" }>): Promise<string | null> {
  for (const item of plan.items) {
    const opened = await ctx.runMutation(internal.prospectorWork.openPaid, { runId, key: `verify:${item.contactId}:${runId}`, task: "prospector_email_verification", operation: "email_verifier", organizationId: item.orgId, contactId: item.contactId });
    if (!opened.ok) return opened.reason;
    if (opened.repeated) {
      await ctx.runMutation(internal.prospectorWork.applyVerify, { runId, orgId: item.orgId, contactId: item.contactId, answer: null });
      continue;
    }
    const refused = await hold(ctx, opened);
    if (refused) return refused;
    const answer = await hunterVerify(item.email);
    const applied = await ctx.runMutation(internal.prospectorWork.applyVerify, { runId, orgId: item.orgId, contactId: item.contactId, receiptId: opened.receiptId, answer });
    if (applied.block) return applied.block;
  }
  return null;
}

export const advance = internalAction({
  args: { runId: v.id("prospectorRuns") },
  handler: async (ctx, args) => {
    const plan = await ctx.runMutation(internal.prospectorWork.plan, { runId: args.runId });
    if (!plan) return null;
    const companyId = (await ctx.runQuery(internal.prospectorWork.companyOf, { runId: args.runId }))!;
    let blocked: string | null = null;
    switch (plan.kind) {
      case "discover":
        blocked = await discover(ctx, args.runId, companyId, plan);
        break;
      case "enrich":
        blocked = await enrich(ctx, args.runId, companyId, plan);
        break;
      case "contacts":
        blocked = await contacts(ctx, args.runId, companyId, plan);
        break;
      case "verify":
        blocked = await verify(ctx, args.runId, plan);
        break;
      case "continue":
        break;
    }
    if (blocked) await ctx.runMutation(internal.prospectorWork.blockRun, { runId: args.runId, reason: blocked });
    else await ctx.runMutation(internal.prospectorWork.yieldRun, { runId: args.runId });
    return null;
  },
});

export const companyOf = internalQuery({
  args: { runId: v.id("prospectorRuns") },
  handler: async (ctx, args) => (await ctx.db.get(args.runId))?.companyId ?? null,
});

// ── The sweep ─────────────────────────────────────────────────────────────────────────────────────────

/**
 * Every ten minutes: a worker that vanished gives its run back; a run that kept failing is failed and shown;
 * a blocked run whose wait is over is tried again; a charge left open by a vanished worker is released.
 */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let retried = 0;
    let failed = 0;
    let resumed = 0;
    const running = await ctx.db
      .query("prospectorRuns")
      .withIndex("by_status_next", (q) => q.eq("status", "running"))
      .take(200);
    for (const run of running) {
      if (run.leaseUntil !== undefined && run.leaseUntil > now) continue;
      const next = nextAttemptAfter(run.attempts, now);
      if (next === null) {
        await finishRun(ctx, run._id, { status: "failed", result: `Prospector couldn't finish this batch after ${MAX_ATTEMPTS} tries. Nothing more was charged; start a new batch from the Overview.` });
        failed += 1;
        continue;
      }
      await ctx.db.patch(run._id, { status: "queued", leaseUntil: undefined, nextAttemptAt: next });
      await ctx.scheduler.runAt(next, internal.prospectorWork.advance, { runId: run._id });
      retried += 1;
    }
    for (const status of ["queued", "blocked"] as const) {
      const due = await ctx.db
        .query("prospectorRuns")
        .withIndex("by_status_next", (q) => q.eq("status", status).lt("nextAttemptAt", now - (status === "queued" ? 2 * MINUTE : 0)))
        .take(100);
      for (const run of due) {
        await ctx.scheduler.runAfter(0, internal.prospectorWork.advance, { runId: run._id });
        resumed += 1;
      }
    }
    const stale = await ctx.db
      .query("prospectorReceipts")
      .withIndex("by_status_at", (q) => q.eq("status", "pending").lt("at", now - Math.max(30 * MINUTE, LEASE_MS * 5)))
      .take(100);
    for (const receipt of stale) await releaseStale(ctx, receipt);
    // One-time connection states are useless once expired; a day later they are deleted.
    const spent = await ctx.db
      .query("prospectorOAuthStates")
      .withIndex("by_expires", (q) => q.lt("expiresAt", now - 24 * 60 * MINUTE))
      .take(100);
    for (const row of spent) await ctx.db.delete(row._id);
    return { retried, failed, resumed, released: stale.length };
  },
});

