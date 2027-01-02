# Inbox

`/app/inbox` is where a person reads and answers every text conversation: from the company's own Selestial number
(Telnyx), a connected Quo number, or HighLevel. Agents answer until a person takes a conversation, and a person
can step in, hand back, approve an agent's draft or ask for writing help without leaving the thread.

The conversation, its texts and who answers it were already on the record (`smsConversations`, `smsInbound`,
`messages`; see `docs/sms/00-architecture.md` and `docs/quo/00-architecture.md`). The Inbox adds the team's work
around them: who has read what, notes, presence, saved replies, Snooze and Done, pictures, and writing help.

| Part | Where |
|---|---|
| Queries and mutations | `convex/inbox.ts` (`overview`, `thread`, and the actions below) |
| The Inbox's own tables | `convex/lib/inbox/schema.ts` |
| Views (pure) | `convex/lib/inbox/views.ts` |
| Rich cards (pure) | `convex/lib/inbox/cards.ts` |
| Agent drafts in the thread | `convex/lib/inbox/drafts.ts` |
| Writing help | `convex/lib/inbox/assist.ts`, `runAssist` in `convex/inbox.ts` |
| Pictures | `convex/lib/inbox/media.ts`, `convex/inboxMedia.ts` |
| Screen | `src/components/app/screens/inbox.tsx` and `src/components/app/screens/inbox/` (the shared frame is `inbox/frame.tsx`; Email is `src/components/app/screens/email-inbox.tsx`) |
| Tests | `convex/lib/inbox/inbox.test.ts`, `convex/inbox.test.ts`, `src/components/app/screens/inbox/inbox-screen.test.tsx`, and in a browser `node tests/visual/app.mjs <dir> inbox inbox-checks` (made-up records in `tests/visual/inbox-fixture.ts`) |

## 1. Layout

Texts and Email share one frame (`InboxFrame`), sized from the page's own width (`@container/main`: what is left
after the sidebar, the gutters and an open chat panel), never from the screen's. Each keeps its own queries,
actions and composer.

| Page width | Panes |
|---|---|
| below 48rem | One: the list, or the open conversation when the address has one (`?c=`, `?thread=`) |
| 48rem to 68rem | The list (19rem) and the conversation; details open in a sheet from the header |
| 68rem and up | The list (19rem), the conversation, and details (17rem). The side tracks stay the same past 84rem, so the conversation grows smoothly instead of losing width at a breakpoint |

- **The heading** sits at the top of the list pane, not above the frame: "Inbox", the Texts and Email switch, the
  verified count and Ask AI. The frame is the page, as in a messaging app.
- **Quieter reading** (`[data-inbox-frame]` in `globals.css`): inside the frame only, weights are 400, 500 and 600,
  panel and control edges are lighter, supporting text is #646b7a (AA on white and on the incoming bubble), and
  fields are found by their fill. The rest of the app keeps the operator tokens.
- **The queue**: the view being read and its count sit above the search, and every view is one keyboard-operable
  menu away (`QueueMenu`). There is no column of views. A search is labelled as looking across every view.
- **Rows** lead with one reason, in a fixed order (`rowReason`): opted out, can't send, not delivered, a draft to
  OK, a mention, waiting. Everything else a row knows is in its spoken description. Unread (dot and weight),
  selected (fill and edge mark) and waiting (the chip) are separate marks.
- **Height**: the frame fills the page from under the header to above the agent chat button, from the app's layout
  variables, once; only the list, the messages and the details scroll. On a short screen it keeps a 26rem minimum.
- **Phone (390px)**: one pane at a time. Opening a conversation pushes it into the address (`?c=` for texts,
  `?tab=email&thread=` for email), so the phone's Back returns to the list where it was left, and a link opens the
  same conversation. The view is in the address too (`?view=`). A conversation that is mounted but not on screen
  (behind the list, or in a background tab) is never marked read and never shows anyone's presence (`useShown`).
- **Dark mode** uses the app's theme tokens (the brand scale flips in the light theme, so brand text is
  `text-brand-300`); the person's own bubbles use literal shades so they look the same in both.
- **Keyboard**: `J`/`K` next and previous, `R` reply, `N` note, `E` done, `S` snooze until tomorrow morning,
  `/` search, `⌘`/`Ctrl` + `Enter` send. Shortcuts never fire while typing in a field or with a menu open.

## 2. Views

A conversation's views come from facts already on the record, worked out the same way for the counts and the list
(`viewsOf`, `countViews`), so the two never disagree:

| View | In it |
|---|---|
| Needs you | The person wrote last and nobody answered, an agent draft waits for an OK, a teammate named you in a note you haven't read, or it is yours and waiting. Longest wait first. |
| Mine | Owned by you. |
| Agents handling | Owned by the agents (paused or not). |
| Needs review | In the review queue. |
| Answered outside Selestial | Someone answered in the Quo app or HighLevel, so agents stepped back. |
| Snoozed | Snoozed until a time not yet reached. |
| Done | Marked done, with nothing new since. |
| Opted out | The number texted STOP. |
| All open | Everything not done and not snoozed. |

