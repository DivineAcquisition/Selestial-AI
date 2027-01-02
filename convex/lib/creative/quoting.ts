/**
 * What it takes to make one ad now, and what it costs in credits. Every price, step and problem is worked out here from
 * the records, on the server, when a set is priced and again when it is approved. Nothing a browser sends is a price.
 *
 * A finished ad is priced once, at its format's published rate. The clips, pictures and voice inside it are steps with a
 * cost to Selestial and no price of their own. A picture two ads share is made once and counted in the first of them.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { narrationVoice } from "../ai/elevenlabs";
import { featureOn, settingFor } from "../ai/media";
import { REGISTRY, resolve, type Capability } from "../ai/registry";
import { pricing } from "../billing/access";
import type { Task, Variant } from "../billing/rateCards";
import { stableHash } from "../chat/fields";
import { SPEECH_CHARACTER_MICROS } from "../economics/creativePricing";
import { adCeilingMicros } from "../economics/creativeCeilings";
import { claimProblemsIn } from "../marketing/claims";
import { setupOf } from "../marketing/records";
import { plannedSeconds, shotAsset } from "./manifest";
import { rightsOf, adProblem } from "./rights";
import type { QuoteLine, QuoteStep } from "./schema";
import { CLIP_SECONDS, fakeProof, FORMAT_WORDS, isVideoFormat, LIMITS, narrationSeconds, privateDetail, type Format, type ItemContent, type Ratio } from "./spec";

type Ctx = QueryCtx | MutationCtx;
type Problem = QuoteLine["problems"][number];
export type Item = Doc<"creativeItems">;

const FORMAT_TASK: Record<Format, Task> = { static: "static_ad", carousel: "carousel_ad", before_after: "before_after_ad", animated: "animated_ad", narrated: "narrated_ad", presenter: "presenter_ad", cinematic: "cinematic_ad" };

/** The settings every ad in a set is checked against, read once. */
export type Bench = { company: Doc<"companies">; claims: Doc<"marketingSetups">["claims"]; maxDollarOffCents: number | null; maxPercentOff: number | null; ready: Record<Capability, { ok: true } | { ok: false; words: string }>; studio: { images: boolean; clips: boolean } };

export async function bench(ctx: Ctx, company: Doc<"companies">): Promise<Bench> {
  const setup = await setupOf(ctx, company._id);
  const ready = {} as Bench["ready"];
  for (const capability of ["image_generate", "video_generate", "image_premium", "video_premium", "speech", "ad_render"] as const) {
    const answer = resolve(capability, await settingFor(ctx, capability));
    ready[capability] = answer.ready ? { ok: true } : { ok: false, words: answer.words };
  }
  if (ready.speech.ok && !narrationVoice()) ready.speech = { ok: false, words: "Narration isn’t set up yet." };
  return { company, claims: setup?.claims ?? [], maxDollarOffCents: setup?.maxDollarOffCents ?? null, maxPercentOff: setup?.maxPercentOff ?? null, ready, studio: { images: featureOn(company, "image_generate"), clips: featureOn(company, "video_generate") } };
}

/** An offer over what the company allows, or null. */
export function offerProblem(offer: string, limits: { maxDollarOffCents: number | null; maxPercentOff: number | null }): string | null {
  const percent = /(\d+(?:\.\d+)?)\s*(?:%|percent)/i.exec(offer);
  const dollars = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)\s*(?:off|discount)/i.exec(offer);
  if (percent && limits.maxPercentOff !== null && Number(percent[1]) > limits.maxPercentOff) return `This offer is over the ${limits.maxPercentOff}% limit set in Marketing's Playbook.`;
  if (dollars && limits.maxDollarOffCents !== null && Math.round(Number(dollars[1].replace(/,/g, "")) * 100) > limits.maxDollarOffCents) return `This offer is over the $${limits.maxDollarOffCents / 100} limit set in Marketing's Playbook.`;
  return null;
}

