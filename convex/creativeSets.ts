/**
 * Creative Studio › Create a set (docs/marketing/09-creative-sets.md): a goal, a suggested set of ads, one price for all
 * of it, and one approval. Owners and Managers plan and approve; everyone in the company can look.
 *
 * Approving makes ads. It never publishes one, touches a campaign that is on, changes a budget or buys credits: each of
 * those keeps its own approval. Prices, totals and what may be used are worked out here, from the records, every time.
 * No answer from this file names a provider or a cost.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { HIGGSFIELD_CONFIG } from "./lib/ai/higgsfield";
import { allowanceRow, mediaAllowance, monthKey, reserve } from "./lib/ai/usage";
import { accountFor, billingState } from "./lib/billing/access";
import { openExecution } from "./lib/billing/executions";
import type { Variant } from "./lib/billing/rateCards";
import { entitledBuilders } from "./lib/builders";
import { asNarrated, blankItem, missingFacts, planSet, type PlanPhoto } from "./lib/creative/plan";
import { endItem, jobsOf } from "./lib/creative/production";
import { bench, brandColor, buildLines, cleanContent, fingerprintOf, priceItem, stepsFor, wantsMaking, type Item } from "./lib/creative/quoting";
import { learned } from "./lib/creative/learn";
import { permitted, provenanceOf, rightsOf, adProblem } from "./lib/creative/rights";
import { ACTIVE_ITEM, briefValidator, CAMPAIGN_KIND, FORMATS, itemContentValidator, LIMITS, SET_GOAL_WORDS, SET_GOALS, type Brief, type ItemContent, type SetGoal } from "./lib/creative/spec";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { fileUrl } from "./lib/files/intake";
import { requireWorkspace } from "./lib/marketing/access";
import { editableVersion, ownedCampaign } from "./lib/marketing/campaigns";
import { bookingPageUrl, servicesOf, setupOf } from "./lib/marketing/records";
import { cleanStage, markAfterSave } from "./lib/marketing/stages";
import { createCampaignFor } from "./lib/marketing/workspace";
import { allow } from "./lib/rateLimit";
import { isManager, isOwner } from "./lib/roles";
import { literals } from "./lib/statuses";
import { openTask } from "./lib/taskState";

const { companyQuery, managerMutation } = entitledBuilders({ feature: "creative_studio" });

const MINUTE = 60_000;
const QUOTE_MS = 30 * MINUTE;
/** A price that rests on a provider's own answer stands for as long as that answer does. */
const PREMIUM_QUOTE_MS = 14 * MINUTE;
type Ctx = QueryCtx | MutationCtx;
type Set = Doc<"creativeSets">;
type Quote = Doc<"creativeQuotes">;

/** Off until CREATIVE_SETS is "on", or "only:<company id>,<company id>" for a limited group. Off, nothing new starts; sets already there stay readable and finish. */
export function setsOn(companyId: string, env: Record<string, string | undefined> = process.env): boolean {
  const value = env.CREATIVE_SETS?.trim() ?? "";
  if (value.toLowerCase() === "on") return true;
  const only = /^only:(.*)$/i.exec(value)?.[1];
  return only !== undefined && only.split(",").some((id) => id.trim() === companyId);
}
const requireOn = (companyId: string) => {
  if (!setsOn(companyId)) throw userError("Creating a set isn't open yet.", "not_allowed");
};

async function ownedSet(ctx: Ctx & { companyId: Id<"companies"> }, setId: Id<"creativeSets">): Promise<Set> {
  const row = await ctx.db.get(setId);
  if (!row || row.companyId !== ctx.companyId) notFound();
  return row;
}
async function ownedItem(ctx: Ctx & { companyId: Id<"companies"> }, itemId: Id<"creativeItems">): Promise<Item> {
  const row = await ctx.db.get(itemId);
  if (!row || row.companyId !== ctx.companyId) notFound();
  return row;
}
const itemsOf = (ctx: Ctx, setId: Id<"creativeSets">) => ctx.db.query("creativeItems").withIndex("by_set", (q) => q.eq("setId", setId)).take(100);
const line = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);

const CODE_LETTERS = "abcdefghjkmnpqrstuvwxyz23456789";
const newCode = () => `cr-${Array.from({ length: 7 }, () => CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)]).join("")}`;

/** The pictures a plan may choose from, newest first, with whether each may be used in an ad right now. */
async function photosOf(ctx: Ctx, companyId: Id<"companies">): Promise<PlanPhoto[]> {
  const rows = await ctx.db.query("mediaAssets").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(200);
  const out: PlanPhoto[] = [];
  for (const row of rows) {
    if (row.archivedAt !== undefined || row.component || row.ad || row.kind === "logo" || row.kind === "audio" || row.origin === "composed") continue;
    const rights = await rightsOf(ctx, row);
    const evidence = row.evidenceId ? ((await ctx.db.get(row.evidenceId))?.kind ?? null) : null;
    out.push({ assetId: row._id, label: row.label, kind: row.kind, real: rights.real, usable: permitted(rights) && row.adApproval?.state !== "not_for_ads", evidence: evidence === "before" || evidence === "after" ? evidence : null, jobId: row.jobId ?? null });
  }
  return out;
}

const CTA: Record<SetGoal, string> = { recurring_home: "Get your price", first_deep_clean: "Book your clean", move_out: "Get a move-out price", commercial_walkthrough: "Book a walkthrough", custom: "Get your price" };
const SERVICE_WORDS: Record<SetGoal, RegExp> = { recurring_home: /recurring|week|standard|maintenance|house|home/i, first_deep_clean: /deep/i, move_out: /move/i, commercial_walkthrough: /commercial|office|janitorial/i, custom: /(?!)/ };

