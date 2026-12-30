/**
 * Meta Instant Form leads, from the form to Sales (docs/marketing/04-meta-ads.md, "Leads").
 *
 *   Meta's signed notice ─▶ written down once per company ─▶ read from Meta in the background ─▶ one inquiry in Sales
 *
 * The notice names a lead, a Page and a form, and nothing else is believed. Which company it is for comes from the Page
 * that company connected and the form its people chose, checked when the notice arrives, again before the lead is read
 * and again before it is filed. Meta is answered as soon as the notice is written down; reading waits for nobody.
 *
 * What a person typed on Meta is outside text. A phone number is not permission to text: Sales starts on its own only
 * when the form recorded permission, the Owner chose that for the form, and the lead is new. Leads brought in from history, leads
 * found by the daily check and Meta's test leads never start anything.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx, type MutationCtx } from "./_generated/server";
import { owned } from "./lib/access";
import { noticeInApp } from "./lib/activation/notices";
import { entitledBuilders } from "./lib/builders";
import { agentVerdict } from "./lib/billing/access";
import { userError } from "./lib/errors";
import { byMember, recordEvent, type Actor } from "./lib/events";
import { requireWorkspace, workspaceState } from "./lib/marketing/access";
import { currentMeta } from "./lib/marketing/connections";
import { fileMetaLead, metaLeadKey } from "./lib/marketing/leadIntake";
import { LEAD_FIELDS, looksLikeTest, mapLead, mappingProblem, questionsKey, suggestMapping } from "./lib/marketing/leadMapping";
import { adLineage, MetaError, type Fetch, type MetaApp } from "./lib/marketing/meta";
import { switchedOnHere } from "./lib/marketing/metaCapabilities";
import { appFor, fetcherFor, grantBinding, grantsOnPage, liveGrant, type Grant } from "./lib/marketing/metaGrants";
import { isTestLead, leadForms, leadsBetween, pageAccess, readLead, readLeadSource, subscribedFields, subscribeToLeads, unsubscribeFromLeads, type LeadForm, type LeadNotice, type LeadSource, type RawLead } from "./lib/marketing/metaLeads";
import { campaignsLaunchedAs } from "./lib/marketing/records";
import { DELIVERY_SOURCES, formConsentValidator, type DeliveryState } from "./lib/marketing/schema";
import { AGENT_PROFILES } from "./lib/departments";
import { seal, unseal } from "./lib/recruiter/secrets";
import { isManager, isOwner } from "./lib/roles";
import { setNext } from "./lib/sales/agentOpportunity";
import { SERVICE_KINDS } from "./lib/sales/agentSchema";
import { opportunityByKey, type Consent } from "./lib/sales/intake";
import { enqueueRun } from "./lib/sales/runs";
import { literals } from "./lib/statuses";
import { noteGrant } from "./marketingMetaAccess";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "marketing" });

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** After each failed read. Meta itself retries a refused notice for 36 hours; this covers reading the lead. */
export const RETRY_AFTER = [MINUTE, 5 * MINUTE, 30 * MINUTE, 2 * HOUR, 12 * HOUR] as const;
export const MAX_ATTEMPTS = RETRY_AFTER.length + 1;
/** Sales may start on its own only on a lead this new. */
const FRESH = DAY;
/** Meta keeps a form's leads for 90 days. */
const HISTORY = 90 * DAY;
const PREVIEW_LEADS = 500;
/** How long a delivery's record is kept once it is settled. The inquiry it made is Sales' own. */
const KEEP = 90 * DAY;
const MARKETING: Actor = { kind: "agent", agent: "marketing" };
const FORMS_PATH = "/app/agents/marketing/results?view=forms";

type Delivery = Doc<"marketingLeadDeliveries">;
type Form = Doc<"marketingLeadForms">;

// ── A notice arrives ──────────────────────────────────────────────────────────────────────────────

const noticeValidator = v.object({ leadId: v.string(), pageId: v.string(), formId: v.string(), adId: v.optional(v.string()), adSetId: v.optional(v.string()), createdAt: v.union(v.number(), v.null()) });

const deliveryOf = (ctx: MutationCtx, companyId: Id<"companies">, leadId: string) =>
  ctx.db
    .query("marketingLeadDeliveries")
    .withIndex("by_company_lead", (q) => q.eq("companyId", companyId).eq("leadId", leadId))
    .first();

/** The form as one company uses it. One company at most has a form in use (`saveForm`). */
async function formOf(ctx: MutationCtx, companyId: Id<"companies">, pageId: string, formId: string): Promise<Form | null> {
  const rows = await ctx.db.query("marketingLeadForms").withIndex("by_form", (q) => q.eq("pageId", pageId).eq("formId", formId)).take(50);
  return rows.find((row) => row.companyId === companyId) ?? null;
}
const inUse = (form: Form | null): form is Form => form !== null && (form.state === "active" || form.state === "needs_review");

/**
 * Meta's signed notices, written down before Meta is answered (convex/http.ts). The company is found from the Page and the
 * form, never from the notice. The same lead twice changes nothing. A form nobody chose is kept waiting, not guessed.
 */
export const receive = internalMutation({
  args: { notices: v.array(noticeValidator) },
  handler: async (ctx, args) => {
    let written = 0;
    let repeated = 0;
    let unknown = 0;
    const now = Date.now();
    for (const notice of args.notices.slice(0, 1000) as LeadNotice[]) {
      const grants = await grantsOnPage(ctx, notice.pageId);
      if (!grants.length) {
        unknown += 1;
        continue;
      }
      const found = await Promise.all(grants.map(async (grant) => ({ grant, form: await formOf(ctx, grant.companyId, notice.pageId, notice.formId) })));
      const chosen = found.filter((f) => inUse(f.form));
      for (const { grant, form } of chosen.length ? chosen.slice(0, 1) : found) {
        if (await deliveryOf(ctx, grant.companyId, notice.leadId)) {
          repeated += 1;
          continue;
        }
        const paused = form?.state === "paused";
        const ready = inUse(form);
        const deliveryId = await ctx.db.insert("marketingLeadDeliveries", {
          companyId: grant.companyId,
          leadId: notice.leadId,
          pageId: notice.pageId,
          formId: notice.formId,
          ...(notice.adId ? { adId: notice.adId } : {}),
          ...(notice.adSetId ? { adSetId: notice.adSetId } : {}),
          how: "webhook",
          state: ready ? "queued" : "unassigned",
          attempts: 0,
          ...(ready ? {} : { problem: paused ? "This form is paused." : "Nobody has chosen where this form's leads go." }),
          ...(notice.createdAt ? { submittedAt: notice.createdAt } : {}),
          receivedAt: now,
          updatedAt: now,
        });
        written += 1;
        if (ready) await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.retrieve, { deliveryId });
        else await formWaiting(ctx, grant, notice.formId, form);
      }
    }
    return { written, repeated, unknown };
  },
});

