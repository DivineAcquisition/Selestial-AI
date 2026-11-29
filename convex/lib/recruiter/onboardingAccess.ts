/** Connect an accepted hire to the existing cleaner journey, without creating a second checklist. */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { ensureFollowUp } from "../cleaners/followUps";
import { preferredContactChannel, queueCleanerMessage } from "../cleaners/outbox";
import { issuePortalLink, portalLinkState, portalTokenFor, portalUrl } from "../cleaners/portal";
import { cleanersSettings, DAY } from "../cleaners/settings";
import { reportAction } from "../controls/report";
import { linkOrigin } from "../dispatch/links";
import { RECRUITER } from "./applications";

export const ONBOARDING_CONTACT = "recruiter.onboarding_reminder";

/** Called once by the handoff transaction. The accepted offer is never made contingent on delivery. */
export async function beginOnboarding(ctx: MutationCtx, company: Doc<"companies">, handoff: Doc<"onboardingHandoffs">) {
  const cleaner = await ctx.db.get(handoff.cleanerId);
  if (!cleaner || cleaner.companyId !== company._id || cleaner.rehireRestriction || (cleaner.status !== "onboarding" && cleaner.status !== "ready")) return;
  const settings = cleanersSettings(company);
  const now = Date.now();
  const link = await issuePortalLink(ctx, {
    companyId: company._id, holder: { cleanerId: cleaner._id }, purpose: "portal",
    expiresAt: now + settings.portalLinkDays * DAY, issuedBy: { kind: "agent", agent: "recruiter" }, actor: RECRUITER,
  });
  if (link) await ctx.db.patch(handoff._id, { portalLinkId: link._id });
  // The cleaner can continue on-screen even when automatic messaging is off. Reminder permissions are
  // evaluated by the existing follow-up engine when due, including if they change in the meantime.
  await ensureFollowUp(ctx, company, cleaner, "onboarding", now);
  const authority = await authorityFor(ctx, company._id, ONBOARDING_CONTACT);
  if (authority.kind !== "level" || (authority.level !== "execute" && authority.level !== "execute_and_report")) return;
  // Hiring started by email. Use the applicant's submitted address first, not a newly discovered phone
  // number without SMS permission. The shared sending policy still checks consent and suppressions.
  const channel = await preferredContactChannel(ctx, cleaner, ["email", "sms"]);
  if (!channel) return;
  const message = await queueCleanerMessage(ctx, {
    company, cleaner, channel, purpose: "portal_invitation", agent: "recruiter", actor: RECRUITER,
    subject: `Your next steps with ${company.name}`,
    body: `${company.name}: Thank you for accepting your offer, ${cleaner.name.split(/\s+/)[0]}. Continue your onboarding here: {link}\n\nYour progress is saved. The team will review your readiness before scheduling work.`,
    link, dedupeKey: `recruiter.onboarding_invite:${handoff._id}`,
  });
  await reportAction(ctx, { companyId: company._id, agent: "recruiter", action: ONBOARDING_CONTACT, level: authority.level,
    subject: { table: "cleaners", id: cleaner._id }, ref: handoff._id,
    stage: message.status === "queued" ? "queued" : "prepared", ok: message.status !== "not_sent", kind: "onboarding_invitation" });
}

/** Returned only by the successful acceptance mutation, never by an old/spent offer-link query. */
export async function onboardingContinuation(ctx: MutationCtx, handoff: Doc<"onboardingHandoffs">): Promise<string | null> {
  if (!linkOrigin()) return null;
  const cleaner = await ctx.db.get(handoff.cleanerId);
  if (!cleaner || cleaner.companyId !== handoff.companyId || cleaner.rehireRestriction || (cleaner.status !== "onboarding" && cleaner.status !== "ready")) return null;
  const link = handoff.portalLinkId ? await ctx.db.get(handoff.portalLinkId) : null;
  if (!link || link.companyId !== handoff.companyId || link.cleanerId !== cleaner._id || portalLinkState(link, Date.now()) !== "active") return null;
  const token = link ? await portalTokenFor(link) : null;
  return token ? portalUrl(token) : null;
}
