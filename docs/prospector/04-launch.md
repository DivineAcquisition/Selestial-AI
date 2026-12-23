# Prospector: launch report

Prospector, "Your AI commercial acquisition agent", turns a cleaning company's available capacity into qualified commercial conversations. It finds suitable commercial accounts and identifies who buys cleaning. It writes to them from the company's own mailbox, handles basic replies and qualification, and hands qualified interest to Sales.

It is measured on qualified positive replies, walkthroughs booked through Sales and handoffs. Revenue stays Sales'. An account Prospector found is shown as "sourced by Prospector", never as revenue Prospector made.

How it is built: `02-architecture.md`. What was verified: `03-verification.md`. The Owner's decisions: `01-decisions.md`.

## Where it stands

**Released on December 17, 2026**, by the Owner's decision. It had been held as coming soon since December 7.
**General release on December 18, 2026:** on **Operate and Expand** (not Launch or Recruiter), with no price change.

- **The backend.** `AGENT_PROFILES.prospector.built` is true (`convex/lib/departments.ts`), and
  `AGENT_CATALOG.prospector.plans` is `["operate", "expand"]`. Its functions run for companies whose plan includes it.
- **Nothing dormant revives** (`GENERAL_RELEASE_AT` in `convex/lib/prospector/spec.ts`). A research batch queued before
  the release is cancelled when the worker reaches it. An email prepared or approved before it waits for a fresh
  approval. A first-email review approved before it doesn't carry over. Only test backends could hold such work, since
  production refused every Prospector write until the release.
- **Industry presets.** Offices, property managers, apartment communities, medical offices, dental practices, gyms,
  daycare and childcare, schools and community buildings, restaurants, retail, dealerships, warehouses, industrial
  facilities, hotels, short-term rental operators, places of worship and coworking spaces, plus the Owner's own
  categories.
- **Reply readings.** The rules reader adds four finer readings: *already has a cleaning provider* and *contract renews
  later* (cool down like a no or a not-now), *not the right contact* (stops, a person decides who to write to) and
  *complaint* (opted out at once, and a person reads it; Prospector never answers a complaint).
- **The app.** Its sidebar entry and four tabs open their screens; Settings › Gmail offers the Outreach purpose again;
  Chat has Prospector starters.
- **The public site.** `/agents/prospector` is a released agent page. It says plainly that verified-address lookups and
  sending switch on as Selestial's provider approvals complete.
- **The Help page** "Let Prospector open commercial conversations" is published.
- **Its tests** keep the not-released gate tested by holding Prospector back for those tests only
  (`releaseAgentForTests("prospector", false)` in `convex/lib/billing/publicCatalog.ts`).

The build is complete and tested end to end against fixtures. It runs on the existing stack (Next.js, Clerk, Convex, Autumn billing, the coss/Base UI design system), and adds no database, CRM or deployment.

**It cannot write to anyone in production yet.** Three outside approvals stand between the build and a first real email:

1. **Rate card 2026-12p.** Without the Owner's approval, no paid step runs: no research, email lookups or verification.
2. **Hunter or Apollo.** Without one of them approving Selestial's in-product use, no address can be verified, and Prospector never writes to an unverified address.
3. **Google's verification of the `gmail.send` scope**, for sending from companies' mailboxes.

Until then, a company can confirm Prospector and upload lists. Prospector runs the free fit checks and reads businesses' own websites. Every account shows why it can't go further.

## What was built

