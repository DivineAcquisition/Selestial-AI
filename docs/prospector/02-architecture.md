# Prospector: architecture

The company's commercial acquisition agent. Its job is to turn available cleaning capacity into qualified commercial conversations. The audit is in `00-audit.md` and the Owner's decisions are in `01-decisions.md`. This file describes how the build follows them, and it is updated as each phase lands.

Prospector runs on the existing stack (Next.js, Clerk, Convex, Autumn billing, the coss/Base UI design system). It adds no database, no CRM and no deployment.

## Boundaries

- **Strictly separate from Selestial's own Growth system.** Selestial's internal acquisition (Staff › Growth: `prospects`, `growth*`, `acquisition*`) shares nothing with Prospector: no records, senders, credentials, conversations, suppressions, charges, campaigns or permissions. Every Prospector table is per company and is read only through company-scoped builders (`companyQuery`, `managerMutation`, `ownerMutation`). `convex/prospector.test.ts` checks that one company never sees another's Prospector records.
- **What Prospector does:** discovery, contact research, personalized email outreach, basic replies and qualification, and the handoff to Sales.
- **What stays with Sales:** deeper qualification after the handoff, walkthroughs, proposals, pricing and closing. Once Sales owns an organization, Prospector writes to no one there.
- **Outcomes:** Prospector is measured on qualified positive replies, walkthroughs booked through Sales (counted only when saved on Calendar with a time) and handoffs. Revenue from an account it found is reported as "sourced by Prospector", never as revenue Prospector made (`lib/prospector/outcomes.ts`).

## Modules

| Where | What |
| --- | --- |
| `convex/lib/prospector/schema.ts` | Tables: settings, organizations, locations, contacts, facts, runs, providers and sealed credentials, receipts, spend, sequences, messages, imports and exclusions. |
| `convex/lib/prospector/spec.ts` | Segments, roles, modes, defaults and ceilings (decision 4), stages, progress steps, provider operations and sources. |
| `convex/lib/prospector/settings.ts` | Prefill from company records, validation, the strategy sentence, and `widenings` (what a change widens). |
| `convex/lib/prospector/access.ts` | Three answers: workspace (plan), agent (suspended, paused, not confirmed) and new outreach (outreach pause). |
| `convex/lib/prospector/area.ts` | The company's service area less Prospector's excluded ZIP codes. An address that can't be placed is never treated as inside. |
| `convex/lib/prospector/fit.ts` | The free fit checks, run before any paid step. Also handles customers, open opportunities, exclusions and recent-contact cool-down. |
| `convex/lib/prospector/research.ts` | Polite reading of a business's own website: robots.txt first, home page plus at most one contact page, the safe fetcher. Page text is data, never instructions. |
| `convex/lib/prospector/contacts.ts` | The five contact steps: identify, role, find, verify, eligibility. |
| `convex/lib/prospector/compose.ts` | Emails built from approved facts, services and confirmed claims, plus the CAN-SPAM essentials. The claims check runs on every email. |
| `convex/lib/prospector/outreach.ts` | `prepareFirstEmail`: the order of checks before a first email exists. |
| `convex/lib/prospector/approvals.ts` | `prospector_outreach` proposals in the shared approvals queue, for first emails and follow-ups. Approval re-checks the email's stamp. |
| `convex/lib/prospector/gate.ts` | `checkBeforeSend`: everything read again in the transaction that hands an email to the mailbox. |
| `convex/lib/prospector/mailbox.ts` | The outreach mailbox, its health, and today's limit with the ramp and the bounce record. |
| `convex/lib/prospector/optout.ts` | The opt-out link and List-Unsubscribe headers, and `applyOptOut`. |
| `convex/lib/prospector/schedule.ts` | Recipient time zones, weekday send windows and business-day follow-ups. |
| `convex/lib/prospector/credits.ts` | Receipts, the monthly cap counter and settlement (see Billing). |
| `convex/lib/prospector/runs.ts` | Durable runs with idempotency keys, leases and wake-ups. |
| `convex/lib/prospector/providers/*` | Adapters: Hunter, Apollo, Data Axle (not configured). One transport, honest states. |
| `convex/prospector.ts` | Onboarding, Overview, confirm, Adjust strategy, pause and resume outreach, Find more. |
| `convex/prospectorWork.ts` | The worker: `plan` → network → `apply*` → `yieldRun` or `blockRun`, plus the sweep. |
| `convex/prospectorImports.ts` | Uploaded lists: preview, then import. Idempotent per file. |
| `convex/prospectorProviders.ts` | Connecting and disconnecting the company's own Apollo account (OAuth). |
| `convex/prospectorSend.ts` | The send loop: `tick` (cron, every 5 minutes) → `claim` → `deliver` → `settle`. |
| `convex/prospectorOptOut.ts` | The opt-out page's read and button, and a mail program's one-click POST. |
| `src/app/p/unsubscribe` | The public opt-out page. It names only the sending company and asks before acting. |
| `src/components/app/prospector/*` | Overview, onboarding, Adjust strategy, the shared strategy form and the upload card. |

