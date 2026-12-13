/**
 * The waitlist confirmation (the Owner's brief, section 09), on Selestial's own email kit and sent through the same
 * provider as every other Selestial email (lib/email/provider.ts: Resend in production). It confirms the request and
 * what was agreed to. It holds no price and promises no date.
 */
import { eyebrow, facts, lead, paragraph, renderEmail, title } from "../email/kit";
import { emailAssets, type Email } from "../email/templates/shared";
import { CONFIRMATION, WAITLIST_WORDS } from "./waitlist";
import type { WaitlistPlan, WaitlistReason } from "./waitlistOptions";

export function waitlistConfirmationEmail(input: { origin: string | null; plan: WaitlistPlan; name: string; companyName: string; reasons: WaitlistReason[]; marketing: boolean }): Email {
  const plan = WAITLIST_WORDS.plans[input.plan];
  const first = input.name.trim().split(/\s+/)[0] || input.name.trim();
  const { html, text } = renderEmail({
    identity: { kind: "platform", markUrl: emailAssets(input.origin).mark },
    preheader: `${CONFIRMATION.title} ${plan} waitlist for ${input.companyName}.`,
    blocks: [
      eyebrow(`${plan} waitlist`),
      title(CONFIRMATION.title),
      lead(`Thanks, ${first}. ${CONFIRMATION.body}`),
      facts(
        [
          { label: "Company", value: input.companyName },
          { label: "Plan", value: plan },
          { label: "What you’d like help with", value: input.reasons.map((reason) => WAITLIST_WORDS.reasons[reason]).join(", ") },
        ],
        "Your request",
      ),
      paragraph(`We’ll email you about ${plan}’s availability${input.marketing ? ", and with the product news you asked for" : ", and about nothing else unless you ask"}. Joining doesn’t commit you to anything.`),
    ],
    footer: { reason: `You’re getting this because you joined the ${plan} waitlist on selestial.io. If that wasn’t you, you can ignore this email.` },
  });
  return { subject: `You’re on the ${plan} waitlist`, preheader: CONFIRMATION.body, html, text };
}
