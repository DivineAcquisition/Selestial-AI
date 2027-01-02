/**
 * The rules a campaign's stages must meet before it can be approved, and the cleaning applied to anything saved
 * into them. Pure: the save, the drafting step, the screens and the tests use the same rules.
 *
 * A "block" stops approval. A "warn" is shown and the person decides. Limits for ads are the platforms' own:
 * Google responsive search ads take 3 to 15 headlines of up to 30 characters and 2 to 4 descriptions of up to
 * 90, and up to 50 keywords per ad group here; Meta shows about 125 characters of primary text, 40 of a headline
 * and 30 of a description before cutting them off.
 */
import { claimProblemsIn, protectedTraitProblem } from "./claims";
import { CHANNEL_WORDS, PAID_CHANNELS, STAGES, STAGE_WORDS, type Channel, type Claim, type Stage, type StageMarks, type Stages } from "./spec";

export const GOOGLE_LIMITS = { headlines: { min: 3, max: 15, chars: 30 }, descriptions: { min: 2, max: 4, chars: 90 }, keywords: { min: 1, max: 50, chars: 80 }, callouts: { max: 10, chars: 25 } } as const;
export const META_LIMITS = { primaryTexts: { max: 5, chars: 2200, shown: 125 }, headlines: { max: 5, chars: 255, shown: 40 }, descriptions: { max: 5, chars: 255, shown: 30 }, leadQuestions: { max: 10 } } as const;
export const BUDGET_LIMITS = { minDailyCents: 100, maxDailyCents: 100_000 } as const;

export type Problem = { stage: Stage; level: "block" | "warn"; words: string };

export type RuleContext = {
  /** The company's service area ZIPs. Empty means anywhere. */
  serviceAreas: readonly string[];
  /**
   * The cities or neighborhoods the company records where it works (Marketing's Playbook, Where you work). Business
   * settings record ZIP codes and circles, not cities. Empty or absent: nothing is said about an audience's cities.
   */
  cities?: readonly string[];
  /** Published services by key, with their lowest published price when known. */
  services: ReadonlyMap<string, { name: string; fromCents: number | null }>;
  claims: readonly Claim[];
  maxDollarOffCents?: number;
  maxPercentOff?: number;
  /** Assets the campaign names, as found in this company. A missing id is not in the map. */
  assets: ReadonlyMap<string, { generated: boolean; real: boolean; permission: boolean; archived: boolean; notForAds: boolean; label: string }>;
};

// ── Cleaning ───────────────────────────────────────────────────────────────────────────────────────

const line = (value: string | undefined, max: number) => (value ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const para = (value: string | undefined, max: number) => (value ?? "").replace(/\r\n/g, "\n").replace(/[ \t]+/g, " ").trim().slice(0, max);
const list = (values: readonly string[] | undefined, max: number, chars: number) => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values ?? []) {
    const value = line(raw, chars);
    if (!value || seen.has(value.toLowerCase())) continue;
    seen.add(value.toLowerCase());
    out.push(value);
    if (out.length >= max) break;
  }
  return out;
};
const cents = (value: number | undefined, max: number) => (value === undefined || !Number.isFinite(value) ? undefined : Math.max(0, Math.min(max, Math.round(value))));
const day = (value: string | undefined) => (value && /^\d{4}-\d{2}-\d{2}$/.test(value.trim()) ? value.trim() : undefined);
const zip = (value: string) => value.replace(/[^0-9A-Za-z -]/g, "").trim().toUpperCase().slice(0, 10);

