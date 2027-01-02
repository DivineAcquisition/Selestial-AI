/**
 * Watches (docs/prospector/07-watches.md): four things Prospector looks for on its own, again and again, with Grok's
 * web and X search. Businesses that just opened, cleaning work out for bid, businesses that are growing, and people on
 * X asking for a cleaner.
 *
 *  - Off until the Owner turns one on. Each look is one research brief at the card's price, inside Prospector's monthly
 *    limit (credits.ts). A look that fails costs nothing.
 *  - What is kept has a source the search itself returned. Nothing found is a normal answer, and says so.
 *  - A person decides about each one. Prospector adds a business only when they press Add, and never replies on X, bids,
 *    or writes to anyone because of a watch.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { pricing } from "../billing/access";
import { recordEvent } from "../events";
import { presenterEnvironment } from "../presenter/identity";
import { grokConfig, RESEARCH_TASK, sameSource, WATCH_KINDS, type Finding, type WatchKind } from "../research/grok";
import { startResearch } from "../research/start";
import { agentState } from "./access";
import { domainOf, nameKeyOf } from "./fit";
import { placesFor, type Place } from "./places";
import { isStopped, STOP_WORDS } from "./release";
import { settingsOf, targetLabel } from "./settings";

const DAY = 24 * 60 * 60 * 1000;
/** A look that couldn't run (the limit, billing, the source) is tried again after this. */
const RETRY = DAY;
/** How long a look may be under way before the screen stops saying so. */
const LOOKING_FOR = 15 * 60 * 1000;

export type WatchInfo = {
  label: string;
  blurb: string;
  /** Days between looks. */
  every: number;
  /** Whether what it finds is a business Prospector can work on. */
  adds: boolean;
};

export const WATCHES: Record<WatchKind, WatchInfo> = {
  openings: { label: "Just opened", blurb: "Businesses near you that opened in the last six weeks.", every: 7, adds: true },
  bids: { label: "Out for bid", blurb: "Public cleaning contracts still taking bids.", every: 7, adds: false },
  expansions: { label: "Growing", blurb: "Local businesses adding a location or moving somewhere bigger.", every: 7, adds: true },
  x_requests: { label: "Asking on X", blurb: "People near you asking for a cleaner on X. Local posts are few, so expect quiet weeks.", every: 7, adds: false },
};

const dayOf = (at: number) => new Date(at).toISOString().slice(0, 10);
export const placeWords = (places: readonly Place[]) => places.slice(0, 3).map((place) => [place.city, place.state].filter(Boolean).join(", ")).join("; ");

/** What is asked, from the kind, the company's own industries and today. The place is sent beside it. Pure. */
export function questionFor(kind: WatchKind, now: number, industries: readonly string[]): { question: string; fromDate?: string } {
  const kinds = industries.length ? industries.slice(0, 5).join(", ").toLowerCase() : "offices, clinics, gyms, restaurants, shops, childcare";
  switch (kind) {
    case "openings":
      return { question: `Businesses that opened, or announced an opening date, since ${dayOf(now - 45 * DAY)}. First: ${kinds}. Give the street address and ZIP in geography when stated, and the business's own domain only when a source shows it.` };
    case "bids":
      return { question: "Open public solicitations (RFP, RFQ, IFB, bid) for janitorial, custodial or cleaning services from cities, counties, school districts, colleges, transit and state agencies within about 60 miles. The business is the agency. Leave out any whose deadline has passed." };
    case "expansions":
      return { question: `Local businesses that announced since ${dayOf(now - 60 * DAY)} a new location, a larger office, a new facility or a lease signed. First: ${kinds}. Give the new site's street address and ZIP in geography when stated.` };
    case "x_requests":
      return { question: "Posts by people or businesses asking for a cleaner or a cleaning company: house, office, move-out or after-construction cleaning. Leave out cleaning companies advertising themselves, jobs, and jokes.", fromDate: dayOf(now - 8 * DAY) };
  }
}

type Ctx = QueryCtx | MutationCtx;

export async function watchOf(ctx: Ctx, companyId: Id<"companies">, kind: WatchKind): Promise<Doc<"prospectorWatches"> | null> {
  return ctx.db
    .query("prospectorWatches")
    .withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", kind))
    .first();
}

export type CanLook = { ok: true; credits: number; settings: Doc<"prospectorSettings">; places: Place[] } | { ok: false; reason: string };

/** Whether a watch can look now, or what stops it, in words. */
export async function canLook(ctx: Ctx, company: Doc<"companies">, now: number, kind?: WatchKind): Promise<CanLook> {
  if (isStopped("watches", company._id)) return { ok: false, reason: STOP_WORDS.watches };
  const settings = await settingsOf(ctx, company._id);
  const state = agentState(company, settings);
  if (!state.ok) return { ok: false, reason: state.reason };
  // Turning research off in Agent Controls turns every watch off with it.
  const level = await authorityFor(ctx, company._id, "prospector.research_accounts", now);
  if (level.kind !== "level" || level.level === "off") return { ok: false, reason: "Researching businesses is off for Prospector in Agent Controls." };
  const price = pricing(RESEARCH_TASK, 1);
  const research = grokConfig(process.env, presenterEnvironment().state !== "off");
  if (!research.ok || !price.ok) return { ok: false, reason: "Watching isn't available on Selestial yet." };
  // Reading X is billed for each post with no limit on how many, so only the web is watched for now (lib/research/grok.ts).
  if (kind === "x_requests" && research.via !== "grok") return { ok: false, reason: "Watching X isn't available right now. The other watches still run." };
  const places = await placesFor(ctx, company);
  if (!places.length) return { ok: false, reason: "Add your business address in Settings › Company profile, so Prospector knows where to look." };
  return { ok: true, credits: price.credits, settings: settings!, places };
}

