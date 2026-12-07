/**
 * Which data source answers which capability for a company, with its honest state (the brief, section 7).
 *
 * Selestial provides every source (decision 10); a company never needs an account of its own.
 *
 *  - Hunter: Selestial's account, platform-funded inside the company's Prospector limit. Discovery, contacts, verification.
 *  - Apollo: Selestial's account, platform-funded the same way, once Apollo's reseller agreement is signed. A company
 *    that connects its own Apollo account over OAuth uses that instead, company-funded. Discovery and contacts.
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
import { apolloPlatformStatus, apolloSelestialStatus } from "./apollo";
import { dataAxleStatus } from "./dataAxle";
import { hunterStatus } from "./hunter";

type Ctx = QueryCtx | MutationCtx;

export type ProviderView = {
  provider: Provider;
  name: string;
  funding: "platform" | "company";
  capabilities: Capability[];
  state: ProviderState;
  stateWords: string;
  words: string;
  /** The strategy allows it. */
  enabled: boolean;
  /** It can be used for work now. */
  usable: boolean;
  account: string | null;
  connectable: boolean;
};

export const PROVIDER_INFO: Record<Provider, { name: string; funding: "platform" | "company"; capabilities: Capability[] }> = {
  hunter: { name: "Hunter", funding: "platform", capabilities: ["discovery", "contacts", "verification"] },
  apollo: { name: "Apollo", funding: "platform", capabilities: ["discovery", "contacts"] },
  data_axle: { name: "Data Axle", funding: "platform", capabilities: ["discovery"] },
};

/** How long a passing problem a call ran into (an outage, a quota reached) is remembered before the source is tried again. */
export const OUTAGE_MS = 6 * 60 * 60 * 1000;
/** Problems that pass by themselves. Anything else (a lapsed or refused connection) stays until a person fixes it. */
const PASSING: ReadonlySet<ProviderState> = new Set(["temporarily_unavailable", "quota_exhausted"]);

type ConnectionRow = Pick<Doc<"prospectorProviders">, "state" | "connectedAt" | "updatedAt">;

/**
 * Whether the company's own Apollo account is connected. A call that met a passing problem notes it on the
 * connection, and the connection stays: only a problem that needs a person (lapsed, refused) or disconnecting ends it.
 */
export function apolloLinked(row: ConnectionRow | null): boolean {
  if (!row) return false;
  return row.state === "connected" || (PASSING.has(row.state) && row.connectedAt !== undefined);
}

/** Whether it can be used for work now: a passing problem is waited out for OUTAGE_MS, then Apollo is tried again, as Hunter is. */
export function apolloConnected(row: ConnectionRow | null, now: number): boolean {
  return apolloLinked(row) && (row!.state === "connected" || row!.updatedAt <= now - OUTAGE_MS);
}

export async function connectionOf(ctx: Ctx, companyId: Id<"companies">, provider: Provider): Promise<Doc<"prospectorProviders"> | null> {
  return ctx.db
    .query("prospectorProviders")
    .withIndex("by_company_provider", (q) => q.eq("companyId", companyId).eq("provider", provider))
    .first();
}

