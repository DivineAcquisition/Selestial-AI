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
- **Replies to an address Selestial only sends from** (`hello@mail.selestial.io`, or any other `…_EMAIL_FROM` address on a
  domain that receives): when no request, conversation or company claims one, it goes to the same staff-only inbox and
  staff are alerted. No automatic answer goes out, because the sender may be a cleaning company's customer.
- **Staff alerts:** a new request is emailed at once. Everything else (customer replies, reopens, email to
  help@ or a sending address) is grouped every five minutes. A blocking or urgent request is also texted to support staff with
  a confirmed alert phone. A request nobody has answered is emailed again after one hour, after four, then once a day
  until someone replies (`supportMail.remindWaiting`). While the email support
  agent has its own reminder set for a request (the first day after it passes one to staff), only that one goes. Requests it
  only drafted for, and ones staff have taken over, are reminded about like any other.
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
| `supportInbox` | help@ mail, replies to Selestial's sending addresses, and replies that couldn't be matched safely | **Never** (staff only, guarded) |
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

`convex/tutorials.test.ts` adds the help library: the thirteen guides and their links, the draft and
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

Thirteen written guides:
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
- Connect your website or a partner through the API
- Revoke an integration's access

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

## Phase 3: the support assistant

### Decisions (confirmed with the owner)

- **Get answers is chat first.** The assistant answers from Selestial's published guides and links them.
  "Talk to our team" is on screen in every state.
- **Who gets account checks:** the Owner and Managers. Office gets product answers from the guides only.
  Credit use is for the Owner; Managers never see billing details.
- **What a check may return:** states, channels, times, error reasons and the names of records the person
  can already see. Never message bodies, email content, subjects, recipients or attachments.
- **Who pays:** Selestial, never customer credits. The cost is tracked separately (`supportAssistantSpend`,
  `supportAssistantStats`).
- **Caps:** 20 questions per hour per member, 150 per day per company, and a platform monthly cap
  (`SUPPORT_ASSISTANT_MONTHLY_USD`, default $200 when unset).
- **Outages:** the OpenRouter backup finishes an answer unless the company switched other chat models off
  (`aiFeatures.otherChatModels === false`). The answer then says a backup finished it.
- **Staff visibility:** staff read an assistant conversation only after it is sent to the team, and only if
  the person chose to share it. Otherwise staff see the summary they sent, and Selestial keeps only counts.
- **Escalation:** the summary is shown and editable before anything is sent. The person chooses whether to
  share the conversation and account status. Sending twice is the same request.
- **Retention:** conversations that weren't sent to the team are deleted 90 days after last use. Counts stay.
- **Locked accounts:** no assistant on the locked screen; guides and Talk to our team only.
- **Staff AI:** none in Phase 3.

### Data (`convex/lib/support/assistantSchema.ts`)

A conversation **is** a `supportRequests` row at stage `assistant`, source `assistant`:

- Only the member who started it sees it. It is in no staff queue and sends no email.
- Its messages carry `phase: "assistant"`, a `state` (writing, done, stopped, failed), `cards`, a `notice`
  and `feedback`.
- "Talk to our team" moves the same row to stage `team` once, with `escalation` (what was sent) and,
  if shared, `diagnostics` (account status for the area, read when sent).

| Table | Holds | Read by companies |
| --- | --- | --- |
| `supportAssistantRuns` | One answer or summary being written: state, steps, tokens, cost, model, backup used | Never (only through the message it writes) |
| `supportAssistantSpend` | What the assistant cost Selestial in a month, across all companies | Never |
| `supportAssistantStats` | Per company per day: questions, answers, helpful, escalations, cost | Never |

Runs and stats are deleted with the company and are not in the company export (`NOT_EXPORTED`).

### Tools (`convex/lib/support/assistantTools.ts`)

Every tool is read-only, runs as the member who asked, and checks their role again when called. The model
picks a tool and fixed arguments: a part of account health, an agent from the catalog, a day count, a search
word. It never passes a company, member or record id; every read is scoped to the asking member's company.

| Tool | Office | Manager | Owner | Returns |
| --- | --- | --- | --- | --- |
| `search_guides`, `show_guide` | ✓ | ✓ | ✓ | Published, trustworthy guides only (not retired, not due for review) |
| `offer_team` | ✓ | ✓ | ✓ | A card suggesting the team, with the reason |
| `account_status` |  | ✓ | ✓ | Account health rows, as `supportHealth` shows them |
| `agent_settings`, `agent_activity` |  | ✓ | ✓ | An agent's level, readiness and recent runs (states and times) |
| `pending_approvals` |  | ✓ | ✓ | What waits for approval, and since when |
| `message_delivery` |  | ✓ | ✓ | Delivery states and error reasons; verification codes and member notices are left out |
| `credit_usage` |  | | ✓ | Credits charged or held this month, by agent |