/** A lead came from a form nobody chose: the Owner and Managers hear once per form, and its other leads wait with it. */
async function formWaiting(ctx: MutationCtx, grant: Grant, formId: string, form: Form | null) {
  if (form?.state === "paused") return;
  await noticeInApp(ctx, { companyId: grant.companyId, kind: "needs_information", agent: "marketing", headline: `Leads are waiting from ${form?.name ? `"${form.name}"` : "a new Meta form"}`, summary: "Choose what this form is for and its leads go to Sales. Nothing is lost while they wait.", target: { table: "companies", id: grant.companyId, label: "Meta forms", href: FORMS_PATH }, key: `meta-form-waiting:${formId}` });
  // The form may be new since the last look: its name and questions are fetched so it can be chosen.
  if (!form) await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.readForms, { grantId: grant._id });
}

// ── Reading one lead ─────────────────────────────────────────────────────────────────────────────

type Claimed = { ok: false } | { ok: true; leadId: string; pageId: string; formId: string; adId: string | null; grantId: Id<"marketingMetaGrants">; companyId: Id<"companies">; sealedPageToken: string; simulated: boolean; checkTest: boolean; reporting: { connectionId: Id<"marketingConnections">; sealedToken: string } | null };

async function settle(ctx: MutationCtx, delivery: Delivery, state: DeliveryState, problem?: string, extra: Partial<Delivery> = {}) {
  const now = Date.now();
  await ctx.db.patch(delivery._id, { ...extra, state, problem: problem?.slice(0, 300), nextAt: undefined, ...(state === "done" || state === "test" ? { doneAt: now } : {}), updatedAt: now });
}

/** Checked again now: the plan, the switch, the Page's connection and who the form belongs to. One reader at a time. */
export const claim = internalMutation({
  args: { deliveryId: v.id("marketingLeadDeliveries") },
  handler: async (ctx, args): Promise<Claimed> => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || (delivery.state !== "queued" && delivery.state !== "retry")) return { ok: false };
    const company = await ctx.db.get(delivery.companyId);
    if (!company || company.deletedAt || company.closingAt) {
      await settle(ctx, delivery, "held", "The company's account is closing.");
      return { ok: false };
    }
    const grant = (await grantsOnPage(ctx, delivery.pageId)).find((g) => g.companyId === delivery.companyId) ?? null;
    if (!switchedOnHere("leads") && !grant?.simulated) return hold(ctx, delivery, "Lead delivery is switched off for now. This lead waits.");
    const workspace = workspaceState(company);
    if (!workspace.ok) return hold(ctx, delivery, "Your plan doesn't include Marketing now, so this lead waits.");
    if (company.suspendedAt) return hold(ctx, delivery, "The account is suspended, so this lead waits.");
    if (!grant?.sealedPageToken) return hold(ctx, delivery, "This Page isn't connected any more. Reconnect it to read this lead.");
    const form = await formOf(ctx, delivery.companyId, delivery.pageId, delivery.formId);
    if (!inUse(form)) {
      await settle(ctx, delivery, "unassigned", "Nobody has chosen where this form's leads go.");
      return { ok: false };
    }
    if (delivery.attempts >= MAX_ATTEMPTS) {
      await settle(ctx, delivery, "failed", delivery.problem ?? "Meta couldn't be read after several tries.");
      return { ok: false };
    }
    const reporting = await currentMeta(ctx, delivery.companyId);
    // A reader that dies leaves its lead "reading"; the sweep looks at it again after this.
    await ctx.db.patch(delivery._id, { state: "reading", attempts: delivery.attempts + 1, nextAt: Date.now() + 10 * MINUTE, updatedAt: Date.now() });
    return { ok: true, leadId: delivery.leadId, pageId: delivery.pageId, formId: delivery.formId, adId: delivery.adId ?? null, grantId: grant._id, companyId: delivery.companyId, sealedPageToken: grant.sealedPageToken, simulated: grant.simulated ?? false, checkTest: form.provenAt === undefined, reporting: reporting?.status === "connected" && reporting.sealedToken ? { connectionId: reporting._id, sealedToken: reporting.sealedToken } : null };
  },
});

async function hold(ctx: MutationCtx, delivery: Delivery, why: string): Promise<{ ok: false }> {
  await settle(ctx, delivery, "held", why);
  return { ok: false };
}

const leadValidator = v.object({ id: v.string(), formId: v.string(), createdAt: v.union(v.number(), v.null()), answers: v.array(v.object({ name: v.string(), values: v.array(v.string()) })), checked: v.array(v.string()) });
const sourceValidator = v.object({ organic: v.union(v.boolean(), v.null()), platform: v.union(v.string(), v.null()), adId: v.union(v.string(), v.null()), adSetId: v.union(v.string(), v.null()), campaignId: v.union(v.string(), v.null()), campaignName: v.union(v.string(), v.null()) });

/** What stopped a read, as what happens next. Nothing Meta said reaches a screen unless it is already in plain words. */
function failureOf(error: unknown): { retry: boolean; lost: boolean; words: string } {
  if (!(error instanceof MetaError)) return { retry: true, lost: false, words: "Meta could not be read just now." };
  if (error.kind === "auth") return { retry: false, lost: true, words: "Meta no longer accepts Selestial's access to this Page. The Owner reconnects it, then this lead can be read." };
  if (error.kind === "forbidden") return { retry: false, lost: false, words: "Meta refused this lead. In Meta Business settings, open Integrations › Leads access and give Selestial access to this Page's leads, then try again." };
  if (error.kind === "not_found") return { retry: false, lost: false, words: "Meta doesn't have this lead any more. Meta keeps leads for 90 days, and a lead can be deleted there." };
  if (error.kind === "invalid") return { retry: false, lost: false, words: "Meta couldn't answer for this lead." };
  return { retry: true, lost: false, words: error.kind === "rate_limited" ? "Meta asked Selestial to slow down." : "Meta had a problem." };
}

export const retrieve = internalAction({
  args: { deliveryId: v.id("marketingLeadDeliveries") },
  handler: async (ctx, args): Promise<null> => {
    const claimed: Claimed = await ctx.runMutation(internal.marketingLeadDelivery.claim, { deliveryId: args.deliveryId });
    if (!claimed.ok) return null;
    const fail = (problem: string, retry: boolean, lost = false) => ctx.runMutation(internal.marketingLeadDelivery.readFailed, { deliveryId: args.deliveryId, grantId: claimed.grantId, problem, retry, lost });
    const app = appFor(claimed);
    const token = app ? await unseal(claimed.sealedPageToken, grantBinding(claimed.grantId)) : null;
    if (!app || !token) {
      await fail(app ? "The stored access to this Page can't be opened here. The Owner reconnects it." : "Selestial's Meta app isn't set up on this deployment.", false, Boolean(app));
      return null;
    }
    const fetcher = fetcherFor(claimed);
    try {
      const lead = await readLead(app, token, claimed.leadId, fetcher);
      // Meta's answer has to be for this lead on this form: an id that leads elsewhere is not filed here.
      if (lead.id !== claimed.leadId || lead.formId !== claimed.formId) {
        await fail("Meta answered for a different lead or form, so nothing was filed.", false);
        return null;
      }
      const source = await readLeadSource(app, token, claimed.leadId, fetcher);
      const test = looksLikeTest(lead) || (claimed.checkTest && (await isTestLead(app, token, claimed.formId, claimed.leadId, fetcher).catch(() => false)));
      await ctx.runMutation(internal.marketingLeadDelivery.file, { deliveryId: args.deliveryId, lead, source: await resolveCampaign(app, claimed, source, fetcher), test });
    } catch (error) {
      const out = failureOf(error);
      await fail(out.words, out.retry, out.lost);
    }
    return null;
  },
});

