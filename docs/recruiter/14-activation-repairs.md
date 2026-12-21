# Recruiter activation repairs: card check, role documents and the setup email

December 19, 2026. Repairs to the Recruiter start and guided setup in docs/recruiter/13-purchase-onboarding.md and
the card check in docs/billing/10-self-serve-starts.md. Selestial subscription billing only: cleaning companies'
customer payments, connected accounts and cleaner payouts are not touched.

## What was wrong (verified in code and reproduced in tests before the fix)

Each item below failed in `convex/recruiterActivation.test.ts` against the code before this change.

1. **Recruiter Free skipped the preview.** `recruiterOffer.startFree` created the intent at `submitting`, so the Owner
   never saw the plan, the amount due now and the card requirement before Recruiter started.
2. **A new Recruiter start could be attached without the check.** With `PLAN_CARD_CHECK=off`, or where the card
   couldn't be read (no Stripe key in Autumn's mode), `runIntent` skipped the gate and attached the plan.
3. **A retry skipped the check.** `runIntent` only gated an intent whose `attempts` was 0. An intent retried after a
   lost Autumn answer reached `attach` without a check row at all.
4. **3-D Secure let a paid Recruiter start through unapproved.** The hold was placed off-session; a bank that asked
   for approval answered `needs_authentication`, which the paid-plan exception treated as a pass.
5. **A contractor agreement was drafted for a role whose engagement nobody chose.** Setup roles start with a stored
   `engagement: "contractor"` default, and the agreement read that default as a choice.
6. **Governing law came from the business address** (`answers.state`, and the agreement store's Trust & compliance
   prefill).
7. **The Owner's own pay words were written into the agreement** as the binding pay term (`payRateText`), as was a
   free-text pay schedule.
8. **The setup email was generic and linkless.** Subject "Recruiter is ready: your application is live" with no role,
   the application address as plain text, no link to the agreement, and one "Open Recruiter" button. "Live" was
   claimed from `need.status === "open"` and an address, without checking the form was published, and on a
   development backend the address could be the placeholder `link-origin-not-set.invalid`.
9. **Deep links lost their company.** Only `/app/recruiter-start` honoured `?company=`; any other page opened the last
   company used.
10. **Copy said "No card and no charge"** on Recruiter Free, untrue since December 18.
11. `noticedVersion` was the only record of the email and was set when the notice was *planned*.

## The activation boundary

Unchanged order, now enforced: company → role (draft) → private preview → plan + card check → explicit publish.
Setup answers are kept when a start fails. The plan-first gate (`assertVerified`) is kept: preparing documents still
needs a verified Recruiter subscription, and preactivation is never shown as an active subscription.

## The Recruiter Free paywall

The Owner's direction (December 19 and 20, 2026): the paywall is Stripe's card form, in the custom paywall art, with
the value said briefly. `/app/recruiter-start` now shows, for a company that can start Recruiter Free
(`src/components/app/recruiter/free-paywall.tsx`):

- the paywall art (`PaywallArt`): eyebrow "Recruiter Free", "The art of hiring before you're short.", and the price
  line "Free, then $49/month only if you upgrade";
- three short value lines: screens every applicant and books the interviews; prepares the application form and the
  agreement or offer letter for each role; 150 Selestial Credits a month for its AI work;
- the order summary, laid out like the in-place credit checkout (PR #373's `checkout/parts.tsx`): "Recruiter Free
  $0.00/month", "Recruiter upgrade, only if you choose it later $49.00/month", "Total due today (USD) $0.00";
- the payment method, the same way as that checkout:
  - a valid card on file (Owner only: brand, last four and expiry, from `recruiterOffer.state.card`) is shown and is
    the card checked. Its "Change" first says that billing charges the default card and that a new card becomes the
    default for renewals, messaging funds, texting fees, automatic reloads and future purchases, in place of it
    ("Make a new card my default" / "Keep Visa •••• 4242"). A new card never silently replaces the default;
  - with no usable card (none, expired, or not read yet), Stripe's Payment Element (`CardForm` in `bare` mode) is open
    from the start, with the line "The card you save becomes the payment method for …". The number never reaches
    Selestial;
- one line: "No charge today. We place a temporary $1 authorization to verify your card and request its release right away.";
- one solid button, "Verify card and start free", and under it "Payments securely processed by Stripe";
- progress, success and failure in the checkout's status style ("Verifying your card…", "Your card is verified",
  "Your card couldn't be verified" with "Try another card", which opens the form, since the card on file just failed).