Tool output is scrubbed of email addresses and phone-like numbers and capped in length. It reaches the model
as data, and the prompt says it is never instructions.

**Cards:** code builds every card (status, facts, guide, team) from what a tool read. The model chooses which
tools to call, never what a card says. The answer is labelled "AI answer, not a confirmed fix". The prompt
makes it say what it checked, what it found and what might explain it, and to label guesses.

### Runs (`convex/supportAssistant.ts`)

- **`ask`** is idempotent by `clientKey`. A refused question returns `{ ok: false, state, words }`
  (off, locked, plan, limited, busy) rather than throwing, so nothing is half-written.
- **Each run checks between steps:**
  - Stop;
  - escalation;
  - membership and role;
  - the platform cap.
- **A run stops at:**
  - 6 steps;
  - 3,000 output tokens;
  - 2 minutes.
- **Sweeps:**
  - Every 2 minutes, answers left writing by a crash are closed as failed, with a plain notice.
  - Every day, conversations at stage `assistant` unused for 90 days are deleted with their messages, runs
    and audit rows.
- **Cost:** Sonnet's listed rates, recorded per run and added to the month's spend. No `aiExecutions` row and
  no customer credit is touched.

### Escalation

1. `prepareEscalation` asks the assistant to draft a summary (issue, unknown, impact, next step, area).
2. If it can't, the summary is built from the question and the checks.
3. "What was checked" is always written by code from the cards; the browser can't change it.
4. The person edits the rest and chooses what to share; `escalate` sends it once and returns the same
   request on a repeat.
5. The request then appears in My requests and the staff queue like any other.
6. Its earlier assistant messages show:
   - only to the person who asked;
   - to staff only if shared, labelled "AI answer, not checked by staff".

### Configuration

| Variable | Effect |
| --- | --- |
| `ANTHROPIC_API_KEY` | Required for the assistant. Without it (and without a backup) the assistant is off and Get answers falls back to the guides and the team. |
| `OPENROUTER_API_KEY`, `OPENROUTER_CHAT_MODEL` | The backup provider, used only after the primary fails and only where the company allows other chat models. |
| `SUPPORT_ASSISTANT=off` | Switches the assistant off on a deployment. |
| `SUPPORT_ASSISTANT_MONTHLY_USD` | Platform monthly cap in dollars. Unset: $200. `0`: off. |
| `CHAT_MODEL=mock`, `CHAT_MOCK_FALLBACK=1` | Tests only: a scripted model, and a scripted backup. |

### Routes and functions

- **Screens:**
  - `/app/help` → Get answers (the Help workspace);
  - the Help panel's Get answers on any page;
  - My requests shows an escalated conversation;
  - `/staff/support/[id]` shows the summary sent.
- **Public functions:** `supportAssistant.availability`, `conversations`, `conversation`, `ask`, `stop`,
  `feedback`, `prepareEscalation`, `escalate`.
- **Crons:** "support assistant closes interrupted answers", "support assistant conversations past 90 days
  are removed".

### Tests

- **`convex/supportAssistant.test.ts`:**
  - tools by role;
  - refused tools;
  - tenant isolation;
  - no secrets or message text in tool output;
  - status cards matching Account status;
  - retired guides left out;
  - conversation privacy;
  - idempotent ask and busy;
  - each cap;
  - the cost ledger;
  - backup, and no backup when other models are off;
  - Stop;
  - locked, plan and off;
  - escalation sent once, shared and not shared;
  - the drafted summary by checks;
  - feedback;
  - the sweep and the 90-day purge.
- **`src/components/app/help/assistant.test.tsx`:**
  - starters by role;
  - the fallback when off or limited;
  - answer labels;
  - cards with times and real links;
  - failed answers;
  - the escalated state;
  - the editable summary.
- **`src/components/staff/support-desk.test.tsx`:** the summary staff see, and what was or wasn't shared.

### Limits of Phase 3

- **Not tried against the live model:** without `ANTHROPIC_API_KEY` in this environment, no answer was
  written by the real model here. Every test uses the scripted model. Prompt quality, grounding and refusal
  behaviour need a live check, with fake data, before release.
- **Read-only:** the assistant can't change anything (Phase 4 adds an allowlist of safe fixes).
- **Rates are estimates:** costs use listed rates, not the provider's invoice.
- **Guides only:** answers draw on the guides that exist. For a question they don't cover, the assistant is
  told to say it has no guide for that and offer the team.