/**
 * The campaign, when Meta didn't name it on the lead: the notice named the ad, and the read-only reporting connection knows
 * which campaign an ad is in. When neither says, it stays unknown.
 */
async function resolveCampaign(app: MetaApp, claimed: Extract<Claimed, { ok: true }>, source: LeadSource | null, fetcher?: Fetch): Promise<LeadSource> {
  const known: LeadSource = source ?? { organic: null, platform: null, adId: null, adSetId: null, campaignId: null, campaignName: null };
  const adId = known.adId ?? claimed.adId;
  if (known.campaignId || known.organic === true || !adId || !claimed.reporting) return { ...known, adId };
  const token = await unseal(claimed.reporting.sealedToken, `marketing-meta:${claimed.reporting.connectionId}`);
  if (!token) return { ...known, adId };
  const lineage = await adLineage(app, token, adId, fetcher).catch(() => null);
  return { ...known, adId, adSetId: known.adSetId ?? lineage?.adSetId ?? null, campaignId: lineage?.campaignId ?? null };
}

export const readFailed = internalMutation({
  args: { deliveryId: v.id("marketingLeadDeliveries"), grantId: v.id("marketingMetaGrants"), problem: v.string(), retry: v.boolean(), lost: v.boolean() },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.state !== "reading") return null;
    if (args.lost) await noteGrant(ctx, args.grantId, { ok: false, lost: true, problem: args.problem });
    const wait = RETRY_AFTER[delivery.attempts - 1];
    if (args.retry && wait !== undefined) {
      const nextAt = Date.now() + wait;
      await ctx.db.patch(delivery._id, { state: "retry", problem: args.problem.slice(0, 300), nextAt, updatedAt: Date.now() });
      await ctx.scheduler.runAt(nextAt, internal.marketingLeadDelivery.retrieve, { deliveryId: delivery._id });
      return null;
    }
    await settle(ctx, delivery, "failed", args.problem);
    await noticeInApp(ctx, { companyId: delivery.companyId, kind: "failed", agent: "marketing", headline: "A Meta lead couldn't be read", summary: args.problem, target: { table: "companies", id: delivery.companyId, label: "Meta leads", href: FORMS_PATH }, key: `meta-lead-failed:${delivery.pageId}:${new Date().toISOString().slice(0, 10)}` });
    return null;
  },
});

// ── Into Sales ───────────────────────────────────────────────────────────────────────────────────

export const REVIEW_WORDS = {
  no_contact: "No email or phone number that can be read.",
  no_permission: "No permission to text or email was recorded on the form.",
  form_changed: "The form's questions changed since you matched them.",
  no_campaign: "Meta's campaign isn't one you follow here.",
  maybe_customer: "They may already be a customer.",
} as const;

/** The permission this lead gave: a box the Owner matched, that this person ticked, on a channel they gave an address for. */
function consentFrom(form: Form, lead: Pick<RawLead, "id" | "checked">, contact: { email?: string; phone?: string }): Consent[] {
  return form.consents
    .filter((c) => lead.checked.includes(c.checkboxKey) && (c.channel === "email" ? contact.email : contact.phone))
    .map((c) => ({ channel: c.channel, source: "web_form" as const, evidence: `Ticked this box on the Meta form "${form.name}" (lead ${lead.id}).`, disclosureText: c.wording }));
}

export const file = internalMutation({
  args: { deliveryId: v.id("marketingLeadDeliveries"), lead: leadValidator, source: sourceValidator, test: v.boolean() },
  handler: async (ctx, args) => {
    const delivery = await ctx.db.get(args.deliveryId);
    if (!delivery || delivery.state !== "reading") return null;
    const company = await ctx.db.get(delivery.companyId);
    const grant = (await grantsOnPage(ctx, delivery.pageId)).find((g) => g.companyId === delivery.companyId) ?? null;
    const form = await formOf(ctx, delivery.companyId, delivery.pageId, delivery.formId);
    // The Owner changed something while Meta was being read: the lead isn't filed under a choice they took back.
    if (!company || !grant || !workspaceState(company).ok) return hold(ctx, delivery, "The connection changed while this lead was being read. It waits.");
    if (!inUse(form) || args.lead.formId !== form.formId) {
      await settle(ctx, delivery, "unassigned", "Nobody has chosen where this form's leads go.");
      return null;
    }
    const now = Date.now();
    await noteGrant(ctx, grant._id, { ok: true });
    if (grant.provenAt === undefined) await ctx.db.patch(grant._id, { provenAt: now });
    const { source } = args;
    const facts = { ...(source.adId ? { adId: source.adId } : {}), ...(source.adSetId ? { adSetId: source.adSetId } : {}), ...(source.campaignId ? { externalCampaignId: source.campaignId } : {}), ...(source.campaignName ? { campaignName: source.campaignName } : {}), ...(source.platform ? { platform: source.platform } : {}), ...(args.lead.createdAt ? { submittedAt: args.lead.createdAt } : {}) };
    if (args.test) {
      await ctx.db.patch(form._id, { provenAt: now, updatedAt: now });
      await settle(ctx, delivery, "test", undefined, { ...facts, origin: "unknown" });
      return null;
    }
    const out = await fileLead(ctx, { company, form, lead: args.lead, source, how: delivery.how, receivedAt: args.lead.createdAt ?? delivery.submittedAt ?? delivery.receivedAt });
    await ctx.db.patch(form._id, { provenAt: form.provenAt ?? now, lastLeadAt: now, updatedAt: now });
    await settle(ctx, delivery, "done", undefined, { ...facts, origin: out.origin, review: out.review, opportunityId: out.opportunityId, ...(out.campaignId ? { campaignId: out.campaignId } : {}) });
    return null;
  },
});

/** The campaign Selestial made this very ad for: known from its own records when Meta names only the ad. */
async function campaignWithAd(ctx: MutationCtx, companyId: Id<"companies">, adId: string): Promise<Doc<"marketingCampaigns"> | null> {
  const launched = await ctx.db.query("marketingCampaigns").withIndex("by_company_state", (q) => q.eq("companyId", companyId).eq("state", "launched")).take(200);
  return launched.find((c) => c.execution?.meta?.adId === adId) ?? null;
}

type Filed = { created: boolean; opportunityId: Id<"salesOpportunities">; campaignId: Id<"marketingCampaigns"> | null; origin: "ad" | "organic" | "unknown"; review: string[] };

