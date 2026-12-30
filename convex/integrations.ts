/**
 * Settings › Integrations. Everyone in the company sees where each integration stands; only the Owner
 * starts one (the owner's decision of November 16, 2026).
 *
 * Built integrations are set up where they already live (Gmail under Recruiting rules, the texting
 * number under Compliance), so this only reports their state. A planned integration can be asked for:
 * the request is recorded for Selestial and promises no date.
 */
import { v } from "convex/values";

import { areaBuilders } from "./lib/builders";
import { publicApiOrigin } from "./lib/environment";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { BUILT, isIntegrationId, type IntegrationId } from "./lib/integrations";
import { evidenceOf, healthOf, noticeOf, type CardState, type EvidenceReading, type IntegrationHealth, type Reason, type Signals } from "./lib/integrationHealth";
import { googleApp } from "./lib/recruiter/gmail";
import { enabledFeatures, type Feature } from "./lib/google/features";
import { activeConnections } from "./lib/google/connection";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { quickbooksApp, quickbooksRedirect } from "./lib/quickbooks/oauth";
import { highLevelApp, highLevelRedirect } from "./lib/highlevel/client";
import { secretsConfigured } from "./lib/recruiter/secrets";
import { stripeState } from "./lib/finance/stripeState";
import { squareState } from "./lib/finance/squareState";
import { sheetsState } from "./googleSheets";

/** Admin area (convex/lib/areas.ts): every company function here is refused to a member whose areas leave it out. */
const { companyQuery, ownerMutation } = areaBuilders("admin");

const MINUTE = 60_000;

export type LiveState = "connected" | "in_progress" | "ready" | "not_set_up";

type Card = { state: LiveState; detail: string | null; reason: Reason };

/** Google Sheets: connected, needing a reconnect, a spreadsheet whose access was removed, or ready to connect. */
async function sheetsCard(ctx: QueryCtx & { companyId: Id<"companies"> }, googleReady: boolean): Promise<Card> {
  const { state, connection } = await sheetsState(ctx, ctx.companyId);
  if (state === "connected") return { state: "connected", detail: connection?.email ?? null, reason: "connected" };
  if (state === "reconnect_required") return { state: "in_progress", detail: "Reconnect needed", reason: "reconnect" };
  if (state === "access_removed") return { state: "in_progress", detail: "Access removed", reason: "permission_removed" };
  if (!googleReady) return { state: "not_set_up", detail: null, reason: "not_offered" };
  return { state: "ready", detail: state === "disconnected" ? "Disconnected" : null, reason: "not_connected" };
}