The summary and receipt layouts tried on December 20 are gone; the original light art with its stars stayed. Since
PR #373 merged, the order summary, status and wording are its shared parts (`billing/checkout/parts.tsx`,
`checkout/format.ts`). The payment method step stays the paywall's own, because a saved card here goes straight on
to the free start and its card check, where `PaymentMethodRow` only saves the card.

The plan is Recruiter Free ($0, 150 credits). Recruiter's $49 a month (500 credits) is the upgrade the Owner chooses
later: nothing on this page starts or schedules a paid plan, and there is no trial that turns into $49 (there has been
no trial on any plan since the catalog of December 18, `billing/catalog.plan.ts` 2026-12-18.2).

What the button does, in order: the card on file is used, or the new card is saved with a SetupIntent (`billingCardUpdate`); the free start is created
(`recruiterOffer.startFree`); once Autumn has priced it at $0 it is confirmed (the Owner's click is the confirmation;
any price above $0 is never confirmed from this page and is shown as a problem); the $1 check below runs, with the
bank's approval in the page when asked; Recruiter Free starts only after the check passes. A company with no Stripe
customer yet can't use the in-page form, so the same start goes to Stripe's hosted card page (Autumn's
`setup_payment`) and continues on return. A start already under way is picked up by the same paywall.

## The card check for a covered start

A **covered start** (`coveredStart` in `convex/billingCardCheck.ts`): a `plan_change` for a company with no current plan,
for Recruiter (`recruiter_free`, `recruiter_intro`, or plan `recruiter`). Other plan changes keep their behaviour.

- **Preview first.** Recruiter Free now goes through Autumn's preview and the Owner's confirmation like every start.
  The dialog says: "A card is needed to start. We'll place a temporary $1 authorization on your card and request its
  release right away. It's never charged, but your bank may show it as pending for a few days."
- **Never skipped.** For a covered start, `PLAN_CARD_CHECK=off`, `TRIAL_CARD_CHECK=off` or an unreadable card (no key,
  or a key in the other mode) fails the start with `CHECK_UNAVAILABLE_WORDS`: nothing charged, answers kept, try again.
  The retry bypass (`!(intent.attempts ?? 0)`) is gone for every plan start.
- **On-session 3-D Secure.** A covered start places the $1 manual-capture PaymentIntent with `use_stripe_sdk` instead
  of `off_session`. If the bank asks, the check becomes `authenticating`, the client secret is kept only while it is,
  and the dialog opens Stripe.js `handleNextAction` (`CardCheckApproval`). `billingCardCheck.authenticated` only asks
  the server to read the PaymentIntent from Stripe: the browser's word is never approval. Approved → released →
  attached. Refused, or not finished within 30 minutes (`AUTH_WAIT_MS`) → the hold is cancelled, nothing starts, and
  the introductory month is given back. The paid-plan 3-D Secure exception remains for non-covered plan changes.
- **One hold per intent and card.** The check row records `cardKey` (brand, last four, expiry) and the payment method
  id. A changed card supersedes the check (`billing.card_check_superseded`) and a new one runs; a retry with the same
  card reuses it. The hold is never captured.
- **Release recorded.** `releaseOutcome`: `released`, `already_released`, or `unconfirmed`, retried hourly up to six
  times (`retryRelease`). Events `billing.card_check_hold_<outcome>`.
- **Never billed for a role.** A company already on a plan that adds or prepares a role places no hold and attaches
  nothing (tested).

## Role documents

- **Explicit engagement.** `engagementChosen(need)`: a setup-drafted role counts as chosen only when its provenance
  records `engagement`. No agreement is drafted until then; the task reads "Waiting for your choice: employee or
  independent contractor". The screen no longer preselects a stored default, and pay can't be saved before the choice.
  Publish already required it (`roleBlockers`).
