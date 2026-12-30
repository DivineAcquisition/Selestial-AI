/**
 * Campaigns (docs/prospector/05-campaigns.md): the Owner-visible unit of outreach around Prospector's existing
 * records. A campaign is a saved audience (prospectorEnrollments), an ask and its links, a schedule, and the Owner's
 * approval bound to exactly one version of all of them.
 *
 * Nothing here sends. Launching enrolls the chosen businesses and prepares their first emails through the same
 * thread, message and approval records the rest of Prospector uses; the send path (convex/prospectorSend.ts) checks
 * every rule again before each email, and the campaign itself (lib/prospector/gate.ts): an email whose campaign is
 * paused, archived or changed since it was approved waits or stops.
 *
 * Rules kept here:
 *  - Only the Owner searches with paid steps, launches, or approves a changed version. A manager can save a draft,
 *    choose businesses, edit wording, pause and resume an unchanged approval; never widen it.
 *  - Selection is explicit: a business is chosen by a person (one page at a time) or, only when the Owner turned on
 *    "Keep finding matches", by the weekly search inside the approval. Nothing is chosen silently.
 *  - Any change to content, audience, links or a wider schedule bumps the version. An active campaign changed that
 *    way pauses until the Owner approves the new version; a narrower daily limit applies at once.
 *  - One campaign is active (or paused) per company at a time, because targeting, limits and the sending mailbox are
 *    the company's.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { linkOrigin } from "../dispatch/links";
import { userError } from "../errors";
import { linkToken, linkUrl, newLinkId, salesLinksConfigured } from "../sales/links";
import { scheduleReadiness } from "../sales/walkthroughs";
import { authorityFor } from "../authority";
import { checkClaims, missingEssentials } from "./compose";
import { eligibility } from "./contacts";
import { doNotContact, REVIEW_WAIT, reviewState } from "./gate";
import { offeredMailboxOf } from "./mailbox";
import { askToSend, offerOf, openSequenceOf, randomKey, type Prepared } from "./outreach";
import { optOutUrl } from "./optout";
import { nextWindow, zoneFor } from "./schedule";
import { DEFAULTS, type CampaignAsk } from "./spec";
import { renderEmail, rulesParts, validateParts, wordCount, type Links, type Parts, type WriteFact } from "./write";

type Ctx = QueryCtx | MutationCtx;
type Campaign = Doc<"prospectorCampaigns">;
type Org = Doc<"prospectorOrganizations">;
type Contact = Doc<"prospectorContacts">;

const DAY = 24 * 60 * 60 * 1000;
export const MAX_DRAFTS = 20;
/** How long an email's links stay open. Long enough for a follow-up read weeks later; revocable before that. */
export const LINK_DAYS = 60;
/** Controlled test emails to the Owner's own inbox per campaign per day. */
export const TESTS_PER_DAY = 5;
export const ENROLL_CHUNK = 20;
export const CHANGED = "Changed after you approved it. Review the email and approve again to resume.";

export const campaignPath = (id: Id<"prospectorCampaigns">) => `/app/agents/prospector/campaigns/${id}`;

export async function campaignFor(ctx: Ctx, companyId: Id<"companies">, id: Id<"prospectorCampaigns">): Promise<Campaign> {
  const row = await ctx.db.get(id);
  if (!row || row.companyId !== companyId) throw userError("That campaign isn't in this workspace.", "not_found");
  return row;
}

/** The campaign that is active or paused, if any: there is at most one per company. */
export async function liveCampaign(ctx: Ctx, companyId: Id<"companies">): Promise<Campaign | null> {
  for (const status of ["active", "paused"] as const) {
    const row = await ctx.db
      .query("prospectorCampaigns")
      .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", status))
      .order("desc")
      .first();
    if (row) return row;
  }
  return null;
}

export async function campaignsOf(ctx: Ctx, companyId: Id<"companies">, take = 30): Promise<Campaign[]> {
  return ctx.db
    .query("prospectorCampaigns")
    .withIndex("by_company_updated", (q) => q.eq("companyId", companyId))
    .order("desc")
    .take(take);
}