const SOUL_SHAPE: Record<Ratio, "1:1" | "3:4" | "9:16"> = { "1:1": "1:1", "4:5": "3:4", "9:16": "9:16" };
const imageStep = (shot: string, prompt: string, ratio: Ratio, premium: boolean): QuoteStep => {
  const capability: Capability = premium ? "image_premium" : "image_generate";
  const model = REGISTRY[capability].primary;
  const params = premium ? { aspectRatio: SOUL_SHAPE[ratio], resolution: "1080p" } : { size: ratio === "1:1" ? "1024x1024" : "1024x1536", quality: "high", n: 1, fast: false };
  return { key: `image:${stableHash([capability, prompt, params])}`, shot, kind: "image_generate", capability, provider: model.provider, model: model.model, prompt, params: JSON.stringify(params), after: [], images: 1, videos: 0, estimateMicros: null, regularMicros: null, estimateLabel: "UNKNOWN" };
};

/** The paid steps an ad still needs. A shot or a voice already made from the same words is used again. */
export function stepsFor(item: Pick<Item, "format" | "content" | "voice">): QuoteStep[] {
  const { content, format } = item;
  const premium = content.tier === "premium";
  const ratio = content.ratios[0];
  const out: QuoteStep[] = [];
  for (const shot of content.shots) {
    if (shotAsset(shot)) continue;
    if (shot.source.kind === "image") out.push(imageStep(shot.key, shot.source.prompt, ratio, premium));
    if (shot.source.kind === "clip") {
      const capability: Capability = premium ? "video_premium" : "video_generate";
      const model = REGISTRY[capability].primary;
      const params = { aspectRatio: "9:16", durationSeconds: CLIP_SECONDS };
      // The premium clip moves a first frame, so that picture is made first.
      const frame = premium ? { ...imageStep(`${shot.key}:frame`, shot.source.prompt, "9:16", true) } : null;
      if (frame) out.push(frame);
      const perSecond = model.rates.perVideoSecond ?? null;
      const regular = perSecond === null ? null : Math.round(perSecond * 1e6) * CLIP_SECONDS;
      out.push({ key: `clip:${stableHash([capability, shot.source.prompt, params])}`, shot: shot.key, kind: "video_generate", capability, provider: model.provider, model: model.model, prompt: shot.source.prompt, params: JSON.stringify(params), after: frame ? [frame.key] : [], images: 0, videos: 1, estimateMicros: null, regularMicros: regular, estimateLabel: "UNKNOWN" });
    }
  }
  const script = content.narration.trim();
  if (format === "narrated" && script && item.voice?.script !== script) {
    const model = REGISTRY.speech.primary;
    const cost = script.length * SPEECH_CHARACTER_MICROS;
    out.push({ key: `voice:${stableHash([model.model, script])}`, shot: "voice", kind: "speech_generate", capability: "speech", provider: model.provider, model: model.model, prompt: script, params: "{}", after: [], images: 0, videos: 0, estimateMicros: cost, regularMicros: cost, estimateLabel: "ESTIMATED" });
  }
  // The same picture asked for twice in one ad is one step.
  return out.filter((step, index) => out.findIndex((other) => other.key === step.key) === index);
}

const words = (text: string, fix: Problem["fix"]): Problem => ({ words: text, fix });