async function fileLead(ctx: MutationCtx, input: { company: Doc<"companies">; form: Form; lead: RawLead; source: LeadSource; how: Delivery["how"]; receivedAt: number }): Promise<Filed> {
  const { company, form, lead, source } = input;
  const now = Date.now();
  const receivedAt = Math.min(input.receivedAt, now);
  const mapped = mapLead(lead, { mapping: form.mapping, questions: form.questions, kind: form.kind ?? "residential", at: receivedAt });
  const consent = consentFrom(form, lead, mapped);
  // Only Meta's own campaign or ad id finds a campaign. A lead Meta calls organic is credited to none.
  const origin = source.organic === true ? "organic" : source.campaignId || source.adId ? "ad" : "unknown";
  const campaign = origin !== "ad" ? null : source.campaignId ? ((await campaignsLaunchedAs(ctx, company._id, source.campaignId))[0] ?? null) : await campaignWithAd(ctx, company._id, source.adId!);
  const { opportunity, created } = await fileMetaLead(ctx, company, {
    leadId: lead.id,
    how: input.how,
    name: mapped.name,
    ...(mapped.email ? { email: mapped.email } : {}),
    ...(mapped.phone ? { phone: mapped.phone } : {}),
    ...(mapped.postalCode ? { postalCode: mapped.postalCode } : {}),
    ...(mapped.city ? { city: mapped.city } : {}),
    answers: [...(mapped.company && mapped.company !== mapped.name ? [{ question: "Business", answer: mapped.company }] : []), ...mapped.answers],
    facts: mapped.facts,
    ...(mapped.timing ? { timing: mapped.timing } : {}),
    kind: mapped.kind,
    formName: form.name,
    campaign,
    ...(source.campaignName ? { campaignName: source.campaignName } : {}),
    origin,
    receivedAt,
    consent,
    actor: MARKETING,
  });
  const done = { created, opportunityId: opportunity._id, campaignId: campaign?._id ?? null, origin } as const;
  // Already in Sales from a file or an earlier delivery: that inquiry stands, and nobody is told twice.
  if (!created) return { ...done, review: [] };

  const review: string[] = [];
  if (!mapped.email && !mapped.phone) review.push(REVIEW_WORDS.no_contact);
  else if (!consent.length) review.push(REVIEW_WORDS.no_permission);
  if (mapped.unknown.length || form.state === "needs_review") review.push(REVIEW_WORDS.form_changed);
  if (opportunity.agent.match === "needs_review") review.push(REVIEW_WORDS.maybe_customer);
  const stops = review.length > 0;
  if (origin === "ad" && !campaign) review.push(REVIEW_WORDS.no_campaign);

  const owner = form.ownerMemberId ? await ctx.db.get(form.ownerMemberId) : null;
  const assigned = owner && owner.companyId === company._id && owner.status === "active" ? owner : null;
  if (assigned) await ctx.db.patch(opportunity._id, { ownerMemberId: assigned._id });
  const who = mapped.name || mapped.email || mapped.phone || "Someone";
  const mayStart = form.followUp === "sales" && input.how === "webhook" && now - receivedAt < FRESH && !stops && AGENT_PROFILES.sales.built && agentVerdict(company, "sales").ok;
  if (mayStart) await enqueueRun(ctx, opportunity, { trigger: "inquiry", key: `inquiry:${opportunity._id}` });
  else if (opportunity.agent.match !== "needs_review")
    await setNext(
      ctx,
      opportunity,
      { what: stops ? `Read ${who}'s Meta lead and decide how to reply. ${review.filter((r) => r !== REVIEW_WORDS.no_campaign).join(" ")}` : input.how === "webhook" ? `Read ${who}'s Meta lead and reply. This form waits for a person.` : `${who}'s Meta lead came from ${input.how === "backfill" ? "your history" : "the daily check for missed leads"}. Decide whether to reply.`, by: "owner", dueAt: now + 60 * MINUTE },
      MARKETING,
    );
  // Leads from history are listed where they were asked for; nobody is told about each one.
  if (input.how !== "backfill")
    await noticeInApp(ctx, {
      companyId: company._id,
      kind: "needs_information",
      agent: "sales",
      headline: `New lead from ${source.platform === "instagram" || source.platform === "ig" ? "Instagram" : "Facebook"}: ${who}`,
      summary: [campaign ? `Campaign "${campaign.name}".` : source.campaignName ? `Campaign "${source.campaignName}".` : "", `Form "${form.name}".`, stops ? review[0] : mayStart ? "Sales is reading it." : "It waits for a person."].filter(Boolean).join(" "),
      target: { table: "salesOpportunities", id: opportunity._id, label: who, href: `/app/agents/sales/pipeline?open=${opportunity._id}` },
      key: metaLeadKey(lead.id),
      ...(assigned ? { only: [assigned._id] } : {}),
    });
  await recordEvent(ctx, { companyId: company._id, type: "marketing.meta_lead_filed", actor: MARKETING, subject: { table: "salesOpportunities", id: opportunity._id }, data: { how: input.how, origin, matched: Boolean(campaign), consent: consent.length > 0 } });
  return { ...done, review };
}

// ── The Page's own notices ───────────────────────────────────────────────────────────────────────

async function pageWork(ctx: ActionCtx, grantId: Id<"marketingMetaGrants">) {
  const row = await ctx.runQuery(internal.marketingMetaAccess.access, { grantId });
  const app = appFor(row);
  if (!row || !app || row.capability !== "leads" || !row.assetId) return null;
  const open = async (sealed: string | null) => (sealed ? unseal(sealed, grantBinding(grantId)) : null);
  return { row, app, pageId: row.assetId, fetcher: fetcherFor(row), person: await open(row.sealedToken), page: await open(row.sealedPageToken) };
}

/** Right after the Owner picks a Page: its own access, its lead notices turned on and read back, and its forms. */
export const setUpPage = internalAction({
  args: { grantId: v.id("marketingMetaGrants") },
  handler: async (ctx, args): Promise<null> => {
    const work = await pageWork(ctx, args.grantId);
    if (!work) return null;
    const { app, pageId, fetcher } = work;
    try {
      const token = work.page ?? (work.person ? await pageAccess(app, work.person, pageId, fetcher) : null);
      if (!token) throw new MetaError("auth", "The stored Meta access can't be opened.");
      const sealed = work.page ? null : await seal(token, grantBinding(args.grantId));
      const before = await subscribedFields(app, token, pageId, fetcher);
      const had = before ?? [];
      // Kept so that ending this puts the Page back as it was. On a second look, what was kept the first time stands.
      const kept = work.row.kept.length ? work.row.kept : had.filter((f) => f !== "leadgen");
      await ctx.runMutation(internal.marketingLeadDelivery.noticesRead, { grantId: args.grantId, ...(sealed ? { sealedPageToken: sealed } : {}), state: "pending", kept, problem: null });
      if (!had.includes("leadgen")) await subscribeToLeads(app, token, pageId, had, fetcher);
      const after = await subscribedFields(app, token, pageId, fetcher);
      const on = after?.includes("leadgen") ?? false;
      await ctx.runMutation(internal.marketingLeadDelivery.noticesRead, { grantId: args.grantId, state: on ? "on" : "failed", kept, problem: on ? null : "Meta didn't turn on this Page's lead notices. In the Page's settings, check that apps are allowed, then try again." });
    } catch (error) {
      const out = failureOf(error);
      const words = error instanceof MetaError && error.kind === "forbidden" ? "Meta refused to send this Page's leads. The person who connects needs the Ads task on the Page, and Selestial needs access under Leads access in Meta Business settings." : out.lost ? "Meta no longer accepts this sign-in. The Owner reconnects the Page." : "Meta couldn't turn on this Page's lead notices just now. Try again in a few minutes.";
      await ctx.runMutation(internal.marketingLeadDelivery.noticesRead, { grantId: args.grantId, state: "failed", kept: work.row.kept, problem: words });
      if (out.lost) await ctx.runMutation(internal.marketingMetaAccess.note, { grantId: args.grantId, problem: words, lost: true });
    }
    await ctx.runAction(internal.marketingLeadDelivery.readForms, { grantId: args.grantId });
    return null;
  },
});