export function defaultSchedule(settings: Pick<Doc<"prospectorSettings">, "limits"> | null): Campaign["schedule"] {
  const limits = settings?.limits;
  return {
    dailyNew: Math.min(limits?.dailyNew ?? DEFAULTS.dailyNew, DEFAULTS.dailyNew),
    total: 50,
    followUps: limits?.followUps ?? DEFAULTS.followUps,
    followUpDays: [...(limits?.followUpDays ?? DEFAULTS.followUpDays)],
    sendStartHour: limits?.sendStartHour ?? DEFAULTS.sendStartHour,
    sendEndHour: limits?.sendEndHour ?? DEFAULTS.sendEndHour,
    monthlyCreditCap: limits?.monthlyCreditCap ?? DEFAULTS.monthlyCreditCap,
  };
}

export const ASK_WORDS: Record<CampaignAsk, string> = {
  walkthrough: "Schedule a walkthrough",
  quote: "Request a quote",
  both: "A walkthrough or a quote",
};

// ── Audience ──────────────────────────────────────────────────────────────────────────────────────────

export const BUCKETS = ["ready", "needs_research", "duplicate", "excluded", "unverifiable"] as const;
export type Bucket = (typeof BUCKETS)[number];
export const BUCKET_WORDS: Record<Bucket, string> = {
  ready: "Ready to email",
  needs_research: "Needs research",
  duplicate: "Already known",
  excluded: "Excluded",
  unverifiable: "Can't verify",
};

export type AudienceRow = {
  org: Org;
  contact: Contact | null;
  bucket: Bucket;
  why: string;
  next: string;
  enrollment: Doc<"prospectorEnrollments"> | null;
  inPlaces: boolean;
};

const norm = (value: string) => value.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "").trim();

function excludedByCampaign(campaign: Pick<Campaign, "exclusions">, org: Org): boolean {
  const name = org.name.toLowerCase();
  return campaign.exclusions.some((entry) => {
    const e = norm(entry);
    if (!e) return false;
    if (e.includes(".") && org.domain) return norm(org.domain) === e;
    return name.includes(e);
  });
}

function inPlaces(places: readonly string[], org: Org): boolean {
  if (!places.length) return true;
  const city = org.address?.city?.toLowerCase();
  const zip = org.address?.postalCode?.slice(0, 5);
  return places.some((place) => {
    const p = place.toLowerCase().trim();
    return /^\d{5}$/.test(p) ? p === zip : city !== undefined && (city === p || p.startsWith(`${city},`) || p.split(",")[0]?.trim() === city);
  });
}

/** The businesses this campaign can draw on: its searches, its uploaded lists, those already chosen, and ready ones already researched. */
async function poolOf(ctx: Ctx, campaign: Campaign): Promise<{ orgs: Org[]; enrollments: Map<string, Doc<"prospectorEnrollments">> }> {
  const byId = new Map<string, Org>();
  const enrollments = new Map<string, Doc<"prospectorEnrollments">>();
  const rows = await ctx.db
    .query("prospectorEnrollments")
    .withIndex("by_campaign_state", (q) => q.eq("campaignId", campaign._id))
    .take(1000);
  for (const row of rows) {
    enrollments.set(row.organizationId, row);
    const org = await ctx.db.get(row.organizationId);
    if (org) byId.set(org._id, org);
  }
  for (const runId of campaign.runIds.slice(-10)) {
    const found = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_run", (q) => q.eq("runId", runId))
      .take(300);
    for (const org of found) byId.set(org._id, org);
  }
  if (campaign.importIds.length) {
    const imports = new Set<string>(campaign.importIds);
    const recent = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_updated", (q) => q.eq("companyId", campaign.companyId))
      .order("desc")
      .take(1000);
    for (const org of recent) if (org.source.importId && imports.has(org.source.importId)) byId.set(org._id, org);
  }
  // Businesses Prospector already researched for this company, not yet written to, can be chosen without a new search.
  for (const stage of ["ready", "researched"] as const) {
    const found = await ctx.db
      .query("prospectorOrganizations")
      .withIndex("by_company_stage", (q) => q.eq("companyId", campaign.companyId).eq("stage", stage))
      .order("desc")
      .take(200);
    for (const org of found) byId.set(org._id, org);
  }
  return { orgs: [...byId.values()], enrollments };
}

