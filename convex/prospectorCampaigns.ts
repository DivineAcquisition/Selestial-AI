/**
 * Prospector campaigns: setup, review, launch and the daily view (docs/prospector/05-campaigns.md).
 *
 * The four setup screens save here as the Owner goes (who · which · ask · when), so setup survives navigation, a
 * refresh and the mailbox's OAuth round trip. Saving, choosing businesses and preparing drafts authorize nothing.
 * Only the Owner starts a paid search (with a credit ceiling they set), launches, or approves a changed version, and
 * launching is bound to the fingerprint of exactly what they reviewed (lib/prospector/campaigns.ts reviewOf).
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { activeRateCard, priceOf } from "./lib/billing/rateCards";
import { entitledBuilders } from "./lib/builders";
import { applyPolicy, LEVEL_WORDS, policyOf } from "./lib/controls/policy";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { purposesOf } from "./lib/inbox/mailboxes";
import { linkToken, linkUrl } from "./lib/sales/links";
import { scheduleReadiness } from "./lib/sales/walkthroughs";
import { requireWorkspace, workspaceState } from "./lib/prospector/access";
import {
  approvalCurrent,
  ASK_WORDS,
  audienceOf,
  BUCKET_WORDS,
  BUCKETS,
  campaignFor,
  campaignPath,
  campaignsOf,
  CHANGED,
  changeCampaign,
  chosenOf,
  defaultSchedule,
  ENROLL_CHUNK,
  ensureDraft,
  judge,
  latestDraft,
  linksFor,
  linksReady,
  liveCampaign,
  MAX_DRAFTS,
  partsOf,
  prepareCampaignEmail,
  reviewOf,
  senderOf,
  type AudienceRow,
  type Bucket,
} from "./lib/prospector/campaigns";
import { currentVerification, eligibility } from "./lib/prospector/contacts";
import { ledgerFor, spendOf, throughToAddress } from "./lib/prospector/credits";
import { mailboxView, offeredMailboxOf } from "./lib/prospector/mailbox";
import { offerOf } from "./lib/prospector/outreach";
import { optOutUrl } from "./lib/prospector/optout";
import { readinessOf, type Readiness } from "./lib/prospector/readiness";
import { enqueueRun, wakeBlocked } from "./lib/prospector/runs";
import { cleanLimits, cleanTargets, draftRow, NO_SERVICE, servicesToOffer, settingsOf, strategyHash, strategySentence, targetLabel, type Scope } from "./lib/prospector/settings";
import { CAMPAIGN_ASKS, CEILINGS, GENERAL_RELEASE_AT, ROLE_WORDS, ROLES, roleValidator, SEGMENT_DEFS, SEGMENTS, type Role } from "./lib/prospector/spec";
import { OUTREACH_ACTIONS, serviceNames } from "./lib/prospector/strategy";
import { renderEmail, validateParts, wordCount } from "./lib/prospector/write";
import { setPurposesAs } from "./inboxes";

const { companyQuery, managerMutation, ownerMutation } = entitledBuilders({ agent: "prospector" });

type Ctx = QueryCtx | MutationCtx;
type Campaign = Doc<"prospectorCampaigns">;
/** The member acting: on a campaign's screens, or approving the same step in Chat (lib/chat/prospectorTools.ts). */
type Acting = MutationCtx & { companyId: Id<"companies">; company: Doc<"companies">; member: Doc<"members"> };
const DAY = 24 * 60 * 60 * 1000;
const PAGE = 25;

const line = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);
const list = (values: readonly string[], max: number, each = 80) => [...new Set(values.map((value) => line(value, each)).filter(Boolean))].slice(0, max);

/**
 * The credits a search would use per business found through to a verified address, at the active card's prices. Null: not priced yet. For a company
 * with Prospector's own credits on, a search a person starts is priced on those (lib/prospector/credits.ts); one that repeats by itself isn't.
 */
export function perBusiness(companyId?: Id<"companies">): number | null {
  if (companyId && ledgerFor(companyId) === "wallet") return throughToAddress(companyId);
  const card = activeRateCard();
  if (!card) return null;
  let sum = 0;
  for (const task of ["prospector_account_research", "prospector_email_lookup", "prospector_email_verification"] as const) {
    const price = priceOf(card, task, 1);
    if (price === null) return null;
    sum += price;
  }
  return sum;
}

/** The one next step for a campaign, named for what it does. */
function nextFor(campaign: Campaign, readiness: Readiness, chosen: number, hasDraft: boolean): { label: string; href: string } {
  const path = campaignPath(campaign._id);
  if (campaign.status === "active") return { label: "View campaign", href: path };
  if (campaign.status === "paused") return approvalCurrent(campaign) ? { label: "Resume outreach", href: path } : { label: "Review first email", href: `${path}?step=review` };
  if (campaign.status === "archived") return { label: "View campaign", href: path };
  const sending = readiness.checks.find((check) => check.area === "sending");
  if (chosen > 0 && hasDraft && sending && sending.status !== "ready" && sending.owner !== "selestial" && sending.next?.href) return { label: "Fix sending", href: sending.next.href };
  if (chosen > 0 && hasDraft) return { label: "Review first email", href: path };
  // The whole draft on one page (components/app/prospector/compose.tsx), whichever step it was left on.
  return { label: "Continue setup", href: path };
}

// ── Reading ───────────────────────────────────────────────────────────────────────────────────────────

/** Prospector's opening screen: readiness, the campaigns and each one's next step, and whether the company predates campaigns. */
export const home = companyQuery({
  args: {},
  handler: async (ctx) => {
    const settings = await settingsOf(ctx, ctx.companyId);
    const readiness = await readinessOf(ctx, { company: ctx.company, settings, back: "/app/agents/prospector" });
    const rows = (await campaignsOf(ctx, ctx.companyId)).filter((row) => row.status !== "archived" || row.updatedAt > Date.now() - 30 * DAY);
    const campaigns = [];
    for (const row of rows) {
      const chosen = (await chosenOf(ctx, row._id)).length;
      const first = row.firstOrganizationId ? await latestDraft(ctx, row._id, row.firstOrganizationId) : null;
      campaigns.push({
        id: row._id,
        name: row.name,
        status: row.status,
        step: row.step,
        chosen,
        approved: approvalCurrent(row),
        pausedReason: row.pausedReason ?? null,
        updatedAt: row.updatedAt,
        next: nextFor(row, readiness, chosen, first !== null),
      });
    }
    return {
      workspace: workspaceState(ctx.company),
      isOwner: ctx.role === "owner",
      canManage: ctx.role === "owner" || ctx.role === "manager",
      // Set up before campaigns: the existing Overview keeps working for it, unchanged.
      legacy: settings?.status === "active" && settings.campaignsAt === undefined,
      settingsStatus: settings?.status ?? "not_started",
      readiness,
      campaigns,
    };
  },
});

function verificationWords(contact: Doc<"prospectorContacts"> | null, now: number): string {
  if (!contact?.email) return "No address yet";
  const current = currentVerification(contact, now);
  if (current === "valid") return "Verified";
  if (current === "accept_all") return eligibility(contact, now).ok ? "Verified (accept-all domain)" : "Accept-all domain, guessed address";
  if (current === "invalid") return "Invalid";
  if (current === "stale") return "Needs checking again";
  if (current === "unknown") return "Couldn't be checked";
  return "Not verified yet";
}