/** One look for one watch, and when the next is due. Whatever stops it is kept on the watch, in words. */
export async function look(ctx: MutationCtx, company: Doc<"companies">, watch: Doc<"prospectorWatches">, now: number): Promise<void> {
  const can = await canLook(ctx, company, now, watch.kind);
  if (!can.ok) return void (await ctx.db.patch(watch._id, { nextAt: now + RETRY, why: can.reason, updatedAt: now }));
  const { settings } = can;
  const ask = questionFor(watch.kind, now, settings.targets.map((target) => targetLabel(target, settings.customSegments)));
  const started = await startResearch(ctx, { company, agent: "prospector", ask: { ...ask, location: placeWords(can.places), watch: watch.kind }, autonomous: true, fresh: true, cap: settings.limits.monthlyCreditCap });
  const ran = started.state === "queued";
  await ctx.db.patch(watch._id, { researchId: started.researchId, nextAt: now + (ran ? WATCHES[watch.kind].every * DAY : RETRY), why: ran ? undefined : (started.why ?? "The last look didn't run."), ...(ran ? { lastAt: now } : {}), updatedAt: now });
}

/** A look that ran and failed charged nothing, so it is tried again tomorrow rather than next week. */
export async function lookFailed(ctx: MutationCtx, run: Doc<"publicResearchRuns">): Promise<void> {
  const watch = run.watch ? await watchOf(ctx, run.companyId, run.watch) : null;
  if (watch && watch.researchId === run._id) await ctx.db.patch(watch._id, { nextAt: Date.now() + RETRY, updatedAt: Date.now() });
}

/** One finding is the same as one seen before: the same post or bid, or the same business. */
const keyOf = (kind: WatchKind, finding: Finding) => `${kind}:${WATCHES[kind].adds ? nameKeyOf(finding.business) : sameSource(finding.sourceUrl!)}`.slice(0, 300);

/**
 * Keeps what a look found. Only a finding whose source the search itself returned, once each, and never a bid that has
 * closed. One a person already dismissed or added isn't brought back.
 */
export async function fileFindings(ctx: MutationCtx, run: Doc<"publicResearchRuns">, kind: WatchKind, findings: readonly Finding[]): Promise<number> {
  const now = Date.now();
  let kept = 0;
  for (const finding of findings.slice(0, 40)) {
    if (finding.validation !== "cited" || !finding.sourceUrl) continue;
    if (kind === "bids" && finding.deadline && finding.deadline < dayOf(now)) continue;
    const key = keyOf(kind, finding);
    const seen = await ctx.db
      .query("prospectorSpotted")
      .withIndex("by_company_key", (q) => q.eq("companyId", run.companyId).eq("key", key))
      .first();
    if (seen) continue;
    await ctx.db.insert("prospectorSpotted", {
      companyId: run.companyId,
      kind,
      key,
      name: finding.business,
      ...(domainOf(finding.domain ?? undefined) && WATCHES[kind].adds ? { domain: domainOf(finding.domain ?? undefined)! } : {}),
      fact: finding.fact,
      place: finding.geography,
      ...(finding.openedOn ? { openedOn: finding.openedOn } : {}),
      ...(finding.publishedOn ? { publishedOn: finding.publishedOn } : {}),
      ...(finding.deadline ? { deadline: finding.deadline } : {}),
      sourceUrl: finding.sourceUrl,
      sourceName: finding.publisher ?? hostOf(finding.sourceUrl),
      ...(finding.conflict ? { conflict: finding.conflict } : {}),
      researchId: run._id,
      status: "new",
      at: now,
    });
    kept += 1;
  }
  if (kept) await recordEvent(ctx, { companyId: run.companyId, type: "prospector.watch_found", actor: { kind: "agent", agent: "prospector" }, subject: { table: "companies", id: run.companyId }, data: { kind, found: kept } });
  return kept;
}

const hostOf = (url: string) => url.replace(/^https?:\/\/(www\.)?/i, "").split("/")[0]!.slice(0, 80);

/** The state and ZIP code a place names ("..., Austin, TX 78754"), so the service area can be checked. Pure. */
export function addressIn(place: string): { state: string; postalCode: string; country: "US" } | null {
  const match = /\b([A-Z]{2}),?\s+(\d{5})(?:-\d{4})?\b/.exec(place);
  return match ? { state: match[1]!, postalCode: match[2]!, country: "US" } : null;
}

/** The screen's rows: each watch with where it stands. */
export async function watchViews(ctx: Ctx, companyId: Id<"companies">, now: number) {
  const out = [];
  for (const kind of WATCH_KINDS) {
    const row = await watchOf(ctx, companyId, kind);
    const run = row?.researchId ? await ctx.db.get(row.researchId) : null;
    const looking = Boolean(row?.on && run && (run.state === "queued" || run.state === "running") && now - run.createdAt < LOOKING_FOR);
    // A look that ran and failed says why on its own row, and is charged nothing.
    const failed = run && (run.state === "failed" || run.state === "held") ? (run.why ?? null) : null;
    out.push({ kind, label: WATCHES[kind].label, blurb: WATCHES[kind].blurb, every: WATCHES[kind].every, on: row?.on ?? false, looking, lastAt: row?.lastAt ?? null, nextAt: row?.on ? (row.nextAt ?? null) : null, why: row?.on ? (row.why ?? failed) : null });
  }
  return out;
}
