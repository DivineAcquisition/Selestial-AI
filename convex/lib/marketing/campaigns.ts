/**
 * A campaign and its versions: finding them inside the company, the version a save may change, the stages a new
 * campaign starts with from the company's records, and how a draft from the writer is applied without touching
 * what a person wrote.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { businessSettingsOf } from "../settings/business";
import { bookingPageUrl, servicesOf, setupOf, ruleContext, kindsFromServices } from "./records";
import { cleanStage, stageProblems, type Problem } from "./stages";
import { defaultTracking, emptyMarks, emptyStages, META_CTAS, OFFER_KINDS, STAGES, type Channel, type Goal, type ServiceKind, type Stage, type StageMarks, type Stages } from "./spec";

type Ctx = QueryCtx | MutationCtx;

export async function ownedCampaign(ctx: Ctx & { companyId: Id<"companies"> }, campaignId: Id<"marketingCampaigns">): Promise<Doc<"marketingCampaigns">> {
  const row = await ctx.db.get(campaignId);
  if (!row || row.companyId !== ctx.companyId) throw userError("Not found.", "not_found");
  return row;
}

export async function versionOf(ctx: Ctx, campaign: Doc<"marketingCampaigns">, versionId: Id<"marketingCampaignVersions"> | undefined): Promise<Doc<"marketingCampaignVersions"> | null> {
  if (!versionId) return null;
  const row = await ctx.db.get(versionId);
  return row && row.companyId === campaign.companyId && row.campaignId === campaign._id ? row : null;
}

export async function versionsOf(ctx: Ctx, campaign: Doc<"marketingCampaigns">): Promise<Doc<"marketingCampaignVersions">[]> {
  return ctx.db
    .query("marketingCampaignVersions")
    .withIndex("by_campaign_number", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id))
    .order("desc")
    .take(50);
}

/**
 * The version a save changes. A draft is changed in place; a version that is waiting for approval or approved is
 * never changed: the save starts a new draft from it, so what was approved stays exactly as approved.
 */
export async function editableVersion(ctx: MutationCtx, campaign: Doc<"marketingCampaigns">, by: Id<"members"> | undefined, origin: "person" | "agent" | "copy" = "copy"): Promise<Doc<"marketingCampaignVersions">> {
  const current = await versionOf(ctx, campaign, campaign.currentVersionId);
  if (!current) throw userError("This campaign has no version to work on.");
  if (current.state === "draft") return current;
  return startVersion(ctx, campaign, current.stages, current.marks, { origin, by, note: `Started from version ${current.number}.` });
}

/** A new draft version, made the current one. The version before it is kept as it was. */
export async function startVersion(ctx: MutationCtx, campaign: Doc<"marketingCampaigns">, stages: Stages, marks: StageMarks, input: { origin: "person" | "agent" | "copy"; by?: Id<"members">; runId?: Id<"marketingRuns">; note?: string }): Promise<Doc<"marketingCampaignVersions">> {
  const last = await ctx.db
    .query("marketingCampaignVersions")
    .withIndex("by_campaign_number", (q) => q.eq("companyId", campaign.companyId).eq("campaignId", campaign._id))
    .order("desc")
    .first();
  const current = await versionOf(ctx, campaign, campaign.currentVersionId);
  // A draft that is replaced is superseded; a version waiting for approval goes back to being a plain record.
  if (current && (current.state === "draft" || current.state === "in_review") && current._id !== campaign.approvedVersionId) await ctx.db.patch(current._id, { state: "superseded", updatedAt: Date.now() });
  const now = Date.now();
  const id = await ctx.db.insert("marketingCampaignVersions", {
    companyId: campaign.companyId,
    campaignId: campaign._id,
    number: (last?.number ?? 0) + 1,
    state: "draft",
    stages,
    marks,
    revision: 0,
    origin: input.origin,
    ...(input.runId ? { runId: input.runId } : {}),
    ...(input.note ? { note: input.note.slice(0, 300) } : {}),
    ...(input.by ? { createdBy: input.by } : {}),
    createdAt: now,
    updatedAt: now,
  });
  const live = campaign.state === "launched" || campaign.state === "ended" || campaign.state === "archived";
  await ctx.db.patch(campaign._id, { currentVersionId: id, ...(live ? {} : { state: "draft" as const }), updatedAt: now });
  return (await ctx.db.get(id))!;
}

