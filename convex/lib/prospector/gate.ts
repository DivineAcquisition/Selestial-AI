/**
 * The checks immediately before each Prospector email leaves (the brief, section 16; decision 4). Preparing an
 * email decided nothing about sending it: everything is read again here, in the same transaction that hands the
 * email to the mailbox.
 *
 *  1. Entitlement and pauses: the plan, the company's standing, Prospector's pause (agent), the outreach pause
 *     (campaign, first emails only) and the account's own pause.
 *  2. Suppression: the person or business opted out, bounced, replied, went to Sales, became a customer, or is on
 *     the do-not-contact list or the company's suppression list; the address is no longer the verified one.
 *  3. Authority: Agent Controls' level for first emails or follow-ups. Ask me first needs this exact email approved.
 *     And the first-email review (decision 7): until the Owner has approved one of Prospector's first emails, no
 *     first email goes. One waits for the Owner as the review; the others wait for it.
 *  4. Budget: sending from the company's own mailbox costs no Selestial Credits (lib/billing/rateCards.ts), so there
 *     is nothing to reserve here; paid research was reserved against the monthly cap before it ran.
 *  5. The mailbox, the recipient's sending hours, the mailbox's daily limit and its bounce record.
 *
 * Pure reads: the caller acts on the answer.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { activeSuppressions, blockingSuppression } from "../compliance/permissions";
import { agentState, outreachState } from "./access";
import { areaAnswer, prospectingArea } from "./area";
import { checkClaims } from "./compose";
import { eligibility } from "./contacts";
import { domainOf, isCustomer } from "./fit";
import { allowanceOf, mailboxView, startOfToday } from "./mailbox";
import { isStopped, STOP_WORDS } from "./release";
import { insideWindow, nextWindow, zoneFor } from "./schedule";
import { GENERAL_RELEASE_AT, type StopReason } from "./spec";

const HOUR = 60 * 60 * 1000;
/** How soon a thread held by a pause or a missing mailbox is looked at again. */
const RECHECK = HOUR;
/** Why an email waits while its account is paused; resuming the account releases what waits for this alone. */
export const ACCOUNT_PAUSED = "Paused for this account.";
/** Why a first email waits while the Owner's review of Prospector's first email is open; deciding it releases them. */
export const REVIEW_WAIT = "Waiting for you to review Prospector's first email.";

/**
 * Where the company's first-email review stands (decision 7). "approved": the Owner approved one of Prospector's first
 * emails, so first emails go within the limits. "open": one waits for the Owner now. "none": the next first email
 * Prospector prepares, or the next one held, is filed as the review.
 */
