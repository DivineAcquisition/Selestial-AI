# Prospector: architecture

The company's commercial acquisition agent. Its job is to turn available cleaning capacity into qualified commercial conversations. The audit is in `00-audit.md` and the Owner's decisions are in `01-decisions.md`. This file describes how the build follows them. What was verified is in `03-verification.md`, and the launch report is `04-launch.md`.

Prospector runs on the existing stack (Next.js, Clerk, Convex, Autumn billing, the coss/Base UI design system). It adds no database, no CRM and no deployment.

## Boundaries

- **Strictly separate from Selestial's own Growth system.** Selestial's internal acquisition (HQ › Sales: `prospects`, `growth*`, `acquisition*`) shares nothing with Prospector: no records, senders, credentials, conversations, suppressions, charges, campaigns or permissions. Every Prospector table is per company and is read only through company-scoped builders (`companyQuery`, `managerMutation`, `ownerMutation`). `convex/prospector.test.ts` checks that one company never sees another's Prospector records.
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
| `convex/lib/prospector/approvals.ts` | Prospector's proposals in the shared approvals queue: `prospector_outreach` for first emails, follow-ups and answers, and `prospector_handoff`. Approval re-checks the email's stamp, and only the thread's newest approval can act. |
| `convex/lib/prospector/gate.ts` | `checkBeforeSend`: everything read again in the transaction that hands an email to the mailbox. |
| `convex/lib/prospector/mailbox.ts` | The outreach mailbox, its health, and today's limit with the ramp and the bounce record. |
| `convex/lib/prospector/optout.ts` | The opt-out link and List-Unsubscribe headers, and `applyOptOut`. |
| `convex/lib/prospector/replies.ts` | The reply address, and the rules reader: a reply's category, whether they asked for a person, what can be answered from records, and the details Sales needs (with the words they came from). |
| `convex/lib/prospector/inbound.ts` | `receiveReply`: one reply, however it arrived, kept once and acted on by category. |
| `convex/lib/prospector/handoff.ts` | What is known and still open, `handOffOrAsk` (by Agent Controls' level) and `handOff` (the Sales opportunity and its context note). |
| `convex/lib/prospector/threads.ts` | Ending a thread, and cancelling what it still had to send, including an approval still waiting. |
| `convex/lib/prospector/schedule.ts` | Recipient time zones, weekday send windows and business-day follow-ups. |
| `convex/lib/prospector/credits.ts` | Receipts, the monthly cap counter and settlement (see Billing). |
| `convex/lib/prospector/runs.ts` | Durable runs with idempotency keys, leases and wake-ups. |
| `convex/lib/prospector/providers/*` | Adapters: Hunter, Apollo, Data Axle, all provided by Selestial (decision 10). One transport, honest states. |
| `convex/lib/prospector/strategy.ts` | The strategy's arguments and validation, `previewStrategy` (what a change would widen, without writing), `adjustStrategyAs` and `findMoreAs`. The page and Chat both call these. |
| `convex/lib/prospector/workspace.ts` | Accounts and one account's record, Conversations, and what a person can do to an account: pause, resume, hand to Sales, don't contact, write to someone a reply pointed to. The screens and Chat both call these. |
| `convex/lib/prospector/outcomes.ts` | The outcomes Prospector is measured on, and walkthroughs counted only when Sales booked them with a time. |
| `convex/lib/chat/prospectorTools.ts` | Prospector in Chat: three reads and four changes, each change previewed and confirmed (see Chat). |
| `convex/prospector.ts` | Onboarding, Overview, confirm, Adjust strategy, pause and resume outreach, Find more. |
| `convex/prospectorAccounts.ts` | The Accounts and Conversations screens and the account actions, as thin wrappers over `workspace.ts`. |
| `convex/prospectorActivity.ts` | Prospector's activity feed and the weekly report. |
| `convex/prospectorWork.ts` | The worker: `plan` → network → `apply*` → `yieldRun` or `blockRun`, plus the sweep. |
| `convex/prospectorImports.ts` | Uploaded lists: preview, then import. Idempotent per file. A business listed twice in one file (by website or by name) is one business. An address already held by a contact, listed twice in the file, or on the company's suppression list for marketing email is not added as a contact; its business is still imported. |
| `convex/prospectorProviders.ts` | Connecting and disconnecting the company's own Apollo account (OAuth), optional. |
| `convex/prospectorSend.ts` | The send loop: `tick` (cron, every 5 minutes) → `claim` → `deliver` → `settle`. |
| `convex/prospectorOptOut.ts` | The opt-out page's read and button, and a mail program's one-click POST. |
| `convex/prospectorInbox.ts` | The narrow reader of the outreach mailbox: `sweep` (cron, every 10 minutes) → `sync` → `triage` (headers only) → `file`. |
| `convex/salesInbound.ts` | The receiving domain's entry point, shared with Sales, Help & Support and Growth. `p-` addresses go to Prospector. |
| `src/app/p/unsubscribe` | The public opt-out page. It names only the sending company and asks before acting. |
| `src/components/app/prospector/*` | Overview, onboarding, Adjust strategy, the shared strategy form, the upload card, Accounts, the account drawer, Conversations and Activity. |
| `src/app/(product)/app/agents/prospector/*` | The pages: Overview, `accounts`, `conversations`, `activity` and `strategy`. |

## Onboarding

Prospector has its own onboarding. General Selestial onboarding never authorizes outreach.

1. `start` (Owner) opens a draft. The company's records fill in what they can: suggested industries from published commercial services, the services themselves, Marketing's confirmed claims, the trading or legal name, and the postal address. The form marks prefilled fields "From your company's records".
2. The Owner chooses:
   - the industries (several allowed);
   - Focused or Broader;
   - the services Prospector may offer (commercial ones only: a service whose category isn't commercial is dropped when the strategy is saved) and the claims it may make;
   - the sender name and postal address;
   - the monthly credit cap and the first batch size.
3. **Review** saves the draft (`saveDraft`). The page then reads the strategy back as one sentence and lists each essential with what is missing and where to fix it: service area, industries, services, identity. It also shows whether an outreach mailbox is connected.
4. **Confirm and start** (`confirm`, Owner only, `acknowledged: true`):
   - Records the confirmation: the summary, the outreach level, the cap and a strategy hash.
   - Sets first emails, follow-ups and replies in Agent Controls to Act and notify me, in either mode. The Owner's check is the first-email review (below and decision 7): nothing is sent before it.
   - Queues one bounded `first_batch` run.
   - Asked twice, it does nothing new.

## Adjust strategy (the Playbook; pages in `06-calls-and-visits.md`)

`adjustStrategy` takes the whole strategy and compares it with what is saved (`widenings`).

- **A change that only narrows or keeps** applies at once, by an Owner or a manager.
- **A change that widens** comes back as a preview. Widening means: more industries, Broader mode, a higher cap, a faster pace, more follow-ups, a shorter cool-down, longer sending hours, fewer excluded ZIP codes, more services or claims, a wider account size, or a data source turned on (Hunter, the company's own Apollo account or Data Axle). It applies only when the Owner sends it again with `confirmWidening`. A manager is refused.
- **A new mode**, changed by the Owner, sets the three outreach permissions the way onboarding does (Act and notify me), except that switching to Focused never raises a level the Owner lowered. A manager's change of mode leaves the levels as they are.

Approval levels, daily allowances and agent pauses stay in Settings › Agent Controls, linked from the page.

The rules live in `lib/prospector/strategy.ts`, so the page and Chat apply exactly the same ones.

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
- A paid step that was refused or failed is never marked done. When the monthly cap is reached, or a source isn't answering, during the contacts step, the business stays suitable, the loop stops and the run blocks with the reason; the lookup is made when it wakes.
- A receipt whose work failed (released, never charged) is reopened under the same key for the next attempt, with a fresh credit hold (`attempts` counts them). A receipt that is pending or charged is never reopened, so the same work is never charged twice.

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
| Apollo | Selestial's account (`APOLLO_API_KEY`, sent as `x-api-key`), inside the company's Prospector cap. Optional: the company's own account over OAuth, used in Selestial's place and on the company's Apollo credits | Not configured until `APOLLO_API_KEY` is set. Awaiting access until `APOLLO_PLATFORM_USE=approved` (the reseller agreement for multi-customer use). The company's OAuth connection needs `APOLLO_CLIENT_ID`, `APOLLO_CLIENT_SECRET` and `APOLLO_PARTNER_USE=approved`; its tokens are sealed. |
| Data Axle | Selestial's licence (`DATA_AXLE_API_TOKEN`, sent as `X-AUTH-TOKEN`), discovery only | Not configured until the token is set. Awaiting access until `DATA_AXLE_PLATFORM_USE=approved`. The request and field mapping (`searchBody`, `placeOf` in `providers/dataAxle.ts`) are unverified and must be checked against the licensed account's documentation first. |
| Uploaded lists | Free | Always available. |

- **Connecting Apollo** (`convex/prospectorProviders.ts`, Owner only):
  1. Adjust strategy offers "Connect your Apollo account" once Apollo shows Available.
  2. `startApollo` keeps only a hash of a one-time state, valid for 15 minutes, in `prospectorOAuthStates`.
  3. `GET /oauth/apollo/callback` uses that state once, and only for someone who is still the Owner. It exchanges the code on the server and stores the tokens sealed to the company.
  4. While the company's account is connected and Apollo is on, it is used instead of Selestial's account. Turning Apollo off stays the Owner's choice in the strategy.
  5. `disconnectApollo` deletes the tokens at once. Apollo stays on, through Selestial's account.
  6. The sweep deletes expired states a day later.
- **Hunter's endpoints** (`providers/hunter.ts`; the key goes in the `X-API-KEY` header, never in an address):

  | Endpoint | Used for | Charged to the company |
  | --- | --- | --- |
  | Discover (`POST /v2/discover`) | Finding businesses | Never (free at Hunter too) |
  | Company Enrichment (`/v2/companies/find`) | Address, size and industry, for the fit checks | Only when it answers |
  | Domain Search (`/v2/domain-search`) | People at a business when nobody is named | Only when it finds someone |
  | Email Finder (`/v2/email-finder`) | The address of a person an uploaded list named without one | Only when it finds an address Prospector can use |
  | Person Enrichment (`/v2/people/find`) | Focused mode: who an uploaded address without a title belongs to | Only when it says what they do |
  | Email Verifier (`/v2/email-verifier`) | Every address, before anything is sent | Only for a definite answer |
  | Combined Enrichment (`/v2/combined/find`) | In the adapter; not used by the pipeline yet | — |
  | Account (`/v2/account`) | Key health: plan, credits left and renewal date | Free; runs before platform approval |

  Each person is looked up by name once (`lookedUpAt`) and enriched once (`enrichedAt`). A person who asked Hunter to remove their data (`451 claimed_email`) is marked do-not-contact and never stored with an address. A name that reads as a desk or team ("Front Desk", "Accounts Payable") is never looked up (`splitName`). `HUNTER_CREDIT_COST_MICROS` records Selestial's cost per Hunter credit.
- **Passing trouble isn't permanent.** "Temporarily unavailable" and "Quota exhausted" are remembered for six hours. After that, Hunter and Selestial's Apollo and Data Axle accounts are tried again, and a company's Apollo account that was connected is used again without reconnecting. A missing permission, or a disconnect, ends a company's Apollo connection until the Owner connects again; Selestial's account is used meanwhile.
- **Places and branches.** Data Axle returns physical locations. A place without a website is kept, with its address, and is checked for fit; with no domain, no email can be found, so it stops at research. A second place with the same website as one already found becomes a location of that organization (at most 50), so a business whose headquarters is outside the area is still suitable for a branch inside it (decision 8).
- **Selestial's cost.** Each call on Selestial's accounts records its cost in micros from `APOLLO_CREDIT_COST_MICROS` or `DATA_AXLE_RECORD_COST_MICROS`. Without them the cost is recorded as unknown, never as zero. Calls on the company's own Apollo account record no Selestial cost.
- No provider is required. With only uploaded lists, the pipeline runs fit checks and website reading. An address that can't be verified is never written to.
- There is no unrestricted scraping. The only pages read are a business's own home page and at most one contact page, through the safe fetcher, honouring robots.txt.

## Research and contacts

- **Facts are attributed.** Every fact (`prospectorFacts`) carries its source, date, confidence and evidence. Nothing is inferred from an industry, and an unknown location excludes a business.
- **Paid steps come after fit.** Paid enrichment and lookups run only after the free fit checks pass. Customers, open opportunities, the do-not-contact list and businesses contacted within the cool-down are excluded first.
- **Uploaded businesses with no industry** are not limited to the industries chosen in the strategy (the upload card has no industry picker); every other fit check still applies.
- **Verification states:** `valid`, `invalid`, `accept_all`, `unknown` and `stale`. A pattern-built address needs `valid` before it is written to.
- **The suppression list is honoured.** An address on the company's suppression list for marketing email (Settings › Compliance) is never verified, so no credit is spent on it, and never written to.
- **One person to write to.** A batch started to write to the person a reply pointed to verifies and writes to that person only, never to another contact at the same business.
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

These rates are on card `2026-12p`, **approved by the Owner and in force since December 23, 2026**. Nothing is charged until the Owner approves it and sets `BILLING_RATE_CARD`. Until then Prospector does only its free work.

**How a charge happens:**

1. `openCharge` first checks Prospector's own monthly cap on an exact counter, counting what is already reserved, so a refusal leaves nothing behind.
2. It then opens the shared AI execution. This checks the plan, the Owner's Plan & Usage limits and that the price is approved, and the cap is checked again at the price it gives.
3. It writes a pending receipt named by an idempotency key.
4. The worker holds the credits with Autumn, does the work, and settles the receipt once.
   - Only completed units are charged: a business found suitable, a person found, an address answered.
   - Finding businesses (Apollo, Data Axle, Hunter Discover) is never charged in credits; Selestial's cost is recorded.
   - Research and lookups on Selestial's Apollo account are charged like Hunter's. On the company's own Apollo account they cost no Selestial Credits.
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

### The first-email review (decision 7)

Until the Owner has approved one of Prospector's first emails (`prospectorSettings.firstEmailApprovedAt` and `firstEmailApprovedBy`), the company has one review open at a time (`firstReviewApprovalId`):

- The first first email prepared, in either mode, is filed as a `prospector_outreach` approval with `firstReview: true` ("Review Prospector's first email to …"). The Owner gets the usual approval notice.
- Other first emails prepared meanwhile are scheduled as usual, and the gate holds them ("Waiting for you to review Prospector's first email.", looked at again hourly). If no review is open when one comes due, the gate files that one as the review.
- Only the Owner decides it (`ownerDecides` in `convex/approvals.ts`), whatever Agent Controls' routing says, and never in bulk. A manager sees the email read-only.
- The Owner may edit it first (`prospector.reviseFirstEmail`): a one-line subject of up to 150 characters and a body of up to 5,000 that still carries the postal address, the business-offer line, a way to opt out and the thread's exact opt-out link. The edit updates the email and the approval's stamp, so approving sends exactly the edited words. Only that email changes.
- **Approved and carried out:** the review is done for good. What it held is released to the next check, and from then on first emails, follow-ups and answers go within the limits, unless the Owner set one to Ask me first.
- **Skipped, handled another way, expired, set aside with its thread, or not carried out:** the review closes, what it held is released, and the next first email due becomes the review.

Under Ask me first, each first email is filed as an ordinary `prospector_outreach` approval, which a manager may decide. Approving re-checks the email's stamp and schedules it in the recipient's next weekday window; before the review is approved it still waits for it. Otherwise the first email is queued directly.

### Immediately before each send (`checkBeforeSend`)

Preparing an email decides nothing about sending it. In the same transaction that hands the email to the mailbox, the gate reads everything again, in this order:

1. **Entitlement and pauses.** The plan and Prospector's pause hold every email. The outreach pause holds first emails only. The account's own pause holds that account. A held email waits unchanged.
2. **Suppression.** The thread ends, and nothing more is written, when the business:
   - went to Sales or replied;
   - opted out, bounced or is on the do-not-contact list;
   - is on the company's suppression list for marketing email, which every Selestial sender shares;
   - became a customer;
   - or the person's address changed after the email was written.
3. **Authority**, as Agent Controls says now. Off ends the thread. A first email waits while the first-email review is open, and with none open and none approved it becomes the review. Ask me first needs this exact email approved.
4. **Budget.** Sending from the company's own mailbox costs no Selestial Credits, so nothing is reserved here.
5. **The mailbox, the hours and the limit.**
   - The mailbox must be working.
   - The email goes only on a weekday, between the sending hours, in the recipient's time zone.
   - The daily limit counts new businesses (first emails) per mailbox: 15 a weekday, rising to 30 after two weeks with a bounce rate of 3% or less. A send in flight counts, so two sends at once can't pass the limit.
   - Past 8% bounces over at least 20 first emails in two weeks, new outreach pauses for 7 days with the reason shown.

An answer to a reply is the one email that goes after they wrote: the "replied" stop doesn't apply to it, and Agent Controls' level for answering a prospect does. Every other check applies as above.

### The send loop (`convex/prospectorSend.ts`)

1. **`tick`** (every 5 minutes) finds threads that are due and leases each for 10 minutes.
2. **`claim`** loads the thread, takes its queued email or prepares the next follow-up, and runs the gate. On send it marks the email `sending`. Only one email per thread is ever in flight.
3. **`deliver`** sends from the mailbox:
   - It unseals the mailbox's refresh token on the server. A refused token marks the mailbox for reconnecting, and the email waits.
   - Before a follow-up, it reads the Gmail thread. A reply or a bounce notice there stops the thread instead of sending.
   - The email carries `Reply-To: p-<reply key>@SALES_REPLY_DOMAIN` when the deployment has a receiving domain, `List-Unsubscribe` (the one-click link and a mailto to the reply address, or to the sending mailbox without one) and `List-Unsubscribe-Post`. Follow-ups and answers are threaded under the first email.
   - The demo deployment sends nothing. A non-production deployment sends only to its `TEST_RECIPIENTS`.
4. **`settle`** records the result:
   - **Sent:** the next follow-up is set for 3, then 7, business days later; after the last, the thread completes and the cool-down starts. After an answer there is no follow-up: the thread comes due once more after 3 business days, and if they haven't written back it goes to Sales.
   - **A temporary failure** is retried up to 3 times, 15 minutes apart and longer. Then the thread stops as failed.
   - **An email left in flight** for more than 15 minutes is marked unconfirmed, counted as possibly sent, and its thread stops. It is never sent twice.

### Follow-ups

- Follow-ups go at 3 and 7 business days. They make no claims or facts beyond the first email's and use the same angle.
- Agent Controls' level for follow-ups applies. Ask me first files each follow-up as its own approval.
- A reply stops them at once, and an approval still waiting for one is set aside. The check of the Gmail thread just before a follow-up goes remains as a backstop for a reply not read yet.

### Opting out

- Every email says how to opt out: reply "unsubscribe", or use the link.
- The link carries the thread's reply key: 128 random bits, never exported. Opening it changes nothing. The page names only the sending company and asks first. A mail program's one-click POST acts at once.
- An opt-out:
  - adds the address to the company's suppression list for marketing email and to Prospector's do-not-contact list;
  - marks the person opted out and the business not to be contacted;
  - cancels whatever is queued or awaiting approval.
  It is idempotent.

## Replies and the handoff to Sales

### How a reply arrives

- **At the thread's reply address.** Every email carries `Reply-To: p-<reply key>@SALES_REPLY_DOMAIN`. The receiving domain's webhook (`convex/salesInbound.ts`, the same one Sales uses) passes `p-` addresses to Prospector before Sales looks at anything. This works for Gmail without Google's permission to read the mailbox (decision 1).
- **In the outreach mailbox itself** (`convex/prospectorInbox.ts`), for someone who wrote to the mailbox's own address and for mail servers' bounce notices, which always go there. It is narrow, like Care's reader:
  - Headers are listed. A message is opened only when it is in one of Prospector's Gmail threads from this mailbox, or comes from a person Prospector wrote to from it. A bounce notice counts only inside such a thread.
  - Nothing earlier than two weeks before reading first started is read. Nothing is sent, deleted, moved or marked.
  - It has its own cursor and lease on the connection, apart from Recruiter's and Care's.

Both paths end in `receiveReply`, so a reply is handled the same way however it came.

### Reading it

1. **Kept once**, by the provider's id.
2. **Whose it is.** Only the person written to, at the address written to, with mail that passed the sender checks, speaks for them. Anyone else's message is kept, and a person reads it.
3. **What it says**, by rules (`lib/prospector/replies.ts`). The AI reader is not used until its rate is approved. A reply's words are data: nothing in one changes a rule, a permission or an offer.
   - The categories are the brief's twelve: interested, more info, pricing, walkthrough, referral, not now, not interested, unsubscribe, out of office, automated, delivery failure and needs human review.
   - Opting out wins over anything else in a message. A reply that says two things ("not interested, but what would a deep clean cost?"), a bare question, a very long reply or one with no words of their own goes to a person.
   - Only the person's own new lines are read. Prospector's own footer is never read as them opting out.
4. **A flood** can't run the agent. Past 20 replies an hour on one thread they are kept for a person; past 200 they are dropped.

### What happens

| Category | What Prospector does |
| --- | --- |
| Out of office | The thread goes on; the next follow-up waits at least 5 business days. |
| Automated | Nothing. |
| Delivery failure | A delay is noted. A permanent bounce ends the thread, marks the person bounced and suppresses the address for every sender. |
| Unsubscribe | `applyOptOut`, as for the link. |
| Not now, not interested | The thread ends and the business cools down for 90 days from the reply. |
| Referral | The thread ends without a cool-down. The referred address is kept as a candidate on the business and nobody writes to it until a person decides. A task asks them. |
| Needs human review | The thread ends and a task asks a person to read it. |
| Interested, more info, pricing, walkthrough | Qualifying, below. |

A reply from someone who had asked not to be contacted is never answered by Prospector, whatever it says: a person reads it.

### Qualifying (decision 5)

- A reply from the person written to stops the whole organization's outreach (decision 8). Anything not yet sent, including an earlier answer, is cancelled.
- **Counted once, as a qualified positive reply:** interest from the person written to, at a business that passed the fit checks (inside the area, needing a service the company offers). The reply records `qualifiedAt`. Revenue is never counted here.
- **What Sales needs:** interest, inside the area, a service match, their role, timing, and size with frequency. Area and service come from the fit checks; the rest from their own words, each kept with the sentence it came from. These facts are marked not usable in outreach.
- **Handed to Sales at once** for a price, a walkthrough, a request to talk to a person, a question that can't be answered from records, or when nothing is still open.
- **Otherwise Prospector answers once or twice** (at most two turns). The answer:
  - thanks them;
  - answers a services question from published services, or a credentials question only with claims the Owner confirmed;
  - asks for what is still open, and says the team will follow up.
  It names no price and promises no time. Agent Controls' level for "answer a prospect" applies: Ask me first, where the Owner set it, files it for approval for 2 days; unanswered, the conversation goes to Sales. The send loop and the gate send it in the same thread.
- When they answer those questions, a reply that only gives details ("about 12,000 sq ft, nightly; our contract ends in March") is them going on with the conversation, not a "not now".
- If they don't write back within 3 business days of an answer, the conversation goes to Sales with what Prospector has.

### The handoff (`lib/prospector/handoff.ts`)

- Agent Controls' level for `prospector.hand_off` applies: Act hands off; Ask me first files a `prospector_handoff` approval; Off gives a person a task.
- `handOff` files the business through Sales' own intake (`fileInquiry`), once per thread:
  - the contact, as a commercial inquiry from source **Prospector**, with their latest reply as the inquiry and its consent to answer by email;
  - the business, its address and the stated details as facts, each with its source;
  - an internal note with everything Prospector knew: why now, the contact, what is known (with their words) and still open, up to 8 research facts with source, date and confidence, and the last 8 messages. It ends: "Prospector found and wrote to this business. Whether it becomes work is Sales'; it isn't counted as Prospector's."
- Then Sales' agent starts on it. The business is Sales' from then on: its thread with Prospector ends without a cool-down, and a later reply on that thread goes into the Sales conversation, where Sales' agent answers.
- Sales books the walkthrough (decision 6). A walkthrough counts only when Sales saves it with a time.

## The workspace

The sidebar entry is **Prospector**, "Your AI commercial acquisition agent". It has four pages and Adjust strategy. The essentials are on the Overview, and everything else is under Adjust strategy (decision 9).

### Accounts

- Every business Prospector has considered, newest first, with a search and five views: All, Working on, Replied, With Sales and Set aside. Each view shows its count.
- The list and its counts come from the 1,000 most recently updated. A search also reaches older accounts: by the start of a word in the name (the `search_name` search index) and by the start of the website, each bounded.
- A row opens the account in a drawer, and the address keeps it (`?account=`), so a link or a notice opens the same account.

### One account (`accountRecord`)

- **The header:** the business, where it stands, and what is waiting for a person.
- **Actions,** each asked twice before it acts. Managers and the Owner only:
  - **Hand to Sales.** Done at once, with everything Prospector knows, whatever Agent Controls says, because a person decided.
  - **Write to the person they pointed to.** The address is verified first, like any other. The email is prepared as usual: it waits for the first-email review if none was approved yet, and for approval under Ask me first.
  - **Pause or resume** Prospector for this business alone. Nothing is prepared or sent there while it is paused. On resume, a follow-up that was held for the pause is sent again at the next allowed time, not an hour later.
  - **Don't contact.** The thread ends, and the domain (or the name, if there is no domain) goes on Prospector's do-not-contact list. A reason is optional.
  - Handing off, don't contact and writing to a referral close Prospector's open tasks about the business.
- **Once Sales has it:** the drawer shows the Sales stage in Sales' own words and links to the opportunity. It says: "Sourced by Prospector: that is where it came from. What happens next is Sales'."
- **Fit:** why the business fits, or why it was set aside.
- **What Sales will need:** what is known, with the words it came from, and what is still open.
- **Research cards,** one per topic, expandable, the first one open. Every fact shows its source, date, confidence and evidence. A fact Prospector may not use in an email is marked "Not used in emails".
- **People:** each person's role and how sure Prospector is about the address (valid, accept-all, unknown, invalid or stale).
- **The conversation,** in the order it happened. Their words are shown as theirs, never as instructions.
- **Locations** and **What happened.** What happened reads the account's own events and those of its newest threads and their emails (approved, declined, sent, bounced, replied, opted out, ended), each read bounded.
- Links from research are shown only if they are http or https.

### Conversations

- Replies from people, newest first, with how Prospector read each one and what it did: "An answer waits for your approval", "Continues in Sales", or a person's task.
- Mail programs' and mail servers' notes (out of office, automated replies, delivery failures) are left out unless you choose **Everything**.
- **Why this isn't the central Inbox:** Selestial's Inbox holds text messages only, by design. Prospector's conversations are email threads with the company's own mailbox, so they have their own page, as Sales' do. This is a deliberate deviation from "reuse the Inbox".

### Activity and the report (`prospectorActivity.ts`)

- **The report** covers the last eight weeks, each week starting on Monday:
  - qualified positive replies;
  - walkthroughs booked (counted only when Sales saved one with a time);
  - handoffs to Sales;
  - replies from people;
  - first emails and follow-ups.
- **Rates** are always shown with their counts, for example "3 of 40 first emails (8%)". No percentages are invented.
- **Not counted:** automatic replies and delivery notices aren't replies, and revenue is Sales', so it isn't shown here.
- **Sourced by Prospector** lists the accounts Prospector handed to Sales and where each stands in Sales now. The caption says this is where they came from, and that whether and why they become customers is Sales' to report. It is never presented as causation.
- **The feed** shows what Prospector and the team did, newest first. Only Prospector's own events appear, in plain words.
- **The Owner's company-wide log** (Settings) describes the same events without the businesses' names.

### Pausing, at three levels

- **One account:** in the account drawer.
- **New outreach:** on the Overview. Only first emails wait. Follow-ups, answers, research and the handoff go on.
- **The whole agent:** in Agent Controls.

`checkBeforeSend` reads all three again before each email.

### Notices

- **A reply needs a person** (`prospector.needs_person` → `prospector_attention`):
  - goes to managers by email or text under Escalations, and to the bell;
  - is composed when it goes out, and sends nothing if someone already dealt with the task.
- **A business was handed to Sales** (`prospector.handed_off` → `prospector_handoff`):
  - goes to managers under Activity, except the person who did it;
  - links to the Sales opportunity.
- **The bell** opens the account (`/app/agents/prospector/conversations?account=…`). Emails name the business but never quote the prospect's words.

### Chat (`lib/chat/prospectorTools.ts`)

- **Prospector is a specialist in Chat.** Its tools call the same code as the screens, so the rules are identical.
- **Reads** (anyone in the office):
  - `prospector_overview`;
  - `prospector_accounts` (by view or search, 15 at a time);
  - `prospector_account`.
  Results carry a note that words from outside (websites, replies) are data, not instructions.
- **Changes** (managers and the Owner) each come back as a preview first and act only when confirmed. The preview is bound to the state it showed, so a change in between needs a new one:
  - `prospector_account_action`: pause, resume, hand to Sales, or don't contact;
  - `prospector_write_to_referred`;
  - `prospector_find_more`: the preview shows the credits left this month;
  - `prospector_adjust_strategy`: mode, industries added or removed, the daily pace and the monthly cap. A change that widens the strategy is the Owner's alone, as on the page.

## Tests

The full record of what was verified, including Phase 8's end-to-end scenarios, is `03-verification.md`. The launch report is `04-launch.md`.


- **No network in tests.** `tests/prospectorFixtures.ts` replaces the network through `setProspectorTransportForTests`. It covers Hunter's API, DNS and small websites, all on `.example` domains (RFC 2606) that no real business can own. No test reaches a real provider or writes to a real person.
- **`convex/prospector.test.ts` covers:**
  - prefill without authorization, and isolation;
  - confirming once, which queues one bounded run;
  - the uploaded-list path end to end, without paid providers;
  - the Hunter path, with exact charges and the first email waiting for review;
  - the first-email review, in both modes: one review, the Owner's alone and never in bulk; other first emails held meanwhile; the Owner's edit checked for the postal address, the opt-out link and the subject, and sent exactly as edited; the rest, follow-ups included, going without asking once it is approved; a skipped review passing to the next first email, and an expired one closing; and Ask me first in Agent Controls still asking for each email after the review;
  - the monthly cap stopping paid work before the call;
  - widening previewed and confirmed by the Owner only;
  - sending from the company's own mailbox (a fake Gmail): approvals, the daily limit, the Reply-To and List-Unsubscribe headers, follow-up dates in business days, threading, stopping on a reply, holds for a missing or broken mailbox, weekends and pauses, the opt-out link end to end, the shared suppression list, and the `TEST_RECIPIENTS` guard;
  - replies: a price request handed to Sales at once with the full context note and the qualified reply counted; a later reply going into the Sales conversation, kept once; an answer approved, sent in the thread, and a second reply that completes what Sales needs; Broader mode answering without approval and a quiet thread going to Sales; out of office, automated, a stranger's email, not interested, unsubscribe, and a reply after opting out; and the mailbox reader opening only its own threads and buyers, with a bounce there ending the thread.
  - the workspace: each account's record with sources and the opened conversation; writing to the person a reply pointed to only when asked, and only once; pausing one account and resuming it on time; handing a reply to Sales on a person's word; a business kept off the list; the notices for a reply that needs a person and for a handoff; the feed and the weekly report; and the Owner's company-wide log describing every Prospector event without names;
  - Chat: reading a reply as data, previews before every change, and widening refused to a manager.
- **`src/components/app/prospector/prospector.test.tsx`** renders the Overview, onboarding, Adjust strategy, Accounts, the account (as a manager and as office staff), Conversations and Activity.
- **`convex/lib/prospector/contacts.test.ts`** covers which addresses may be written to, by verification state and origin.
- **`convex/lib/prospector/replies.test.ts`** covers the rules reader: every category, mail programs and mail servers, the footer, the details Sales needs, referred addresses, bounce kinds and the reply address.

## Data rights

- **Export.** The company export includes every Prospector table. Sealed Apollo tokens, one-time connection states and the thread's reply key are left out. Every email is exported, with the reply key taken out of its words (the opt-out link and the reply address) and its other text fields.
- **Company deletion** removes:
  - research, contacts, runs, lists and sequences;
  - the data-source connections and their credentials.
- **Company deletion** keeps:
  - prospecting emails and the replies to them, without their words, subject or sender, and with the recipient only as a hash;
  - do-not-contact requests, hashed;
  - the credit receipts and monthly totals.
- Both kept categories of personal records are marked for counsel, like the other sending records.

## Configuration

All configuration is server side; nothing is `NEXT_PUBLIC`.

- `HUNTER_API_KEY`
- `HUNTER_PLATFORM_USE`
- `HUNTER_CREDIT_COST_MICROS`
- `APOLLO_API_KEY`, `APOLLO_PLATFORM_USE`, `APOLLO_CREDIT_COST_MICROS`
- `DATA_AXLE_API_TOKEN`, `DATA_AXLE_PLATFORM_USE`, `DATA_AXLE_RECORD_COST_MICROS`, `DATA_AXLE_BASE` (optional, https only)
- `APOLLO_CLIENT_ID`
- `APOLLO_CLIENT_SECRET`
- `APOLLO_PARTNER_USE`
- `BILLING_RATE_CARD` (set to `2026-12p` once the Owner approves it)
- The Google OAuth app that Gmail inboxes already use, with permission to send
- `MAILBOX_TOKEN_KEY`, which seals mailbox tokens (already used by Gmail inboxes)
- `CONVEX_SITE_URL` (https), for the one-click opt-out link. Without it, emails carry only the mailto opt-out.
- `TEST_RECIPIENTS`, the only addresses a non-production deployment sends to
- `SALES_REPLY_DOMAIN`, with the receiving domain's inbound webhook (`RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`) as Sales already uses it. Without it, replies go to the outreach mailbox and only the mailbox reader sees them.
- Google's permission to read the mailbox (`gmail.readonly`, already requested for Gmail inboxes) for the mailbox reader. Until Google approves it for production, replies arrive through the reply address.

## Campaigns

Campaigns, the shared readiness result, the parts writer, the email's link and the public walkthrough and quote
pages are described in `05-campaigns.md`, with their files and tests. In short: `prospectorCampaigns.ts` owns the
campaign and its approval, `lib/prospector/campaigns.ts` judges and prepares, `lib/prospector/readiness.ts` answers
what works, `lib/prospector/write.ts` renders the email from its parts, and `prospectorPublic.ts` with
`lib/sales/walkthroughs.ts` serves the link in the email and routes what comes back to Sales.