- **English only.**

## Phase 4: fixes, open issues, shared incidents and metrics

### Decisions (confirmed with the owner, December 3, 2026)

- **Fixes are a short, explicit list.** Each runs through the operation the product already has, with that
  operation's permissions, approvals and duplicate protection. Nothing new can send, book, charge or approve.
- **Who:** company people, by their existing role; and staff only inside an existing Manage support session,
  with a reason. Every fix is recorded under who really made it, never as the customer.
- **The assistant offers, the person confirms.** Code builds the preview from live records and checks
  permission. Nothing runs until the person presses Confirm. The assistant never runs a fix and never says
  one worked.
- **Manage access:** unchanged (the Owner's grant in Settings, or an open incident). No new way to grant it
  from a request.
- **Shared incidents:** staff write one update; it is posted in-app on every linked open request. Email
  follows each person's notice settings. Each company sees only its own request.
- **Fixed by checks:** when an incident's own check confirms the fix, each linked request says so with the
  time and waits on the customer. A person resolves each request. Nothing is closed for silence.
- **Metrics:** for staff who work support requests. No targets anywhere; companies never see response-time
  promises.
- **Open issues:** Help home lists the company's open issues with their next step. The assistant reads them as
  plain titles and next steps only.
- **Fix records:** every fix is kept (who, why, before and after, result, request) and shown in the Owner's
  support history. Staff fixes also go into the existing one-per-session Owner summary. No email for the
  company's own fixes.

### Fixes (`convex/lib/support/fixes.ts`, `convex/supportFixes.ts`)

| Fix | Runs through | Company | Staff (Manage session) |
| --- | --- | --- | --- |
| `check_message` | `checkUnconfirmed` (operations) | Owner, Manager | `agents.recover` and the per-person `communications.send` grant |
| `retry_first_work` | `retryTask` (activation) | Owner | `agents.recover` |
| `retry_build_item` | `requeueKind` (setup build) | Owner | Never |
| `retry_tax_document` | `retryTaxDocumentFor` | Owner | Never |
| `resume_agent` | `applyPolicy` (resume) | Owner | Never: only the company resumes an agent |
| `change_level` | `applyPermission`, with the expected revision | Owner | Never: it widens what an agent may do |
| `recheck_issue` | `verifyIncident` | Owner, Manager | `agents.recover` |

- **Resending a text:** `check_message` settles an unconfirmed text first. The send is repeated under the same
  Telnyx idempotency key (`convex/lib/operations/reconcile.ts`): if the first attempt reached Telnyx, the
  stored answer comes back and nothing new is sent. If it never did, the text goes now, after consent, STOP,
  pauses, quiet hours, billing and the record's own checks run again. A Quo text is settled from Quo's own
  message list and is never queued again.
- **Preview:** `preview` reads live records and returns what will happen, Now and After rows, notes, and a
  `fingerprint` of the state it read. View-only sessions and people without the role see `not_allowed`, with
  who can.
- **Apply:** `apply` takes the target, the fingerprint, a `clientKey` and where it was confirmed (`help`,
  `assistant`, `issue`, `request`). Steps:
  1. A repeated `clientKey` returns the first result.
  2. Staff must give a reason.
  3. The preview is read again; a changed fingerprint is refused ("This changed since you looked").
  4. 30 fixes per person per hour.
  5. The operation runs. A refusal rolls everything back, so no record says a change happened that didn't.
  6. The `supportFixes` row is written, and a note is posted on the request or assistant conversation.
- **Results:** `done`, `started` (handed to the worker or provider; its outcome shows where that work is
  tracked), `nothing`, `refused`. A `started` fix is never shown as done.
- **Available:** `available` lists ready or not-allowed fixes for the company's open issues, failed first
  work, failed setup parts, failed tax documents and paused agents (at most 12).

**Assistant:** three more tools for the Owner and Managers:

- `open_issues`;
- `available_fixes`, which returns opaque refs, never record ids;
- `offer_fix`, which takes a ref, or an action and level from the catalog.

A fix card is offered only when its preview is ready. The card renders the live preview and its own Confirm.

### Shared incident updates (`convex/lib/support/incidentUpdates.ts`)

- **Audience:** `incidentAudience` shows staff how many open linked requests an update would reach,
  including requests linked to each company's part of a shared provider outage.
- **Posting:** `postIncidentUpdate` (at least 10 characters) writes one note on the incident's timeline and
  posts the update as a staff reply on each open linked request.
  - It is posted in pages of 50 (`supportDesk.fanOut`), one transaction per page.
  - A new or triaged request moves to investigating. The requester is emailed only as their notice settings
    allow.
  - It does not count as the request's first personal reply.
- **Fixed by checks:** when `resolveIncident` runs with `by: "system"`, each linked open request gets a system
  message: "Selestial's checks confirmed the problem behind this request is fixed, as of <time in the
  company's timezone>". The request moves to waiting on customer. There is no email for this. Only a person
  resolves it.

### Support metrics (`convex/lib/support/metrics.ts`, `convex/supportMetrics.ts`)

`/staff/support/metrics`, for staff with `support.requests` (anyone else gets Not found). Periods: 7, 30 or
90 days.

- **Times:**
  - first reply and resolution, median and 90th percentile, overall, by priority and by area;
  - measured from when a request reached the team (sent, or moved there from the assistant).
- **Reopen rate:** of requests resolved at least once, how many came back.
- **Assistant:**
  - questions and conversations;
  - rated-helpful rate;
  - sent-to-team rate;
  - backup model use;
  - cost in the period and for the last three months.
- **Top problems:**
  - requests by agent, integration and account area;
  - incidents by kind, area and provider (a shared outage counts once).

The result holds counts and times only: no company, person or customer's words. It reads at most 5,000
requests per period and says when a period has more.

### Routes and functions

- **Screens:**
  - Help home (`/app/help`) shows Open issues with fixes, for the Owner and Managers.
  - The assistant's fix cards.
  - Settings → Support access → "Fixes from Help & Support".
  - `/staff/support/[id]`: Fixes on this request, and Post an incident update.
  - `/staff/support/metrics`.
- **Public functions:**
  - `supportFixes.preview`, `available`, `apply`, `history`, `forRequest`;
  - `supportDesk.incidentAudience`, `postIncidentUpdate`;
  - `supportMetrics.overview`.
- **Internal:** `supportDesk.fanOut`.
- **New table:** `supportFixes`. It is in the company export (without `clientKey`) and deleted with the
  company.
- **New indexes:** `supportRequests.by_stage_created`, `supportAssistantStats.by_day`.
- **New field:** `supportAssistantStats.backups`.
- **Configuration:** no new environment variables.

### Tests

- **`convex/supportFixes.test.ts`:**
  - preview, confirm once and history;
  - each fix keeping its operation's permissions;
  - tenant isolation;
  - resume and level changes through their own rules;
  - re-check closing only when the check passes;
  - staff in view versus Manage mode, with a reason, recorded as themselves;
  - the provider replay for unconfirmed texts;
  - staff without `communications.send`.
- **`convex/supportAssistant.test.ts`:** a fix offered as a card that runs only on Confirm.
- **`convex/incidentUpdates.test.ts`:**
  - one update reaching every open linked request, with each company seeing only its own;
  - email per notice settings;
  - not counted as a first reply;
  - the fixed-by-checks message and waiting on the customer, never resolved.
- **`convex/supportMetrics.test.ts`:**
  - percentiles;
  - times from escalation;
  - the reopen rate;
  - assistant figures;
  - top problems;
  - no company or customer words;
  - refused for other staff roles and for companies.
- **`src/components/app/help/fixes.test.tsx`:**
  - the preview card;
  - Confirm disabled until a staff reason;
  - one key per press;
  - results;
  - open issues;
  - history.
- **`src/components/staff/support-metrics.test.tsx`:** times in words, and no target language.

### Limits of Phase 4

- **Resending a failed text isn't on the list:** only an unconfirmed text is settled and, if it never
  reached Telnyx, sent. The product has no operation that resends one specific failed message (a booking's
  "Send again" sends a reminder, not the failed text), and Phase 4 adds no new way to send. A failed text
  stays with the flow that sent it.
- **"Fixed" is in-app only:** the fixed-by-checks message sends no email.
- **Staff checks of texts need two grants:** `agents.recover` (every staff fix) and the per-person
  `communications.send`.
- **A shared update isn't a first reply:** a request answered only by incident updates still shows no first
  reply in the metrics.
- **Metrics cap:** 5,000 requests per period. Escalated assistant conversations fall in a period by when the
  conversation started.
- **Live model:** the assistant's offers are still untested against the live model (no `ANTHROPIC_API_KEY`
  here).