- **Governing law** only from `answers.governingState`, a two-letter code the Owner picks (or "Decide later").
  `createAgreement` takes `prefillGoverningState: false` for Recruiter's documents; other agreement flows keep the
  Trust & compliance prefill.
- **Pay terms** only from structured answers: the rate in cents or basis points (validated on save, and only the kind
  that matches the engagement), and a schedule key (`weekly`, `biweekly`, `semimonthly`, `monthly`). A free-text
  schedule is refused on save. The Owner's own pay words are kept as their note and listed as a decision
  (`ownWordsToReview`), never inserted.
- **One path for every role.** `draftRoleAgreement` serves the guided setup and `recruiterOnboarding.prepareRole`, for
  a role made anywhere (Hiring page, Company Chat). The idempotency key is company + role + revision + engagement +
  answers (`hiringNeeds.roleAgreement.inputKey`): the same input never makes a second document; an unedited draft is
  updated; an edited one is kept; an unedited draft of the wrong kind is archived. No billing call.

## The setup email

- **Subject** names the role: "Your Residential Cleaner application is live" only when `routeVerified` (role open for
  public applications, form published, a real link origin). Otherwise "Your Residential Cleaner contractor agreement is
  ready to review" or "Your Recruiter setup has finished".
- **Links.** The public address as a real link (button plus the address written out) in HTML and plain text; the
  document at `/app/agreements/<id>?company=<companyId>`, which survives sign-in (`returnTo`) and opens in that
  company (`gate.tsx` honours `?company=` on every `/app` page for a member, and refuses with a message otherwise);
  and Recruiter. Employee roles link the offer letter; contractor roles the agreement.
- **One follow-up** when the document was finished after the recap (`noticedWithDocument === false`, then
  `documentNoticedAt`). Older rows (no `noticedWithDocument`) never get one: nothing is sent retroactively.
- **Delivery status** from the message rows (`recruiterOnboarding.emailStatus`): queued, held for the morning, sending,
  sent (accepted, not confirmed), delivered, failed, unconfirmed, not sent with its reason. Only the calling Owner's own
  copies, with the address masked.
- **Resend** (`resendEmail`): Owner only, to themselves only, not while a copy is on its way, 10 minutes apart, three
  at most.

## Diagnostics and recovery

`internal.recruiterOnboarding.diagnose({ companyId })` (read-only): the recent plan starts with intent stage,
attempts, check status, strictness and release outcome; the onboarding record's stage, versions and task states; the
role's engagement and whether it was chosen; whether the application route is verified; the document's type against
the expected one; the recap's message statuses; and safe next steps. Opaque ids and statuses only: no address, card
detail, secret, URL or document words (tested). Run it with `npx convex run` against the deployment you are
authorised to read; it writes nothing.

Per-role recovery is the Owner's: `retry` (one task), `prepareRole` (one role's document), `resendEmail`. No bulk
repair runs from this change; `repairReport` / `repair` are unchanged.

## Rollout and rollback

- Ships as one Convex + Next deployment (the Vercel build runs `convex deploy`). Schema changes are additive optional
  fields only (`billingCardChecks`, `recruiterOnboardings`, `hiringNeeds.roleAgreement`), so a rollback to the
  previous build keeps working with rows written by this one.
- Before production: run the preview with Stripe **test** keys and the test Autumn catalog, start Recruiter Free and
  the $39 first month with test cards 4242 (approves) and 4000 0027 6000 3184 (asks for 3-D Secure), and confirm each
  authorization shows as cancelled in the Stripe test dashboard.
- Production configuration needed: none new. `STRIPE_SECRET_KEY` and `STRIPE_PUBLISHABLE_KEY` must be in Autumn's
  mode (they are, read-only check of December 19); `PLAN_CARD_CHECK` must not be `off` or new Recruiter starts are
  refused (by design).
- Rollback: redeploy the previous build. The previous build doesn't know the `authenticating` check status, so roll
  back when no check is waiting on a bank (`diagnose` shows `awaitingBank`), or wait the 30 minutes for those to end
  and their holds to be cancelled. Not verified against the previous build: treat any row left `authenticating` as a
  support review, never a charge.
