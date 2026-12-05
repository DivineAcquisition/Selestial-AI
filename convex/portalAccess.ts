/**
 * The office's side of the cleaner portal: inviting a cleaner, seeing what became of the invitation, copying
 * the link to send it another way, and ending access. One live portal link per cleaner: a new invitation ends
 * the old link, so a forwarded or lost message never keeps working alongside the new one.
 */
import { v } from "convex/values";

import { owned } from "./lib/access";
import { managerMutation, managerQuery } from "./lib/builders";
import { channelsFor, cleanerMessages, preferredContactChannel, queueCleanerMessage } from "./lib/cleaners/outbox";
import { cleanerLinks, issuePortalLink, portalLinksConfigured, portalLinkState, portalTokenFor, portalUrl, revokePortalLink, subcontractorLinks } from "./lib/cleaners/portal";
import { cleanersSettings, DAY } from "./lib/cleaners/settings";
import { MESSAGE_STATE_WORDS, PURPOSE_WORDS } from "./lib/cleaners/words";
import { userError } from "./lib/errors";
import { revokeAccount } from "./lib/field/accounts";
import { byMember, recordEvent } from "./lib/events";

const PURPOSE_LABEL = { portal: "Portal", task: "Onboarding link", availability: "Availability link", check_in: "Check-in link" } as const;
/** Inviting again within this long answers with the invitation already on its way, instead of a second one. */
const REPEAT_WINDOW = 10 * 60 * 1000;

export const access = managerQuery({
  args: { cleanerId: v.id("cleaners") },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    const now = Date.now();
    const links = await cleanerLinks(ctx, ctx.companyId, cleaner._id);
    const messages = await cleanerMessages(ctx, ctx.companyId, cleaner._id, 40);
    const signIns = await ctx.db
      .query("cleanerAccounts")
      .withIndex("by_company_cleaner", (q) => q.eq("companyId", ctx.companyId).eq("cleanerId", cleaner._id))
      .take(20);
    return {
      configured: portalLinksConfigured(),
      /** My Work sign-ins bound to this cleaner: the email, when and how it was connected, and whether it was ended. */
      myWork: signIns.map((row) => ({ accountId: row._id, email: row.email, linkedAt: row.linkedAt, linkedVia: row.linkedVia, revokedAt: row.revokedAt ?? null, revokeReason: row.revokeReason ?? null })),
      channels: channelsFor(cleaner, cleanersSettings(ctx.company).followUpChannels),
      links: links.slice(0, 15).map((link) => ({
        linkId: link._id,
        purpose: link.purpose,
        label: PURPOSE_LABEL[link.purpose],
        state: portalLinkState(link, now),
        issuedAt: link.issuedAt,
        expiresAt: link.expiresAt,
        revokeReason: link.revokeReason ?? null,
        /** The last thing they did through it. Opening a link is not recorded, so "not used" can mean "not opened" or "opened only". */
        lastActionAt: link.lastActionAt ?? null,
        by: link.issuedBy.kind === "agent" ? (link.issuedBy.agent === "recruiter" ? "Recruiter" : "Dispatch") : link.issuedBy.kind === "member" ? "A team member" : "Selestial",
      })),
      messages: messages
        .filter((message) => message.purpose !== "verification_code")
        .slice(0, 20)
        .map((message) => ({
          messageId: message._id,
          what: PURPOSE_WORDS[message.purpose] ?? "Message",
          channel: message.channel === "email" ? "email" : "text",
          status: message.status,
          words: MESSAGE_STATE_WORDS[message.status],
          problem: message.status === "not_sent" || message.status === "failed" || message.status === "held" ? (message.problem ?? null) : null,
          at: message.deliveredAt ?? message.sentAt ?? message.failedAt ?? message.queuedAt,
        })),
    };
  },
});

/**
 * Invites a cleaner to their portal: a new link (ending any older portal link) and one message on the channel
 * asked for, or the company's first that can reach them. A second press within a few minutes finds the first.
 */