/** A brief filled in from the company's own records. What isn't there is left blank and asked for. */
async function prefilled(ctx: Ctx, company: Doc<"companies">, goal: SetGoal): Promise<Brief> {
  const [setup, services, booking] = await Promise.all([setupOf(ctx, company._id), servicesOf(ctx, company._id), bookingPageUrl(ctx, company._id)]);
  const fitting = services.filter((service) => SERVICE_WORDS[goal].test(service.name) || (goal === "commercial_walkthrough" && service.category === "commercial"));
  const logo = await ctx.db.query("mediaAssets").withIndex("by_company_created", (q) => q.eq("companyId", company._id)).order("desc").filter((q) => q.and(q.eq(q.field("kind"), "logo"), q.eq(q.field("archivedAt"), undefined))).first();
  return { goal, custom: "", services: fitting.map((service) => service.name).slice(0, 4), areas: (setup?.cities ?? []).slice(0, 5), audience: "", offer: "", cta: CTA[goal], destination: booking ?? setup?.website ?? "", ...(logo ? { logoAssetId: logo._id } : {}) };
}

async function cleanBrief(ctx: Ctx & { companyId: Id<"companies"> }, brief: Brief): Promise<Brief> {
  const list = (values: string[], count: number, max: number) => [...new Set(values.map((value) => line(value, max)).filter(Boolean))].slice(0, count);
  const destination = brief.destination.trim().slice(0, 300);
  if (destination && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(destination)) throw userError("Where people go must be a full https:// address.");
  if (brief.logoAssetId) {
    const logo = await ctx.db.get(brief.logoAssetId);
    if (!logo || logo.companyId !== ctx.companyId || logo.kind !== "logo") throw userError("Choose a logo from Creative Studio.");
  }
  return { ...brief, custom: line(brief.custom, 300), services: list(brief.services, 4, 60), areas: list(brief.areas, 5, 40), audience: line(brief.audience, 200), offer: line(brief.offer, LIMITS.offer), cta: line(brief.cta, LIMITS.cta), destination };
}

// ── Reading ──────────────────────────────────────────────────────────────────────────────────────

/** Whether sets are open here, and what a new one starts from. */
export const start = companyQuery({
  args: { goal: literals(SET_GOALS) },
  handler: async (ctx, args) => {
    const brief = await prefilled(ctx, ctx.company, args.goal);
    return { on: setsOn(ctx.companyId), canEdit: isManager(ctx.role), brief, missing: missingFacts(brief), offerNote: "Leave the offer blank unless you have one. We never make one up." };
  },
});

export const list = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("creativeSets").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(30);
    const out = [];
    for (const row of rows) {
      if (row.archivedAt !== undefined) continue;
      const items = (await itemsOf(ctx, row._id)).filter((item) => !item.removed);
      const count = (test: (item: Item) => boolean) => items.filter(test).length;
      out.push({ setId: row._id, name: row.name, goal: row.brief.goal, state: row.state, ads: items.length, ready: count((item) => item.version > 0), making: count((item) => ACTIVE_ITEM.includes(item.state)), failed: count((item) => item.state === "failed"), updatedAt: row.updatedAt });
    }
    return { on: setsOn(ctx.companyId), canEdit: isManager(ctx.role), sets: out };
  },
});

type AssetCard = { assetId: Id<"mediaAssets">; kind: string; label: string; url: string | null; provenance: string; ratio: string | null; slide: number | null; width: number | null; height: number | null; durationMs: number | null; captions: string | null; adApproval: "approved" | "not_for_ads" | null; problem: string | null; archived: boolean };
async function card(ctx: QueryCtx, companyId: Id<"companies">, id: Id<"mediaAssets">): Promise<AssetCard | null> {
  const asset = await ctx.db.get(id);
  if (!asset || asset.companyId !== companyId) return null;
  return { assetId: id, kind: asset.kind, label: asset.label, url: await fileUrl(ctx, asset.storageId), provenance: provenanceOf(await rightsOf(ctx, asset)), ratio: asset.ad?.ratio ?? null, slide: asset.ad?.slide ?? null, width: asset.ad?.width ?? null, height: asset.ad?.height ?? null, durationMs: asset.ad?.durationMs ?? asset.timing?.durationMs ?? null, captions: asset.captions ?? null, adApproval: asset.adApproval?.state ?? null, problem: await adProblem(ctx, asset, companyId), archived: asset.archivedAt !== undefined };
}

const PIECE_WORDS: Record<Doc<"mediaJobs">["kind"], string> = { image_generate: "New picture", image_edit: "Picture", video_generate: "New clip", speech_generate: "Voice", ad_render: "Putting it together" };
const PIECE_STATE = (job: Doc<"mediaJobs">): "waiting" | "making" | "done" | "stopped" => (job.state === "completed" ? "done" : job.state === "waiting" || job.state === "queued" ? "waiting" : job.state === "running" || job.state === "cancel_requested" ? "making" : "stopped");

/** Credits this company can still use, less what was held since billing's copy was last read. */
async function balance(ctx: Ctx, companyId: Id<"companies">) {
  const state = billingState();
  if (!state.connected) return { known: false as const, available: null, held: 0, words: state.message };
  const account = await accountFor(ctx, companyId, state.env);
  const held = (await ctx.db.query("aiExecutions").withIndex("by_company_created", (q) => q.eq("companyId", companyId).gte("createdAt", Date.now() - 24 * 60 * MINUTE)).take(1000)).filter((row) => row.state === "pending" || row.state === "reserving" || row.state === "reserved");
  const since = held.filter((row) => row.createdAt >= (account?.syncedAt ?? 0)).reduce((sum, row) => sum + row.credits, 0);
  const total = held.reduce((sum, row) => sum + row.credits, 0);
  if (!account?.credits) return { known: false as const, available: null, held: total, words: "Your balance is checked when you approve." };
  return { known: true as const, available: Math.max(0, account.credits.remaining - since), held: total, words: null };
}

