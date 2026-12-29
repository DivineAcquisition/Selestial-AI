/**
 * HQ › Sales › Campaigns (docs/growth/00-architecture.md, "Campaigns and attribution").
 *
 * A campaign is a record of an acquisition effort: Meta ads, Loom outreach, a Facebook group, referrals, direct
 * outreach. It holds the offer, destination, audience notes, creative references and the identifiers that tie a
 * capture to it (utm_campaign values, Meta campaign ids, a referral code). Contacts are attributed by those
 * identifiers on their first and last touch, or by staff choosing the campaign at capture.
 *
 * Nothing here posts, scrapes or messages anyone. Meta lead-form and spend data are not connected: the screen says
 * so and spend is entered by hand (growthRevenue.addSpend). Meta's Purchase and Schedule events stay where they are
 * (convex/lib/meta) and are not sent again from here.
 */
import { v } from "convex/values";

import type { Doc, Id } from "./_generated/dataModel";
import { staffMutation, staffQuery } from "./lib/builders";
import { userError } from "./lib/errors";
import { audit } from "./lib/growth/records";
import type { SourceChannel } from "./lib/growth/schema";
import { capabilitiesOf } from "./lib/support/catalog";

const DAY = 86_400_000;
const channelArg = v.union(v.literal("meta"), v.literal("loom"), v.literal("facebook_group"), v.literal("referral"), v.literal("direct_outreach"), v.literal("other"));

/** Which channel a prospect came from: the recorded source, else the first touch's UTM, else how they arrived. */
export function channelOf(p: Doc<"prospects">): SourceChannel {
  if (p.firstSource) return p.firstSource.channel;
  const source = p.first?.source?.toLowerCase() ?? "";
  if (p.first?.fbclid || /facebook|instagram|(?:^|[^a-z])(?:fb|ig|meta)(?:ads?)?(?:$|[^a-z])/.test(source)) return p.first?.medium?.toLowerCase().includes("group") ? "facebook_group" : "meta";
  if (/loom/.test(source)) return "loom";
  if (/referr?al|partner/.test(source)) return "referral";
  if (p.first) return "website";
  if (p.iclosedContactId || p.ghlContactId) return "booking";
  return "other";
}

function campaignOf(p: Doc<"prospects">, campaigns: Doc<"growthCampaigns">[]): Id<"growthCampaigns"> | null {
  if (p.firstSource?.campaignId) return p.firstSource.campaignId;
  const utm = p.first?.campaign?.toLowerCase();
  const meta = p.first?.campaignId;
  for (const c of campaigns) {
    if (utm && c.utmCampaigns.some((u) => u.toLowerCase() === utm)) return c._id;
    if (meta && c.metaCampaignIds.includes(meta)) return c._id;
  }
  return null;
}

type Funnel = { captured: number; booked: number; held: number; paid: number; activated: number };
const empty = (): Funnel => ({ captured: 0, booked: 0, held: 0, paid: 0, activated: 0 });