/** The stages a new campaign starts with: only what the company's records and setup already say. */
export async function prefilledStages(ctx: Ctx, company: Doc<"companies">, input: { goal?: Goal; serviceKind?: ServiceKind; channel?: Channel }, now: number): Promise<{ stages: Stages; marks: StageMarks }> {
  const [setup, services, booking] = await Promise.all([setupOf(ctx, company._id), servicesOf(ctx, company._id), bookingPageUrl(ctx, company._id)]);
  const stages = emptyStages(input);
  const marks = emptyMarks(now);
  const drafted = (stage: Stage) => (marks[stage] = { state: "drafted", by: "agent", at: now });
  const kinds = kindsFromServices(services);
  const kind = input.serviceKind ?? setup?.serviceKinds[0] ?? kinds[0];
  const goal = input.goal ?? setup?.goals[0];
  const focus = (setup?.focusServiceKeys ?? []).filter((key) => services.some((s) => s.key === key));
  const fitting = services.filter((s) => kindsFromServices([s]).includes(kind ?? "residential_one_time"));
  stages.goal = { goal, serviceKind: kind, serviceKeys: (focus.length ? focus : fitting.map((s) => s.key)).slice(0, 3), why: "" };
  if (stages.goal.goal || stages.goal.serviceKind || stages.goal.serviceKeys.length) drafted("goal");
  const areas = setup?.postalCodes.length ? setup.postalCodes : businessSettingsOf(company).serviceAreas;
  stages.audience = { postalCodes: areas.slice(0, 200), cities: (setup?.cities ?? []).slice(0, 50), who: "", exclusions: [] };
  if (areas.length) drafted("audience");
  const channel = input.channel ?? setup?.channels[0];
  const daily = setup?.monthlyBudgetCents ? Math.max(100, Math.round(setup.monthlyBudgetCents / 30 / 100) * 100) : undefined;
  stages.channel = { channel, destinationUrl: channel === "meta_lead_form" || channel === "google_lsa" ? "" : booking ?? setup?.website ?? "", ...(daily && channel !== "organic" ? { dailyBudgetCents: daily } : {}), notes: "" };
  if (channel) drafted("channel");
  stages.tracking = { ...defaultTracking(channel), salesNote: "", ...(setup?.speedToLeadMinutes ? { speedToLeadMinutes: setup.speedToLeadMinutes } : {}), autoTagging: false, pixel: false };
  if (channel) drafted("tracking");
  return { stages, marks };
}

/** The problems with one version, from the company's current records. */
export async function problemsFor(ctx: Ctx, company: Doc<"companies">, stages: Stages): Promise<Problem[]> {
  return stageProblems(stages, await ruleContext(ctx, company, stages.creative.assetIds));
}

// ── Applying a draft from the writer ───────────────────────────────────────────────────────────────

const str = (value: unknown) => (typeof value === "string" ? value : "");
const strs = (value: unknown) => (Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : []);
const int = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(value) : undefined);
const oneOf = <T extends string>(values: readonly T[], value: unknown): T | undefined => (typeof value === "string" && (values as readonly string[]).includes(value) ? (value as T) : undefined);

/** Stages a draft may write: those a person has not edited. */
export function writableStages(marks: StageMarks, only?: readonly Stage[]): Stage[] {
  return STAGES.filter((stage) => stage !== "review" && marks[stage].state !== "edited" && (!only || only.includes(stage)));
}

/**
 * The writer's answer applied to a copy of the stages. Only writable stages change, and only the fields the writer
 * is asked for; every value is cleaned the same way a person's save is. Returns which stages changed.
 */