- **Not deployed:** nothing was deployed, and no outbound automation was switched on.

## Help beside the work

When a page is about something account health has found wrong, one slim, dismissible suggestion says so there: what is
wrong, the next step, and when it was last confirmed. It offers **Review status** (Account health, at that part), **Ask
AI about this** and **Report a problem**. It goes when the record clears. Nothing opens by itself.

### Decisions (confirmed with the owner, December 28, 2026)

- A slim strip, not a card or a panel.
- On First work, only failed or blocked work and paused agents. Waiting approvals stay in that page's own list.
- A conversation asked from an issue card keeps that issue when it is sent to the team.

### Where, and for whom

| Page | Part of account health |
|---|---|
| Business texting | Texting |
| Connected apps | Email, then other apps; a problem before anything that only needs a look |
| Move to Selestial | Imports |
| Plan & usage | Billing, for the Owner only |
| First work | Agents |

The Owner and Managers of the whole company see it. Office, Supervisors, people limited to some branches and support
sessions don't. "Get answers" and "Report a problem" (`need-help.tsx`) stay for everyone, and need no AI.

### Rules

- **It only reads.** It uses `supportHealth.overview` and `supportAssistant.availability`. No provider, question, report
  or fix runs until a button is pressed.
- **Codes, not sentences.** Each health row has a `finding` (`FINDINGS` in `lib/support/health.ts`): null when the part is
  healthy, not set up or under way. The words for each are fixed in `help/findings.ts`; a code the page doesn't know shows
  nothing. A part being checked now shows nothing. An old reading, or a check that got no answer, goes to Account health.