## Onboarding

Prospector has its own onboarding. General Selestial onboarding never authorizes outreach.

1. `start` (Owner) opens a draft. The company's records fill in what they can: suggested industries from published commercial services, the services themselves, Marketing's confirmed claims, the trading or legal name, and the postal address. The form marks prefilled fields "From your company's records".
2. The Owner chooses:
   - the industries (several allowed);
   - Focused or Broader;
   - the services Prospector may offer (commercial ones only) and the claims it may make;
   - the sender name and postal address;
   - the monthly credit cap and the first batch size.
3. **Review** saves the draft (`saveDraft`). The page then reads the strategy back as one sentence and lists each essential with what is missing and where to fix it: service area, industries, services, identity. It also shows whether an outreach mailbox is connected.
4. **Confirm and start** (`confirm`, Owner only, `acknowledged: true`):
   - Records the confirmation: the summary, the outreach level, the cap and a strategy hash.
   - Sets first emails, follow-ups and replies in Agent Controls: Focused → Ask me first, Broader → Act and notify me.
   - Queues one bounded `first_batch` run.
   - Asked twice, it does nothing new.

## Adjust strategy

`adjustStrategy` takes the whole strategy and compares it with what is saved (`widenings`).

- **A change that only narrows or keeps** applies at once, by an Owner or a manager.
- **A change that widens** comes back as a preview. Widening means: more industries, Broader mode, a higher cap, a faster pace, more follow-ups, a shorter cool-down, longer sending hours, fewer excluded ZIP codes, more services or claims, or a wider account size. It applies only when the Owner sends it again with `confirmWidening`. A manager is refused.
- **A new mode** resets the three outreach permissions the same way onboarding sets them.

Approval levels, daily allowances and agent pauses stay in Settings › Agent Controls, linked from the page.

## Runs

Each batch is a `prospectorRuns` row named by an idempotency key, for example `first:<company>` or `batch:<day>:<member>`. It shows seven steps, each running, done, blocked, skipped or failed with its own words, and no percentage:

1. Finding businesses
2. Checking service fit
3. Identifying contacts
4. Verifying email addresses
5. Preparing outreach
6. Sending eligible messages
7. Watching for replies

**The worker** (`advance`):

1. `plan` leases the run and returns one bounded chunk of work for the current step.
2. The action does the network calls through the transport.
3. `apply*` mutations record the results and settle charges.
4. The run either yields (requeued and rescheduled) or blocks with a reason and a retry time.

**What makes it safe to retry:**

- A thrown attempt rolls back.
- Each organization records the step it finished.
- Enrichment attempts carry their own keys, so a retry never charges again.

**The sweep** (cron, every 10 minutes):

- retries expired leases, up to a bound, then fails the run;
- requeues lost runs;
- wakes blocked runs that are due;
- releases receipts left pending for more than 30 minutes.

**Wake-ups:** a blocked run also wakes when its cause changes, such as a list uploaded, a strategy changed or outreach resumed.

## Providers

Each data source is an adapter for separate capabilities: discovery, enrichment, contacts and verification. Each reports one honest state:

- Available
- Connected
- Awaiting access
- Missing permission
- Quota exhausted
- Temporarily unavailable
- Not configured