| Phase | What it delivered |
| --- | --- |
| 1. Audit and decisions | `00-audit.md`, covering what existed and the provider and sending findings, and `01-decisions.md`, the Owner's nine decisions. |
| 2. Registration, permissions, data model, onboarding | **Registration:** Prospector in the sidebar, Agent Controls, permissions, the billing catalog (Operate and existing Expand), help, and the Outreach inbox purpose. **Onboarding:** its own, prefilled from the company's records, with the strategy read back as one sentence. The Owner explicitly confirms outreach authority and the monthly cap; general onboarding authorizes nothing. **Data rights:** deletion and export for every table. |
| 3. Providers, imports, discovery, research | **Providers:** adapters with honest states. Hunter, Apollo and Data Axle are provided by Selestial (decision 10); a company may optionally connect its own Apollo account. None is called until its agreement is confirmed. **Uploads:** CSV lists with a preview, working with no paid source. **Research:** a durable, leased worker. Free fit checks come before any paid step. Websites are read politely (robots.txt, home page and one contact page). Facts carry their source, date, confidence and evidence. |
| 4. Contacts and verification | **Contacts:** the five steps: identify, role, find, verify, eligibility. **Verification states:** `valid`, `invalid`, `accept_all`, `unknown`, `stale`. **One contact per organization at a time.** **Exclusions:** customers, open opportunities, the do-not-contact list and the 90-day cool-down. |
| 5. Sending readiness and outreach | **Sending:** from the company's connected Gmail only, never Resend. **Pre-send gate:** entitlement, the three pauses, suppression, authority, the mailbox, the recipient's hours and the daily limit, all in the transaction that hands the email over. **Approval:** each first email in Focused mode. **Follow-ups:** threaded, at 3 and 7 business days. **Opting out:** one-click opt-out and List-Unsubscribe. **Bounces:** limits and the bounce pause. **Safety:** `TEST_RECIPIENTS` on non-production backends. |
| 6. Replies and the Sales handoff | **Arrival:** replies come in at the thread's reply address and in the mailbox itself, and each is handled once. **Reading:** the twelve reply categories by rules, and a reply pauses the whole organization. **Qualifying:** decision 5. A price, a walkthrough or a request for a person goes to Sales at once. **The handoff:** through Sales' own intake with a full context note. Later replies go to the Sales conversation. |
| 7. Workspace, chat, notices, reporting | **Pages:** Accounts, the account drawer (expandable research cards with sources), Conversations and Activity, with the eight-week report and "Sourced by Prospector". **Controls:** pause at three levels, plus account actions. **Chat:** Prospector as a specialist, with previews for every change; widening is the Owner's alone. **Notices:** for a reply that needs a person and for a handoff. **Owner's log:** the company-wide activity log words Prospector's events. |
| 8. End-to-end tests and launch readiness | **Scenarios:** a walkthrough counted only once booked; separation from Growth; a lapsed plan and a paused agent; Gmail retries and an unconfirmed send; isolation and roles. **Tests:** the verification-state matrix. **Fix:** a send that fails after three tries is now recorded as failed in Activity. **Docs:** this report. |

## Where the build differs from the brief

| The brief | What was built | Why |
| --- | --- | --- |
| Reuse the central Inbox | Prospector has its own Conversations page, as Sales does. | The central Inbox holds text messages only, by design. Prospector's conversations are email threads in the company's own mailbox. |
| A map, if economical and accurate | No map. Locations are listed on each account. | Discovery data is mostly headquarters addresses (Hunter Discover, Apollo), so a map would show HQs as if they were sites. Geocoding every location would cost money for little use. |
| Decision 6: Sales sends a walkthrough booking link from the Owner's walkthrough hours | Sales books walkthroughs with its existing proposal walkthrough scheduling, and its agent opens a task. A walkthrough counts only when saved with a time. | A self-serve booking link with walkthrough hours is a Sales feature that doesn't exist yet. Counting already works with any booking saved on Calendar, so it can be added without changing Prospector. **Recommended next Sales item.** |
| Decision 1: Microsoft 365 mailboxes | Recognised and shown as not able to send yet. Their emails wait. | Not built. It needs Microsoft Graph sending, reading and Microsoft's publisher verification. |
| AI writing and AI reply reading (priced on 2026-12p) | Emails are built by rules from approved facts, services and confirmed claims. Replies are read by the rules reader. The AI tasks are priced but never called. | The rate isn't approved. The rules reader covers every category, and anything unclear goes to a person. Wiring in the AI writer and reader is a follow-up once the card is approved. |

## Approvals and outside dependencies

