/**
 * The ten drafts' facts and jobs. Each slot is one row with its own job: queued, drawn in the background
 * (convex/launchCreativeRender.ts), checked, and stored as a private asset in Creative Studio. Drawing uses no provider and
 * no allowance, so trying one again costs nothing. What an owner edited is never replaced without them asking.
 */
import { internal } from "../../../_generated/api";
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { publicUrl } from "../../../bookingExperiences";
import { sha256 } from "../../agreements/hash";
import { bookingSettingsOf } from "../../booking/settings";
import { liveStandards } from "../../quality/live";
import { canonical, publishedCatalog } from "../../services/store";
import { conceptsFor, isVideo, type AdFacts, type AdService, type Concept, type Slot } from "../creative/concepts";
import type { Brand } from "../creative/draw";
import { FALLBACK_STYLE, styleProblems, type FilmStyle } from "../creative/film";
import { lineOf, type LaunchFacts } from "../facts";
import type { Decisions } from "../schema";
import { customerWords } from "./quality";
import { needsYou, notOnPlan, type Env, type Outcome } from "./env";

type Ctx = QueryCtx | MutationCtx;
const KIND: Record<string, AdService["kind"]> = { "res-standard": "standard", "res-deep": "deep", "res-move": "move", "res-recurring": "standard", "com-office": "office", "com-retail": "retail", "com-common": "common" };

/** What the ads may say, read from live records only: a service, a check or a link that isn't live isn't in it. */
export async function adFacts(ctx: Ctx, f: LaunchFacts, d: Decisions): Promise<AdFacts> {
  const company = f.company;
  const settings = await bookingSettingsOf(ctx, company);
  const services: AdService[] = [];
  for (const { service, version } of await publishedCatalog(ctx as QueryCtx, company._id)) {
    if (service.status !== "active") continue;
    const line = service.templateId ? lineOf(service.templateId) : service.category === "residential" || service.category === "short_term_rental" || service.category === "specialty" ? "residential" : "commercial";
    if (!d.lines.includes(line)) continue;
    // One line from each area first, so a short list shows the range of the work.
    const areas = new Map<string, string[]>();
    for (const row of version.spec.included) areas.set(row.section ?? "", [...(areas.get(row.section ?? "") ?? []), row.label]);
    const scope: string[] = [];
    for (let i = 0; i < 8; i += 1) for (const list of areas.values()) if (list[i]) scope.push(list[i]);
    services.push({ name: version.spec.name, line, scope, recurring: version.spec.modifiers.recurring.enabled, kind: (service.templateId && KIND[service.templateId]) || "other" });
  }
  const pages = await ctx.db.query("bookingExperiences").withIndex("by_company_updated", (q) => q.eq("companyId", company._id)).take(100);
  const live = (line: "residential" | "commercial") => pages.find((row) => row.kind === line && row.status === "published") ?? null;
  const checks = [...new Set((await liveStandards(ctx, company._id)).flatMap((row) => row.requirements.map(customerWords)).filter((row): row is string => row !== null))];
  const to = (line: "residential" | "commercial") => { const page = live(line); return page ? publicUrl(settings.handle, page.slug) : (settings.profile.website ?? null); };
  return {
    company: settings.profile.displayName || company.name, market: f.city, lines: d.lines, services, checks, goal: d.goal ?? null, cadence: f.inputs.cadence ?? null,
    destination: { residential: to("residential"), commercial: to("commercial") },
    booksOnline: { residential: live("residential")?.draft.behavior.mode === "instant", commercial: false },
  };
}

export async function brandOf(ctx: Ctx, company: Doc<"companies">): Promise<{ company: string; color: string; accent: string; logoId: Id<"_storage"> | null }> {
  const profile = (await bookingSettingsOf(ctx, company)).profile;
  let logoId = profile.logo ?? null;
  if (!logoId) {
    const assets = await ctx.db.query("mediaAssets").withIndex("by_company_created", (q) => q.eq("companyId", company._id)).order("desc").take(300);
    logoId = assets.find((row) => row.kind === "logo" && row.archivedAt === undefined)?.storageId ?? null;
  }
  return { company: profile.displayName || company.name, color: profile.brandColor, accent: profile.accentColor, logoId };
}
export type StoredBrand = Omit<Brand, "logo"> & { logoId: Id<"_storage"> | null };

/** The style videos are made to: the operator's newest inspected reference, or Selestial's own. */
export async function currentStyle(ctx: Ctx): Promise<FilmStyle> {
  const rows = await ctx.db.query("creativeStyles").withIndex("by_version").order("desc").take(50);
  const active = rows.find((row) => row.active);
  const style = active ? ({ ...(active.style as FilmStyle), version: active.version, label: active.label } satisfies FilmStyle) : null;
  return style && !styleProblems(style).length ? style : FALLBACK_STYLE;
}