async function allowanceLeft(ctx: Ctx, company: Doc<"companies">, now: number) {
  const row = await allowanceRow(ctx, company._id, monthKey(now));
  const limit = mediaAllowance();
  const at = new Date(now);
  return { pictures: { limit: limit.images, left: Math.max(0, limit.images - (row?.imagesUsed ?? 0) - (row?.imagesReserved ?? 0)) }, clips: { limit: limit.videos, left: Math.max(0, limit.videos - (row?.videosUsed ?? 0) - (row?.videosReserved ?? 0)) }, resetsAt: Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1) };
}

/** What a person sees of a quote: credits, counts, what is left and what to do next. Never a provider, a model or a cost. */
async function quoteView(ctx: QueryCtx & { company: Doc<"companies">; companyId: Id<"companies">; role: string }, quote: Quote, now: number) {
  const ready = quote.lines.filter((row) => row.status === "ready");
  const has = await balance(ctx, ctx.companyId);
  const allowance = await allowanceLeft(ctx, ctx.company, now);
  const open = quote.state === "open" && quote.expiresAt > now;
  const short = has.available !== null && quote.credits > has.available ? quote.credits - has.available : 0;
  const capped = quote.images > allowance.pictures.left || quote.videos > allowance.clips.left;
  const makes = new Map(ready.flatMap((row) => row.steps.map((step) => [step.key, step.kind] as const)));
  const count = (kind: string) => [...makes.values()].filter((value) => value === kind).length;
  return {
    quoteId: quote._id,
    number: quote.number,
    state: quote.state === "open" && quote.expiresAt <= now ? ("expired" as const) : quote.state,
    fingerprint: quote.fingerprint,
    expiresAt: quote.expiresAt,
    credits: quote.credits,
    ads: ready.length,
    unavailable: quote.lines.length - ready.length,
    /** Ads made only from work already in Creative Studio, and new footage across the set. */
    reused: ready.filter((row) => row.steps.length === 0).length,
    newClips: count("video_generate"),
    newPictures: count("image_generate"),
    voices: count("speech_generate"),
    lines: quote.lines.map((row) => ({ itemId: row.itemId ?? null, title: row.title, status: row.status, credits: row.credits, problems: row.problems, newPictures: row.steps.filter((step) => step.kind === "image_generate").length, newClips: row.steps.filter((step) => step.kind === "video_generate").length, voice: row.steps.some((step) => step.kind === "speech_generate"), reuses: row.reuses })),
    /** Planning is worked out by rules, so there is never a charge for it. Shown so nobody has to wonder. */
    planningCredits: 0,
    balance: { available: has.available, held: has.held, after: has.available === null ? null : Math.max(0, has.available - quote.credits), words: has.words },
    allowance: { ...allowance, needPictures: quote.images, needClips: quote.videos, capped },
    short,
    canApprove: open && ready.length > 0 && !short && !capped && isManager(ctx.role as never),
    /** Buying credits is the Owner's. More credits don't move a monthly limit. */
    canBuy: isOwner(ctx.role as never),
    notice: quote.notice ?? null,
  };
}

/** What an approval came to, once its ads settled: what was charged, for which ads, and what was given back. */
async function receipt(ctx: QueryCtx, setId: Id<"creativeSets">, items: Item[], companyId: Id<"companies">) {
  const rows = [];
  for (const quote of await ctx.db.query("creativeQuotes").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(200)) {
    if (quote.scope.kind !== "set" || quote.scope.setId !== setId || (quote.state !== "authorized" && quote.state !== "released")) continue;
    const lines: { itemId: Id<"creativeItems"> | null; title: string; approved: number; charged: number; returned: number; state: "held" | "charged" | "free" | "returned"; problem: string | null }[] = [];
    for (const row of quote.lines) {
      if (row.status !== "ready") continue;
      const item = items.find((candidate) => candidate._id === row.itemId);
      const execution = await ctx.db.query("aiExecutions").withIndex("by_company_key", (q) => q.eq("companyId", companyId).eq("key", `creative:${quote._id}:${row.itemId}`)).first();
      const open = execution !== null && ["pending", "reserving", "reserved"].includes(execution.state);
      const charged = execution?.state === "completed" && execution.settlement !== "unbilled" ? (execution.charged ?? 0) : 0;
      lines.push({ itemId: row.itemId ?? null, title: row.title, approved: row.credits, charged, returned: open ? 0 : row.credits - charged, state: open ? ("held" as const) : charged > 0 ? ("charged" as const) : row.credits === 0 ? ("free" as const) : ("returned" as const), problem: item?.quoteId === quote._id ? (item.problem ?? null) : null });
    }
    const sum = (pick: (row: (typeof lines)[number]) => number) => lines.reduce((total, row) => total + pick(row), 0);
    rows.push({ quoteId: quote._id, number: quote.number, at: quote.claimedAt ?? quote.createdAt, notStarted: quote.state === "released", notice: quote.notice ?? null, approved: sum((row) => row.approved), charged: sum((row) => row.charged), returned: sum((row) => row.returned), held: lines.filter((row) => row.state === "held").reduce((total, row) => total + row.approved, 0), lines });
  }
  return rows;
}

