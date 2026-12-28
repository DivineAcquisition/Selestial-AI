/**
 * Ad creative sets, read against the company's records as they are now (docs/marketing/11-ad-creative-sets.md). Every screen,
 * every job, the approval, the export and Launch ads ask the same functions here whether an ad may be made or used, so
 * none of them can say yes to what another refuses. Nothing here reaches an ad platform, a generator or a budget.
 */
import type { Doc, Id } from "../../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../../_generated/server";
import { lineageOf, type Lineage } from "../../ai/lineage";
import { userError } from "../../errors";
import { fileUrl } from "../../files/intake";
import { hashToken } from "../../recruiter/secrets";
import { publishedCatalog } from "../../services/store";
import { startingCents } from "../../services/engine";
import { GOAL_FOR } from "../brief";
import { workWords } from "../compose";
import { fingerprintOf } from "../instructions";
import { pageFor } from "../launches";
import { kindsFromServices, setupOf } from "../records";
import type { ServiceKind } from "../spec";
import { countsOf, launchable, MOST_ADS, PRESETS, PRESET_SPECS, presetForService, SIZE_SPECS, sizesOf, SUBSTITUTE, treatmentOf, type MixRow, type Need, type PresetKey, type Size } from "./catalog";
import { assetsIn, draftContent, missingOf, stageOf, videoSeconds, wordProblems, type Content, type Problem, type Quote, type SetBrief, type SetFacts } from "./content";

type Ctx = QueryCtx | MutationCtx;
export type CreativeSet = Doc<"marketingCreativeSets">;
export type Item = Doc<"marketingCreativeItems">;
export type Revision = Doc<"marketingCreativeRevisions">;
export type Render = Doc<"marketingCreativeRenders">;
export type Acting = MutationCtx & { company: Doc<"companies">; companyId: Id<"companies">; member: Doc<"members"> };

export const STUDIO_PATH = "/app/agents/marketing/content-creative";
export const setPath = (id: string, step?: string) => `${STUDIO_PATH}?view=sets&set=${id}${step ? `&step=${step}` : ""}`;
/** A file still being made after this long was left: a closed tab, a phone that slept. It can be started again. */
export const RENDER_LEASE_MS = 20 * 60_000;