function rowView(row: AudienceRow, settings: Doc<"prospectorSettings"> | null, now: number) {
  const { org, contact } = row;
  return {
    id: org._id,
    name: org.name,
    place: [org.address?.city, org.address?.state].filter(Boolean).join(", ") || "Location unknown",
    siteType: org.target ? targetLabel(org.target, settings?.customSegments ?? []) : org.kind === "management_company" ? "Management company" : "Business",
    buyer: contact ? [contact.name, contact.title ?? ROLE_WORDS[contact.role]].filter(Boolean).join(", ") : "Not found yet",
    verification: verificationWords(contact, now),
    fit: row.why,
    source: org.source.kind === "upload" ? "Your list" : org.source.kind === "manual" ? "Added by your team" : "Prospector's search",
    checkedAt: contact?.verification?.checkedAt ?? org.fit?.checkedAt ?? org.updatedAt,
    next: row.next,
    bucket: row.bucket,
    state: row.enrollment?.state ?? null,
    inPlaces: row.inPlaces,
    website: org.domain ?? null,
  };
}

/** One campaign for its setup screens and its daily view. */
export const campaign = companyQuery({
  args: { id: v.id("prospectorCampaigns") },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const settings = await settingsOf(ctx, ctx.companyId);
    const path = campaignPath(row._id);
    const readiness = await readinessOf(ctx, { company: ctx.company, settings, campaign: row, back: `${path}?step=${row.step}`, now });
    const review = await reviewOf(ctx, ctx.company, settings, row);
    const { connection: mailbox } = await offeredMailboxOf(ctx, ctx.companyId);
    const walk = await scheduleReadiness(ctx, ctx.company);
    const spend = settings ? await spendOf(ctx, ctx.company, settings.limits.monthlyCreditCap, now) : null;
    const live = await liveCampaign(ctx, ctx.companyId);
    // The next email only from the real queue: the earliest scheduled thread of this campaign.
    const scheduled = await ctx.db
      .query("prospectorSequences")
      .withIndex("by_campaign_state", (q) => q.eq("campaignId", row._id).eq("state", "scheduled"))
      .take(500);
    const nextSendAt = row.status === "active" ? scheduled.map((s) => s.nextSendAt ?? Infinity).reduce((a, b) => Math.min(a, b), Infinity) : Infinity;
    const results = await resultsOf(ctx, row);
    const per = perBusiness(ctx.companyId);
    return {
      id: row._id,
      name: row.name,
      status: row.status,
      step: row.step,
      source: row.source,
      places: row.places,
      targets: row.targets,
      roles: row.roles,
      exclusions: row.exclusions,
      ask: row.ask,
      askWords: ASK_WORDS[row.ask],
      guidance: row.guidance,
      reviewMode: row.reviewMode,
      keepFinding: row.keepFinding,
      schedule: row.schedule,
      version: row.version,
      approval: row.approval ? { ...row.approval, current: approvalCurrent(row) } : null,
      pausedReason: row.pausedReason ?? null,
      launchedAt: row.launchedAt ?? null,
      archivedAt: row.archivedAt ?? null,
      firstOrganizationId: review.firstOrganizationId,
      readiness,
      review: { hash: review.hash, recipients: review.recipients, sender: review.sender, destination: review.destination, blockers: review.blockers, words: review.words },
      mailbox: mailbox ? { address: mailbox.address, ok: mailboxView(mailbox).ok, words: mailboxView(mailbox).words } : null,
      senderName: settings?.senderName ?? "",
      postalAddress: settings?.postalAddress ?? "",
      walkthroughs: walk.ok ? { ok: true as const, durationMinutes: walk.schedule.durationMinutes } : { ok: false as const, why: walk.why },
      linksReady: linksReady(),
      estimate: { perBusiness: per, remaining: spend?.remaining ?? null, cap: spend?.cap ?? null },
      nextSendAt: Number.isFinite(nextSendAt) ? nextSendAt : null,
      timezone: ctx.company.timezone,
      otherLive: live && live._id !== row._id ? { id: live._id, name: live.name } : null,
      results,
      options: {
        targets: SEGMENTS.map((key) => ({ key, label: SEGMENT_DEFS[key].label })),
        roles: ROLES.filter((role) => role !== "other").map((key) => ({ key, label: ROLE_WORDS[key] })),
      },
      isOwner: ctx.role === "owner",
      canManage: ctx.role === "owner" || ctx.role === "manager",
    };
  },
});

/** The businesses a campaign can draw on, one page of one bucket at a time. Choosing is per page, never across pages. */
export const audience = companyQuery({
  args: { id: v.id("prospectorCampaigns"), bucket: v.optional(v.union(...BUCKETS.map((b) => v.literal(b)))), page: v.optional(v.number()), chosenOnly: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const settings = await settingsOf(ctx, ctx.companyId);
    const rows = await audienceOf(ctx, row, now);
    const counts = Object.fromEntries(BUCKETS.map((bucket) => [bucket, rows.filter((r) => r.bucket === bucket).length])) as Record<Bucket, number>;
    const filtered = rows.filter((r) => (args.chosenOnly ? r.enrollment?.state === "selected" || r.enrollment?.state === "enrolled" : args.bucket ? r.bucket === args.bucket : true));
    const pages = Math.max(1, Math.ceil(filtered.length / PAGE));
    const page = Math.max(0, Math.min(pages - 1, Math.floor(args.page ?? 0)));
    return {
      counts,
      labels: BUCKET_WORDS,
      total: rows.length,
      chosen: rows.filter((r) => r.enrollment?.state === "selected" || r.enrollment?.state === "enrolled").length,
      page,
      pages,
      rows: filtered.slice(page * PAGE, page * PAGE + PAGE).map((r) => rowView(r, settings, now)),
    };
  },
});

/** "Why this business?": the checks, the facts with their sources, and where the contact came from. */
export const why = companyQuery({
  args: { id: v.id("prospectorCampaigns"), organizationId: v.id("prospectorOrganizations") },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const org = await ctx.db.get(args.organizationId);
    if (!org || org.companyId !== ctx.companyId) throw userError("That business isn't in this workspace.", "not_found");
    const enrollment = await ctx.db
      .query("prospectorEnrollments")
      .withIndex("by_campaign_org", (q) => q.eq("campaignId", row._id).eq("organizationId", org._id))
      .first();
    const verdict = await judge(ctx, row, org, enrollment, Date.now());
    const facts = await ctx.db
      .query("prospectorFacts")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(20);
    return {
      name: org.name,
      bucket: verdict.bucket,
      why: verdict.why,
      next: verdict.next,
      checks: (org.fit?.checks ?? []).map((check) => ({ key: check.key, ok: check.ok, words: check.words })),
      facts: facts.filter((f) => f.usable).map((f) => ({ statement: f.statement, source: f.source.label, url: f.source.url ?? null, at: f.retrievedAt })),
      contact: verdict.contact ? { name: verdict.contact.name ?? null, title: verdict.contact.title ?? null, source: verdict.contact.emailSource?.words ?? null } : null,
    };
  },
});