/** One stage's contents, trimmed and capped. Nothing is invented: an empty field stays empty. */
export function cleanStage<S extends Stage>(stage: S, value: Stages[S]): Stages[S] {
  switch (stage) {
    case "goal": {
      const v = value as Stages["goal"];
      return { goal: v.goal, serviceKind: v.serviceKind, serviceKeys: list(v.serviceKeys, 10, 60), why: para(v.why, 600) } as Stages[S];
    }
    case "audience": {
      const v = value as Stages["audience"];
      return { postalCodes: list(v.postalCodes.map(zip), 200, 10), cities: list(v.cities, 50, 80), ...(v.radiusMiles !== undefined && Number.isFinite(v.radiusMiles) ? { radiusMiles: Math.max(1, Math.min(50, Math.round(v.radiusMiles))) } : {}), who: para(v.who, 600), exclusions: list(v.exclusions, 10, 120) } as Stages[S];
    }
    case "offer": {
      const v = value as Stages["offer"];
      return {
        kind: v.kind,
        ...(cents(v.amountCents, 1_000_00) !== undefined ? { amountCents: cents(v.amountCents, 1_000_00) } : {}),
        ...(v.percent !== undefined && Number.isFinite(v.percent) ? { percent: Math.max(0, Math.min(100, Math.round(v.percent))) } : {}),
        ...(line(v.addOn, 120) ? { addOn: line(v.addOn, 120) } : {}),
        headline: line(v.headline, 120),
        terms: para(v.terms, 600),
        ...(day(v.expiresOn) ? { expiresOn: day(v.expiresOn) } : {}),
        problem: para(v.problem, 400),
        promise: para(v.promise, 400),
        proof: list(v.proof, 6, 200),
        callToAction: line(v.callToAction, 80),
      } as Stages[S];
    }
    case "channel": {
      const v = value as Stages["channel"];
      return { channel: v.channel, destinationUrl: line(v.destinationUrl, 500), ...(cents(v.dailyBudgetCents, 10_000_00) !== undefined ? { dailyBudgetCents: cents(v.dailyBudgetCents, 10_000_00) } : {}), ...(day(v.startOn) ? { startOn: day(v.startOn) } : {}), ...(day(v.endOn) ? { endOn: day(v.endOn) } : {}), notes: para(v.notes, 600) } as Stages[S];
    }
    case "creative": {
      const v = value as Stages["creative"];
      return {
        primaryTexts: (v.primaryTexts ?? []).map((t) => para(t, META_LIMITS.primaryTexts.chars)).filter(Boolean).slice(0, META_LIMITS.primaryTexts.max),
        headlines: list(v.headlines, GOOGLE_LIMITS.headlines.max, 255),
        descriptions: list(v.descriptions, Math.max(GOOGLE_LIMITS.descriptions.max, META_LIMITS.descriptions.max), 255),
        cta: v.cta,
        assetIds: list(v.assetIds, 10, 64),
        ...(v.leadForm ? { leadForm: { intro: para(v.leadForm.intro, 400), questions: list(v.leadForm.questions, META_LIMITS.leadQuestions.max, 200), privacyUrl: line(v.leadForm.privacyUrl, 500), thankYou: para(v.leadForm.thankYou, 400) } } : {}),
        keywords: list(v.keywords.map((k) => k.toLowerCase()), GOOGLE_LIMITS.keywords.max, GOOGLE_LIMITS.keywords.chars),
        negativeKeywords: list(v.negativeKeywords.map((k) => k.toLowerCase()), 50, GOOGLE_LIMITS.keywords.chars),
        keywordMatch: v.keywordMatch,
        callouts: list(v.callouts, GOOGLE_LIMITS.callouts.max, 60),
      } as Stages[S];
    }
    case "tracking": {
      const v = value as Stages["tracking"];
      const tag = (text: string) => line(text, 40).toLowerCase().replace(/[^a-z0-9_.-]/g, "_");
      return { source: tag(v.source), medium: tag(v.medium), ...(v.content ? { content: tag(v.content) } : {}), salesNote: para(v.salesNote, 600), ...(v.speedToLeadMinutes !== undefined && Number.isFinite(v.speedToLeadMinutes) ? { speedToLeadMinutes: Math.max(1, Math.min(1440, Math.round(v.speedToLeadMinutes))) } : {}), autoTagging: Boolean(v.autoTagging), pixel: Boolean(v.pixel) } as Stages[S];
    }
    case "review": {
      const v = value as Stages["review"];
      return { notes: para(v.notes, 1000), checked: list(v.checked, 30, 80) } as Stages[S];
    }
  }
  return value;
}

// ── Rules ──────────────────────────────────────────────────────────────────────────────────────────

