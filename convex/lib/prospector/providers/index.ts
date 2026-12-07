/**
 * Which data source answers which capability for a company, with its honest state (the brief, section 7).
 *
 *  - Hunter: Selestial's account, platform-funded inside the company's Prospector limit. Discovery, contacts, verification.
 *  - Apollo: the company's own account over OAuth, company-funded. Discovery and contacts.
 *  - Data Axle: Not configured. Its default terms forbid serving third parties and storing its data; it is added once a
 *    licence is signed, and until then no call is ever made.
 *  - Uploaded lists: always available, and need no provider at all.
 *
 * None is required: a company with only uploaded lists gets the whole pipeline except paid finding and verification,
 * and an address it cannot verify is never written to.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { PROVIDER_STATE_WORDS, type Capability, type Provider, type ProviderState } from "../spec";
import { apolloPlatformStatus } from "./apollo";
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
  apollo: { name: "Apollo", funding: "company", capabilities: ["discovery", "contacts"] },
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

  const apollo = apolloPlatformStatus();
  const apolloRow = await connectionOf(ctx, companyId, "apollo");
  // A passing problem leaves the account connected; it is shown, and waited out, for OUTAGE_MS (apolloConnected).
  const connected = apolloConnected(apolloRow, now);
  const apolloState: ProviderState = apollo.state !== "available" ? apollo.state : connected ? "connected" : apolloRow ? apolloRow.state : "available";
  const apolloWords = apollo.state !== "available" ? apollo.words : connected ? `Connected${apolloRow!.account ? ` as ${apolloRow!.account}` : ""}. Searches use your Apollo credits.` : (apolloRow?.problem ?? apollo.words);
  out.push({ provider: "apollo", ...PROVIDER_INFO.apollo, state: apolloState, stateWords: PROVIDER_STATE_WORDS[apolloState], words: apolloWords, enabled: sources?.apollo ?? false, usable: apolloState === "connected" && (sources?.apollo ?? false), account: apolloRow?.account ?? null, connectable: apollo.state === "available" && !apolloLinked(apolloRow) });

  out.push({ provider: "data_axle", ...PROVIDER_INFO.data_axle, state: "not_configured", stateWords: PROVIDER_STATE_WORDS.not_configured, words: "Data Axle needs a licensing agreement before Selestial can offer it. Nothing is called until then.", enabled: false, usable: false, account: null, connectable: false });
  return out;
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
  if (row) await ctx.db.patch(row._id, { state, problem: problem?.slice(0, 300), checkedAt: now, updatedAt: now });
  else await ctx.db.insert("prospectorProviders", { companyId, provider, funding: PROVIDER_INFO[provider].funding, state, ...(problem ? { problem: problem.slice(0, 300) } : {}), checkedAt: now, updatedAt: now });
}