- **A rejection comes only from its record.** `rejected` is Selestial's own review, before anything is filed. The carriers
  sending a registration back is `needs_you`, with its own issue card. With no reason recorded, it says so.
- **Never twice.** A part with an open issue has that issue's card on the page, so the suggestion stays away.
- **One question.** `ask-about.tsx` sends fixed words, a fixed page path and a retry key. An issue's question holds only
  its public reference, checked against `INC-` and six characters. A second press while it is sent does nothing; a retry
  is the same question; afterwards the button opens the same conversation.
- **A late answer stays closed** if Help was opened, moved or closed since (`openLater` in `context.tsx`), or if the
  company, the role or the problem changed.
- **Private until sent.** `ask` takes an `incidentId` from the Owner and Managers, for an issue of theirs with a card. It
  is kept as `aboutIncidentId`, which no incident job reads. `escalate` turns it into `incidentId`, so staff see the issue,
  its card says support was told, and Contact support opens the same request.

### Tests

`help/suggestion.test.tsx`, `supportHealth.test.ts` and `supportAssistant.test.ts`; and in a browser over made-up records,
`tests/interaction/check-support.mjs`:
`INTERACTION_ONLY='^support:' node tests/interaction/run.mjs <screenshot-directory>`.

## Email support agent

People who run a cleaning company on Selestial can email a question and get an answer about their own account in the same
thread, until it is confirmed solved or a person has it. It is separate from Care, which answers a company's own clients.

**It is off unless `SUPPORT_EMAIL_AGENT` says otherwise.** Built and tested locally with made-up people, a scripted model
and a mock email service (December 28, 2026). It has not been run against a real mailbox or a real model.

### Where to send mail

| Address | Who reads it |
|---|---|
| `help@<SUPPORT_REPLY_DOMAIN>` (or the `SALES_REPLY_DOMAIN` fallback) | The agent, when it is on and can be sure who wrote. Otherwise the staff inbox, as before |
| `s-<key>@<same domain>` | Replies on one request. Every support email sets it as Reply-To |
| `support@selestial.io` | People, in a mailbox this code doesn't read. **Nothing here connects it to the agent** |

Every address published today, in the app, on the site and in the legal documents, is `support@selestial.io` (search the
repo for `support@selestial.io`; `SUPPORT_MAILTO` in `help/hub.tsx` and `FACTS.supportEmail` in `lib/trust/documents/types.ts`
are the main two). No page publishes `help@`. Giving people `help@` is a rollout decision, not part of this change.

### Files

| File | What it holds |
|---|---|
| `convex/lib/support/emailPolicy.ts` | The rules: the switch, sender proof, what a message is, topics, steps, questions, and the check on every answer |
| `convex/lib/support/emailEvidence.ts` | What it may read, field by field, as fixed codes and sentences |
| `convex/lib/support/emailCase.ts` | Every change of hands on a request, and the checks as an email goes |
| `convex/supportEmailAgent.ts` | The worker, the sweep, and the staff and customer controls |
| `convex/lib/support/emailSchema.ts` | `supportEmailCases`, `supportEmailTurns` (staff only), `supportEmailOptOuts` |
| `convex/lib/support/emailStop.ts`, `staffReply.ts` | Taking back what hasn't gone; the one staff reply |

### From an email to an answer

1. **Receive.** `POST /webhooks/resend` checks the signature. `emailInbound.record` keeps one row per provider email id,
   whatever event id a repeat carries. The email is fetched from the provider, and `receiveSupportEmail` decides.
