# Section 35: regression scenarios, mapped to the tests that cover them

Each scenario the programme listed, the test that exercises it today, and how well. Found by reading test titles and
bodies across `convex/`, `src/` and `tests/` (about 4,700 tests), not by running anything new. **Covered** means a
test drives the scenario and checks the outcome; **partial** means a test covers the server side or one case of it but
not the whole thing (usually the browser half); **gap** means no test exercises it yet.

All of these use synthetic companies and the repository's fakes (`tests/fakeStripe.ts`, `fakeGoogle.ts`, `fakeQuo.ts`,
the mock messaging provider, `tests/networkGuard.ts`). None reaches a real provider or a real customer.

## Authentication

| Scenario | Test | Coverage |
| --- | --- | --- |
| Expired session | `src/lib/auth/recovery.test.ts` (tries once by itself, then leaves it to the person); `convex/isolation.test.ts` (signed out gets Not found.) | partial: no browser journey with a session that expires mid-use |
| Interrupted Google authentication | `convex/google.test.ts` "uses each state once"; `convex/recruiterGmail.test.ts` "uses the state once"; `convex/financeSquare.test.ts` "when the state is replayed, or when it expired"; `src/components/auth/google.test.tsx` "shows Google's return while the session is confirmed" | partial: the sign-in half of Google is Clerk's; no journey abandons it midway |
| Invalid membership | `convex/settings.test.ts` "stops a removed member at once"; `convex/invitations.test.ts` "turns away another account… and makes no membership" | covered |
| Delayed workspace initialization | none | gap: the gate's "preparing" state has no test |
| Multiple company memberships | `convex/reconnect.test.ts` "never moves a membership by email"; every `isolation`/`another company` test | partial: server isolation covered; switching companies in the browser is not |
| Revoked permissions | `convex/support.test.ts` "the owner revoking Manage drops the session back to View at once"; `convex/googleConnect.test.ts` "a demoted Owner cannot" | covered |
| Expired support session | `convex/support.test.ts` "expired, exited and revoked sessions stop working, and removing staff ends theirs"; `convex/textingCase.test.ts` "when the session expires" | covered |
| Recruiter-only signup | `convex/demoConfirmed.test.ts`, `convex/recruiterFree.test.ts`, `convex/entitlements.test.ts` | covered (server); browser journey in `tests/e2e/auth.mjs` needs `CLERK_SECRET_KEY` |
| Full-platform signup | `convex/entitlements.test.ts`, `convex/acquisition.test.ts`, `convex/demoConfirmed.test.ts` | covered (server); same journey gate as above |

## Billing

| Scenario | Test | Coverage |
| --- | --- | --- |
| Declined payment | `convex/finance.test.ts` "reports a declined card as failed, keeps the invoice open" | covered |
| Processing payment | `convex/billingWorkspace.test.ts` "never calls a processing payment paid, and never starts a second payment while it settles"; `convex/reliabilityChecks.test.ts` | covered |
| Interrupted bank approval | `convex/billingCardCheck.test.ts` "keeps the trial when the bank wants the Owner to approve the hold"; `convex/billingLock.test.ts` "locks again when the bank fails it" | covered |
| Lost payment response | `convex/billingWorkspace.test.ts` "treats a lost answer as unconfirmed and settles it from Stripe's record"; `convex/finance.test.ts` "never creates the payment twice"; `convex/financeSquare.test.ts` | covered |
| Repeated payment submission | `convex/billingWorkspace.test.ts` "offers to pay again only once a processing payment is known to have failed"; `convex/billing.test.ts` "never twice for one purchase" | covered |
| Duplicate webhook | `convex/metaSchedule.test.ts` "never twice"; `convex/qualityAgent.test.ts` 14; `convex/developer.test.ts` "replay the same event" | covered |
| Out-of-order webhook | `convex/financeStripeDispute.test.ts` "keeps a won or lost outcome when an earlier event arrives late"; `convex/telnyxStress.test.ts` "out of order, exactly once each" | covered |
| Unconfirmed credit purchase | `convex/billing.test.ts` "add credits only after payment, and never twice for one purchase"; `convex/billingAutoTopUp.test.ts` | covered |
| Failed subscription change | `convex/billing.test.ts` "schedules a downgrade for renewal" | partial: a refused or failed change at Autumn is not driven |
| Interrupted card update | `convex/billingCardUpdate.test.ts` "changes nothing when the browser says the card was saved but Stripe doesn't" | covered |
| Trial expiration | `convex/holidayOffer.test.ts`, `convex/billingCardCheck.test.ts`, `convex/operateOffer.test.ts` | covered |