/** One business, sorted into a bucket with the reason, as the server sees it now. Selection is checked against this. */
export async function judge(ctx: Ctx, campaign: Campaign, org: Org, enrollment: Doc<"prospectorEnrollments"> | null, now: number): Promise<Omit<AudienceRow, "org" | "enrollment" | "inPlaces">> {
  const contacts = await ctx.db
    .query("prospectorContacts")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .take(20);
  const named = contacts.find((c) => c.email) ?? contacts[0] ?? null;
  if (enrollment?.state === "excluded") return { contact: named, bucket: "excluded", why: enrollment.reason ?? "You left it out of this campaign.", next: "Nothing. Add it back if you change your mind." };
  if (org.stage === "do_not_contact") return { contact: named, bucket: "excluded", why: "Asked not to be contacted.", next: "Never contacted again." };
  if (org.stage === "set_aside" || org.fit?.verdict === "not_suitable") return { contact: named, bucket: "excluded", why: org.setAsideReason ?? "It didn't pass the fit checks for your strategy.", next: "Nothing." };
  if (excludedByCampaign(campaign, org)) return { contact: named, bucket: "excluded", why: "On this campaign's exclusions.", next: "Nothing." };
  if (org.customerId) return { contact: named, bucket: "duplicate", why: "Already one of your customers.", next: "Prospector never prospects your customers." };
  if (org.owner === "sales" || org.stage === "handed_off" || org.opportunityId) return { contact: named, bucket: "duplicate", why: "Sales already has this business.", next: "Sales follows up; Prospector stays out." };
  const elsewhere = await ctx.db
    .query("prospectorEnrollments")
    .withIndex("by_company_org", (q) => q.eq("companyId", campaign.companyId).eq("organizationId", org._id))
    .take(10);
  for (const row of elsewhere) {
    if (row.campaignId === campaign._id || (row.state !== "selected" && row.state !== "enrolled")) continue;
    const other = await ctx.db.get(row.campaignId);
    if (other && other.status !== "archived") return { contact: named, bucket: "duplicate", why: `Already in your campaign “${other.name}”.`, next: "One business is in one campaign at a time." };
  }
  const open = await ctx.db
    .query("prospectorSequences")
    .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
    .order("desc")
    .take(5);
  const live = open.find((s) => s.state === "awaiting_approval" || s.state === "scheduled" || s.state === "active" || s.state === "answering");
  if (live && live.campaignId !== campaign._id) return { contact: named, bucket: "duplicate", why: "Already in a conversation with Prospector.", next: "That conversation continues; nothing new is started." };
  if (!live && org.coolDownUntil !== undefined && org.coolDownUntil > now) return { contact: named, bucket: "duplicate", why: "Emailed before and resting.", next: `Can be written to again after ${new Date(org.coolDownUntil).toISOString().slice(0, 10)}.` };
  if (!live && org.lastContactedAt !== undefined && enrollment?.state !== "enrolled") return { contact: named, bucket: "duplicate", why: "Prospector has emailed this business before.", next: "Not written to again from a new campaign." };

  let listed: string | null = null;
  for (const contact of contacts) {
    if (!contact.email || !eligibility(contact, now).ok) continue;
    const blocked = await doNotContact(ctx, campaign.companyId, contact.email.toLowerCase(), org);
    if (blocked) {
      listed = blocked.words;
      continue;
    }
    return { contact, bucket: "ready", why: org.fit?.verdict === "suitable" ? "Fits your strategy and has a verified work address." : "Has a verified work address.", next: enrollment?.state === "enrolled" ? "Enrolled" : enrollment?.state === "selected" ? "Chosen for this campaign" : "Choose it to include it" };
  }
  if (listed) return { contact: named, bucket: "excluded", why: listed, next: "Never contacted." };
  const checked = contacts.filter((c) => c.email && c.verification !== undefined);
  if (checked.length && checked.every((c) => !eligibility(c, now).ok) && contacts.every((c) => !c.email || c.verification !== undefined)) {
    const reason = checked.map((c) => eligibility(c, now).reason)[0] ?? "The address couldn't be verified.";
    return { contact: named, bucket: "unverifiable", why: reason, next: "Prospector doesn't write to an address it can't verify." };
  }
  if (!contacts.some((c) => c.email)) return { contact: named, bucket: "needs_research", why: "No buyer's work address found yet.", next: org.source.kind === "upload" ? "Add a contact to your list, or let Prospector look." : "Prospector looks for the right person next." };
  return { contact: named, bucket: "needs_research", why: "The address isn't verified yet.", next: org.source.kind === "upload" ? "Addresses from a list are checked before anyone is written to." : "Checked before anyone is written to." };
}