export const noticesRead = internalMutation({
  args: { grantId: v.id("marketingMetaGrants"), sealedPageToken: v.optional(v.string()), state: v.union(v.literal("pending"), v.literal("on"), v.literal("off"), v.literal("failed")), kept: v.array(v.string()), problem: v.union(v.string(), v.null()) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.grantId);
    if (!row || row.status !== "connected") return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { ...(args.sealedPageToken ? { sealedPageToken: args.sealedPageToken } : {}), subscription: { state: args.state, kept: args.kept.slice(0, 60), checkedAt: now, ...(args.problem ? { problem: args.problem } : {}) }, updatedAt: now });
    return null;
  },
});

/**
 * Takes Selestial's lead notices off a Page a company disconnected, unless another company here still uses that Page.
 * Notices the app had for other reasons stay. The Page's access is thrown away afterwards whatever Meta said.
 */
export const leavePage = internalAction({
  args: { grantId: v.id("marketingMetaGrants") },
  handler: async (ctx, args): Promise<null> => {
    const row = await ctx.runQuery(internal.marketingLeadDelivery.leaving, { grantId: args.grantId });
    const app = appFor(row);
    if (row && app && !row.stillUsed) {
      const token = await unseal(row.sealedPageToken, grantBinding(args.grantId));
      if (token) {
        const fetcher = fetcherFor(row);
        await subscribedFields(app, token, row.pageId, fetcher)
          .then((now) => unsubscribeFromLeads(app, token, row.pageId, [...new Set([...row.kept, ...(now ?? [])])].filter((f) => f !== "leadgen"), fetcher))
          .catch(() => undefined);
      }
    }
    await ctx.runMutation(internal.marketingMetaAccess.forget, { grantId: args.grantId });
    return null;
  },
});

export const leaving = internalQuery({
  args: { grantId: v.id("marketingMetaGrants") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.grantId);
    if (!row || row.status !== "disconnected" || !row.sealedPageToken || !row.assetId) return null;
    return { pageId: row.assetId, sealedPageToken: row.sealedPageToken, kept: row.subscription?.kept ?? [], simulated: row.simulated ?? false, stillUsed: (await grantsOnPage(ctx, row.assetId)).length > 0 };
  },
});

// ── Forms ────────────────────────────────────────────────────────────────────────────────────────

const metaFormValidator = v.object({ id: v.string(), name: v.string(), status: v.string(), locale: v.string(), questions: v.array(v.object({ key: v.string(), label: v.string(), type: v.string() })), checkboxes: v.array(v.object({ key: v.string(), wording: v.string() })) });

export const readForms = internalAction({
  args: { grantId: v.id("marketingMetaGrants") },
  handler: async (ctx, args): Promise<null> => {
    const work = await pageWork(ctx, args.grantId);
    if (!work) return null;
    try {
      if (!work.page) throw new MetaError("auth", "The stored Page access can't be opened.");
      const forms = await leadForms(work.app, work.page, work.pageId, work.fetcher);
      await ctx.runMutation(internal.marketingLeadDelivery.formsRead, { grantId: args.grantId, pageId: work.pageId, forms });
    } catch (error) {
      const out = failureOf(error);
      await ctx.runMutation(internal.marketingLeadDelivery.formsFailed, { grantId: args.grantId, problem: error instanceof MetaError && error.kind === "forbidden" ? "Meta refused to list this Page's forms. The person who connects needs the Ads task on the Page." : out.lost ? "Meta no longer accepts this sign-in. The Owner reconnects the Page." : "Meta couldn't list this Page's forms just now." });
    }
    return null;
  },
});

export const formsFailed = internalMutation({
  args: { grantId: v.id("marketingMetaGrants"), problem: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.grantId);
    if (row?.status === "connected") await ctx.db.patch(row._id, { formsProblem: args.problem, updatedAt: Date.now() });
    return null;
  },
});

/** The Page's forms as Meta lists them now. A new one starts unassigned. A form whose questions changed is looked at again. */
export const formsRead = internalMutation({
  args: { grantId: v.id("marketingMetaGrants"), pageId: v.string(), forms: v.array(metaFormValidator) },
  handler: async (ctx, args) => {
    const grant = await ctx.db.get(args.grantId);
    if (!grant || grant.status !== "connected" || grant.assetId !== args.pageId) return null;
    const now = Date.now();
    for (const form of args.forms.slice(0, 200) as LeadForm[]) {
      const held = await formOf(ctx, grant.companyId, args.pageId, form.id);
      const fields = { name: form.name, metaStatus: form.status, locale: form.locale, questions: form.questions, checkboxes: form.checkboxes, updatedAt: now };
      if (!held) {
        await ctx.db.insert("marketingLeadForms", { companyId: grant.companyId, pageId: args.pageId, formId: form.id, ...fields, state: "unassigned", mapping: suggestMapping(form.questions), followUp: "review", consents: [], createdAt: now });
        continue;
      }
      const changed = held.mappedKey !== undefined && held.mappedKey !== questionsKey(form.questions);
      const newly = changed && held.state === "active";
      await ctx.db.patch(held._id, { ...fields, ...(newly ? { state: "needs_review" as const } : {}), ...(held.mappedKey === undefined ? { mapping: suggestMapping(form.questions) } : {}) });
      if (newly) await noticeInApp(ctx, { companyId: grant.companyId, kind: "needs_information", agent: "marketing", headline: `"${form.name}" asks different questions now`, summary: "Its leads still arrive and wait for a person. Check what each question means so Sales can use them again.", target: { table: "companies", id: grant.companyId, label: form.name, href: FORMS_PATH }, key: `meta-form-changed:${form.id}:${questionsKey(form.questions).length}:${now - (now % DAY)}` });
    }
    await ctx.db.patch(grant._id, { formsReadAt: now, formsProblem: undefined, updatedAt: now });
    return null;
  },
});

export const refreshForms = managerMutation({
  args: {},
  handler: async (ctx) => {
    requireWorkspace(ctx.company);
    const grant = await liveGrant(ctx, ctx.companyId, "leads");
    if (!grant || grant.status !== "connected") throw userError("No Page is connected for leads.");
    // The notices are looked at too: this is the button for when leads stopped.
    await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.setUpPage, { grantId: grant._id });
    return null;
  },
});