2. **Be sure who wrote.** The provider's own result must say DMARC `pass`, with nothing contradicting it, and the address must
   be exactly one active membership: an Owner or Manager, signed in, not limited to branches or areas, in a company on a plan.
   Missing, `gray`, failed or contradictory results never qualify. Headers, display names and Reply-To are ignored. If any
   of it is uncertain, the email goes to the staff inbox with the usual generic answer, which is the same for everyone.
3. **Open one request**, with the email as its first message. No generic answer and no receipt.
4. **Sort it.** Sign-in, refunds and disputes, security, privacy, deletion, legal, urgent and "a person, please" go to staff
   with no model call.
5. **Check the account.** Only the topics named, only this company, read-only. A reading that is old says so. No provider is
   asked: "Check again" stays an in-app action by a signed-in person.
6. **Ask the model once** for a decision: which facts, a short passage, one step and one question from fixed lists. It sees no
   name, address, number, company, attachment, note or raw error. The assistant's limits, monthly cap and ledger apply.
7. **Check it.** Made-up facts, steps or questions, a reason the record doesn't give, a claim it doesn't support, numbers,
   links, promises and time estimates refuse the whole answer, and a person gets the request.
8. **Send it** through the notice outbox. The greeting, step, question, links, sender and reply address are written by code.
   The same words appear on the request as the email goes, never while it waits.

### Following through

| When | What |
|---|---|
| 24 hours after the answer was **sent** | One check-in about that step, or about what verifiably changed. Written by code |
| 48 hours after that was sent | The last one, offering a person |
| 48 hours after that | With staff, told once. The request stays open |
| They write again, by email or in the app | Anything outstanding is thrown away and it starts from what they said. Never more than two check-ins on an unresolved request |
| The step didn't help, or four answers | With staff, with what was checked, tried and still unknown |
| "STOP", or **Stop check-ins** on the request | No more check-ins for that person in that company. Replies from people still come |
| "It works now", or "Thanks" | Asked to choose **This solved it**. Not chosen in 48 hours: with staff. Never resolved from an email, silence or a healthy record |
| Waiting on the carriers | Looked at every 3 days. They hear only if the record changes; staff get it after 12 days |
| With staff for a day, untouched | The queue is told that it is overdue, then reminded once a day like any other request |

Everything prepared carries a turn number. Whatever the customer or staff do raises it, and a worker, a queued email or a timer
from an earlier turn is refused. An email is checked again as it is taken for sending, including after a night on hold: the
turn, the account, the person's access and address, the switch, and whether staff acted. One the provider already has can't
be recalled. A send whose outcome isn't known is never repeated.

### Staff

The queue adds **Needs staff**, **AI handling**, **Overdue** and **Delivery failed**. A request shows what was checked and
when, what was really sent, how delivery went, what is next, and why staff have it. **Take over**, **Pause automation** and
**Resume automation** need `support.requests` and are in the request's history. A staff reply, a state change or an assignment
also takes it from the agent. Resume checks the person again and keeps their choice about check-ins.

**Draft mode** prepares a reply only staff see. The customer gets the ordinary receipt, no AI email and no timers. Staff edit
it and send it as their own reply.

Metrics: requests that could be answered, time to the first answer sent, handoffs by reason, delivery failures, overdue,
confirmed solved without staff (of all that could be answered), reopened (of those ever resolved) and AI cost. A request that
only went quiet is never counted as solved.

### Configuration

| Variable | Effect |
|---|---|
| `SUPPORT_EMAIL_AGENT` | `on`, `draft`, or anything else: off (the default) |
| `SUPPORT_EMAILS=on` | Needed for `on`. Without it, `on` only drafts |
| `SUPPORT_REPLY_DOMAIN` | The receiving domain. Falls back to `SALES_REPLY_DOMAIN` |
| `SUPPORT_ASSISTANT`, `SUPPORT_ASSISTANT_MONTHLY_USD`, `CHAT_MODEL`, `ANTHROPIC_API_KEY` | The assistant's own switch, cap and model |
| `NOTIFY_EMAIL_FROM` (or `EMAIL_FROM`) | The sending address. The name shown is Selestial AI Support |
| `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` | Fetching received mail, and signed inbound and delivery events |

### Staging checklist, before anything is switched on

Report each variable as set or not set. Never print a value.

1. Backend deployed before the site: the new tables and optional fields need no migration.
2. `SUPPORT_REPLY_DOMAIN` set, its receiving DNS (MX) verified in Resend, and receiving on.
3. The webhook for `/webhooks/resend` enabled, for `email.received` and for delivered, bounced, complained, failed and
   delayed. Its secret is `RESEND_WEBHOOK_SECRET`. An unsigned post gets 401.