export async function ownedSet(ctx: Ctx & { companyId: Id<"companies"> }, setId: Id<"marketingCreativeSets">): Promise<CreativeSet> {
  const row = await ctx.db.get(setId);
  if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
  return row;
}
export const itemsOf = async (ctx: Ctx, set: Pick<CreativeSet, "_id" | "companyId">): Promise<Item[]> => (await ctx.db.query("marketingCreativeItems").withIndex("by_set", (q) => q.eq("companyId", set.companyId).eq("setId", set._id)).take(200)).filter((i) => i.removedAt === undefined);
export async function revisionOf(ctx: Ctx, item: Pick<Item, "_id" | "companyId">, id: Id<"marketingCreativeRevisions"> | undefined): Promise<Revision | null> {
  const row = id ? await ctx.db.get(id) : null;
  return row && row.companyId === item.companyId && row.itemId === item._id ? row : null;
}
export const today = (company: Doc<"companies">, at = Date.now()) => new Intl.DateTimeFormat("en-CA", { timeZone: company.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(at));

// ── What the company's records give ──────────────────────────────────────────────────────────────

export const quoteOf = (row: Doc<"marketingQuotes">): Quote => ({ id: row._id, text: row.text, author: row.author, source: row.source, rating: row.rating ?? null });
export const quotesOf = async (ctx: Ctx, companyId: Id<"companies">): Promise<Doc<"marketingQuotes">[]> => (await ctx.db.query("marketingQuotes").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(100)).filter((q) => q.revokedAt === undefined);

export type ServiceRow = { key: string; name: string; category: string; summary: string; fromCents: number | null; included: string[]; sections: { name: string; items: string[] }[] };
export async function serviceRows(ctx: Ctx, companyId: Id<"companies">): Promise<ServiceRow[]> {
  return (await publishedCatalog(ctx, companyId)).map(({ service, version }) => {
    const sections = new Map<string, string[]>();
    for (const row of version.spec.included) sections.set(row.section || "Every visit", [...(sections.get(row.section || "Every visit") ?? []), row.label]);
    return { key: service.key, name: version.spec.name, category: service.category, summary: version.spec.summary, fromCents: startingCents(version.spec), included: version.spec.included.map((i) => i.label), sections: [...sections].map(([name, items]) => ({ name, items })) };
  });
}

/** Footage and photos that could be used now, counted from the newest of the library. */
export async function evidenceOf(ctx: Ctx, companyId: Id<"companies">) {
  const rows = (await ctx.db.query("mediaAssets").withIndex("by_company_created", (q) => q.eq("companyId", companyId)).order("desc").take(200)).filter((a) => a.archivedAt === undefined && a.creative === undefined && a.adApproval?.state !== "not_for_ads");
  const may = rows.filter((a) => a.origin !== "original" || a.marketingPermission !== undefined);
  const photos = may.filter((a) => a.kind === "image");
  const real = photos.filter((a) => a.origin === "original");
  const perJob = new Map<string, number>();
  for (const a of real) if (a.jobId) perJob.set(a.jobId, (perJob.get(a.jobId) ?? 0) + 1);
  const quotes = (await quotesOf(ctx, companyId)).length;
  return { photos: photos.length, realPhotos: real.length, pairs: real.filter((a) => !a.jobId).length >= 2 || [...perJob.values()].some((n) => n >= 2), clips: may.filter((a) => a.kind === "video" && a.origin === "original").length, presenters: may.filter((a) => a.kind === "video" && a.origin === "generated").length, quotes };
}
export type Evidence = Awaited<ReturnType<typeof evidenceOf>>;
/** Whether the company has anything that could fill this need today, and the exact next step when it hasn't. */
export function availability(need: Need, e: Evidence): { ok: boolean; next: string | null } {
  switch (need) {
    case "none":
      return { ok: true, next: null };
    case "photo":
      return e.photos ? { ok: true, next: null } : { ok: false, next: "Add one photo you may use in ads." };
    case "team":
      return e.realPhotos ? { ok: true, next: null } : { ok: false, next: "Add a photo of someone on your team who agreed to be in ads." };
    case "pair":
      return e.pairs ? { ok: true, next: null } : { ok: false, next: "Add two photos of the same room from one job." };
    case "clip":
      return e.clips ? { ok: true, next: null } : { ok: false, next: "Record or upload one clip. You get a script first." };
    case "presenter":
      return e.presenters ? { ok: true, next: null } : { ok: false, next: "Make the presenter clip in another tool, then bring it in." };
    case "quote":
      return e.quotes ? { ok: true, next: null } : { ok: false, next: "Save one review you may reuse." };
  }
}

export async function factsOf(ctx: Ctx, company: Doc<"companies">, brief: Pick<SetBrief, "serviceKey" | "serviceKind">, evidence?: Evidence): Promise<SetFacts> {
  const [services, setup, quotes] = await Promise.all([serviceRows(ctx, company._id), setupOf(ctx, company._id), quotesOf(ctx, company._id)]);
  const service = services.find((s) => s.key === brief.serviceKey) ?? null;
  return { company: company.name, service: service ? { name: service.name, summary: service.summary, fromCents: service.fromCents, included: service.included, sections: service.sections, category: service.category } : null, kind: brief.serviceKind, claims: setup?.claims ?? [], quotes: quotes.map(quoteOf), hasClips: (evidence ?? (await evidenceOf(ctx, company._id))).clips > 0 };
}

/** The company's own colors, name and logo, as its public pages use them. */
export async function brandOf(ctx: Ctx, company: Doc<"companies">) {
  const row = await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", company._id)).first();
  const color = (value: string | undefined, fallback: string) => (value && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback);
  return { name: row?.profile.displayName || company.name, main: color(row?.profile.brandColor, "#4b2bbf"), accent: color(row?.profile.accentColor, "#c9b5ff") };
}

/** A brief from what is on record: the launch it was started from, else the company's own service, area and page. */
export async function briefFor(ctx: Ctx & { company: Doc<"companies"> }, input: { launch?: Doc<"marketingLaunches"> | null; serviceKey?: string | null; message?: string }): Promise<SetBrief> {
  const { company } = ctx;
  const [services, setup] = await Promise.all([serviceRows(ctx, company._id), setupOf(ctx, company._id)]);
  const launch = input.launch ?? null;
  const wanted = input.serviceKey ?? launch?.brief.serviceKeys[0] ?? setup?.focusServiceKeys[0] ?? null;
  const service = services.find((s) => s.key === wanted) ?? (wanted ? null : services[0]) ?? null;
  const own = service ? kindsFromServices([{ ...service }]) : [];
  const kind: ServiceKind | null = launch && (!input.serviceKey || launch.brief.serviceKeys.includes(input.serviceKey)) ? launch.brief.serviceKind : service ? kindOfService(service, own) : (setup?.serviceKinds[0] ?? null);
  const page = kind ? await pageFor(ctx, company._id, kind) : null;
  const where = launch?.brief.place ?? setup?.cities[0] ?? "";
  const destination: SetBrief["destination"] = launch?.brief.destination.url ? launch.brief.destination : page ? { kind: "booking_page", ...page } : setup?.website ? { kind: "website", url: setup.website, label: "Your website" } : { kind: "none", url: "", label: "Not chosen" };
  // An offer comes only from the launch it was written for: never from an earlier set or a preset.
  let offer: SetBrief["offer"] = { text: "", terms: "" };
  for (const { campaignId } of launch?.channels ?? []) {
    const campaign = await ctx.db.get(campaignId);
    const version = campaign?.currentVersionId ? await ctx.db.get(campaign.currentVersionId) : null;
    const o = version?.companyId === company._id ? version.stages.offer : null;
    if (o?.kind && o.kind !== "none" && o.kind !== "fast_quote" && o.headline) offer = { text: o.headline, terms: o.terms, ...(o.expiresOn ? { endsOn: o.expiresOn } : {}) };
  }
  return {
    goal: launch?.brief.goal ?? (kind ? GOAL_FOR[kind] : "more_bookings"),
    serviceKind: kind,
    serviceKey: service?.key ?? null,
    place: where,
    audience: kind ? `People near ${where || "you"} who need ${workWords(kind)}.` : "",
    offer,
    ...(launch ? { startOn: launch.brief.startOn, endOn: launch.brief.endOn } : {}),
    tone: setup?.voice ?? "",
    message: input.message ?? "",
    destination,
  };
}
function kindOfService(service: ServiceRow, kinds: ServiceKind[]): ServiceKind | null {
  const preset = presetForService(service, null);
  const byPreset: Partial<Record<PresetKey, ServiceKind>> = { move_out: "move_in_out", deep_clean: "residential_one_time", recurring: "residential_recurring", rentals: "short_term_rental", office: /office/i.test(service.name) ? "office" : "commercial" };
  return (preset ? byPreset[preset] : undefined) ?? kinds[0] ?? null;
}
/** What the brief can't do without. Everything else has an honest default. */
export function briefAsks(brief: SetBrief, company: Doc<"companies">): { field: "service" | "destination" | "place" | "offer"; words: string }[] {
  const out: ReturnType<typeof briefAsks> = [];
  if (!brief.serviceKey) out.push({ field: "service", words: "Choose the service these ads are for." });
  if (brief.destination.kind === "none" || (brief.destination.kind !== "instant_form" && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(brief.destination.url))) out.push({ field: "destination", words: "Say where people go when they press the button." });
  if (!brief.place.trim()) out.push({ field: "place", words: "Say where you work, so the ads can name it." });
  if (brief.offer.text && brief.offer.endsOn && brief.offer.endsOn < today(company)) out.push({ field: "offer", words: `The offer ended on ${brief.offer.endsOn}. Change it or remove it.` });
  return out;
}

// ── One ad, as it stands ─────────────────────────────────────────────────────────────────────────

type Used = { asset: Doc<"mediaAssets">; chain: Lineage };
/** Every file an ad uses, followed to its sources now. Each reason it can't be used is said; none is passed over. */
export async function usedIn(ctx: Ctx, companyId: Id<"companies">, content: Content): Promise<{ used: Map<string, Used>; problems: string[] }> {
  const used = new Map<string, Used>();
  const problems: string[] = [];
  for (const raw of assetsIn(content)) {
    const id = ctx.db.normalizeId("mediaAssets", raw);
    const asset = id ? await ctx.db.get(id) : null;
    if (!asset || asset.companyId !== companyId) {
      problems.push("A file this ad uses is no longer in Creative Studio. Choose another.");
      continue;
    }
    const chain = await lineageOf(ctx, asset, { strict: true });
    problems.push(...chain.problems);
    used.set(raw, { asset, chain });
  }
  return { used, problems: [...new Set(problems)] };
}

/** A before and an after are one job, one room and in that order, or they aren't shown as that. */
export async function pairProblem(ctx: Ctx, content: Content, used: Map<string, Used>): Promise<string | null> {
  const [before, after] = [content.photoId, content.afterId].map((id) => (id ? used.get(id) : undefined));
  if (!before || !after) return null;
  if (before.asset._id === after.asset._id) return "The before and the after are the same photo. Choose two.";
  for (const { asset, chain } of [before, after]) {
    if (chain.generated) return `"${asset.label}" was made with AI. A before and after shows only real work.`;
    if (asset.origin !== "original" || asset.kind !== "image") return `"${asset.label}" isn't an original photo. A before and after uses the photos as they were taken.`;
  }
  if (before.asset.jobId && after.asset.jobId && before.asset.jobId !== after.asset.jobId) return "These photos are from two different jobs. Choose a before and an after from the same one.";
  const kinds = [];
  for (const { asset } of [before, after]) kinds.push(asset.evidenceId ? ((await ctx.db.get(asset.evidenceId))?.kind ?? null) : null);
  if (kinds[0] === "after" || kinds[1] === "before") return "These look swapped: the crew recorded the first as the after, or the second as the before.";
  return null;
}

export const plannedSizes = (set: Pick<CreativeSet, "sizes">, item: Pick<Item, "style" | "treatment">, content: Content | null, nearest?: Size): Size[] => (content?.finished && nearest ? [nearest] : sizesOf(treatmentOf(item.style, item.treatment).output, set.sizes));
export function finishedSize(content: Content): Size {
  const { width, height } = content.finished!;
  const ratio = width / height;
  return (Object.keys(SIZE_SPECS) as Size[]).sort((a, b) => Math.abs(SIZE_SPECS[a].width / SIZE_SPECS[a].height - ratio) - Math.abs(SIZE_SPECS[b].width / SIZE_SPECS[b].height - ratio))[0];
}

export const rendersOf = async (ctx: Ctx, item: Pick<Item, "_id" | "companyId">, revisionId: Id<"marketingCreativeRevisions">): Promise<Render[]> => ctx.db.query("marketingCreativeRenders").withIndex("by_item", (q) => q.eq("companyId", item.companyId).eq("itemId", item._id).eq("revisionId", revisionId)).take(20);

/** What an approval is bound to: these words, these files, this offer, service and destination. Any of them changed is a new decision. */
export async function approvalKey(set: Pick<CreativeSet, "brief">, revisionId: string, assetIds: readonly string[]): Promise<string> {
  const { offer, destination, serviceKey } = set.brief;
  return hashToken(fingerprintOf({ revisionId, files: [...assetIds].sort(), offer, destination, serviceKey }));
}

export type LaunchStanding = "ready" | "export_only" | "needs_approval" | "needs_footage" | "needs_work" | "not_made";
const STANDING_WORDS: Record<LaunchStanding, string> = { ready: "Ready for launch", export_only: "Export only", needs_approval: "Needs approval", needs_footage: "Needs footage", needs_work: "Needs a fix", not_made: "Not made yet" };

/** Everything known about one ad now. `may` answers what can be done with it; the reasons say why not. */
export async function standingOf(ctx: Ctx, input: { company: Doc<"companies">; set: CreativeSet; item: Item; facts: SetFacts }) {
  const { company, set, item, facts } = input;
  const spec = treatmentOf(item.style, item.treatment);
  const revision = await revisionOf(ctx, item, item.revisionId);
  const content = revision?.content ?? null;
  const missing = missingOf(item.style, item.treatment, content);
  const { used, problems: rights } = content ? await usedIn(ctx, item.companyId, content) : { used: new Map<string, Used>(), problems: [] };
  const problems: Problem[] = rights.map((words) => ({ words }));
  let quote: Quote | null = null;
  if (content?.quoteId) {
    const id = ctx.db.normalizeId("marketingQuotes", content.quoteId);
    const row = id ? await ctx.db.get(id) : null;
    if (!row || row.companyId !== item.companyId || row.revokedAt !== undefined) problems.push({ words: "That review may no longer be reused. Choose another.", ask: "quote" });
    else quote = quoteOf(row);
  }
  const generated = [...used.values()].some((u) => u.chain.generated);
  const real = [...used.values()].some((u) => u.chain.real);
  if (content) {
    if (item.style === "before_after") {
      const wrong = await pairProblem(ctx, content, used);
      if (wrong) problems.push({ words: wrong });
    }
    for (const s of content.scenes) {
      const u = s.assetId ? used.get(s.assetId) : undefined;
      if (u && s.kind === "work" && u.chain.generated) problems.push({ words: `"${u.asset.label}" was made with AI. Cleaning clips show only real work.` });
      if (u && s.kind === "person" && item.treatment !== "ai_presenter" && u.chain.generated) problems.push({ words: `"${u.asset.label}" is an AI presenter. Choose "AI presenter, labelled" for this ad, so it says so.` });
      if (u && (s.kind === "person" || s.kind === "work") && u.asset.kind !== "video") problems.push({ words: `"${u.asset.label}" isn't a video.` });
    }
    if (item.style === "meet_team" && content.photoId && used.get(content.photoId)?.chain.generated) problems.push({ words: "Someone on your team has to be a real person in a real photo." });
    problems.push(...wordProblems({ style: item.style, treatment: item.treatment, content, brief: set.brief, facts, quote, generated, realPhotos: missing === "pair" ? undefined : real, today: today(company) }));
    const seconds = spec.output === "video" && !content.finished ? videoSeconds(content.scenes) : null;
    if (seconds !== null && (seconds < 3 || seconds > 60)) problems.push({ words: `It is ${Math.round(seconds)} seconds. Keep it between 3 and 60.`, ask: "words" });
  }
  const sizes = plannedSizes(set, item, content, content?.finished ? finishedSize(content) : undefined);
  const made = revision ? await rendersOf(ctx, item, revision._id) : [];
  const files = sizes.map((size) => ({ size, render: made.find((r) => r.size === size) ?? null }));
  const ready = files.filter((f) => f.render?.state === "ready");
  const allMade = files.length > 0 && ready.length === files.length;
  const assetIds = ready.flatMap((f) => [...f.render!.assetIds]);
  const approved = Boolean(revision && item.approval && item.approval.revisionId === revision._id && allMade && problems.length === 0 && item.approval.key === (await approvalKey(set, revision._id, assetIds)));
  const direct = approved ? ready.filter((f) => launchable(spec.output, f.size).ok) : [];
  const footage = missing === "clip" || missing === "presenter" || missing === "pair" || missing === "photo" || missing === "team" || missing === "quote";
  const standing: LaunchStanding = footage ? "needs_footage" : problems.length ? "needs_work" : !allMade ? "not_made" : !approved ? "needs_approval" : direct.length ? "ready" : "export_only";
  return { spec, revision, content, missing, used, problems: [...new Map(problems.map((p) => [p.words, p])).values()], quote, generated, real, sizes, files, allMade, assetIds, approved, direct, standing, standingWords: standing === "needs_footage" && missing !== "clip" && missing !== "presenter" ? (missing === "quote" ? "Needs a review" : "Needs a photo") : STANDING_WORDS[standing], stage: stageOf(spec.output, content, missing, allMade) };
}
export type Standing = Awaited<ReturnType<typeof standingOf>>;

/** Words said on the finished ad itself, wherever something a model made is in it. */
export const disclosureOf = (item: Pick<Item, "treatment">, s: Pick<Standing, "generated">): string | null => (!s.generated ? null : item.treatment === "ai_presenter" ? "AI presenter" : "AI-generated image");

export const countRows = (rows: readonly { item: Pick<Item, "style" | "treatment">; content: Content | null; sizes: readonly Size[]; missing: Need }[]) =>
  countsOf(rows.map((r) => ({ output: r.content?.finished ? (treatmentOf(r.item.style, r.item.treatment).output === "video" ? "video" : "image") : treatmentOf(r.item.style, r.item.treatment).output, cards: r.content?.cards.length || 5, sizes: r.sizes.length, missing: r.missing })));

// ── Writing ──────────────────────────────────────────────────────────────────────────────────────

/** A new version of one ad. The one before it is never changed, and no other ad is touched. */
export async function writeRevision(ctx: MutationCtx, item: Item, input: { content: Content; origin: Revision["origin"]; note: string; by?: Id<"members"> }): Promise<Id<"marketingCreativeRevisions">> {
  const last = await ctx.db.query("marketingCreativeRevisions").withIndex("by_item_number", (q) => q.eq("companyId", item.companyId).eq("itemId", item._id)).order("desc").first();
  const now = Date.now();
  const id = await ctx.db.insert("marketingCreativeRevisions", { companyId: item.companyId, setId: item.setId, itemId: item._id, number: (last?.number ?? 0) + 1, style: item.style, treatment: item.treatment, content: input.content, origin: input.origin, note: input.note.slice(0, 200), ...(input.by ? { by: input.by } : {}), createdAt: now });
  await ctx.db.patch(item._id, { revisionId: id, updatedAt: now });
  return id;
}

export async function addItems(ctx: MutationCtx, set: CreativeSet, mix: readonly MixRow[]): Promise<Id<"marketingCreativeItems">[]> {
  const items = await itemsOf(ctx, set);
  if (items.length + mix.length > MOST_ADS) throw userError(`A set holds up to ${MOST_ADS} ads. Take one out first, or start another set.`, "limit");
  const now = Date.now();
  let position = Math.max(-1, ...items.map((i) => i.position)) + 1;
  const out: Id<"marketingCreativeItems">[] = [];
  for (const row of mix) out.push(await ctx.db.insert("marketingCreativeItems", { companyId: set.companyId, setId: set._id, position: position++, style: row.style, treatment: treatmentOf(row.style, row.treatment).id, locked: false, createdAt: now, updatedAt: now }));
  return out;
}

/** First words for every ad that has none yet, each with its own opening. */
export async function draftMissing(ctx: Acting, set: CreativeSet): Promise<number> {
  const facts = await factsOf(ctx, ctx.company, set.brief);
  const items = await itemsOf(ctx, set);
  const used: string[] = [];
  for (const item of items) {
    const hook = (await revisionOf(ctx, item, item.revisionId))?.content.hook;
    if (hook) used.push(hook);
  }
  let made = 0;
  for (const item of items) {
    if (item.revisionId) continue;
    const content = draftContent({ style: item.style, treatment: item.treatment, brief: set.brief, facts, used });
    used.push(content.hook);
    await writeRevision(ctx, item, { content, origin: "draft", note: "First draft, from your own records." });
    made += 1;
  }
  return made;
}

// ── Starting mixes for this company ──────────────────────────────────────────────────────────────

export function presetRows(services: readonly ServiceRow[], evidence: Evidence, kind: ServiceKind | null, launchService: string | null) {
  const wanted = services.find((s) => s.key === launchService) ?? null;
  const fits = new Map<PresetKey, string>();
  for (const s of wanted ? [wanted, ...services.filter((x) => x !== wanted)] : services) {
    const key = presetForService(s, null);
    if (key && !fits.has(key)) fits.set(key, s.name);
  }
  const first = wanted ? presetForService(wanted, null) : kind && services.length ? presetForService(null, kind) : null;
  const nothing = !evidence.photos && !evidence.clips;
  return PRESETS.map((key) => {
    const spec = PRESET_SPECS[key];
    const rows = spec.mix.map((m) => ({ ...m, ...availability(treatmentOf(m.style, m.treatment).need, evidence), need: treatmentOf(m.style, m.treatment).need }));
    const swapped = rows.map((r) => (r.ok ? { style: r.style, treatment: r.treatment } : (SUBSTITUTE[r.need] ?? { style: r.style, treatment: r.treatment })));
    const missing = rows.filter((r) => !r.ok);
    const service = fits.get(key) ?? null;
    return {
      key,
      name: spec.name,
      mix: spec.mix.map((m) => ({ style: m.style, treatment: m.treatment })),
      message: spec.message,
      destination: spec.destination,
      why: service ? `For ${service}. ${spec.why}` : spec.why,
      service,
      serviceKey: services.find((s) => s.name === service)?.key ?? null,
      recommended: key === first || (nothing && key === "no_footage"),
      missing: missing.map((r) => ({ style: r.style, treatment: r.treatment, next: r.next! })),
      /** The same number of ads, with what can't be made yet swapped for what can. Offered, never applied on its own. */
      substitute: missing.length ? swapped : null,
    };
  }).sort((a, b) => Number(b.recommended) - Number(a.recommended) || Number(b.service !== null) - Number(a.service !== null));
}

// ── In a launch ──────────────────────────────────────────────────────────────────────────────────

/**
 * Whether the exact version and file picked for a launch may still run, read now: it is asked when it is picked, when the
 * plan is approved, and again right before Meta is told anything. A newer version of the ad doesn't change this one.
 */
export async function pickProblem(ctx: Ctx, company: Doc<"companies">, brief: Pick<Doc<"marketingLaunches">["brief"], "creative" | "destination" | "endOn">, channel: string): Promise<string | null> {
  const pick = brief.creative?.pick;
  if (!pick || !channel.startsWith("meta")) return null;
  const [set, item, revision, asset] = await Promise.all([ctx.db.get(brief.creative!.setId), ctx.db.get(pick.itemId), ctx.db.get(pick.revisionId), ctx.db.get(pick.assetId)]);
  if (!set || set.companyId !== company._id || !item || item.setId !== set._id || !revision || revision.itemId !== item._id || !asset || asset.companyId !== company._id) return "The ad picked from your creative set is gone. Pick another.";
  if (asset.archivedAt !== undefined || asset.adApproval?.state !== "approved") return `"${asset.label}" is no longer approved for ads. Approve it in the creative set, or pick another.`;
  const chain = await lineageOf(ctx, asset, { strict: true });
  if (!chain.permitted) return `${chain.problems[0]} The ad made from it can't run.`;
  const { content } = revision;
  if (content.quoteId) {
    const id = ctx.db.normalizeId("marketingQuotes", content.quoteId);
    const quote = id ? await ctx.db.get(id) : null;
    if (!quote || quote.companyId !== company._id || quote.revokedAt !== undefined) return "The review in this ad may no longer be reused. Pick another ad.";
  }
  if (!launchable(treatmentOf(revision.style, revision.treatment).output, pick.size).ok) return "That ad can't be launched from Selestial. Pick a single picture.";
  // Its words were approved for one place people go. Sent somewhere else, they are a different ad.
  const { destination, offer } = set.brief;
  if (channel === "meta_lead_form" ? destination.kind !== "instant_form" : destination.url !== brief.destination.url) return `This ad was approved for people going to ${destination.label}, and this launch sends them ${channel === "meta_lead_form" ? "to a Meta form" : `to ${brief.destination.label}`}. Make the two match, then approve the ad again.`;
  if (offer.text && offer.endsOn && offer.endsOn < brief.endOn && `${content.hook} ${content.line} ${content.primaryText} ${content.headline}`.toLowerCase().includes(offer.text.toLowerCase())) return `Its offer ends on ${offer.endsOn}, before these ads do. Change the dates, or pick another ad.`;
  return null;
}

/** The set's ads as a launch shows them: which one could run, which are for download, and what the others wait for. */
export async function launchRows(ctx: Ctx, company: Doc<"companies">, set: CreativeSet) {
  const facts = await factsOf(ctx, company, set.brief);
  const rows = [];
  for (const item of await itemsOf(ctx, set)) {
    const s = await standingOf(ctx, { company, set, item, facts });
    const first = s.files.find((f) => f.render?.state === "ready")?.render ?? null;
    const cover = first ? await ctx.db.get(first.posterId ?? first.assetIds[0]) : null;
    rows.push({
      itemId: item._id,
      revisionId: s.revision?._id ?? null,
      number: s.revision?.number ?? null,
      style: item.style,
      output: s.spec.output,
      hook: s.content?.hook ?? "",
      headline: s.content?.headline ?? "",
      text: s.content?.primaryText ?? "",
      standing: s.standing,
      standingWords: s.standingWords,
      why: s.standing === "export_only" ? ((f) => (f.ok ? null : f.why))(launchable(s.spec.output, s.sizes[0])) : (s.problems[0]?.words ?? null),
      disclosure: disclosureOf(item, s),
      cover: cover && cover.companyId === company._id && cover.kind !== "video" ? await fileUrl(ctx, cover.storageId) : null,
      sizes: s.direct.map((f) => ({ size: f.size, label: SIZE_SPECS[f.size].label, assetId: f.render!.assetIds[0] })),
    });
  }
  return rows;
}