export async function providerViews(ctx: Ctx, companyId: Id<"companies">, sources: { hunter: boolean; apollo: boolean; dataAxle: boolean } | null): Promise<ProviderView[]> {
  const out: ProviderView[] = [];
  // Hunter: the platform's state, then anything this company's work learned (a quota reached, an outage).
  const hunter = hunterStatus();
  const hunterRow = await connectionOf(ctx, companyId, "hunter");
  const now = Date.now();
  const hunterLive = hunter.state === "available" && hunterRow && hunterRow.state !== "available" && hunterRow.state !== "connected" && hunterRow.updatedAt > now - OUTAGE_MS ? { state: hunterRow.state, words: hunterRow.problem ?? hunter.words } : hunter;
  out.push({ provider: "hunter", ...PROVIDER_INFO.hunter, state: hunterLive.state, stateWords: PROVIDER_STATE_WORDS[hunterLive.state], words: hunterLive.words, enabled: sources?.hunter ?? true, usable: hunterLive.state === "available" && (sources?.hunter ?? true), account: null, connectable: false });

  // Apollo: the company's own connected account when there is one, otherwise Selestial's.
  const oauth = apolloPlatformStatus();
  const apolloRow = await connectionOf(ctx, companyId, "apollo");
  const apolloEnabled = sources?.apollo ?? true;
  if (oauth.state === "available" && apolloLinked(apolloRow)) {
    // The company's own account. A passing problem leaves it connected; it is shown, and waited out, for OUTAGE_MS.
    const connected = apolloConnected(apolloRow, now);
    const state: ProviderState = connected ? "connected" : apolloRow!.state;
    const words = connected ? `Connected${apolloRow!.account ? ` as ${apolloRow!.account}` : ""}. Searches use your Apollo credits.` : (apolloRow!.problem ?? PROVIDER_STATE_WORDS[state]);
    out.push({ provider: "apollo", ...PROVIDER_INFO.apollo, funding: "company", state, stateWords: PROVIDER_STATE_WORDS[state], words, enabled: apolloEnabled, usable: connected && apolloEnabled, account: apolloRow!.account ?? null, connectable: false });
  } else {
    // A row that belongs to a company connection says what happened to that connection, not to Selestial's account.
    const selestial = learned(apolloSelestialStatus(), apolloRow?.connectedAt !== undefined ? null : apolloRow);
    // A connection the company's own account lost is said plainly, even while Selestial's account carries the work.
    const lost = oauth.state === "available" && apolloRow?.connectedAt !== undefined && apolloRow.problem ? ` ${apolloRow.problem}` : "";
    out.push({ provider: "apollo", ...PROVIDER_INFO.apollo, state: selestial.state, stateWords: PROVIDER_STATE_WORDS[selestial.state], words: `${selestial.words}${lost}`, enabled: apolloEnabled, usable: selestial.state === "available" && apolloEnabled, account: null, connectable: oauth.state === "available" });
  }

  const dataAxle = learned(dataAxleStatus(), await connectionOf(ctx, companyId, "data_axle"));
  const dataAxleEnabled = sources?.dataAxle ?? true;
  out.push({ provider: "data_axle", ...PROVIDER_INFO.data_axle, state: dataAxle.state, stateWords: PROVIDER_STATE_WORDS[dataAxle.state], words: dataAxle.words, enabled: dataAxleEnabled, usable: dataAxle.state === "available" && dataAxleEnabled, account: null, connectable: false });
  return out;
}

/** A platform source's own state, then anything this company's recent work learned about it (a quota reached, an outage). */
function learned(platform: { state: ProviderState; words: string }, row: Doc<"prospectorProviders"> | null): { state: ProviderState; words: string } {
  if (platform.state !== "available" || !row || row.state === "available" || row.state === "connected") return platform;
  return row.updatedAt > Date.now() - OUTAGE_MS ? { state: row.state, words: row.problem ?? platform.words } : platform;
}

/** The usable sources for one capability, the company's own account first (it costs no Selestial Credits). */
export function sourcesFor(views: readonly ProviderView[], capability: Capability): ProviderView[] {
  return views.filter((view) => view.usable && view.capabilities.includes(capability)).sort((a, b) => (a.funding === "company" ? -1 : 1) - (b.funding === "company" ? -1 : 1));
}

/**
 * Records what a call learned about a source's state for this company, so the screens say it and work waits. On the
 * company's Apollo connection a passing problem (an outage, a quota reached) is waited out (apolloConnected); one
 * that needs a person (a lapsed or refused connection) stays until Apollo is connected again.
 */
export async function noteProviderState(ctx: MutationCtx, companyId: Id<"companies">, provider: Provider, state: ProviderState, problem?: string): Promise<void> {
  const row = await connectionOf(ctx, companyId, provider);
  const now = Date.now();
  // A company connection that has already ended (lapsed, refused) isn't used, so a passing problem noted now is
  // Selestial's account's: it never brings the ended connection back (apolloLinked), and what ended it stays said.
  if (provider === "apollo" && row?.connectedAt !== undefined && !apolloLinked(row) && PASSING.has(state)) {
    await ctx.db.patch(row._id, { checkedAt: now });
    return;
  }
  if (row) await ctx.db.patch(row._id, { state, problem: problem?.slice(0, 300), checkedAt: now, updatedAt: now });
  else await ctx.db.insert("prospectorProviders", { companyId, provider, funding: PROVIDER_INFO[provider].funding, state, ...(problem ? { problem: problem.slice(0, 300) } : {}), checkedAt: now, updatedAt: now });
}