| Source | Funding | State until configured |
| --- | --- | --- |
| Hunter | Selestial's account, inside the company's Prospector cap | Awaiting access until `HUNTER_PLATFORM_USE=approved` (Hunter's written approval for in-product use). Key: `HUNTER_API_KEY`, server side only. |
| Apollo | The company's own account, over OAuth | Not configured until `APOLLO_CLIENT_ID` and `APOLLO_CLIENT_SECRET` are set. Awaiting access until `APOLLO_PARTNER_USE=approved`. Tokens are sealed. |
| Data Axle | Not configured | No call is made until a licence is signed. |
| Uploaded lists | Free | Always available. |

- **Connecting Apollo** (`convex/prospectorProviders.ts`, Owner only):
  1. Adjust strategy offers "Connect your Apollo account" once Apollo shows Available.
  2. `startApollo` keeps only a hash of a one-time state, valid for 15 minutes, in `prospectorOAuthStates`.
  3. `GET /oauth/apollo/callback` uses that state once, and only for someone who is still the Owner. It exchanges the code on the server and stores the tokens sealed to the company.
  4. Connecting makes Apollo usable. Turning it on as a source stays the Owner's choice in the strategy.
  5. `disconnectApollo` deletes the tokens at once and turns the source off.
  6. The sweep deletes expired states a day later.
- No provider is required. With only uploaded lists, the pipeline runs fit checks and website reading. An address that can't be verified is never written to.
- There is no unrestricted scraping. The only pages read are a business's own home page and at most one contact page, through the safe fetcher, honouring robots.txt.

## Research and contacts

- **Facts are attributed.** Every fact (`prospectorFacts`) carries its source, date, confidence and evidence. Nothing is inferred from an industry, and an unknown location excludes a business.
- **Paid steps come after fit.** Paid enrichment and lookups run only after the free fit checks pass. Customers, open opportunities, the do-not-contact list and businesses contacted within the cool-down are excluded first.
- **Verification states:** `valid`, `invalid`, `accept_all`, `unknown` and `stale`. A pattern-built address needs `valid` before it is written to.
- **Removal requests are honoured.** Hunter's 451 response (the person asked to be removed) makes the contact do-not-contact and adds an exclusion.

## Billing

Prospector's paid steps are rate-card tasks:

| Task | Credits |
| --- | --- |
| Business researched | 2 |
| Email found | 2 |
| Email verified | 1 |
| Email written by AI | 1 |
| Reply read by AI | 1 |

These rates are on card `2026-12p`, which is **proposed and not approved**. Nothing is charged until the Owner approves it and sets `BILLING_RATE_CARD`. Until then Prospector does only its free work.

**How a charge happens:**

1. `openCharge` opens the shared AI execution. This checks the plan, the Owner's Plan & Usage limits and that the price is approved.
2. It then checks Prospector's own monthly cap on an exact counter, counting what is already reserved.
3. It writes a pending receipt named by an idempotency key.
4. The worker holds the credits with Autumn, does the work, and settles the receipt once.
   - Only completed units are charged: a business found suitable, a person found, an address answered.
   - Searches on the company's own Apollo account cost no Selestial Credits.
   - Provider cost is recorded beside the credits, in micros.

## Outreach

### The mailbox

- Prospector sends only from the company's own mailbox: a connected Gmail inbox with the **Outreach** purpose and permission to send. It never uses Resend or a shared Selestial sender.
- A Microsoft 365 mailbox is recognised and shown as not able to send yet; its emails wait.
- Without a working outreach mailbox, emails are prepared and wait. The Overview says so and links to Settings › Integrations. A mailbox that needs reconnecting holds everything until it is reconnected.
- One outreach mailbox per company is used today.

### Before a first email exists (`prepareFirstEmail`)

1. Ownership and pause state
2. One open sequence per organization
3. An email address
4. The sender's identity
5. Authority, from Agent Controls
6. Focused mode's weekly ceiling
7. The claims check and the CAN-SPAM essentials, with the opt-out link written into the email

Focused mode files each first email as a `prospector_outreach` approval. Approving it re-checks the email's stamp and schedules it in the recipient's next weekday window. Broader mode queues it directly.

### Immediately before each send (`checkBeforeSend`)

Preparing an email decides nothing about sending it. In the same transaction that hands the email to the mailbox, the gate reads everything again, in this order:

1. **Entitlement and pauses.** The plan and Prospector's pause hold every email. The outreach pause holds first emails only. The account's own pause holds that account. A held email waits unchanged.
2. **Suppression.** The thread ends, and nothing more is written, when the business:
   - went to Sales or replied;
   - opted out, bounced or is on the do-not-contact list;
   - is on the company's suppression list for marketing email, which every Selestial sender shares;
   - became a customer;
   - or the person's address changed after the email was written.
3. **Authority**, as Agent Controls says now. Off ends the thread. Ask me first needs this exact email approved.
4. **Budget.** Sending from the company's own mailbox costs no Selestial Credits, so nothing is reserved here.
5. **The mailbox, the hours and the limit.**
   - The mailbox must be working.
   - The email goes only on a weekday, between the sending hours, in the recipient's time zone.
   - The daily limit counts new businesses (first emails) per mailbox: 15 a weekday, rising to 30 after two weeks with a bounce rate of 3% or less. A send in flight counts, so two sends at once can't pass the limit.
   - Past 8% bounces over at least 20 first emails in two weeks, new outreach pauses for 7 days with the reason shown.

### The send loop (`convex/prospectorSend.ts`)

1. **`tick`** (every 5 minutes) finds threads that are due and leases each for 10 minutes.
2. **`claim`** loads the thread, takes its queued email or prepares the next follow-up, and runs the gate. On send it marks the email `sending`. Only one email per thread is ever in flight.
3. **`deliver`** sends from the mailbox:
   - It unseals the mailbox's refresh token on the server. A refused token marks the mailbox for reconnecting, and the email waits.
   - Before a follow-up, it reads the Gmail thread. A reply or a bounce notice there stops the thread instead of sending.
   - The email carries `List-Unsubscribe` (the one-click link and a mailto to the sending mailbox) and `List-Unsubscribe-Post`. Follow-ups are threaded under the first email.
   - The demo deployment sends nothing. A non-production deployment sends only to its `TEST_RECIPIENTS`.
4. **`settle`** records the result:
   - **Sent:** the next follow-up is set for 3, then 7, business days later; after the last, the thread completes and the cool-down starts.
   - **A temporary failure** is retried up to 3 times, 15 minutes apart and longer. Then the thread stops as failed.
   - **An email left in flight** for more than 15 minutes is marked unconfirmed, counted as possibly sent, and its thread stops. It is never sent twice.

### Follow-ups

- Follow-ups go at 3 and 7 business days. They make no claims or facts beyond the first email's and use the same angle.
- Agent Controls' level for follow-ups applies. Ask me first files each follow-up as its own approval.
- Until reply handling (Phase 6) is built, a follow-up approval can be filed before a reply is seen. The check of the Gmail thread before sending still stops it.

### Opting out

- Every email says how to opt out: reply "unsubscribe", or use the link.
- The link carries the thread's reply key: 128 random bits, never exported. Opening it changes nothing. The page names only the sending company and asks first. A mail program's one-click POST acts at once.
- An opt-out:
  - adds the address to the company's suppression list for marketing email and to Prospector's do-not-contact list;
  - marks the person opted out and the business not to be contacted;
  - cancels whatever is queued or awaiting approval.
  It is idempotent.

## Tests

- **No network in tests.** `tests/prospectorFixtures.ts` replaces the network through `setProspectorTransportForTests`. It covers Hunter's API, DNS and small websites, all on `.example` domains (RFC 2606) that no real business can own. No test reaches a real provider or writes to a real person.
- **`convex/prospector.test.ts` covers:**
  - prefill without authorization, and isolation;
  - confirming once, which queues one bounded run;
  - the uploaded-list path end to end, without paid providers;
  - the Hunter path, with exact charges and the Focused approval;
  - the monthly cap stopping paid work before the call;
  - widening previewed and confirmed by the Owner only;
  - sending from the company's own mailbox (a fake Gmail): approvals, the daily limit, the List-Unsubscribe headers, follow-up dates in business days, threading, stopping on a reply, holds for a missing or broken mailbox, weekends and pauses, the opt-out link end to end, the shared suppression list, and the `TEST_RECIPIENTS` guard.

## Data rights

- **Export.** The company export includes every Prospector table. Sealed Apollo tokens, one-time connection states and the thread's reply key are left out.
- **Company deletion** removes:
  - research, contacts, runs, lists and sequences;
  - the data-source connections and their credentials.
- **Company deletion** keeps:
  - prospecting emails, without their words and with the recipient only as a hash;
  - do-not-contact requests, hashed;
  - the credit receipts and monthly totals.
- Both kept categories of personal records are marked for counsel, like the other sending records.

## Configuration

All configuration is server side; nothing is `NEXT_PUBLIC`.

- `HUNTER_API_KEY`
- `HUNTER_PLATFORM_USE`
- `HUNTER_CREDIT_COST_MICROS`
- `APOLLO_CLIENT_ID`
- `APOLLO_CLIENT_SECRET`
- `APOLLO_PARTNER_USE`
- `BILLING_RATE_CARD` (set to `2026-12p` once the Owner approves it)
- The Google OAuth app that Gmail inboxes already use, with permission to send
- `MAILBOX_TOKEN_KEY`, which seals mailbox tokens (already used by Gmail inboxes)
- `CONVEX_SITE_URL` (https), for the one-click opt-out link. Without it, emails carry only the mailto opt-out.
- `TEST_RECIPIENTS`, the only addresses a non-production deployment sends to