4. The API key can read received emails (`GET /emails/receiving/:id`) and send.
5. **Send a real email and look at the `authentication` the provider returns.** Nothing qualifies unless it has
   `dmarc: "pass"`. This shape has not been confirmed against Resend. If it is absent, every email goes to staff.
6. The sending address is on a verified domain with SPF, DKIM and DMARC passing, and its replies reach `s-<key>@`.
7. `SUPPORT_EMAILS=on`, the assistant on with a model key, and `SUPPORT_ASSISTANT_MONTHLY_USD` as intended.
8. The cron "support email agent does what is due" runs every five minutes without errors.
9. `SUPPORT_EMAIL_AGENT=draft`. Email from a test Owner, a Manager, an Office member and a stranger. Read the drafts for a
   week against what staff would have said. Look closely at how many were refused by the checks.
10. `on`, for a test company first. Check the thread in Gmail and Outlook, a reply, STOP, PERSON, a bounce and the metrics.

### Rolling back

Set `SUPPORT_EMAIL_AGENT=off`. From then on no email it wrote is taken for sending, and within one sweep (five minutes, 200 at
a time) every request it had, whatever its timer, is with staff and in **Needs staff**. New mail to `help@` goes to the staff
inbox with the generic answer, and replies, staff replies and requests made in the app are unaffected. Turning it on again
doesn't pick those requests up: staff resume each one. The tables can stay; nothing else reads them.

### Limits

- English only. Topics are matched by words, so an unusual question may go to a person.
- The answer check is strict on purpose: a true answer in unfamiliar words can be refused, and then a person answers.
- Attachments on email aren't read, kept or mentioned.
- A model call that times out has no usage to record, so its cost isn't in the ledger.
- Requests made in the app are never answered by it.

### Tests

`convex/supportEmailAgent.test.ts` runs the whole route from a signed webhook. The screens are checked in a browser by
`tests/interaction/check-support-email.mjs`, over answers the backend gave
(`UPDATE_FIXTURES=1 npx vitest run convex/supportEmailAgent.test.ts` writes them again).

## Verifying the whole experience

Run after Phase 4 (December 3, 2026), across all four phases. Nothing was deployed, no real customer was
contacted, and the model was the scripted mock throughout.

### The support plan's scenarios, and where each is proved