export const get = companyQuery({
  args: { setId: v.id("creativeSets") },
  handler: async (ctx, args) => {
    const set = await ownedSet(ctx, args.setId);
    const now = Date.now();
    const items = await itemsOf(ctx, set._id);
    const quote = set.quoteId ? await ctx.db.get(set.quoteId) : null;
    const jobs = [...new Set(items.map((item) => item.quoteId).filter((id): id is Id<"creativeQuotes"> => id !== undefined))];
    const pieces = (await Promise.all(jobs.map((id) => ctx.db.query("mediaJobs").withIndex("by_quote", (q) => q.eq("set.quoteId", id)).take(500)))).flat();
    const shown = new Map<string, AssetCard>();
    const show = async (id: Id<"mediaAssets"> | null | undefined) => {
      if (!id || shown.has(id)) return;
      const row = await card(ctx, ctx.companyId, id);
      if (row) shown.set(id, row);
    };
    await show(set.brief.logoAssetId);
    for (const item of items) {
      for (const shot of item.content.shots) {
        if (shot.source.kind === "asset") await show(shot.source.assetId);
        await show(shot.made?.assetId);
      }
      await show(item.voice?.assetId);
      for (const id of item.outputs) await show(id);
    }
    const campaign = set.campaignId ? await ctx.db.get(set.campaignId) : null;
    const { ready } = await bench(ctx, ctx.company);
    return {
      setId: set._id,
      on: setsOn(ctx.companyId),
      name: set.name,
      state: set.state,
      mode: set.mode,
      revision: set.revision,
      brief: set.brief,
      missing: missingFacts(set.brief),
      notice: set.notice ?? null,
      origin: set.origin,
      canEdit: isManager(ctx.role),
      isOwner: isOwner(ctx.role),
      premium: ready.image_premium.ok && ready.video_premium.ok,
      askedOwner: set.askedOwner ?? null,
      brand: { name: ctx.company.name, color: await brandColor(ctx, ctx.companyId) },
      campaign: campaign && campaign.companyId === ctx.companyId ? { campaignId: campaign._id, name: campaign.name, state: campaign.state } : null,
      items: items.map((item) => {
        const mine = pieces.filter((job) => job.set!.quoteId === item.quoteId && job.set!.itemIds.includes(item._id));
        return {
          itemId: item._id,
          format: item.format,
          why: item.why,
          content: item.content,
          revision: item.revision,
          removed: item.removed,
          state: item.state,
          problem: item.problem ?? null,
          orderConfirmed: item.orderConfirmed !== undefined,
          version: item.version,
          code: item.code,
          /** Changed since it was last finished, so it would be made again. */
          changed: item.version > 0 && item.deliveredRevision !== item.revision,
          voiceReady: item.voice?.script === item.content.narration.trim() && Boolean(item.content.narration.trim()),
          outputs: item.outputs,
          pieces: ACTIVE_ITEM.includes(item.state) ? mine.map((job) => ({ id: job._id, label: PIECE_WORDS[job.kind], state: PIECE_STATE(job) })) : [],
        };
      }),
      assets: [...shown.values()],
      quote: quote && quote.companyId === ctx.companyId ? await quoteView(ctx, quote, now) : null,
      receipts: await receipt(ctx, set._id, items, ctx.companyId),
    };
  },
});

// ── Planning (free) ──────────────────────────────────────────────────────────────────────────────

async function addItems(ctx: MutationCtx, companyId: Id<"companies">, setId: Id<"creativeSets">, rows: { format: Item["format"]; why: string; content: ItemContent }[], from: number) {
  const now = Date.now();
  for (const [index, row] of rows.entries()) {
    const cleaned = cleanContent(row.format, row.content);
    if (!cleaned.ok) throw userError(cleaned.words);
    await ctx.db.insert("creativeItems", { companyId, setId, position: from + index, format: row.format, why: row.why, content: cleaned.content, revision: 1, removed: false, state: "planned", code: newCode(), version: 0, outputs: [], createdAt: now, updatedAt: now });
  }
}

/** A quote no longer matches once anything it priced has changed. */
async function replaceQuote(ctx: MutationCtx, set: Set) {
  const quote = set.quoteId ? await ctx.db.get(set.quoteId) : null;
  if (quote && (quote.state === "open" || quote.state === "checking")) await ctx.db.patch(quote._id, { state: "replaced", updatedAt: Date.now() });
}

export const create = managerMutation({
  args: { brief: briefValidator, mode: v.optional(v.union(v.literal("full"), v.literal("economical"))) },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    if (!(await allow(ctx, `creative.set:${ctx.companyId}`, 20, 60 * MINUTE))) throw userError("That's a lot of sets in an hour. Finish one of them first.", "limit");
    const brief = await cleanBrief(ctx, args.brief);
    const missing = missingFacts(brief);
    if (missing.length) throw userError(missing[0].ask);
    const mode = args.mode ?? "full";
    const now = Date.now();
    const setId = await ctx.db.insert("creativeSets", { companyId: ctx.companyId, name: SET_GOAL_WORDS[brief.goal].name, brief, state: "planning", mode, revision: 1, origin: "person", createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    await addItems(ctx, ctx.companyId, setId, planSet(brief, { company: ctx.company.name, photos: await photosOf(ctx, ctx.companyId) }, mode), 0);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "creative.set_planned", actor: byMember(ctx), subject: { table: "creativeSets", id: setId }, data: { goal: brief.goal, mode } });
    return setId;
  },
});

/** Plans the set again from an edited brief, or a lower-cost version of it. Finished ads and ones being made stay. */
export const replan = managerMutation({
  args: { setId: v.id("creativeSets"), revision: v.number(), brief: v.optional(briefValidator), mode: v.optional(v.union(v.literal("full"), v.literal("economical"))) },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const set = await ownedSet(ctx, args.setId);
    if (set.revision !== args.revision) throw userError("This set changed since you opened it. Reload to see the latest.");
    if (set.state === "authorizing" || set.state === "producing") throw userError("Wait for the ads being made to finish, or stop them first.");
    const brief = await cleanBrief(ctx, args.brief ?? set.brief);
    const missing = missingFacts(brief);
    if (missing.length) throw userError(missing[0].ask);
    const mode = args.mode ?? set.mode;
    await replaceQuote(ctx, set);
    const items = await itemsOf(ctx, set._id);
    for (const item of items) if (item.version === 0) await ctx.db.delete(item._id);
    await addItems(ctx, ctx.companyId, set._id, planSet(brief, { company: ctx.company.name, photos: await photosOf(ctx, ctx.companyId) }, mode), Math.max(-1, ...items.map((item) => item.position)) + 1);
    await ctx.db.patch(set._id, { brief, mode, revision: set.revision + 1, quoteId: undefined, notice: undefined, askedOwner: undefined, updatedAt: Date.now() });
    return null;
  },
});