export async function audienceOf(ctx: Ctx, campaign: Campaign, now: number): Promise<AudienceRow[]> {
  const { orgs, enrollments } = await poolOf(ctx, campaign);
  const out: AudienceRow[] = [];
  for (const org of orgs) {
    const enrollment = enrollments.get(org._id) ?? null;
    const verdict = await judge(ctx, campaign, org, enrollment, now);
    out.push({ org, enrollment, inPlaces: inPlaces(campaign.places, org), ...verdict });
  }
  const rank: Record<Bucket, number> = { ready: 0, needs_research: 1, unverifiable: 2, duplicate: 3, excluded: 4 };
  return out.sort((a, b) => rank[a.bucket] - rank[b.bucket] || Number(b.inPlaces) - Number(a.inPlaces) || a.org.name.localeCompare(b.org.name));
}

export async function chosenOf(ctx: Ctx, campaignId: Id<"prospectorCampaigns">): Promise<Doc<"prospectorEnrollments">[]> {
  const [selected, enrolled] = await Promise.all(
    (["selected", "enrolled"] as const).map((state) =>
      ctx.db
        .query("prospectorEnrollments")
        .withIndex("by_campaign_state", (q) => q.eq("campaignId", campaignId).eq("state", state))
        .take(1000),
    ),
  );
  return [...selected!, ...enrolled!];
}

// ── Links ─────────────────────────────────────────────────────────────────────────────────────────────

export function linksReady(): boolean {
  return salesLinksConfigured() && linkOrigin() !== null;
}

/**
 * The first-party links an email carries: one opaque, revocable link per purpose, made for this thread (or, with
 * `preview`, for the Owner's preview and test emails, which file nothing). The URL carries no personal details.
 */
export async function linksFor(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; campaign: Campaign; preview: boolean; sequenceId?: Id<"prospectorSequences">; organizationId?: Id<"prospectorOrganizations">; contactId?: Id<"prospectorContacts">; now: number },
): Promise<Links | null> {
  if (!linksReady()) return null;
  const { campaign, now } = input;
  const purposes: ("walkthrough" | "quote")[] = campaign.ask === "both" ? ["walkthrough", "quote"] : [campaign.ask];
  const walk = await scheduleReadiness(ctx, input.company);
  const out: Links = {};
  for (const purpose of purposes) {
    let publicId: string | null = null;
    if (input.preview) {
      const existing = await ctx.db
        .query("prospectorLinks")
        .withIndex("by_company_created", (q) => q.eq("companyId", campaign.companyId))
        .order("desc")
        .take(50);
      publicId = existing.find((row) => row.preview && row.campaignId === campaign._id && row.purpose === purpose && row.revokedAt === undefined && row.expiresAt > now)?.publicId ?? null;
    } else if (input.sequenceId) {
      const existing = await ctx.db
        .query("prospectorLinks")
        .withIndex("by_sequence", (q) => q.eq("sequenceId", input.sequenceId))
        .take(5);
      publicId = existing.find((row) => row.purpose === purpose && row.revokedAt === undefined)?.publicId ?? null;
    }
    if (!publicId) {
      publicId = newLinkId();
      await ctx.db.insert("prospectorLinks", {
        companyId: campaign.companyId,
        publicId,
        purpose,
        campaignId: campaign._id,
        ...(input.sequenceId ? { sequenceId: input.sequenceId } : {}),
        ...(input.organizationId ? { organizationId: input.organizationId } : {}),
        ...(input.contactId ? { contactId: input.contactId } : {}),
        preview: input.preview,
        expiresAt: now + (input.preview ? 14 : LINK_DAYS) * DAY,
        opens: 0,
        createdAt: now,
      });
    }
    const token = await linkToken("prospect", publicId);
    if (!token) return null;
    const url = linkUrl("prospect", token);
    if (purpose === "walkthrough") out.walkthrough = { url, mode: walk.ok ? "book" : "request" };
    else out.quote = url;
  }
  return out;
}

