/**
 * How each finished ad did, and one thing to try next (docs/marketing/09-creative-sets.md, "Results").
 *
 * An ad's leads and bookings are the ones whose link carried its code. Its spend is what the ad account reported for an ad
 * whose name carries the code, or the whole campaign's when that is the only ad its link names. All of it is over the
 * same days. An ad nobody tagged is "not tracked", which is not the same as an ad that brought nothing.
 *
 * The suggestion is worked out by rule from those numbers. It changes one thing, spends nothing and is only made after a
 * person approves its price.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { dailyRows, JUDGE, matchedFrom, readFunnel } from "../marketing/funnel";
import { versionOf } from "../marketing/campaigns";
import { otherHeadline } from "./plan";
import type { ItemContent } from "./spec";

const DAY = 86_400_000;
export type CreativeResult = {
  itemId: Id<"creativeItems">;
  title: string;
  format: Doc<"creativeItems">["format"];
  code: string;
  headline: string;
  /** "tracked": its link or its ad's name carries its code. "not_tracked": nothing says which leads are its own. */
  attribution: "tracked" | "not_tracked";
  spendCents: number | null;
  leads: number | null;
  booked: number | null;
  costPerLeadCents: number | null;
  costPerBookingCents: number | null;
  judged: boolean;
  words: string;
};
export type Next = { itemId: Id<"creativeItems">; title: string; change: "headline"; from: string; to: string; why: string; set: Partial<ItemContent> };
export type Learned = { from: string; to: string; days: number; rows: CreativeResult[]; next: Next | null; why: string };