/** The first emails as recipients would read them: up to three real drafts, rendered with preview links that file nothing. */
export const drafts = companyQuery({
  args: { id: v.id("prospectorCampaigns") },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const settings = await settingsOf(ctx, ctx.companyId);
    if (!settings) return { emails: [], preview: null };
    const chosen = await chosenOf(ctx, row._id);
    const review = await reviewOf(ctx, ctx.company, settings, row);
    const order = [review.firstOrganizationId, ...chosen.map((c) => c.organizationId)].filter((id, i, all): id is Id<"prospectorOrganizations"> => id !== null && all.indexOf(id) === i);
    const preview = await previewLinks(ctx, row);
    const { claims } = await offerOfQuery(ctx, settings);
    const { connection: mailbox } = await offeredMailboxOf(ctx, ctx.companyId);
    const emails = [];
    for (const orgId of order.slice(0, 3)) {
      const draft = await latestDraft(ctx, row._id, orgId);
      const org = await ctx.db.get(orgId);
      if (!draft || !org) continue;
      const contact = await ctx.db.get(draft.contactId);
      const unsubscribe = optOutUrl("0".repeat(32));
      const rendered = renderEmail({ parts: partsOf(draft), firstName: contact?.name, ask: row.ask, links: preview ?? {}, sender: senderOf(settings), ...(unsubscribe ? { unsubscribeUrl: unsubscribe } : {}) });
      const facts = [];
      for (const id of draft.factIds) {
        const fact = await ctx.db.get(id);
        if (fact) facts.push({ statement: fact.statement, source: fact.source.label, at: fact.retrievedAt });
      }
      emails.push({
        organizationId: orgId,
        business: org.name,
        first: orgId === review.firstOrganizationId,
        recipient: contact ? { name: contact.name ?? null, email: contact.email ?? null, title: contact.title ?? null } : null,
        sender: mailbox ? `${settings.senderName ?? ""} <${mailbox.address}>` : null,
        parts: partsOf(draft),
        subject: rendered.subject,
        body: rendered.body,
        words: wordCount(rendered.body),
        why: draft.reason,
        facts,
        needsReview: draft.needsReview ?? null,
        problems: validateParts(partsOf(draft), { claims, guidance: row.guidance, step: 1 }),
        edited: draft.edited,
        writer: draft.writer,
        stale: !draft.edited && draft.version !== row.version,
      });
    }
    return { emails, preview: preview ? { walkthrough: preview.walkthrough ?? null, quote: preview.quote ?? null } : null };
  },
});

/** The campaign's first email exactly as the Owner approves it, for Chat's preview. Null until it is written. */
export async function firstEmailOf(ctx: Ctx, campaign: Campaign, settings: Doc<"prospectorSettings">, organizationId: Id<"prospectorOrganizations"> | null): Promise<{ business: string; to: string; subject: string; body: string } | null> {
  const draft = organizationId ? await latestDraft(ctx, campaign._id, organizationId) : null;
  const org = draft ? await ctx.db.get(draft.organizationId) : null;
  const contact = draft ? await ctx.db.get(draft.contactId) : null;
  if (!draft || !org || !contact?.email) return null;
  const unsubscribe = optOutUrl("0".repeat(32));
  const { subject, body } = renderEmail({ parts: partsOf(draft), firstName: contact.name, ask: campaign.ask, links: (await previewLinks(ctx, campaign)) ?? {}, sender: senderOf(settings), ...(unsubscribe ? { unsubscribeUrl: unsubscribe } : {}) });
  return { business: org.name, to: contact.email, subject, body };
}

async function offerOfQuery(ctx: Ctx, settings: Doc<"prospectorSettings">) {
  return offerOf(ctx as MutationCtx, settings);
}

async function previewLinks(ctx: Ctx, campaign: Campaign) {
  if (!linksReady()) return null;
  const rows = await ctx.db
    .query("prospectorLinks")
    .withIndex("by_company_created", (q) => q.eq("companyId", campaign.companyId))
    .order("desc")
    .take(50);
  const walk = await scheduleReadiness(ctx, (await ctx.db.get(campaign.companyId))!);
  const out: { walkthrough?: { url: string; mode: "book" | "request" }; quote?: string } = {};
  for (const purpose of ["walkthrough", "quote"] as const) {
    const link = rows.find((r) => r.preview && r.campaignId === campaign._id && r.purpose === purpose && r.revokedAt === undefined && r.expiresAt > Date.now());
    if (!link) continue;
    const token = await linkToken("prospect", link.publicId);
    if (!token) continue;
    if (purpose === "walkthrough") out.walkthrough = { url: linkUrl("prospect", token), mode: walk.ok ? "book" : "request" };
    else out.quote = linkUrl("prospect", token);
  }
  return out.walkthrough || out.quote ? out : null;
}

// ── Results ───────────────────────────────────────────────────────────────────────────────────────────

type Metric = { key: string; label: string; count: number; records: { organizationId: Id<"prospectorOrganizations">; name: string; at: number | null; detail: string }[] };

/**
 * What a campaign has done, from records only: each count opens the records behind it. Sent means Gmail accepted
 * the email (not that it was delivered or read); there are no open counts.
 */
async function resultsOf(ctx: Ctx, campaign: Campaign): Promise<Metric[]> {
  const sequences = await ctx.db
    .query("prospectorSequences")
    .withIndex("by_campaign_state", (q) => q.eq("campaignId", campaign._id))
    .take(1000);
  const enrolled = await ctx.db
    .query("prospectorEnrollments")
    .withIndex("by_campaign_state", (q) => q.eq("campaignId", campaign._id).eq("state", "enrolled"))
    .take(1000);
  const requests = await ctx.db
    .query("prospectorRequests")
    .withIndex("by_company_created", (q) => q.eq("companyId", campaign.companyId))
    .order("desc")
    .take(500);
  const mine = requests.filter((r) => r.campaignId === campaign._id && r.state !== "cancelled");
  const names = new Map<string, string>();
  const nameOf = async (id: Id<"prospectorOrganizations">) => {
    if (!names.has(id)) names.set(id, (await ctx.db.get(id))?.name ?? "A business");
    return names.get(id)!;
  };
  const metric = (key: string, label: string): Metric => ({ key, label, count: 0, records: [] });
  const found = metric("enrolled", "Enrolled");
  const first = metric("first_sent", "First emails sent");
  const follow = metric("follow_ups_sent", "Follow-ups sent");
  const replies = metric("replies", "Human replies");
  const qualified = metric("qualified", "Qualified interest");
  const quotes = metric("quote_requests", "Quote requests");
  const walkReq = metric("walkthrough_requests", "Walkthrough requests");
  const walkConfirmed = metric("walkthroughs", "Confirmed walkthroughs");
  const handoffs = metric("handoffs", "Sales handoffs");
  const push = async (m: Metric, orgId: Id<"prospectorOrganizations">, at: number | null, detail: string) => {
    m.count += 1;
    if (m.records.length < 100) m.records.push({ organizationId: orgId, name: await nameOf(orgId), at, detail });
  };
  for (const row of enrolled) await push(found, row.organizationId, row.createdAt, row.auto ? "Added by Keep finding matches" : "Chosen by your team");
  for (const sequence of sequences) {
    const messages = await ctx.db
      .query("prospectorMessages")
      .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
      .take(20);
    const sentFirst = messages.find((m) => m.direction === "out" && m.kind === "first" && m.state === "sent");
    if (sentFirst) await push(first, sequence.organizationId, sentFirst.sentAt ?? sentFirst.createdAt, "Accepted by Gmail");
    for (const m of messages.filter((m) => m.direction === "out" && m.kind === "follow_up" && m.state === "sent")) await push(follow, sequence.organizationId, m.sentAt ?? m.createdAt, `Follow-up ${m.step - 1}`);
    const reply = messages.find((m) => m.direction === "in");
    if (reply) await push(replies, sequence.organizationId, reply.createdAt, reply.subject.slice(0, 80));
    const org = await ctx.db.get(sequence.organizationId);
    if (org?.qualifiedAt) await push(qualified, org._id, org.qualifiedAt, "Interested and qualified");
    if (org?.handedOffAt) await push(handoffs, org._id, org.handedOffAt, "Sourced by Prospector");
  }
  for (const request of mine) {
    const orgId = request.organizationId;
    if (!orgId) continue;
    if (request.purpose === "quote") await push(quotes, orgId, request.createdAt, `${request.business.name} asked for a quote`);
    else await push(walkReq, orgId, request.createdAt, request.walkthrough ? "Chose a time" : "Asked for a walkthrough");
    if (request.walkthrough?.assessmentId) {
      const assessment = await ctx.db.get(request.walkthrough.assessmentId);
      if (assessment && assessment.status === "scheduled" && assessment.scheduledAt !== undefined) await push(walkConfirmed, orgId, assessment.scheduledAt, "Saved on your calendar");
    }
  }
  return [found, first, follow, replies, qualified, quotes, walkReq, walkConfirmed, handoffs];
}