| Dependency | Status | What it unblocks | Where it is set |
| --- | --- | --- | --- |
| Rate card **2026-12p**: business researched 2 credits, email found 2, email verified 1, email written by AI 1, reply read by AI 1 | Proposed, not approved | Every paid step. Without it Prospector does only free work. | `BILLING_RATE_CARD=2026-12p` |
| **Hunter**: written approval to use the API inside Selestial (not as a standalone finder) | **On since December 23, 2026**, Malik's decision: the API access itself is taken as the permission. No separate written approval is on file, and Hunter's terms neither grant nor forbid it. Off again: remove `HUNTER_PLATFORM_USE`. Paid steps still wait for a rate card that prices them: production's `2026-12r` prices none | Discovery, email finding and verification, funded by Selestial inside each company's cap | `HUNTER_API_KEY`, `HUNTER_PLATFORM_USE=approved`, `HUNTER_CREDIT_COST_MICROS` |
| **Apollo**: API Reseller agreement allowing Selestial's key to serve every company | Not granted | Discovery, research and contact finding through Selestial's Apollo account, inside each company's cap | `APOLLO_API_KEY`, `APOLLO_PLATFORM_USE=approved`, `APOLLO_CREDIT_COST_MICROS` |
| **Apollo** OAuth app registration (optional) | Not granted | Companies connecting their own Apollo account (searches cost them no Selestial Credits) | `APOLLO_CLIENT_ID`, `APOLLO_CLIENT_SECRET`, `APOLLO_PARTNER_USE=approved` |
| **Data Axle** licence covering in-product use for many customers, **and** checking the request and field names in `providers/dataAxle.ts` against the licensed account's documentation, then one low-volume search by hand | Not signed; mapping unverified (the technical docs answered 403) | Local business locations, including branches of businesses headquartered elsewhere | `DATA_AXLE_API_TOKEN`, `DATA_AXLE_PLATFORM_USE=approved`, `DATA_AXLE_RECORD_COST_MICROS`, `DATA_AXLE_BASE` if not the default |
| **Google verification of `gmail.send`** (a sensitive scope: Google review, about 10 days, no CASA) | The OAuth app the hiring inbox uses is not yet verified | Sending from companies' Gmail at scale. Unverified apps show a warning and are capped by Google. | Google Cloud console |
| **Google approval of `gmail.readonly`** (a restricted scope: CASA assessment, repeated yearly) | Not started | The mailbox reader, which catches replies sent to the mailbox's own address, and bounces | Google Cloud console and CASA |
| **The reply domain**: `SALES_REPLY_DOMAIN` with the receiving domain's inbound webhook | Used by Sales; confirm it is set in production | Replies to the thread's reply address. This is the main reply path until `gmail.readonly` is approved. | `SALES_REPLY_DOMAIN`, `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` (receiving only) |
| **Counsel** | Not reviewed | The kept sending records (hashed recipients, do-not-contact) under data rights, and the CAN-SPAM footer wording | `02-architecture.md`, Data rights |

## Configuration

Everything is server side, on the Convex deployment. Nothing is `NEXT_PUBLIC`, and no raw secret is stored or shown: mailbox and Apollo tokens are sealed with `MAILBOX_TOKEN_KEY`.

