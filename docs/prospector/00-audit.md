# Prospector: audit before the build

Audited December 7, 2026, on `claude/prospector-agent-build-bbm16i` (from main at `fce9ff7`). Baseline: the Convex
type check passes and 397 test files (3,590 tests) pass.

Prospector is the cleaning company's own commercial acquisition agent: it finds suitable commercial accounts,
identifies the people who buy cleaning, writes to them, handles basic replies and hands qualified interest to Sales.
It is a tenant agent. Selestial's own acquisition (Staff › Growth, the `prospects`, `growth*` and `acquisition*`
tables, the `GROWTH_*` senders) is a different system and shares no record, sender, credential, suppression, charge
or permission with it. The table name `prospects` is already Selestial's own; Prospector's tables use other names.

## Working: reuse as it is

| Area | What exists |
| --- | --- |
| Agent registration | `AGENTS` (`convex/lib/statuses.ts`), `DEPARTMENTS`/`AGENT_PROFILES` (`convex/lib/departments.ts`), the navigation definition (`src/lib/app/navigation.ts`) with tests that hold them equal. Seven agents, all built. |
| Builders and isolation | `companyQuery`/`managerMutation`/`ownerMutation` (`convex/lib/builders.ts`), `owned()` answers "Not found" across companies, `guard.test.ts`, `isolation.test.ts`, `reconcile.test.ts`, `presenterFirewall.test.ts`. |
| Authority | Per-action levels (`convex/lib/permissionCatalog.ts`), `authorityFor`, readiness per action (`convex/lib/controls/readiness.ts`), presets, revisions, approval routing, pause per agent and for all. |
| Plans and AI credits | `convex/lib/billing/catalog.ts` (Operate $299, Recruiter $39; Expand not on sale), `agentVerdict`/`agentMayAct`, versioned rate cards per task, `openExecution` with per-agent monthly budget and hard maximum, Autumn holds with idempotency keys and a settle sweep. |
| Money allowance | `allowanceDays`/`allowanceReservations`: reserve inside the check, keyed by the work, settled exactly once. |
| Durable work | Quality's runs (`convex/lib/quality/runs.ts`): idempotent enqueue, lease, attempts, backoff, honest finish states. The messaging outbox: one row per message, policy re-checked at send, provider idempotency key, "unconfirmed" never re-sent. |
| Events, tasks, approvals, notices | `recordEvent` (the only event writer) and `eventWords`; `openTask`/`liveTaskByKey`; `requestApproval` with typed proposals re-checked on approval; notices with dedupe keys, night hold and preferences. |
| Sales handoff | `fileInquiry` (`convex/lib/sales/intake.ts`) + `enqueueRun`, idempotent on `dedupeKey`, as Care uses it (`convex/lib/clientCare/workflows.ts`). |
| Inbound email | Reply addresses `r-<key>@SALES_REPLY_DOMAIN`, Resend inbound fetch, duplicate receipts, sender authentication check, auto-reply detection, quoted-text cut, rate limits, `<customer_message>` framing. |
| Suppression | Company `suppressions` per channel and address; bounce, complaint and provider suppression write to it. |
| Company Knowledge and claims | Approved, versioned knowledge with per-agent readers and an `external` flag; Marketing's confirmed claims (insured, bonded, licensed, background-checked, guarantee, years, rating, eco). |
| Service areas | ZIP lists, exclusions and radius circles (`convex/lib/coverage.ts`); addresses carry lat/lng; Census geocoder. |
| Safe web reading | `fetchPublicPage` (`convex/lib/web/fetchPublic.ts`): DNS check against private addresses, same-site redirects, size and time caps, page content treated as data. |
| CSV import | Browser parse, check (problems, possible duplicates, seen before), reviewed commit with an import key (`convex/clientImports.ts`, `src/components/app/setup/import.tsx`). |
| Agent screens | Per-agent route folders, `PageHeader`/`Panel`, `AgentAvatar`, `RunCard`, `WorkflowSteps`, `MessagePreview`, `ActivityFeed`, `AskAbout`, the Playbook widgets. Marketing's files are the cleanest template. |

## Partial

