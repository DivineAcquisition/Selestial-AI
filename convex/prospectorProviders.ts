/**
 * Connecting the company's own data-source account to Prospector (decision 2): Apollo, over OAuth.
 *
 *  - `startApollo` (Owner): only when Selestial's Apollo app is configured and approved by Apollo. Answers with
 *    Apollo's consent screen and a one-time state; only the state's hash is kept.
 *  - GET /oauth/apollo/callback (convex/http.ts → `apolloCallback`): uses the state once, for someone who is still
 *    the Owner, exchanges the code server side and stores the tokens sealed to this company. No token is ever
 *    returned to a browser, logged or put in an event.
 *  - `disconnectApollo` (Owner): deletes the stored tokens at once; Prospector stops using Apollo.
 *
 * Searches on the company's Apollo account use its Apollo credits, so Prospector charges no Selestial Credits for
 * them (lib/prospector/credits.ts). Apollo's own data stays subject to Apollo's terms on the company's account.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { ActionCtx } from "./_generated/server";
import { internalMutation } from "./_generated/server";
import { ownerMutation } from "./lib/builders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { appOrigin, returnOrigin } from "./lib/invitations";
import { requireWorkspace } from "./lib/prospector/access";
import { apolloAuthorizeUrl, apolloPlatformStatus, apolloRedirect, apolloToken } from "./lib/prospector/providers/apollo";
import { connectionOf } from "./lib/prospector/providers/index";
import { wakeBlocked } from "./lib/prospector/runs";
import { hashToken, randomToken, seal, secretsConfigured } from "./lib/recruiter/secrets";
import { apolloBound } from "./prospectorWork";

const STATE_LIFE = 15 * 60 * 1000;
const STRATEGY_PATH = "/app/agents/prospector/strategy";

/** Where the Owner lands afterwards, with the outcome in words the page knows. */
export function afterApollo(outcome: "connected" | "declined" | "expired" | "failed", origin?: string | null): string {
  return `${returnOrigin(origin) ?? appOrigin() ?? ""}${STRATEGY_PATH}?provider=apollo&result=${outcome}`;
}

export const startApollo = ownerMutation({
  args: { returnTo: v.optional(v.string()) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const platform = apolloPlatformStatus();
    const redirect = apolloRedirect();
    if (platform.state !== "available" || !redirect || !(await secretsConfigured())) throw userError(platform.state === "available" ? "Connecting Apollo isn't available on this deployment yet." : platform.words);
    const state = await randomToken();
    await ctx.db.insert("prospectorOAuthStates", {
      companyId: ctx.companyId,
      memberId: ctx.member._id,
      provider: "apollo",
      stateHash: await hashToken(state),
      ...(returnOrigin(args.returnTo) ? { returnOrigin: returnOrigin(args.returnTo)! } : {}),
      expiresAt: Date.now() + STATE_LIFE,
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.provider_connect_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { provider: "apollo" } });
    return { url: apolloAuthorizeUrl(redirect, state) };
  },
});

/** Uses a state once, and only for someone who is still the company's Owner. */
export const takeApolloState = internalMutation({
  args: { stateHash: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db
      .query("prospectorOAuthStates")
      .withIndex("by_stateHash", (q) => q.eq("stateHash", args.stateHash))
      .unique();
    if (!row) return { kind: "unknown" as const };
    const fresh = row.usedAt === undefined && row.expiresAt > Date.now();
    await ctx.db.patch(row._id, { usedAt: row.usedAt ?? Date.now() });
    const member = await ctx.db.get(row.memberId);
    if (!fresh || !member || member.companyId !== row.companyId || member.status !== "active" || member.role !== "owner") return { kind: "expired" as const, returnOrigin: row.returnOrigin ?? null };
    return { kind: "ok" as const, companyId: row.companyId, memberId: row.memberId, returnOrigin: row.returnOrigin ?? null };
  },
});