export const overview = companyQuery({
  args: {},
  handler: async (ctx) => {
    const mailboxes = await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .take(20);
    const gmail = mailboxes.find((row) => row.provider === "gmail" && row.status === "connected");
    // An inbox whose access ended is not "ready to connect": it needs reconnecting, and says so.
    const brokenGmail = mailboxes.find((row) => row.provider === "gmail" && (row.status === "expired" || row.status === "error"));
    const gmailState: LiveState = brokenGmail ? "in_progress" : gmail ? "connected" : googleApp() !== null && (await secretsConfigured()) ? "ready" : "not_set_up";

    const texting = (
      await ctx.db
        .query("textingRequests")
        .withIndex("by_company_requested", (q) => q.eq("companyId", ctx.companyId))
        .order("desc")
        .take(1)
    )[0];
    // Quo: connected only when ready (a number chosen, replies verified, registration shown or confirmed).
    const quo = await ctx.db
      .query("quoConnections")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .first();
    const quoCard: Card = !quo || quo.status === "disconnected" ? { state: "ready", detail: quo ? "Disconnected" : null, reason: "not_connected" } : quo.status === "ready" ? { state: "connected", detail: quo.selected.map((row) => row.phoneNumber).join(", "), reason: "connected" } : { state: "in_progress", detail: quo.status === "degraded" ? "Needs attention" : "Setup incomplete", reason: quo.status === "degraded" ? "needs_attention" : "setup_incomplete" };
    const textingState: LiveState = !texting || ["failed", "rejected", "cancelled"].includes(texting.status) ? "ready" : texting.status === "active" ? "connected" : "in_progress";

    // A Google card is connected only when its permission was granted and something it needs was checked with Google.
    // Each Google tool has its own connection. A card is connected only when that tool's permission was
    // granted and something it needs was checked with Google.
    const googleReady = googleApp() !== null && (await secretsConfigured());
    const tools = new Map<Feature, { connection: Doc<"googleConnections">; resources: Doc<"googleResources">[] }>();
    for (const connection of await activeConnections(ctx, ctx.companyId)) {
      tools.set(connection.feature!, { connection, resources: await ctx.db.query("googleResources").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(200) });
    }
    const googleCard = (feature: Feature, kinds: Doc<"googleResources">["kind"][]): Card => {
      const tool = tools.get(feature);
      if (tool?.connection.status === "expired") return { state: "in_progress", detail: "Reconnect needed", reason: "reconnect" };
      if (!tool || !enabledFeatures(tool.connection.grantedScopes).includes(feature)) return { state: googleReady ? "ready" : "not_set_up", detail: null, reason: googleReady ? "not_connected" : "not_offered" };
      const verified = tool.resources.filter((r) => kinds.includes(r.kind) && r.access === "verified");
      return verified.length ? { state: "connected", detail: verified.map((r) => r.label).slice(0, 2).join(", "), reason: "connected" } : { state: "in_progress", detail: `${tool.connection.email} · choose what Selestial may use`, reason: tool.resources.some((r) => kinds.includes(r.kind) && r.access === "lost") ? "permission_removed" : "choose_resources" };
    };

    // Stripe is the company's own account (Finance › Payments setup). Only its state is shown here, never amounts.
    const stripe = await stripeState(ctx, ctx.companyId);
    // Square's card says exactly where it stands: Ready, Setup incomplete, Needs reconnection, Unavailable or Not connected.
    const square = await squareState(ctx, ctx.companyId, await secretsConfigured());
    const squareCard: Card =
      square.state === "ready"
        ? { state: "connected", detail: `Ready · ${square.location?.name ?? "Square"}`, reason: "connected" }
        : square.state === "needs_location"
          ? { state: "in_progress", detail: "Setup incomplete", reason: "setup_incomplete" }
          : square.state === "needs_reconnect"
            ? { state: "in_progress", detail: "Needs reconnection", reason: "reconnect" }
            : square.state === "unavailable"
              ? { state: "not_set_up", detail: "Unavailable", reason: "provider_unavailable" }
              : { state: "ready", detail: null, reason: "not_connected" };
    const stripeCard: Card =
      stripe.state === "active" ? { state: "connected", detail: stripe.businessName, reason: "connected" } : stripe.state === "restricted" ? { state: "in_progress", detail: "Needs attention", reason: "needs_attention" } : stripe.state === "onboarding" ? { state: "in_progress", detail: null, reason: "setup_incomplete" } : stripe.state === "not_available" ? { state: "not_set_up", detail: null, reason: "not_offered" } : { state: "ready", detail: null, reason: "not_connected" };

    // QuickBooks Online: connected (with the company's name once checked), needing reconnection, or ready.
    const qbo = await ctx.db
      .query("quickbooksConnections")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .first();
    const qboAvailable = quickbooksApp() !== null && quickbooksRedirect() !== null && (await secretsConfigured());
    const quickbooksCard: Card =
      qbo?.status === "connected" ? { state: "connected", detail: qbo.companyName ?? null, reason: "connected" } : qbo?.status === "needs_reconnect" ? { state: "in_progress", detail: "Reconnect needed", reason: "reconnect" } : { state: qboAvailable ? "ready" : "not_set_up", detail: null, reason: qboAvailable ? "not_connected" : "not_offered" };

    // HighLevel: connected only once the Owner turned it on in setup; installed but not turned on is setup still to do.
    const highlevel = (
      await ctx.db
        .query("highlevelConnections")
        .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
        .take(10)
    ).find((row) => row.status !== "disconnected");
    const highlevelAvailable = highLevelApp() !== null && highLevelRedirect() !== null && (await secretsConfigured());
    const highlevelCard: Card = !highlevel
      ? { state: highlevelAvailable ? "ready" : "not_set_up", detail: null, reason: highlevelAvailable ? "not_connected" : "not_offered" }
      : highlevel.status === "reconnect_required"
        ? { state: "in_progress", detail: "Reconnect needed", reason: "reconnect" }
        : highlevel.status === "needs_attention"
          ? { state: "in_progress", detail: "Needs attention", reason: "needs_attention" }
          : highlevel.status === "connected" && highlevel.setup.activatedAt !== undefined
            ? { state: "connected", detail: highlevel.locationName ?? null, reason: "connected" }
            : { state: "in_progress", detail: "Setup incomplete", reason: "setup_incomplete" };

    const requests = await ctx.db
      .query("integrationRequests")
      .withIndex("by_company_integration", (q) => q.eq("companyId", ctx.companyId))
      .take(100);
    const cards = {
      stripe: stripeCard,
      square: squareCard,
      gmail: { state: gmailState, detail: brokenGmail ? "Reconnect needed" : gmail ? gmail.address : null, reason: { connected: "connected", in_progress: "reconnect", ready: "not_connected", not_set_up: "not_offered" }[gmailState] as Reason },
      "google-drive": googleCard("drive", ["drive_source", "drive_output"]),
      "google-calendar": googleCard("calendar", ["calendar_sync", "calendar_busy", "calendar_show"]),
      "google-business-profile": googleCard("business_profile", ["business_location"]),
      "google-ads": googleCard("ads", ["ads_account"]),
      "google-local-services-ads": googleCard("ads", ["ads_account"]),
      "google-sheets": await sheetsCard(ctx, googleReady),
      "texting-number": { state: textingState, detail: texting?.status === "active" ? (texting.phoneNumber ?? null) : null, reason: { connected: "connected", in_progress: "setup_incomplete", ready: "not_connected", not_set_up: "not_offered" }[textingState] as Reason },
      quo: quoCard,
      highlevel: highlevelCard,
      "quickbooks-online": quickbooksCard,
    };
    // One health vocabulary over every card (lib/integrationHealth.ts), and for the ones that need the Owner, what keeps
    // working and what waits. Each connection's own record says when it last worked; a card without that is "connected",
    // never "healthy". How often each is read without being asked is its job in convex/crons.ts.
    const googleSignals = (feature: Feature, expectedEveryMs?: number, lateAfterMs?: number): Signals => {
      const tool = tools.get(feature);
      const times = [tool?.connection.lastRefreshAt, ...(tool?.resources ?? []).filter((r) => r.access === "verified").map((r) => r.verifiedAt)].filter((at): at is number => at !== undefined);
      return { lastSuccessAt: times.length ? Math.max(...times) : null, ...(expectedEveryMs ? { expectedEveryMs } : {}), ...(lateAfterMs ? { lateAfterMs } : {}) };
    };
    const connectedInboxes = mailboxes.filter((row) => row.provider === "gmail" && row.status === "connected");
    // With several inboxes, the one doing worst speaks for the card.
    const worst = [...connectedInboxes].sort((x, y) => y.failures - x.failures || (x.lastSyncAt ?? 0) - (y.lastSyncAt ?? 0))[0];
    const reads = [worst?.lastSyncAt, worst?.careSyncAt, worst?.prospectorSyncAt].filter((at): at is number => at !== undefined);
    const signals: Partial<Record<IntegrationId, Signals>> = {
      gmail: { failures: worst?.failures ?? 0, lastSuccessAt: reads.length ? Math.max(...reads) : null, expectedEveryMs: 10 * MINUTE, lateAfterMs: 2 * 60 * MINUTE },
      "google-calendar": googleSignals("calendar", 60 * MINUTE, 24 * 60 * MINUTE),
      "google-drive": googleSignals("drive"),
      "google-sheets": googleSignals("sheets"),
      "google-business-profile": googleSignals("business_profile", 60 * MINUTE, 24 * 60 * MINUTE),
      "google-ads": googleSignals("ads", 6 * 60 * MINUTE),
      "google-local-services-ads": googleSignals("ads", 6 * 60 * MINUTE),
      "quickbooks-online": { lastSuccessAt: qbo?.lastCheckedAt ?? qbo?.lastRefreshAt ?? null, failures: qbo?.lastError && qbo.lastError.at > (qbo.lastCheckedAt ?? 0) ? 1 : 0 },
      highlevel: highlevel ? { failures: highlevel.failures, lastSuccessAt: highlevel.lastSuccessAt ?? null, lastAttemptAt: highlevel.lastSyncAt ?? null, expectedEveryMs: 10 * MINUTE, lateAfterMs: 2 * 60 * MINUTE } : {},
      quo: quo ? { lastSuccessAt: Math.max(quo.lastSendAt ?? 0, quo.webhook?.lastEventAt ?? 0, quo.checkedAt ?? 0) || null, lastEventAt: quo.webhook?.lastEventAt ?? null, webhookExpected: quo.webhook !== undefined, failures: quo.errors.filter((e) => e.at > Math.max(quo.lastSendAt ?? 0, quo.checkedAt ?? 0)).length, lastError: quo.errors.at(-1)?.words ?? null } : {},
      square: { lastSuccessAt: square.checkedAt ?? null },
      stripe: { lastSuccessAt: stripe.checkedAt },
      "texting-number": { lastSuccessAt: texting?.status === "active" ? (texting.lastCheckedAt ?? texting.activeAt ?? null) : null, expectedEveryMs: 24 * 60 * MINUTE },
    };
    const live = Object.fromEntries(
      Object.entries(cards).map(([id, card]) => {
        const read = signals[id as IntegrationId];
        const health = healthOf(card as CardState, read);
        return [id, { ...card, health, notice: noticeOf(id as IntegrationId, health), lastSuccessAt: read?.lastSuccessAt ?? null, evidence: evidenceOf(card as CardState, read) }];
      }),
    ) as { [K in keyof typeof cards]: (typeof cards)[K] & { health: IntegrationHealth; notice: ReturnType<typeof noticeOf>; lastSuccessAt: number | null; evidence: EvidenceReading } };
    return {
      /** The address people see for Selestial's HTTP routes: integration webhooks today, the API and MCP later. */
      publicApi: publicApiOrigin(),
      live,
      // Requests for something no longer in the catalog (an old "Moving in" card) aren't shown.
      requested: requests.filter((row) => isIntegrationId(row.integrationId)).map((row) => ({ integrationId: row.integrationId, requestedAt: row.requestedAt })),
    };
  },
});

/** The Owner asks Selestial for an integration that is not built yet. Asking twice keeps the first request. */
export const request = ownerMutation({
  args: { integrationId: v.string() },
  handler: async (ctx, args) => {
    if (!isIntegrationId(args.integrationId)) notFound();
    if (BUILT.includes(args.integrationId)) throw userError("This one is already built. Set it up from its card.");
    const existing = await ctx.db
      .query("integrationRequests")
      .withIndex("by_company_integration", (q) => q.eq("companyId", ctx.companyId).eq("integrationId", args.integrationId))
      .unique();
    if (existing) return { requestedAt: existing.requestedAt, repeated: true };
    const requestedAt = Date.now();
    await ctx.db.insert("integrationRequests", { companyId: ctx.companyId, integrationId: args.integrationId, requestedBy: ctx.member._id, requestedAt });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "integration.requested", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { integrationId: args.integrationId } });
    return { requestedAt, repeated: false };
  },
});
