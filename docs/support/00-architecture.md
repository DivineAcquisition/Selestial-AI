# Help & Support

How a cleaning company owner (or their Managers and office staff) gets help from Selestial. This is
separate from **Care**, the agent that serves the company's own customers. Help & Support is Selestial
helping the company.

The goal is that an owner can ask for help, see what happened and reach a resolution without
investigating our software themselves or repeating their problem to several people.

It is built in four phases. **Phases 1 and 2 exist today.** Phase 1 is the entry point, requests and
conversations, the staff queue, attachments and support email. Phase 2 is account health, the account
status that goes with a request, related records on a request, and the help library. Phases 3 and 4 are
described at the end and are not built.

## Implementation map (December 2, 2026)

Before Phase 1, the codebase was inspected for anything that already served support. The verdicts:

| What | Before | Verdict | Now |
|---|---|---|---|
| Admin Support Sessions (`convex/support.ts`, `convex/lib/support/`) | Audited, time-limited staff access to a workspace, with a reason and a free-text ticket | **Kept, extended** | A session can name a support request (`requestId`). The request's reference becomes the ticket, and the session shows in the request's history |
| Staff capabilities (`convex/lib/support/catalog.ts`) | Roles admin / support / reviewer with capabilities | **Kept, extended** | New capability `support.requests`, given to admin and support. A reviewer is told "Not found" |
| Incidents and issue cards (`convex/operations.ts`, `src/components/app/issues/`) | Platform problems per company, with owner cards. "Contact support" opened a `mailto:` | **Repaired** | "Contact support" now opens a Help & Support request with the incident attached (`supportRequests.fromIssue`). It reuses an open request for the same incident. A company with no plan still gets the `mailto:` |
| `operations.contactSupport` | The `mailto:` handoff | Kept for compatibility | No longer used by the app |
| Notice pipeline (`convex/lib/notify`, messages outbox, `messaging.deliver`) | Member notices by email or text, planned once, logged on their row | **Reused** | Four new events: `support_received`, `support_reply`, `support_needs_info`, `support_resolved` (category "Help & Support", can't be unsubscribed) |
| Resend webhook (`convex/http.ts`) and inbound mail (`convex/salesInbound.ts`) | Svix-signed webhooks; inbound mail for Sales | **Reused, repaired** | Inbound mail is offered to support first (`lib/support/inbound.ts`). **Bug fixed:** an `email.received` event redelivered by Resend used to be fetched and processed again. It is now deduplicated on its `svix-id` (`salesInbound.firstNotice`) |
| Email provider (`lib/email/provider.ts`) | Allowed header list | Extended | `Auto-Submitted` is allowed, so automatic answers aren't answered by auto-responders |
| Signed file routes (`signedFileRoute`) | Signed, expiring links for private files | **Reused** | `/support-files/<id>` |
| Rate limits (`allow`), uploads (`freshUpload`) | Shared helpers | Reused | Per-member and per-company limits on requests, messages and uploads |
| Data export and company deletion (`lib/trust/`) | Every company table is accounted for | Extended | Requests, messages, attachments and drafts are exported (without reply keys or storage ids) and deleted. Staff notes and the support audit are never exported. The audit is kept |
| Staff texting (`platformSms.queueNoticeIn`) | Internal alerts to staff phones | Reused | Blocking or urgent requests text support staff with a confirmed alert phone |
| `/app/help` (tutorial directory) | Migration and setup videos | **Extended** | It is now Help & Support's full page. Setup guides is one of its four tabs |
| `src/components/app/support/` | The support-session banner in the app | Untouched | Help & Support lives in `src/components/app/help/` |
| Ask Selestial (operations chat) | The header chat about the company's own work | **Unchanged** | It is not support. "Get answers" is the support entry |
| Help requests, support conversations, a staff queue, support email, attachments | Did not exist | **Built** | See below |

## Decisions (confirmed with the owner)

- **Entry names:** Get answers · Report a problem · Setup guides · My requests.
- **Who sees what:** everyone sees their own requests. The **Owner** sees all of the company's. A
  **Manager** sees all except billing and account-access requests that someone else opened. **Office**
  sees only their own (`canSee` in `lib/support/requestCatalog.ts`).
- **Who can open requests:** companies on a paid plan (Operate, Expand, Recruiter), and also companies
  **locked for non-payment** and companies whose plan was **cancelled**, because that is when people most
  need help. A company that never had a plan sees Setup guides and the support email address.
- **Email in:** a new `help@<reply domain>` goes to a staff-only inbox. It sends one generic automatic
  answer per sender per day and never reveals request history. `support@selestial.io` stays a human
  mailbox and is not wired to the app.
- **Staff alerts:** a new request is emailed at once. Everything else (customer replies, reopens, email to
  help@) is grouped every five minutes. A blocking or urgent request is also texted to support staff with
  a confirmed alert phone.
- **Attachments:** a strict list of types, 10 MB each, 5 per message, checked by their first bytes, no
  malware scanner (each file says "Not scanned"), short-lived signed links, deleted 180 days after the
  request is resolved.
- **Staff access:** the admin and support roles. Anyone else is told "Not found".
- **Customer email** carries the staff reply text, never diagnostics or internal notes.
- **No response-time promises** appear anywhere until they are configured and staffed.

## Data (`convex/lib/support/requestSchema.ts`)

| Table | Holds | Company can read |
|---|---|---|
| `supportRequests` | Subject, description, area, category, blocking, internal state, priority, assignee, source, the context the person chose to send, checked references, linked incident, reply key, timestamps, resolution | Through `customerView` only: no priority, assignee or internal state |
| `supportMessages` | The conversation. The author is one of `customer`, `staff`, `assistant` or `system`, plus member or staff, channel and files | Yes. Staff appear as "Selestial Support · First name" |
| `supportNotes` | Staff-only notes | **Never.** A guard test fails the build if any other file reads it |
| `supportAttachments` | File metadata, check state, `not_scanned`, delete-after date | Yes, through signed links |
| `supportAudit` | Every change, with the actor: member, staff or system | No |
| `supportDrafts` | An unsent report, per person | Their own |
| `supportInbox` | help@ mail and replies that couldn't be matched safely | **Never** (staff only, guarded) |
| `supportAlerts` | Staff alert queue | No |

**Internal state and what the company sees.** Internally a request moves through new, triaged,
investigating, waiting for the customer, waiting for engineering, waiting for a provider, and resolved.
The company sees four statuses:

| Internal state | Shown to the company as |
|---|---|
| New, triaged | **Received** |
| Investigating, waiting for engineering, waiting for a provider | **Investigating** |
| Waiting for the customer | **Waiting on you** |
| Resolved | **Resolved** |

A person can reopen a resolved request for 30 days by replying to it. After that they start a new request.
A request is resolved by a staff member, who must write what fixed it, or by the requester or the Owner
pressing "This solved it". It is never resolved because nobody replied.

## Authorization

- Every company function uses the shared builders (`companyQuery` and `companyMutation`, with
  `whileLocked: true`), so membership and role come from the session, never from the browser.
- A request ID from the browser is checked with `visibleRequest` against the viewer's company and role.
- References a person attaches (jobs, customers, invoices, incidents and so on) are kept only if each one
  belongs to the company.
- Support sessions can **read** Help & Support as their preview role. They **cannot write**: a request is
  the company's own words.
- Staff functions use `staffQuery` and `staffMutation`, plus `requireDesk`, which requires the
  `support.requests` capability. Every staff change is audited with the staff member as the actor.
- Opening a request in the staff queue loads the company's plan and billing standing, the requester,
  linked and open incidents, earlier requests, and support sessions. It does **not** load customers,
  messages or records. Seeing those takes a support session with its own reason.

## Email

- **Outbound customer email is off unless `SUPPORT_EMAILS=on`.** Development and test deployments send
  nothing to customers, and the app says "Replies appear in My requests" without promising email. When
  it is on, the requester (and only the requester) gets four emails:
  - the request was received;
  - a staff reply, with its text;
  - "we need something from you";
  - the request was resolved.
- **Reply routing.** Each request has a random 32-character key. Its email goes out with
  `Reply-To: s-<key>@<SUPPORT_REPLY_DOMAIN or SALES_REPLY_DOMAIN>`. A reply is matched by that address,
  never by its subject.
- **A reply joins the conversation only when all of these hold:**
  - the sender is an active member of the company;
  - Resend's sender checks didn't fail;
  - the mail isn't automatic (Auto-Submitted, bulk, list or bounce);
  - it isn't a duplicate by provider ID;
  - the company isn't being deleted;
  - the request is within the reopen window.

  Anything else is held in the staff inbox, with the request linked, and the sender is told nothing.
  Staff can keep it as a staff-only note. Email possession never changes an account.
- **Webhooks** are Resend's Svix-signed webhooks (`RESEND_WEBHOOK_SECRET`). The signature check was
  already in place and is covered by the Svix test vector.
- **Staff alert emails** name the reference, company, area and priority. They never include what the
  customer wrote. They are not gated by `SUPPORT_EMAILS`, because they go to Selestial staff.

## Attachments (`convex/lib/support/attachments.ts`)

1. The browser checks the type and size.
2. The file is uploaded to private Convex storage.
3. The server checks the declared type and size again, then reads the first 64 bytes:
   - PNG, JPEG, WebP and PDF must have their magic bytes;
   - text and CSV must have no NUL bytes and must not start like HTML, SVG or XML.
4. Only `ready` files can be sent.

Links are signed (`ACTION_LINK_SECRET`) and expire after 15 minutes. Images open inline under a sandbox
CSP and `nosniff`. Everything else downloads. Files are never given to the assistant.

A daily sweep deletes:
- files 180 days after their request was resolved;
- uploads that were never sent, after 24 hours;
- drafts untouched for 60 days.

## Screens

**Company side** (`src/components/app/help/`):

- **Sidebar.** "Help & Support" sits above Settings and shows a count of replies not yet read and
  requests waiting on the person. A plain click opens the panel; a new-tab click opens the full page.
- **Panel.** It keeps the page underneath, like Ask Selestial, and is full screen on a phone. Only one of
  the two panels is open at a time. Escape closes it and focus returns to the sidebar.
- **`/app/help`.** The same four entries as tabs, chosen with `?tab=answers|report|guides|requests`.
  `&area=` preselects the area on the report form.
- **`/app/help/requests/[id]`.** One request, with "About this request" showing exactly what was sent
  with it.
- **Report form:**
  - area, a one-line summary, what happened, "This stops my work", and attachments;
  - a "Sent with your request" preview (page path without query, browser and OS in words, window size,
    time zone, app version), where every item can be removed;
  - typing is saved as a server draft;
  - a client key makes a double send one request;
  - after sending, it shows the reference and what happens next.
- **Get answers.** It searches the published guides and offers "Talk to our team". Nothing is
  generated.
- **Locked account screen.** It has its own Help & Support section, so a locked company can still report
  a problem and read replies.
- **"Need help?"** links appear on texting setup, Plan & usage, Connected apps (email connections),
  migration and agent activation. Each opens the panel with the area chosen.

**Staff side:**

- **`/staff/support`.** Views: open, unassigned, mine, urgent, waiting on customer, shared incident,
  recently resolved, all, and Email (help@ and held replies). It also has filters by area and priority,
  and search by reference or company.
- **`/staff/support/[id]`.** The conversation with staff full names, a reply that can ask for
  information, staff-only notes and the full history. Actions: change state, resolve with a summary,
  reopen, priority, owner, category, area and linked incident. Also the account context, what was sent
  with the request, and "Open workspace (view only)" for a support session tied to the request.

## Limits (`LIMITS` and `ATTACHMENT_LIMITS`)

| Limit | Value |
|---|---|
| Requests per member | 10 per hour |
| Requests per company | 60 per day |
| Messages per member | 30 per 10 minutes |
| Uploads per member | 40 per hour |
| Subject | 140 characters |
| Description and message | 6,000 characters |
| Resolution summary | 2,000 characters |

Help & Support uses no operational credits and works while the account is locked.

## Configuration

| Name | Where | What |
|---|---|---|
| `SUPPORT_EMAILS` | Convex | `on` sends customer support email and the help@ automatic answer. Anything else sends none. Off by default |
| `SUPPORT_REPLY_DOMAIN` | Convex | Domain for `s-<key>@` reply addresses and `help@`. Falls back to `SALES_REPLY_DOMAIN`. The domain must receive mail through Resend (MX records) |
| `SALES_REPLY_DOMAIN` | Convex | Existing. The fallback above |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_PROVIDER` | Convex | Existing. Sending, and verifying the `email.received` webhook |
| `ACTION_LINK_SECRET`, `CONVEX_SITE_URL` | Convex | Existing. Signing and serving `/support-files/` links |
| `ADMIN_ORIGIN` / `APP_ORIGIN` | Convex | Existing. The "Open Support" link in staff alerts |
| `NEXT_PUBLIC_VERCEL_GIT_COMMIT_SHA` | Next.js | Optional. Shown as "App version" in the report preview when Vercel exposes it |

**Before switching `SUPPORT_EMAILS=on` in production:**
1. Make sure the reply domain's MX points at Resend.
2. Make sure the Resend webhook subscribes to `email.received`.
3. Send a test request from a staff-owned company and reply to its email.

None of this has been done. Nothing has been deployed or activated.

## Routes and functions

| Kind | Name |
|---|---|
| Pages | `/app/help` (tabs `answers`, `report`, `guides`, `requests`, `health`), `/app/help/requests/[id]`, `/staff/support`, `/staff/support/[id]`, `/staff/tutorials` (Help library editor) |
| HTTP | `GET /support-files/<id>?exp=&sig=` (signed). Inbound mail arrives on the existing Resend webhook |
| Company functions | `supportRequests.*`: `overview`, `list`, `get`, `create`, `reply`, `confirmResolved`, `markSeen`, `draft`, `saveDraft`, `discardDraft`, `uploadUrl`, `addAttachment`, `attachmentStates`, `removeAttachment`, `fromIssue` |
| Company functions (Phase 2) | `supportHealth.overview` (Owner, Managers), `supportHealth.forArea` (everyone; rows only for Owner and Managers), `supportHealth.checkAgain` (Owner, Managers; billing and other apps Owner only). `supportRequests.create` takes `includeStatus` |
| Staff functions | `supportDesk.*`: `queue`, `counts`, `request` (now with `snapshot` and `health`), `reply`, `note`, `setState`, `resolve`, `reopen`, `assign`, `setPriority`, `classify`, `linkIncident`, `inbox`, `handleInbox`, `attachment` |
| Staff functions (Phase 2) | `tutorials.saveGuideDraft`, `discardGuideDraft`, `publishGuideDraft`, `confirmGuideReviewed`, `useReleaseWords` (capability `guides.edit`). `tutorials.staffList` returns each guide's `library` state |
| Background | `supportMail.sendStaffAlerts` (at once for new or urgent, plus a cron every 5 minutes), `supportMail.helpAnswer`, `supportMail.sweep` (daily) |

## Tests

`convex/supportRequests.test.ts` covers:
- who may open requests;
- idempotent sends;
- context trimming;
- the visibility rules by role;
- cross-company access;
- the staff flow, with notes never reaching the company or email;
- email off by default;
- the reopen window;
- reviewers being refused;
- reply matching by address;
- help@ answering once;
- webhook redelivery;
- issue-card dedupe;
- attachment byte checks;
- the Svix test vector.

`convex/supportHealth.test.ts` (Phase 2) covers:
- the Owner and Managers see account health, Office and other companies don't;
- missing or old information said plainly (nothing connected is "not set up", never "working"; an inbox
  never read has no confirmation time and is flagged);
- a Manager sees billing without its details, and only the Owner checks billing again;
- "Check again" shows it is checking, then says no answer came if none did, and is rate limited;
- texting in review can't be checked on demand;
- a request carries its area's status unless the person takes it off; areas with none carry none;
- Office's status goes to staff only; a Manager's billing report leaves the details out;
- staff see the status at filing and now, with no message contents;
- issue-card requests get the issue's area.

`convex/tutorials.test.ts` adds the help library: the eleven guides and their links, the draft and
publish flow, the confirmation, the reviewer refusal, going back to the release's words, no videos, and
the review-due rule.

`convex/guard.test.ts` fails if anything but the staff desk, mail, inbound, export and deletion files reads
`supportNotes` or `supportInbox`. `src/lib/app/navigation.test.ts` covers the sidebar entry and the
pages.

## Phase 2: account health, request status and the help library

### Decisions (confirmed with the owner)

- **Diagnostics source:** what Selestial already recorded, plus a rate-limited **Check again** that runs
  the same check Selestial schedules on its own, once.
- **Who sees account health:** the Owner and Managers. Office can still report problems; the status of
  the area goes to Selestial's team only, and Office is told so without the details.
- **Where:** a short block at the top of Help & Support's home, and an **Account health** tab in
  `/app/help`.
- **Staff view:** the status captured when the request was sent, plus current health for that company
  only: states and times, no customer records or message contents.
- **Guides:** written from this release's screens and published on merge. Staff edit their words in the
  staff console without a release.

### Account health (`convex/lib/support/health.ts`, `convex/supportHealth.ts`)

Seven parts, each read only from what Selestial already stored:

| Part | Read from | Old after | Check again runs |
|---|---|---|---|
| Email connection | `mailboxConnections` | 2 hours | `recruiterInbox.sync` for each connected or failing inbox |
| Phone and texting | `textingRequests` | 36 hours (active) | `texting.checkActive` for an active or paused number. Not while a registration is in review: Selestial already checks those every 30 minutes |
| Other connected apps | Google, QuickBooks, Jobber and Housecall Pro connectors, Quo | 2 days | Owner only: `quickbooks.check`, `quo.check`. Google and connectors are checked when used |
| Importing records | `migrations`, `migrationRuns` | — | The import's own re-check (`migration.check`), in Selestial |
| Plan and billing | the company and its billing account | 1 day | Owner only: `billing.syncCompany`, and `billingLock.recheck` when locked |
| Agents | activations, failed or blocked tasks, paused agents | — | Nothing |
| Setup | `companySetups` | — | Nothing |

Each part has a tone (working, in progress, needs a look, needs action, not set up), a one-line summary,
details, open issues from the incident cards, when it was last confirmed, whether that is older than
usual, a link to fix it, and its help guide.

**Check again** only schedules existing internal work: it can't do anything a scheduled check wouldn't.
Limits: 3 per part per 15 minutes and 12 per company per hour. The row says "Checking now…" for up to 3
minutes after a check is asked (`supportChecks.requestedAt` against the row's own time). After that, if
nothing newer was written, it says no answer came yet and keeps showing what was last recorded. It never
says a check succeeded without a newer record.

Managers never see billing amounts or credit balances. Office never sees health.

### Status on a request

`supportRequests.create` and `fromIssue` store a snapshot of the parts for the request's area (`AREA_HEALTH`) at
Owner detail, in `supportRequests.diagnostics`. The report form shows it under "Sent with your request",
with a remove button (`includeStatus: false`). Office sees only which parts go.

Reading it back (`snapshotFor`): the Owner sees it in full; a Manager sees it with billing details
replaced; Office never sees it. Staff see it in the desk beside current health (`accountHealth`, staff
detail).

### Related records

The panel's report form adds the record the person was looking at (a client, visit, invoice or
applicant) with a generic label such as "The client you were viewing" (`referenceFromPage`). It can be
removed. On the request page, references link to the record (`referenceHref`). Membership is still
checked when the request is created.

### Help library (`convex/lib/tutorials/library.ts`)

Eleven written guides:
- Activate your first agent
- Share your recruiting application link
- Set hiring requirements
- Connect email
- Understand agent controls
- Import records
- Configure services and pricing
- Set up phone messaging
- Understand credits and communication charges
- Manage your subscription
- Resolve common connection problems

Each guide has:
- a title and an audience (Owner, Managers, Office);
- its Help & Support area and steps;
- what can go wrong and how to fix it;
- related links (a workspace page, or another guide, shown only once that guide is published);
- its last-reviewed date and state.

Every button and label quoted was checked against the text the screens render in this release. No guide has a video or screenshot.
`interfaceVerifiedOn` stays empty because nobody followed the steps in a live account.

The guides live in the existing tutorial system:
- They show in the Setup guides tab under **Help guides**.
- The account-health rows link them.
- "Need help?" offers the guide for its area before Report a problem.
- A guide's **Ask our team** opens a report in its area.

**Staff editing:** staff with the `guides.edit` capability (admin and support) can edit a guide in the
staff Tutorials console. The words are stored in `tutorialContent`:
- An edit is a draft that companies don't see.
- Publishing a draft needs a confirmation that every step was checked against the product today. It
  records who published it and when, and moves the review date.
- **Confirm reviewed today** moves the review date without changing words.
- **Use the release's words** undoes the edits.
- If a release rewrites a guide (`contentVersion`), older staff edits are set aside, not mixed in.

**Outdated guides:** a guide last reviewed more than 180 days ago still shows, marked "due for review". It
can't be published again until someone confirms it. Phase 3's assistant is to rely only on published guides
that aren't due (`trustworthy` in `lib/tutorials/content.ts`).

### Limits of Phase 2

- No provider is polled from a page view. Health is only as fresh as Selestial's own checks and the last
  Check again.
- Google tools, Jobber and Housecall Pro connectors, agents and setup have no Check again.
- No guide has been followed in a live account. They carry no video or screenshot.
- Managers on the locked-account screen don't see account health there (the Owner does).

## Later phases (not built)

- **Phase 3:** the support assistant behind "Get answers":
  - Sonnet 5.5, paid by Selestial and not customer credits, with its cost tracked separately;
  - caps of 20 per hour per member, 150 per day per company, and a platform monthly cap from an
    environment variable;
  - grounded in the guides and in Phase 2 diagnostics, through narrowly scoped and authorized tools;
  - facts kept separate from hypotheses, and resistant to injection;
  - escalation hands its investigation to a request (stage `assistant` to `team`) without creating a
    duplicate;
  - "Talk to our team" always available.
- **Phase 4:**
  - an allowlist of safe fixes, with no duplicate external effects and every one audited;
  - support sessions started from a request;
  - proactive issues grouped into shared incidents;
  - support metrics (first reply, resolution and reopen rates).
