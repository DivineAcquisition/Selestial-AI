# Selestial Partners: setup and launch checklist

Code: `convex/partners.ts`, `convex/partnerNotices.ts`, `convex/lib/partners/`, `src/app/partners/`, `src/app/r/[code]/route.ts`,
`src/components/partners/`, staff screen at `/staff/growth/partners`.

## Confirmed program rules (version 1, `convex/lib/partners/rules.ts`)
- 25% of collected plan revenue (after discounts, without tax) on the referred company's first 3 paid plan invoices. Recruiter and Operate. No top-ups.
- Last partner click within 60 days wins; locked at company creation. Existing customers and self-referrals ineligible; existing leads only by staff attribution. A self-referral is the partner's own sign-in, or an active member of any company the partner is an active member of ("Self-referral: a teammate of the partner").
- Notices (`convex/partnerNotices.ts`): one email per occurrence, keyed by the audit row that caused it. A second "changes requested" (or a reinstatement after an approval) sends again; a retry of the same occurrence never sends twice. Commission emails stay at most one a day.
- Paying customers active at once; external promoters need approval. One-time staff review before first payout.
- Only an active partner earns. While staff have a partner suspended (or in any other non-active state), invoices their referrals pay book no commission; reinstating resumes earning from the next paid invoice, with nothing back-filled. Commissions already earned are kept (payouts are blocked while suspended) and still reverse on a refund or lost dispute.
- 30-day hold; monthly payout on the 15th; $50 minimum; USD, US only; Stripe Connect Express; staff release every batch.
- Refund/lost dispute reverses proportionally; after payout it becomes a negative balance netted from future earnings; >90 days negative goes to staff review; never a bank debit.
- No referred-customer discount.

## Before launch (blockers)
1. **Legal review** of `/partners/terms`, `/partners/privacy`, disclosure guidance and the `selestial_ref` cookie (add it to the Cookies and Tracking page). Then set `NEXT_PUBLIC_PARTNERS_TERMS_PUBLISHED=1` and publish in Staff › Growth › Partners. Until both, no rates are shown publicly and no payout can be prepared.
2. **Stripe**: confirm Connect Express is enabled on Selestial's platform account for US recipients with the `transfers` capability, confirm current Express pricing (per active account / per payout fees) and 1099 handling in the Stripe dashboard, and keep enough USD balance to fund transfers. The Connect webhook endpoint (`/webhooks/stripe`) must receive `account.updated` from connected accounts; `transfer.reversed` (Selestial's own account) is received on the billing endpoint (`/webhooks/stripe-billing`), already subscribed in live mode.
3. **Disputes**: `charge.dispute.closed` is subscribed on the live billing webhook endpoint (`/webhooks/stripe-billing`); add it to a test-mode endpoint too if you use one. A lost dispute reverses the disputed share (capped at the commission's base); a win restores anything reversed for that dispute. The plan invoice is read from Stripe (the charge, or its payment intent's invoice payment).
4. **Staff grants**: give named people `growth.partners`, `growth.partnerReview`, `growth.partnerLedger`, `growth.partnerRules`, `growth.partnerPayouts` (sensitive ones require a recent second factor).

## Domain and auth
- Vercel: add `partners.selestial.io` to the existing project (no new deployment). DNS: `CNAME partners → cname.vercel-dns.com`.
- Env (Vercel and Convex): `PARTNERS_ORIGIN=https://partners.selestial.io`. Convex also uses it for Stripe return/refresh URLs.
- Clerk: add `https://partners.selestial.io` to allowed origins / redirect URLs. Sign-in stays on the app host (`/login?next=/partners/dashboard`); Clerk sessions are shared across `*.selestial.io` subdomains. Verify on production before announcing.
- Without `PARTNERS_ORIGIN`, everything works under `/partners/*` on any host (previews, local).
- Referral links: `https://partners.selestial.io/r/<code>?to=home|recruiter|platform|call`. With `PARTNERS_ORIGIN` set, `/r/...` and `/partners/...` opened on any other host redirect to the partners host (path and query kept). Destinations are a fixed list; there is no open redirect.

## Walkthrough: signup → verified payout
1. Partner opens `/partners/join` → Clerk sign-up → `/partners/onboarding` → `partners.join` (no company created).
2. External: staff approve in Growth › Partners. Customer: active immediately.
3. Partner copies `/r/<code>`; a visit records a `partnerClicks` row and sets `selestial_ref`.
4. Business signs up and creates its company → `companies.create` calls `lockReferral` (link token or typed code).
5. Stripe `invoice.paid` → `acquisition.recordPaid` writes `revenueEvents` → `onRevenueEvent` writes one `partnerCommissions` row per invoice (unique per invoice).
6. Partner runs Stripe-hosted onboarding from Earnings & payouts; readiness is read back from Stripe.
7. After 30 days the commission is available. Staff approve first payout, prepare the monthly batch (reserves lines transactionally), release it (recent 2FA).
8. `sendPayout` creates one Stripe transfer with a fixed idempotency key; a lost answer is reconciled via `transfer_group` before any retry. Failed/returned transfers release lines back to available.
