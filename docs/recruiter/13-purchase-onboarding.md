# Recruiter purchase, onboarding and activation

> December 19, 2026: card-check, role-document and setup-email repairs are described in
> [14-activation-repairs.md](14-activation-repairs.md). Where the two differ, 14 is current.

**A customer buys Recruiter, answers a short guided setup, and leaves with a working application link, a
free prepared workforce agreement, a clear picture of Gmail, and Recruiter running. Every other agent stays
visible as a locked upgrade, and the server refuses it everywhere.**

## What changed from the earlier Recruiter purchase flow (review of 28f83a34)

| Problem | Now |
|---|---|
| `enterForRecruiter` marked the general setup as entered as soon as the page opened | It starts (or resumes) Recruiter's own onboarding record (`beginOnboarding`). The general setup is marked entered only when the Owner publishes. |
| Checkout returned to Billing | A Recruiter purchase returns to `/app/recruiter-start?checkout=returned&company=…`. The page shows "Confirming your purchase" and asks billing to check again (rate-limited, at most six times). It never offers to buy again in the meantime. |
| Setup was an optional link after purchase | A verified, unfinished Recruiter onboarding takes the Owner to `/app/recruiter-start` full screen. Billing, help, integrations/OAuth returns, agreements and Recruiter forms stay reachable without being sent back (`allowedDuringRecruiterSetup`). |
| Guided fields were hidden and setup started with paid AI chat | Setup is guided by default with four stages and uses no credits. The chat in Recruiter's setup workspace is still there as an option. |
| The sidebar said "View only · needs Operate" | Locked agents are greyed out with a lock and the plan that includes them. Opening one shows the upgrade explanation. |
| Publishing the application wasn't tied to onboarding completion | **Hold to open** publishes the form, sets the onboarding to complete, marks the general setup entered and re-checks the application. |
| The application link depended on a handle set in Booking rules | The handle is chosen on its own screen, "Pick your link" (`setHandle`, with a uniqueness check and a suggestion). |
| Contractor agreement preparation wasn't connected | Onboarding prepares the agreement from the role (see "Agreements"). |

## One entitlement policy

`convex/lib/billing/entitlements.ts` is the single answer to "what does this company have":

- `agentAccessFor(company, agent, { recruiter })` returns one of `included`, `awaiting_setup` (included, but
  Recruiter's setup isn't finished), `upgrade` (a plan on sale adds it), `unavailable` (no plan on sale
  includes it), `not_released` or `open`.
- `entitlementsOf(company, …)` returns all agents, `recruiterOnly`, and the cheapest full-platform plan from
  the live catalog (`eligiblePlanFor`).
- `SURFACES` is the capability matrix. It lists every agent's pages, mutations, actions, scheduled work, chat
  tools and notifications, plus the enforcement that already refuses each one on the Recruiter plan
  (`agentVerdict`, `authorityFor`, `specialistBlock`, the builders' `fullPlan` refusal, the scheduler's plan
  checks). `convex/entitlements.test.ts` runs the matrix against the server.

These stay separate:

| Concern | Source |
|---|---|
| Subscription | `verifiedPlan(company)`, which only billing sync (`billing.syncCompany`) writes. A URL parameter, local storage or a return URL never counts as proof of payment. |
| Permissions | the existing role and permission catalog, unchanged |
| Onboarding | `recruiterOnboardings` |
| Integration readiness | mailbox connections (`recruiterMailbox`) |
| Credits | the billing layer. Onboarding preparation is free and reserves nothing. |

On the Recruiter plan, records made earlier are still readable and exportable (`customers.list`,
`dataRights.requestExport`). Writes for other agents are refused with the Recruiter-only words.

### Where locked agents show

| Surface | Behaviour |
|---|---|
| Sidebar | Locked agents are greyed with `LockMark` and open the upgrade dialog. While loading, rows are quiet non-links, so nothing flashes open. |
| Home | The "In progress" section shows only agents the plan runs. A locked strip below it opens the upgrade. |
| Direct addresses (`/app/agents/<agent>/…`) | `AgentLockGate` (`src/app/(product)/app/agents/layout.tsx`) shows the upgrade page. "View records from before (read only)" still shows the old records, and the server refuses changes. |
| Company Chat | Other agents' tools are not offered, and they are refused by name if a model asks for one (`specialistBlock`). |
| Scheduled work and notifications | Refused at the source by `agentVerdict` / `authorityFor` |