/** Everything that stops an ad from being made, in the order a person would fix it. */
async function problemsOf(ctx: Ctx, at: Bench, item: Item, steps: QuoteStep[]): Promise<{ problems: Problem[]; rights: string; reuses: number }> {
  const { content, format } = item;
  const out: Problem[] = [];
  const marks: string[] = [];
  let reuses = 0;
  let generated = steps.length > 0;
  let real = false;
  const shown: Doc<"mediaAssets">[] = [];
  for (const shot of content.shots) {
    if (shot.source.kind === "upload") {
      out.push(words(`${shot.source.needs} is missing.`, "upload"));
      continue;
    }
    if (shot.source.kind === "image" || shot.source.kind === "clip") {
      const wrong = !shot.source.prompt.trim() ? "Describe the picture to make." : (privateDetail(shot.source.prompt) ?? fakeProof(shot.source.prompt));
      if (wrong) out.push(words(wrong, "edit"));
    }
    const assetId = shotAsset(shot);
    if (!assetId) continue;
    const id = ctx.db.normalizeId("mediaAssets", assetId);
    const asset = id ? await ctx.db.get(id) : null;
    const problem = await adProblem(ctx, asset, item.companyId);
    if (problem) out.push(words(problem, /permission/.test(problem) ? "permission" : "edit"));
    if (!asset || asset.companyId !== item.companyId) continue;
    shown.push(asset);
    if (shot.source.kind === "asset") reuses += 1;
    const rights = await rightsOf(ctx, asset);
    marks.push(rights.stamp);
    generated ||= rights.generated;
    real ||= rights.real;
    if (asset.kind === "logo" || asset.kind === "audio") out.push(words("Choose a picture or a video for each shot.", "edit"));
    else if (asset.kind === "video" && !isVideoFormat(format)) out.push(words("This kind of ad uses pictures, not video.", "edit"));
  }
  if (format === "before_after") {
    const [before, after] = shown;
    if (before && after && shown.length === 2) {
      if (before._id === after._id) out.push(words("The before and the after are the same photo.", "edit"));
      else if ([before, after].some((asset) => asset.origin !== "original" || asset.kind !== "image")) out.push(words("A before and after uses two of your own photos, exactly as they were taken. Made or edited pictures can't stand in.", "upload"));
      else if (before.jobId && after.jobId && before.jobId !== after.jobId) out.push(words("These photos are from two different jobs. Use two from the same one.", "edit"));
      else {
        const kinds = await Promise.all([before, after].map(async (asset) => (asset.evidenceId ? ((await ctx.db.get(asset.evidenceId))?.kind ?? null) : null)));
        if (kinds[0] === "after" || kinds[1] === "before") out.push(words("The crew's record says these are the other way around. Swap them.", "edit"));
        else if (!item.orderConfirmed || item.orderConfirmed.before !== before._id || item.orderConfirmed.after !== after._id) out.push(words("Confirm these are the same job and which one came first.", "confirm"));
      }
    }
  }
  if (format === "presenter") {
    const video = shown.find((asset) => asset.kind === "video" && asset.origin === "original");
    if (!video && !out.some((problem) => problem.fix === "upload")) out.push(words("A presenter ad needs your own video of the person speaking. Without one, make a narrated reel instead.", "switch_format"));
    else if (video && !video.appearance) out.push(words("Record how the person in this video agreed to be in your ads.", "permission"));
  }
  // The words.
  const text = [content.headline, content.support, content.offer, content.area, content.cta, content.narration, ...content.shots.map((shot) => shot.text)];
  if (!content.headline.trim() && format !== "presenter" && format !== "carousel") out.push(words("Write a headline.", "edit"));
  // A before-and-after's own title may say so: it is made of two real photos or it isn't made.
  for (const problem of claimProblemsIn([{ label: "ad", text: text.join("\n") }], at.claims, { generatedMedia: format === "before_after" ? false : generated, realPhotos: real })) out.push(words(problem.words, "edit"));
  const offer = offerProblem([content.offer, content.headline, content.support, content.narration].join(" "), at);
  if (offer) out.push(words(offer, "edit"));
  // What makes it.
  if (steps.some((step) => step.kind === "image_generate") && !at.studio.images) out.push(words("The Owner has switched off making new pictures. Use one you already have.", "edit"));
  if (steps.some((step) => step.kind === "video_generate") && !at.studio.clips) out.push(words("The Owner has switched off making new clips. Use one you already have.", "edit"));
  for (const capability of [...new Set(steps.map((step) => step.capability)), "ad_render" as const]) {
    const state = at.ready[capability];
    if (!state.ok) out.push(capability === "speech" ? words("Narration isn't available yet. An animated ad with the same words is.", "switch_format") : capability === "image_premium" || capability === "video_premium" ? words("The premium look isn't available right now. Standard is.", "edit") : capability === "ad_render" ? words("Selestial can't put ads together right now.", "ask_selestial") : words(`New ${capability === "video_generate" ? "clips" : "pictures"} aren't available right now. Use one you already have.`, "edit"));
  }
  if (isVideoFormat(format)) {
    const seconds = Math.max(plannedSeconds(format, content), format === "narrated" ? narrationSeconds(content.narration) + 0.5 : 0);
    if (format === "narrated" && !content.narration.trim()) out.push(words("Write what the voice says.", "edit"));
    if (seconds > LIMITS.maxVideoSeconds) out.push(words(`This runs about ${Math.ceil(seconds)} seconds. Shorten it to ${LIMITS.maxVideoSeconds} or less.`, "smaller"));
  }
  return { problems: out.filter((problem, index) => out.findIndex((other) => other.words === problem.words) === index), rights: stableHash(marks.sort()), reuses };
}