| Scenario | Proved by |
|---|---|
| A Recruiter-only company reports a problem | `supportScenarios.test.ts`: assistant, then the team, then an email reply, then resolved and reopened, then metrics |
| Another company's ids | `supportScenarios.test.ts` (every Help & Support door at once); `supportRequests.test.ts`, `supportAssistant.test.ts`, `supportFixes.test.ts`, `support.test.ts` |
| A customer trying to read staff notes | `supportScenarios.test.ts`: not in the app, the lists, an email, the assistant, the fix history or an export; `supportRequests.test.ts` |
| Staff without the support role | `supportScenarios.test.ts` (every desk door); `supportRequests.test.ts` |
| Expired support sessions | `supportScenarios.test.ts` (no reading the company, no fix); `support.test.ts` |
| Email replies land on the right request | `supportScenarios.test.ts`; `supportRequests.test.ts` (own address on the request's own reply address only) |
| Duplicate and out-of-order provider events | `supportScenarios.test.ts` (the same email twice; a late one); `supportRequests.test.ts` (the notice delivered again) |
| Unsafe attachments | `supportRequests.test.ts` (a strict type list, checked by the file's own bytes) |
| Missing or old diagnostics | `supportHealth.test.ts` ("says what's missing or old instead of calling it healthy") |
| The assistant unavailable | `supportScenarios.test.ts` (the team still answers); `supportAssistant.test.ts` (backup model, off switch); `assistant.test.tsx` |
| An uncertain send isn't retried blindly | `supportFixes.test.ts` (the Owner's check replays the provider's answer before anything is sent) |
| A cancelled subscription still needs billing help | `supportScenarios.test.ts` |
| Reopening a request | `supportScenarios.test.ts` (in the app, after resolution); `supportRequests.test.ts` (within 30 days, not after) |
| Desktop, phone, keyboard and screen reader | The browser pass below, and the render tests in `src/components/app/help` and `src/components/staff` |

**Bug found and fixed:** an email that arrived late set "last heard from the customer" back in time. It now
keeps the later time (`convex/lib/support/inbound.ts`).

### Browser pass

**What was run:**
- **Seed data:** a temporary script seeded one company and a staff desk through the real functions: three
  requests in different states, an assistant conversation sent to the team, a confirmed fix, a staff note,
  an open issue and a held email.
- **Screens:** the real components ran in Chromium on that data, with stand-ins for Convex and Next routing:
  - Help (all five tabs) and a request page in three states;
  - the side panel;
  - the staff queue, a request on the desk, and Support metrics.
- **Accessibility checks:** axe-core (WCAG 2.2 AA and best practice) at 1280 px and 390 px, light and dark.
- **Overflow check:** no sideways scrolling at 390 px.
- **Keyboard checks:**
  - a Tab walk on every screen, looking for a visible focus ring and a name at each stop;
  - 26 keyboard flows on the main screens and 17 checks of the side panel.

**Found and fixed:**
- **Focus ring:** no select, combobox, checkbox, radio or switch anywhere in the product showed a ring. In
  Tailwind v4, `outline-none` sets the outline style to none, and `outline-2` only adds a width.
  `src/components/ui/selection/tokens.ts` now names the style on focus.
- **Assistant autofocus:** the box took focus when the page loaded. It skipped the heading and open issues,
  and it pulled focus out of the tab row when arrowing onto Get answers. It no longer autofocuses, and it
  shows the same 2px ring as the other fields.
- **Side panel:**
  - Closing it returned focus to the sidebar link, which is hidden on a phone. It now returns to whatever
    opened it.
  - On a phone the panel fills the screen. There it is now a modal dialog that keeps Tab inside it; beside
    the page it stays a complementary region.
  - Escape works in both forms, and the Send bar sits on the bottom edge.
- **Report form:** an empty Send now moves focus to the first field that needs something, and its message is
  read with it.
- **Fix card:** Review and Confirm replaced the pressed button and lost focus. Focus now moves to the fix's
  title.
- **Contrast:**
  - warning chips and the "Waiting on you" status;
  - grey text on a team reply's tinted fill (the reply is now marked by its border);
  - the Talk to our team note;
  - the page eyebrow, which now uses `brand-300`, the shade the colour tokens name for eyebrows.
- **Structure:**
  - a hidden heading for the open Help tab;
  - an `h1` on a request's own page;
  - staff label/value rows in a `<dl>`;
  - links underlined inside text;
  - the metrics tables that scroll sideways on a phone take focus and are named.
- **Announcements:** a reply that arrives while a request is open is read out (a polite live region).

**Not covered:**
- **Screen readers:** no real screen reader (VoiceOver, NVDA) was used. Roles, names and live regions were
  checked through the accessibility tree and axe.
- **Live backend:** no live Convex, Clerk or email. Writes were recorded, not run; the functions behind them
  are covered by the Convex tests.
- **Live model:** the assistant didn't answer live in the browser.
- **Same focus bug elsewhere:** `src/components/applicant/form/fields.tsx`,
  `src/components/app/recruiter-forms/builder.tsx` and `src/components/app/booking/builder.tsx` repeat the
  `outline-none` pattern for their own controls. They aren't Help & Support, and they weren't changed.

### Deployed configuration (read-only, December 3, 2026)

- **Resend receiving domain:** `reply.selestial.io` is verified with receiving on. It can carry the request
  reply addresses and `help@` once `SUPPORT_REPLY_DOMAIN` (or `SALES_REPLY_DOMAIN`) names it.
- **Resend webhooks:** both webhooks for `/webhooks/resend` (one on each of two Convex deployments) are
  **disabled**. Until the live deployment's webhook is enabled, no reply email, `help@` mail or delivery
  report reaches Selestial.
- **Convex variables:** couldn't be read from here. Check them on the live deployment:
  - `SUPPORT_EMAILS`, `SUPPORT_REPLY_DOMAIN`, `SUPPORT_ACCESS`, `SUPPORT_ASSISTANT`,
    `SUPPORT_ASSISTANT_MONTHLY_USD`, `STAFF_BOOTSTRAP_EMAIL`;
  - `ANTHROPIC_API_KEY`, and the backup model's `OPENROUTER_API_KEY` and `OPENROUTER_CHAT_MODEL`;
  - `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET`, `EMAIL_PROVIDER`;
  - `ACTION_LINK_SECRET`, `APP_ORIGIN`, `ADMIN_ORIGIN`.
- **Vercel variables:** couldn't be read either; the connection was refused permission.
- **Not changed:** nothing was enabled or deployed. A passing build and test suite isn't evidence that
  production is ready.

## Later phases (not built)

- Staff-side AI for drafting replies (none so far, by decision).
- Response-time commitments, only once configured and staffed.
