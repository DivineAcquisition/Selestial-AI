# Hiring through onboarding

## What was disconnected

An accepted offer created a cleaner and onboarding checklist, but left the applicant waiting for the office to send a separate portal invitation. Recruiter's readiness screen also lacked the existing portal send/copy/delivery controls. Finally, readiness could say an owner could approve, then reject that approval because optional or payment-only requirements were unfinished.

## Connected workflow

| Step | Behavior |
| --- | --- |
| Intake | Existing public application links and recruiting-only mailbox intake create applications. |
| Screening | Existing configured criteria and evidence support the person's hiring decision. |
| Interview | Existing slots, booking, cancellation, reminders and calendar checks remain in place. |
| Offer | A person approves the terms and sending. Acceptance is not a signature or permission to dispatch work. |
| Accept | A new hire gets a scoped cleaner portal link and a **Continue onboarding** button immediately. Reading an offer still changes nothing. |
| Email permission | An unchecked, optional choice records the exact disclosure on the new cleaner's email/operational permission. Declining it does not prevent acceptance or on-screen onboarding. It grants no SMS or marketing permission. |
| Initial invitation | Sent only when the owner's existing onboarding-message permission allows automatic execution and the shared sending policy permits it. A paused agent, missing consent, suppression, provider setup or billing problem never becomes a false delivery claim. |
| Onboarding | The existing guided journey handles agreement signatures, contact verification, availability, supplies, guides, pay/tax setup and training against the shared cleaner record. |
| Follow-up | The existing bounded reminder engine is scheduled at handoff, waits its reminder window, and checks current progress and permission before sending. It prefers a consented channel within the company's configured preferences. |
| Office action | Recruiter's readiness cards expose portal delivery status, failures, send, copy and revoke controls using the same component as the cleaner profile. |
| Ready | The owner approves work readiness. Work-blocking requirements must be satisfied. Payment-only and optional items keep their actual unfinished status; payment eligibility remains separate. |

## Access and repeat actions

- `onboardingHandoffs.portalLinkId` is optional and stores an ID, never a raw token. Existing handoffs need no data migration; their owner can send a portal invitation from Recruiter.
- Only the successful offer-acceptance mutation returns the new continuation URL. An old or spent offer-link query never exposes it. Links remain expiring, revocable and scoped to the cleaner and company.
- Repeating the handoff creates neither another cleaner nor another invitation. Message deduplication uses the handoff ID.
- A matched returning worker gets no automatically revealed existing portal. The office confirms their identity and sends the invitation; restrictions and readiness approval still apply.
- Automatic invitation permission is checked again when the queued message is about to leave.
- Selecting email because SMS lacks consent does not bypass a suppression or retry a provider refusal on another channel.
- A reminder refused by the sending policy returns a failure and its explanation, instead of reporting “Sent.”

## Decisions that remain with people

Offer approval, company agreement content/signatures, payment confirmation, exceptions and final readiness approval remain explicit human actions. These changes connect execution around those decisions; they do not authorize autonomous hiring, tax certification, or work assignments. One exception, off unless an Owner approves it for a role: a standing approval of the role's exact offer, and separately of making a ready cleaner active ([15-screening-and-hiring-path.md](15-screening-and-hiring-path.md), “Hiring path”). It covers neither agreements nor tax certification nor assignments.

The owner should publish their role/application, approved compensation, working agreement and onboarding content, then choose the appropriate automatic-message permissions. Email and SMS sending must have their own usable provider and consent configuration.

## Verification

`convex/cleanerOnboardingGuided.test.ts` follows a synthetic applicant through actual intake, application submission, screening, an approved offer, acceptance, every guided onboarding step, company-side confirmations, and owner readiness approval. It uses the Recruiter-only plan and does not tick every requirement from the owner's checklist as a shortcut. It verifies that direct cleaner activation cannot bypass Recruiter's readiness approval.

`convex/recruiterHiring.test.ts` covers the continuation link, consent, automatic invitation, repeat acceptance/handoff, changed sending permission, returning-worker protection, email-only reminders, truthful refusals and independent work/payment readiness. The existing Recruiter UI test renders the portal controls and a delivery failure inside the readiness card.

Run the relevant suite:

```sh
npx vitest run convex/recruiter*.test.ts convex/cleaner*.test.ts src/components/app/screens/recruiter/recruiter.test.tsx --maxWorkers=2 --testTimeout=20000
```

These are application tests with synthetic records and mocked providers, not proof of a production send. The real-message fixture test remains skipped until redacted Indeed/ZipRecruiter notification samples are provided.

## Before a live pilot

1. Deploy the backend schema/functions and frontend together. No live data was changed or backfilled by this implementation.
2. Use a controlled test applicant and a company's Recruiter-only account. Confirm that the public link opens the correct company and survives reopening.
3. Verify real email delivery, sender branding and opt-out behavior. If SMS is enabled, separately verify approved sending registration, consent, delivery and STOP handling.
4. Confirm mailbox OAuth permissions/token refresh, calendar write access where used, signature flow and background tax-document configuration with test identities.
5. Complete a real pilot journey through owner readiness approval, verify notices and the cleaner's record, and check that no work is assigned before approval.

The code changes alone do not establish that Gmail, Telnyx, email, calendar or signing production credentials are configured or approved.