export async function reviewState(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<{ state: "approved" | "none" } | { state: "open"; approvalId: Id<"approvals"> }> {
  const settings = await ctx.db
    .query("prospectorSettings")
    .withIndex("by_company", (q) => q.eq("companyId", companyId))
    .first();
  // A review approved before the general release doesn't carry over: the first email after it is reviewed afresh.
  if (settings?.firstEmailApprovedAt !== undefined && settings.firstEmailApprovedAt >= GENERAL_RELEASE_AT) return { state: "approved" };
  const pointer = settings?.firstReviewApprovalId;
  if (!pointer) return { state: "none" };
  // A pointer to an approval no longer waiting opens nothing: the next first email becomes the review.
  const approval = await ctx.db.get(pointer);
  return approval && approval.status === "pending" && approval.companyId === companyId ? { state: "open", approvalId: pointer } : { state: "none" };
}

export type Gate =
  | { kind: "send" }
  | { kind: "later"; at: number; words: string }
  | { kind: "approval"; firstReview?: boolean }
  | { kind: "stop"; reason: StopReason; words: string }
  | { kind: "too_many_bounces"; words: string };

export type GateInput = {
  company: Doc<"companies">;
  settings: Doc<"prospectorSettings">;
  sequence: Doc<"prospectorSequences">;
  message: Doc<"prospectorMessages">;
  org: Doc<"prospectorOrganizations">;
  contact: Doc<"prospectorContacts">;
  mailbox: Doc<"mailboxConnections"> | null;
  now: number;
};

/**
 * The company's do-not-contact list (address, its domain, the business's domain or name) and its suppression list
 * for marketing email. Null when the address may be written to.
 */
export async function doNotContact(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, address: string, org: Pick<Doc<"prospectorOrganizations">, "domain" | "nameKey">): Promise<{ reason: "not_eligible" | "opted_out"; words: string } | null> {
  const emailDomain = domainOf(address);
  for (const [kind, value] of [["email", address], ["domain", emailDomain], ["domain", org.domain ?? null], ["name", org.nameKey]] as const) {
    if (!value) continue;
    const listed = await ctx.db
      .query("prospectorExclusions")
      .withIndex("by_company_kind_value", (q) => q.eq("companyId", companyId).eq("kind", kind).eq("value", value))
      .first();
    if (listed) return { reason: "not_eligible", words: "On your do-not-contact list." };
  }
  if (blockingSuppression(await activeSuppressions(ctx, companyId, "email", address), "marketing")) return { reason: "opted_out", words: "On your suppression list for marketing email." };
  return null;
}

/**
 * Whether the strategy, as it is now, still covers this email. A first email or follow-up goes only to a business
 * in an industry the strategy names, inside the prospecting area, and of a size it allows; any email states only
 * claims the strategy still confirms, and passes the claims check against them. An answer to someone who wrote
 * back is not held to the industry, area or size. Null when it may go.
 */
export async function outsideStrategy(
  ctx: Pick<MutationCtx, "db">,
  input: { company: Doc<"companies">; settings: Doc<"prospectorSettings">; message: Doc<"prospectorMessages">; org: Doc<"prospectorOrganizations">; answer: boolean },
): Promise<string | null> {
  const { company, settings, message, org } = input;
  if (!input.answer) {
    if (org.target !== undefined && !settings.targets.includes(org.target)) return "Its industry is no longer in your strategy, so this email wasn't sent.";
    if (org.employees !== undefined && ((settings.minEmployees !== undefined && org.employees < settings.minEmployees) || (settings.maxEmployees !== undefined && org.employees > settings.maxEmployees))) return "Its size is outside the sizes your strategy now allows, so this email wasn't sent.";
    const locations = await ctx.db
      .query("prospectorLocations")
      .withIndex("by_organization", (q) => q.eq("organizationId", org._id))
      .take(50);
    const places = locations.length ? locations.map((row) => row.address) : org.address ? [org.address] : [];
    const area = prospectingArea(company, settings);
    // Only a business placed outside counts: one that can't be placed was judged when it was found.
    if (places.length && places.every((place) => areaAnswer(area, place).inside === false)) return "It is outside your prospecting area as it is now, so this email wasn't sent.";
  }
  const used = message.claims ?? [];
  if (used.some((id) => !settings.claims.includes(id))) return "It states a claim your strategy no longer confirms, so it wasn't sent.";
  const marketing = await ctx.db
    .query("marketingSetups")
    .withIndex("by_company", (q) => q.eq("companyId", settings.companyId))
    .first();
  const claims = (marketing?.claims ?? []).filter((claim) => settings.claims.includes(claim.id));
  if (used.some((id) => !claims.some((claim) => claim.id === id))) return "It states a claim that is no longer confirmed, so it wasn't sent.";
  if (checkClaims(message.subject, message.body, claims).length) return "It no longer passes the claims check against your confirmed claims, so it wasn't sent.";
  return null;
}

export async function checkBeforeSend(ctx: MutationCtx, input: GateInput): Promise<Gate> {
  const { company, settings, message, org, contact, mailbox, now } = input;
  const answer = message.kind === "answer";
  const first = message.step <= 1 && !answer;

  // 1. Entitlement and pauses: the email waits, unchanged.
  const agent = agentState(company, settings);
  if (!agent.ok) return { kind: "later", at: now + RECHECK, words: agent.reason };
  // The Owner's pause holds every outgoing text and email to contacts, whoever prepared it (companies.pauseMessaging).
  if (isStopped("outreach", company._id)) return { kind: "later", at: now + RECHECK, words: STOP_WORDS.outreach };
  if (company.messagingPause) return { kind: "later", at: now + RECHECK, words: "Messaging is paused by the Owner. This email waits and goes when messaging resumes." };
  if (first) {
    const outreach = outreachState(company, settings, now);
    if (!outreach.ok) return { kind: "later", at: Math.max(settings.outreachPausedUntil ?? 0, now + RECHECK), words: outreach.reason };
  }
  if (org.pausedAt !== undefined) return { kind: "later", at: now + RECHECK, words: ACCOUNT_PAUSED };

  // 2. Suppression: the thread ends and nothing more is written.
  if (org.owner !== "prospector" || org.stage === "handed_off") return { kind: "stop", reason: "handed_off", words: "Sales owns this account now, so Prospector writes nothing more." };
  // An answer is the one email that goes to someone who replied; anything else stops at a reply.
  if (!answer && (org.stage === "replied" || contact.state === "replied")) return { kind: "stop", reason: "replied", words: "They replied, so the follow-ups stopped." };
  if (org.stage === "do_not_contact" || contact.state === "opted_out" || contact.state === "do_not_contact") return { kind: "stop", reason: "opted_out", words: "Asked not to be contacted." };
  if (contact.state === "bounced") return { kind: "stop", reason: "bounced", words: "An earlier email to this address bounced." };
  const address = contact.email?.toLowerCase();
  if (!address || !message.to || message.to.toLowerCase() !== address) return { kind: "stop", reason: "superseded", words: "The person's address changed after this email was written, so it wasn't sent." };
  // They wrote from this address, so an answer needs no verification of it; everything else does.
  const eligible = answer ? { ok: true, reason: "" } : eligibility(contact, now);
  if (!eligible.ok) return { kind: "stop", reason: "not_eligible", words: eligible.reason };
  const listed = await doNotContact(ctx, company._id, address, org);
  if (listed) return { kind: "stop", ...listed };
  const customer = await ctx.db
    .query("customers")
    .withIndex("by_company_email", (q) => q.eq("companyId", company._id).eq("email", address))
    .first();
  // Once more by its name and website, at any size of company: it may have become a customer since it was researched.
  if (customer || org.customerId || (!answer && (await isCustomer(ctx, company._id, org)))) return { kind: "stop", reason: "not_eligible", words: "Now one of your customers. Prospector never prospects your customers." };
  // The strategy as it is now (the Owner's decision): narrowing it applies to emails already queued or approved.
  const outside = await outsideStrategy(ctx, { company, settings, message, org, answer });
  if (outside) return { kind: "stop", reason: "not_eligible", words: outside };

  // 3. Authority, as Agent Controls says now.
  const authority = await authorityFor(ctx, company._id, answer ? "prospector.reply_and_qualify" : first ? "prospector.send_outreach" : "prospector.send_follow_up", now);
  if (authority.kind === "paused") return { kind: "later", at: now + RECHECK, words: "Prospector is paused in Agent Controls." };
  if (authority.kind === "unavailable") return { kind: "later", at: now + RECHECK, words: authority.why };
  if (authority.kind !== "level" || authority.level === "off") return { kind: "stop", reason: "owner", words: `${answer ? "Answers to replies" : first ? "First emails" : "Follow-ups"} are turned off in Agent Controls, so this one wasn't sent.` };
  // The campaign, read again now (docs/prospector/05-campaigns.md): archived stops the thread; paused, or changed since
  // the Owner approved it, holds every email of it, follow-ups included, until approved again. Answers to a person who
  // wrote back are not held by a campaign.
  if (input.sequence.campaignId && !answer) {
    const campaign = await ctx.db.get(input.sequence.campaignId);
    if (!campaign || campaign.status === "archived") return { kind: "stop", reason: "owner", words: "Its campaign was archived, so this email wasn't sent." };
    if (campaign.status !== "active") return { kind: "later", at: now + RECHECK, words: campaign.pausedReason ?? "Its campaign is paused. This email waits and goes when it resumes." };
    if (!campaign.approval || campaign.approval.version !== campaign.version) return { kind: "later", at: now + RECHECK, words: "Its campaign changed after you approved it. This email waits for your approval of the new version." };
  }
  // The first-email review: nothing goes before the Owner approves one of Prospector's first emails.
  if (first) {
    const review = await reviewState(ctx, company._id);
    if (review.state === "open") return { kind: "later", at: now + RECHECK, words: REVIEW_WAIT };
    if (review.state === "none") return { kind: "approval", firstReview: true };
  }
  // Dormant work: an email prepared before the general release goes only with an approval given after it. Checked after
  // the review, so one fresh approval serves both.
  if (message.createdAt < GENERAL_RELEASE_AT && (message.approvedAt === undefined || message.approvedAt < GENERAL_RELEASE_AT)) return { kind: "approval" };
  if (authority.level === "propose" && message.approvedAt === undefined) return { kind: "approval" };

  // 5. The mailbox, the hours where the recipient is, and today's limit.
  const view = mailboxView(mailbox);
  if (!view.ok || !mailbox) return { kind: "later", at: now + RECHECK, words: view.words };
  const zone = zoneFor(org.address?.state, company.timezone);
  const { sendStartHour: start, sendEndHour: end } = settings.limits;
  if (!insideWindow(now, zone, start, end)) return { kind: "later", at: nextWindow(now, zone, start, end), words: "Waiting for sending hours where they are." };
  if (first) {
    const allowance = await allowanceOf(ctx, { companyId: company._id, address: mailbox.address, limits: settings.limits, zone: company.timezone, now });
    if (allowance.tooManyBounces) return { kind: "too_many_bounces", words: `${allowance.bounced} of the last ${allowance.recent} first emails bounced.` };
    if (allowance.sentToday >= allowance.limit) {
      const tomorrow = startOfToday(now, company.timezone) + 24 * HOUR + 60_000;
      return { kind: "later", at: nextWindow(tomorrow, zone, start, end), words: `Today's limit of ${allowance.limit} new businesses is reached; it goes in the next sending window.` };
    }
  }
  return { kind: "send" };
}
