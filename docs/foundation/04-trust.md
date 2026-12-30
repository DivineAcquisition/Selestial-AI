# Trust, privacy and compliance support

What Selestial tells the public about privacy and security, how it backs each statement, how
consent and opt-outs are enforced, and what still needs a person, a provider or a decision outside
this repository.

This is compliance support, not a certification. Nothing here says Selestial meets every law in every
place. The service is offered to cleaning businesses in the United States and Canada.

## Three layers, three owners

| Layer | Who is responsible | Examples |
|---|---|---|
| Platform | Selestial (operated by Divine Agency LLC; the public pages said Selestial LLC from 2026-12-22 to 2026-12-24) | Accounts, separation between companies, staff access, providers, the public documents, the request queues |
| Cleaning company | The business using Selestial | Its legal identity, its texting registration, what its agents may do, the consent wording it shows, accepting the Terms |
| Recipient | The customer, cleaner or applicant | Their permission to be contacted, STOP / HELP / START, cookie choices on the public site |

Selestial processes a cleaning company's records for that company. Requests from a company's customers,
cleaners or applicants are routed to that company to decide, and Selestial helps it answer.

## Public pages

| Page | Address | Built from |
|---|---|---|
| Security overview | `/security` | `src/lib/trust/documents/security.ts` plus the verified, public claims in the trust record |
| Subprocessors | `/security/subprocessors` | Provider rows in the trust record (`in_use` or `connected_not_live` only) |
| Report a vulnerability | `/security/report` | Form → `requests.submit` (kind `vulnerability`) |
| Ask a security question | `/security/review` | Form → `requests.submit` (kind `security_review`) |
| Privacy notice | `/privacy` | `src/lib/trust/documents/privacy.ts` |
| Privacy requests | `/privacy/requests` | Form → `requests.submit` (kind `privacy`) |
| Terms of Service | `/terms` | `src/lib/trust/documents/terms.ts` |
| Cookie notice | `/cookies` | `src/lib/trust/documents/cookies.ts` plus the live state of each tracking tool |
| Messaging practices | `/messaging` | `src/lib/trust/documents/messaging.ts` |
| security.txt | `/.well-known/security.txt` | The verified security contact; 404 while it is unverified or expired |
| Landing page trust section | `/#trust` | Claims in the areas permissions, access, audit and messaging; a card shows only when its claim is verified and public |

Footer: a Trust group (Security, Subprocessors, Report a vulnerability, Security review) and a Legal &
Privacy group (Privacy, Terms, Cookies, Cookie preferences, Data requests, Messaging practices, Contact).

### How a statement reaches the site

1. The words of each document live in code, one file per document, with a version id
   (`convex/lib/trust/documents.ts`). A new version is a new id; old ids stay so acceptances point at the
   exact words.
2. Whether a version is shown is a row in the record (`policyPublications`). A version with no
   `published` row shows "Being finalized" instead of its text.
3. Operator details, contacts, providers and claims are rows in the record (`trustSettings`,
   `trustProviders`, `trustClaims`). The site reads them through `trust.publicSnapshot`, which goes
   through one filter (`publicView` in `convex/lib/trust/seed.ts`): a contact only when verified, a
   provider only when in use or set up, a claim only when it is both `implemented_verified` and marked
   public. Evidence, agreements, notes and review state never leave.
4. If the record cannot be reached, the site uses the same seed through the same filter.
5. Only staff admins change these rows. Each change needs a note and is logged with before and after
   (`trustChanges`), visible in the staff console.

The five documents (version `*-2026-11-16`) are published on the owner's approval of 2026-11-16, with
no outside legal review. That is recorded on each publication row.

Privacy Notice and Security Overview `*-2026-12-29` list the hiring steps an Owner can hand over. The owner answered on
December 29, 2026 to publish them; no review by counsel is recorded. The Terms were not changed: their list of decisions that
always need a person stands, because each hiring step an agent takes is one an Owner decided ahead, for exact words.

## Cookies and tracking

- One cookie holds the choice: `selestial_consent` (version, analytics, advertising, time, GPC). Version
  1, kept 365 days, then asked again. A new version asks again.