async function editable(ctx: MutationCtx & { companyId: Id<"companies"> }, itemId: Id<"creativeItems">, revision: number) {
  const item = await ownedItem(ctx, itemId);
  const set = await ownedSet(ctx, item.setId);
  if (item.revision !== revision) throw userError("This ad changed since you opened it. Reload to see the latest.");
  if (ACTIVE_ITEM.includes(item.state)) throw userError("This ad is being made. Stop it to change it, or wait for it to finish.");
  return { item, set };
}
async function touched(ctx: MutationCtx, set: Set) {
  await replaceQuote(ctx, set);
  await ctx.db.patch(set._id, { revision: set.revision + 1, quoteId: undefined, notice: undefined, updatedAt: Date.now() });
}

/**
 * Saves an ad's words, shapes and shots. A shot or voice whose description is unchanged keeps what was made for it, so
 * only what really changed is made again. What was finished before stays in the library as it was.
 */
export const saveItem = managerMutation({
  args: { itemId: v.id("creativeItems"), revision: v.number(), content: itemContentValidator },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const { item, set } = await editable(ctx, args.itemId, args.revision);
    // What was made is the server's to say: a browser can't claim an asset was made for a shot.
    const made = new Map(item.content.shots.map((shot) => [shot.key, shot.made]));
    const cleaned = cleanContent(item.format, { ...args.content, shots: args.content.shots.map((shot) => ({ ...shot, made: made.get(shot.key) })) });
    if (!cleaned.ok) throw userError(cleaned.words);
    for (const shot of cleaned.content.shots) {
      if (shot.source.kind !== "asset") continue;
      const asset = await ctx.db.get(shot.source.assetId);
      if (!asset || asset.companyId !== ctx.companyId || asset.archivedAt !== undefined) notFound();
    }
    const pair = cleaned.content.shots.map((shot) => (shot.source.kind === "asset" ? shot.source.assetId : null));
    const sameOrder = item.orderConfirmed && item.orderConfirmed.before === pair[0] && item.orderConfirmed.after === pair[1];
    await ctx.db.patch(item._id, { content: cleaned.content, revision: item.revision + 1, ...(sameOrder ? {} : { orderConfirmed: undefined }), updatedAt: Date.now() });
    await touched(ctx, set);
    return { revision: item.revision + 1 };
  },
});

/** Makes one shot again from the same words: a new picture on purpose, with its own price. */
export const remakeShot = managerMutation({
  args: { itemId: v.id("creativeItems"), revision: v.number(), shot: v.string() },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const { item, set } = await editable(ctx, args.itemId, args.revision);
    const shots = item.content.shots.map((shot) => (shot.key === args.shot ? { ...shot, made: undefined } : shot));
    await ctx.db.patch(item._id, { content: { ...item.content, shots }, revision: item.revision + 1, updatedAt: Date.now() });
    await touched(ctx, set);
    return null;
  },
});

export const setItemRemoved = managerMutation({
  args: { itemId: v.id("creativeItems"), removed: v.boolean() },
  handler: async (ctx, args) => {
    const item = await ownedItem(ctx, args.itemId);
    if (ACTIVE_ITEM.includes(item.state)) throw userError("This ad is being made. Stop it first.");
    await ctx.db.patch(item._id, { removed: args.removed, updatedAt: Date.now() });
    await touched(ctx, await ownedSet(ctx, item.setId));
    return null;
  },
});

export const addItem = managerMutation({
  args: { setId: v.id("creativeSets"), format: literals(FORMATS) },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const set = await ownedSet(ctx, args.setId);
    const items = await itemsOf(ctx, set._id);
    if (items.filter((item) => !item.removed).length >= LIMITS.items) throw userError(`A set has up to ${LIMITS.items} ads. Start another for more.`, "limit");
    await addItems(ctx, ctx.companyId, set._id, [blankItem(args.format, set.brief)], Math.max(-1, ...items.map((item) => item.position)) + 1);
    await touched(ctx, set);
    return null;
  },
});

/** A presenter ad with nobody to present it becomes a narrated reel, kept as a clearly different thing. */
export const switchToNarrated = managerMutation({
  args: { itemId: v.id("creativeItems"), revision: v.number() },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const { item, set } = await editable(ctx, args.itemId, args.revision);
    if (item.format !== "presenter") throw userError("Only a presenter ad can be switched this way.");
    const content = asNarrated({ ...item.content, narration: item.content.narration || [item.content.headline, item.content.support, item.content.cta].filter(Boolean).join(". ") + "." }, set.brief.goal);
    const cleaned = cleanContent("narrated", content);
    if (!cleaned.ok) throw userError(cleaned.words);
    await ctx.db.patch(item._id, { format: "narrated", why: "A voice and captions over pictures. It isn't a person talking to camera.", content: cleaned.content, revision: item.revision + 1, updatedAt: Date.now() });
    await touched(ctx, set);
    return null;
  },
});