| Area | What is there | What is not |
| --- | --- | --- |
| Inbox | `/app/inbox` with ownership and takeover (`smsConversations`). | Texts only. Sales email lives in `salesMessages`, client email in `clientConversations`. No scoped view per agent. An Inbox takeover does not pause a Sales opportunity. |
| Gmail | Connected mailboxes with purposes (sales, hiring, care, operations), `gmail.send` when the Owner allows it, replies kept in thread. | Not verified with Google; `gmail.readonly` (restricted) needs the CASA assessment. No Sales inbox reading. Microsoft 365 is a "coming soon" card. |
| Company profile | Split over `complianceProfiles` (legal name, address, support contacts), Booking's public profile (website, phone, logo, free-text `mailingAddress`) and setup facts with sources. `convex/lib/texting/prefill.ts` merges them. | No single profile record; the postal address used in footers is optional free text. |
| Commercial capability | Service categories (commercial, property management, short-term rental, post-construction, specialty) and commercial templates (office, retail, common areas, warehouse). `requirements` must be confirmed before publishing. | No fixed capability list (medical-grade, kitchen, day porter, floor care…); no healthcare or restaurant category. |
| Capacity | `checkCapacity` for one time span; `dayFullness`; Marketing's 10-day look-ahead. | No query for "room for N recurring hours a week, evenings or weekends, in this area". Overnight work (crossing midnight) cannot be represented. |
| Walkthroughs | `assessments` (requested, scheduled) shown on Calendar; Sales' milestone "Walkthrough needed". | Only a team member can request one; no capacity check, no confirmation to the customer, no calendar sync. The booking page's walkthrough request makes only a task. |
| Customer model | `customers` (kind includes `property_manager`; type person or business), `properties` (kind includes `office`, commercial service windows), `clientContacts` (primary, billing, signer, site). | No organization above customers, no management company separate from owner, no purchasing role. |
| Company Chat | Tool registry with `confirm` previews bound to a hash; agent-scoped chat for Recruiter and Marketing. | Previews are text lines; scoping and specialists are closed unions. |

## Missing

- A sending path for cold email (below), a recipient kind and lawful basis for a business that is not a customer
  (`checkSend` refuses it with `no_permission`), one-click `List-Unsubscribe` on company mail, a required postal
  address on prospecting mail.
- Business discovery, contact identification, email finding and verification; provider adapters and provider states.
- Prospect organizations, locations, management relationships and purchasing contacts; research facts with source,
  date, confidence and evidence.
- Metering for paid data lookups and verification (rate cards know AI tasks only; `messagingCharges` kinds are fixed);
  a provider receipt per paid call; exact spend counters (current scans cap at 5,000 and 20,000 rows).
- An agent-originated walkthrough booking with a real confirmation.
- `prospector` in a source list for Sales intake, attribution on proposals, bookings and agreements.
- robots.txt handling and per-domain politeness for web research.
- A guided agent onboarding that records authority and starts work (by design no agent does this yet).

## External findings (official sources, December 7, 2026)

### Sending

- **Resend forbids it.** The Acceptable Use Policy: "You are prohibited from sending unsolicited messages of any
  kind, including cold outreach, purchased lists, or scraped contact data." SendGrid, Postmark and Mailgun forbid it
  too. A breach risks the one Resend account that carries every company's invoices, bookings and sign-in mail.
  Resend inbound (receiving replies) is not sending and is not affected.
- **The company's own mailbox** is the supportable path: Gmail API `gmail.send` is a *sensitive* scope (Google
  review, up to about 10 days, no CASA); reading replies (`gmail.readonly`/`gmail.modify`) is *restricted* and needs
  a CASA assessment, repeated yearly. Microsoft Graph delegated `Mail.Send`/`Mail.Read` need no admin consent but in
  practice need publisher verification for a multi-tenant app.
- **CAN-SPAM** applies to B2B mail: accurate headers and subject, identification as an advertisement, a postal
  address, an opt-out honored within 10 business days. The cleaning company is the sender; the platform's
  "routine conveyance" protection is stronger when the company has approved who is written to.
- **Non-US recipients** (CASL, UK/EU rules) are excluded at launch.

### Data providers

| Provider | Discovery | Contacts and email | Verification | One platform account for many companies | Each company connects its own |
| --- | --- | --- | --- | --- | --- |
| Hunter | `discover` (free; HQ location, industry, headcount) | Domain Search by seniority/department; Email Finder | Verifier: valid, invalid, accept_all, webmail, disposable, unknown; unknown and disposable not charged | Help center: embedding in a SaaS product is allowed if not offered as a standalone finder; confirm in writing | API key only |
| Apollo | Organization search (HQ location, industry, size) | People search (free, no emails); enrichment (1 credit, 0 if nothing found) | Beta validation (charged per row whatever the verdict) | Needs the API Reseller agreement | OAuth app, registration reviewed by Apollo |
| Data Axle | Places search by radius, in-business status, verified date; strongest small-business coverage | Contacts inside the business record; no finder by name and domain | Stored deliverable/marketable flags only | Default terms forbid serving third parties and storing data; needs a licensing agreement | Not practical |

## What must be decided by the Owner

Asked one at a time, in the order the build needs them: the sending path, how discovery is paid for, which plans
include Prospector, allowances and limits, what makes an opportunity qualified and when Sales takes ownership,
whether walkthroughs are booked by Sales automatically, focused research against broader outreach, multi-location
businesses, and which controls are prominent. Answers are recorded in `01-decisions.md`.