- Nothing optional loads before a choice. Accept, Reject and Manage are the same size, side by side, one
  click each. Since December 1, 2026 "Accept optional" carries the brand gradient while Reject and Manage
  are outlined: the owner's decision, made knowing that EU and California regulators can treat a
  highlighted Accept as steering. Closing the banner is not a choice: it hides it for the tab only.
- A Global Privacy Control signal turns advertising off, even if everything is accepted. Analytics
  stays off under GPC unless chosen with the signal on.
- Tools: Vercel Analytics (analytics), Google Analytics 4 (analytics), Google Ads conversions and Meta
  Pixel (advertising). Each loads only when its ID is set (`NEXT_PUBLIC_VERCEL_ANALYTICS`,
  `NEXT_PUBLIC_GA4_ID`, `NEXT_PUBLIC_GOOGLE_ADS_ID`, `NEXT_PUBLIC_META_PIXEL_ID`). None is set today. Selestial's own Meta measurement (Pixel on allowed public pages, Conversions API from the backend under the same advertising choice) is described in docs/marketing/meta-conversions.md.
- The website chat (HighLevel) is in the advertising category and loads only once that is allowed, on the pages below
  that show it (`docs/marketing/ghl-chat-widget.md`). A choice made before the chat was listed (no `c=1` in the cookie) never
  counts for it. Unlike the others it is set up unless
  `NEXT_PUBLIC_GHL_CHAT_WIDGET=off`, and its program can read the page's whole address.
- Tools run only on the public marketing pages (`src/lib/consent/pages.ts`). Never in the workspace,
  sign-in, request forms, task links (`/c/...`), invitations, or any address carrying a token. They are
  told the path only, never the query string.
- Withdrawing clears the optional cookies and reloads, so nothing keeps running.
- Server-side events use `serverEventAllowed` (`src/lib/consent/server.ts`), which reads the same cookie
  and the `Sec-GPC` header.

## Messaging consent and the sending policy

One check, `checkSend` (`convex/lib/messaging/policy.ts`), runs when a message is planned and again at
the moment it is handed to the provider. In order, the first failure answers:

| Code | Meaning |
|---|---|
| `company_suspended` | Selestial suspended this company's sending |
| `agent_paused` | The sending agent is paused (a person can still send) |
| `sender_not_ready` | Sender name, number, email address or carrier registration missing |
| `no_address` | No usable address on this channel |
| `suppressed` | The address opted out (STOP, unsubscribe, or a manual block) |
| `no_permission` | No recorded permission for this channel and category (work, marketing, recruiting) |
| `quiet_hours` | Inside the company's quiet hours; can go when they end |
| `frequency` | The weekly limit for this person and category is reached |

- Permissions are records per person, channel and category, pointing at the exact consent wording
  version they saw (`consentDisclosures`). Imported permissions do not count for texting.
- Opt-outs are kept by address, not by provider, so switching providers cannot route around one.
- Inbound texts (`convex/inbound.ts`): STOP and its synonyms, HELP, START, and plain-language opt-outs
  ("stop texting me", "unsubscribe") are honoured. A STOP that arrives after a message was planned still
  stops it, because the check runs again at sending time.