/** Links already made for a thread, for its follow-ups: the same links, never new ones. */
export async function threadLinks(ctx: MutationCtx, company: Doc<"companies">, sequence: Doc<"prospectorSequences">): Promise<Links> {
  const rows = await ctx.db
    .query("prospectorLinks")
    .withIndex("by_sequence", (q) => q.eq("sequenceId", sequence._id))
    .take(5);
  const walk = await scheduleReadiness(ctx, company);
  const out: Links = {};
  for (const row of rows) {
    if (row.revokedAt !== undefined || row.preview) continue;
    const token = await linkToken("prospect", row.publicId);
    if (!token) continue;
    if (row.purpose === "walkthrough") out.walkthrough = { url: linkUrl("prospect", token), mode: walk.ok ? "book" : "request" };
    else out.quote = linkUrl("prospect", token);
  }
  return out;
}

// ── Drafts ────────────────────────────────────────────────────────────────────────────────────────────

async function factsOf(ctx: Ctx, orgId: Id<"prospectorOrganizations">): Promise<WriteFact[]> {
  const rows = await ctx.db
    .query("prospectorFacts")
    .withIndex("by_organization", (q) => q.eq("organizationId", orgId))
    .take(50);
  return rows
    .filter((fact) => fact.usable && fact.kind === "fact" && fact.confidence !== "low")
    .map((fact) => ({ id: fact._id, statement: fact.statement, topic: fact.topic, source: fact.source.label, retrievedAt: fact.retrievedAt }));
}

export async function latestDraft(ctx: Ctx, campaignId: Id<"prospectorCampaigns">, orgId: Id<"prospectorOrganizations">): Promise<Doc<"prospectorDrafts"> | null> {
  return ctx.db
    .query("prospectorDrafts")
    .withIndex("by_campaign_org", (q) => q.eq("campaignId", campaignId).eq("organizationId", orgId))
    .order("desc")
    .first();
}

/**
 * The written parts for one business: the Owner's edit when there is one, else the rules writer's (a model writer
 * slots in here once its rate is approved; its output is held to the same `validateParts`). A draft written for an
 * older version is written again unless a person edited it.
 */