export type Priced = { task: Task | null; variant: Variant; rate: number; credits: number } | { problem: Problem };

/** The credits for an ad, from the rate card in force. `fresh` are the steps this ad is the first in the set to need. */
export function priceItem(item: Pick<Item, "format" | "content" | "version">, fresh: QuoteStep[]): Priced {
  const { format, content } = item;
  const clips = fresh.filter((step) => step.kind === "video_generate");
  // The premium clip's first frame is part of the clip, not a picture in the ad.
  const pictures = fresh.filter((step) => step.kind === "image_generate" && !step.shot.endsWith(":frame"));
  const voice = fresh.find((step) => step.kind === "speech_generate");
  const seconds = isVideoFormat(format) ? Math.ceil(Math.max(plannedSeconds(format, content), format === "narrated" ? narrationSeconds(content.narration) + 0.5 : 0)) : 0;
  const variant: Variant = { ad: { seconds, shots: content.shots.length, newImages: pictures.length, newClips: clips.length, clipSeconds: clips.length * CLIP_SECONDS, narration: voice?.prompt.length ?? 0, ratios: [...content.ratios].sort() } };
  const nothingNew = fresh.length === 0;
  const task: Task = format === "before_after" && item.version === 0 ? "before_after_ad" : format === "presenter" && item.version === 0 ? "presenter_ad" : nothingNew ? "layout_ad" : FORMAT_TASK[format];
  const price = pricing(task, 1, variant);
  // One new piece in an ad already paid for costs no more than that piece does on its own.
  const single = item.version > 0 && fresh.filter((step) => !step.shot.endsWith(":frame")).length === 1 ? (pictures.length === 1 ? pricing("image_generation", 1, { size: JSON.parse(pictures[0].params).size ?? "other", fast: false }) : clips.length === 1 ? pricing("video_generation", 1, { durationSeconds: CLIP_SECONDS }) : null) : null;
  if (single?.ok && (!price.ok || single.credits < price.credits)) return clips.length ? { task: "video_generation", variant: { durationSeconds: CLIP_SECONDS }, rate: single.rate, credits: single.credits } : { task: "image_generation", variant: { size: JSON.parse(pictures[0].params).size, fast: false }, rate: single.rate, credits: single.credits };
  if (price.ok) return { task, variant, rate: price.rate, credits: price.credits };
  if (price.block === "not_connected") return { problem: words(price.message, "wait") };
  // Arranging pictures the company already has is free in Creative Studio today, and stays free until a rate for it is published.
  const still = !isVideoFormat(format);
  if (still && nothingNew && unpriced(task, variant)) return { task: null, variant, rate: 0, credits: 0 };
  // One new square picture has a published price, so a picture ad with one costs that. Laying it out is free, as above.
  if (format === "static" && pictures.length === 1 && fresh.length === 1 && unpriced(task, variant)) {
    const size = JSON.parse(pictures[0].params).size as string;
    const picture = pricing("image_generation", 1, { size, fast: false });
    if (picture.ok) return { task: "image_generation", variant: { size, fast: false }, rate: picture.rate, credits: picture.credits };
  }
  return { problem: unpriced(task, variant) ? words(`${FORMAT_WORDS[format].label}s don't have a credit price yet. Use pictures you already have, or choose another kind.`, "switch_format") : words(`${price.message}`, "smaller") };
}