export function applyDraft(stages: Stages, marks: StageMarks, draft: Record<string, unknown>, writable: readonly Stage[], at: number): { stages: Stages; marks: StageMarks; changed: Stage[] } {
  const next: Stages = JSON.parse(JSON.stringify(stages)) as Stages;
  const nextMarks: StageMarks = { ...marks };
  const changed: Stage[] = [];
  const touch = (stage: Stage) => {
    nextMarks[stage] = { state: "drafted", by: "agent", at };
    changed.push(stage);
  };
  if (writable.includes("goal") && str(draft.goalWhy)) {
    next.goal = cleanStage("goal", { ...next.goal, why: str(draft.goalWhy) });
    touch("goal");
  }
  if (writable.includes("audience") && (str(draft.audienceWho) || strs(draft.exclusions).length)) {
    next.audience = cleanStage("audience", { ...next.audience, who: str(draft.audienceWho) || next.audience.who, exclusions: strs(draft.exclusions).length ? strs(draft.exclusions) : next.audience.exclusions });
    touch("audience");
  }
  const offer = (draft.offer ?? {}) as Record<string, unknown>;
  if (writable.includes("offer") && draft.offer && typeof draft.offer === "object") {
    const kind = oneOf(OFFER_KINDS, offer.kind);
    next.offer = cleanStage("offer", {
      kind: kind ?? next.offer.kind,
      ...(kind === "dollar_off_first" && int(offer.amountCents) ? { amountCents: int(offer.amountCents) } : {}),
      ...(kind === "percent_off_recurring" && int(offer.percent) ? { percent: int(offer.percent) } : {}),
      ...(kind === "free_add_on" && str(offer.addOn) ? { addOn: str(offer.addOn) } : {}),
      headline: str(offer.headline),
      terms: str(offer.terms),
      problem: str(offer.problem),
      promise: str(offer.promise),
      proof: strs(offer.proof),
      callToAction: str(offer.callToAction),
      ...(next.offer.expiresOn ? { expiresOn: next.offer.expiresOn } : {}),
    });
    touch("offer");
  }
  const creative = (draft.creative ?? {}) as Record<string, unknown>;
  if (writable.includes("creative") && draft.creative && typeof draft.creative === "object") {
    const form = creative.leadForm && typeof creative.leadForm === "object" ? (creative.leadForm as Record<string, unknown>) : null;
    const channel = next.channel.channel;
    const meta = channel === "meta_lead_form" || channel === "meta_to_booking";
    next.creative = cleanStage("creative", {
      ...next.creative,
      primaryTexts: strs(creative.primaryTexts),
      headlines: meta ? strs(creative.headlines).slice(0, 5) : strs(creative.headlines),
      descriptions: meta ? strs(creative.descriptions).slice(0, 5) : strs(creative.descriptions).slice(0, 4),
      cta: oneOf(META_CTAS, creative.cta) ?? next.creative.cta,
      keywords: channel === "google_search" ? strs(creative.keywords) : next.creative.keywords,
      negativeKeywords: channel === "google_search" ? strs(creative.negativeKeywords) : next.creative.negativeKeywords,
      keywordMatch: next.creative.keywordMatch ?? (channel === "google_search" ? "phrase" : undefined),
      callouts: channel === "google_search" ? strs(creative.callouts) : next.creative.callouts,
      ...(channel === "meta_lead_form" && form ? { leadForm: { intro: str(form.intro), questions: strs(form.questions), privacyUrl: next.creative.leadForm?.privacyUrl ?? "", thankYou: str(form.thankYou) } } : next.creative.leadForm ? { leadForm: next.creative.leadForm } : {}),
    });
    touch("creative");
  }
  if (writable.includes("tracking") && str(draft.salesNote)) {
    next.tracking = cleanStage("tracking", { ...next.tracking, salesNote: str(draft.salesNote) });
    touch("tracking");
  }
  return { stages: next, marks: nextMarks, changed: [...new Set(changed)] };
}

/** A version's stages as plain lines, for the writer and for Chat. */
export function stagesText(stages: Stages): string {
  const o = stages.offer;
  const c = stages.creative;
  return [
    `Goal: ${stages.goal.goal ?? "-"}; kind: ${stages.goal.serviceKind ?? "-"}; services: ${stages.goal.serviceKeys.join(", ") || "-"}; why: ${stages.goal.why || "-"}`,
    `Audience: ${stages.audience.who || "-"}; ZIPs: ${stages.audience.postalCodes.slice(0, 30).join(", ") || "-"}; cities: ${stages.audience.cities.join("; ") || "-"}; exclusions: ${stages.audience.exclusions.join("; ") || "-"}`,
    `Offer: ${o.kind ?? "-"} ${o.amountCents ? `$${o.amountCents / 100}` : ""}${o.percent ? `${o.percent}%` : ""}${o.addOn ? ` ${o.addOn}` : ""}; headline: ${o.headline || "-"}; terms: ${o.terms || "-"}; problem: ${o.problem || "-"}; promise: ${o.promise || "-"}; proof: ${o.proof.join("; ") || "-"}; ask: ${o.callToAction || "-"}`,
    `Channel: ${stages.channel.channel ?? "-"}; destination: ${stages.channel.destinationUrl || "-"}; daily budget: ${stages.channel.dailyBudgetCents ? `$${stages.channel.dailyBudgetCents / 100}` : "-"}`,
    `Creative: primary texts: ${c.primaryTexts.join(" | ") || "-"}; headlines: ${c.headlines.join(" | ") || "-"}; descriptions: ${c.descriptions.join(" | ") || "-"}; keywords: ${c.keywords.join(", ") || "-"}`,
    `Tracking: ${stages.tracking.source}/${stages.tracking.medium}; Sales note: ${stages.tracking.salesNote || "-"}`,
  ].join("\n");
}