// ── Setup ─────────────────────────────────────────────────────────────────────────────────────────────

async function ensureSettings(ctx: MutationCtx & { company: Doc<"companies"> }, now: number): Promise<Doc<"prospectorSettings">> {
  const existing = await settingsOf(ctx, ctx.company._id);
  if (existing) {
    // A commercial service published since these were set is offered, rather than nothing.
    const serviceIds = await servicesToOffer(ctx, ctx.company._id, existing);
    if (!serviceIds.length || serviceIds.some((id) => existing.serviceIds.includes(id))) return existing;
    await ctx.db.patch(existing._id, { serviceIds, updatedAt: now });
    return { ...existing, serviceIds, updatedAt: now };
  }
  const id = await ctx.db.insert("prospectorSettings", await draftRow(ctx, ctx.company, now));
  return (await ctx.db.get(id))!;
}

/** A new draft campaign, filled in from the company's records. Authorizes nothing. */
export async function createCampaignAs(
  ctx: Acting,
  input: { name?: string; source?: "find" | "upload"; targets?: string[]; places?: string[]; ask?: Campaign["ask"]; guidance?: string; total?: number },
): Promise<Id<"prospectorCampaigns">> {
  requireWorkspace(ctx.company);
  const now = Date.now();
  const open = (await campaignsOf(ctx, ctx.companyId, 100)).filter((row) => row.status === "draft");
  if (open.length >= MAX_DRAFTS) throw userError(`You have ${open.length} draft campaigns. Finish or archive one first.`);
  const settings = await ensureSettings(ctx, now);
  const targets = cleanTargets(input.targets?.length ? input.targets : settings.targets, settings.customSegments);
  const schedule = defaultSchedule(settings);
  if (input.total !== undefined) schedule.total = Math.max(1, Math.min(500, Math.floor(input.total)));
  const name = line(input.name ?? "", 80) || `${targets[0] ? SEGMENT_DEFS[targets[0] as keyof typeof SEGMENT_DEFS]?.label ?? "Local businesses" : "Local businesses"}${input.places?.[0] ? ` · ${line(input.places[0], 40)}` : ""}`;
  const id = await ctx.db.insert("prospectorCampaigns", {
    companyId: ctx.companyId,
    name,
    status: "draft",
    step: "who",
    source: input.source ?? "find",
    places: list(input.places ?? [], 20, 60),
    targets,
    roles: settings.roles,
    exclusions: [],
    ask: input.ask ?? "walkthrough",
    guidance: line(input.guidance ?? "", 500),
    reviewMode: "first_then_limits",
    keepFinding: { on: false, weeklyTarget: 10 },
    schedule,
    version: 1,
    runIds: [],
    importIds: [],
    createdBy: ctx.member._id,
    createdAt: now,
    updatedAt: now,
  });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.campaign_created", actor: byMember(ctx), subject: { table: "prospectorCampaigns", id } });
  return id;
}

export const create = managerMutation({
  args: { name: v.optional(v.string()), source: v.optional(v.union(v.literal("find"), v.literal("upload"))) },
  handler: async (ctx, args) => createCampaignAs(ctx, args),
});

/** Screen 1: who to contact. */
export const saveWho = managerMutation({
  args: {
    id: v.id("prospectorCampaigns"),
    name: v.string(),
    source: v.union(v.literal("find"), v.literal("upload")),
    targets: v.array(v.string()),
    roles: v.array(roleValidator),
    places: v.array(v.string()),
    exclusions: v.array(v.string()),
    next: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const settings = await ensureSettings(ctx, Date.now());
    const targets = cleanTargets(args.targets, settings.customSegments);
    if (!targets.length) throw userError("Choose at least one kind of business.");
    const name = line(args.name, 80);
    if (!name) throw userError("Give the campaign a name.");
    const patch = { name, source: args.source, targets, roles: [...new Set(args.roles)].slice(0, 6) as Role[], places: list(args.places, 20, 60), exclusions: list(args.exclusions, 100, 120), ...(args.next ? { step: "which" as const } : {}) };
    const same = row.name === patch.name && row.source === patch.source && JSON.stringify([row.targets, row.roles, row.places, row.exclusions]) === JSON.stringify([patch.targets, patch.roles, patch.places, patch.exclusions]);
    if (same) {
      if (args.next) await ctx.db.patch(row._id, { step: "which", updatedAt: Date.now() });
      return null;
    }
    // A new name alone changes nothing the Owner approves.
    const onlyName = row.source === patch.source && JSON.stringify([row.targets, row.roles, row.places, row.exclusions]) === JSON.stringify([patch.targets, patch.roles, patch.places, patch.exclusions]);
    if (onlyName) await ctx.db.patch(row._id, { name, ...(args.next ? { step: "which" as const } : {}), updatedAt: Date.now() });
    else await changeCampaign(ctx, row, patch, Date.now());
    return null;
  },
});

/** Moves setup to a screen, so it resumes there. Changes nothing else. */
export const goTo = managerMutation({
  args: { id: v.id("prospectorCampaigns"), step: v.union(v.literal("who"), v.literal("which"), v.literal("ask"), v.literal("when")) },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    if (row.status === "archived") return null;
    await ctx.db.patch(row._id, { step: args.step, updatedAt: Date.now() });
    return null;
  },
});

/** What a search would do, or a refusal that says why it can't: every check "Find businesses" makes. Starts and authorizes nothing. */
export async function searchPlan(ctx: Acting, args: { id: Id<"prospectorCampaigns">; count: number; creditCeiling?: number }) {
  requireWorkspace(ctx.company);
  const now = Date.now();
  const row = await campaignFor(ctx, ctx.companyId, args.id);
  if (row.status === "archived") throw userError("This campaign is archived.");
  const settings = await ensureSettings(ctx, now);
  const readiness = await readinessOf(ctx, { company: ctx.company, settings, campaign: row, now });
  // An uploaded list needs no search, only research and verification; a search needs a working data source.
  const listOnly = row.source === "upload";
  if (listOnly ? !readiness.can.verify : !readiness.can.find) {
    const check = readiness.checks.find((c) => c.area === (listOnly ? "verification" : "discovery"));
    throw userError(`${check?.reason ?? "This isn't available."}${listOnly ? "" : " You can import your own list meanwhile."}`, "not_allowed");
  }
  const per = perBusiness(ctx.companyId);
  if (per === null) throw userError("Searching uses paid steps whose price Selestial hasn't published yet, so it can't be authorized. You can import your own list meanwhile.", "not_allowed");
  const count = Math.max(5, Math.min(CEILINGS.firstBatch, Math.floor(args.count)));
  const spend = await spendOf(ctx, ctx.company, Math.max(settings.limits.monthlyCreditCap, row.schedule.monthlyCreditCap), now);
  // Left out: what finding this many through to a verified address is expected to use, within what is left.
  const ceiling = Math.floor(args.creditCeiling ?? Math.min(per * count, spend.remaining));
  if (ceiling < per) throw userError(`Authorize at least ${per} credits: one business found through to a verified address uses about that.`);
  if (ceiling > spend.remaining) throw userError(spend.wallet ? `That is more than the ${spend.remaining} Prospector credits you can use now.` : `That is more than the ${spend.remaining} credits left in this month's limit.`);
  if (!row.targets.length) throw userError("Choose at least one kind of business first.");

  const targets = cleanTargets([...new Set([...settings.targets, ...row.targets])], settings.customSegments);
  const roles = row.roles.length ? [...new Set([...settings.roles, ...row.roles])].slice(0, 6) : settings.roles;
  const names = await serviceNames(ctx, ctx.companyId, settings.serviceIds);
  if (!names.length) throw userError(NO_SERVICE, "not_allowed");
  if (!settings.senderName || (settings.postalAddress?.length ?? 0) < 10) throw userError("Add your business name and postal address in Prospector's strategy first.", "not_allowed");
  const limits = cleanLimits({ ...settings.limits, monthlyCreditCap: Math.max(settings.limits.monthlyCreditCap, row.schedule.monthlyCreditCap) });
  const scope: Scope = { mode: settings.mode, targets, limits, excludedPostalCodes: settings.excludedPostalCodes, serviceIds: settings.serviceIds, claims: settings.claims, minEmployees: settings.minEmployees, maxEmployees: settings.maxEmployees };
  const level = (await policyOf(ctx, ctx.company)).permissions.find((p) => p.action === "prospector.send_outreach")?.level;
  return { now, row, settings, count, ceiling, per, remaining: spend.remaining, targets, roles, names, limits, scope, level };
}

