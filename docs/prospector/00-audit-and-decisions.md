# Prospector: audit and decisions

Prospector is a customer-facing Growth agent. It finds commercial businesses a cleaning company can serve,
finds the right person, checks the email address, and moves interested businesses to Sales. It is not
Selestial's own acquisition system: `prospects`, `acquisition*` and `growth*` are Selestial's internal staff
pipeline (`docs/sales/acquisition.md`) and Prospector never reads or writes them.

A matching business is a potential prospect. Interest is a separate event, recorded only when the business
says so.

## The owner's decisions (December 7, 2026)

Change them here first. Anything not listed is not authorized.

| Topic | Decision |
|---|---|
| Whose provider accounts | **Both, customer first.** Each company connects its own Apollo, Hunter and Data Axle accounts. A Selestial-funded tier may follow, switched off until a written agreement with each provider allows multi-customer use. |
| Categories | **All four:** offices and office buildings; property managers and their buildings; gyms and fitness; retail and restaurants. Only categories the company serves are targeted. |
| New opportunities | **Review, then an automatic sequence.** The Owner approves an opportunity once; follow-ups then run within caps and stop on a reply, opt-out, hard bounce or other terminal event. |
| Default monthly limits | **Small:** up to 50 enriched contacts and 100 verifications a month, at most 20 first emails a week. The Owner can change them. |
| Headquarters outside coverage | **Target the local branch.** A business is kept when the physical location is inside coverage. A contact at that location is preferred; a headquarters facilities contact is the fallback and is labelled as such. |
| Placement | **A new Growth agent**, beside Marketing, Sales and Retention. It hands interested businesses to Sales. |
| Plans | **Operate and Expand**, like Sales and Marketing. Provider usage is paid in the customer's own accounts. |
| Sender | **A connected mailbox only.** Prospecting email goes from a Gmail inbox the Owner connects; without one, outreach stays blocked and says so. It never uses the shared "{Company} via Selestial" sender. |

## What exists today

| Area | Where | State for Prospector |
|---|---|---|
| Prospector | nowhere | **Missing.** No tenant code, page, tool or scheduled work. |
| Credentials | `convex/quo.ts`, `convex/lib/recruiter/secrets.ts` (AES-256-GCM `seal`/`unseal`, bound to the connection id), `convex/connectors.ts` | **Reuse.** Quo's paste-a-key, check, rotate, disconnect flow is the template. Secrets live in a separate table, never returned by a query. |
| Integrations page | `src/lib/app/integrations.ts`, `convex/lib/integrations.ts`, `convex/integrations.ts`, `src/components/app/screens/integrations.tsx` | **Extend** with Apollo, Hunter and Data Axle cards. |
| Company context | `companyFacts` (`services.categories`, `company.areas`, `scale.cleaners`), `configure.ts` (`OFFER_CHOICES`, `minimumJobCents`), `pricingProfiles.context` (capacity), `companies.businessSettings` (hours) | **Reuse.** Categories only record "Offices and businesses" and "Property managers"; gyms, restaurants and commercial experience are not stored. |
| Coverage | `convex/lib/coverage.ts` (ZIP lists, exclusions, circles), `convex/lib/geocode.ts` (US Census) | **Reuse** for every location's coverage check. No polygons. |
| Sales | `salesOpportunities`, `fileInquiry` (`convex/lib/sales/intake.ts`), `enqueueRun` | **Reuse for handoff only.** `fileInquiry` creates a customer when nothing matches, so it is called only when a business shows interest, never on discovery. `SOURCES` needs a prospecting value. |
| Customers and contacts | `customers` (`relationship: prospect`), `clientContacts`, `properties` | Discovered businesses are **not** customers. They live in Prospector's own tables until handoff. |
| Sending | `checkSend` (`convex/lib/messaging/policy.ts`), `suppressions`, `contactPermissions`, Gmail `mailboxConnections` | **Blocks cold email by design**: every send needs a granted permission for a known recipient. Outreach needs a new, explicit basis, recipient kind, purpose, caps and List-Unsubscribe. |
| Billing | Autumn credits (`convex/lib/billing/*`), messaging funds (`messagingCharges`) | AI credits only. Provider data usage needs its own ledger; it is never counted as AI credits. |
| Background work | scheduler + cron sweeps (`convex/crons.ts`), `recordEvent`, `notifyMembers`, `openTask`, `allow` | **Reuse.** No workflow component is installed. |
| UI | `quo-setup.tsx`, `IntegrationCard` + side sheet, `sales-agent/overview.tsx`, tokens in `globals.css`, icons from `@/components/icons` | **Reuse.** No shared table or progress primitive. |

Duplicated or incomplete things found on the way: two "prospect" vocabularies (Selestial's internal one and the
`customers.relationship = prospect` value); tenant email has no List-Unsubscribe header; there is no email
volume limit for tenants.

## Providers, as documented (read December 7, 2026)

**Apollo** (`https://api.apollo.io/api/v1`, header `x-api-key`; OAuth for registered partners)
- People search `POST /mixed_people/api_search`: no emails or phones, no credits.
- People enrichment `POST /people/match`: credits only when data is found. Mobile numbers cost more and need
  a webhook; Prospector never asks for them (`reveal_phone_number` stays false).
- Organization search `POST /mixed_companies/search`: one credit per page. Organization enrichment
  `GET /organizations/enrich`.
- Usage `POST /usage_stats/api_usage_stats` needs a master key. Key check `GET /users/api_profile`.
- Insufficient credits has no documented error code, so it is shown as "unknown", never guessed.

**Hunter** (`https://api.hunter.io/v2`, header `X-API-KEY`)
- Domain Search (charged only when at least one result), Email Finder (not charged when nothing is found),
  Email Verifier (`valid`, `invalid`, `accept_all`, `webmail`, `disposable`, `unknown`; 202 while in progress).
- Account `GET /account` is free and returns searches and verifications used and remaining.

**Data Axle**: the marketing page lists Search, Match, Scan and other APIs, priced per thousand records.
**The technical documentation returned 403 to every request**, so endpoints, field names and auth are not
yet verified. Prospector's Data Axle adapter stays switched off until its request and field mapping are
checked against the account's own API documentation.

## Build stages

1. Audit and decision log (this file).
2. Secure connections and provider adapters.
3. Discovery and normalized records.
4. Enrichment, verification and budgets.
5. Customer screens and onboarding.
6. Authorized outreach and Sales handoff.
7. End-to-end verification and staged rollout.

Each stage reports separately what is implemented, tested with fixtures, and verified live.