export const slotRow = (ctx: Ctx, companyId: Id<"companies">, slot: string) => ctx.db.query("launchCreatives").withIndex("by_company_slot", (q) => q.eq("companyId", companyId).eq("slot", slot)).first();

export const inputKeyOf = (concept: Concept, brand: StoredBrand, style: FilmStyle | null) => sha256(canonical({ concept, brand, style }));
const ticket = () => sha256(`${Date.now()}:${Math.random()}`).slice(0, 24);

/** Queues one slot's drawing. The same idea, brand and style that is already drawn, or being drawn, is left alone. */
export async function queueSlot(ctx: MutationCtx, companyId: Id<"companies">, input: { slot: Slot; concept: Concept; brand: StoredBrand; style: FilmStyle | null; edited?: boolean; force?: boolean }): Promise<{ row: Doc<"launchCreatives">; queued: boolean }> {
  const now = Date.now();
  const inputKey = inputKeyOf(input.concept, input.brand, input.style);
  const existing = await slotRow(ctx, companyId, input.slot);
  if (existing && !input.force && existing.inputKey === inputKey && existing.status !== "failed") return { row: existing, queued: false };
  const fields = { concept: input.concept, inputKey, styleVersion: input.style?.version ?? 0, status: "queued" as const, ticket: ticket(), attempts: 0, problem: undefined, heartbeatAt: now, updatedAt: now, ...(input.edited ? { edited: true } : {}) };
  const id = existing ? (await ctx.db.patch(existing._id, fields), existing._id) : await ctx.db.insert("launchCreatives", { companyId, slot: input.slot, ...fields, createdAt: now });
  await ctx.scheduler.runAfter(0, internal.launchCreativeRender.draw, { creativeId: id, ticket: fields.ticket });
  return { row: (await ctx.db.get(id))!, queued: true };
}

export async function publishCreative(env: Env): Promise<Outcome> {
  const { ctx, item, f, d, now } = env;
  if (!f.creativeStudio) return notOnPlan("Creative Studio isn't on your plan, so these drafts weren't made.");
  const slot = item.about.slot as Slot;
  const facts = await adFacts(ctx, f, d);
  if (!facts.services.length) return needsYou("No service is live yet, so there's nothing true to put on an ad.", "Finish your services");
  const concept = conceptsFor(facts).find((row) => row.slot === slot)!;
  const existing = await slotRow(ctx, ctx.companyId, slot);
  // What a person changed, or already has, is kept. A new brand or service offers a new one; it never swaps it.
  // One that failed is drawn again only when they ask.
  const keep = existing && ((existing.edited && existing.status !== "failed") || (existing.status === "failed" && !env.retrying) || (existing.status === "ready" && item.state === "done"));
  const { row, queued } = keep ? { row: existing, queued: false } : await queueSlot(ctx, ctx.companyId, { slot, concept: existing?.edited ? (existing.concept as Concept) : concept, edited: existing?.edited, brand: await brandOf(ctx, env.company), style: isVideo(slot) ? await currentStyle(ctx) : null });
  return creativeOutcome(ctx, row, { queued, now });
}

export async function creativeOutcome(ctx: Ctx, row: Doc<"launchCreatives">, input: { queued: boolean; now: number }): Promise<Outcome> {
  const concept = row.concept as Concept;
  const video = isVideo(row.slot as Slot);
  const links = [{ label: "Open in Creative Studio", href: "/app/agents/marketing/content-creative" }];
  const ref = { table: "launchCreatives", id: row._id };
  if (row.status === "ready" && row.assetId) {
    const asset = await ctx.db.get(row.assetId);
    if (!asset || asset.archivedAt !== undefined) return { state: "needs_you", words: "You archived this one in Creative Studio.", ref, links, blocker: { words: "It's archived.", who: "owner", action: { label: "Open Creative Studio", href: "/app/agents/marketing/content-creative" } } };
    const file = row.file!;
    return { state: "done", words: `${concept.name}. A private draft, for you to review.`, ref, links, how: "created", facts: [{ label: "Idea", value: concept.hook }, { label: "File", value: video ? `${file.width} by ${file.height}, ${Math.round(file.seconds ?? 0)} seconds, silent with captions` : `${file.width} by ${file.height}` }, ...(video ? [{ label: "Style", value: row.styleVersion ? `Reference style ${row.styleVersion}` : "Selestial's own style" }] : [])], undo: [{ how: "made", table: "launchCreatives", id: row._id }], log: { what: "created", words: `${concept.name} is ready.` } };
  }
  if (row.status === "failed") return { state: "failed", words: row.problem ?? "This one couldn't be drawn.", ref, links, log: { what: "failed", words: `${concept.name}: ${row.problem ?? "it couldn't be drawn."}` } };
  return { state: "working", words: video ? "Drawing the video." : "Drawing.", ref, links, watch: { kind: "creative", id: row._id, until: input.now + 60 * 60_000 }, againMs: 3 * 60_000 };
}