- Dispatch sends only through this policy. The Recruiter (PR #77) has been asked to adopt it.

## Settings → Trust & Compliance

`/app/settings/compliance`. Readiness per operation, each with its own blockers and a link to fix
them: Ready for SMS, Ready for email, Agents can send, Contact permissions on file, Terms accepted,
Business details complete. A gap blocks only the operation it affects. Then: business identity,
messaging (sender, number, from-address, quiet hours, weekly limits), carrier registration (the Owner
records "submitted"; only staff mark it approved or rejected), consent wording versions, agent authority,
data (export, erase a customer or cleaner, ask for the company to be deleted), and agreements.

The Terms are accepted at workspace setup (in the same transaction as the company) and again from
`/app/settings/agreements` when a new version is in force.

## Requests and data rights

- Public forms save the request first, then tell Selestial's inbox, retrying up to five times. The
  person sees "Received" with a reference only after the record saved it. Rate limits per visitor
  (hashed), per email (hashed) and overall. A hidden field drops bots without telling them.
- Nothing is exported or deleted from a public form. A person verifies identity, routes the request
  to the business or keeps it, and closes it with an outcome and any limitation.
- A vulnerability report needs no business name and no marketing consent.
- The Owner can download a full export (link valid 24 hours, three a day), erase a customer's or
  cleaner's details (typed confirmation; refused while they have open visits), and ask for the whole
  company to be deleted, which becomes a privacy request for staff.

## Staff

Selestial staff are rows in the record (`staff`), roles `admin`, `support` and `reviewer`, separate from
any company membership. Being staff opens no company by itself: a staff member with `workspace.view`
can open one only through an Admin Support Session, for a stated reason and an hour at a time, recorded
and listed in the company's Settings › Support access (docs/operations/03-support-sessions.md).
Support sessions are off until the deployment sets `SUPPORT_ACCESS=on`, which waits for the privacy
notice to describe them. `STAFF_BOOTSTRAP_EMAIL` makes one confirmed email an admin only while no
active admin exists. The console is `/staff` (operations, requests, trust records, companies, staff); to
anyone else it reads "Not found.".

## Control and disclosure register

The full register with evidence is `src/lib/trust/register.ts`. Statuses: **verified** (built and
proven by a test or check here), **unverified** (built, not yet proven live), **planned**, **external**
(needs a provider, carrier or dashboard), **decision** (needs a legal or business decision).

#### Platform

| Item | Responsible | Provider | Status | Public | Evidence |
|---|---|---|---|---|---|
| Accounts and sign-in | Selestial | Clerk | verified | yes | src/components/auth/*, tests/e2e/auth.mjs (33 browser checks), docs/foundation/03-authentication.md |
| Business records are separated by workspace | Selestial | Convex | verified | yes | convex/lib/builders.ts, convex/lib/access.ts, convex/isolation.test.ts, convex/guard.test.ts |
| Roles: Owner, Manager, Office | Selestial | — | verified | yes | convex/lib/roles.ts, convex/isolation.test.ts |
| Activity log | Selestial | Convex | verified | yes | convex/lib/events.ts, convex/lib/guard.ts (eventLogViolations), convex/guard.test.ts |
| Selestial staff access | Selestial | — | verified | no | convex/lib/builders.ts (staffQuery/staffMutation), convex/staff.test.ts |
| Website hosting and request logs | Provider | Vercel | external | yes | Vercel project; provider's own terms |
| Database and file storage | Provider | Convex | verified | yes | convex/schema.ts |
| Where providers process data | Selestial | Clerk, Convex, Vercel | external | no | Needs each provider's region settings and data processing terms checked. |
| Data processing terms with providers and customers | Selestial | — | external | no | Security overview security-2026-11-16, /security/review |
| Encryption at rest and in transit | Provider | Convex, Vercel, Clerk | external | no | Needs each provider's security documentation reviewed and recorded. |
| Backups and restoration | Provider | Convex | external | no | — |
| Second factor for Selestial staff | Selestial | Clerk | planned | no | — |
| Security certification (SOC 2, ISO 27001) | Selestial | — | planned | no | — |
| Independent security assessment | Selestial | — | planned | no | — |
| Personal information is not sold | Selestial | — | verified | yes | Privacy notice privacy-2026-11-16 and the owner's commitment of 2026-11-16; shown as a claim on /security |
| Privacy and security requests | Selestial | — | verified | yes | convex/requests.ts, convex/requests.test.ts, src/lib/trust/requests.test.ts, tests/e2e/trust.mjs (a privacy request and a vulnerability report saved from a real browser) |
| How long records are kept | Selestial | Convex | verified | yes | convex/retention.ts, convex/crons.ts, convex/dataRights.ts (COMPANY_DELETION_DAYS), convex/retention.test.ts |
| Export and deletion | Cleaning company | Convex | verified | no | convex/dataRights.ts, convex/dataRights.test.ts (every company table is exported or left out with a reason). Not tested on a very large company. |
| Selestial subscription charges | Selestial | Stripe, Autumn | verified | yes | convex/billing.ts, convex/lib/billing/autumn.ts |
| Customer payments to cleaning businesses and cleaner pay | Cleaning company | — | planned | yes | convex/lib/dispatch/pay.ts |
| AI model providers | Selestial | Anthropic, OpenRouter, OpenAI, Google, ElevenLabs, xAI | verified | yes | convex/lib/ai/registry.ts, convex/lib/ai/chatModels.ts, convex/lib/research/grok.ts; named in privacy-2026-12-28b |
| Model training on customer data | Selestial | the same | external | no | Selestial trains no model. The providers' own data terms are still to confirm (docs/ai/02-status.md, step 3) |
| Use of business records across companies | Selestial | — | decision | no | — |

#### Cleaning company

| Item | Responsible | Provider | Status | Public | Evidence |
|---|---|---|---|---|---|
| Business identity | Cleaning company | — | verified | no | convex/compliance.ts, convex/compliance.test.ts |
| What each agent may do | Cleaning company | — | verified | yes | convex/lib/permissionCatalog.ts, convex/authority.test.ts |
| Texting sender and carrier registration | Cleaning company | Telnyx (planned) | external | no | convex/lib/messaging/policy.ts and tests |
| Terms acceptance | Cleaning company | — | verified | no | convex/agreements.ts, convex/companies.ts (accepted in the same transaction as the company), convex/compliance.test.ts |

#### Recipient

| Item | Responsible | Provider | Status | Public | Evidence |
|---|---|---|---|---|---|
| Permission to message, per person, channel and category | Cleaning company | — | verified | no | convex/consent.ts, convex/compliance.test.ts |
| One server-side check before every text | Selestial | — | verified | yes | convex/lib/messaging/policy.ts, convex/messaging.ts (checked again in claim), convex/compliance.test.ts, the Dispatch tests |
| STOP, HELP, START and plain-language opt-outs | Selestial | Telnyx (planned) | external | no | convex/inbound.ts, convex/compliance.test.ts |
| Cookie and tracking choices | Selestial | Vercel Analytics, Google Analytics 4, Google Ads, Meta Pixel (none switched on) | verified | yes | src/lib/consent/*, src/components/consent/*, src/lib/consent/consent.test.ts, tests/e2e/trust.mjs (14 browser checks with fake tool ids and every tracker request intercepted) |
| Cleaner task links | Selestial | — | verified | no | convex/lib/dispatch/links.ts, convex/linkAudit.test.ts (11 checks) |
| Recruiter inbox and applicant records | Cleaning company | Gmail (planned) | external | no | PR #77 |

## Launch readiness

Checked on 2026-11-16 on branch `claude/selestial-trust`: eslint, both type checks, 293 unit and
record tests, the production build, and `tests/e2e/trust.mjs` (14 browser checks against the dev
record, with fake tool ids and every tracker request intercepted). Nothing was deployed to
production and no tracking tool is switched on.

### Ready in this repository

- The ten public pages, the footer groups and the landing trust section (four cards: permissions,
  access, audit, and messaging checks, which the owner chose to state before texting is live).
- The five documents, version `*-2026-11-16`, published on the owner's approval with no outside legal
  review, recorded on each publication row.
- Cookie choices: banner, preferences, withdrawal, GPC, versioning and expiry; tools load only after a
  choice, only on public pages, and are told the path only.
- Public request forms that save before anyone is told, with references, rate limits and a bot trap;
  the staff queue with verification, routing, due dates, notes and outcomes.
- Settings → Trust & Compliance with per-operation readiness; Terms accepted at workspace setup.
- One sending policy, checked at queueing and again at sending, wired into Dispatch.
- Owner export (24-hour link), erasure of a customer or cleaner, and company deletion through staff.
- The staff console (`/staff`): requests, operator details and contacts, providers, claims,
  publications, change log, carrier registrations and suspensions, staff list.

### Needs a person or a provider before launch

1. **Production record.** Deploy the Convex functions to production, run `npx convex run trust:seed`
   there once, set `STAFF_BOOTSTRAP_EMAIL`, sign in with that address and add the real staff. Until the
   seed runs, the site shows the same seed facts.
   **Providers, checked again December 27, 2026 from the code that calls them.** A record seeded before that still lists four. Run
   `npx convex run trust:updateProviders` once, or Functions › `trust:updateProviders` in the Convex dashboard with no arguments: it adds
   the missing ones, corrects those nobody has reviewed since November, and names any it left alone. xAI and Meta were added on December 28, 2026; a
   record already brought up to date needs it run once more, and gets only those. Where each one processes data, and
   its contract, still need a person to check. ElevenLabs and Square stay "set up, not live yet" until someone sees them work in
   production; change that in Staff › Trust.
2. **Request notifications.** `EMAIL_PROVIDER`, `RESEND_API_KEY` and `EMAIL_FROM` on Convex, and working
   privacy@ and security@selestial.io mailboxes. Without them a request is still saved and visible in
   `/staff`, and its "our inbox told" line says why the email did not go.
3. **Tracking tools.** Each turns on only when its id is set on Vercel (`NEXT_PUBLIC_VERCEL_ANALYTICS`,
   `NEXT_PUBLIC_GA4_ID`, `NEXT_PUBLIC_GOOGLE_ADS_ID`, `NEXT_PUBLIC_META_PIXEL_ID`). Then mark each one
   in use on the Subprocessors list.
4. **Providers.** Check where Clerk, Convex, Vercel and Resend process data, their data processing
   terms, encryption and backups, and record each in the staff console. The Subprocessors page says
   "not yet verified" until then.
5. **Texting.** A Telnyx account and number, carrier registration for each company (US 10DLC; Canadian
   carrier requirements), and a web route for inbound texts, which is **not built**: STOP handling is
   tested in the record but does not yet run on real texts. Add that route to the `convex/http.ts` router the
   Recruiter (PR #77) introduces for email receipts, rather than a second router.
6. **Sign-in service dashboard.** The development instance still requires a phone number and username at
   sign-up (see `03-authentication.md`), and staff second-factor sign-in is not enforced.
7. **security.txt** expires 2027-11-15. Renew it in the staff console before then.
8. **Penetration test.** The owner decided on an outside penetration test before public launch.
   Record it in the staff console when done; nothing is claimed until then.
9. **Company deletions.** A company's deletion request is due 90 days out, as the Privacy notice
   promises. Staff carry it out; there is no automatic company deletion.

### Known gaps in the code

- An offer the sending policy refuses stays open until its deadline, then expires as if the cleaner were
  silent. Sent to the Dispatch session to change.
- The Recruiter (PR #77) does not use the sending policy yet, and applicants are not yet recipients the
  consent records can find. The owner decided the Recruiter adopts it after this branch merges; that
  session will move applicant messages to `queueMessage` and add applicants to
  `convex/lib/compliance/recipients.ts`.
- Finding the company and person for an inbound text scans up to 2,000 rows per status: there is no
  index on phone or email. Fine now; needs an index before volume.
- The export builds the whole file in memory. Not tested on a very large company.
- The staff console has not been driven in a browser yet (it is covered by type checks and the record
  tests behind each function).

## Decisions

Made by the owner on 2026-11-16 and applied:

| Question | Decision | Where it shows |
|---|---|---|
| State the messaging checks before texting is live | Yes, now | Claim `messaging-permission-checks`, landing card, `/security` |
| AI and customer data | No training promise. When a provider is connected, name it and what it receives | Subprocessors page and Privacy notice, on connection |
| Retention | While active; deleted within 90 days of leaving. Requests and deletion records three years after closing | Privacy notice; `convex/retention.ts`, a daily job |
| Safe harbour for researchers | Not offered | Security overview, as written |
| "Does not sell personal information" | Also a claim on `/security` | Claim `no-sale-of-data` |
| Default quiet hours | 21:00–08:00, work texts still go | `convex/lib/compliance/profile.ts` |
| A number shared by several people | Every one of them must have agreed | `convex/lib/messaging/policy.ts` |
| Actions that always need a person | Listed in the Security overview and Terms | Checked against `PERSON_ONLY` by a test |
| Terms additions (cleaners told what is recorded; provider outages) | Keep both | Terms |
| Billing | Shown before any fee applies | Terms, as written |
| Service levels | No promises yet | Terms, as written |
| Data processing terms | On request, case by case | Security overview, `/security/review` |
| Independent assessment | Outside penetration test before public launch | Launch readiness above |
| Certification | SOC 2 readiness after the penetration test; nothing claimed until then | Register |
| Use of business records across companies | Left unstated: not done, and the Privacy notice says it would need a reviewed purpose and a notice update first | Privacy notice, as written |
| First staff admins | malik@divineacquisition.io, then malik@selestial.io | Added on production with `staff:grant` |

The 2026-11-16 documents were edited in place for these decisions rather than given new versions,
because they had not been served anywhere public yet. From the first production publication on, any
change is a new version.

Still open:

1. **Outside legal review** of the documents: declined by the owner; recorded on each publication.