/** A person says these two photos are the same job, and which came first. Selestial never decides this. */
export const confirmOrder = managerMutation({
  args: { itemId: v.id("creativeItems"), revision: v.number(), before: v.id("mediaAssets"), after: v.id("mediaAssets") },
  handler: async (ctx, args) => {
    const { item, set } = await editable(ctx, args.itemId, args.revision);
    const pair = item.content.shots.map((shot) => (shot.source.kind === "asset" ? shot.source.assetId : null));
    if (item.format !== "before_after" || pair[0] !== args.before || pair[1] !== args.after) throw userError("These aren't the photos on this ad any more. Reload and look again.");
    await ctx.db.patch(item._id, { orderConfirmed: { by: ctx.member._id, at: Date.now(), before: args.before, after: args.after }, revision: item.revision + 1, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "creative.order_confirmed", actor: byMember(ctx), subject: { table: "creativeItems", id: item._id } });
    await touched(ctx, set);
    return null;
  },
});

export const rename = managerMutation({
  args: { setId: v.id("creativeSets"), name: v.string() },
  handler: async (ctx, args) => {
    const set = await ownedSet(ctx, args.setId);
    const name = line(args.name, 80);
    if (!name) throw userError("Give the set a name.");
    await ctx.db.patch(set._id, { name, updatedAt: Date.now() });
    return null;
  },
});

export const archive = managerMutation({
  windDown: true,
  args: { setId: v.id("creativeSets") },
  handler: async (ctx, args) => {
    const set = await ownedSet(ctx, args.setId);
    if (set.state === "authorizing" || set.state === "producing") throw userError("Stop the ads being made first.");
    await replaceQuote(ctx, set);
    await ctx.db.patch(set._id, { archivedAt: Date.now(), updatedAt: Date.now() });
    return null;
  },
});

// ── The price ────────────────────────────────────────────────────────────────────────────────────

/** Prices every ad that still needs making, as a new quote. Free, and it holds nothing. */
export const quote = managerMutation({
  args: { setId: v.id("creativeSets") },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const set = await ownedSet(ctx, args.setId);
    if (set.state === "authorizing") throw userError("Your last approval is still going through.");
    if (!(await allow(ctx, `creative.quote:${ctx.companyId}`, 120, 60 * MINUTE))) throw userError("Too many price checks in an hour. Wait a few minutes.", "limit");
    await replaceQuote(ctx, set);
    const built = await buildLines(ctx, ctx.company, (await itemsOf(ctx, set._id)).filter(wantsMaking));
    if (!built.lines.length) throw userError("Every ad in this set is already made. Change one to make a new version.");
    const now = Date.now();
    const scope = { kind: "set" as const, setId: set._id };
    const previous = await ctx.db.query("creativeQuotes").withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId)).order("desc").first();
    const quoteId = await ctx.db.insert("creativeQuotes", { companyId: ctx.companyId, scope, number: (previous?.number ?? 0) + 1, state: built.premium ? "checking" : "open", lines: built.lines, credits: built.credits, images: built.images, videos: built.videos, env: built.env, rateCard: built.rateCard, config: HIGGSFIELD_CONFIG, fingerprint: fingerprintOf(ctx.companyId, JSON.stringify(scope), built), createdBy: ctx.member._id, expiresAt: now + (built.premium ? PREMIUM_QUOTE_MS : QUOTE_MS), createdAt: now, updatedAt: now });
    await ctx.db.patch(set._id, { quoteId, notice: undefined, updatedAt: now });
    if (built.premium) await ctx.scheduler.runAfter(0, internal.creativeProduction.price, { quoteId });
    return quoteId;
  },
});

const CHANGED = "Something in this set changed since it was priced. Check the new price, then approve it.";

/**
 * Approves exactly the quote on the screen, once. Everything is checked again from the records; then, in one transaction,
 * the quote is claimed, the month's pictures and clips are set aside and each ad's charge is opened. Credits are held
 * next, and nothing is made until every hold is verified.
 */
