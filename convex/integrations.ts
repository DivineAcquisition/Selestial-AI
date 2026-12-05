/**
 * Settings › Integrations. Everyone in the company sees where each integration stands; only the Owner
 * starts one (the owner's decision of November 16, 2026).
 *
 * Built integrations are set up where they already live (Gmail under Recruiting rules, the texting
 * number under Compliance), so this only reports their state. A planned integration can be asked for:
 * the request is recorded for Selestial and promises no date.
 */
import { v } from "convex/values";

import { companyQuery, ownerMutation } from "./lib/builders";
import { publicApiOrigin } from "./lib/environment";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { BUILT, isIntegrationId } from "./lib/integrations";
import { googleApp } from "./lib/recruiter/gmail";
import { enabledFeatures, type Feature } from "./lib/google/features";
import { activeConnections } from "./lib/google/connection";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { jobberApp, jobberRedirect } from "./lib/connectors/jobber";
import { quickbooksApp, quickbooksRedirect } from "./lib/quickbooks/oauth";
import { highLevelApp, highLevelRedirect } from "./lib/quality/comms/highlevel";
import { secretsConfigured } from "./lib/recruiter/secrets";
import { stripeState } from "./lib/finance/stripeState";
import { squareState } from "./lib/finance/squareState";

export type LiveState = "connected" | "in_progress" | "ready" | "not_set_up";