/** Says what a form is for. Its waiting leads then go to Sales, as leads that waited: nobody is contacted on their own. */
export const saveForm = managerMutation({
  fullPlan: true,
  args: {
    formId: v.id("marketingLeadForms"),
    mapping: v.array(v.object({ key: v.string(), field: literals(LEAD_FIELDS) })),
    kind: literals(SERVICE_KINDS),
    ownerMemberId: v.optional(v.id("members")),
    followUp: v.union(v.literal("review"), v.literal("sales")),
    consents: v.array(formConsentValidator),
  },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const form = await owned(ctx, args.formId);
    const grant = await liveGrant(ctx, ctx.companyId, "leads");
    if (!grant || grant.assetId !== form.pageId) throw userError("This form's Page isn't connected now.");
    const problem = mappingProblem(form.questions, args.mapping);
    if (problem) throw userError(problem);
    if (args.ownerMemberId) {
      const member = await ctx.db.get(args.ownerMemberId);
      if (!member || member.companyId !== ctx.companyId || member.status !== "active") throw userError("Choose someone on your team.");
    }
    const boxes = new Set(form.checkboxes.map((c) => c.key));
    const consents = args.consents.map((c) => ({ checkboxKey: c.checkboxKey.trim().slice(0, 120), channel: c.channel, wording: c.wording.replace(/\s+/g, " ").trim().slice(0, 1000) }));
    for (const c of consents) {
      if (boxes.size && !boxes.has(c.checkboxKey)) throw userError("That checkbox isn't on the form any more. Refresh the forms and look again.");
      if (c.wording.length < 20) throw userError("Give the exact words beside the checkbox. They are the record of what people agreed to.");
    }
    if (args.followUp === "sales" && !consents.length) throw userError("Sales can only write first to people who gave permission. Match the checkbox on the form that gives it, or have a person reply.");
    // One company at a time takes a form's leads. Nothing is said about who has it.
    const taken = (await ctx.db.query("marketingLeadForms").withIndex("by_form", (q) => q.eq("pageId", form.pageId).eq("formId", form.formId)).take(50)).find((other) => other.companyId !== ctx.companyId && inUse(other));
    if (taken && (await grantsOnPage(ctx, form.pageId)).some((g) => g.companyId === taken.companyId)) throw userError("This form's leads already go to another Selestial company. Stop using it there first, so a lead is never sent to two places.");
    const now = Date.now();
    await ctx.db.patch(form._id, { mapping: args.mapping, mappedKey: questionsKey(form.questions), kind: args.kind, ownerMemberId: args.ownerMemberId, followUp: args.followUp, consents, state: "active", activatedAt: form.activatedAt ?? now, reconciledAt: form.reconciledAt ?? now, updatedBy: ctx.member._id, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_form_saved", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { formId: form.formId, followUp: args.followUp, consent: consents.length > 0 } });
    const waiting = (await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_form", (q) => q.eq("companyId", ctx.companyId).eq("formId", form.formId)).order("desc").take(500)).filter((d) => d.state === "unassigned");
    for (const [i, d] of waiting.entries()) {
      await ctx.db.patch(d._id, { state: "queued", how: "reconcile", problem: undefined, attempts: 0, updatedAt: now });
      await ctx.scheduler.runAfter(i * 200, internal.marketingLeadDelivery.retrieve, { deliveryId: d._id });
    }
    return { waiting: waiting.length };
  },
});

export const pauseForm = managerMutation({
  windDown: true,
  args: { formId: v.id("marketingLeadForms") },
  handler: async (ctx, args) => {
    const form = await owned(ctx, args.formId);
    await ctx.db.patch(form._id, { state: "paused", updatedBy: ctx.member._id, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "marketing.meta_form_paused", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { formId: form.formId } });
    return null;
  },
});

// ── Trying again, by a person ────────────────────────────────────────────────────────────────────

const RETRYABLE: readonly DeliveryState[] = ["failed", "held", "retry", "unassigned"];

export const retryDelivery = managerMutation({
  fullPlan: true,
  args: { deliveryId: v.id("marketingLeadDeliveries") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    const delivery = await owned(ctx, args.deliveryId);
    if (!RETRYABLE.includes(delivery.state)) throw userError("This lead doesn't need another try.");
    const form = await formOf(ctx, ctx.companyId, delivery.pageId, delivery.formId);
    if (!inUse(form)) throw userError("Choose what this form is for first.");
    // A lead read again by hand is a person's to answer, however new it is.
    await ctx.db.patch(delivery._id, { state: "queued", how: delivery.how === "webhook" ? "reconcile" : delivery.how, attempts: 0, nextAt: undefined, problem: undefined, updatedAt: Date.now() });
    await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.retrieve, { deliveryId: delivery._id });
    return null;
  },
});

// ── History, asked for and previewed first ───────────────────────────────────────────────────────

const historyArgs = { formId: v.id("marketingLeadForms"), since: v.number(), until: v.number() };

/** Starts a look at what Meta still has for a form between two days. It brings nothing in: the counts come back first. */
export const previewHistory = ownerMutation({
  fullPlan: true,
  args: historyArgs,
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (ctx.support) throw userError("Only the Owner brings in earlier leads.");
    const form = await owned(ctx, args.formId);
    const grant = await liveGrant(ctx, ctx.companyId, "leads");
    if (!grant || grant.status !== "connected" || grant.assetId !== form.pageId) throw userError("This form's Page isn't connected now.");
    if (!inUse(form)) throw userError("Choose what this form is for first.");
    const now = Date.now();
    if (!(args.until > args.since)) throw userError("The end must be after the start.");
    if (args.since < now - HISTORY) throw userError("Meta keeps leads for 90 days. Choose a later start.");
    const runId = await ctx.db.insert("marketingRuns", { companyId: ctx.companyId, kind: "results_read", key: `meta-history:${form.formId}:${args.since}:${args.until}:${now}`, state: "queued", steps: [{ label: "Look at what Meta has", state: "running", at: now }], request: JSON.stringify({ formId: form._id, since: args.since, until: Math.min(args.until, now) }), origin: "member", requestedBy: ctx.member._id, attempts: 0, queuedAt: now });
    await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.readHistory, { runId, grantId: grant._id, bring: false });
    return runId;
  },
});

/** Brings in what the preview counted. Every lead waits for a person; none of them is written to by an agent. */
export const bringHistory = ownerMutation({
  fullPlan: true,
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    requireWorkspace(ctx.company);
    if (ctx.support) throw userError("Only the Owner brings in earlier leads.");
    const run = await owned(ctx, args.runId);
    if (!run.key.startsWith("meta-history:") || run.state !== "complete" || run.steps.length !== 1) throw userError("Look at what Meta has first.");
    const grant = await liveGrant(ctx, ctx.companyId, "leads");
    if (!grant || grant.status !== "connected") throw userError("The Page isn't connected now.");
    const now = Date.now();
    await ctx.db.patch(run._id, { state: "running", steps: [...run.steps, { label: "Bring them into Sales", state: "running", at: now }], startedAt: now });
    await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.readHistory, { runId: run._id, grantId: grant._id, bring: true });
    return null;
  },
});