/**
 * "Find businesses": one bounded search for this campaign, paid within the ceiling the Owner sets here. Puts the
 * campaign's business types into the strategy (added to, never removed from) and starts research only: nothing is
 * written to anyone until the Owner launches the campaign with businesses chosen.
 */
export async function findBusinessesAs(ctx: Acting, args: { id: Id<"prospectorCampaigns">; count: number; creditCeiling?: number }) {
  const { now, row, settings, count, ceiling, targets, roles, names, limits, scope, level } = await searchPlan(ctx, args);
  await ctx.db.patch(settings._id, {
    targets,
    roles,
    limits,
    // Research only: a company that wasn't running Prospector starts in campaign mode, where nothing is written to
    // anyone who isn't enrolled in an approved campaign. Agent Controls are not touched here.
    ...(settings.status !== "active"
      ? {
          status: "active" as const,
          campaignsAt: now,
          confirmedAt: now,
          confirmedBy: ctx.member._id,
          confirmation: { summary: strategySentence({ targets, customSegments: settings.customSegments, mode: settings.mode, serviceNames: names }), outreachLevel: level === "propose" ? ("propose" as const) : ("execute_and_report" as const), monthlyCreditCap: limits.monthlyCreditCap, strategyHash: strategyHash(scope) },
        }
      : {}),
    updatedAt: now,
  });
  const { runId, created } = await enqueueRun(ctx, { companyId: ctx.companyId, kind: "research_batch", key: `campaign:${row._id}:${row.runIds.length}`, startedBy: { kind: "member", memberId: ctx.member._id }, limit: count });
  if (created) {
    await ctx.db.patch(runId, { campaignId: row._id, creditCeiling: ceiling });
    await ctx.db.patch(row._id, { runIds: [...row.runIds, runId].slice(-10), step: "which", updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.campaign_search_started", actor: byMember(ctx), subject: { table: "prospectorCampaigns", id: row._id }, data: { count, creditCeiling: ceiling } });
  }
  return { runId, created };
}

export const findBusinesses = ownerMutation({
  args: { id: v.id("prospectorCampaigns"), count: v.number(), creditCeiling: v.number(), acknowledged: v.literal(true) },
  handler: async (ctx, args) => findBusinessesAs(ctx, args),
});

/** Choose businesses for the campaign: only those ready to email now, from the page the person is looking at. */
export async function chooseAs(ctx: Acting, args: { id: Id<"prospectorCampaigns">; organizationIds: Id<"prospectorOrganizations">[] }) {
  const now = Date.now();
  const row = await campaignFor(ctx, ctx.companyId, args.id);
  if (args.organizationIds.length > PAGE * 2) throw userError(`Choose up to ${PAGE * 2} businesses at a time.`);
  const chosen = await chosenOf(ctx, row._id);
  let room = row.schedule.total - chosen.length;
  let added = 0;
  const skipped: string[] = [];
  for (const orgId of [...new Set(args.organizationIds)]) {
    const org = await ctx.db.get(orgId);
    if (!org || org.companyId !== ctx.companyId) continue;
    const existing = await ctx.db
      .query("prospectorEnrollments")
      .withIndex("by_campaign_org", (q) => q.eq("campaignId", row._id).eq("organizationId", orgId))
      .first();
    if (existing?.state === "selected" || existing?.state === "enrolled") continue;
    const verdict = await judge(ctx, row, org, null, now);
    if (verdict.bucket !== "ready") {
      skipped.push(`${org.name}: ${verdict.why}`);
      continue;
    }
    if (room <= 0) {
      skipped.push(`${org.name}: the campaign's total of ${row.schedule.total} is reached.`);
      continue;
    }
    if (existing) await ctx.db.patch(existing._id, { state: "selected", reason: undefined, by: ctx.member._id, updatedAt: now });
    else await ctx.db.insert("prospectorEnrollments", { companyId: ctx.companyId, campaignId: row._id, organizationId: orgId, state: "selected", by: ctx.member._id, createdAt: now, updatedAt: now });
    room -= 1;
    added += 1;
  }
  if (added) await changeCampaign(ctx, (await ctx.db.get(row._id))!, {}, now);
  return { added, skipped: skipped.slice(0, 10), skippedCount: skipped.length };
}

export const choose = managerMutation({
  args: { id: v.id("prospectorCampaigns"), organizationIds: v.array(v.id("prospectorOrganizations")) },
  handler: async (ctx, args) => chooseAs(ctx, args),
});

/** Leave businesses out (or take them back out of the chosen ones). Narrowing: an active campaign keeps its approval. */
export const exclude = managerMutation({
  args: { id: v.id("prospectorCampaigns"), organizationIds: v.array(v.id("prospectorOrganizations")), reason: v.optional(v.string()), undo: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    let changed = 0;
    for (const orgId of [...new Set(args.organizationIds)].slice(0, PAGE * 2)) {
      const org = await ctx.db.get(orgId);
      if (!org || org.companyId !== ctx.companyId) continue;
      const existing = await ctx.db
        .query("prospectorEnrollments")
        .withIndex("by_campaign_org", (q) => q.eq("campaignId", row._id).eq("organizationId", orgId))
        .first();
      if (args.undo) {
        if (existing && (existing.state === "excluded" || existing.state === "selected")) {
          await ctx.db.delete(existing._id);
          changed += 1;
        }
        continue;
      }
      // Already written to: the thread stops at the next check (it is no longer enrolled).
      if (existing?.state === "enrolled" && existing.sequenceId) {
        const sequence = await ctx.db.get(existing.sequenceId);
        if (sequence && (sequence.state === "scheduled" || sequence.state === "awaiting_approval" || sequence.state === "active")) await ctx.db.patch(sequence._id, { state: "stopped", stopReason: "owner", endedAt: now, nextSendAt: undefined, updatedAt: now });
      }
      const patch = { state: "excluded" as const, reason: line(args.reason ?? "", 200) || "You left it out of this campaign.", by: ctx.member._id, updatedAt: now };
      if (existing) await ctx.db.patch(existing._id, patch);
      else await ctx.db.insert("prospectorEnrollments", { companyId: ctx.companyId, campaignId: row._id, organizationId: orgId, ...patch, createdAt: now });
      changed += 1;
    }
    if (changed && row.status !== "archived") await changeCampaign(ctx, (await ctx.db.get(row._id))!, {}, now, row.status === "active" && !args.undo);
    return { changed };
  },
});

/** Screen 3: what the email asks for, and the Owner's direction for the writing. */
export const saveAsk = managerMutation({
  args: { id: v.id("prospectorCampaigns"), ask: v.union(...CAMPAIGN_ASKS.map((a) => v.literal(a))), guidance: v.string(), next: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const guidance = line(args.guidance, 500);
    if (row.ask === args.ask && row.guidance === guidance) {
      if (args.next) await ctx.db.patch(row._id, { step: "when", updatedAt: Date.now() });
      return null;
    }
    await changeCampaign(ctx, row, { ask: args.ask, guidance, ...(args.next ? { step: "when" as const } : {}) }, Date.now());
    return null;
  },
});

/** Screen 4: when it sends. A lower limit applies at once; anything wider waits for the Owner's approval. "Keep finding" is the Owner's alone. */
export const saveWhen = managerMutation({
  args: {
    id: v.id("prospectorCampaigns"),
    schedule: v.object({ dailyNew: v.number(), total: v.number(), followUps: v.number(), followUpDays: v.array(v.number()), sendStartHour: v.number(), sendEndHour: v.number(), monthlyCreditCap: v.number() }),
    reviewMode: v.union(v.literal("every_email"), v.literal("first_then_limits")),
    keepFinding: v.object({ on: v.boolean(), weeklyTarget: v.number() }),
  },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const settings = await ensureSettings(ctx, Date.now());
    const limits = cleanLimits({ ...settings.limits, dailyNew: args.schedule.dailyNew, dailyNewAfterRamp: args.schedule.dailyNew, followUps: args.schedule.followUps, followUpDays: args.schedule.followUpDays, sendStartHour: args.schedule.sendStartHour, sendEndHour: args.schedule.sendEndHour, monthlyCreditCap: args.schedule.monthlyCreditCap });
    const total = Math.floor(args.schedule.total);
    if (total < 1 || total > 500) throw userError("The total must be between 1 and 500 businesses.");
    const schedule = { dailyNew: limits.dailyNew, total, followUps: limits.followUps, followUpDays: limits.followUpDays, sendStartHour: limits.sendStartHour, sendEndHour: limits.sendEndHour, monthlyCreditCap: limits.monthlyCreditCap };
    const keepFinding = { on: args.keepFinding.on, weeklyTarget: Math.max(1, Math.min(50, Math.floor(args.keepFinding.weeklyTarget))) };
    if (keepFinding.on && !row.keepFinding.on && ctx.role !== "owner") throw userError("Only the Owner can turn on Keep finding matches: it starts a paid search every week.", "not_allowed");
    const before = row.schedule;
    const same = JSON.stringify(before) === JSON.stringify(schedule) && row.reviewMode === args.reviewMode && JSON.stringify(row.keepFinding) === JSON.stringify(keepFinding);
    if (same) return null;
    const narrowing =
      schedule.dailyNew <= before.dailyNew &&
      schedule.total <= before.total &&
      schedule.followUps <= before.followUps &&
      schedule.monthlyCreditCap <= before.monthlyCreditCap &&
      JSON.stringify(schedule.followUpDays) === JSON.stringify(before.followUpDays.slice(0, schedule.followUps)) &&
      schedule.sendStartHour === before.sendStartHour &&
      schedule.sendEndHour === before.sendEndHour &&
      (args.reviewMode === row.reviewMode || args.reviewMode === "every_email") &&
      (!keepFinding.on || (row.keepFinding.on && keepFinding.weeklyTarget <= row.keepFinding.weeklyTarget));
    if (ctx.role !== "owner" && !narrowing && row.status !== "draft") throw userError("Only the Owner can widen a running campaign's limits.", "not_allowed");
    await changeCampaign(ctx, row, { schedule, reviewMode: args.reviewMode, keepFinding }, Date.now(), narrowing && row.status === "active");
    // A narrower limit on the running campaign applies to the company's sending at once.
    if (narrowing && row.status === "active") {
      await ctx.db.patch(settings._id, { limits: { ...settings.limits, dailyNew: Math.min(settings.limits.dailyNew, schedule.dailyNew), dailyNewAfterRamp: Math.min(settings.limits.dailyNewAfterRamp, schedule.dailyNew), followUps: Math.min(settings.limits.followUps, schedule.followUps), followUpDays: settings.limits.followUpDays.slice(0, Math.min(settings.limits.followUps, schedule.followUps)), monthlyCreditCap: Math.min(settings.limits.monthlyCreditCap, schedule.monthlyCreditCap) }, updatedAt: Date.now() });
    }
    return null;
  },
});

/** Writes the first emails for up to three chosen businesses, with preview links that file nothing. */
export async function prepareDraftsAs(ctx: Acting, args: { id: Id<"prospectorCampaigns">; organizationId?: Id<"prospectorOrganizations">; regenerate?: boolean }) {
  const now = Date.now();
  const row = await campaignFor(ctx, ctx.companyId, args.id);
  const settings = await ensureSettings(ctx, now);
  const chosen = await chosenOf(ctx, row._id);
  if (!chosen.length) throw userError("Choose at least one business that is ready to email first.");
  const ids = args.organizationId ? [args.organizationId] : [row.firstOrganizationId, ...chosen.map((c) => c.organizationId)].filter((id, i, all): id is Id<"prospectorOrganizations"> => id !== undefined && all.indexOf(id) === i).slice(0, 3);
  let made = 0;
  const problems: string[] = [];
  for (const orgId of ids) {
    if (!chosen.some((c) => c.organizationId === orgId)) continue;
    const org = await ctx.db.get(orgId);
    if (!org) continue;
    const verdict = await judge(ctx, row, org, null, now);
    if (verdict.bucket !== "ready" || !verdict.contact) {
      problems.push(`${org.name}: ${verdict.why}`);
      continue;
    }
    const before = await latestDraft(ctx, row._id, orgId);
    const draft = await ensureDraft(ctx, { settings, campaign: row, org, contact: verdict.contact, now, regenerate: args.regenerate === true });
    if ("error" in draft) problems.push(`${org.name}: ${draft.error}`);
    else if (!before || before.updatedAt !== draft.updatedAt) made += 1;
  }
  await linksFor(ctx, { company: ctx.company, campaign: row, preview: true, now });
  const first = row.firstOrganizationId && chosen.some((c) => c.organizationId === row.firstOrganizationId) ? row.firstOrganizationId : ids[0];
  // A rewritten email is a new version to approve.
  if (made && row.approval) await changeCampaign(ctx, (await ctx.db.get(row._id))!, { firstOrganizationId: first }, now);
  else await ctx.db.patch(row._id, { firstOrganizationId: first, updatedAt: now });
  return { made, problems };
}

export const prepareDrafts = managerMutation({
  args: { id: v.id("prospectorCampaigns"), organizationId: v.optional(v.id("prospectorOrganizations")), regenerate: v.optional(v.boolean()) },
  handler: async (ctx, args) => prepareDraftsAs(ctx, args),
});

/** The Owner's or a manager's edit to the written parts. Held to the same checks as Prospector's own writing. */
export const editDraft = managerMutation({
  args: { id: v.id("prospectorCampaigns"), organizationId: v.id("prospectorOrganizations"), subject: v.string(), opening: v.string(), offer: v.string(), closing: v.string() },
  handler: async (ctx, args) => {
    const now = Date.now();
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    const settings = await ensureSettings(ctx, now);
    const draft = await latestDraft(ctx, row._id, args.organizationId);
    if (!draft) throw userError("Prepare this email first.");
    const parts = { subject: line(args.subject, 120), opening: args.opening.replace(/\s+/g, " ").trim(), offer: args.offer.replace(/\s+/g, " ").trim(), closing: args.closing.replace(/\s+/g, " ").trim() };
    const { claims } = await offerOf(ctx, settings);
    const problems = validateParts(parts, { claims, guidance: row.guidance, step: 1 });
    if (problems.length) throw userError(problems.join(" "));
    if (JSON.stringify(parts) === JSON.stringify(partsOf(draft))) return { changed: false };
    await ctx.db.patch(draft._id, { ...parts, edited: true, editedBy: ctx.member._id, needsReview: undefined, version: row.version + 1, updatedAt: now });
    await changeCampaign(ctx, row, {}, now);
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.campaign_email_edited", actor: byMember(ctx), subject: { table: "prospectorCampaigns", id: row._id } });
    return { changed: true };
  },
});

/** Which business's email the Owner reviews as the first one. */
export const chooseFirst = managerMutation({
  args: { id: v.id("prospectorCampaigns"), organizationId: v.id("prospectorOrganizations") },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    if (!(await chosenOf(ctx, row._id)).some((c) => c.organizationId === args.organizationId)) throw userError("Choose that business for the campaign first.");
    if (row.firstOrganizationId === args.organizationId) return null;
    await changeCampaign(ctx, row, { firstOrganizationId: args.organizationId }, Date.now());
    return null;
  },
});