The upgrade copy is "Expand your AI team" with "Add agents for sales, dispatch, customer follow-up and more
with a full-platform plan." and the button **Explore plans**, which goes to Billing. The plan name and price
come from the catalog. Upgrading uses the existing plan change and its proration. Nothing subtracts a flat
$39.

There is no global search and no separate mobile navigation in the app: the sidebar is also the mobile
drawer, so it covers both.

## The onboarding record

`recruiterOnboardings` (`convex/lib/recruiter/onboardingSchema.ts`) is one record per company:

- `status`: `purchase` (waiting for billing to confirm), `in_progress`, or `complete`. `onPlanSynced` moves
  `purchase` to `in_progress` when billing reports Recruiter.
- `stage`: `company` → `role` → `inbox` → `review`.
- `origin`: `purchase`, `billing_sync` or `repair`.
- `milestones`: `startedAt`, `verifiedAt`, `companyAt`, `roleAt`, `inboxAt`, `preparedAt`, `publishedAt`,
  `completedAt`.
- `answers`: state, city, contact email and phone, pay words and frequency, and the list of things the Owner
  chose to decide later.
- `tasks`: the three preparation tasks (see below).
- `revision`: guards against a stale tab overwriting newer answers.

Every answer is also saved where it belongs: company details on the company, the role in the setup
workspace, the handle in booking settings. A refresh, a Google sign-in or another device resumes at the same
stage. Staff see the status (`StaffStatus`) and never the Owner's questions. A company on a full-platform plan
with no record is never pushed into Recruiter setup.

## Guided stages

One question to a screen (`src/components/app/recruiter/guided-setup.tsx`), in the same frame as the company setup
(docs/setup/simple-onboarding.md). The four stages are the record's; the screens are the page's (`?at=`).

| Stage | Screens |
|---|---|
| Company | **Website** (the whole site is read, or "I don't have a website"), **Where do you hire?** (city, state, name, time zone; contact details folded) |
| Next hire | **Who do you need?**, **How many people?** (and where), **How will you work together?**, **When do you need them?**, **What will they do?**, **What will you pay?** |
| Hiring inbox | **Do applicants email you?** (Connect Gmail, or Not now) |
| Review | **Pick your link**, **Ready to open?** |

- **Each answer saves as it is given** (`saveRole` with `part: true`). The first time through, nothing is prepared until the
  last role answer; after that any change prepares the drafts again. Setup opens at the first question still unanswered
  (`firstOpen`), and an answer given never turns the page by itself.
- **Nothing is filled in.** A stored default (one opening, "contractor") is not shown as an answer (`openingsChosen`,
  `engagement: null`). What the website said counts once the Owner presses "That's right" (`confirmWebsite`), and only fills
  what is empty. The duties Recruiter suggests are labelled, and saved as an accepted suggestion.
- **Pay** is a share of each job for a contractor and dollars an hour for an employee, or "Decide later". Changing the terms
  clears pay set on the other ones, and asks again.
- **Paperwork** (how often they're paid, which state's law applies, a private note) is folded under pay, and optional.
- **Gmail**: what Google will be asked for is said before the button. The OAuth state carries `page: "onboarding"`, so Google
  returns here, with plain words for a denied consent, missing permissions, a failed or expired attempt, and a confirmation
  step for a pending mailbox.
- **Ready to open?** shows the application, the agreement and the messages as three sheets to read, and every answer with a
  way to change it that comes straight back. Opening is a held press, beside what it does and does not do. Publishing
  approves nothing, sends no offer, and sends nothing to applicants.
- A Recruiter-only plan has no Company Knowledge, so the website's pages do not become drafts there; its facts are kept.

## How it looks

Recruiter's own line (docs/design-system/06-threads.md) draws what each question is about (`src/components/art/hiring.tsx`):
as many people as there are openings (five drawn, then dotted); a contractor's line touching the company's for each job, an
employee's joining it; the week as seven stops; a share filling its part of the job; an envelope, whole once an inbox is
connected. The words and controls say the same thing.