/** Whether the card in force has no rate for the task at all, as opposed to this setup being outside the one it has. */
function unpriced(task: Task, variant: Variant): boolean {
  const small: Variant = { ad: { ...variant.ad!, seconds: 0, shots: 0, newImages: 0, newClips: 0, clipSeconds: 0, narration: 0, ratios: ["1:1"] } };
  const vertical: Variant = { ad: { ...small.ad!, ratios: ["9:16"] } };
  return !pricing(task, 1, small).ok && !pricing(task, 1, vertical).ok;
}

export type Built = { lines: QuoteLine[]; credits: number; images: number; videos: number; rateCard: string; env: string; premium: boolean };

/** Whether an ad needs making: never finished, or changed since it was. One being made now is left alone. */
export const wantsMaking = (item: Item): boolean => !item.removed && !["authorizing", "making", "rendering"].includes(item.state) && (item.version === 0 || item.deliveredRevision !== item.revision);

/** Every line of a set, priced together so what two ads share is made and counted once. */
export async function buildLines(ctx: Ctx, company: Doc<"companies">, items: readonly Item[]): Promise<Built> {
  const at = await bench(ctx, company);
  const seen = new Set<string>();
  const lines: QuoteLine[] = [];
  let rateCard = "none";
  let env = "none";
  const card = pricing("image_generation", 1, { size: "1024x1024" });
  if (card.ok) {
    rateCard = card.card.version;
    env = card.env;
  }
  for (const item of items) {
    if (!wantsMaking(item)) continue;
    const steps = stepsFor(item);
    const { problems, rights, reuses } = await problemsOf(ctx, at, item, steps);
    const fresh = steps.filter((step) => !seen.has(step.key));
    const price = priceItem(item, fresh);
    if ("problem" in price) problems.push(price.problem);
    const premium = steps.some((step) => step.provider === "higgsfield");
    if (premium && !("problem" in price) && (!price.task || adCeilingMicros(rateCard, price.task) === null)) problems.push(words("The premium look isn't part of this price yet. Standard is.", "edit"));
    const ready = problems.length === 0;
    // Only an ad that will be made can be the one that pays for a shared picture.
    if (ready) for (const step of fresh) seen.add(step.key);
    lines.push({ itemId: item._id, revision: item.revision, title: item.content.title, status: ready ? "ready" : "unavailable", problems, task: "problem" in price ? null : price.task, variant: "problem" in price ? undefined : JSON.stringify(price.variant), rate: ready && !("problem" in price) ? price.rate : 0, credits: ready && !("problem" in price) ? price.credits : 0, steps, rights, reuses });
  }
  const unique = new Map(lines.filter((line) => line.status === "ready").flatMap((line) => line.steps.map((step) => [step.key, step] as const)));
  return { lines, credits: lines.reduce((sum, line) => sum + line.credits, 0), images: [...unique.values()].reduce((sum, step) => sum + step.images, 0), videos: [...unique.values()].reduce((sum, step) => sum + step.videos, 0), rateCard, env, premium: [...unique.values()].some((step) => step.provider === "higgsfield") };
}

