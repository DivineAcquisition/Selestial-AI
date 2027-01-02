# HighLevel for cleaning companies (shared integration)

A cleaning company connects **its own** HighLevel (GoHighLevel / LeadConnector) sub-account so Selestial's agents
understand its texts, emails and call transcripts and move work forward, within the Owner's permission levels.

This is **not** Selestial's own GoHighLevel account (acquisition pipeline, demo bookings: `convex/lib/prospects/ghl.ts`,
`convex/demoBookings.ts`, `GHL_PRIVATE_INTEGRATION_TOKEN`, `GHL_LOCATION_ID`, `/webhooks/ghl`). The two share no table,
credential, route or environment variable, and must not start to.

Status: **phases 2 and 3 built (shared connection, reading, setup page), mocked tests only.** Phases 4 to 6 not built. Written December 3, 2026.

## The owner's decisions (December 3, 2026)

| Question | Decision |
|---|---|
| What agents may do | **Read, and execute within the Owner's permission levels** (Ask me first / Act and notify me / Act automatically). |
| Where owners work | **HighLevel stays their inbox.** Selestial shows findings, proposed and completed actions, with a link back to the HighLevel conversation. No second inbox. |
| Records in the first release | **The Owner picks in setup**: texts, emails and call transcripts with their contacts (always), plus opportunities and appointments (optional). |
| Agents | **All of them**: Sales, Dispatch, Customer Care, Quality, Retention, Recruiter. The Owner can switch each off. Recruiter only ever receives applicant and hiring communications. |
| History | **30 days, context only.** Imported history informs agents; it never creates tasks, cases or messages. January 2, 2027: an Owner can choose 90 days or a year instead, or read further back later. 30 days stays the default. |
| Contacts that match nobody | **A text goes to Sales as a new inquiry** (December 30, 2026; until then held for review). Everything else, and a contact matching several records, is held for review: the Owner links or dismisses, and the choice is remembered for that HighLevel contact. |
| A message sent from HighLevel (person or workflow) | **Agents pause in that conversation until handed back**, and anything queued there is cancelled. Same rule as Quo today (`convex/lib/quo/events.ts`). |
| HighLevel workflows | **Trust the permission levels.** Selestial cannot see or pause HighLevel workflows; the Owner turns off overlapping ones. Setup says so plainly. |
| Writes to HighLevel | **Send texts and emails; add notes and tags to contacts; update opportunities; update appointments.** Each is an action in the permission catalog, governed by its level. |
| Schedule source of truth | **Selestial.** Dispatch mirrors job changes to the linked HighLevel appointment. An appointment changed only in HighLevel is flagged for review, never applied to the job by itself. |
| Locations | **One HighLevel sub-account per Selestial company.** One sub-account belongs to one company. |
| Immediate notices | Waiting on an approval; complaints and cancellation risk; schedule changes; connection problems. Everything else goes to the existing digest. |

Earlier decisions that still apply:

- **Owner only** connects, configures and disconnects (docs/integrations/00-plan.md, November 16, 2026). Everyone in the company can see what is connected.
- **Recordings are never fetched.** Only HighLevel's own transcriptions are read. A transcript Selestial would generate itself is a separate, unchosen feature.
- **Usage:** AI reading and drafting is charged through the existing AI credits (`aiExecutions`, idempotent per key). Messages sent through HighLevel are paid for in HighLevel; Selestial records them but does not charge them as Selestial/Telnyx sends (as with Quo, `planOutbound` → free).
- Message content is **untrusted evidence**. Nothing in a message can grant permission or change an agent's instructions.

## Audit of the existing code (December 3, 2026)

What exists is Quality's read-only HighLevel reader. None of it has run against a live HighLevel account.

**Implemented and wired together inside Selestial (mocked tests only):**
- Install start with a one-time, hashed, 15-minute state; callback exchanges the code; tokens sealed with
  `MAILBOX_TOKEN_KEY`, bound to the connection id (`convex/qualityHighLevel.ts`).
- One location belongs to one company (`location_in_use`); agency-level installs are refused.
- Webhooks verified with Ed25519 over the raw body (`X-GHL-Signature`), deduplicated per delivery; UNINSTALL
  forgets tokens.
- Ten-minute polling with a lease, a forward-only cursor that no longer skips older conversations after an outage,
  and per-connection transcript re-checks.
- Quality matching of a conversation to a visit only on evidence, with a review queue (`qualityAssociations`).

**Implemented but not verified against HighLevel:** the install link's exact form, the `Version` header, the token
request's content type, the transcription response shape, the webhook payload fields (`webhookId`, `messageType`,
`locationId`), and the published signature key.

**Partially implemented:**
- The connection belongs to Quality (`qualityConnections`) and reads only while Quality's "read calls and texts"
  setting is on. No other agent receives HighLevel messages.
