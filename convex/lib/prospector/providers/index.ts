/**
 * Which data source answers which capability for a company, with its honest state (the brief, section 7).
 *
 * Selestial provides every source (decision 10); a company never needs an account of its own.
 *
 *  - Hunter: Selestial's account, platform-funded inside the company's Prospector limit. Discovery, contacts, verification.
 *  - Data Axle: Selestial's licence, platform-funded. Discovery of physical locations. Its default terms forbid serving
 *    third parties and storing its data, so until the licence is confirmed no call is ever made.
 *  - Uploaded lists: always available, and need no provider at all.
 *
 * None is required: a company with only uploaded lists gets the whole pipeline except paid finding and verification,
 * and an address it cannot verify is never written to.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { PROVIDER_STATE_WORDS, type Capability, type Provider, type ProviderState } from "../spec";
import { dataAxleStatus } from "./dataAxle";
import { hunterStatus } from "./hunter";

type Ctx = QueryCtx | MutationCtx;

export type ProviderView = {
  provider: Provider;
  name: string;
  capabilities: Capability[];
  state: ProviderState;
  stateWords: string;
  words: string;
  /** The strategy allows it. */
  enabled: boolean;
  /** It can be used for work now. */
  usable: boolean;
};

export const PROVIDER_INFO: Record<Provider, { name: string; capabilities: Capability[] }> = {
  hunter: { name: "Hunter", capabilities: ["discovery", "contacts", "verification"] },
  data_axle: { name: "Data Axle", capabilities: ["discovery"] },
};

/** How long a problem a call ran into is remembered before the source is tried again: an allowance used up or a key refused, or an outage, which usually passes. */
const SETTLED_MS = 6 * 60 * 60 * 1000;
const OUTAGE_MS = 10 * 60 * 1000;
const stillHolds = (row: Doc<"prospectorProviders">, now: number) => row.updatedAt > now - (row.state === "temporarily_unavailable" ? OUTAGE_MS : SETTLED_MS);

export async function connectionOf(ctx: Ctx, companyId: Id<"companies">, provider: Provider): Promise<Doc<"prospectorProviders"> | null> {
  return ctx.db
    .query("prospectorProviders")
    .withIndex("by_company_provider", (q) => q.eq("companyId", companyId).eq("provider", provider))
    .first();
}

export async function providerViews(ctx: Ctx, companyId: Id<"companies">, sources: { hunter: boolean; dataAxle: boolean } | null): Promise<ProviderView[]> {
  const out: ProviderView[] = [];
  // Hunter: the platform's state, then anything this company's work learned (a quota reached, an outage).
  const hunter = hunterStatus();
  const hunterRow = await connectionOf(ctx, companyId, "hunter");
  const hunterLive = learned(hunter, hunterRow);
  out.push({ provider: "hunter", ...PROVIDER_INFO.hunter, state: hunterLive.state, stateWords: PROVIDER_STATE_WORDS[hunterLive.state], words: hunterLive.words, enabled: sources?.hunter ?? true, usable: hunterLive.state === "available" && (sources?.hunter ?? true) });

  const dataAxle = learned(dataAxleStatus(), await connectionOf(ctx, companyId, "data_axle"));
  const dataAxleEnabled = sources?.dataAxle ?? true;
  out.push({ provider: "data_axle", ...PROVIDER_INFO.data_axle, state: dataAxle.state, stateWords: PROVIDER_STATE_WORDS[dataAxle.state], words: dataAxle.words, enabled: dataAxleEnabled, usable: dataAxle.state === "available" && dataAxleEnabled });
  return out;
}

/** A platform source's own state, then anything this company's recent work learned about it (a quota reached, an outage). */
function learned(platform: { state: ProviderState; words: string }, row: Doc<"prospectorProviders"> | null): { state: ProviderState; words: string } {
  if (platform.state !== "available" || !row || row.state === "available" || row.state === "connected") return platform;
  return stillHolds(row, Date.now()) ? { state: row.state, words: row.problem ?? platform.words } : platform;
}

/** The usable sources for one capability, in the order they are tried. */
export function sourcesFor(views: readonly ProviderView[], capability: Capability): ProviderView[] {
  return views.filter((view) => view.usable && view.capabilities.includes(capability));
}

/** What a failed call says about the source. An answer that was only about what was asked (one odd website) says nothing about it, and stops nothing else. */
export async function noteFailure(ctx: MutationCtx, companyId: Id<"companies">, provider: Provider, failure: { state: ProviderState; words: string; retry: boolean }): Promise<void> {
  if (failure.state === "temporarily_unavailable" && !failure.retry) return;
  await noteProviderState(ctx, companyId, provider, failure.state, failure.words);
}

/** Records what a call learned about a source's state for this company, so the screens say it and work waits. */
export async function noteProviderState(ctx: MutationCtx, companyId: Id<"companies">, provider: Provider, state: ProviderState, problem?: string): Promise<void> {
  const row = await connectionOf(ctx, companyId, provider);
  const now = Date.now();
  if (row) await ctx.db.patch(row._id, { state, problem: problem?.slice(0, 300), checkedAt: now, updatedAt: now });
  else await ctx.db.insert("prospectorProviders", { companyId, provider, funding: "platform", state, ...(problem ? { problem: problem.slice(0, 300) } : {}), checkedAt: now, updatedAt: now });
}