/** Records the connection and its sealed tokens, replacing any earlier ones. */
export const saveApollo = internalMutation({
  args: { companyId: v.id("companies"), memberId: v.id("members"), sealedAccessToken: v.string(), sealedRefreshToken: v.optional(v.string()), scopes: v.array(v.string()), expiresAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const existing = await connectionOf(ctx, args.companyId, "apollo");
    const providerId =
      existing?._id ??
      (await ctx.db.insert("prospectorProviders", { companyId: args.companyId, provider: "apollo", funding: "company", state: "connected", connectedAt: now, connectedBy: args.memberId, checkedAt: now, updatedAt: now }));
    if (existing) await ctx.db.patch(existing._id, { state: "connected", problem: undefined, connectedAt: now, connectedBy: args.memberId, checkedAt: now, updatedAt: now });
    const old = await ctx.db
      .query("prospectorProviderCredentials")
      .withIndex("by_provider", (q) => q.eq("providerId", providerId))
      .take(10);
    for (const row of old) await ctx.db.delete(row._id);
    await ctx.db.insert("prospectorProviderCredentials", {
      companyId: args.companyId,
      providerId,
      sealedAccessToken: args.sealedAccessToken,
      ...(args.sealedRefreshToken ? { sealedRefreshToken: args.sealedRefreshToken } : {}),
      scopes: args.scopes,
      ...(args.expiresAt ? { expiresAt: args.expiresAt } : {}),
      createdAt: now,
    });
    // Turning the source on is the Owner's own choice in Adjust strategy; connecting only makes it usable.
    await recordEvent(ctx, { companyId: args.companyId, type: "prospector.provider_connected", actor: { kind: "member", memberId: args.memberId }, subject: { table: "prospectorProviders", id: providerId }, data: { provider: "apollo" } });
    await wakeBlocked(ctx, args.companyId);
    return null;
  },
});

/** Apollo's redirect back to Selestial. Answers with where to send the Owner; never with a token. */
export async function apolloCallback(ctx: ActionCtx, params: URLSearchParams): Promise<string> {
  const state = params.get("state");
  if (!state || state.length > 200) return afterApollo("failed");
  const taken = await ctx.runMutation(internal.prospectorProviders.takeApolloState, { stateHash: await hashToken(state) });
  if (taken.kind === "unknown") return afterApollo("failed");
  if (taken.kind === "expired") return afterApollo("expired", taken.returnOrigin);
  const code = params.get("code");
  const redirect = apolloRedirect();
  if (params.get("error")) return afterApollo(params.get("error") === "access_denied" ? "declined" : "failed", taken.returnOrigin);
  if (!code || code.length > 2000 || !redirect || apolloPlatformStatus().state !== "available") return afterApollo("failed", taken.returnOrigin);
  const answer = await apolloToken({ grant: "authorization_code", code, redirectUri: redirect });
  if (!answer.ok) return afterApollo("failed", taken.returnOrigin);
  const bound = apolloBound(taken.companyId);
  const sealedAccessToken = await seal(answer.tokens.accessToken, bound);
  const sealedRefreshToken = answer.tokens.refreshToken ? await seal(answer.tokens.refreshToken, bound) : null;
  if (!sealedAccessToken) return afterApollo("failed", taken.returnOrigin);
  await ctx.runMutation(internal.prospectorProviders.saveApollo, {
    companyId: taken.companyId,
    memberId: taken.memberId,
    sealedAccessToken,
    ...(sealedRefreshToken ? { sealedRefreshToken } : {}),
    scopes: answer.tokens.scopes,
    ...(answer.tokens.expiresAt ? { expiresAt: answer.tokens.expiresAt } : {}),
  });
  return afterApollo("connected", taken.returnOrigin);
}

/** Stops using Apollo at once: the stored tokens are deleted and the source is turned off. */
export const disconnectApollo = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const row = await connectionOf(ctx, ctx.companyId, "apollo");
    if (!row) return null;
    const credentials = await ctx.db
      .query("prospectorProviderCredentials")
      .withIndex("by_provider", (q) => q.eq("providerId", row._id))
      .take(10);
    for (const credential of credentials) await ctx.db.delete(credential._id);
    const now = Date.now();
    await ctx.db.patch(row._id, { state: "available", problem: undefined, account: undefined, connectedAt: undefined, connectedBy: undefined, updatedAt: now });
    const settings = await ctx.db
      .query("prospectorSettings")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .first();
    if (settings?.sources.apollo) await ctx.db.patch(settings._id, { sources: { ...settings.sources, apollo: false }, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.provider_disconnected", actor: byMember(ctx), subject: { table: "prospectorProviders", id: row._id }, data: { provider: "apollo" } });
    return null;
  },
});