const https = (url: string) => /^https:\/\/[^\s/]+\.[^\s]+$/.test(url);
const money = (cents: number) => `$${(cents / 100).toFixed(cents % 100 === 0 ? 0 : 2)}`;
/** A place's name before any ", TX" part, ignoring case, accents and punctuation: "Austin, TX" and "austin" are one place. */
const placeName = (value: string) =>
  (value.split(",")[0] ?? "")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The claims check over every word people will read (the offer and the creative), against the company's confirmed
 * claims. Approval runs it inside stageProblems; recording a launch runs it again on the approved version, so a claim
 * removed since approval stops the launch from being recorded.
 */
export function claimStageProblems(stages: Stages, ctx: Pick<RuleContext, "claims" | "assets">): Problem[] {
  const { offer, creative } = stages;
  const assets = creative.assetIds.map((id) => ctx.assets.get(id));
  const generated = assets.some((asset) => asset?.generated);
  const realPhotos = assets.some((asset) => asset?.real && asset.permission);
  const texts = [
    { label: STAGE_WORDS.offer.label, text: [offer.headline, offer.terms, offer.problem, offer.promise, ...offer.proof, offer.callToAction].join("\n") },
    { label: STAGE_WORDS.creative.label, text: [...creative.primaryTexts, ...creative.headlines, ...creative.descriptions, ...creative.callouts, creative.leadForm?.intro ?? "", creative.leadForm?.thankYou ?? ""].join("\n") },
  ];
  return claimProblemsIn(texts, ctx.claims, { generatedMedia: generated, realPhotos: assets.length ? realPhotos : undefined }).map((problem) => ({ stage: problem.where === STAGE_WORDS.offer.label ? "offer" : "creative", level: "block", words: problem.words }));
}