export const approve = managerMutation({
  args: { quoteId: v.id("creativeQuotes"), fingerprint: v.string() },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const quote = await ctx.db.get(args.quoteId);
    if (!quote || quote.companyId !== ctx.companyId || quote.scope.kind !== "set") notFound();
    const set = await ownedSet(ctx, quote.scope.setId);
    // A second press of the same button finds its first one.
    if (quote.state === "claimed" || quote.state === "authorized") return { started: true };
    if (quote.state === "checking") throw userError("The price is still being checked.");
    if (quote.state !== "open" || set.quoteId !== quote._id || quote.fingerprint !== args.fingerprint) throw userError(CHANGED, "conflict");
    const now = Date.now();
    if (quote.expiresAt <= now) throw userError("This price has expired. Check it again, then approve it.", "conflict");
    const ready = quote.lines.filter((row) => row.status === "ready");
    if (!ready.length) throw userError("Nothing here can be made yet. Fix what each ad needs first.");
    const items = await itemsOf(ctx, set._id);
    const built = await buildLines(ctx, ctx.company, items.filter(wantsMaking));
    if (built.rateCard !== quote.rateCard || built.env !== quote.env) throw userError(CHANGED, "conflict");
    for (const row of ready) {
      const now = built.lines.find((candidate) => candidate.itemId === row.itemId);
      if (!now || now.status !== "ready" || now.revision !== row.revision || now.task !== row.task || now.variant !== row.variant || now.credits !== row.credits || now.rights !== row.rights || now.steps.map((step) => step.key).join() !== row.steps.map((step) => step.key).join()) throw userError(CHANGED, "conflict");
    }
    // What billing last said, less everything already approved: the second of two people going for the same credits is told now.
    const has = await balance(ctx, ctx.companyId);
    if (has.available !== null && quote.credits > has.available) throw userError(`This needs ${quote.credits} credits and ${has.available} are left. Nothing was started.`, "limit");
    // The company's go-ahead amount is for the whole approval: twelve small ads don't slip under it.
    const account = quote.env === "none" ? null : await accountFor(ctx, ctx.companyId, quote.env as "sandbox");
    const threshold = account?.controls.approvalThreshold ?? account?.controls.perRunLimit;
    if (threshold !== undefined && quote.credits > threshold && !isOwner(ctx.role)) throw userError(`This needs ${quote.credits} credits, above the ${threshold}-credit amount only the Owner can approve.`, "not_allowed");

    const { month } = await reserve(ctx, ctx.company, { images: quote.images, videos: quote.videos });
    for (const row of ready) {
      const item = items.find((candidate) => candidate._id === row.itemId)!;
      let executionId: Id<"aiExecutions"> | undefined;
      if (row.credits > 0 && row.task) {
        const opened = await openExecution(ctx, { company: ctx.company, key: `creative:${quote._id}:${item._id}`, agent: "studio", feature: "creative_studio", task: row.task, units: 1, autonomous: false, memberId: ctx.member._id, authorized: isOwner(ctx.role) || threshold === undefined || quote.credits <= threshold, source: { table: "creativeItems", id: item._id }, origin: "member", link: { label: set.name, path: `/app/agents/marketing/content-creative?view=set&set=${set._id}` }, variant: JSON.parse(row.variant!) as Variant });
        if (!opened.ok) throw userError(opened.message, "limit");
        if (opened.credits !== row.credits) throw userError(CHANGED, "conflict");
        executionId = opened.executionId;
        await ctx.db.patch(executionId, { quoteId: quote._id });
      }
      await ctx.db.patch(item._id, { state: "authorizing", quoteId: quote._id, executionId, renderJobId: undefined, problem: undefined, updatedAt: now });
    }
    // One job per piece, shared by every ad that uses it. None can start: they wait for the holds.
    const jobs = new Map<string, Id<"mediaJobs">>();
    for (const row of ready) {
      for (const step of row.steps) {
        const itemIds = ready.filter((other) => other.steps.some((candidate) => candidate.key === step.key)).map((other) => other.itemId!);
        if (jobs.has(step.key)) continue;
        jobs.set(
          step.key,
          await ctx.db.insert("mediaJobs", {
            companyId: ctx.companyId,
            requestedBy: ctx.member._id,
            kind: step.kind,
            capability: step.capability,
            provider: step.provider,
            model: step.model,
            prompt: step.prompt,
            promptVersion: 1,
            sources: [],
            params: step.params,
            state: "waiting",
            attempts: 0,
            reserved: { images: step.images, videos: step.videos },
            settled: step.images + step.videos === 0,
            allowanceMonth: month,
            outputs: [],
            set: { setId: set._id, quoteId: quote._id, itemIds, step: step.key, after: step.after.map((key) => jobs.get(key)!) },
            ...(step.provider === "higgsfield" ? { ceilingMicros: Math.max(step.estimateMicros ?? 0, step.regularMicros ?? 0) } : {}),
            cost: { state: "none", estimateMicros: step.estimateMicros, regularMicros: step.regularMicros, at: step.quoted?.at ?? now, ...(step.quoted ? { config: step.quoted.config, fingerprint: step.quoted.fingerprint } : {}) },
            heartbeatAt: now,
            createdAt: now,
          }),
        );
      }
    }
    await ctx.db.patch(quote._id, { state: "claimed", claimedBy: ctx.member._id, claimedAt: now, updatedAt: now });
    await ctx.db.patch(set._id, { state: "authorizing", notice: undefined, askedOwner: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "creative.quote_approved", actor: byMember(ctx), subject: { table: "creativeSets", id: set._id }, data: { quote: quote.number, credits: quote.credits, ads: ready.length } });
    await ctx.scheduler.runAfter(0, internal.creativeProduction.authorize, { quoteId: quote._id });
    return { started: true };
  },
});

/** Stops one ad, or everything still on the way. What is finished stays; what was held for the rest goes back. */
export const stop = managerMutation({
  windDown: true,
  args: { setId: v.id("creativeSets"), itemId: v.optional(v.id("creativeItems")) },
  handler: async (ctx, args) => {
    const set = await ownedSet(ctx, args.setId);
    if (set.state === "authorizing") throw userError("Your credits are being held right now. Try again in a moment.");
    const active = (await itemsOf(ctx, set._id)).filter((item) => ACTIVE_ITEM.includes(item.state) && (!args.itemId || item._id === args.itemId));
    if (!active.length) throw userError("Nothing is being made.");
    const sent = (await Promise.all([...new Set(active.map((item) => item.quoteId!))].map((id) => jobsOf(ctx, id)))).flat().some((job) => (job.state === "running" || job.state === "cancel_requested") && job.kind !== "ad_render" && active.some((item) => job.set!.itemIds.includes(item._id)));
    for (const item of active) await endItem(ctx, (await ctx.db.get(item._id))!, "canceled", "You stopped this one. Nothing was charged for it.");
    return { note: sent ? "Stopped. Your credits go back. A piece already on its way may still finish, at no cost to you." : "Stopped. Your credits go back." };
  },
});

/** A Manager asks the Owner for credits for this set. Nothing is bought. */
export const askOwner = managerMutation({
  args: { quoteId: v.id("creativeQuotes") },
  handler: async (ctx, args) => {
    const quote = await ctx.db.get(args.quoteId);
    if (!quote || quote.companyId !== ctx.companyId || quote.scope.kind !== "set") notFound();
    const set = await ownedSet(ctx, quote.scope.setId);
    const now = Date.now();
    await openTask(ctx, { companyId: ctx.companyId, agent: "marketing", title: `${ctx.member.name} is asking for ${quote.credits} credits for ${set.name}`.slice(0, 200), nextAction: `Look at the set in Creative Studio. If you agree, add credits in Plan & Usage; ${ctx.member.name} can then approve it.`, dueAt: now + 3 * 24 * 60 * MINUTE, completionCondition: "The Owner added credits or decided against it.", key: `creative-credits:${set._id}`, actor: byMember(ctx) });
    await ctx.db.patch(set._id, { askedOwner: { at: now, by: ctx.member._id, credits: quote.credits }, updatedAt: now });
    return null;
  },
});

