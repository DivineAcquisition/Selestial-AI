# What customers, cleaners and the office are told

One place decides who hears about a booking, a visit, a plan or a payment. It adds no second sender: every message is a
row in `messages`, planned under the same policy, sent by the same worker, charged once under the same rules, and matched
to the same delivery reports as before (`convex/messaging.ts`). Notices to the company's own people keep going through
the member router (`docs/email/02-notifications.md`).

## 1. The pieces

| File | Does |
|---|---|
| `convex/lib/notices/catalog.ts` | The 24 notices: audience, trigger, channels, timing, standard words, what they may name, who else owns the same work. Also the ones other parts of Selestial send, listed so nothing is turned on twice |
| `convex/lib/notices/engine.ts` | `owe` records that one person should hear one thing, once, and plans the message. `noticeClaim` asks again as it goes. `noticeMoved` hears what became of it. `supersede` drops what newer news replaced |
| `convex/lib/notices/truth.ts` | Whether a notice is still true, asked at the moment it goes |
| `convex/lib/notices/visitChange.ts` | One decision for a moved visit, a cancelled visit and a changed plan, whichever screen, agent or approval made the change |
| `convex/lib/notices/planNews.ts` | What a client hasn't heard yet about their plan, and one message that says all of it |
| `convex/lib/notices/dayOf.ts` | Reminders, on the way, running late, arrived, replaced |
| `convex/lib/notices/{booking,crew,office}.ts` | Booking texts and held times; assignment email, missing report, approval, pay; the office's own notices |
| `convex/lib/notices/{settings,schema,words,describe,levels}.ts` | The company's choices, the tables, templates and their checks, and the words for the screens |
| `convex/lib/notices/visitBlock.ts` | What one visit's client and crew know, for Live Jobs |
| `convex/notices.ts` | Settings, templates, approve, mark as told, try again, and the steps the clock runs |
| `convex/lib/messaging/identity.ts` | The one name a customer sees |
| `convex/lib/dispatch/displaced.ts` | One text to each cleaner a change takes off, naming every date |

## 2. The name a customer sees

`publicIdentity` reads it from the company's record and nothing a caller passes can change it. In order: the public name on
the booking profile, the trading name on the verified business identity, the company's own name. A placeholder ("Untitled",
"My company") is not a name. With none usable, the message waits and the office is told what to correct.

- Through Selestial's shared sender: "{Company} via Selestial". From the company's managed address: "{Company} · {Team}".
  From its own Gmail or HighLevel: that mailbox.
- Every automatic customer email ends with a small "Powered by Selestial" below the letter, once, in the HTML and in the
  plain text. The button above it always says what it does. A person's reply and a conversation carry none.
- Texts never carry it.
- Cleaners and applicants go on seeing the account's own name, as their agreements and offers do.

## 3. One owner for each thing owed

`noticeObligations` holds one row for each rule, record, revision, stage and person. The same event twice finds the same
row. Under it are the attempts, one `messages` row for each channel tried.

| State | Means |
|---|---|
| `awaiting_approval` | The words are written and a person decides |
| `pending` | A message is planned, held or on its way |
| `sent`, `delivered` | A provider took it; a provider says it arrived. They are never the same claim |
| `unknown` | Nobody knows whether it went. It is not sent again, by any channel |
| `blocked`, `failed` | It could not go, with the reason in words |
| `met` | Told another way: Care's reply, a workflow, or a person who said so, with who and when |
| `superseded` | Newer news took its place before it went |
| `preview` | Recorded while the company was only previewing. Nothing was sent |

What decides who has the work:

1. A published workflow that messages the client about a visit keeps that visit (`visit.client_updates`,
   `lib/workflows/custom/claims.ts`). The reminder stands aside and names the workflow.
2. When Care makes a change at the client's request, Care's reply is the notice.
3. Where Sales confirms a booking by text, the booking text stands aside.
4. Otherwise this module.

## 4. As a message goes

Asked again at the claim, after the policy: is the notice still on (automatic ones only), is the thing still true, is the
address still theirs, and is the private link still open. A message about a time the visit no longer has, a cleaner who has arrived or been replaced, a
hold that ended, or a booking already finished is dropped with the reason. Links are made at that moment and are never
stored in the body.

- **Channels.** "First" tries text, then email, and moves on only after a definite failure. STOP is never worked around: a
  text refused because the person opted out is not followed by an email. Once Selestial knows someone takes no texts, a
  later notice goes by email only if they separately agreed to service email.
- **Not known.** A send whose answer was lost is `unknown`. Nothing more goes. Somebody is asked to check.
- **What matters** (moved, cancelled, plan changed, running late, missing report) ends delivered, or as one to-do with a
  time to act by. A newer change closes the to-do about the older one.
- **Moved twice before the first message went.** The client hears once, and the old time named is the one they knew. Moved
  back before they heard, there is nothing to say. If the first may have reached them, they are told. Cancelled before they
  heard of the move, the visit called off is the one they know of. The time they know is kept on each notice (`knownAt`).
- **A plan changed twice before the first message went** (`planNews.ts`). Each notice carries everything about the plan its
  client hasn't heard, so the newer one replaces the older and says all of it. Paused and then ended is one message with
  every visit left out. Paused and then resumed says nothing only where the visits are booked again: a Clients' plan keeps the
  days a pause took off, so those are named. A message a person chose to send, stopped by a change nobody was asked about,
  becomes a to-do with the words.

## 5. Running late

`dispatch.notify_running_late` in Dispatch's permissions decides, as it always claimed to:

| Level | What happens |
|---|---|
| Ask me first | The words wait on the visit, and the to-do shows the same words. After 5 minutes (or half of what is left of the window, if less) the backup person, or every Owner and Manager, is told. Past the arrival time it names it can no longer be sent, and says so |
| Act and notify me | It goes, and the action is reported |
| Act automatically | It goes, and is on the visit's record |
| Off, paused, or not on the plan | Nothing goes. The office keeps its to-do with the draft, as before |

## 6. Two switches, and what isn't behind them

Automatic notices need both `VISIT_NOTICES=on` on the deployment and the Owner's own choice (Off, Preview, On). Any Manager
can pause them all. A message a person chose to send, having seen it, is not automatic and is not behind either.

## 7. Privacy

- No address, access code, pay amount, private note or complaint is in a text or an email preview line. A client is never
  sent a cleaner's name by these notices, or anything about another client.
- A reason shown to a person never holds a provider's raw answer, a number, an address or a link.
- The tables are in the branch rules, the company export and company deletion (`lib/branches/rules.ts`, `lib/trust/*`).
- Whether someone opened a page is not recorded, so reminders are capped by whether they answered, never by a guess.