export async function ensureDraft(
  ctx: MutationCtx,
  input: { settings: Doc<"prospectorSettings">; campaign: Campaign; org: Org; contact: Contact; now: number; regenerate?: boolean },
): Promise<Doc<"prospectorDrafts"> | { error: string }> {
  const { settings, campaign, org, contact, now } = input;
  const existing = await latestDraft(ctx, campaign._id, org._id);
  if (existing && !input.regenerate && existing.contactId === contact._id && (existing.edited || existing.version === campaign.version)) return existing;
  const { services, claims } = await offerOf(ctx, settings);
  const facts = await factsOf(ctx, org._id);
  const variant = input.regenerate && existing ? ((existing.writer === "rules" ? Number(existing.angle.split(":")[1] ?? 0) : 0) + 1) % 3 : 0;
  const written = rulesParts({ org: { name: org.name, target: org.target, city: org.address?.city }, services, claims, facts, ask: campaign.ask, guidance: campaign.guidance, variant });
  if ("error" in written) return written;
  const problems = validateParts(written.parts, { claims, guidance: campaign.guidance, step: 1 });
  const row = {
    companyId: campaign.companyId,
    campaignId: campaign._id,
    version: campaign.version,
    organizationId: org._id,
    contactId: contact._id,
    ...written.parts,
    writer: "rules" as const,
    angle: `${written.angle}:${variant}`,
    factIds: written.factIds as Id<"prospectorFacts">[],
    reason: written.reason,
    ...(written.needsReview || problems.length ? { needsReview: problems.length ? problems.join(" ") : written.needsReview } : {}),
    edited: false,
    createdAt: now,
    updatedAt: now,
  };
  if (existing) {
    await ctx.db.replace(existing._id, row);
    return (await ctx.db.get(existing._id))!;
  }
  const id = await ctx.db.insert("prospectorDrafts", row);
  return (await ctx.db.get(id))!;
}

export const partsOf = (draft: Pick<Doc<"prospectorDrafts">, "subject" | "opening" | "offer" | "closing">): Parts => ({ subject: draft.subject, opening: draft.opening, offer: draft.offer, closing: draft.closing });

export function senderOf(settings: Doc<"prospectorSettings">) {
  return { name: settings.senderName ?? "", postalAddress: settings.postalAddress ?? "" };
}

// ── Approval ──────────────────────────────────────────────────────────────────────────────────────────

function fnv(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

export type Review = {
  hash: string;
  recipients: number;
  sender: string | null;
  firstOrganizationId: Id<"prospectorOrganizations"> | null;
  draft: Doc<"prospectorDrafts"> | null;
  destination: "book" | "request" | "quote" | "both" | null;
  blockers: string[];
  words: string;
};

/**
 * What approving would authorize, and its fingerprint: the version, the ask and where its links go, the sender, the
 * exact businesses, the schedule, the review mode and the first email's words. The launch recomputes it; a mismatch
 * means something changed since the Owner looked, and nothing is approved.
 */
export async function reviewOf(ctx: Ctx, company: Doc<"companies">, settings: Doc<"prospectorSettings"> | null, campaign: Campaign): Promise<Review> {
  const chosen = await chosenOf(ctx, campaign._id);
  const ids = chosen.map((row) => row.organizationId as string).sort();
  const { connection: mailbox, shared } = await offeredMailboxOf(ctx, company._id);
  const sender = mailbox && settings?.senderName ? `${settings.senderName} <${mailbox.address}>` : null;
  const firstId = campaign.firstOrganizationId && ids.includes(campaign.firstOrganizationId) ? campaign.firstOrganizationId : ((ids[0] as Id<"prospectorOrganizations"> | undefined) ?? null);
  const draft = firstId ? await latestDraft(ctx, campaign._id, firstId) : null;
  const walk = campaign.ask === "quote" ? null : await scheduleReadiness(ctx, company);
  const destination = campaign.ask === "quote" ? "quote" : campaign.ask === "both" ? "both" : walk?.ok ? "book" : "request";
  const blockers: string[] = [];
  if (!ids.length) blockers.push("Choose at least one business that is ready to email.");
  if (ids.length > campaign.schedule.total) blockers.push(`You chose ${ids.length} businesses; this campaign allows ${campaign.schedule.total}. Raise the total or choose fewer.`);
  if (!draft) blockers.push("Prepare the first email so you can read it.");
  else if (draft.needsReview && validateParts(partsOf(draft), { claims: (await claimsFor(ctx, settings)), guidance: campaign.guidance, step: 1 }).length) blockers.push(`The first email needs an edit: ${draft.needsReview}`);
  if (!sender) blockers.push("Connect the Gmail inbox Prospector sends from.");
  if (!settings?.senderName || (settings.postalAddress?.length ?? 0) < 10) blockers.push("Add your business name and postal address; every email carries them.");
  if (!linksReady()) blockers.push("The links in the email can't be made yet; Selestial has to finish setting them up.");
  const material = JSON.stringify({
    v: campaign.version,
    ask: campaign.ask,
    destination,
    guidance: campaign.guidance,
    sender,
    ids,
    schedule: campaign.schedule,
    review: campaign.reviewMode,
    first: draft ? { org: draft.organizationId, contact: draft.contactId, ...partsOf(draft) } : null,
  });
  const n = ids.length;
  const words = `Approve this email and start outreach to ${n} selected business${n === 1 ? "" : "es"}. Up to ${campaign.schedule.dailyNew} new business${campaign.schedule.dailyNew === 1 ? "" : "es"} per day.${shared && mailbox ? ` They go from ${mailbox.address}, and approving lets Prospector use that Gmail.` : ""}`;
  return { hash: fnv(material), recipients: n, sender, firstOrganizationId: firstId, draft, destination, blockers, words };
}

async function claimsFor(ctx: Ctx, settings: Doc<"prospectorSettings"> | null) {
  if (!settings) return [];
  const marketing = await ctx.db
    .query("marketingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", settings.companyId))
    .first();
  return (marketing?.claims ?? []).filter((claim) => settings.claims.includes(claim.id));
}