**The plan** (`AgentPlan`, `src/components/app/recruiter/agent-workspace.tsx`), on the finished screen and Recruiter's home,
is built only from the server's tasks and checklist (`planOf`). Queued work shows a dashed ring, and only work actually in
progress moves. Rows that need the Owner are amber; stopped rows offer "Try again".

All motion is decoration. With reduced motion, or the app's calm setting (`html[data-calm]`), every state is still shown,
just without movement. Colours are the app's own tokens, so both themes work.

## Background preparation

`recruiterOnboarding.execute` runs three independent, idempotent tasks: `application`, `agreement` and
`messages`. Each one goes `queued → working → ready | needs_info | failed`, with `retrying` between attempts.
Attempts are leased for 2 minutes and retried up to 3 times with backoff (30 s, 60 s, …). A cron, "Recruiter
setup resumes prepared work" (every 5 minutes), picks up anything a crash or deploy interrupted. A changed
answer bumps the record's `version` and re-queues only the work it affects. A finished task is never redone
for the same version.

- **Application**: built with the existing form tools (`quickApplyForm`, `insertForm`, `saveApplication`). It
  asks for name and contact, location, experience, availability, transportation (yes/no, required), supplies
  (yes/no, optional), an optional resume, and a separate permission to be contacted. Its status reads "Draft
  prepared" until publishing, then "Application live".
- **Agreement**: contractor roles get the **Independent Contractor Agreement** and employee roles get the
  employee offer document, both through the existing `createAgreement`. If the company has an approved
  template, it is used; otherwise the catalog template is. Company terms (role, work location, duties,
  governing state, pay basis and rate, pay frequency) are filled from the answers. Per-hire variables (worker
  name, start date, …) are left as template variables. An agreement the Owner has edited is never
  overwritten ("kept as you edited it"). An untouched draft of the wrong type is archived when the role kind
  changes. Nothing is approved or signed automatically.
- **Messages**: the invitation, reminder and interview invite previews from the setup workspace.

## Completion

When the work is published and settled, `maybeNotify` sends exactly one in-app notice and one Owner email
(`recruiter_ready`), once per version (`noticedVersion`). The wording comes from the facts, for example:
"Your application is ready to share, and your contractor agreement draft is ready for review. Connect your
hiring inbox to collect applicants who contact you by email." It never claims something that isn't true, and
it costs no credits.

The completion screen and the persistent checklist (`RecruiterChecklist`) show:

- Application live, with **Copy link**
- Agreement prepared, with **Review draft**
- Hiring messages prepared, with **Preview**
- Gmail connected, or **Connect inbox**
- Remaining decisions, with **Finish setup**

On Home (Recruiter-only plan) and on Recruiter's page, `RecruiterHomeCard`:

- shows **Finish setting up Recruiter** while the setup is unfinished;
- keeps the checklist until every row is done;
- with no applicants yet, shows **Copy application link · Share a hiring post · Connect Gmail**.

Home on the Recruiter plan shows no schedule, coverage or revenue.

## Existing subscribers

- `internal.recruiterOnboarding.repairReport` is a paginated dry run. It reports counts and the change it
  would make for each company on `verifiedPlan === "recruiter"`, and contains no applicant information.
- `internal.recruiterOnboarding.repair({ companyIds, apply })` creates or adopts the record. Companies that
  already have a published application are marked complete. With `apply: false` it changes nothing.

Run the report first, review it, then repair in batches:

```sh
npx convex run recruiterOnboarding:repairReport '{"pageSize":100}'   # then pass the returned cursor
npx convex run recruiterOnboarding:repair '{"companyIds":["…"],"apply":false}'
npx convex run recruiterOnboarding:repair '{"companyIds":["…"],"apply":true}'
```

## Tests

- `convex/recruiterOnboarding.test.ts` covers: waiting for verification; free preparation with the right
  agreement terms and form fields; pay decided later; publishing requires a handle and confirmation and works
  without Gmail; exactly one notice and email; idempotent retries; the Owner's agreement edits kept; stale
  revisions; the staff view; the entitlements query; the repair dry run and apply; the queue; the ready
  wording; the policy and the surfaces.
- `convex/entitlements.test.ts` runs the capability matrix against the server on the Recruiter plan and checks
  the Operate unlock.
