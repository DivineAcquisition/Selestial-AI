/**
 * The Founding Partner emails (convex/foundingPartners.ts): the personal invitation, and the one reminder before the
 * complimentary months end. Set on the email kit like every platform email. Every figure comes from the grant and the
 * catalog (months, included credits, dates); nothing here invents a term.
 */
import { action, checklist, divider, escapeHtml, eyebrow, FONT, lead, oneLine, paragraph, renderEmail, signature, title, TOKENS, type Block } from "../kit";
import { PLATFORM, platformSenderName, SELESTIAL_POSTAL_ADDRESS } from "../platformIdentity";
import { dayOf, emailAssets, firstName, type Email } from "./shared";

/**
 * The offer, set apart: a deep violet panel with the headline in large type. Solid colour first, so a mail program that
 * drops gradients still shows it; white text, so it reads the same in dark mode.
 */
function spotlight(input: { kicker: string; headline: string; detail: string }): Block {
  return {
    html: `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="background-color:${TOKENS.violetDeep};background-image:linear-gradient(135deg, ${TOKENS.violetDeep} 0%, ${TOKENS.violet} 100%);border-radius:14px;padding:26px 26px 24px 26px;">
      <p style="margin:0;font-family:${FONT};font-size:12px;line-height:16px;font-weight:700;letter-spacing:0.12em;text-transform:uppercase;color:#D9CCFF;">${escapeHtml(input.kicker)}</p>
      <p style="margin:10px 0 0 0;font-family:${FONT};font-size:28px;line-height:34px;font-weight:700;letter-spacing:-0.02em;color:#FFFFFF;">${escapeHtml(input.headline)}</p>
      <p style="margin:8px 0 0 0;font-family:${FONT};font-size:15px;line-height:22px;color:#EDE7FF;">${escapeHtml(input.detail)}</p>
    </td></tr></table>`,
    text: `${input.kicker.toUpperCase()}\n${input.headline}\n${input.detail}`,
  };
}

export type FoundingPartnerInvite = {
  origin?: string | null;
  contactName: string;
  companyName: string;
  email: string;
  months: number;
  monthlyCredits: number;
  url: string;
  /** Who signs the letter: the staff member who sent it, by name. */
  senderName?: string | null;
  /** The page that stops Selestial's invitations and sales email to this address. */
  unsubscribeUrl?: string | null;
};

/** The personal invitation. The only secret in it is the token inside the link, which works only for the invited address. */
export function foundingPartnerInvitationEmail(input: FoundingPartnerInvite): Email {
  const first = firstName(input.contactName);
  const company = oneLine(input.companyName);
  const months = `${input.months} month${input.months === 1 ? "" : "s"}`;
  const credits = input.monthlyCredits.toLocaleString("en-US");
  const sender = oneLine(input.senderName ?? "");
  const preheader = `${months} of Selestial Operate, complimentary, and a direct line to shape what we build next.`;
  const { html, text } = renderEmail({
    identity: { kind: "platform", markUrl: emailAssets(input.origin).mark },
    preheader,
    blocks: [
      eyebrow("Founding Partner invitation"),
      title(first ? `${first}, we'd like you to be a Selestial Founding Partner` : "You're invited to be a Selestial Founding Partner"),
      lead(`We're inviting ${company} to be one of the first cleaning companies to run on Selestial, and to help shape what it becomes.`),
      paragraph(
        `Selestial is being built around how cleaning companies actually operate: bookings, scheduling, hiring, client care and the hundred small decisions in between. As a Founding Partner, the way ${company} works day to day will directly inform what we build next. Your feedback goes straight to the people building it.`,
      ),
      spotlight({ kicker: "Your Founding Partner access", headline: `${months} of Selestial Operate`, detail: "Complimentary · Card required to verify" }),
      checklist({
        heading: "What's included",
        items: [
          { text: "The full Operate plan: every Operate agent and platform feature" },
          { text: `${credits} Selestial Credits included every month` },
          { text: "A card is required to verify when you activate: we place a temporary $1 hold and release it right away" },
          { text: `Your ${months} begin the day you activate, not the day this email arrived` },
          { text: "No automatic charges: when your access ends, nothing renews unless you choose a plan yourself" },
        ],
      }),
      paragraph("What we ask in return is simple: use Selestial in your real operation, and tell us honestly what works, what gets in the way, and what you wish it did. An occasional short check-in is all it takes."),
      action({ label: "Activate Your Founding Partner Access", url: input.url, showAddress: true }),
      paragraph(`This link is personal to you. To activate, sign in or create your account with ${oneLine(input.email)}, and you'll be guided through setting up ${company}.`),
      divider(),
      signature({ name: sender || "The Selestial team", company: "Selestial", website: "https://selestial.io" }),
    ],
    footer: { reason: `You're receiving this because Selestial invited ${company} to its Founding Partner program. If you weren't expecting it, you can ignore this email: nothing happens unless you activate. ${platformSenderName()}, ${SELESTIAL_POSTAL_ADDRESS}.`, unsubscribeUrl: input.unsubscribeUrl },
  });
  return { subject: first ? `${first}, you're invited to be a Selestial Founding Partner` : "You're invited to be a Selestial Founding Partner", preheader, html, text };
}

/** The one reminder before the complimentary months end. Nothing is charged either way; continuing is the Owner's choice. */
export function foundingPartnerEndingEmail(input: { origin?: string | null; contactName: string; companyName: string; endsAt: number; timezone?: string; billingUrl: string }): Email {
  const first = firstName(input.contactName);
  const company = oneLine(input.companyName);
  const day = dayOf(input.endsAt, input.timezone);
  const preheader = `${company}'s complimentary Operate access ends on ${day}. Nothing is charged automatically.`;
  const { html, text } = renderEmail({
    identity: { kind: "platform", markUrl: emailAssets(input.origin).mark },
    preheader,
    blocks: [
      eyebrow("Founding Partner"),
      title(first ? `${first}, your Founding Partner access ends on ${day}` : `Your Founding Partner access ends on ${day}`),
      lead(`Thank you for building with us. ${company}'s complimentary Operate access ends on ${day}.`),
      paragraph("Nothing is charged automatically, and no plan starts on its own. To keep Operate without a break, choose a plan before then in Plan & Usage. If you don't, Operate stops on that day and your records stay in place."),
      action({ label: "Choose a plan", url: input.billingUrl }),
      paragraph(`Questions, or feedback you haven't had a chance to share? Write to ${PLATFORM.supportEmail}: it reaches the team directly.`),
    ],
    footer: { reason: `You're receiving this because ${company} is a Selestial Founding Partner.` },
  });
  return { subject: `Your Selestial Founding Partner access ends on ${day}`, preheader, html, text };
}