- Contacts are matched by phone or email to customers and cleaners only; applicants and leads are not, and the
  HighLevel contact id is not stored.
- Token refresh is not safe under concurrency: a check, a sync and a webhook-triggered read can refresh at once, and
  HighLevel's rotating refresh token then invalidates one of them.
- `convex/lib/quality/evidence.ts` checks only for a Quo connection, so a HighLevel-only company's case evidence says
  "no phone platform is connected" while showing HighLevel calls.
- Setup is one button inside Quality's Playbook; there is no HighLevel entry in Settings › Integrations.

**Missing:** sending, contact notes and tags, opportunities, appointments, a shared connection, routing to
Sales/Dispatch/Care/Retention/Recruiter, historical import, a remembered contact mapping, guided setup,
conversation ownership for HighLevel, and usage records for HighLevel sends.

## Design

**Reuse, don't duplicate.** Quo is already shared infrastructure: one connection per company, every inbound text
through one router (`convex/inbound.ts` `receiveSms`), one sending policy (`checkSend`), one outbox with dedupe keys,
and Quality reading through the same connection. HighLevel follows the same shape:

| Piece | Built as |
|---|---|
| Connection | `highlevelConnections` + `highlevelCredentials` (the repo's per-integration pattern), owned by the company, not by Quality. Records chosen, agents allowed, history window, sync health. |
| Quality | Keeps `qualityConnections`, pointing at the shared connection the way it points at Quo (`quoConnectionId`). |
| Migration | Existing HighLevel rows in `qualityConnections` / `qualityCredentials` are copied to the new tables and linked. Tokens are re-sealed under the new connection id. No reinstall needed. |
| Raw record | `highlevelMessages`: one row per HighLevel message, with company, connection, location, contact, conversation and message ids; channel; direction; occurred and ingested times; body (bounded); call duration; transcript state; origin (`selestial` / `highlevel_user` / `highlevel_automation` / `unknown`); processing state; linked Selestial records. Summaries and findings are stored apart from it. |
| Contacts | `highlevelContacts`: HighLevel contact id → customer / lead / applicant / cleaner, with who confirmed it. Unmatched contacts wait in a review list. |
| Texts | Routed through `receiveSms` like Quo, so Sales, Care, Retention, Dispatch and Recruiter get them by their existing rules. `smsConversations` gains provider `highlevel`; a send from HighLevel sets the owner to `external` (agents pause). |
| Emails | A small email router with the same order: applicants and hiring to Recruiter only, known clients to Care / Retention / Dispatch, leads to Sales, unknown to review. |
| Calls | Metadata and HighLevel's transcription only. Quality and Care read them; Sales and Dispatch get extracted commitments and schedule requests. |
| One owner per issue | Each finding has one handling agent; others receive context only. A message cannot open two tasks for the same thing (`tasks.key`). |
| Sending | A `highlevel` route in `messaging.deliver`, after `checkSend` (consent, quiet hours, pauses, ownership) is re-checked at send time; idempotent per `messages.dedupeKey`; uncertain sends reconciled, never resent blindly. |
| Notes, tags, opportunities, appointments | New actions in the permission catalog, one per write. |

## Checked against HighLevel's documentation (December 3, 2026)

From HighLevel's OpenAPI specs (github.com/GoHighLevel/highlevel-api-docs) and live docs
(marketplace.gohighlevel.com/docs). Not yet seen on a live sub-account.

- **Tokens:** `POST /oauth/token` is form-encoded. Access tokens last about 24 hours. A refresh token is invalid once
  used, and no grace window is documented. Selestial therefore refreshes one worker at a time (`claimToken`, a 30-second
  lease and a generation number); a worker holding an older generation stores nothing.
- **`Version` header:** `2021-04-15` for conversations and calendars, `2021-07-28` for everything else (`versionFor`).
- **Reading:** `GET /conversations/messages/export` reads the whole location by time with a cursor. Email is exported
  separately from the other channels. The sync and the history import both use it, so nothing depends on listing
  conversations.
- **Who sent a message:** `source` is one of workflow, bulk_actions, campaign, api or app; `userId` is set when a
  person sent it. Workflow, bulk and campaign sends count as automation, a named user or `app` as a person, and
  anything else as unknown.
- **Webhooks:** Ed25519 `X-GHL-Signature`, by the key named in `X-GHL-Signature-Kid`. HighLevel changed its key on
  December 21, 2026; Selestial holds the new one and asks HighLevel for any later one by its id (`keyById`). Up to 12 retries. Duplicate deliveries are recognised by `webhookId`
  (`highlevelDeliveries`) and duplicate messages by message id.
- **Rate limits:** 100 requests per 10 seconds and 200,000 per day, per location. A 429 has no Retry-After; Selestial
  waits 10 seconds, or stops for the day when the daily allowance is spent.
- **Scopes the app now asks for:** `conversations.readonly`, `conversations/message.readonly`,
  `conversations/message.write`, `contacts.readonly`, `contacts.write`, `locations.readonly`, `opportunities.readonly`,
  `opportunities.write`, `calendars.readonly`, `calendars/events.readonly`, `calendars/events.write`.
- **An install may be granted less.** HighLevel answers 401 both when access has ended and when an install lacks one
  scope ("The token is not authorized for this scope."). Only the first asks for a reconnect (`not_permitted` in
  `lib/highlevel/client.ts`). Without `locations.readonly` the sub-account's name isn't shown, and its number is learned
  from the first text or call that comes in; agents work all the same. The production app's install link left that
  scope out in December 2026, and every install was wrongly ended at its first check (`convex/highlevelGrant.test.ts`).
- **"Check again" after a reconnect is asked for** tries the authorization Selestial still holds; HighLevel's answer
  decides. It isn't offered once the tokens are gone (the app was removed).
- **Where fields are:** the messages API puts a call's outcome in `meta.call` and an email's from, to and subject in
  `meta.email`; webhooks have them at the top. An email webhook has no message id, so emails are read by the ten-minute sync.
- **First live connection:** December 30, 2026. Messages, calls, transcriptions, contacts, notices and the 30-day history
  were read on a real sub-account. No agent reply has been seen going out through it yet.
- **A contact waiting for review is matched again on each new message**, so a client added or imported after the contact
  was first seen is recognised the next time they write.
- **It is also looked at again after clients are added or imported**, and the other way round: a contact that matched one client goes back
  to a person when a second client with the same number exists and they write (`rematch`, `contactFor`).
- **Unconfirmed:**
  - whether HighLevel has stopped sending the retired RSA `X-WH-Signature`;
  - which scope enables appointment webhooks;
  - the transcription response's top-level shape;
  - whether every workflow message carries `source: "workflow"`.

## Notes, tags and readiness (January 2, 2027)

Built and tested against the stand-in only. See [what agents know from before](../intelligence/context-and-history.md).

- **Notes and tags** of matched clients are read when the Owner chooses them, with the opportunities and appointments already chosen
  (`convex/highlevelRecords.ts`): 25 clients at a time, again each week while they are in touch, and stopped with the connection.
  Selestial's own notes and tags are left out. They are to read: an appointment there is not a visit, a tag is not permission.
- **Custom fields aren't read.** Their definitions can't be read with the permissions the app asks for, and a value without its name
  can't be used safely.
- **Notices for notes, tags, opportunities and appointments** are handled when the Marketplace app is subscribed to them
  (`NoteCreate`, `ContactTagUpdate`, `OpportunityUpdate`, `AppointmentUpdate` and the others in `lib/highlevel/records.ts`). Until then the weekly reading finds changes.
- **"Ready" is counted, never assumed** (`lib/highlevel/readiness.ts`): access, reading and agents are shown apart.
- **People are looked up once in a call** (`scanned` in `lib/compliance/recipients.ts`). Before, each new contact in a page of 100
  messages read the company's people again. Found by the volume run: a company with about 320 clients or more could have had a page too
  large for one call, and its history would have stopped there.

## Phase 2: what was built

| Piece | Where |
|---|---|
| Connection, setup choices, health, activation, disconnect | `convex/highlevel.ts` |
| Sealed tokens, refreshed one at a time | `highlevelCredentials`, `claimToken` / `storeRotated` / `refreshFailed` |
| Webhooks, 10-minute sync, late transcriptions, 30-day history | `convex/highlevelSync.ts` |
| One record per message with provenance; contact matching; Quality bridge | `convex/lib/highlevel/ingest.ts` |
| Contact review (link, dismiss, learn other numbers from HighLevel) | `convex/highlevelContacts.ts` |
| Moving Quality's own installs, no reinstall | `convex/highlevelMigration.ts` (run once: `npx convex run highlevelMigration:run`) |
| Quality reads through the shared connection | `qualityConnections.highlevelConnectionId`, `mirrorToQuality` |
| Quality evidence counts HighLevel as a phone platform | `convex/lib/quality/evidence.ts` |
| Export (tokens excluded) and company deletion | `convex/lib/trust/exportTables.ts`, `companyDeletion.ts` |

Rules held by tests (`convex/highlevel.test.ts`, `convex/reviewRetentionQuality.test.ts`, mocked):

- Nothing is read before the Owner activates.
- History creates no runs, cases, tasks or messages.
- A contact matching nobody, or several records, is held for review. A person's decision is kept for that contact.
- A location's events reach only the company that connected it.
- An uninstall forgets the tokens at once.
- Concurrent refreshes cannot spend a rotated token.
- The sweep reaches every company.
- An outage is caught up oldest-first.

**Not yet:**
- Routing held/received messages to agents (phase 4). Messages are recorded with `processing: "received"` and wait.
- Pausing agents when someone replies from HighLevel (phase 4/5).
- Listing HighLevel in the Integrations catalog. That would also show it as live on the public marketing page, and
  HighLevel's official logo isn't in the repository. It's added at release (phase 6).

## Phase 3: what was built

Settings › Integrations › HighLevel (`src/components/app/screens/highlevel-setup.tsx`):

- **Before connecting:** three steps: install, Selestial checks the sub-account, then choose, review and turn on.
- **After install:** the sub-account and its health, with Check again, Reconnect and Disconnect.
- **What Selestial can read:** each capability as checked, never assumed.
- **Choices:** optional opportunities and appointments; history (locked once it's on); and agents, each with its
  real state today ("Uses it now" or "Kept for it; acting on it is being built").
- **What turning it on means:** workflows can't be seen or paused, agents act within permission levels, and
  messages are untrusted.
- **Contacts to review:** link to a client or dismiss. A contact's last message is shown as text.

Only the Owner changes setup; managers review contacts; everyone sees what is connected.

## Phases 4 and 5 for texts: what was built

Built as one unit, so no agent receives a HighLevel text it can't answer correctly.

- **Route** (`lib/quo/route.ts`).
  - A conversation that began in HighLevel stays on HighLevel (`provider: "highlevel"`), with its connection, the HighLevel contact and the HighLevel conversation id.
  - `highlevelGaps` re-checks at send time: the connection is healthy and turned on, the agent is in the Owner's list, the install granted `conversations/message.write`, and the contact is known.
  - A blocked route is reported. It never falls back to another number.
- **Send** (`lib/highlevel/send.ts`, `convex/highlevelSend.ts`).
  - `POST /conversations/messages` (type SMS, contactId, message, Version `2021-04-15`), called once.
  - Before an agent's conversational text goes, the HighLevel conversation is read. A person (or unknown sender) answering since it was written stops it and pauses the agents. A newer reply from the contact stops it, and the agent reads the reply first.
  - The text is recorded once, on the outbox row, and is never charged: `planOutbound` treats it like Quo.
  - Its HighLevel record is written as `origin: "selestial"`, so HighLevel's own notice for it pauses no one.
  - No answer, or a 5xx: the text is left unconfirmed and reconciled from the conversation. Exactly one unattributed outgoing text around then settles it. More than one goes to a person. None after three checks: not sent, and left for a person. It is never resent.
  - A 401 or 403 marks the connection "Reconnect needed".
- **Inbound** (`lib/highlevel/ingest.ts` → `convex/inbound.ts`).
  - A matched contact's text goes through the same router as Telnyx and Quo texts.
  - Only the agents the Owner allowed take it: Sales, Care and Retention are skipped if not allowed, and Dispatch doesn't read a cleaner's text. Their share becomes a task for a person.
  - **A text from a contact on no record** (`offerToSales` in `convex/highlevelContacts.ts`): HighLevel is asked for their other numbers first. If none is on record, it is Sales' new inquiry and the contact becomes that lead. It waits for a person instead when Sales may not use HighLevel or isn't on the plan, when "treat a first text from an unknown number as an inquiry" is off in Sales' Playbook, when someone texted or spoke with them from HighLevel in the last 30 days, and while the 30-day history is being read. STOP, HELP and START never start one.
  - A contact known to be a client who texts from a number their record doesn't have: a task for a person that names them, never a new inquiry.
  - History and other contacts held for review are never routed. A person's decision releases held texts from the last 24 hours to the agents; older ones stay as context.
  - STOP, HELP and START are recorded (suppression, consent). Selestial sends no keyword reply through HighLevel: HighLevel's phone system answers keywords itself (to confirm on the live account).
  - Selestial's own number registration doesn't apply to these texts. As with Quo, registration is the company's own, with HighLevel.
- **Ownership** (the Owner's choice: pause on people only).
  - A HighLevel user's reply, or a sender HighLevel doesn't name, pauses the agents in that conversation until a person hands it back.
  - Workflow, bulk-action and campaign texts are kept as context and don't pause.
  - A HighLevel notice for a Selestial text still in flight (two minutes) is taken as Selestial's.
- **Screens.** The setup screen shows "Sending texts through HighLevel" from the install's real grant. Agents that answer texts say "Answers texts now; emails and calls are kept for it". The inbox labels HighLevel replies.
- **Tests.** `convex/highlevelTexts.test.ts`, all mocked; nothing reaches HighLevel and no real message is sent.
  - Care answering a client through HighLevel.
  - Recorded once and not charged.
  - Echo not pausing.
  - Person, workflow and unknown sender.
  - Agents the Owner didn't allow.
  - A read-only install.
  - Uncertain send settled, and uncertain send absent.
  - Refused token.
  - STOP.
  - Release after review.

Emails, calls, notices and the weekly summary are built (next sections).

## Texting new people through HighLevel, and the Inbox

The Owner's decision, December 30, 2026: a company with no Selestial number texts from the Quo or HighLevel account it
connected, and sees everything said there in Selestial's Inbox.

- **Which provider carries a new conversation** (`newTextRoute` in `lib/quo/route.ts`): the connection the Owner chose for
  new conversations (Quo's "use for new", or HighLevel's `setup.newTexts`); then the company's own approved Selestial
  number; then, with none that can text, a ready Quo connection, then HighLevel. Conversations that exist keep their
  number. A registration the carriers rejected or suspended is never worked around this way.
- **Which number**: the sub-account's numbers that can text are read with the pipelines and calendars
  (`GET /phone-system/numbers/location/{id}`, scope `phonenumbers.read`). The Owner picks one, or the main one is used and
  named as `fromNumber`. Without that list, HighLevel's own default number is used.
- **Someone HighLevel doesn't have**: found by number (`/contacts/search/duplicate`), otherwise added (`/contacts/upsert`,
  scope `contacts.write`), only as a text is about to go to them. An existing contact's name is never changed.
- **Permission for agents**: consent on record (or, for Care and Sales, the client having texted in the last 14 days:
  `answersTheirText` in `lib/messaging/policy.ts`, which covers the answer only and records nothing), STOP, quiet hours, the Owner's agent choices and approval
  levels. A person on the team may also answer someone on no record, only in a conversation that already exists in Quo or
  HighLevel (`personsOwnReply` in `lib/messaging/policy.ts`), and never after STOP.
- **The Inbox** shows the conversation as HighLevel has it: texts the team or a workflow sent there, calls, voicemails, the
  30 days before it was turned on, and texts no agent takes (`relayText`), which open in Needs review. They are read from
  `highlevelMessages`, so nothing is kept twice and Selestial's own sends show once.

## Emails through HighLevel: what was built

The rule: if a person's latest email to the company came through HighLevel (in the last 30 days), every email
Selestial sends them goes back through HighLevel, in that thread, whichever agent writes it. HighLevel stays the inbox.

- **Inbound** (`routeEmail` in `lib/highlevel/ingest.ts`). Only for an incoming email from a matched contact, after
  activation. History and contacts held for review are never routed; a person's decision releases emails from the last
  24 hours, as with texts.
  - Out-of-office answers, bounces and no-reply senders are kept and reach no agent. Quoted earlier messages and
    signatures are removed before anything reads the email; the words are untrusted and only read, never obeyed.
  - A client, in this order, among the agents the Owner allowed: **Sales** if they have an open quote and the email
    isn't about the service they already have (the same `belongsToCare` rule as texts); otherwise **Care**; otherwise
    **Retention** reads it. If none of those may, a person gets one task per address: read it in HighLevel and answer there.
  - An applicant, a cleaner, or an address on more than one kind of record: a task for a person (Recruiter-, Dispatch-
    or Care-tagged), as their texts are today.
  - Someone at the company already emailed them from HighLevel in the last 30 days: people have the conversation, and
    no agent takes it.
- **Route** (`highlevelEmailRoute` in `lib/quo/route.ts`, new index `highlevelMessages.by_company_counterpart`).
  - Finds the latest incoming HighLevel email from the address in the last 30 days, on a connection that isn't
    disconnected. If the Owner disconnected HighLevel, email goes the company's usual way again.
  - The send policy applies `highlevelGaps` to it (connected, turned on, the agent allowed, the install granted
    `conversations/message.write`, the contact known). A blocked route is reported; it never falls back to Gmail or
    Selestial's shared sender.
  - A HighLevel user's email (or a sender HighLevel doesn't name) in that time stops agents' conversational emails
    (`conversation_owned`); workflow, bulk-action and campaign emails don't. Operational emails and replies still go.
  - Each agent's outbox (Care, Sales, Retention, Finance, Recruiter, cleaners) knows the route, so an agent isn't
    told "email isn't connected" when HighLevel carries it.
- **Send** (`sendEmail` in `lib/highlevel/client.ts`, `lib/highlevel/send.ts`).
  - `POST /conversations/messages` with `type: "Email"`, `contactId`, `subject`, `html`, `message`, `emailTo` and
    `replyMessageId` (the email it answers), called once. The subject is "Re: " and the thread's own subject.
  - The HTML is the plain words, escaped, with line breaks kept: nothing an agent or a client wrote is sent as markup.
  - The same recheck as texts before an agent's conversational email goes; recorded once; never charged; an unclear
    answer is reconciled from the conversation (matching outgoing emails), never resent.
  - The spec currently marks `subType` and `status` as required on this request too. Selestial sends neither; whether
    HighLevel needs them is to be checked on the live test account.
- **Screens.** Sales, Care and Retention now say "Answers texts and emails now; calls are kept for it".
- **Tests.** `convex/highlevelEmails.test.ts`, all mocked: Care answering in the same thread and charged nothing;
  out-of-office kept; a person's task when no client agent is allowed; an applicant's email to a person; a person
  answering from HighLevel versus a workflow; an agent not allowed; an uncertain send settled; HTML escaping.

## Calls through HighLevel: what was built

No agent answers or places a call. Calls are routed once HighLevel gives their outcome (`routeCall` in
`lib/highlevel/ingest.ts`); a call first reported as `pending` waits for its update. The statuses are HighLevel's
documented ones: pending, completed, answered, busy, no-answer, failed, canceled, voicemail.

- **Missed** (no-answer, busy, canceled) **or voicemail**, from a matched contact: one task per number for a person to
  call them back. Care's for a client, Recruiter's for an applicant, Dispatch's for a cleaner. A later missed call
  updates the same task.
- **Voicemail words.** When HighLevel has a transcription of the voicemail, an excerpt is added to the task. Only
  HighLevel's own transcription is read; recordings are never fetched and nothing new is transcribed.
- **Answered:** a person already spoke with them. No task; the call stays as context for the agents and as evidence for
  Quality.
- **A person calls back** from HighLevel and gets through (a HighLevel user, or a sender HighLevel doesn't name; not a
  workflow): the callback task is closed with that outcome.
- **Failed calls, history, and contacts waiting for review** start nothing. A person's decision on a contact releases
  a missed call from the last 24 hours to the callback task, as with texts and emails.
- **Text back (the Owner's choice, December 3, 2026).** A missed call or voicemail also gets one short text from the
  agent whose person it is (Care, Recruiter or Dispatch), through HighLevel: "Hi Pat, sorry we missed your call.
  Someone from {company} will call you back." Only when that agent may use HighLevel, the call was in the last hour,
  the person is on one kind of record, and their text conversation is HighLevel's (or new) and with the agents. At most
  one per number in 12 hours. The send policy still decides (permission, STOP, quiet hours, pauses); a text held for
  quiet hours is dropped if a person calls them back first. Purpose `missed_call_reply`; never charged.
- **A team member's call pauses the agents (the Owner's choice).** A HighLevel user's call that connects (or one from
  a sender HighLevel doesn't name) makes the agents step back from that client's text conversation until a person
  hands it back, as a HighLevel user's text does. A workflow's call, or a call that didn't connect, pauses no one.
- **Tests.** `convex/highlevelCalls.test.ts`, all mocked: a missed call's task and one text back through HighLevel; no
  text when Care isn't allowed or the client texts through another number; pending then no-answer; an answered call;
  a voicemail with its transcription; a call back closing the task and dropping a held text; a team member's call
  pausing the agents and a workflow's not; an applicant's call; a contact released from review.

## Notices and the weekly summary: what was built

The Owner chose (December 3, 2026): approvals, complaints and cancellation risk, schedule changes and connection
problems are told at once; everything else waits for the weekly summary. Notices go through Selestial's own notice
system (`lib/notify`), so each person's notification settings, night hours and one-notice-per-thing rules apply.
- **Already told at once, unchanged:** an approval an agent asks for (`approval_needed`), an urgent or serious client
  request (`care_urgent`), and a customer case marked serious (`retention_serious`). These work the same whether the
  message came through HighLevel or not.
- **New: `highlevel_attention`** (Account & connections, to the Owner). HighLevel ended Selestial's access, or the app
  was removed in HighLevel. One a day per kind of problem; not sent if HighLevel is connected again before it goes. It
  says what stops (agents see nothing new; nothing is sent through HighLevel) and that HighLevel's own inbox and
  workflows keep working. An Owner disconnecting on purpose isn't told.
- **New: `highlevel_request`** (Urgent operations, to the Owners and Managers, or Care's escalation contacts). A client
  asked through HighLevel to reschedule or cancel, or complained, and Care opened a request for it. Urgent ones
  already go as `care_urgent` instead. What the client wrote stays on the request and never goes in the email. A
  request a person took, or Care closed, before the notice goes sends nothing. A question about a visit isn't a notice.
- **Not covered:** a cancellation risk that reaches Retention rather than Care (when Care isn't allowed to use
  HighLevel) is told only if its case is serious or needs a decision, as for any other source. Retention's cases don't
  record which channel they came from.
- **Weekly summary.** A HighLevel section for a company with HighLevel turned on: messages and calls that came in and
  how many agents were handed, replies agents sent through HighLevel, how often the team answered in HighLevel, missed
  calls and voicemails that got a callback task, and contacts still waiting to be matched. Counted from the messages
  Selestial read that week; history read at connection isn't counted.
- **Tests.** `convex/highlevelNotices.test.ts`, all mocked, emails composed but never sent: an uninstall told once; a
  refused token told once a day and dropped once reconnected; a cancellation through HighLevel told without the
  client's words, while a question about a visit isn't; the same request through Selestial's own number isn't a
  HighLevel notice; the summary's counts, and no section without HighLevel.

## Phase 6: end-to-end test

`convex/highlevelEndToEnd.test.ts` runs one company from install to uninstall, all mocked. Installed but not turned on,
a text starts nothing. Once turned on, Care answers in the same HighLevel conversation and the Owner and Managers are
told of the schedule change. A team member's reply makes the agents step back, so the client's next text gets no agent
reply. Handed back, a missed call opens a callback task, and the team calling back closes it. Every send went through
HighLevel, was recorded once and was charged nothing. An uninstall forgets the tokens, tells the Owner once, and later
events start nothing. The live test on a test sub-account is still to do (see Still open).

## Writing into HighLevel: what was built

The Owner chose "build them first" (December 3, 2026), so every scope the app asks for is in use before review. The code is in `convex/highlevelMirror.ts`.
- **How it writes.** It reconciles; it doesn't react to each change.
  - It runs after each 10-minute sync, and right after the Owner saves.
  - Each run compares Selestial's records with what it last wrote (`highlevelMirrors`, one row per record) and writes only the difference: at most 40 writes a run, one run at a time.
  - It writes only to contacts already matched to a Selestial record. It never creates a HighLevel contact, never deletes anything, and sends no message.
- **Each write is off until the Owner chooses it in setup:**
  - **Opportunities** (`opportunities.readonly`/`.write`; needs Sales allowed):
    - Sales' deals go into the pipeline the Owner picked. Each open Selestial stage (New, Qualifying, Quoting) maps to a stage the Owner picks.
    - Won and lost set the opportunity's status.
    - Only deals updated after the pipeline was chosen are copied. A deal already closed before it was ever copied stays out.
  - **Appointments** (`calendars.readonly`, `calendars/events.readonly`/`.write`; needs Dispatch allowed):
    - Visits from 6 hours ago to 30 days ahead go on the calendar the Owner picked, and are moved when the visit moves.
    - A cancelled visit is marked `cancelled` there, never deleted.
    - Every write carries `toNotify: false`, which HighLevel's spec describes as "the automations will not run". The spec doesn't say whether a calendar's own confirmation and reminder settings still message the contact, so the setup screen tells the Owner to use a calendar with those turned off.
    - Selestial stays the schedule: HighLevel's copy is never read back.
  - **Tags** (`contacts.write`): "selestial client", "selestial applicant" or "selestial cleaner" on matched contacts. The setup screen warns that tags can start HighLevel workflows.
  - **Notes** (`contacts.write`): a note on the contact for each visit or deal change written above.
- **No answer from HighLevel** (a network error or a 5xx): the write may have happened.
  - The next run looks for it first: a deal by contact, pipeline and name; a visit by contact and the description's "Selestial visit <id>." marker in that day's events. It adopts what it finds instead of writing again.
  - A refusal isn't retried until what Selestial would write changes.
  - A 401/403 stops the run and asks for a reconnect. A 429 stops the run until the next one.
- **Pipelines and calendars** are listed after each successful check, or with "List pipelines and calendars". The Owner can choose only ids HighLevel listed.
- **Checked against HighLevel's OpenAPI files** (GoHighLevel/highlevel-api-docs, December 3, 2026):
  - `POST /contacts/{id}/notes` (body at most 5,000 characters), `POST /contacts/{id}/tags`.
  - `GET /opportunities/pipelines`, `GET /opportunities/search`, `POST /opportunities/`, `PUT /opportunities/{id}`; status open/won/lost.
  - `GET /calendars/`, `GET /calendars/events` (times in epoch ms), `POST /calendars/events/appointments`, `PUT /calendars/events/appointments/{id}`.
  - Versions: 2021-07-28 for contacts and opportunities; 2021-04-15 for calendars.
  - The spec leaves pipeline stages untyped, so they're read defensively. **Not yet seen on a live sub-account.**
- **Tests (mocked):**
  - `convex/highlevelMirror.test.ts` (8): nothing until chosen; Owner-only; listed ids only; visits booked, moved and cancelled with notes, never twice; an uncertain create found rather than doubled; agents required; deals by stage, from when chosen; won; tags once; a refusal not retried; a 401 asks for a reconnect; a read-only install writes nothing; the request carries `toNotify:false` on the right version.
  - The panel is covered in `highlevel-screens.test.tsx`.

## Installs started from HighLevel's Marketplace: what was built

HighLevel's reviewers install from the Marketplace page. That install comes back to the callback with a code but none of Selestial's one-time state, so nothing says which company it is for (`convex/highlevel.ts`, `marketplaceInstall`).
- **A new sub-account is held, not connected.** The code is exchanged, and the tokens are sealed into `highlevelPendingInstalls` with the location's name.
  - The installer lands on Settings › Integrations › HighLevel with a one-time claim (`?highlevel=confirm&claim=…`); only its hash is stored. Sign-in keeps the claim in the return path, and the app's referrer policy is same-origin.
  - An Owner confirms it for the company they're in (`claimInstall`). It then connects exactly like an install started from Selestial: checked, not turned on, setup still to do.
  - A manager sees it but can't confirm it. The hold lasts an hour and is used once. An install this company can't take (it already has another sub-account; the sub-account belongs to another company) stays held for the right Owner.
- **An already-connected sub-account installed again** only renews its tokens. It stays with its company, its setup and activation are unchanged, and the event is recorded as the system's, not a member's.
- **Declined:** "declined". An agency-wide or several-sub-account install is covered below.
- Tests (mocked): `convex/highlevel.test.ts` "Installs started from HighLevel's Marketplace" (4) and the confirm panel in `highlevel-screens.test.tsx`.

## Installs made by an agency: what was built

When the app is installed at agency level, or on several sub-accounts at once, HighLevel's token exchange returns a Company (agency) token with `companyId` and `approvedLocations`, and no `locationId` (OAuth spec, `/oauth/token`). Before this, Selestial stopped with "choose_location". Now (`convex/highlevel.ts`, `agencyInstall`):
- **The agency's token is kept, sealed, once per agency** (`highlevelAgencies`). It is refreshed as a Company token, with one refresh at a time, and shared by every sub-account connected through it, because a refresh token works only once.
- **Each company connects one sub-account.** Its credential (`highlevelCredentials.agencyId`) holds no refresh token of its own. When its access token is missing or expired, a token for that sub-account alone is made from the agency's (`POST /oauth/locationToken`, scope `oauth.write`). Everything else reads and writes with that sub-account token, as for a sub-account install.
- **Which sub-account:**
  - started from a company, with exactly one sub-account in the install that no company uses: it is connected at once;
  - the company's own sub-account is in the install: it is reconnected;
  - otherwise the installer lands on `?highlevel=choose&claim=…` and the Owner picks from the sub-accounts no company uses (`locationChoices`, `chooseLocation`).
  - Names come from `GET /oauth/installedLocations` (scope `oauth.readonly`); without them, the ids are shown.
  - A choice started from a company is for that company only. One from the Marketplace serves each company's Owner in turn for an hour.
- **Ending:**
  - an agency-level `UNINSTALL` (a `companyId` and no `locationId`) ends every connection made through it and forgets the agency's token;
  - HighLevel refusing the agency's token, or refusing a sub-account's token, asks for a reconnect;
  - disconnecting the last sub-account forgets the agency's token.
- **Needs:** the `oauth.readonly` and `oauth.write` scopes turned on in the app's settings in HighLevel, and an install link that asks for them (`HIGHLEVEL_INSTALL_URL`). `HIGHLEVEL_APP_ID` is optional; without it the app id is the client id's part before its first hyphen.
- Tests (mocked): `convex/highlevelAgency.test.ts` (7).

## Phases

1. **Audit and agreed design.** This document.
2. **Shared connection and ingestion.** New tables and migration; concurrency-safe token refresh; normalized
   messages with provenance; contact mapping and review; 30-day context import that never creates work; fix the
   Quality evidence check.
3. **Owner experience.** Settings › Integrations › HighLevel: guided setup (connect, confirm location, sources,
   history, agents, review and activate), health, what agents found and did.
4. **Agent participation.** Routing to each agent, one handling agent per issue, notices and digest.
5. **External actions.** Sending, notes and tags, opportunities, appointments; ownership, duplicate prevention,
   human takeover.
6. **Verification and release.** End-to-end tests, then a live test on a test sub-account.

## Still open

- **Does a workflow message pause agents?** Decided: people only. Whether HighLevel's `source`/`userId` fields
  reliably tell them apart is still to be checked on a live account.
- **The Marketplace app must change.** Its scopes must match the list above, and its webhook events must include
  InboundMessage, OutboundMessage, LocationUpdate and AppUninstall. The listing drafted as "read-only" must be rewritten
  before submission. Installs moved from Quality keep their old read-only grant, so they must reinstall before any
  write can work. Selestial records their scopes as unknown and never assumes a write is allowed.
- **Live verification needs a test HighLevel sub-account** with the app installed, a phone number and an email
  channel.