export const overview = staffQuery({
  capability: "growth.read",
  args: { days: v.number() },
  handler: async (ctx, args) => {
    const since = Date.now() - Math.min(Math.max(args.days, 7), 365) * DAY;
    const campaigns = await ctx.db.query("growthCampaigns").withIndex("by_updated").order("desc").take(200);
    const prospects = await ctx.db
      .query("prospects")
      .withIndex("by_captured", (q) => q.gte("capturedAt", since))
      .take(3001);
    const bySource: Record<string, Funnel> = {};
    const byCampaign: Record<string, Funnel> = {};
    for (const p of prospects.slice(0, 3000)) {
      if (p.mergedInto) continue;
      const appts = await ctx.db
        .query("prospectAppointments")
        .withIndex("by_prospect", (q) => q.eq("prospectId", p._id))
        .take(10);
      const step: Funnel = { captured: 1, booked: appts.length ? 1 : 0, held: appts.some((a) => a.status === "completed") ? 1 : 0, paid: p.stage === "customer_paid" ? 1 : 0, activated: p.implementation === "active" ? 1 : 0 };
      const add = (bucket: Record<string, Funnel>, key: string) => {
        const row = (bucket[key] ??= empty());
        for (const k of Object.keys(step) as (keyof Funnel)[]) row[k] += step[k];
      };
      add(bySource, channelOf(p));
      const campaign = campaignOf(p, campaigns);
      if (campaign) add(byCampaign, campaign);
    }
    const caps = capabilitiesOf(ctx.staff);
    const metaConnected = Boolean(process.env.META_PIXEL_ID?.trim() && (process.env.META_CAPI_TOKEN?.trim() || process.env.META_CONVERSIONS_API_ACCESS_TOKEN?.trim()));
    return {
      since,
      capped: prospects.length > 3000,
      bySource,
      campaigns: campaigns.map((c) => ({ id: c._id, name: c.name, channel: c.channel, status: c.status, offer: c.offer ?? null, destination: c.destination ?? null, audienceNotes: c.audienceNotes ?? null, creativeRefs: c.creativeRefs, utmCampaigns: c.utmCampaigns, metaCampaignIds: c.metaCampaignIds, funnel: byCampaign[c._id] ?? empty(), updatedAt: c.updatedAt })),
      meta: { conversionsApi: metaConnected ? "Purchase and Schedule events are sent by the existing Meta integration" : "Meta's Conversions API isn't configured on this deployment", leadForms: "Not connected: Meta lead-form leads aren't read. Add them by hand or by import.", spend: "Not connected: enter spend by hand on Revenue." },
      can: { edit: caps.has("growth.edit"), finance: caps.has("growth.finance") },
    };
  },
});

const fields = {
  name: v.string(),
  channel: channelArg,
  status: v.union(v.literal("planned"), v.literal("active"), v.literal("paused"), v.literal("ended")),
  offer: v.optional(v.string()),
  destination: v.optional(v.string()),
  audienceNotes: v.optional(v.string()),
  creativeRefs: v.array(v.string()),
  utmCampaigns: v.array(v.string()),
  metaCampaignIds: v.array(v.string()),
};

function cleanFields(args: { name: string; offer?: string; destination?: string; audienceNotes?: string; creativeRefs: string[]; utmCampaigns: string[]; metaCampaignIds: string[] }) {
  const name = args.name.trim().slice(0, 80);
  if (!name) throw userError("Name the campaign.");
  const destination = args.destination?.trim();
  if (destination && !/^https:\/\//.test(destination)) throw userError("The destination must be an https:// link.");
  const ids = args.metaCampaignIds.map((s) => s.trim()).filter(Boolean);
  if (ids.some((id) => !/^\d{5,25}$/.test(id))) throw userError("Meta campaign ids are numbers.");
  return {
    name,
    offer: args.offer?.trim().slice(0, 300) || undefined,
    destination: destination || undefined,
    audienceNotes: args.audienceNotes?.trim().slice(0, 1000) || undefined,
    creativeRefs: args.creativeRefs.map((s) => s.trim().slice(0, 300)).filter(Boolean).slice(0, 20),
    utmCampaigns: [...new Set(args.utmCampaigns.map((s) => s.trim().toLowerCase().slice(0, 80)).filter(Boolean))].slice(0, 20),
    metaCampaignIds: [...new Set(ids)].slice(0, 20),
  };
}

export const save = staffMutation({
  capability: "growth.edit",
  args: { id: v.optional(v.id("growthCampaigns")), ...fields },
  handler: async (ctx, args) => {
    const clean = cleanFields(args);
    const now = Date.now();
    if (args.id) {
      const row = await ctx.db.get(args.id);
      if (!row) throw userError("That campaign no longer exists.");
      await ctx.db.patch(row._id, { ...clean, channel: args.channel, status: args.status, updatedAt: now });
      return row._id;
    }
    const id = await ctx.db.insert("growthCampaigns", { ...clean, channel: args.channel, status: args.status, createdBy: ctx.staff._id, createdAt: now, updatedAt: now });
    await audit(ctx, ctx.staff._id, "campaign_created", `${clean.name} (${args.channel})`);
    return id;
  },
});

export const options = staffQuery({
  capability: "growth.read",
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("growthCampaigns").withIndex("by_updated").order("desc").take(100);
    return rows.filter((c) => c.status !== "ended").map((c) => ({ id: c._id, name: c.name, channel: c.channel }));
  },
});