export const readHistory = internalAction({
  args: { runId: v.id("marketingRuns"), grantId: v.id("marketingMetaGrants"), bring: v.boolean() },
  handler: async (ctx, args): Promise<null> => {
    const wanted = await ctx.runQuery(internal.marketingLeadDelivery.historyWanted, { runId: args.runId });
    const work = await pageWork(ctx, args.grantId);
    const fail = (why: string) => ctx.runMutation(internal.marketingLeadDelivery.historyDone, { runId: args.runId, error: why, found: 0, known: 0, complete: true, bring: args.bring });
    if (!wanted || !work?.page || work.pageId !== wanted.pageId) {
      await fail("The Page isn't connected any more.");
      return null;
    }
    try {
      const { leads, complete } = await leadsBetween(work.app, work.page, wanted.formId, wanted.since, wanted.until, Math.ceil(PREVIEW_LEADS / 100), work.fetcher);
      const known = await ctx.runMutation(internal.marketingLeadDelivery.takeListed, { companyId: work.row.companyId, pageId: work.pageId, formId: wanted.formId, how: "backfill", leads: leads.map((l) => ({ id: l.id, createdAt: l.createdAt })), write: args.bring });
      await ctx.runMutation(internal.marketingLeadDelivery.historyDone, { runId: args.runId, error: null, found: leads.length, known: known.known, complete, bring: args.bring });
    } catch (error) {
      await fail(failureOf(error).words);
    }
    return null;
  },
});

export const historyWanted = internalQuery({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run?.request) return null;
    const asked = JSON.parse(run.request) as { formId: string; since: number; until: number };
    const id = ctx.db.normalizeId("marketingLeadForms", asked.formId);
    const form = id ? await ctx.db.get(id) : null;
    return form && form.companyId === run.companyId ? { pageId: form.pageId, formId: form.formId, since: asked.since, until: asked.until } : null;
  },
});

export const historyDone = internalMutation({
  args: { runId: v.id("marketingRuns"), error: v.union(v.string(), v.null()), found: v.number(), known: v.number(), complete: v.boolean(), bring: v.boolean() },
  handler: async (ctx, args) => {
    const run = await ctx.db.get(args.runId);
    if (!run) return null;
    const now = Date.now();
    const words = args.bring ? `${args.found - args.known} brought into Sales, ${args.known} already there.` : `${args.found}${args.complete ? "" : " or more"} leads, ${args.known} already in Sales.`;
    const steps = run.steps.map((s, i) => (i === run.steps.length - 1 ? { ...s, state: args.error ? ("failed" as const) : ("done" as const), detail: args.error ?? words, at: now } : s));
    await ctx.db.patch(run._id, { state: args.error ? "failed" : "complete", steps, result: JSON.stringify({ found: args.found, known: args.known, complete: args.complete, brought: args.bring }), ...(args.error ? { error: args.error } : {}), finishedAt: now });
    return null;
  },
});

/** Leads Meta listed: which are already here, and (when asked) the others written down to be read like any delivery. */
export const takeListed = internalMutation({
  args: { companyId: v.id("companies"), pageId: v.string(), formId: v.string(), how: literals(DELIVERY_SOURCES), leads: v.array(v.object({ id: v.string(), createdAt: v.union(v.number(), v.null()) })), write: v.boolean() },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    const form = await formOf(ctx, args.companyId, args.pageId, args.formId);
    if (!company || !inUse(form) || !workspaceState(company).ok) return { known: 0, written: 0 };
    let known = 0;
    let written = 0;
    const now = Date.now();
    for (const lead of args.leads.slice(0, PREVIEW_LEADS)) {
      if (!/^\d{5,25}$/.test(lead.id)) continue;
      const held = await deliveryOf(ctx, args.companyId, lead.id);
      if (held || (await opportunityByKey(ctx, args.companyId, metaLeadKey(lead.id)))) {
        known += 1;
        continue;
      }
      if (!args.write) continue;
      const deliveryId = await ctx.db.insert("marketingLeadDeliveries", { companyId: args.companyId, leadId: lead.id, pageId: args.pageId, formId: args.formId, how: args.how, state: "queued", attempts: 0, ...(lead.createdAt ? { submittedAt: lead.createdAt } : {}), receivedAt: now, updatedAt: now });
      await ctx.scheduler.runAfter(written * 250, internal.marketingLeadDelivery.retrieve, { deliveryId });
      written += 1;
    }
    return { known, written };
  },
});

// ── The sweep: leads stuck, leads missed, old records ────────────────────────────────────────────

/** Every ten minutes: a lead whose reader stopped, or whose retry was lost, is read again; settled records older than 90 days go. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let again = 0;
    for (const state of ["reading", "retry"] as const) {
      const stuck = await ctx.db.query("marketingLeadDeliveries").withIndex("by_state_next", (q) => q.eq("state", state).lte("nextAt", now - 2 * MINUTE)).take(50);
      for (const row of stuck) {
        await ctx.db.patch(row._id, { state: "retry", nextAt: now + 10 * MINUTE, updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.retrieve, { deliveryId: row._id });
        again += 1;
      }
    }
    // A lead no reader ever took: its job died before it began. Within a day it is read now. After that a person decides, from
    // the list of leads that need someone, because reading it may write to someone who asked long ago.
    const waiting = await ctx.db.query("marketingLeadDeliveries").withIndex("by_state_next", (q) => q.eq("state", "queued")).take(200);
    for (const row of waiting) {
      if (row.updatedAt >= now - 20 * MINUTE) continue;
      if (now - row.updatedAt > DAY) {
        await settle(ctx, row, "failed", "Selestial never read this lead. Try again to read it now.");
        continue;
      }
      await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.retrieve, { deliveryId: row._id });
      again += 1;
    }
    const old = await ctx.db.query("marketingLeadDeliveries").order("asc").take(100);
    for (const row of old) if (now - row.updatedAt > KEEP && ["done", "test", "failed", "unassigned", "held"].includes(row.state)) await ctx.db.delete(row._id);
    return { again };
  },
});

/**
 * Leads that were held (the Page was disconnected, the plan had lapsed, delivery was switched off) go on by themselves once nothing
 * holds them. They waited, so a person answers them: nobody is written to on their own days late.
 */
async function releaseHeld(ctx: MutationCtx, now: number, cursor: string | null): Promise<number> {
  // A lead stays held for as long as its company's Page is disconnected or its plan is off: the list is read to the end, a page at a time.
  const rows = await ctx.db.query("marketingLeadDeliveries").withIndex("by_state_next", (q) => q.eq("state", "held")).paginate({ cursor, numItems: 100 });
  if (!rows.isDone) await ctx.scheduler.runAfter(0, internal.marketingLeadDelivery.releaseMore, { cursor: rows.continueCursor });
  let released = 0;
  for (const row of rows.page) {
    const company = await ctx.db.get(row.companyId);
    if (!company || company.deletedAt || company.closingAt || company.suspendedAt || !workspaceState(company).ok) continue;
    const grant = (await grantsOnPage(ctx, row.pageId)).find((g) => g.companyId === row.companyId);
    if (grant?.status !== "connected" || !grant.sealedPageToken || !inUse(await formOf(ctx, row.companyId, row.pageId, row.formId))) continue;
    await ctx.db.patch(row._id, { state: "queued", how: row.how === "webhook" ? "reconcile" : row.how, attempts: 0, nextAt: undefined, problem: undefined, updatedAt: now });
    await ctx.scheduler.runAfter(released * 250, internal.marketingLeadDelivery.retrieve, { deliveryId: row._id });
    released += 1;
  }
  return released;
}

export const releaseMore = internalMutation({
  args: { cursor: v.string() },
  handler: async (ctx, args): Promise<number> => releaseHeld(ctx, Date.now(), args.cursor),
});