## Data preservation

| Scenario | Test | Coverage |
| --- | --- | --- |
| Refresh during editing | `src/components/app/setup/autosave.test.ts` "restores unsaved edits after a reload as unsaved" | covered (setup); other forms use `convex/drafts.ts`, `convex/drafts.test.ts` |
| Network interruption during saving | `src/components/app/setup/autosave.test.ts` "keeps every edit through a failed save, and retries it" | covered |
| Concurrent edits across tabs | `autosave.test.ts` "never overwrites another tab's newer save"; `convex/booking.test.ts`, `convex/services.test.ts` "refuses a stale save and says who saved" | covered |
| Browser restoration | `autosave.test.ts` "restores edits made from an older revision as stale, and keeps them in this browser" | covered |
| Navigation with unsaved changes | `autosave.test.ts` "moving to another step saves even with no edits" | partial: leaving the page entirely is not driven in a browser |
| Company switching | `convex/drafts.test.ts` "never shows a draft in another company"; `autosave.test.ts` "moves the earlier per-company copy to the per-person key" | covered |
| Session expiration while editing | `autosave.test.ts` (the local copy survives a failed save) with `src/lib/auth/recovery.test.ts` | partial: not driven as one scenario |

## Agents

| Scenario | Test | Coverage |
| --- | --- | --- |
| Repeated agent request | `convex/agents/runtime.test.ts` "keeps one active run per agent and entity"; `convex/qualityAgent.test.ts` 14 | covered |
| Agent execution interruption | `convex/agents/runtime.test.ts` (sweep of a stale run); `convex/agentHealth.test.ts` (resume replays nothing already done) | covered |
| Disconnected Gmail | `convex/inboxes.test.ts` "holds a message for a broken inbox… sends it once reconnected"; `convex/operations.test.ts`; `convex/integrations.test.ts` | covered |
| Provider timeout | `convex/telnyx.test.ts` "never fails or resends a request that timed out"; `convex/reconcile.test.ts`; `convex/providerBreaker.test.ts` | covered |
| Agent tool refusal | `convex/supportAssistant.test.ts` "a tool the role doesn't have is refused when called"; `convex/entitlements.test.ts`; `convex/agents/runtime.test.ts` (repeated call refused) | covered |
| Exhausted AI credits | `convex/agents/runtime.test.ts` "refuses a run the company has no credits for, before any model call"; `convex/salesAgentRestored.test.ts` | covered |
| Duplicate workflow trigger | `convex/dispatchFlow.test.ts` "runs the same workflow step and the same tool call twice without a second offer or text" | covered |
| Expired approval | `convex/publishingChat.test.ts` "a later edit expires it"; `convex/reviewGovernance.test.ts` | covered |
| Mid-execution permission change | `convex/recruiterHiring.test.ts` "rechecks automatic onboarding permission before a queued message leaves"; `convex/configurationPlans.test.ts` | covered |
| Agent cancellation | `convex/agentHealth.test.ts` (staff cancel withdraws proposals); `convex/agents/chat.test.ts` (a person's Stop) | covered |
| Partial completion | `convex/lib/executionLifecycle.test.ts` (a run that ended early after an action was carried out is Partially completed, and is never offered for a blind retry) | covered |

## Messaging

| Scenario | Test | Coverage |
| --- | --- | --- |
| Accepted, confirmation interrupted | `convex/reconcile.test.ts` "leaves the text unconfirmed, never failed"; `convex/inboxes.test.ts` "never sends again after a server error" | covered |
| Provider outage | `convex/providerBreaker.test.ts`; `convex/failureSimulation.test.ts`; `convex/reviewRetentionQuality.test.ts` | covered |
| Recipient opt-out | `convex/texting.test.ts` (STOP words); `convex/prospector.test.ts`; `convex/reviewGrowthPartnerDataRights.test.ts` | covered |
| Duplicate delivery event | `convex/salesAgentSafety.test.ts` "handles a text delivered twice once"; `convex/telnyxStress.test.ts` | covered |
| Unavailable messaging balance | `convex/messagingBilling.test.ts` "never overspends: two texts against a balance that covers one" | covered |
| Outside permitted hours | `convex/compliance.test.ts` "holds a text for quiet hours"; `convex/reviewMessaging.test.ts` | covered |
| Cancelled appointment reminder | `convex/compliance.test.ts` "never sends a held visit reminder once the visit is cancelled" | covered |

## Security

| Scenario | Test | Coverage |
| --- | --- | --- |
| Tenant isolation | `convex/isolation.test.ts`, `convex/reliabilityIsolation.test.ts`, the platform-wide scan (tracker, Batch 10) | covered |
| Role enforcement | `convex/guard.test.ts` (every public function declares its access), per-module role tests | covered |
| Plan enforcement | `convex/entitlements.test.ts`, `convex/publishingChat.test.ts` | covered |
| Staff authorization | `convex/agentHealth.test.ts`, `convex/alertSettings.test.ts`, `convex/operations.test.ts`, `convex/support.test.ts` | covered |
| Secure file access | `convex/reviewAgreements.test.ts` A6; file serving tests from Batch 03 | covered |
| File inspection outcomes | `convex/reliabilityChecks.test.ts`, `convex/failureSimulation.test.ts`, Batch 03 tests | covered |
| Sensitive data redaction | `convex/agentHealth.test.ts` (no goal, transcript or phone); `convex/operations.test.ts` (masked address); `convex/reliabilityChecks.test.ts` (no error text) | covered |
| Validated return destinations | `src/lib/auth/auth.test.ts` "drops anything that leaves the app"; `src/lib/auth/recovery.test.ts` | covered |
| Expired tokenized links | `convex/linkAudit.test.ts` "refuses actions through an expired link"; `convex/booking.test.ts`; `convex/cleanerOnboardingGuided.test.ts` | covered |
| Revoked access | `convex/support.test.ts`; `convex/quickbooks.test.ts` "revokes the authorization at Intuit" | covered |

## Browser testing

| Scenario | Where | Coverage |
| --- | --- | --- |
| Desktop and mobile | `tests/e2e/ux-screens.mjs` (desktop and a phone viewport), `smoke.mjs`, `redesign-screens.mjs` | covered for public and fixture screens |
| Keyboard navigation, dialogs, disabled buttons, repeated clicks, loading states | `tests/interaction/` (the interaction runner over real components) | covered for the components it mounts |
| Back navigation | `tests/interaction/run.mjs` "sections: Back and Forward return to the sections visited" and "sales Playbook: … Back returns to the first" | covered for the screens it mounts |
| Leaving a page with unsaved edits | `tests/interaction/run.mjs` "leaving: …" (a link out asks; Keep editing keeps the edits; closing the tab asks the browser) and "coverage: … leaving asks first" | covered |
| Recovery components | `src/components/app/recovery.test.tsx`; `src/components/app/recovery-components.test.tsx`; `src/components/app/unhandled-failures.test.tsx` (the workspace error page reports what failed); in a browser, `tests/interaction/run.mjs` "recovery: …" (offline and back, the reconnecting notice's delay, keyboard, phone width) | covered |
| Actual signed-in customer journeys | `tests/e2e/auth.mjs` through the CI journeys gate | **not running**: needs `CLERK_SECRET_KEY` for a development Clerk instance (configuration checklist in 99-report.md). The gate reports itself as skipped, never as passed. |

## Gaps, in order of value

1. Signed-in browser journeys: blocked on a development Clerk key, not on code.
2. Delayed workspace initialization and company switching in the browser.
3. ~~Back navigation and leaving a page with unsaved edits, in a browser~~: covered by `tests/interaction/run.mjs`.
4. A failed or refused subscription change at Autumn.
5. Session expiry while editing, driven as one scenario.