// ── Launch, pause, resume, archive ────────────────────────────────────────────────────────────────────

/**
 * "Approve & start outreach". The Owner's approval of exactly what they reviewed: recomputed here and compared with
 * the fingerprint they saw. Applies the schedule to the company's limits, sets the permission to write as the review
 * mode says, counts as the first-email review, enrolls the chosen businesses and prepares their first emails. When the
 * sender is a Gmail connected for other agents, the approval, which names it, also gives it the Outreach purpose.
 */
export async function launchAs(ctx: Acting, args: { id: Id<"prospectorCampaigns">; hash: string }) {
  requireWorkspace(ctx.company);
  const now = Date.now();
  const row = await campaignFor(ctx, ctx.companyId, args.id);
  if (row.status === "archived") throw userError("This campaign is archived.");
  if (row.status === "active" && approvalCurrent(row)) return { already: true };
  const live = await liveCampaign(ctx, ctx.companyId);
  if (live && live._id !== row._id) throw userError(`Only one campaign sends at a time. Pause and archive “${live.name}” first, or choose these businesses in it.`, "conflict");
  const settings = await ensureSettings(ctx, now);
  const readiness = await readinessOf(ctx, { company: ctx.company, settings, campaign: row, now });
  const sending = readiness.checks.find((c) => c.area === "sending")!;
  if (!readiness.can.send) throw userError(`${sending.reason} Nothing was approved.`, "not_allowed");
  const destination = readiness.checks.find((c) => c.area === "destination")!;
  if (destination.status !== "ready" && destination.status !== "limited") throw userError(`${destination.reason} Nothing was approved.`, "not_allowed");
  const review = await reviewOf(ctx, ctx.company, settings, row);
  if (review.hash !== args.hash) throw userError("Something changed since you opened this review. Read it again before approving.", "conflict");
  if (review.blockers.length) throw userError(review.blockers.join(" "));
  const names = await serviceNames(ctx, ctx.companyId, settings.serviceIds);
  if (!names.length) throw userError(NO_SERVICE, "not_allowed");

  const targets = cleanTargets([...new Set([...settings.targets, ...row.targets])], settings.customSegments);
  const limits = cleanLimits({ ...settings.limits, dailyNew: row.schedule.dailyNew, dailyNewAfterRamp: row.schedule.dailyNew, followUps: row.schedule.followUps, followUpDays: row.schedule.followUpDays, sendStartHour: row.schedule.sendStartHour, sendEndHour: row.schedule.sendEndHour, monthlyCreditCap: row.schedule.monthlyCreditCap });
  const level = row.reviewMode === "every_email" ? ("propose" as const) : ("execute_and_report" as const);
  const scope: Scope = { mode: settings.mode, targets, limits, excludedPostalCodes: settings.excludedPostalCodes, serviceIds: settings.serviceIds, claims: settings.claims, minEmployees: settings.minEmployees, maxEmployees: settings.maxEmployees };
  const reviewedBefore = settings.firstEmailApprovedAt !== undefined && settings.firstEmailApprovedAt >= GENERAL_RELEASE_AT;
  await ctx.db.patch(settings._id, {
    targets,
    roles: row.roles.length ? [...new Set([...settings.roles, ...row.roles])].slice(0, 6) : settings.roles,
    limits,
    status: "active",
    campaignsAt: settings.campaignsAt ?? now,
    confirmedAt: now,
    confirmedBy: ctx.member._id,
    confirmation: { summary: strategySentence({ targets, customSegments: settings.customSegments, mode: settings.mode, serviceNames: names }), outreachLevel: level, monthlyCreditCap: limits.monthlyCreditCap, strategyHash: strategyHash(scope) },
    // Approving this campaign's first email is the first-email review (decision 7).
    ...(reviewedBefore ? {} : { firstEmailApprovedAt: now, firstEmailApprovedBy: ctx.member._id }),
    updatedAt: now,
  });
  const policy = await policyOf(ctx, ctx.company);
  const offered = await offeredMailboxOf(ctx, ctx.companyId);
  if (offered.shared && offered.connection) await setPurposesAs(ctx, offered.connection, [...purposesOf(offered.connection), "outreach"], "campaign");
  const permissions = OUTREACH_ACTIONS.map((key) => ({ ...policy.permissions.find((p) => p.action === key)!, level, until: undefined }));
  await applyPolicy(ctx, ctx.company, { kind: "permission", summary: `Prospector campaign “${row.name}” approved: first emails, follow-ups and answers set to ${LEVEL_WORDS[level]}`, permissions, by: ctx.member._id, actor: byMember(ctx) });
  if (!reviewedBefore) await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.first_email_reviewed", actor: byMember(ctx), subject: { table: "prospectorSettings", id: settings._id } });

  await ctx.db.patch(row._id, {
    status: "active",
    step: "when",
    firstOrganizationId: review.firstOrganizationId ?? undefined,
    approval: { version: row.version, hash: review.hash, by: ctx.member._id, at: now, recipients: review.recipients, dailyNew: row.schedule.dailyNew, sender: review.sender ?? "", words: review.words },
    launchedAt: row.launchedAt ?? now,
    pausedAt: undefined,
    pausedReason: undefined,
    updatedAt: now,
  });
  for (const enrollment of await chosenOf(ctx, row._id)) if (enrollment.state === "selected") await ctx.db.patch(enrollment._id, { state: "enrolled", updatedAt: now });
  await ctx.scheduler.runAfter(0, internal.prospectorCampaigns.enrollChunk, { campaignId: row._id, version: row.version });
  await releaseCampaign(ctx, row._id, now);
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.campaign_launched", actor: byMember(ctx), subject: { table: "prospectorCampaigns", id: row._id }, data: { recipients: review.recipients, dailyNew: row.schedule.dailyNew, reviewMode: row.reviewMode } });
  return { already: false };
}