// ── Into a campaign draft ────────────────────────────────────────────────────────────────────────

/**
 * Adds finished ads to a campaign's draft. Each must have been approved for ads as it is now, and its photos' permission
 * is read again. A campaign waiting for approval or approved is never changed: this starts a new draft of it. Nothing is
 * published, nothing is turned on and no budget moves.
 */
export const sendToCampaign = managerMutation({
  args: { setId: v.id("creativeSets"), assetIds: v.array(v.id("mediaAssets")), campaignId: v.optional(v.id("marketingCampaigns")) },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const set = await ownedSet(ctx, args.setId);
    const ids = [...new Set(args.assetIds)];
    if (!ids.length || ids.length > 10) throw userError("Choose one to ten ads.");
    const codes = new Set<string>();
    let first: Item | null = null;
    for (const id of ids) {
      const asset = await ctx.db.get(id);
      if (!asset || asset.companyId !== ctx.companyId || asset.ad?.setId !== set._id) notFound();
      const problem = await adProblem(ctx, asset, ctx.companyId);
      if (problem) throw userError(problem, "not_allowed");
      if (asset.adApproval?.state !== "approved") throw userError(`Approve "${asset.label}" for ads first.`, "not_allowed");
      const item = await ctx.db.get(asset.ad.itemId);
      if (!item || item.version !== asset.ad.version) throw userError(`"${asset.label}" has a newer version. Approve and choose that one.`, "conflict");
      codes.add(asset.ad.code);
      first ??= item;
    }
    let campaignId = args.campaignId;
    if (!campaignId) campaignId = await createCampaignFor(ctx, { name: set.name, serviceKind: CAMPAIGN_KIND[set.brief.goal], channel: "meta_to_booking" });
    const campaign = await ownedCampaign(ctx, campaignId);
    if (campaign.state === "archived" || campaign.external) throw userError("Choose a campaign you can edit here.");
    const version = await editableVersion(ctx, campaign, ctx.member._id, "copy");
    const now = Date.now();
    const creative = version.stages.creative;
    const content = first!.content;
    const add = (list: string[], value: string, max: number) => (value && !list.includes(value) && list.length < max ? [...list, value] : list);
    const stages = {
      ...version.stages,
      creative: cleanStage("creative", { ...creative, assetIds: [...new Set([...ids, ...creative.assetIds])].slice(0, 10), headlines: add(creative.headlines, content.headline, 5), primaryTexts: add(creative.primaryTexts, [content.headline, content.support, content.offer, content.area].filter(Boolean).join(". "), 3) }),
      // One ad: its own code goes on the link, so its leads and bookings can be told from another's.
      ...(codes.size === 1 ? { tracking: { ...version.stages.tracking, content: [...codes][0] } } : {}),
    };
    await ctx.db.patch(version._id, { stages, marks: markAfterSave(version.marks, "creative", "person", now), revision: version.revision + 1, updatedAt: now });
    await ctx.db.patch(campaign._id, { updatedAt: now });
    await ctx.db.patch(set._id, { campaignId: campaign._id, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "creative.sent_to_campaign", actor: byMember(ctx), subject: { table: "marketingCampaigns", id: campaign._id }, data: { ads: ids.length } });
    return { campaignId: campaign._id };
  },
});

// ── What ran, and what to try next ───────────────────────────────────────────────────────────────

/** How finished ads did, over the same days, from the ad account and Selestial's own bookings. With one suggested change. */
export const results = companyQuery({
  args: { days: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const found = await learned(ctx, ctx.company, Math.min(90, Math.max(7, Math.floor(args.days ?? 28))), Date.now());
    const { next } = found;
    // The suggestion is priced by the same rules as any other ad, before anyone acts on it.
    const from = next ? await ctx.db.get(next.itemId) : null;
    const trial = from && next ? { format: from.format, content: { ...from.content, ...next.set }, voice: from.voice, version: 0 } : null;
    const priced = trial ? priceItem(trial, stepsFor(trial)) : null;
    return { ...found, next: next ? { itemId: next.itemId, title: next.title, change: next.change, from: next.from, to: next.to, why: next.why, credits: priced && !("problem" in priced) ? priced.credits : null, note: "Nothing is made or charged until you approve its price." } : null, canEdit: isManager(ctx.role), on: setsOn(ctx.companyId) };
  },
});

/** Starts a set holding one copy of an ad with one thing changed. Free: it is priced and approved like any other. */
export const trySuggestion = managerMutation({
  args: { itemId: v.id("creativeItems") },
  handler: async (ctx, args) => {
    requireOn(ctx.companyId);
    const item = await ownedItem(ctx, args.itemId);
    const from = await ownedSet(ctx, item.setId);
    const found = await learned(ctx, ctx.company, 28, Date.now());
    if (!found.next || found.next.itemId !== item._id) throw userError("The numbers changed since this was suggested. Look at the results again.", "conflict");
    const now = Date.now();
    const setId = await ctx.db.insert("creativeSets", { companyId: ctx.companyId, name: `${item.content.title}, next version`.slice(0, 80), brief: from.brief, state: "planning", mode: "full", revision: 1, origin: "suggestion", fromItem: item._id, createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    await addItems(ctx, ctx.companyId, setId, [{ format: item.format, why: found.next.why, content: { ...item.content, ...found.next.set, title: `${item.content.title}, next` } }], 0);
    // The voice is the same words, so it is used again.
    if (item.voice) for (const row of await itemsOf(ctx, setId)) await ctx.db.patch(row._id, { voice: item.voice });
    return setId;
  },
});
