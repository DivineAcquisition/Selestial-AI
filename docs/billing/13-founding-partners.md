# Founding Partners: complimentary Operate by invitation

The Owner's decision of December 14, 2026. Code: `convex/foundingPartners.ts`, `convex/lib/foundingPartners/`,
`convex/lib/email/templates/foundingPartner.ts`, `src/components/staff/founding-partners.tsx`,
`src/components/auth/founding-partner-invite.tsx`, `src/components/app/founding-partner/activate.tsx`.
Tests: `convex/foundingPartners.test.ts`.

## Terms (`FOUNDING_PARTNER`, `convex/lib/billing/catalog.ts`, version `2026-12-14.1`)

| Term | Value |
|---|---|
| Plan | Autumn `operate_founding_partner`: Operate's items and Operate's included credits (5,000/month), **no price** |
| Length | 6 calendar months, counted from activation (when billing sync first shows the plan active) |
| Card | Never asked for; a priceless plan has nothing to bill |
| End | The plan is cancelled at once (`cancel_immediately`). Nothing renews and nothing is charged |
| Continuing | Only by the Owner choosing Operate in Plan & Usage: the usual purchase, previewed and confirmed |
| Reminder | One email about 30 days before the end |
| Revenue | $0. Excluded from MRR in Staff › Subscriptions, Staff › Finance and Growth revenue |
| Limits | One live invitation per email address; one grant per company; a company already on a paid plan is refused |

## Length

Staff choose the length per invitation, 1 to 24 whole months (default 6), and the email states it. **Change length** on a
grant's card (Staff › Subscriptions › Founding partners) works while it is invited, activating or active, with a reason
kept in its history. Once active, the end moves to the same day that many months after activation; a length that has
already passed is refused. A later end clears a sent reminder so a new one goes 30 days before the new end. A grant
that is already ending can't change.

## Referral account (Selestial Partners)

Activating also sets up the person's Selestial Partners account (`setUpFoundingPartnerAccount`, `convex/partners.ts`):
**active at once, no application review**, at `FOUNDING_PARTNER.partnerRateBps` (2500 = 25%), stored on the partner as
`rateBps` and used for their commissions in place of the program's rate. The activation page says so and links the
partner terms; activating is where they accept them. Someone who already has a partner account keeps it and its code:
an applicant is made active and given the rate; a rejected or suspended one only gets the rate and stays as staff left it.
They receive the usual partner welcome email, and the grant card shows the referral code, status and rate.

## Flow

1. Staff › Subscriptions › **Founding partners** (`billing.adjust`): fill in email, name, company, CC, reply-to; **Preview
   the email**; type the offer version; **Send the invitation**. A second invitation to the same address is refused.
2. The email (from `NOTIFY_EMAIL_FROM`, CC and reply-to as entered) links to `APP_ORIGIN/invite/partner/<token>`. The token is
   `<public id>.<HMAC>` with `ACTION_LINK_SECRET` over words of its own; it is never stored.
3. The page sends the person through sign-up or sign-in, then company creation (prefilled with the invited company name),
   to `/app/founding-partner`, shown full screen before setup. The Owner activates; the verified email must be the invited one.
4. Activation is a `billingIntents` row (`offer: "founding_partner"`) that attaches the priceless plan. Billing sync moves the
   grant to **active** and sets `activatedAt` and `endsAt`. A refused attach puts the grant back to **invited**.
5. Hourly sweep (`crons.ts`): the reminder, then the end. A move to another plan marks the grant **converted**.

Delivery: the provider's message id is kept on the grant; Resend's webhook (`/webhooks/resend`) and two read-backs
(2 and 20 minutes after sending) set **delivered**, **bounced**, etc. A failed send can be sent again by staff; one that went cannot.

## Before the first invitation (production)

1. Merge to `main` (deploys the backend and site).
2. Push the plan, create-only, with the Owner's go-ahead (docs/billing/09-catalog-process.md):
   `node scripts/billing-catalog-check.mjs` must list `operate_founding_partner` as the only addition, then
   `cd billing && npx atmn push --safe --yes`, then the check again. Read-only check run December 14, 2026 against live Autumn:
   the only addition was `operate_founding_partner`; no deletions or price edits.
3. Confirm `APP_ORIGIN`, `ACTION_LINK_SECRET`, `EMAIL_PROVIDER=resend`, `RESEND_API_KEY` and `NOTIFY_EMAIL_FROM` on the live
   backend; the staff screen says plainly if any is missing, and nothing is sent until it is.