Done and Snooze end the moment the person texts again, or when anyone on the team replies (`memberReply`). Snooze is
for at most 60 days. Search looks in every view: names, numbers (three digits or more) and the last text.

**Unread** is per person (`inboxReads`): a conversation is unread while its latest incoming text is newer than your
last look. Opening a conversation marks it read only while it is on screen and the tab is visible.

## 3. The conversation

Texts and notes in time order, with a day heading where the day changes and a "New" line at the first text you
haven't read. Texts from the same side within five minutes are grouped under one sender label.

- **Bubbles** (14px/20px at every width): theirs on the left on a pale neutral; a person's reply on the right in
  the brand colour with white text; an agent's or Selestial's own automatic text on the right in a pale tint of it,
  with the sender named above. Each bubble carries its time, and its delivery once known, inside at its foot; a
  delivery that failed says so outside, with the reason and Send again. Notes carry a lock and a warm tint.
- **Following**: the thread opens at the newest text and follows new ones, late-loading photos and a growing
  composer only while the reader is within 80px of the bottom. Scrolled up, their place is kept and "Jump to latest"
  says how many texts arrived.
- **Delivery**: every business text shows its state from the messaging lifecycle (`messageState`): Queued, Sending,
  Delivered, Failed, Recipient opted out, and the rest. A refusal or failure shows its reason under the text.
- **Send again**: only on a person's own text that failed or was refused for a reason that can pass now (not an
  opt-out). It sends the same words as a new text with a new key; nothing that may have gone is resent.
- **Rich cards** (`cardFor`): a business text about a record shows that record as it is now: a visit (day, time,
  cleaner, state), a job offer (open, accepted, declined, expired), an invoice (amount still owed), a booking or
  quote. The day and time or the amount leads, the state sits beside it, then the card's one link. Each kind has
  its own mark. Nothing on a card is read out of a text's words. Each card keeps a plain-words fallback.
- **Notes** are for the team only and never sent. `@First` or `@Full Name` names a teammate: they get an
  `inbox_mention` notice by their own notice settings (never the writer), and the conversation shows in their
  Needs you until they read it. A note can be removed by its writer or a Manager.

## 4. Who answers, presence, saved replies

- **Ownership** is unchanged from before: take over, pause agent replies, return to agents, and (Managers) assign to
  a teammate (`convex/smsConversations.ts`). Sending a reply takes the conversation for the sender.
- **Presence**: while a conversation is open and visible, the screen says so every 20 seconds (`heartbeat`), with
  "writing" set while the person typed in the last five seconds. Presence older than 45 seconds is not shown;
  closing the conversation removes it (`leave`), and rows older than a day are swept hourly (`crons.ts`). The list
  marks conversations a teammate has open, and the thread shows "Dana is writing a reply".
- **Saved replies** are the team's: up to 200, each up to 1,000 characters, with `{first}` and `{company}` filled in
  for each person (`fillSavedReply`). The writer or a Manager can change or remove one.

## 5. Agent drafts and writing help

**Agent drafts.** An agent text waiting for approval (`approvals`, pending) is matched to the conversation it would go
into (`waitingDrafts`): Care steps by their thread; Retention actions and Sales actions by customer and SMS channel.
The draft shows at the end of the thread with its segment count:

- **Approve and send**: the same decision as the Approvals page (`decideOne` in `convex/approvals.ts`).
- **Edit first**: the draft's words go into the composer. Sending skips the approval (with the reason "Sent an
  edited reply from the Inbox instead") and sends the person's words as their reply, in one transaction
  (`sendInstead`), so the agent never also sends its own.
- **Skip**: skipped, nothing sent.

Only an Owner or Manager decides; others see that the draft waits for one. The draft is drawn apart from every sent
text (a dashed edge, "Waiting for OK", the agent's name, its segments and, where metering is on, what it costs to
send). While its words are being edited it can't be approved from its card. If it is decided elsewhere meanwhile
(Approvals, a teammate), the composer says so and "Send my version" is held: the person keeps their words as a new
reply or discards them. Once an edited reply has gone, the draft leaves the thread at once.