export const invite = managerMutation({
  args: { cleanerId: v.id("cleaners"), channel: v.optional(v.union(v.literal("sms"), v.literal("email"))) },
  handler: async (ctx, args) => {
    const cleaner = await owned(ctx, args.cleanerId);
    if (cleaner.status === "ended") throw userError("This engagement has ended.");
    if (!portalLinksConfigured()) throw userError("Portal links are not set up on this deployment, so there is nothing to send. Selestial needs ACTION_LINK_SECRET set.");
    const now = Date.now();
    const links = await cleanerLinks(ctx, ctx.companyId, cleaner._id);
    const live = links.filter((link) => link.purpose === "portal" && portalLinkState(link, now) === "active");
    const fresh = live.find((link) => now - link.issuedAt < REPEAT_WINDOW);
    if (fresh) {
      const messages = await cleanerMessages(ctx, ctx.companyId, cleaner._id, 10);
      const sent = messages.find((message) => message.portalLinkId === fresh._id && message.purpose === "portal_invitation");
      if (sent && sent.status !== "not_sent" && sent.status !== "failed") return { status: "already" as const, words: `An invitation went ${MESSAGE_STATE_WORDS[sent.status] === "delivered" ? "out and was delivered" : "out"} a few minutes ago. It was not sent again.` };
    }
    for (const link of live) await revokePortalLink(ctx, link, "A new invitation replaced it.", byMember(ctx));
    const settings = cleanersSettings(ctx.company);
    const channel = args.channel ?? await preferredContactChannel(ctx, cleaner, settings.followUpChannels);
    if (!channel) throw userError("There is no mobile number or email on file. Add one, or copy the link after inviting.");
    const link = await issuePortalLink(ctx, { companyId: ctx.companyId, holder: { cleanerId: cleaner._id }, purpose: "portal", expiresAt: now + settings.portalLinkDays * DAY, issuedBy: { kind: "member", memberId: ctx.member._id }, actor: byMember(ctx) });
    const first = cleaner.name.trim().split(/\s+/)[0];
    const message = await queueCleanerMessage(ctx, {
      company: ctx.company,
      cleaner,
      channel,
      purpose: "portal_invitation",
      subject: `Your ${ctx.company.name} portal`,
      body:
        channel === "sms"
          ? `${ctx.company.name}: Hi ${first}, here is your link to see your jobs, set your availability and finish onboarding: {link}`
          : `Hi ${first},\n\nHere is your link to ${ctx.company.name}'s portal. You can see your jobs, set the days and hours you can work, and finish your onboarding steps from your phone:\n\n{link}\n\nThe link is only for you and works for ${settings.portalLinkDays} days.\n\n${ctx.company.name}`,
      dedupeKey: `portal.invite:${link!._id}`,
      link,
      actor: byMember(ctx),
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "cleaner.portal_invited", actor: byMember(ctx), subject: { table: "cleaners", id: cleaner._id }, data: { channel, messageStatus: message.status } });
    return message.status === "not_sent"
      ? { status: "not_sent" as const, words: `The link is ready but the ${channel === "sms" ? "text" : "email"} was not sent: ${message.problem ?? "sending is not set up"} You can copy the link and send it yourself.`, linkId: link!._id }
      : { status: "sent" as const, words: message.status === "held" ? `Prepared. It goes when quiet hours end.` : `Sent by ${channel === "sms" ? "text" : "email"}. You will see here when it is delivered and when they use it.`, linkId: link!._id };
  },
});

/** The link's address, to send another way. Copying it is recorded; the token itself is never stored. */
export const reveal = managerMutation({
  args: { linkId: v.id("portalLinks") },
  handler: async (ctx, args) => {
    const link = await owned(ctx, args.linkId);
    if (portalLinkState(link, Date.now()) !== "active") throw userError("This link is no longer active. Invite them again for a new one.");
    const token = await portalTokenFor(link);
    if (!token) throw userError("Portal links are not set up on this deployment.");
    const subject = link.cleanerId ? { table: "cleaners" as const, id: link.cleanerId } : { table: "subcontractors" as const, id: link.subcontractorId! };
    await recordEvent(ctx, { companyId: ctx.companyId, type: link.cleanerId ? "cleaner.portal_link_copied" : "subcontractor.portal_link_copied", actor: byMember(ctx), subject, data: { linkId: link._id } });
    return { url: portalUrl(token) };
  },
});