/** Whether a campaign's approval still covers what it is now. */
export function approvalCurrent(campaign: Pick<Campaign, "approval" | "version">): boolean {
  return campaign.approval !== undefined && campaign.approval.version === campaign.version;
}

/**
 * A change to a campaign: a new version. An active one changed this way pauses until the Owner approves again;
 * `narrowing` (a lower daily limit or total) applies at once and keeps the approval.
 */
export async function changeCampaign(ctx: MutationCtx, campaign: Campaign, patch: Partial<Campaign>, now: number, narrowing = false): Promise<void> {
  if (campaign.status === "archived") throw userError("This campaign is archived. Start a new one, or copy it.");
  if (narrowing && campaign.approval) {
    await ctx.db.patch(campaign._id, { ...patch, version: campaign.version + 1, approval: { ...campaign.approval, version: campaign.version + 1 }, updatedAt: now });
    return;
  }
  const live = campaign.status === "active";
  await ctx.db.patch(campaign._id, { ...patch, version: campaign.version + 1, ...(live ? { status: "paused" as const, pausedAt: now, pausedReason: CHANGED } : {}), updatedAt: now });
}

// ── Preparing a campaign's first email ────────────────────────────────────────────────────────────────

/**
 * One enrolled business's first email: the draft's parts rendered with this thread's own links, signature and
 * footer, checked again (parts, claims, essentials), then queued within the limits or filed for approval:
 *  - a draft that needs a person to read it always waits for approval;
 *  - "Review every email" files each one;
 *  - the first email the Owner approved at launch goes as approved.
 */