**The composer** keeps a reply and an internal note apart: each has its own unsent words per conversation (kept in
memory while the Inbox is open, never in the browser's storage), so switching mode or conversation can never send a
note's words as a text. A note only ever goes to `addNote`.

**Writing help** (`assist`): suggest a reply, make it shorter, make it friendlier, write it in Spanish, or summarize
the conversation. Nothing is ever sent by it. The answer appears above the composer with **Use this**, which puts the
words in the composer for the person to change and send.

- The model sees the last 20 things said (not notes), the company and the person's first name, and the person's draft.
  **Said** means the provider has it (`lib/messaging/reached.ts`). A reply that waits, is held, failed, was never sent or
  may not have gone is given apart, as not said, with the reason, so nobody is told "as we said" about words they never had.
- It reads what was said in the company's HighLevel too (`lib/inbox/relayed.ts`), in order and once: texts the team or a
  HighLevel workflow sent, and the history read when it was connected. Only while that sub-account is connected, and only
  this contact's when a number is shared. What it can't read is said to be missing. Reading it sends nothing.
  It is told to invent no prices, times, links or promises. Its answer is checked (`checkAssist`): a rewrite or
  suggestion that adds a dollar amount, a link or an email address that wasn't in the conversation is refused.
- It is metered like other AI work: `openExecution` → `reserveExecution` → `finishExecution` with agent `chat` and
  task `inbox_reply_assist`, one unit per answer. An answer the AI declines or fails to write is not charged.
- A door code, alarm code or key place is withheld from the text it reads, the draft and the lines that never went included.
- **It always ends.** When it can't start at all (the plan ended, the thread is gone), the request ends at once: "Writing help
  couldn't start. Nothing was charged." If the job dies, the request ends when the credit it held does (`stuckWork.ts` pass `writing`):
  "This stopped part way, and nothing was charged. Ask again." An answer that comes after that is dropped and never charged.
- `INBOX_AI_MODEL` picks the writer: `claude` (with `ANTHROPIC_API_KEY`) or `mock` (tests). With neither, the menu
  says writing help isn't connected.
- **Price.** The task is on the rate card's task list and priced at 1 on the test card (`fixture-2026-11`). Approved
  production cards are not changed after approval, so it is `null` on each of them and the Inbox says writing help
  "isn't priced yet". To turn it on, add `inbox_reply_assist` to the next card version the Owner approves.
  Recommended: **1 credit per answer**, the same as `chat_response_standard`, `hiring_reply_draft` and
  `prospector_message_draft`, which use a similar amount of input and output.

## 6. Pictures

**Received (MMS)**: Telnyx's inbound event lists media (`mediaOf` in `lib/messaging/telnyx.ts`: `https` only, at
most 10). Each item gets an `inboxMedia` row; `fetchInbound` downloads it within 20 seconds (only from a public host,
`blocksExternal`), keeps JPEG, PNG, GIF, WebP and HEIC up to 15 MB, and passes it through the upload policy
(`admitFile`, policy `photo`, source `inbox_mms`). Anything else (a contact card, a video, a file too big) is
deleted and the row says why ("Only photos are kept from texts"). Quo and HighLevel pictures stay in those apps.

**Sent**: only from the company's Selestial number. The browser shrinks the photo first (`inbox/photo.ts`: long
side 1600px, JPEG at falling quality until it is under 1 MB; a GIF is sent as it is if small enough; HEIC is refused
in browsers that can't open it). The upload goes through `admitFile` (`inbox_photo`); the text is marked `hasMedia`
and sent as MMS (`type: "MMS"`, `media_urls` with a signed file address). It is charged at the `mms_out` rate as
one message. A text marked with media but with no file, or in a Quo or HighLevel conversation, is refused before
sending and its hold released.

**Kept with the conversation**: pictures are files the company owns (`keptByARecord` counts `inboxMedia`). They are
in the company export (without file ids or source addresses), removed with the company, and removed when a
person's conversation is erased (`eraseInboxConversation` removes pictures and their files, notes and writing
help). A support session never sees a picture's file or source (`REDACTED_FIELDS`).

## 7. RCS

Every conversation has a channel, `sms` or `rcs` (default `sms`). Nothing sends by RCS yet: a send in an `rcs`
conversation is refused with words, and the screen shows the channel and says RCS is used once it is turned on for
the number. When Telnyx RCS is set up for a company, the provider sets `channel: "rcs"` and the composer, delivery
states and read receipts already have a place to show it.

## 8. The details column

`inbox.thread` returns one entry per record the number is on (`contextOf`, using `lib/inbox/records.ts`). Every time in it is already words on the company's clock, so readers in different places see the same times:

- **Client:** next and last visit, balance due, latest quote, latest booking. A client whose relationship is `prospect` reads as a Lead.
- **Cleaner:** next accepted visit and open job offers.
- **Applicant:** the latest application's stage and when they applied.

The next visit also carries `words`. The composer's calendar button puts them into a reply. They are made from the job's start and end, never from a message.

For email, `managedEmail.thread` gives:

- `ownerName`;
- the company `timezone`;
- the addresses a reply may go to: the one they wrote from, and the one on the linked record when it differs.

`reply` sends to one of those addresses, checked on the server, through the same send policy.

## 9. Records and rights

| Table | Holds | Export | Erasure | Support session |
|---|---|---|---|---|
| `inboxReads` | When each person last looked | Yes | With the company | Shown |
| `inboxNotes` | Team notes and who they named | Yes | With the conversation | Body hidden |
| `inboxPresence` | Who has it open, typing | No (lapses in 45 s) | With the company | Shown |
| `inboxSavedReplies` | The team's saved replies | Yes | With the company | Shown |
| `inboxMedia` | Pictures in and out | Yes, without file id or source | With the conversation, files too | File and source hidden |
| `inboxAssists` | Writing help asked for, and its answer | Yes | With the conversation | Draft and answer hidden |

## Not verified against live services

- Telnyx's MMS limits per carrier (the 1 MB cap is a conservative choice) and its inbound media fields beyond the
  documented `media[].url`, `content_type` and `size`.
- The live Claude call for writing help (the tests use the mock writer).