export function stageProblems(stages: Stages, ctx: RuleContext): Problem[] {
  const out: Problem[] = [];
  const add = (stage: Stage, level: Problem["level"], words: string) => out.push({ stage, level, words });
  const { goal, audience, offer, channel: plan, creative, tracking } = stages;
  const channel: Channel | undefined = plan.channel;
  const paid = channel !== undefined && PAID_CHANNELS.includes(channel);

  // Goal and service
  if (!goal.goal) add("goal", "block", "Choose what the campaign should do.");
  if (!goal.serviceKind) add("goal", "block", "Choose the kind of cleaning it is for.");
  if (ctx.services.size === 0) add("goal", "block", "Publish at least one service in Services first: a campaign sells a real, priced service.");
  else if (goal.serviceKeys.length === 0) add("goal", "block", "Choose the published service it sells.");
  for (const key of goal.serviceKeys) if (!ctx.services.has(key)) add("goal", "block", `"${key}" isn't a published service. Choose one from Services.`);

  // Audience and area
  if (channel !== "organic" && audience.postalCodes.length === 0 && audience.cities.length === 0) add("audience", "block", "Add the ZIP codes or cities to show it in. Without them it would show everywhere.");
  if (ctx.serviceAreas.length) {
    const outside = audience.postalCodes.filter((code) => !ctx.serviceAreas.includes(code));
    if (outside.length) add("audience", "block", `Outside your service area: ${outside.slice(0, 8).join(", ")}${outside.length > 8 ? ` and ${outside.length - 8} more` : ""}. Remove them, or add them to your service area first.`);
  }
  // Cities are only compared with the cities the company itself records, and only warned about: a name can't be
  // checked against ZIP codes or circles.
  const known = new Set((ctx.cities ?? []).map(placeName).filter(Boolean));
  if (known.size) {
    const unknown = audience.cities.filter((city) => placeName(city) && !known.has(placeName(city)));
    if (unknown.length) add("audience", "warn", `Not among the cities in Marketing's Playbook (Where you work): ${unknown.slice(0, 8).join(", ")}${unknown.length > 8 ? ` and ${unknown.length - 8} more` : ""}. Check you serve ${unknown.length === 1 ? "it" : "them"}, or add ${unknown.length === 1 ? "it" : "them"} there.`);
  }
  if (!audience.who) add("audience", "block", "Say who it is for, in words: their need and situation.");
  const trait = protectedTraitProblem(`${audience.who} ${audience.exclusions.join(" ")}`);
  if (trait) add("audience", "block", trait);

  // Offer and message
  if (!offer.kind) add("offer", "block", "Choose the offer, or say there is none.");
  if (offer.kind === "dollar_off_first") {
    if (!offer.amountCents) add("offer", "block", "Say how much off the first clean.");
    else if (ctx.maxDollarOffCents !== undefined && offer.amountCents > ctx.maxDollarOffCents) add("offer", "block", `${money(offer.amountCents)} off is more than your limit of ${money(ctx.maxDollarOffCents)} in Marketing's Playbook.`);
    const prices = goal.serviceKeys.map((key) => ctx.services.get(key)?.fromCents ?? null).filter((n): n is number => n !== null);
    if (offer.amountCents && prices.length && offer.amountCents > Math.min(...prices) / 2) add("offer", "warn", `${money(offer.amountCents)} off is more than half the lowest published price (${money(Math.min(...prices))}). Check it is still profitable.`);
  }
  if (offer.kind === "percent_off_recurring") {
    if (!offer.percent) add("offer", "block", "Say the recurring discount, as a percent.");
    else if (ctx.maxPercentOff !== undefined && offer.percent > ctx.maxPercentOff) add("offer", "block", `${offer.percent}% off is more than your limit of ${ctx.maxPercentOff}% in Marketing's Playbook.`);
  }
  if (offer.kind === "free_add_on" && !offer.addOn) add("offer", "block", "Say which add-on is free.");
  if (offer.kind && offer.kind !== "none" && offer.kind !== "fast_quote" && !offer.terms) add("offer", "block", "Write the offer's terms: who it is for, what it excludes and when it ends.");
  if (!offer.headline) add("offer", "block", "Write the offer as the ad will say it.");
  if (!offer.promise) add("offer", "block", "Write the promise: what the customer gets.");
  if (!offer.callToAction) add("offer", "block", "Write the call to action.");

  // Channel and budget
  if (!channel) add("channel", "block", "Choose where it runs.");
  if (channel && channel !== "meta_lead_form" && channel !== "google_lsa" && channel !== "organic" && !https(plan.destinationUrl)) add("channel", "block", "Add the https page people land on: your booking page or a page on your website.");
  if (paid && channel !== "google_lsa") {
    if (plan.dailyBudgetCents === undefined) add("channel", "block", "Plan a daily budget. Planning one authorizes no spending.");
    else if (plan.dailyBudgetCents < BUDGET_LIMITS.minDailyCents || plan.dailyBudgetCents > BUDGET_LIMITS.maxDailyCents) add("channel", "block", `Plan a daily budget between ${money(BUDGET_LIMITS.minDailyCents)} and ${money(BUDGET_LIMITS.maxDailyCents)}.`);
  }
  if (plan.startOn && plan.endOn && plan.endOn < plan.startOn) add("channel", "block", "The end date is before the start date.");

  // Creative and destination
  const assets = creative.assetIds.map((id) => ({ id, asset: ctx.assets.get(id) }));
  for (const { id, asset } of assets) {
    if (!asset) add("creative", "block", `An asset (${id.slice(-6)}) is no longer in Creative Studio. Choose another.`);
    else if (asset.archived) add("creative", "block", `"${asset.label}" is archived. Restore it or choose another.`);
    else if (asset.notForAds) add("creative", "block", `"${asset.label}" was marked not for ads.`);
    else if (asset.real && !asset.permission) add("creative", "block", `"${asset.label}" is a real job photo without the customer's marketing permission.`);
  }
  if (channel === "meta_lead_form" || channel === "meta_to_booking") {
    if (creative.primaryTexts.length === 0) add("creative", "block", "Write at least one primary text.");
    if (creative.headlines.length === 0) add("creative", "block", "Write at least one headline.");
    if (creative.headlines.length > META_LIMITS.headlines.max) add("creative", "block", `Meta takes up to ${META_LIMITS.headlines.max} headlines.`);
    if (creative.descriptions.length > META_LIMITS.descriptions.max) add("creative", "block", `Meta takes up to ${META_LIMITS.descriptions.max} descriptions.`);
    if (!creative.cta) add("creative", "block", "Choose the button.");
    if (creative.assetIds.length === 0) add("creative", "block", "Choose at least one image or video from Creative Studio.");
    if (creative.primaryTexts.some((t) => t.length > META_LIMITS.primaryTexts.shown)) add("creative", "warn", `Primary text over ${META_LIMITS.primaryTexts.shown} characters is cut off with "See more" in most placements.`);
    if (creative.headlines.some((t) => t.length > META_LIMITS.headlines.shown)) add("creative", "warn", `Headlines over ${META_LIMITS.headlines.shown} characters may be cut off.`);
    if (channel === "meta_lead_form") {
      if (!creative.leadForm) add("creative", "block", "Write the instant form: a short intro, the questions and the thank-you.");
      else {
        if (creative.leadForm.questions.length === 0) add("creative", "block", "Add at least one question to the instant form (Meta adds name, email and phone itself).");
        if (!https(creative.leadForm.privacyUrl)) add("creative", "block", "Meta requires a link to your privacy policy on the instant form (an https page).");
      }
    }
  }
  if (channel === "google_search") {
    const h = creative.headlines;
    const d = creative.descriptions;
    if (h.length < GOOGLE_LIMITS.headlines.min || h.length > GOOGLE_LIMITS.headlines.max) add("creative", "block", `Google needs ${GOOGLE_LIMITS.headlines.min} to ${GOOGLE_LIMITS.headlines.max} different headlines (it has ${h.length}).`);
    if (h.some((t) => t.length > GOOGLE_LIMITS.headlines.chars)) add("creative", "block", `Each Google headline must be ${GOOGLE_LIMITS.headlines.chars} characters or fewer.`);
    if (d.length < GOOGLE_LIMITS.descriptions.min || d.length > GOOGLE_LIMITS.descriptions.max) add("creative", "block", `Google needs ${GOOGLE_LIMITS.descriptions.min} to ${GOOGLE_LIMITS.descriptions.max} different descriptions (it has ${d.length}).`);
    if (d.some((t) => t.length > GOOGLE_LIMITS.descriptions.chars)) add("creative", "block", `Each Google description must be ${GOOGLE_LIMITS.descriptions.chars} characters or fewer.`);
    if (creative.keywords.length < GOOGLE_LIMITS.keywords.min) add("creative", "block", "Add the searches it should show for (keywords).");
    if (creative.callouts.some((t) => t.length > GOOGLE_LIMITS.callouts.chars)) add("creative", "block", `Each callout must be ${GOOGLE_LIMITS.callouts.chars} characters or fewer.`);
    if (!creative.keywordMatch) add("creative", "warn", "No match type chosen: the package uses phrase match.");
  }
  if (channel === "organic" && creative.primaryTexts.length === 0) add("creative", "block", "Write the post's text.");

  // Claims, across every word people will read
  out.push(...claimStageProblems(stages, ctx));

  // Tracking and Sales handoff
  if (!tracking.source || !tracking.medium) add("tracking", "block", "Set the source and medium for the tracking links.");
  if (paid && !tracking.salesNote) add("tracking", "block", "Tell Sales what these leads were promised, so the first reply matches the ad.");
  if (channel === "google_search" && !tracking.autoTagging) add("tracking", "warn", "Turn on auto-tagging in Google Ads, so each click carries its click id to your booking page.");

  return out;
}

/** Whether each stage has what it needs, from its own problems. The review stage is complete when nothing blocks. */
export function completeness(problems: readonly Problem[]): Record<Stage, boolean> {
  const out = {} as Record<Stage, boolean>;
  for (const stage of STAGES) out[stage] = !problems.some((p) => p.level === "block" && p.stage === stage);
  out.review = !problems.some((p) => p.level === "block");
  return out;
}

/** A stage's mark after a person saves it. */
export function markAfterSave(marks: StageMarks, stage: Stage, by: "agent" | "person", at: number): StageMarks {
  return { ...marks, [stage]: { state: by === "agent" ? "drafted" : "edited", by, at } };
}

export function channelWords(channel: Channel | undefined): string {
  return channel ? CHANNEL_WORDS[channel] : "No channel yet";
}