const usd = (cents: number) => `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const each = (total: number | null, count: number | null) => (total !== null && count ? Math.round(total / count) : null);

/** The best of the ads that have run long enough to compare, by cost for each booking, then each lead. */
export function best(rows: readonly CreativeResult[]): CreativeResult | null {
  const judged = rows.filter((row) => row.judged);
  const by = (pick: (row: CreativeResult) => number | null) => [...judged].filter((row) => pick(row) !== null).sort((a, b) => pick(a)! - pick(b)!)[0] ?? null;
  return by((row) => row.costPerBookingCents) ?? by((row) => row.costPerLeadCents) ?? judged[0] ?? null;
}

export async function learned(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, days: number, now: number): Promise<Learned> {
  const dayOf = (at: number) => new Date(at).toLocaleDateString("en-CA", { timeZone: company.timezone });
  const since = now - days * DAY;
  const from = dayOf(since);
  const to = dayOf(now);
  const items = (await ctx.db.query("creativeItems").withIndex("by_company_state", (q) => q.eq("companyId", company._id).eq("state", "delivered")).take(300)).filter((item) => !item.removed && item.version > 0);
  const sets = new Map((await Promise.all([...new Set(items.map((item) => item.setId))].map((id) => ctx.db.get(id)))).filter((set): set is Doc<"creativeSets"> => set !== null).map((set) => [set._id, set]));
  const campaignIds = [...new Set([...sets.values()].map((set) => set.campaignId).filter((id): id is Id<"marketingCampaigns"> => id !== undefined))].slice(0, 25);
  const found = new Map<string, { spendCents: number | null; leads: number; booked: number; days: number }>();
  const codes = new Set(items.map((item) => item.code));

  for (const campaignId of campaignIds) {
    const campaign = await ctx.db.get(campaignId);
    if (!campaign || campaign.companyId !== company._id) continue;
    const { rows, records } = await readFunnel(ctx as QueryCtx, company._id, campaignId, from);
    const touches = records.touches.filter((touch) => (touch.at ?? 0) >= since);
    const version = await versionOf(ctx, campaign, campaign.approvedVersionId ?? campaign.currentVersionId);
    const linked = version?.stages.tracking.content;
    const external = campaign.launch?.externalCampaignId ?? campaign.execution?.meta?.campaignId;
    const ads = external ? await ctx.db.query("marketingAdStats").withIndex("by_campaign_level_day", (q) => q.eq("companyId", company._id).eq("campaignId", external).eq("level", "ad").gte("day", from)).take(2000) : [];
    const used = new Set([...touches.map((touch) => touch.content), linked, ...ads.flatMap((ad) => [...codes].filter((code) => ad.name.includes(code)))].filter((code): code is string => code !== undefined && codes.has(code)));
    for (const code of used) {
      const mine = ads.filter((ad) => ad.name.includes(code));
      const reported = dailyRows(rows);
      // Without a figure for the ad itself, the campaign's own stands for it only when it is the campaign's one ad.
      const spend = mine.length ? { cents: mine.reduce((sum, ad) => sum + ad.spendCents, 0), days: new Set(mine.map((ad) => ad.day)).size } : used.size === 1 && reported.length ? { cents: reported.reduce((sum, row) => sum + row.spendCents, 0), days: reported.length } : null;
      const matched = matchedFrom({ ...records, touches: touches.filter((touch) => touch.content === code) });
      const before = found.get(code);
      found.set(code, { spendCents: spend === null && before === undefined ? null : (spend?.cents ?? 0) + (before?.spendCents ?? 0), leads: matched.inquiries + (before?.leads ?? 0), booked: matched.booked + (before?.booked ?? 0), days: Math.max(spend?.days ?? 0, before?.days ?? 0) });
    }
  }

  const rows = items.map((item): CreativeResult => {
    const row = found.get(item.code);
    const base = { itemId: item._id, title: item.content.title, format: item.format, code: item.code, headline: item.content.headline };
    if (!row) return { ...base, attribution: "not_tracked", spendCents: null, leads: null, booked: null, costPerLeadCents: null, costPerBookingCents: null, judged: false, words: `Not tracked yet. Put ${item.code} in this ad's name, or in its link as utm_content, to see its own results.` };
    const judged = row.spendCents !== null && row.spendCents >= JUDGE.minSpendCents && row.days >= JUDGE.minDays;
    const costPerBookingCents = each(row.spendCents, row.booked);
    const costPerLeadCents = each(row.spendCents, row.leads);
    const words = row.spendCents === null ? `${row.leads} ${row.leads === 1 ? "lead" : "leads"} and ${row.booked} booked. No spend was reported for it, so there's no cost to work out.` : !judged ? `Too early to say: ${usd(row.spendCents)} over ${row.days} ${row.days === 1 ? "day" : "days"}. Wait for ${usd(JUDGE.minSpendCents)} and ${JUDGE.minDays} days.` : row.booked ? `${usd(costPerBookingCents!)} for each booking.` : row.leads ? `${row.leads} ${row.leads === 1 ? "lead" : "leads"}, none booked yet.` : "No leads from it in these days.";
    return { ...base, attribution: "tracked", spendCents: row.spendCents, leads: row.leads, booked: row.booked, costPerLeadCents, costPerBookingCents, judged, words };
  });
  rows.sort((a, b) => Number(b.judged) - Number(a.judged) || (b.spendCents ?? -1) - (a.spendCents ?? -1));

  const window = { from, to, days, rows };
  const lead = best(rows);
  if (!rows.length) return { ...window, next: null, why: "No finished ads yet." };
  if (!lead) return { ...window, next: null, why: rows.every((row) => row.attribution === "not_tracked") ? "None of these ads can be told apart yet, so nothing is compared. That isn't the same as no bookings." : `Not enough yet to compare. An ad needs ${usd(JUDGE.minSpendCents)} and ${JUDGE.minDays} days behind it first.` };
  const item = items.find((row) => row._id === lead.itemId)!;
  const goal = sets.get(item.setId)?.brief.goal ?? "custom";
  const to_ = otherHeadline(goal, items.map((row) => row.content.headline));
  if (!to_ || item.format === "before_after") return { ...window, next: null, why: "Every headline we'd suggest has been tried. Write one of your own to test next." };
  const why = lead.costPerBookingCents !== null ? `This ad has the lowest cost for each booking (${usd(lead.costPerBookingCents)}). Keep everything the same and change only the headline, so any difference is the headline's.` : lead.costPerLeadCents !== null ? `This ad has the lowest cost for each lead (${usd(lead.costPerLeadCents)}), with nothing booked yet. Change only the headline and compare.` : "This ad has run long enough and brought no leads. Try one new headline before changing anything else.";
  return { ...window, next: { itemId: item._id, title: item.content.title, change: "headline", from: item.content.headline, to: to_, why, set: { headline: to_, shots: item.content.shots.map((shot) => (shot.text === item.content.headline ? { ...shot, text: to_ } : shot)) } }, why };
}