/** Jobber or Housecall Pro: connected, being checked, ended (connect again), or ready to connect. */
async function connectorCard(ctx: { db: QueryCtx["db"]; companyId: Id<"companies"> }, system: "jobber" | "housecall_pro", available: boolean): Promise<{ state: LiveState; detail: string | null }> {
  const row = await ctx.db
    .query("connectorConnections")
    .withIndex("by_company_system", (q) => q.eq("companyId", ctx.companyId).eq("system", system))
    .order("desc")
    .first();
  if (row?.status === "connected") {
    // Jobber kept in sync: the card says where the sync stands, in the same words as Settings › Jobber.
    if (row.sync?.state === "importing") return { state: "in_progress", detail: null };
    if (row.sync?.state === "attention" || row.sync?.toReview) return { state: "in_progress", detail: "Choose what Selestial may use" };
    return { state: "connected", detail: row.account ?? null };
  }
  if (row?.status === "disconnected" && row.recordChoice === "pending") return { state: "in_progress", detail: "Choose what Selestial may use" };
  if (row?.status === "checking") return { state: "in_progress", detail: null };
  if (row?.status === "expired") return { state: "in_progress", detail: "Reconnect needed" };
  return { state: available ? "ready" : "not_set_up", detail: null };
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
    const quoCard: { state: LiveState; detail: string | null } = !quo || quo.status === "disconnected" ? { state: "ready", detail: quo ? "Disconnected" : null } : quo.status === "ready" ? { state: "connected", detail: quo.selected.map((row) => row.phoneNumber).join(", ") } : { state: "in_progress", detail: quo.status === "degraded" ? "Needs attention" : "Setup incomplete" };
    const textingState: LiveState = !texting || ["failed", "rejected", "cancelled"].includes(texting.status) ? "ready" : texting.status === "active" ? "connected" : "in_progress";

    // A Google card is connected only when its permission was granted and something it needs was checked with Google.
    // Each Google tool has its own connection. A card is connected only when that tool's permission was
    // granted and something it needs was checked with Google.
    const googleReady = googleApp() !== null && (await secretsConfigured());
    const tools = new Map<Feature, { connection: Doc<"googleConnections">; resources: Doc<"googleResources">[] }>();
    for (const connection of await activeConnections(ctx, ctx.companyId)) {
      tools.set(connection.feature!, { connection, resources: await ctx.db.query("googleResources").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(200) });
    }
    const googleCard = (feature: Feature, kinds: Doc<"googleResources">["kind"][]): { state: LiveState; detail: string | null } => {
      const tool = tools.get(feature);
      if (tool?.connection.status === "expired") return { state: "in_progress", detail: "Reconnect needed" };
      if (!tool || !enabledFeatures(tool.connection.grantedScopes).includes(feature)) return { state: googleReady ? "ready" : "not_set_up", detail: null };
      const verified = tool.resources.filter((r) => kinds.includes(r.kind) && r.access === "verified");
      return verified.length ? { state: "connected", detail: verified.map((r) => r.label).slice(0, 2).join(", ") } : { state: "in_progress", detail: `${tool.connection.email} · choose what Selestial may use` };
    };

    // Stripe is the company's own account (Finance › Payments setup). Only its state is shown here, never amounts.
    const stripe = await stripeState(ctx, ctx.companyId);
    // Square's card says exactly where it stands: Ready, Setup incomplete, Needs reconnection, Unavailable or Not connected.
    const square = await squareState(ctx, ctx.companyId, await secretsConfigured());
    const squareCard: { state: LiveState; detail: string | null } =
      square.state === "ready"
        ? { state: "connected", detail: `Ready · ${square.location?.name ?? "Square"}` }
        : square.state === "needs_location"
          ? { state: "in_progress", detail: "Setup incomplete" }
          : square.state === "needs_reconnect"
            ? { state: "in_progress", detail: "Needs reconnection" }
            : square.state === "unavailable"
              ? { state: "not_set_up", detail: "Unavailable" }
              : { state: "ready", detail: null };
    const stripeCard: { state: LiveState; detail: string | null } =
      stripe.state === "active" ? { state: "connected", detail: stripe.businessName } : stripe.state === "onboarding" || stripe.state === "restricted" ? { state: "in_progress", detail: null } : stripe.state === "not_available" ? { state: "not_set_up", detail: null } : { state: "ready", detail: null };

    // QuickBooks Online: connected (with the company's name once checked), needing reconnection, or ready.
    const qbo = await ctx.db
      .query("quickbooksConnections")
      .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .first();
    const qboAvailable = quickbooksApp() !== null && quickbooksRedirect() !== null && (await secretsConfigured());
    const quickbooksCard: { state: LiveState; detail: string | null } =
      qbo?.status === "connected" ? { state: "connected", detail: qbo.companyName ?? null } : qbo?.status === "needs_reconnect" ? { state: "in_progress", detail: "Reconnect needed" } : { state: qboAvailable ? "ready" : "not_set_up", detail: null };

    // HighLevel: Quality's reading of the company's HighLevel sub-account (Quality › Playbook). Until Selestial's
    // HighLevel app is registered and configured on this deployment, the card says it's unavailable.
    const highLevelRow = (await ctx.db.query("qualityConnections").withIndex("by_company_provider", (q) => q.eq("companyId", ctx.companyId).eq("provider", "highlevel")).order("desc").take(5)).find((row) => row.status !== "disconnected");
    const highLevelAvailable = highLevelApp() !== null && highLevelRedirect() !== null && (await secretsConfigured());
    const highLevelCard: { state: LiveState; detail: string | null } =
      highLevelRow?.status === "connected"
        ? { state: "connected", detail: highLevelRow.label ?? null }
        : highLevelRow?.status === "checking"
          ? { state: "in_progress", detail: null }
          : highLevelRow
            ? { state: "in_progress", detail: "Reconnect needed" }
            : highLevelAvailable
              ? { state: "ready", detail: null }
              : { state: "not_set_up", detail: "Unavailable" };

    const requests = await ctx.db
      .query("integrationRequests")
      .withIndex("by_company_integration", (q) => q.eq("companyId", ctx.companyId))
      .take(100);
    return {
      /** The address people see for Selestial's HTTP routes: integration webhooks today, the API and MCP later. */
      publicApi: publicApiOrigin(),
      live: {
        stripe: stripeCard,
        square: squareCard,
        gmail: { state: gmailState, detail: brokenGmail ? "Reconnect needed" : gmail ? gmail.address : null },
        "google-drive": googleCard("drive", ["drive_source", "drive_output"]),
        "google-calendar": googleCard("calendar", ["calendar_sync", "calendar_busy"]),
        "google-business-profile": googleCard("business_profile", ["business_location"]),
        "google-ads": googleCard("ads", ["ads_account"]),
        "google-local-services-ads": googleCard("ads", ["ads_account"]),
        jobber: await connectorCard(ctx, "jobber", jobberApp() !== null && jobberRedirect() !== null && (await secretsConfigured())),
        "housecall-pro": await connectorCard(ctx, "housecall_pro", await secretsConfigured()),
        "texting-number": { state: textingState, detail: texting?.status === "active" ? (texting.phoneNumber ?? null) : null },
        quo: quoCard,
        "quickbooks-online": quickbooksCard,
        highlevel: highLevelCard,
      },
      requested: requests.map((row) => ({ integrationId: row.integrationId, requestedAt: row.requestedAt })),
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