export async function prepareCampaignEmail(
  ctx: MutationCtx,
  input: { company: Doc<"companies">; settings: Doc<"prospectorSettings">; campaign: Campaign; org: Org; contact: Contact; now: number; approvedBy?: Id<"members"> },
): Promise<Prepared> {
  const { company, settings, campaign, org, contact, now } = input;
  if (org.owner !== "prospector") return { kind: "held", words: "Sales owns this account, so Prospector writes nothing there." };
  if (org.pausedAt !== undefined) return { kind: "held", words: "Paused for this account." };
  if (await openSequenceOf(ctx, org._id)) return { kind: "held", words: "Already in a conversation with this business." };
  if (!contact.email || !eligibility(contact, now).ok) return { kind: "held", words: "No verified address to write to." };
  if (!settings.senderName || !settings.postalAddress) return { kind: "held", words: "Add your business name and postal address; every prospecting email carries them." };
  const listed = await doNotContact(ctx, company._id, contact.email.toLowerCase(), org);
  if (listed) return { kind: "held", words: listed.words };
  const authority = await authorityFor(ctx, company._id, "prospector.send_outreach", now);
  if (authority.kind !== "level") return { kind: "held", words: authority.kind === "paused" ? "Prospector is paused." : authority.kind === "unavailable" ? authority.why : "First emails aren't allowed." };
  if (authority.level === "off") return { kind: "held", words: "First emails are turned off in Agent Controls." };

  const draft = await ensureDraft(ctx, { settings, campaign, org, contact, now });
  if ("error" in draft) return { kind: "held", words: draft.error };
  const { services, claims } = await offerOf(ctx, settings);
  void services;
  const parts = partsOf(draft);
  const problems = validateParts(parts, { claims, guidance: campaign.guidance, step: 1 });
  if (problems.length) return { kind: "held", words: `The email needs an edit before it can go: ${problems.join(" ")}`.slice(0, 300) };

  const replyKey = randomKey();
  const unsubscribeUrl = optOutUrl(replyKey) ?? undefined;
  const zone = zoneFor(org.address?.state, company.timezone);
  const sendAt = nextWindow(now, zone, settings.limits.sendStartHour, settings.limits.sendEndHour);
  const approved = input.approvedBy !== undefined;
  const ask = !approved && (draft.needsReview !== undefined || campaign.reviewMode === "every_email" || authority.level === "propose");
  const review = await reviewState(ctx, company._id);
  const sequenceId = await ctx.db.insert("prospectorSequences", {
    companyId: company._id,
    organizationId: org._id,
    contactId: contact._id,
    state: ask ? "awaiting_approval" : "scheduled",
    sent: 0,
    ...(ask ? {} : { nextSendAt: sendAt }),
    replyKey,
    angle: draft.angle.split(":")[0] ?? draft.angle,
    factIds: draft.factIds,
    campaignId: campaign._id,
    startedAt: now,
    updatedAt: now,
  });
  const links = await linksFor(ctx, { company, campaign, preview: false, sequenceId, organizationId: org._id, contactId: contact._id, now });
  // Nothing half-made is left behind: a thread that can't carry its email is removed with its links.
  const undo = async () => {
    for (const row of await ctx.db.query("prospectorLinks").withIndex("by_sequence", (q) => q.eq("sequenceId", sequenceId)).take(5)) await ctx.db.delete(row._id);
    await ctx.db.delete(sequenceId);
  };
  if (!links) {
    await undo();
    return { kind: "held", words: "The email's links can't be made yet, so nothing was prepared." };
  }
  const { subject, body } = renderEmail({ parts, firstName: contact.name, ask: campaign.ask, links, sender: senderOf(settings), ...(unsubscribeUrl ? { unsubscribeUrl } : {}) });
  const missing = missingEssentials(body, senderOf(settings));
  const claimProblems = checkClaims(subject, body, claims);
  if (missing.length || claimProblems.length || wordCount(body) > 160) {
    await undo();
    return { kind: "held", words: missing.length ? `The email is missing ${missing.join(" and ")}.` : claimProblems.length ? "The email didn't pass the claims check." : "The email is too long." };
  }
  await ctx.db.insert("prospectorMessages", {
    companyId: company._id,
    sequenceId,
    organizationId: org._id,
    contactId: contact._id,
    direction: "out",
    step: 1,
    kind: "first",
    subject,
    body,
    state: ask ? "awaiting_approval" : "queued",
    to: contact.email,
    ...(ask ? {} : { sendAfter: sendAt }),
    ...(approved ? { approvedAt: now } : {}),
    claims: draft.needsReview ? [] : claims.filter((claim) => body.includes(claim.text)).map((claim) => claim.id),
    factIds: draft.factIds,
    createdAt: now,
  });
  await ctx.db.patch(org._id, { activeContactId: contact._id, nextAction: ask ? "First email waiting for your approval." : review.state === "open" ? `First email ready. ${REVIEW_WAIT}` : "First email scheduled for the next sending window.", updatedAt: now });
  if (!ask) return { kind: "scheduled", sequenceId, sendAt };
  const approvalId = await askToSend(ctx, { companyId: company._id, sequenceId, org, contact, to: contact.email, subject, body, step: 1, now });
  return { kind: "awaiting_approval", sequenceId, approvalId };
}