/** Once a day per form in use: Meta's list for the last three days against what arrived, so a missed notice isn't a lost lead. */
export const reconcileSweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    if (!switchedOnHere("leads")) return { queued: 0, released: 0 };
    const now = Date.now();
    const released = await releaseHeld(ctx, now, null);
    let queued = 0;
    for (const state of ["active", "needs_review"] as const) {
      const due = await ctx.db.query("marketingLeadForms").withIndex("by_state", (q) => q.eq("state", state).lt("reconciledAt", now - 20 * HOUR)).take(50);
      for (const form of due) {
        await ctx.db.patch(form._id, { reconciledAt: now });
        const grant = (await grantsOnPage(ctx, form.pageId)).find((g) => g.companyId === form.companyId);
        if (!grant) continue;
        await ctx.scheduler.runAfter(queued * 1000, internal.marketingLeadDelivery.reconcile, { grantId: grant._id, formId: form.formId, since: Math.max(now - 3 * DAY, form.activatedAt ?? now) });
        queued += 1;
      }
    }
    return { queued, released };
  },
});

export const reconcile = internalAction({
  args: { grantId: v.id("marketingMetaGrants"), formId: v.string(), since: v.number() },
  handler: async (ctx, args): Promise<{ found: number }> => {
    const work = await pageWork(ctx, args.grantId);
    if (!work?.page) return { found: 0 };
    try {
      // The last ten minutes are left alone: Meta's own notice for those may still be on its way.
      const { leads } = await leadsBetween(work.app, work.page, args.formId, args.since, Date.now() - 10 * MINUTE, 3, work.fetcher);
      const out = await ctx.runMutation(internal.marketingLeadDelivery.takeListed, { companyId: work.row.companyId, pageId: work.pageId, formId: args.formId, how: "reconcile", leads: leads.map((l) => ({ id: l.id, createdAt: l.createdAt })), write: true });
      const fields = await subscribedFields(work.app, work.page, work.pageId, work.fetcher);
      const on = fields?.includes("leadgen") ?? false;
      await ctx.runMutation(internal.marketingLeadDelivery.noticesRead, { grantId: args.grantId, state: on ? "on" : "off", kept: work.row.kept, problem: on ? null : "Someone turned off this Page's lead notices in Meta. Press Check again to turn them back on." });
      return { found: out.written };
    } catch (error) {
      const out = failureOf(error);
      if (out.lost) await ctx.runMutation(internal.marketingMetaAccess.note, { grantId: args.grantId, problem: "Meta no longer accepts this sign-in. The Owner reconnects the Page.", lost: true });
      return { found: 0 };
    }
  },
});

// ── What the screens show ────────────────────────────────────────────────────────────────────────

/** The connected Page's forms, how each is used, and the people a lead can go to. */
export const forms = companyQuery({
  args: {},
  handler: async (ctx) => {
    const grant = await liveGrant(ctx, ctx.companyId, "leads");
    const rows = grant?.assetId ? await ctx.db.query("marketingLeadForms").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId).eq("pageId", grant.assetId!)).take(200) : [];
    const members = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(200)).filter((m) => m.status === "active");
    const order = { needs_review: 0, unassigned: 1, active: 2, paused: 3 } as const;
    return {
      connected: grant?.status === "connected",
      page: grant?.assetName ?? null,
      person: grant?.metaUser?.name ?? null,
      simulated: grant?.simulated ?? false,
      notices: grant?.subscription ? { state: grant.subscription.state, checkedAt: grant.subscription.checkedAt ?? null, problem: grant.subscription.problem ?? null } : null,
      readAt: grant?.formsReadAt ?? null,
      problem: grant?.formsProblem ?? null,
      canEdit: isManager(ctx.role) && workspaceState(ctx.company).ok,
      canBringHistory: isOwner(ctx.role) && !ctx.support && workspaceState(ctx.company).ok,
      salesReady: agentVerdict(ctx.company, "sales").ok && !ctx.company.pausedAgents.includes("sales"),
      members: members.map((m) => ({ id: m._id, name: m.name })),
      forms: rows.sort((a, b) => order[a.state] - order[b.state] || a.name.localeCompare(b.name)).map((f) => ({ id: f._id, metaId: f.formId, name: f.name, metaStatus: f.metaStatus, state: f.state, questions: f.questions, checkboxes: f.checkboxes, mapping: f.mapping, kind: f.kind ?? null, ownerMemberId: f.ownerMemberId ?? null, followUp: f.followUp, consents: f.consents, provenAt: f.provenAt ?? null, lastLeadAt: f.lastLeadAt ?? null })),
    };
  },
});

/** The latest leads Meta told us about and what became of each. Those that need a person come first. */
export const deliveries = companyQuery({
  args: { onlyStuck: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const stuck: Delivery[] = [];
    for (const state of ["failed", "unassigned", "held", "retry"] as const) stuck.push(...(await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_state", (q) => q.eq("companyId", ctx.companyId).eq("state", state)).order("desc").take(30)));
    const recent = args.onlyStuck ? [] : await ctx.db.query("marketingLeadDeliveries").withIndex("by_company_received", (q) => q.eq("companyId", ctx.companyId)).order("desc").take(40);
    const rows = [...new Map([...stuck, ...recent].map((r) => [r._id as string, r])).values()].slice(0, 80);
    const names = new Map<string, string>();
    const out = [];
    for (const row of rows) {
      const key = `${row.pageId}:${row.formId}`;
      if (!names.has(key)) names.set(key, (await ctx.db.query("marketingLeadForms").withIndex("by_form", (q) => q.eq("pageId", row.pageId).eq("formId", row.formId)).take(20)).find((f) => f.companyId === ctx.companyId)?.name ?? "A new form");
      const opportunity = row.opportunityId ? await ctx.db.get(row.opportunityId) : null;
      const campaign = row.campaignId ? await ctx.db.get(row.campaignId) : null;
      out.push({ id: row._id, leadId: row.leadId, form: names.get(key)!, state: row.state, how: row.how, problem: row.problem ?? null, review: row.review ?? [], attempts: row.attempts, nextAt: row.nextAt ?? null, submittedAt: row.submittedAt ?? null, receivedAt: row.receivedAt, doneAt: row.doneAt ?? null, platform: row.platform ?? null, origin: row.origin ?? null, campaign: campaign ? { id: campaign._id, name: campaign.name } : row.campaignName ? { id: null, name: row.campaignName } : null, opportunity: opportunity && opportunity.companyId === ctx.companyId ? { id: opportunity._id, name: opportunity.title } : null, canRetry: RETRYABLE.includes(row.state) });
    }
    return { rows: out, stuck: stuck.length, canRetry: isManager(ctx.role) && workspaceState(ctx.company).ok };
  },
});

export const history = companyQuery({
  args: { runId: v.id("marketingRuns") },
  handler: async (ctx, args) => {
    const run = await owned(ctx, args.runId);
    if (!run.key.startsWith("meta-history:")) return null;
    const result = run.result ? (JSON.parse(run.result) as { found: number; known: number; complete: boolean; brought: boolean }) : null;
    return { state: run.state, result, error: run.error ?? null };
  },
});