export const launch = ownerMutation({
  args: { id: v.id("prospectorCampaigns"), hash: v.string() },
  handler: async (ctx, args) => launchAs(ctx, args),
});

/** Prepares first emails for enrolled businesses, a chunk at a time, while the approval still covers the campaign. Idempotent. */
export const enrollChunk = internalMutation({
  args: { campaignId: v.id("prospectorCampaigns"), version: v.number() },
  handler: async (ctx, args) => {
    const campaign = await ctx.db.get(args.campaignId);
    if (!campaign || campaign.status !== "active" || campaign.version !== args.version || !approvalCurrent(campaign)) return null;
    const company = await ctx.db.get(campaign.companyId);
    const settings = await settingsOf(ctx, campaign.companyId);
    if (!company || !settings) return null;
    const now = Date.now();
    const waiting = (
      await ctx.db
        .query("prospectorEnrollments")
        .withIndex("by_campaign_state", (q) => q.eq("campaignId", campaign._id).eq("state", "enrolled"))
        .take(1000)
    ).filter((row) => !row.sequenceId);
    const chunk = waiting.slice(0, ENROLL_CHUNK);
    for (const row of chunk) {
      const org = await ctx.db.get(row.organizationId);
      if (!org) {
        await ctx.db.patch(row._id, { state: "stopped", reason: "The business was removed.", updatedAt: now });
        continue;
      }
      const verdict = await judge(ctx, campaign, org, row, now);
      if (verdict.bucket !== "ready" || !verdict.contact) {
        await ctx.db.patch(row._id, { state: "stopped", reason: verdict.why.slice(0, 200), updatedAt: now });
        continue;
      }
      const approvedBy = org._id === campaign.firstOrganizationId ? campaign.approval!.by : undefined;
      const prepared = await prepareCampaignEmail(ctx, { company, settings, campaign, org, contact: verdict.contact, now, ...(approvedBy ? { approvedBy } : {}) });
      if (prepared.kind === "held") await ctx.db.patch(row._id, { state: "stopped", reason: prepared.words.slice(0, 200), updatedAt: now });
      else await ctx.db.patch(row._id, { sequenceId: prepared.sequenceId, reason: undefined, updatedAt: now });
    }
    if (waiting.length > chunk.length) await ctx.scheduler.runAfter(0, internal.prospectorCampaigns.enrollChunk, args);
    return null;
  },
});