/**
 * What a person approves, as one short value: the company, every ad as it stood, its rights, its steps and its price.
 * A forged total, a swapped ad, a changed photo permission or a new rate card gives a different one.
 */
export function fingerprintOf(companyId: Id<"companies">, scope: string, built: Pick<Built, "lines" | "credits" | "images" | "videos" | "rateCard" | "env">): string {
  return stableHash({ companyId, scope, rateCard: built.rateCard, env: built.env, credits: built.credits, images: built.images, videos: built.videos, lines: built.lines.map((line) => [line.itemId ?? null, line.revision, line.status, line.task, line.variant ?? null, line.rate, line.credits, line.rights, line.steps.map((step) => step.key)]) });
}

/** The most a premium line may cost to make at the regular price, for the rate it is sold at. Over it, the line can't be approved. */
export function overCeiling(rateCard: string, line: QuoteLine): boolean {
  if (!line.task || !line.steps.some((step) => step.provider === "higgsfield")) return false;
  const ceiling = adCeilingMicros(rateCard, line.task);
  if (ceiling === null) return true;
  return line.steps.reduce((sum, step) => sum + Math.max(step.estimateMicros ?? 0, step.regularMicros ?? 0), 0) > ceiling;
}

/** The color the company chose for its booking pages, or none. */
export async function brandColor(ctx: Ctx, companyId: Id<"companies">): Promise<string | null> {
  return (await ctx.db.query("bookingSettings").withIndex("by_company", (q) => q.eq("companyId", companyId)).first())?.profile.brandColor ?? null;
}

/** Checks and tidies what a person typed on an ad. Lengths and counts only: what it says is checked when it is priced. */
export function cleanContent(format: Format, content: ItemContent): { ok: true; content: ItemContent } | { ok: false; words: string } {
  const line = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);
  const no = (text: string) => ({ ok: false as const, words: text });
  const most = format === "static" ? 1 : format === "before_after" ? 2 : format === "carousel" ? 5 : LIMITS.shots;
  const least = format === "before_after" ? 2 : format === "carousel" ? 2 : 1;
  if (content.shots.length < least || content.shots.length > most) return no(least === most ? `This kind of ad has ${least} ${least === 1 ? "picture" : "pictures"}.` : `This kind of ad has ${least} to ${most} shots.`);
  const ratios = [...new Set(content.ratios)];
  if (!ratios.length) return no("Choose at least one shape.");
  if (new Set(content.shots.map((shot) => shot.key)).size !== content.shots.length || content.shots.some((shot) => !/^[a-z0-9]{1,12}$/.test(shot.key))) return no("Two shots have the same name. Reload and try again.");
  const shots = content.shots.map((shot) => ({
    ...shot,
    text: line(shot.text, LIMITS.headline),
    // Clips are made at one length; anything else can run as long as the ad needs.
    seconds: shot.source.kind === "clip" ? CLIP_SECONDS : Math.min(format === "presenter" && shot.key === "presenter" ? 40 : LIMITS.maxShotSeconds, Math.max(LIMITS.minShotSeconds, Math.round(shot.seconds))),
    source: shot.source.kind === "image" || shot.source.kind === "clip" ? { ...shot.source, prompt: line(shot.source.prompt, LIMITS.prompt) } : shot.source,
    ...(shot.focus ? { focus: { x: Math.min(1, Math.max(0, shot.focus.x)), y: Math.min(1, Math.max(0, shot.focus.y)) } } : {}),
  }));
  return { ok: true, content: { title: line(content.title, 60) || FORMAT_WORDS[format].label, headline: line(content.headline, LIMITS.headline), support: line(content.support, LIMITS.support), offer: line(content.offer, LIMITS.offer), area: line(content.area, LIMITS.area), cta: line(content.cta, LIMITS.cta), narration: content.narration.replace(/\s+/g, " ").trim().slice(0, LIMITS.narration), ratios, shots, tier: content.tier } };
}