export const revoke = managerMutation({
  args: { linkId: v.id("portalLinks"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const link = await owned(ctx, args.linkId);
    await revokePortalLink(ctx, link, args.reason?.trim().slice(0, 200) || "Ended by the office.", byMember(ctx));
    return null;
  },
});

/** Disconnects a cleaner's My Work sign-in. Their records stay; the sign-in reaches nothing more. */
export const revokeMyWork = managerMutation({
  args: { accountId: v.id("cleanerAccounts"), reason: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const account = await owned(ctx, args.accountId);
    await revokeAccount(ctx, account, ctx.member._id, args.reason);
    return null;
  },
});

// ── A subcontractor company's contact ─────────────────────────────────────────────────────────────

/** The contact's links: which is live, when each was made and last used, and why any was ended. */
export const contactAccess = managerQuery({
  args: { subcontractorId: v.id("subcontractors") },
  handler: async (ctx, args) => {
    const sub = await owned(ctx, args.subcontractorId);
    const now = Date.now();
    const links = await subcontractorLinks(ctx, ctx.companyId, sub._id);
    return {
      configured: portalLinksConfigured(),
      contact: sub.contact.name,
      links: links.slice(0, 10).map((link) => ({
        linkId: link._id,
        state: portalLinkState(link, now),
        issuedAt: link.issuedAt,
        expiresAt: link.expiresAt,
        revokeReason: link.revokeReason ?? null,
        lastActionAt: link.lastActionAt ?? null,
      })),
    };
  },
});

/**
 * Gives the subcontractor company's authorized contact a link to their own workers and upcoming work. One
 * live link per company: a new one ends the old. Selestial does not send it: the send policy needs a
 * recorded permission for every address, and a subcontractor contact is not yet a person the compliance
 * records can hold permission for. The office copies the link and sends it themselves, and that is recorded.
 * A second press within minutes returns the link already made.
 */
export const inviteContact = managerMutation({
  args: { subcontractorId: v.id("subcontractors") },
  handler: async (ctx, args) => {
    const sub = await owned(ctx, args.subcontractorId);
    if (sub.status === "ended") throw userError("This working relationship has ended.");
    if (!portalLinksConfigured()) throw userError("Portal links are not set up on this deployment, so there is no link to give. Selestial needs ACTION_LINK_SECRET set.");
    const now = Date.now();
    const live = (await subcontractorLinks(ctx, ctx.companyId, sub._id)).filter((link) => portalLinkState(link, now) === "active");
    const fresh = live.find((link) => now - link.issuedAt < REPEAT_WINDOW);
    if (fresh) return { status: "already" as const, linkId: fresh._id, words: "A link was made a few minutes ago. Copy that one." };
    for (const link of live) await revokePortalLink(ctx, link, "A new link replaced it.", byMember(ctx));
    const settings = cleanersSettings(ctx.company);
    const link = await issuePortalLink(ctx, { companyId: ctx.companyId, holder: { subcontractorId: sub._id }, purpose: "portal", expiresAt: now + settings.portalLinkDays * DAY, issuedBy: { kind: "member", memberId: ctx.member._id }, actor: byMember(ctx) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "subcontractor.portal_invited", actor: byMember(ctx), subject: { table: "subcontractors", id: sub._id }, data: { sent: false } });
    return { status: "link_ready" as const, linkId: link!._id, words: `Copy the link and send it to ${sub.contact.name} yourself. Selestial does not text or email subcontractor contacts yet. It works for ${settings.portalLinkDays} days.` };
  },
});