| Variable | Needed for |
| --- | --- |
| `BILLING_RATE_CARD` | Paid steps (above) |
| `HUNTER_API_KEY`, `HUNTER_PLATFORM_USE`, `HUNTER_CREDIT_COST_MICROS` | Hunter |
| `APOLLO_API_KEY`, `APOLLO_PLATFORM_USE`, `APOLLO_CREDIT_COST_MICROS` | Apollo through Selestial's account |
| `APOLLO_CLIENT_ID`, `APOLLO_CLIENT_SECRET`, `APOLLO_PARTNER_USE` | A company's own Apollo account (optional) |
| `DATA_AXLE_API_TOKEN`, `DATA_AXLE_PLATFORM_USE`, `DATA_AXLE_RECORD_COST_MICROS`, `DATA_AXLE_BASE` | Data Axle |
| Google OAuth app (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`), with `gmail.send` | Sending |
| `MAILBOX_TOKEN_KEY` | Sealing mailbox and Apollo tokens |
| `CONVEX_SITE_URL` (https) | The one-click opt-out link. Without it, emails carry only the mailto opt-out. |
| `SALES_REPLY_DOMAIN` and the inbound webhook | Replies at the thread's address |
| `LINK_ORIGIN` or `SITE_ORIGIN` (already used by other agents' links) | The opt-out page the email's link opens |
| `TEST_RECIPIENTS` | **Non-production backends only.** The only addresses they send to. |

## Production limits

**Per company**, all adjustable within their ceilings under Adjust strategy:

| Limit | Start | Ceiling |
| --- | --- | --- |
| Monthly credit cap | 1,000 | 5,000 |
| First batch | 50 | 100 |
| New businesses per weekday per mailbox | 15, rising to 30 after 14 days if bounces stay under 3% | 50 |
| Follow-ups | 2, at 3 and 7 business days | 3, up to 21 days |
| Cool-down | 90 days | 30–365 days |
| Sending hours | 8:00–17:00 weekdays, in the recipient's time zone | |

- **Bounces:** above 8%, new outreach stops for 7 days with the reason shown.
- **Focused mode** keeps to about 25 new accounts a week.
- **One outreach mailbox per company.** The daily limit is per mailbox, and a company sends from one connected Gmail inbox with the Outreach purpose.
- **US businesses only.** Anything outside the US is set aside (CASL and UK/EU rules aren't handled).
- **Hunter Discover searches by headquarters.** A chain headquartered outside the service area isn't found by location, though an uploaded list can still include it.

**Platform-wide:**

| What | Limit |
| --- | --- |
| The send loop | Every 5 minutes, handing out at most 50 due threads per state per run, across all companies. At volume, raise `BATCH` or the frequency before the queue lags. |
| The mailbox reader | Every 10 minutes, at most 4 pages of 25 messages per mailbox, looking back 14 days |
| The research sweep | Every 10 minutes, recovering stalled runs |
| Gmail "slow down" | Up to 3 tries, 15 then 30 minutes apart, then the thread ends |
| A send Gmail didn't confirm | Never retried. Marked unconfirmed after 15 minutes, and a person is told to check the Sent folder. |

**Screens and reports** read bounded windows and say when they hit them:

| Screen | Window |
| --- | --- |
| Accounts | The 1,000 most recent organizations |
| Activity | The 1,500 most recent events |
| Walkthrough counting | The 500 most recent scheduled and the 500 most recent completed walkthroughs |

When a window is full, the screen says so: Accounts asks you to search, and the report says it counted from the most recent records only.

## Before the first real email

1. The Owner approves rate card 2026-12p, and `BILLING_RATE_CARD` is set.
2. Hunter's written approval arrives, and its keys are set. Or Apollo's, and its app is registered.
3. Google verifies `gmail.send` for the OAuth app.
4. `SALES_REPLY_DOMAIN` and the inbound webhook are confirmed in production, and `CONVEX_SITE_URL` is https.
5. **One real test, on Selestial's own domains only.** Selestial's own company connects a dedicated outreach mailbox on a domain it owns. It uploads a list of internal test businesses on domains Selestial controls, with `TEST_RECIPIENTS` set on staging. It then checks the following end to end:
   - the email;
   - the opt-out link;
   - a reply to the reply address;
   - the handoff.
   No real business is contacted as a test.
6. Counsel reviews the footer and the kept records.
7. Release it (see "To release it" above). It is then available on Operate and Expand. Until steps 1–4 are done, it does only free work and says why on each account.

## Security

- **Secrets:** server-side only and sealed at rest (Gmail refresh tokens, Apollo tokens). The one-time OAuth state is kept as a hash. Nothing is `NEXT_PUBLIC`.
- **Outside content is data, never instructions.** This covers websites, provider data, replies and anything shown in Chat. It reaches emails only through approved facts, and Chat results say it is not instructions.
- **Isolation:** every Prospector table is per company and read only through company-scoped builders. Another company gets nothing, and office staff can read but not act.
- **Separation from Growth:** Selestial's own Growth system shares no records, senders, credentials, conversations, suppressions, charges, campaigns or permissions with Prospector. This is tested.
- **No accidental sending:** no test reaches a real provider or person. Non-production backends send only to `TEST_RECIPIENTS`, and the presenter demo sends nothing.

## Campaigns go-live matrix

Added 2026-12-19 with campaigns (`05-campaigns.md`). "Works now" means works in production today with no outside step;
everything else names what unblocks it. No row is marked working because a mock or a test passed: each is read at
runtime by `lib/prospector/readiness.ts` and shown in the app as Ready, Limited, Needs setup, Waiting on Selestial or
Unknown.

| Capability | Code | Production today | Unblocked by |
| --- | --- | --- | --- |
| Draft a campaign (who, which, ask, when), save and resume | Built, tested | Works now | — |
| Import a list into a campaign | Built, tested | Works now (adding rows is free) | — |
| See an example, the guide | Built | Works now (fixture only) | — |
| Find businesses (paid search with a ceiling) | Built, tested on the fixture card | Refused: no published price | Rate card 2026-12p **and** Hunter, Apollo or Data Axle approval |
| Verify contacts | Existing | Refused: no price, no approved verifier | Rate card 2026-12p **and** Hunter approval |
| Write the emails | Rules writer built, tested | Works now | AI writer: an approved rate for `prospector_message_draft` |
| Approve & start outreach | Built, tested | Refused until a mailbox can send and businesses are verified | A connected Outreach mailbox; Google verification of `gmail.send` for scale |
| Send, follow up, stop on reply | Existing, now held by campaign state | Not reachable until the rows above | As above |
| Walkthrough booking from the email | Built, tested | Works once hours are set **and** `ACTION_LINK_SECRET` and `LINK_ORIGIN` are set (confirm on the deployment) | Owner sets hours under Prospector › Walkthrough hours |
| Walkthrough or quote request | Built, tested | As above, without hours | — |
| Hand to Sales, "Sourced by Prospector", walkthrough counted | Built, tested | Works when a request arrives | — |
| Keep finding matches | Built, tested by its gate only | Refused with search | As "Find businesses" |
| Confirmation email to the prospect | Not built | — | A transactional path that isn't cold outreach (decision 1) |
| Test send to the Owner's inbox | Not built | — | Out of scope: would send a real email |