/** Threads of a campaign that waited for it to resume are looked at again at the next send check. */
async function releaseCampaign(ctx: MutationCtx, campaignId: Id<"prospectorCampaigns">, now: number) {
  for (const state of ["scheduled", "active"] as const) {
    const rows = await ctx.db
      .query("prospectorSequences")
      .withIndex("by_campaign_state", (q) => q.eq("campaignId", campaignId).eq("state", state))
      .take(500);
    for (const row of rows) if (row.nextSendAt !== undefined && row.nextSendAt > now + 60_000) {
      const messages = await ctx.db.query("prospectorMessages").withIndex("by_sequence", (q) => q.eq("sequenceId", row._id)).take(20);
      // Only those held for the campaign: a follow-up waiting its business days keeps its time.
      if (messages.some((m) => m.direction === "out" && m.state === "queued" && m.problem !== undefined && /campaign/i.test(m.problem))) await ctx.db.patch(row._id, { nextSendAt: now, updatedAt: now });
    }
  }
}

/** Pauses the campaign: every email of it waits, follow-ups included. Research, replies and Sales go on. */
export const pause = managerMutation({
  windDown: true,
  args: { id: v.id("prospectorCampaigns") },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    if (row.status !== "active") return null;
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "paused", pausedAt: now, pausedReason: "Paused by your team. Emails wait until it resumes.", updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.campaign_paused", actor: byMember(ctx), subject: { table: "prospectorCampaigns", id: row._id } });
    return null;
  },
});

/** Resumes a paused campaign whose approval still covers it. A changed campaign needs the Owner's approval instead. */
export const resume = managerMutation({
  args: { id: v.id("prospectorCampaigns") },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    if (row.status !== "paused") return null;
    if (!approvalCurrent(row)) throw userError(ctx.role === "owner" ? `${CHANGED}` : "This campaign changed after it was approved. The Owner reviews it and approves again to resume.", "not_allowed");
    const live = await liveCampaign(ctx, ctx.companyId);
    if (live && live._id !== row._id) throw userError(`“${live.name}” is running. Only one campaign sends at a time.`, "conflict");
    const now = Date.now();
    await ctx.db.patch(row._id, { status: "active", pausedAt: undefined, pausedReason: undefined, updatedAt: now });
    await releaseCampaign(ctx, row._id, now);
    await ctx.scheduler.runAfter(0, internal.prospectorCampaigns.enrollChunk, { campaignId: row._id, version: row.version });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.campaign_resumed", actor: byMember(ctx), subject: { table: "prospectorCampaigns", id: row._id } });
    await wakeBlocked(ctx, ctx.companyId);
    return null;
  },
});

/** Archives the campaign: threads not yet in a conversation stop now. Its links stay open for people already emailed. */
export const archive = managerMutation({
  windDown: true,
  args: { id: v.id("prospectorCampaigns") },
  handler: async (ctx, args) => {
    const row = await campaignFor(ctx, ctx.companyId, args.id);
    if (row.status === "archived") return null;
    const now = Date.now();
    for (const state of ["scheduled", "awaiting_approval", "active"] as const) {
      const rows = await ctx.db
        .query("prospectorSequences")
        .withIndex("by_campaign_state", (q) => q.eq("campaignId", row._id).eq("state", state))
        .take(1000);
      for (const sequence of rows) {
        await ctx.db.patch(sequence._id, { state: "stopped", stopReason: "owner", endedAt: now, nextSendAt: undefined, updatedAt: now });
        const messages = await ctx.db.query("prospectorMessages").withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id)).take(20);
        for (const m of messages) if (m.direction === "out" && (m.state === "queued" || m.state === "awaiting_approval" || m.state === "draft")) await ctx.db.patch(m._id, { state: "cancelled", problem: "Its campaign was archived." });
      }
    }
    await ctx.db.patch(row._id, { status: "archived", archivedAt: now, pausedAt: undefined, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.campaign_archived", actor: byMember(ctx), subject: { table: "prospectorCampaigns", id: row._id } });
    return null;
  },
});

/**
 * "Keep finding matches": once a week, for a running campaign the Owner set to keep finding, one search bounded by the
 * weekly target and the campaign's monthly limit. Its ready matches are enrolled within the approval (prospectorWork).
 */
export const keepFinding = internalMutation({
  // Every active campaign, a page at a time. Starting a search moves its campaign to the end of the list, so a later page may
  // meet it again: one search a week each, by its key.
  args: { cursor: v.optional(v.string()) },
  handler: async (ctx, args): Promise<number> => {
    const now = Date.now();
    const week = Math.floor(now / (7 * DAY));
    const page = await ctx.db
      .query("prospectorCampaigns")
      .withIndex("by_status", (q) => q.eq("status", "active"))
      .paginate({ cursor: args.cursor ?? null, numItems: 100 });
    if (!page.isDone) await ctx.scheduler.runAfter(0, internal.prospectorCampaigns.keepFinding, { cursor: page.continueCursor });
    const rows = page.page.filter((row) => row.keepFinding.on && approvalCurrent(row));
    let queued = 0;
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      const settings = await settingsOf(ctx, row.companyId);
      if (!company || !settings || settings.status !== "active") continue;
      const per = perBusiness();
      if (per === null) continue;
      const { runId, created } = await enqueueRun(ctx, { companyId: row.companyId, kind: "research_batch", key: `keep:${row._id}:${week}`, startedBy: { kind: "agent" }, limit: Math.max(5, row.keepFinding.weeklyTarget) });
      if (!created) continue;
      await ctx.db.patch(runId, { campaignId: row._id, autoEnroll: true, creditCeiling: per * row.keepFinding.weeklyTarget });
      await ctx.db.patch(row._id, { runIds: [...row.runIds, runId].slice(-10), updatedAt: now });
      queued += 1;
    }
    return queued;
  },
});
